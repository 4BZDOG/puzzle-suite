// =============================================================
// stripe-worker/index.js — Cloudflare Worker: Stripe payment backend
//
// Routes:
//   POST /api/identity  — issue (or re-issue) a signed anonymous-user token
//   POST /api/checkout  — [Bearer] create a Stripe Checkout Session → return {url}
//   POST /api/verify    — verify completed checkout, issue JWT → return session
//   GET  /api/me        — validate JWT, return current tier
//   POST /api/portal    — create Customer Portal session → return {url}
//   POST /api/copies/reserve — [Bearer] reserve copies against the week and month allowance; 429 over it
//   POST /api/copies/release — [Bearer] refund the unused copies of a reservation receipt
//   GET  /api/copies         — [Bearer] this week's and month's usage, without reserving
//   POST /api/auth/email/start       — [Bearer, optional] email a one-time sign-in link
//   POST /api/auth/complete          — use a sign-in token once → session for the account
//   POST /api/auth/oauth/start       — [Bearer, optional] {provider} → Google or Microsoft consent URL
//   GET  /api/auth/oauth/callback/:p — provider redirect → app with ?signin= or ?signin_error=
//   POST /api/webhooks  — handle Stripe webhook events (subscription lifecycle)
//
// Environment bindings:
//   STRIPE_SECRET_KEY      — sk_live_... or sk_test_...           (wrangler secret)
//   STRIPE_WEBHOOK_SECRET  — whsec_...                            (wrangler secret)
//   JWT_SECRET             — random 32+ char string               (wrangler secret)
//   PRICE_PRO_MONTHLY      — price_1ABC... from Stripe dashboard   (wrangler secret)
//   PRICE_PRO_YEARLY       — price_1XYZ... from Stripe dashboard   (wrangler secret)
//                          (copy allowances per tier live in payments/config.js, COPY_ALLOWANCE)
//   IDENTITY_PER_IP_DAILY  — max anonymous identities issued per IP per day (default 30)
//   APP_URL                — https://your-pages-site (no slash)   (wrangler.toml [vars])
//   STRIPE_API_VERSION     — e.g. "2025-04-30.basil" (needs the  (wrangler.toml [vars])
//                            release name; register the webhook
//                            endpoint with the same version)
//
// KV namespace binding: SUBSCRIPTIONS
//   customer:{customerId}  → { userId, tier, subscriptionId, status, customerId }
//   user:{userId}          → { customerId, tier }
//   verified:{sessionId}   → { processedAt } — idempotency guard for /api/verify
//   copies:{userId}:w:{YYYY-MM-DD} → { count } — copies reserved in the Sydney week starting that Monday (TTL ~40 days)
//   copies:{userId}:m:{YYYY-MM}    → { count } — copies reserved in that Sydney month (TTL ~40 days)
//   copies-released:{jti}          → { at }    — a reservation receipt has been refunded (TTL 2 days)
//   worked:{userId}:w:{YYYY-MM-DD} → { count } — of those copies, the ones with a worked-answers copy (week)
//   worked:{userId}:m:{YYYY-MM}    → { count } — the same for the month (both TTL ~40 days)
//   idrl:{sha256(ip)}:{YYYY-MM-DD} → { count } — anonymous-identity issue rate limit
// =============================================================

import { COPY_ALLOWANCE, FREE_LIMITS, TIER, WORKED_ALLOWANCE } from '../payments/config.js';

// ---- CORS ---------------------------------------------------
// Only allow requests from the known APP_URL origin.
// Falls back to * in dev (when APP_URL is unset) to ease local testing.

function corsHeaders(env, request) {
    const origin    = request.headers.get('Origin') ?? '';
    const appOrigin = env.APP_URL ?? '';
    const allowed   = appOrigin
        ? (origin === appOrigin ? origin : appOrigin)
        : '*';
    return {
        'Access-Control-Allow-Origin':  allowed,
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Vary': 'Origin',
    };
}

// ---- Router -------------------------------------------------

export default {
    async fetch(request, env) {
        // Fail closed (and loudly) if the signing secret is missing: every
        // authenticated route depends on it.
        if (!env.JWT_SECRET && new URL(request.url).pathname !== '/api/webhooks' && request.method !== 'OPTIONS') {
            return json({ error: 'Server misconfigured' }, 500, env, request);
        }
        if (request.method === 'OPTIONS') {
            return new Response(null, { status: 204, headers: corsHeaders(env, request) });
        }

        const url          = new URL(request.url);
        const { pathname } = url;

        try {
            if (pathname === '/api/identity' && request.method === 'POST') {
                return handleIdentity(request, env);
            }
            if (pathname === '/api/copies' && request.method === 'GET') {
                return handleCopiesStatus(request, env);
            }
            if (pathname === '/api/copies/reserve' && request.method === 'POST') {
                return handleCopiesReserve(request, env);
            }
            if (pathname === '/api/copies/release' && request.method === 'POST') {
                return handleCopiesRelease(request, env);
            }
            if (pathname === '/api/auth/email/start' && request.method === 'POST') {
                return handleEmailStart(request, env);
            }
            if (pathname === '/api/auth/complete' && request.method === 'POST') {
                return handleComplete(request, env);
            }
            if (pathname === '/api/auth/oauth/start' && request.method === 'POST') {
                return handleOAuthStart(request, env);
            }
            const oauthCallback = pathname.match(/^\/api\/auth\/oauth\/callback\/(google|microsoft)$/);
            if (oauthCallback && request.method === 'GET') {
                return handleOAuthCallback(request, env, oauthCallback[1]);
            }
            if (pathname === '/api/checkout' && request.method === 'POST') {
                return handleCheckout(request, env);
            }
            if (pathname === '/api/verify' && request.method === 'POST') {
                return handleVerify(request, env);
            }
            if (pathname === '/api/me' && request.method === 'GET') {
                return handleMe(request, env);
            }
            if (pathname === '/api/portal' && request.method === 'POST') {
                return handlePortal(request, env);
            }
            if (pathname === '/api/webhooks' && request.method === 'POST') {
                return handleWebhook(request, env);
            }
            return json({ error: 'Not found' }, 404, env, request);
        } catch (e) {
            console.error('[worker]', e);
            return json({ error: 'Internal server error' }, 500, env, request);
        }
    },
};

// ---- POST /api/checkout -------------------------------------
// Requires: Authorization: Bearer <token from /api/identity or /api/verify>
// Body: { priceId, userId?, successUrl, cancelUrl }
// Returns: { url } — Stripe-hosted Checkout URL
//
// The user id is taken ONLY from the verified token. A client-supplied
// `userId` is accepted solely as a consistency check and rejected (403) if it
// differs, so one user can never attach a purchase to another user's id.

async function handleCheckout(request, env) {
    const auth = await authenticate(request, env);
    if (!auth) return json({ error: 'Unauthorized' }, 401, env, request);
    const userId = auth.userId;

    const body = await request.json().catch(() => null);
    if (!body) return json({ error: 'Invalid JSON body' }, 400, env, request);

    const { priceId, successUrl, cancelUrl } = body;
    if (body.userId != null && body.userId !== userId) {
        return json({ error: 'userId does not match authenticated identity' }, 403, env, request);
    }

    if (!priceId || !successUrl || !cancelUrl) {
        return json({ error: 'Missing required fields: priceId, successUrl, cancelUrl' }, 400, env, request);
    }

    // Validate priceId against known prices — prevents clients from submitting
    // an arbitrary price ID for a different product or lower-cost plan.
    const knownPrices = new Set([env.PRICE_PRO_MONTHLY, env.PRICE_PRO_YEARLY].filter(Boolean));
    if (knownPrices.size > 0 && !knownPrices.has(priceId)) {
        return json({ error: 'Invalid price' }, 400, env, request);
    }

    // Validate that successUrl and cancelUrl belong to our known origin.
    if (!_isAllowedUrl(successUrl, env) || !_isAllowedUrl(cancelUrl, env)) {
        return json({ error: 'Invalid redirect URL' }, 400, env, request);
    }

    const params = new URLSearchParams({
        mode:                      'subscription',
        'line_items[0][price]':    priceId,
        'line_items[0][quantity]': '1',
        success_url:               successUrl,
        cancel_url:                cancelUrl,
        allow_promotion_codes:     'true',
    });

    // Write userId into both the session and subscription metadata so
    // handleVerify can read it from either object after checkout completes.
    params.set('metadata[userId]', userId);
    params.set('subscription_data[metadata][userId]', userId);
    params.set('client_reference_id', userId);
    // Tag both with this app, so a webhook from a shared Stripe account can tell
    // whose subscription it is (isOwnSubscription).
    params.set('metadata[app]', APP_ID);
    params.set('subscription_data[metadata][app]', APP_ID);

    // If we already have a Stripe customer for this userId, reuse it so the
    // customer doesn't need to re-enter their card details.
    const userRecord = await kvGet(env.SUBSCRIPTIONS, `user:${userId}`);
    if (userRecord?.customerId) {
        params.set('customer', userRecord.customerId);
    }

    // A second checkout would start a second subscription and charge twice.
    // A user who already pays changes plan in the billing portal instead.
    if (userRecord?.tier === 'pro' && userRecord.customerId) {
        const sub = await kvGet(env.SUBSCRIPTIONS, `customer:${userRecord.customerId}`);
        if (!sub || _tierFromSubscription(sub) === 'pro') {
            return json({ error: 'Already subscribed', code: 'already_subscribed' }, 409, env, request);
        }
    }

    // No idempotency key for checkout sessions — each attempt should be fresh.
    // A per-day key would return a stale (potentially expired) session URL to
    // users who abandon and retry on the same day.
    const session = await stripePost(env, '/v1/checkout/sessions', params);

    return json({ url: session.url }, 200, env, request);
}

// ---- POST /api/verify ---------------------------------------
// Body: { sessionId } — Stripe Checkout Session ID
// Returns: { tier, userId, token, expiresAt }
//
// Uses POST (not GET) so the session_id is not exposed in server access logs.
// Idempotent: replaying the same sessionId returns the same JWT.

async function handleVerify(request, env) {
    const body = await request.json().catch(() => null);
    if (!body?.sessionId) return json({ error: 'Missing sessionId' }, 400, env, request);

    const { sessionId } = body;

    // Basic format guard — Stripe checkout session IDs always start with 'cs_'.
    if (typeof sessionId !== 'string' || !sessionId.startsWith('cs_')) {
        return json({ error: 'Invalid sessionId format' }, 400, env, request);
    }

    // Idempotency: if we've already issued a JWT for this session, return it.
    const existing = await kvGet(env.SUBSCRIPTIONS, `verified:${sessionId}`);
    if (existing?.token) {
        return json({
            tier:      existing.tier,
            userId:    existing.userId,
            token:     existing.token,
            expiresAt: existing.expiresAt,
        }, 200, env, request);
    }

    const session = await stripeGet(
        env,
        `/v1/checkout/sessions/${sessionId}?expand[]=subscription&expand[]=customer`
    );

    if (session.payment_status !== 'paid' && session.status !== 'complete') {
        return json({ error: 'Payment not completed' }, 402, env, request);
    }

    const customerId = typeof session.customer === 'string'
        ? session.customer
        : session.customer?.id;

    // Prefer userId from metadata; fall back to generating one from customerId
    // so we always have a stable, non-empty identifier.
    const userId = await canonicalUserId(env,
        (session.metadata?.userId || session.subscription?.metadata?.userId) || `stripe:${customerId}`);

    // A checkout for another app on the same Stripe account buys nothing here.
    if (session.subscription && !isOwnSubscription(env, session.subscription)) {
        return json({ error: 'Not a subscription for this app' }, 403, env, request);
    }

    const tier = _tierFromSubscription(session.subscription);
    if (tier === 'free') {
        // Subscription object is present but not active — don't grant pro access.
        return json({ error: 'Subscription not active' }, 402, env, request);
    }

    // Issue a signed JWT (30-day expiry).
    const expiresAt = Date.now() + TOKEN_TTL_MS;
    const token     = await signJwt({ userId, tier, customerId }, expiresAt, env.JWT_SECRET);

    // Persist subscription and idempotency records in parallel.
    const subRecord = {
        userId,
        tier,
        subscriptionId: session.subscription?.id ?? null,
        status:         session.subscription?.status ?? 'active',
        customerId,
    };
    await Promise.all([
        kvPut(env.SUBSCRIPTIONS, `customer:${customerId}`, subRecord),
        kvPut(env.SUBSCRIPTIONS, `user:${userId}`, { customerId, tier }),
        // Idempotency record — 24-hour TTL is enough to cover any duplicate redirect
        // calls; after that the session_id is too old to be replayed anyway.
        kvPut(env.SUBSCRIPTIONS, `verified:${sessionId}`, { token, tier, userId, expiresAt, processedAt: Date.now() }, { expirationTtl: 86400 }),
    ]);

    return json({ tier, userId, token, expiresAt }, 200, env, request);
}

// ---- GET /api/me --------------------------------------------
// Validates the Bearer JWT and returns the current tier from KV.
// Returns 401 on invalid/expired token.
// If KV has no record (e.g. data loss), the JWT tier is returned rather
// than 403-ing a legitimately paying user.

async function handleMe(request, env) {
    const token = _extractBearer(request);
    if (!token) return json({ error: 'Unauthorized' }, 401, env, request);

    const payload = await verifyJwt(token, env.JWT_SECRET);
    if (!payload) return json({ error: 'Invalid or expired token' }, 401, env, request);

    // KV is the source of truth for current subscription status (updated by webhooks).
    // If KV has no record, trust the JWT rather than punishing the user for KV absence.
    const userId  = await canonicalUserId(env, payload.userId);
    const record  = await kvGet(env.SUBSCRIPTIONS, `user:${userId}`);
    const account = await kvGet(env.SUBSCRIPTIONS, `account:${userId}`);
    const tier    = record?.tier ?? payload.tier;

    const expiresAt = payload.exp ? payload.exp * 1000 : null;
    const body = { tier, userId, expiresAt, email: account?.email ?? null };

    // Sliding session: a token close to expiry is swapped for a fresh one, so a
    // subscriber who opens the app at least once a month keeps Pro. The new token
    // keeps the Stripe customer id (the billing portal needs it) and takes the
    // current tier from KV, so a cancelled subscriber renews as free.
    if (expiresAt != null && expiresAt - Date.now() < TOKEN_RENEW_WITHIN_MS) {
        // Whole seconds, because the JWT's exp claim is in seconds.
        const renewedExpiry = Math.floor((Date.now() + TOKEN_TTL_MS) / 1000) * 1000;
        body.token = await signJwt({
            userId,
            tier,
            customerId: payload.customerId ?? record?.customerId,
            ...(payload.anon && userId.startsWith('anon:') ? { anon: true } : {}),
        }, renewedExpiry, env.JWT_SECRET);
        body.expiresAt = renewedExpiry;
    }
    return json(body, 200, env, request);
}

// ---- POST /api/identity -------------------------------------
// Issues a signed anonymous-user token ({ userId: 'anon:<uuid>', tier: 'free' }).
// Presenting a still-valid token returns the same identity (so a browser keeps
// one id). New identities are rate-limited per IP per day so the copy allowances
// cannot be trivially bypassed by minting fresh ids in a loop.
// Returns: { userId, tier, token, expiresAt }

const IDENTITY_TTL_MS = 365 * 24 * 60 * 60 * 1000;

// Paid sessions last 30 days. /api/me renews a token once it has under 7 days
// left, so an active subscriber is never signed out by the clock.
const TOKEN_TTL_MS          = 30 * 24 * 60 * 60 * 1000;
const TOKEN_RENEW_WITHIN_MS =  7 * 24 * 60 * 60 * 1000;

async function handleIdentity(request, env) {
    const existing = await authenticate(request, env);
    if (existing) {
        const record = await kvGet(env.SUBSCRIPTIONS, `user:${existing.userId}`);
        return json({
            userId:    existing.userId,
            tier:      record?.tier ?? existing.tier,
            token:     _extractBearer(request),
            expiresAt: existing.exp ? existing.exp * 1000 : null,
        }, 200, env, request);
    }

    const ip    = request.headers.get('CF-Connecting-IP') ?? 'unknown';
    const day   = new Date().toISOString().slice(0, 10);
    const rlKey = `idrl:${await sha256Hex(ip)}:${day}`;
    const max   = _intEnv(env.IDENTITY_PER_IP_DAILY, 30);
    const used  = (await kvGet(env.SUBSCRIPTIONS, rlKey))?.count ?? 0;
    if (used >= max) {
        return json({ error: 'Too many identities requested from this network' }, 429, env, request);
    }
    await kvPut(env.SUBSCRIPTIONS, rlKey, { count: used + 1 }, { expirationTtl: 172800 });

    const userId    = `anon:${crypto.randomUUID()}`;
    const expiresAt = Date.now() + IDENTITY_TTL_MS;
    const token     = await signJwt({ userId, tier: 'free', anon: true }, expiresAt, env.JWT_SECRET);
    return json({ userId, tier: 'free', token, expiresAt }, 200, env, request);
}

// ---- Copy allowances: /api/copies ---------------------------
// A "copy" is one unique worksheet set. A tier may reserve at most
// COPY_ALLOWANCE[tier].week copies in a Sydney calendar week (Monday start) and
// .month in a Sydney calendar month. The numbers live in payments/config.js.
//
// POST /api/copies/reserve  { copies, worked? }  debit the allowance, return a receipt
//                                           { token }. 429 names the full window.
//                                           `worked` (0..copies) counts the copies that
//                                           carry a worked-answers copy; they are tracked
//                                           on their own (WORKED_ALLOWANCE) for billing.
// POST /api/copies/release  { token, used } refund the copies a receipt reserved
//                                           but did not use. Each receipt refunds once.
// GET  /api/copies                          usage and remaining, without reserving.
//
// Receipts are signed with a key derived from JWT_SECRET, so a session token
// cannot stand in for one, and a receipt cannot be forged to claim a refund.
// KV has no atomic increment, so two requests in the same instant can both pass:
// this is a soft cap that stops casual over-use, not a hard guarantee.

const COPY_WINDOWS       = ['week', 'month'];
const COPY_COUNTER_TTL_S = 40 * 24 * 60 * 60;   // outlives the longest window
const RECEIPT_TTL_MS     = 2 * 60 * 60 * 1000;  // a receipt can be released for 2 hours
const RELEASED_TTL_S     = 2 * 24 * 60 * 60;
const SYDNEY_TZ          = 'Australia/Sydney';
const WEEKDAY_INDEX      = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

// Calendar date of an instant in Sydney time (no time of day kept).
function sydneyDay(d = new Date()) {
    const parts = Object.fromEntries(
        new Intl.DateTimeFormat('en-US', {
            timeZone: SYDNEY_TZ, year: 'numeric', month: 'numeric', day: 'numeric', weekday: 'short',
        }).formatToParts(d).map(p => [p.type, p.value])
    );
    return {
        year: Number(parts.year), month: Number(parts.month), day: Number(parts.day),
        weekday: WEEKDAY_INDEX[parts.weekday],
    };
}

// YYYY-MM-DD for a calendar date. Day and month may overflow (Date.UTC wraps them).
function _ymd(year, month, day) {
    return new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10);
}

/** The Sydney Monday that starts the current week, as YYYY-MM-DD. */
export function weekKey(d = new Date()) {
    const { year, month, day, weekday } = sydneyDay(d);
    return _ymd(year, month, day - ((weekday + 6) % 7));
}

/** The current Sydney calendar month, as YYYY-MM. */
export function sydneyMonthKey(d = new Date()) {
    const { year, month } = sydneyDay(d);
    return _ymd(year, month, 1).slice(0, 7);
}

/** The Sydney calendar date each window restarts: the next Monday and the 1st of next month. */
export function copyWindowResets(d = new Date()) {
    const { year, month, day, weekday } = sydneyDay(d);
    return {
        week:  _ymd(year, month, day + (7 - ((weekday + 6) % 7))),
        month: _ymd(year, month + 1, 1),
    };
}

// A tier's allowance, or null when uncapped. An unknown tier gets the free one.
function _allowanceFor(tier) {
    return tier in COPY_ALLOWANCE ? COPY_ALLOWANCE[tier] : COPY_ALLOWANCE[TIER.FREE];
}

async function _tierFor(env, auth) {
    const record = await kvGet(env.SUBSCRIPTIONS, `user:${auth.userId}`);
    return record?.tier ?? auth.tier;
}

function _copyKeys(userId, wk, mo) {
    return { week: `copies:${userId}:w:${wk}`, month: `copies:${userId}:m:${mo}` };
}

function _workedKeys(userId, wk, mo) {
    return { week: `worked:${userId}:w:${wk}`, month: `worked:${userId}:m:${mo}` };
}

async function _readWorked(env, userId, wk, mo) {
    const keys = _workedKeys(userId, wk, mo);
    const used = {};
    for (const w of COPY_WINDOWS) used[w] = (await kvGet(env.SUBSCRIPTIONS, keys[w]))?.count ?? 0;
    return { keys, used };
}

// A tier's worked-answers cap: null tracks without a cap.
function _workedAllowanceFor(tier) {
    return tier in WORKED_ALLOWANCE ? WORKED_ALLOWANCE[tier] : WORKED_ALLOWANCE[TIER.FREE];
}

function _workedBody(tier, used) {
    const limit = _workedAllowanceFor(tier);
    return { worked: { used: { week: used.week, month: used.month }, limit: limit ? { week: limit.week, month: limit.month } : null } };
}

async function _readUsage(env, userId, wk, mo) {
    const keys = _copyKeys(userId, wk, mo);
    const used = {};
    for (const w of COPY_WINDOWS) {
        used[w] = (await kvGet(env.SUBSCRIPTIONS, keys[w]))?.count ?? 0;
    }
    return { keys, used };
}

function _statusBody(allowance, used, now) {
    return {
        limit:     { week: allowance.week, month: allowance.month },
        used:      { week: used.week, month: used.month },
        remaining: {
            week:  Math.max(0, allowance.week - used.week),
            month: Math.max(0, allowance.month - used.month),
        },
        resetsOn:  copyWindowResets(now),
    };
}

// The receipt key differs from the session key, so one cannot be used as the other.
function _receiptSecret(env) {
    return `${env.JWT_SECRET}|copies`;
}

async function _readJson(request) {
    try { return await request.json(); } catch { return null; }
}

async function handleCopiesStatus(request, env) {
    const auth = await authenticate(request, env);
    if (!auth) return json({ error: 'Unauthorized' }, 401, env, request);

    const tier      = await _tierFor(env, auth);
    const allowance = _allowanceFor(tier);
    if (allowance === null) return json({ unlimited: true, tier }, 200, env, request);

    const now = new Date();
    const wk = weekKey(now), mo = sydneyMonthKey(now);
    const { used } = await _readUsage(env, auth.userId, wk, mo);
    const worked = await _readWorked(env, auth.userId, wk, mo);
    return json({ unlimited: false, tier, ..._statusBody(allowance, used, now), ..._workedBody(tier, worked.used) }, 200, env, request);
}

async function handleCopiesReserve(request, env) {
    const auth = await authenticate(request, env);
    if (!auth) return json({ error: 'Unauthorized' }, 401, env, request);

    const reqBody = await _readJson(request);
    const copies = reqBody?.copies;
    if (!Number.isInteger(copies) || copies < 1 || copies > FREE_LIMITS.BULK_EXPORT_MAX) {
        return json({ error: `copies must be a whole number from 1 to ${FREE_LIMITS.BULK_EXPORT_MAX}` }, 400, env, request);
    }
    const worked = reqBody?.worked ?? 0;
    if (!Number.isInteger(worked) || worked < 0 || worked > copies) {
        return json({ error: 'worked must be a whole number from 0 to copies' }, 400, env, request);
    }

    const tier      = await _tierFor(env, auth);
    const allowance = _allowanceFor(tier);
    if (allowance === null) return json({ unlimited: true, tier, copies, token: null }, 200, env, request);

    const now = new Date();
    const wk  = weekKey(now);
    const mo  = sydneyMonthKey(now);
    const { keys, used } = await _readUsage(env, auth.userId, wk, mo);

    const wUsage = await _readWorked(env, auth.userId, wk, mo);
    // Name the full window that resets last: that is when the user can copy again.
    const resets = copyWindowResets(now);
    const lastReset = (ws) => ws.reduce((a, b) => (resets[b] > resets[a] ? b : a));
    const full = COPY_WINDOWS.filter(w => used[w] + copies > allowance[w]);
    if (full.length) {
        return json({ error: 'allowance_exceeded', window: lastReset(full), copies, tier, ..._statusBody(allowance, used, now), ..._workedBody(tier, wUsage.used) }, 429, env, request);
    }
    const wCap = _workedAllowanceFor(tier);
    const wFull = wCap && worked > 0 ? COPY_WINDOWS.filter(w => wUsage.used[w] + worked > wCap[w]) : [];
    if (wFull.length) {
        return json({ error: 'allowance_exceeded', limit: 'worked', window: lastReset(wFull), copies, tier, ..._statusBody(allowance, used, now), ..._workedBody(tier, wUsage.used) }, 429, env, request);
    }

    for (const w of COPY_WINDOWS) {
        await kvPut(env.SUBSCRIPTIONS, keys[w], { count: used[w] + copies }, { expirationTtl: COPY_COUNTER_TTL_S });
        if (worked > 0) await kvPut(env.SUBSCRIPTIONS, wUsage.keys[w], { count: wUsage.used[w] + worked }, { expirationTtl: COPY_COUNTER_TTL_S });
    }
    const token = await signJwt(
        { typ: 'copies', userId: auth.userId, copies, worked, wk, mo, jti: crypto.randomUUID() },
        Date.now() + RECEIPT_TTL_MS,
        _receiptSecret(env),
    );
    const after = { week: used.week + copies, month: used.month + copies };
    const wAfter = { week: wUsage.used.week + worked, month: wUsage.used.month + worked };
    return json({ unlimited: false, tier, copies, token, ..._statusBody(allowance, after, now), ..._workedBody(tier, wAfter) }, 200, env, request);
}

async function handleCopiesRelease(request, env) {
    const auth = await authenticate(request, env);
    if (!auth) return json({ error: 'Unauthorized' }, 401, env, request);

    const body  = await _readJson(request);
    const token = typeof body?.token === 'string' ? body.token : '';
    const receipt = token ? await verifyJwt(token, _receiptSecret(env)).catch(() => null) : null;
    if (!receipt || receipt.typ !== 'copies' || receipt.userId !== auth.userId) {
        return json({ error: 'Invalid or expired receipt' }, 400, env, request);
    }

    // Marker first, so a retry cannot refund the same receipt twice.
    const doneKey = `copies-released:${receipt.jti}`;
    if (await kvGet(env.SUBSCRIPTIONS, doneKey)) {
        return json({ refunded: 0, alreadyReleased: true }, 200, env, request);
    }
    await kvPut(env.SUBSCRIPTIONS, doneKey, { at: Date.now() }, { expirationTtl: RELEASED_TTL_S });

    const usedIn = Number.isInteger(body?.used) ? body.used : 0;
    const used   = Math.min(Math.max(usedIn, 0), receipt.copies);
    const refund = receipt.copies - used;
    if (refund > 0) {
        const keys = _copyKeys(auth.userId, receipt.wk, receipt.mo);
        for (const w of COPY_WINDOWS) {
            const count = (await kvGet(env.SUBSCRIPTIONS, keys[w]))?.count ?? 0;
            await kvPut(env.SUBSCRIPTIONS, keys[w], { count: Math.max(0, count - refund) }, { expirationTtl: COPY_COUNTER_TTL_S });
        }
    }
    // Worked-answer copies go back with the copies that carried them.
    const wRefund = Math.min(receipt.worked ?? 0, refund);
    if (wRefund > 0) {
        const wKeys = _workedKeys(auth.userId, receipt.wk, receipt.mo);
        for (const w of COPY_WINDOWS) {
            const count = (await kvGet(env.SUBSCRIPTIONS, wKeys[w]))?.count ?? 0;
            await kvPut(env.SUBSCRIPTIONS, wKeys[w], { count: Math.max(0, count - wRefund) }, { expirationTtl: COPY_COUNTER_TTL_S });
        }
    }
    return json({ refunded: refund, workedRefunded: wRefund }, 200, env, request);
}

function _intEnv(v, dflt) {
    const n = parseInt(v, 10);
    return Number.isFinite(n) && n > 0 ? n : dflt;
}

async function sha256Hex(str) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}

// Verifies the Bearer token; returns its payload (userId resolved to the account) or null.
async function authenticate(request, env) {
    const token = _extractBearer(request);
    if (!token || !env.JWT_SECRET) return null;
    try {
        const payload = await verifyJwt(token, env.JWT_SECRET);
        if (!payload?.userId) return null;
        return { ...payload, userId: await canonicalUserId(env, payload.userId) };
    } catch {
        return null;   // malformed token
    }
}

// ---- Accounts ------------------------------------------------
// A signed-in user has an account id, `acct:<uuid>`. Everything per user (tier,
// Stripe customer, copy allowance) lives under that id. An anonymous browser id
// that signs in becomes an alias for its account, so a token issued before
// sign-in keeps working and resolves to the account.
//   alias:{anonUserId}          → { to: accountId }
//   account:{accountId}         → { email, providers[], createdAt }
//   email:{email}               → { userId }
//   ident:{provider}:{subject}  → { userId }

async function canonicalUserId(env, userId) {
    const alias = await kvGet(env.SUBSCRIPTIONS, `alias:${userId}`);
    return typeof alias?.to === 'string' ? alias.to : userId;
}

/** A trimmed, lower-cased address, or null when it does not look like one. */
function normaliseEmail(value) {
    const email = String(value ?? '').trim().toLowerCase();
    return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

/**
 * The account for an exact provider identity, or for a verified email, created
 * if absent. The caller must have verified the email (a magic link, or a
 * provider that confirms it). With `linkByEmail: false` the email is recorded on
 * the account but never used to find one, so a sign-in with that provider never
 * joins an account that another method created.
 */
async function findOrCreateAccount(env, { email = null, provider = null, subject = null, linkByEmail = true }) {
    if (provider && subject) {
        const hit = await kvGet(env.SUBSCRIPTIONS, `ident:${provider}:${subject}`);
        if (hit?.userId) return hit.userId;
    }
    const byEmail = email && linkByEmail ? await kvGet(env.SUBSCRIPTIONS, `email:${email}`) : null;
    const userId  = byEmail?.userId ?? `acct:${crypto.randomUUID()}`;
    const account = (await kvGet(env.SUBSCRIPTIONS, `account:${userId}`))
        ?? { email: null, providers: [], createdAt: Date.now() };
    if (email && !account.email) account.email = email;
    if (provider && !account.providers.includes(provider)) account.providers.push(provider);
    await kvPut(env.SUBSCRIPTIONS, `account:${userId}`, account);
    if (email && linkByEmail) await kvPut(env.SUBSCRIPTIONS, `email:${email}`, { userId });
    if (provider && subject) await kvPut(env.SUBSCRIPTIONS, `ident:${provider}:${subject}`, { userId });
    return userId;
}

/**
 * Moves an anonymous browser's Pro subscription and this week's and month's copy
 * counts onto the account, then aliases the anonymous id to it.
 * Returns 'claimed', 'already', 'conflict' (both sides hold a subscription, so
 * nothing moves) or 'none' (no anonymous id to claim).
 */
async function claimAnonymous(env, anonId, userId) {
    if (!anonId || anonId === userId || !anonId.startsWith('anon:')) return 'none';
    if (await kvGet(env.SUBSCRIPTIONS, `alias:${anonId}`)) return 'already';
    const anon = await kvGet(env.SUBSCRIPTIONS, `user:${anonId}`);
    const acct = await kvGet(env.SUBSCRIPTIONS, `user:${userId}`);
    if (anon?.customerId && acct?.customerId && anon.customerId !== acct.customerId) return 'conflict';
    if (anon?.customerId && !acct?.customerId) {
        await kvPut(env.SUBSCRIPTIONS, `user:${userId}`, { customerId: anon.customerId, tier: anon.tier });
        const sub = await kvGet(env.SUBSCRIPTIONS, `customer:${anon.customerId}`);
        if (sub) await kvPut(env.SUBSCRIPTIONS, `customer:${anon.customerId}`, { ...sub, userId });
    }
    // Carry the higher of the two counts, so signing in does not reset the allowance.
    const now  = new Date();
    const from = _copyKeys(anonId, weekKey(now), sydneyMonthKey(now));
    const to   = _copyKeys(userId, weekKey(now), sydneyMonthKey(now));
    for (const w of COPY_WINDOWS) {
        const a = (await kvGet(env.SUBSCRIPTIONS, from[w]))?.count ?? 0;
        const b = (await kvGet(env.SUBSCRIPTIONS, to[w]))?.count ?? 0;
        if (a > b) await kvPut(env.SUBSCRIPTIONS, to[w], { count: a }, { expirationTtl: COPY_COUNTER_TTL_S });
    }
    await kvPut(env.SUBSCRIPTIONS, `alias:${anonId}`, { to: userId });
    return 'claimed';
}

/** A session token for a user id, with the tier and customer read from KV. */
async function issueSession(env, userId, claim = 'none') {
    const record  = await kvGet(env.SUBSCRIPTIONS, `user:${userId}`);
    const account = await kvGet(env.SUBSCRIPTIONS, `account:${userId}`);
    const tier      = record?.tier ?? TIER.FREE;
    const expiresAt = Date.now() + TOKEN_TTL_MS;
    const token = await signJwt(
        { userId, tier, ...(record?.customerId ? { customerId: record.customerId } : {}) },
        expiresAt, env.JWT_SECRET);
    return { userId, tier, token, expiresAt, email: account?.email ?? null, claim };
}

// ---- Sign-in: email links and POST /api/auth/complete --------
// A sign-in is a one-time token held in KV under its SHA-256, so the stored
// value cannot be replayed. The link opens the app (not the worker) with the
// token, so an email scanner that pre-fetches links does not use it up.
//   signin:{sha256(token)} → { kind:'email', email, claimFrom, expiresAt, used? }
//                          | { kind:'oauth', userId, claim, expiresAt, used? }
// Requires RESEND_API_KEY and AUTH_FROM_EMAIL (secret / var) and APP_URL.

const SIGNIN_TTL_MS                   = 15 * 60 * 1000;
const SIGNIN_EMAILS_PER_ADDRESS_HOUR  = 3;

function _signinConfigured(env) {
    return !!(env.RESEND_API_KEY && env.AUTH_FROM_EMAIL && env.APP_URL);
}

function _randomToken() {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    return b64url(bytes);
}

// The user id on a Bearer token before any alias is applied, or null.
async function _bearerRawUserId(request, env) {
    const token = _extractBearer(request);
    if (!token || !env.JWT_SECRET) return null;
    const payload = await verifyJwt(token, env.JWT_SECRET).catch(() => null);
    return payload?.userId ?? null;
}

async function _issueSigninToken(env, record, ttlMs = SIGNIN_TTL_MS) {
    const token = _randomToken();
    await kvPut(env.SUBSCRIPTIONS, `signin:${await sha256Hex(token)}`,
        { ...record, expiresAt: Date.now() + ttlMs }, { expirationTtl: Math.ceil(ttlMs / 1000) });
    return token;
}

async function sendSignInEmail(env, to, link) {
    const resp = await fetch('https://api.resend.com/emails', {
        method:  'POST',
        headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
        body:    JSON.stringify({
            from:    env.AUTH_FROM_EMAIL,
            to:      [to],
            subject: 'Your Puzzle Suite sign-in link',
            text:    `Use this link to sign in to Puzzle Suite. It works once and expires in 15 minutes:\n\n${link}\n\n`
                   + 'If you did not ask for it, you can ignore this email.',
        }),
    }).catch(() => null);
    return !!resp?.ok;
}

// ---- POST /api/auth/email/start -----------------------------
// Body: { email }. Sends a sign-in link. Answers the same whether or not the
// address has an account, so the endpoint does not reveal who is registered.
// A signed-in-anonymous browser (Bearer, anon token) has its Pro and allowance
// moved to the account when the link is used.
// Returns: { sent: true } · 400 bad address · 429 rate limited · 502 mail failed · 503 not set up

async function handleEmailStart(request, env) {
    if (!_signinConfigured(env)) {
        return json({ error: 'Email sign-in is not set up yet' }, 503, env, request);
    }
    const email = normaliseEmail((await _readJson(request))?.email);
    if (!email) return json({ error: 'Enter a valid email address' }, 400, env, request);

    const now  = new Date();
    const ip   = request.headers.get('CF-Connecting-IP') ?? 'unknown';
    const ipKey   = `signin-ip:${await sha256Hex(ip)}:${now.toISOString().slice(0, 10)}`;
    const mailKey = `signin-mail:${await sha256Hex(email)}:${now.toISOString().slice(0, 13)}`;
    const ipUsed   = (await kvGet(env.SUBSCRIPTIONS, ipKey))?.count ?? 0;
    const mailUsed = (await kvGet(env.SUBSCRIPTIONS, mailKey))?.count ?? 0;
    if (mailUsed >= SIGNIN_EMAILS_PER_ADDRESS_HOUR || ipUsed >= _intEnv(env.SIGNIN_EMAILS_PER_IP_DAILY, 20)) {
        return json({ error: 'Too many sign-in links requested. Try again later.' }, 429, env, request);
    }
    await kvPut(env.SUBSCRIPTIONS, ipKey,   { count: ipUsed + 1 },   { expirationTtl: 2 * 24 * 60 * 60 });
    await kvPut(env.SUBSCRIPTIONS, mailKey, { count: mailUsed + 1 }, { expirationTtl: 2 * 60 * 60 });

    const bearerUser = await _bearerRawUserId(request, env);
    const token = await _issueSigninToken(env, {
        kind:      'email',
        email,
        claimFrom: bearerUser?.startsWith('anon:') ? bearerUser : null,
    });
    const link = `${env.APP_URL}/puzzle-suite.html?signin=${token}`;
    if (!await sendSignInEmail(env, email, link)) {
        return json({ error: 'The sign-in email could not be sent. Try again shortly.' }, 502, env, request);
    }
    return json({ sent: true }, 200, env, request);
}

// ---- POST /api/auth/complete --------------------------------
// Body: { token }. Uses a sign-in token once and returns a session for the account.
// Returns: { userId, tier, token, expiresAt, email, claim } · 400 expired or used

async function handleComplete(request, env) {
    const token = (await _readJson(request))?.token;
    if (typeof token !== 'string' || token.length < 20 || token.length > 200) {
        return json({ error: 'This sign-in link is not valid' }, 400, env, request);
    }
    const key    = `signin:${await sha256Hex(token)}`;
    const record = await kvGet(env.SUBSCRIPTIONS, key);
    if (!record || record.used || !(record.expiresAt > Date.now())) {
        return json({ error: 'This sign-in link has expired or was already used. Request a new one.' }, 400, env, request);
    }
    await kvPut(env.SUBSCRIPTIONS, key, { ...record, used: true }, { expirationTtl: 300 });

    let userId;
    let claim = 'none';
    if (record.kind === 'email') {
        userId = await findOrCreateAccount(env, { email: record.email, provider: 'email' });
        claim  = await claimAnonymous(env, record.claimFrom, userId);
    } else {
        userId = record.userId;            // a provider sign-in, already linked by its callback
        claim  = record.claim ?? 'none';
    }
    return json(await issueSession(env, userId, claim), 200, env, request);
}

// ---- Sign in with Google and Microsoft ------------------------
// Authorisation code flow with PKCE (S256) and a nonce. The state, the PKCE
// verifier and the nonce are held server-side under the state's hash, and the
// state is single use. The id_token comes straight from the token endpoint over
// TLS, so its signature is not re-checked (OpenID Connect Core 3.1.3.7); its
// issuer, audience, expiry, nonce and email claims are checked instead.
// Microsoft uses the common endpoint, so school, work and personal accounts
// can all sign in; its issuer is per tenant and is checked against `tid`.
//   oauth:{sha256(state)}  → { provider, verifier, nonce, claim, expiresAt, used? }
//   signin:{sha256(token)} → { kind:'oauth', userId, claim, expiresAt, used? }
// Requires GOOGLE_CLIENT_ID / MICROSOFT_CLIENT_ID (vars), GOOGLE_CLIENT_SECRET /
// MICROSOFT_CLIENT_SECRET (secrets) and APP_URL. The redirect URI is
// <worker origin>/api/auth/oauth/callback/<provider>, and must be registered with the provider.

const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

// linksByEmail: a sign-in with this provider may join an existing account with
// the same address. Google confirms the address is verified, so it may. Microsoft
// does not confirm it in the id_token (a tenant admin can set any address), so
// a Microsoft sign-in never joins by email (decision, 2026-12-12).
const OAUTH_PROVIDERS = {
    google: {
        label:        'Google',
        idVar:        'GOOGLE_CLIENT_ID',
        secretVar:    'GOOGLE_CLIENT_SECRET',
        authUrl:      'https://accounts.google.com/o/oauth2/v2/auth',
        tokenUrl:     'https://oauth2.googleapis.com/token',
        linksByEmail: true,
    },
    microsoft: {
        label:        'Microsoft',
        idVar:        'MICROSOFT_CLIENT_ID',
        secretVar:    'MICROSOFT_CLIENT_SECRET',
        authUrl:      'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
        tokenUrl:     'https://login.microsoftonline.com/common/oauth2/v2.0/token',
        linksByEmail: false,
    },
};

function _oauthConfigured(env, name) {
    const p = Object.hasOwn(OAUTH_PROVIDERS, name) ? OAUTH_PROVIDERS[name] : null;
    return !!(p && env[p.idVar] && env[p.secretVar] && env.APP_URL);
}

function _oauthRedirectUri(request, name) {
    return `${new URL(request.url).origin}/api/auth/oauth/callback/${name}`;
}

async function sha256Bytes(str) {
    return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str)));
}

/** Back to the app with the outcome in its query: ?signin=<token> or ?signin_error=<reason>. */
function _appRedirect(env, query) {
    return new Response(null, {
        status:  302,
        headers: { Location: `${env.APP_URL}/puzzle-suite.html?${query}`, 'Cache-Control': 'no-store' },
    });
}

/** The payload of a JWT, without checking its signature, or null. */
function _decodeIdToken(jwt) {
    const parts = typeof jwt === 'string' ? jwt.split('.') : [];
    if (parts.length !== 3) return null;
    try {
        return JSON.parse(new TextDecoder().decode(b64urlDecode(parts[1])));
    } catch {
        return null;
    }
}

/**
 * Checks the claims of an id_token from the token endpoint. Returns
 * { ok:true, email, subject } or { ok:false, reason } where reason is one of
 * 'invalid', 'unverified' (Google reports the address as not verified) or
 * 'noemail' (a Microsoft account with no address to sign in with).
 */
export function validateIdClaims(claims, { provider, clientId, nonce, now = Date.now() }) {
    const invalid = { ok: false, reason: 'invalid' };
    if (!claims || typeof claims !== 'object') return invalid;
    const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!audiences.includes(clientId)) return invalid;
    if (typeof claims.exp !== 'number' || claims.exp * 1000 <= now) return invalid;
    if (claims.nonce !== nonce) return invalid;
    if (typeof claims.sub !== 'string' || !claims.sub) return invalid;

    if (provider === 'google') {
        const issuerOk = claims.iss === 'https://accounts.google.com' || claims.iss === 'accounts.google.com';
        if (!issuerOk) return invalid;
        if (claims.email_verified !== true && claims.email_verified !== 'true') return { ok: false, reason: 'unverified' };
        const email = normaliseEmail(claims.email);
        return email ? { ok: true, email, subject: claims.sub } : invalid;
    }
    if (provider === 'microsoft') {
        // The issuer is https://login.microsoftonline.com/<tid>/v2.0 for every account type.
        const m = typeof claims.iss === 'string'
            ? /^https:\/\/login\.microsoftonline\.com\/([0-9a-f-]{36})\/v2\.0$/i.exec(claims.iss)
            : null;
        if (!m || typeof claims.tid !== 'string' || claims.tid.toLowerCase() !== m[1].toLowerCase()) return invalid;
        const email = normaliseEmail(claims.email ?? claims.preferred_username);
        return email ? { ok: true, email, subject: claims.sub } : { ok: false, reason: 'noemail' };
    }
    return invalid;
}

// ---- POST /api/auth/oauth/start -----------------------------
// Body: { provider: 'google' | 'microsoft' }. Optional Bearer: an anonymous
// browser's Pro and allowance move to the account when the sign-in completes.
// Returns: { url } — the provider's consent page · 400 unknown provider · 429 · 503 not set up

async function handleOAuthStart(request, env) {
    const name = (await _readJson(request))?.provider;
    if (!Object.hasOwn(OAUTH_PROVIDERS, name)) {
        return json({ error: 'Choose Google or Microsoft' }, 400, env, request);
    }
    if (!_oauthConfigured(env, name)) {
        return json({ error: `Sign in with ${OAUTH_PROVIDERS[name].label} is not set up yet` }, 503, env, request);
    }
    const ip      = request.headers.get('CF-Connecting-IP') ?? 'unknown';
    const ipKey   = `oauth-ip:${await sha256Hex(ip)}:${new Date().toISOString().slice(0, 10)}`;
    const ipUsed  = (await kvGet(env.SUBSCRIPTIONS, ipKey))?.count ?? 0;
    if (ipUsed >= _intEnv(env.OAUTH_STARTS_PER_IP_DAILY, 60)) {
        return json({ error: 'Too many sign-in attempts. Try again later.' }, 429, env, request);
    }
    await kvPut(env.SUBSCRIPTIONS, ipKey, { count: ipUsed + 1 }, { expirationTtl: 2 * 24 * 60 * 60 });

    const p         = OAUTH_PROVIDERS[name];
    const state     = _randomToken();
    const nonce     = _randomToken();
    const verifier  = _randomToken();
    const challenge = b64url(await sha256Bytes(verifier));
    const bearerUser = await _bearerRawUserId(request, env);
    await kvPut(env.SUBSCRIPTIONS, `oauth:${await sha256Hex(state)}`, {
        provider:  name,
        verifier,
        nonce,
        claim:     bearerUser?.startsWith('anon:') ? bearerUser : null,
        expiresAt: Date.now() + OAUTH_STATE_TTL_MS,
    }, { expirationTtl: Math.ceil(OAUTH_STATE_TTL_MS / 1000) });

    const url = new URL(p.authUrl);
    url.search = new URLSearchParams({
        client_id:             env[p.idVar],
        redirect_uri:          _oauthRedirectUri(request, name),
        response_type:         'code',
        scope:                 'openid email profile',
        state,
        nonce,
        code_challenge:        challenge,
        code_challenge_method: 'S256',
        prompt:                'select_account',
    }).toString();
    return json({ url: url.toString() }, 200, env, request);
}

// ---- GET /api/auth/oauth/callback/:provider -----------------
// The provider redirects the browser here. Every outcome is a redirect to the
// app: ?signin=<token> on success (the app then calls /api/auth/complete) or
// ?signin_error=<reason> ('cancelled', 'invalid', 'unverified', 'noemail', 'exchange').

async function handleOAuthCallback(request, env, name) {
    if (!_oauthConfigured(env, name)) {
        return new Response('Sign-in is not set up', { status: 503 });
    }
    const q = new URL(request.url).searchParams;
    if (q.get('error')) return _appRedirect(env, 'signin_error=cancelled');

    const code  = q.get('code');
    const state = q.get('state');
    if (!code || !state || code.length > 2000 || state.length > 200) {
        return _appRedirect(env, 'signin_error=invalid');
    }
    const key = `oauth:${await sha256Hex(state)}`;
    const st  = await kvGet(env.SUBSCRIPTIONS, key);
    if (!st || st.used || !(st.expiresAt > Date.now())) return _appRedirect(env, 'signin_error=invalid');
    await kvPut(env.SUBSCRIPTIONS, key, { ...st, used: true }, { expirationTtl: 300 });
    if (st.provider !== name) return _appRedirect(env, 'signin_error=invalid');

    const p = OAUTH_PROVIDERS[name];
    let idToken;
    try {
        const resp = await fetch(p.tokenUrl, {
            method:  'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body:    new URLSearchParams({
                grant_type:    'authorization_code',
                code,
                redirect_uri:  _oauthRedirectUri(request, name),
                client_id:     env[p.idVar],
                client_secret: env[p.secretVar],
                code_verifier: st.verifier,
            }),
            signal:  AbortSignal.timeout(10000),
        });
        if (!resp.ok) return _appRedirect(env, 'signin_error=exchange');
        idToken = (await resp.json())?.id_token;
    } catch {
        return _appRedirect(env, 'signin_error=exchange');
    }

    const check = validateIdClaims(_decodeIdToken(idToken), {
        provider: name, clientId: env[p.idVar], nonce: st.nonce,
    });
    if (!check.ok) return _appRedirect(env, `signin_error=${check.reason}`);

    const userId = await findOrCreateAccount(env, {
        email: check.email, provider: name, subject: check.subject, linkByEmail: p.linksByEmail,
    });
    const claim  = await claimAnonymous(env, st.claim, userId);
    const token  = await _issueSigninToken(env, { kind: 'oauth', userId, claim }, 2 * 60 * 1000);
    return _appRedirect(env, `signin=${token}`);
}

// ---- POST /api/portal ---------------------------------------
// Body: { returnUrl? }
// Returns: { url } — Stripe Customer Portal URL

async function handlePortal(request, env) {
    const token = _extractBearer(request);
    if (!token) return json({ error: 'Unauthorized' }, 401, env, request);

    const payload = await verifyJwt(token, env.JWT_SECRET);
    if (!payload?.userId) return json({ error: 'Invalid or expired token' }, 401, env, request);

    const userId     = await canonicalUserId(env, payload.userId);
    const record     = await kvGet(env.SUBSCRIPTIONS, `user:${userId}`);
    const customerId = record?.customerId ?? payload.customerId;
    if (!customerId) {
        return json({ error: 'No billing account linked to this session' }, 400, env, request);
    }

    const { returnUrl } = await request.json().catch(() => ({}));

    // Validate returnUrl belongs to our app.
    const safeReturn = (returnUrl && _isAllowedUrl(returnUrl, env))
        ? returnUrl
        : (env.APP_URL || '');

    const params = new URLSearchParams({
        customer:   customerId,
        return_url: safeReturn,
    });

    const portalSession = await stripePost(env, '/v1/billing_portal/sessions', params);
    return json({ url: portalSession.url }, 200, env, request);
}

// ---- POST /api/webhooks -------------------------------------
// Verifies the Stripe-Signature header before processing any event.
// Returns 200 immediately for unhandled event types (Stripe expects 200).

async function handleWebhook(request, env) {
    const body      = await request.text();
    const signature = request.headers.get('stripe-signature') ?? '';

    const event = await verifyWebhookSignature(body, signature, env.STRIPE_WEBHOOK_SECRET);
    if (!event) {
        // Return 400 so Stripe knows the signature failed (it will retry).
        return new Response(JSON.stringify({ error: 'Invalid signature' }), {
            status:  400,
            headers: { 'Content-Type': 'application/json' },
        });
    }

    switch (event.type) {
        case 'checkout.session.completed': {
            // Backstop for /api/verify: a buyer who pays and closes the tab
            // before the redirect still gets Pro on the id that started checkout.
            const session = event.data.object;
            const subId   = _idOf(session.subscription);
            if (session.mode === 'subscription' && subId) {
                const sub = await stripeGet(env, `/v1/subscriptions/${subId}`);
                await _upsertSubscription(env, sub,
                    session.metadata?.userId || session.client_reference_id || null);
            }
            break;
        }

        case 'customer.subscription.created':
        case 'customer.subscription.updated':
            await _upsertSubscription(env, event.data.object);
            break;

        case 'customer.subscription.deleted': {
            const sub        = event.data.object;
            const customerId = _idOf(sub.customer);
            const record     = await kvGet(env.SUBSCRIPTIONS, `customer:${customerId}`);
            if (record) {
                await Promise.all([
                    kvPut(env.SUBSCRIPTIONS, `customer:${customerId}`, {
                        ...record, tier: 'free', status: 'canceled',
                    }),
                    record.userId
                        ? kvPut(env.SUBSCRIPTIONS, `user:${record.userId}`, { customerId, tier: 'free' })
                        : Promise.resolve(),
                ]);
            }
            break;
        }

        case 'invoice.payment_succeeded': {
            // Renewal — re-sync subscription status from Stripe in case the plan changed.
            // Basil moved the subscription id to parent.subscription_details;
            // the old top-level field is read too, for older endpoint versions.
            const invoice = event.data.object;
            const subId   = _idOf(invoice.parent?.subscription_details?.subscription ?? invoice.subscription);
            if (subId) {
                const sub = await stripeGet(env, `/v1/subscriptions/${subId}`);
                await _upsertSubscription(env, sub);
            }
            break;
        }

        // invoice.payment_failed: leave tier active.
        // Stripe retries several times before firing subscription.deleted.
        // checkout.session.completed: handled by /api/verify (client-initiated).
        default:
            break;
    }

    // Always return 200 with no CORS headers — Stripe sends webhooks server-to-server.
    return new Response(JSON.stringify({ received: true }), {
        status:  200,
        headers: { 'Content-Type': 'application/json' },
    });
}

// ---- Stripe API helpers -------------------------------------

const STRIPE_API     = 'https://api.stripe.com';
// Stripe version ids carry the release name ("2025-04-30.basil"); a bare date
// is not a version Stripe knows. The webhook endpoint should be registered with
// the same version, so event payloads have the shapes this file reads.
const DEFAULT_STRIPE_API_VERSION = '2025-04-30.basil';

function _stripeHeaders(env, extra = {}) {
    return {
        Authorization:   `Bearer ${env.STRIPE_SECRET_KEY}`,
        'Stripe-Version': env.STRIPE_API_VERSION || DEFAULT_STRIPE_API_VERSION,
        ...extra,
    };
}

async function stripeGet(env, path) {
    const resp = await fetch(`${STRIPE_API}${path}`, {
        headers: _stripeHeaders(env),
    });
    const data = await resp.json();
    if (!resp.ok) throw new Error(`Stripe ${resp.status}: ${data.error?.message ?? path}`);
    return data;
}

async function stripePost(env, path, params, idempotencyKey = '') {
    const headers = _stripeHeaders(env, {
        'Content-Type': 'application/x-www-form-urlencoded',
    });
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;

    const resp = await fetch(`${STRIPE_API}${path}`, {
        method:  'POST',
        headers,
        body:    params.toString(),
    });
    const data = await resp.json();
    if (!resp.ok) throw new Error(`Stripe ${resp.status}: ${data.error?.message ?? path}`);
    return data;
}

// ---- Webhook signature verification -------------------------
// Implements the Stripe-Signature header check using Web Crypto (no SDK needed).

async function verifyWebhookSignature(payload, header, secret) {
    if (!secret) return null;

    // Parse "t=timestamp,v1=hex_sig" — split on first '=' only per segment.
    const parts = {};
    for (const segment of header.split(',')) {
        const eq  = segment.indexOf('=');
        if (eq === -1) continue;
        parts[segment.slice(0, eq).trim()] = segment.slice(eq + 1);
    }

    const timestamp = parts['t'];
    const expected  = parts['v1'];
    if (!timestamp || !expected) return null;

    // Reject events older than 5 minutes (replay-attack guard).
    if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return null;

    const key = await crypto.subtle.importKey(
        'raw',
        new TextEncoder().encode(secret),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign']
    );
    const sigBuf  = await crypto.subtle.sign(
        'HMAC', key, new TextEncoder().encode(`${timestamp}.${payload}`)
    );
    const computed = Array.from(new Uint8Array(sigBuf))
        .map(b => b.toString(16).padStart(2, '0'))
        .join('');

    if (!timingSafeEqual(computed, expected)) return null;

    try { return JSON.parse(payload); } catch { return null; }
}

// Constant-time string comparison — prevents timing side-channels on the
// webhook signature check (compare every char regardless of mismatches).
function timingSafeEqual(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return diff === 0;
}

// ---- JWT helpers (HMAC-SHA-256) -----------------------------

async function signJwt(payload, expiresAt, secret) {
    const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
    const claims = b64url(JSON.stringify({
        ...payload,
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(expiresAt / 1000),
    }));
    const data   = `${header}.${claims}`;
    const key    = await _hmacKey(secret);
    const sigBuf = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data));
    return `${data}.${b64url(new Uint8Array(sigBuf))}`;
}

async function verifyJwt(token, secret) {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [header, claims, sig] = parts;
    const key   = await _hmacKey(secret);
    const valid = await crypto.subtle.verify(
        'HMAC', key,
        b64urlDecode(sig),
        new TextEncoder().encode(`${header}.${claims}`)
    );
    if (!valid) return null;
    const payload = JSON.parse(new TextDecoder().decode(b64urlDecode(claims)));
    if (payload.exp && Date.now() / 1000 > payload.exp) return null;
    return payload;
}

async function _hmacKey(secret) {
    return crypto.subtle.importKey(
        'raw',
        new TextEncoder().encode(secret),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign', 'verify']
    );
}

// Safe base64url encoding — avoids spread-operator stack overflow on large buffers.
function b64url(data) {
    const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
    let binary  = '';
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlDecode(str) {
    const padded = str.replace(/-/g, '+').replace(/_/g, '/')
        .padEnd(str.length + (4 - str.length % 4) % 4, '=');
    return Uint8Array.from(atob(padded), c => c.charCodeAt(0));
}

// ---- KV helpers ---------------------------------------------

async function kvGet(kv, key) {
    if (!kv) return null;
    const raw = await kv.get(key);
    if (!raw) return null;
    try { return JSON.parse(raw); } catch { return null; }
}

async function kvPut(kv, key, value, options = {}) {
    if (!kv) return;
    await kv.put(key, JSON.stringify(value), options);
}

// ---- Misc helpers -------------------------------------------

function json(data, status = 200, env, request) {
    return new Response(JSON.stringify(data), {
        status,
        headers: {
            ...corsHeaders(env, request),
            'Content-Type': 'application/json',
        },
    });
}

function _extractBearer(request) {
    const auth = request.headers.get('Authorization') ?? '';
    return auth.startsWith('Bearer ') ? auth.slice(7) : null;
}

// Returns 'pro' for active, trialing, and past_due subscriptions.
// past_due means Stripe is still retrying the payment — keep the user on Pro
// during that grace period rather than cutting them off mid-retry cycle.
// Returns 'free' for canceled, unpaid, incomplete_expired, or absent sub.
function _tierFromSubscription(sub) {
    if (!sub) return 'free';
    return (sub.status === 'active' || sub.status === 'trialing' || sub.status === 'past_due')
        ? 'pro'
        : 'free';
}

// One Stripe account can bill several apps, and each app's webhook endpoint
// receives every subscription event on the account. A subscription belongs to
// this worker when it is tagged with this app (metadata.app, set at checkout)
// or holds one of this worker's own prices. With no prices configured (local
// dev) and no tag, it is accepted, as before.
export const APP_ID = 'puzzle-suite';

function isOwnSubscription(env, sub) {
    const tag = sub?.metadata?.app;
    if (tag) return tag === APP_ID;
    const known = new Set([env.PRICE_PRO_MONTHLY, env.PRICE_PRO_YEARLY].filter(Boolean));
    if (known.size === 0) return true;
    const items = sub?.items?.data;
    if (!Array.isArray(items)) return false;
    return items.some(item => known.has(_idOf(item?.price)));
}

// Returns true if the URL's origin matches our known APP_URL.
// If APP_URL is unset (local dev), all URLs are allowed.
function _isAllowedUrl(url, env) {
    if (!env.APP_URL) return true;
    try {
        return new URL(url).origin === new URL(env.APP_URL).origin;
    } catch {
        return false;
    }
}

// A Stripe field that may be an id or an expanded object.
function _idOf(v) {
    return typeof v === 'string' ? v : (v?.id ?? null);
}

// Sync one subscription into KV. The owner is the user already linked to the
// customer; failing that, the user id the worker wrote into the checkout
// (session or subscription metadata), so a webhook that beats /api/verify, or
// arrives when the buyer never came back, still lands on the right user.
async function _upsertSubscription(env, sub, fallbackUserId = null) {
    const customerId = _idOf(sub.customer);
    if (!customerId) return;
    // Another app's subscription on the same Stripe account (Maths Suite shares
    // it): leave it alone, so it never gives Pro here.
    if (!isOwnSubscription(env, sub)) return;
    const tier       = _tierFromSubscription(sub);
    const record     = (await kvGet(env.SUBSCRIPTIONS, `customer:${customerId}`)) ?? {};
    const linkedId   = record.userId || sub.metadata?.userId || fallbackUserId || null;
    const owner      = linkedId ? await canonicalUserId(env, linkedId) : null;
    const updated    = { ...record, tier, subscriptionId: sub.id, status: sub.status, customerId,
                         ...(owner ? { userId: owner } : {}) };
    await Promise.all([
        kvPut(env.SUBSCRIPTIONS, `customer:${customerId}`, updated),
        owner ? kvPut(env.SUBSCRIPTIONS, `user:${owner}`, { customerId, tier }) : Promise.resolve(),
    ]);
}

// Exposed for unit tests (test/stripe-worker.test.mjs); Workers ignore extras.
export { isOwnSubscription, signJwt, verifyJwt, verifyWebhookSignature, normaliseEmail, findOrCreateAccount, claimAnonymous, issueSession, _issueSigninToken };

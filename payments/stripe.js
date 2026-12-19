// =============================================================
// payments/stripe.js — Client-side Stripe integration hooks
//
// Architecture:
//   Browser → Cloudflare Worker (/api/*) → Stripe API
//
//   initiateCheckout()    POST /api/checkout → Stripe-hosted Checkout URL → redirect
//   handleCheckoutReturn() reads ?stripe_session=, POSTs to /api/verify, sets session
//   openCustomerPortal()  POST /api/portal   → portal URL → redirect
//   refreshSession()      GET  /api/me        → re-validate token on app startup
//   ensureIdentity()      POST /api/identity  → server-issued anonymous user token
//   reserveCopies()       POST /api/copies/reserve → weekly and monthly copy allowance
//   releaseCopies()       POST /api/copies/release → give back copies an export did not use
//
// STRIPE_CONFIG lives in payments/config.js.
// Stripe secret keys are stored only in Cloudflare Worker secrets (never here).
// =============================================================

import { STRIPE_CONFIG, TIER } from './config.js';
import { getSession, setSession } from './session.js';
import { reserveOutcome } from './copies.js';

const RETURN_PARAM = 'stripe_session';

// ---- Public API ---------------------------------------------

/**
 * Redirect the user to Stripe Checkout for the given tier and billing interval.
 *
 * @param {'pro'} [tier]
 * @param {'monthly'|'yearly'} [interval='monthly']
 * @throws {Error} if the worker URL is not configured or the request fails
 */
export async function initiateCheckout(tier = TIER.PRO, interval = 'monthly') {
    if (!STRIPE_CONFIG.workerUrl) {
        throw new Error('Payment system not yet configured.');
    }

    const priceId = interval === 'yearly'
        ? STRIPE_CONFIG.prices.proYearly
        : STRIPE_CONFIG.prices.proMonthly;

    if (!priceId) {
        throw new Error(`No price ID configured for interval: ${interval}`);
    }

    // successUrl uses Stripe's template literal — the worker substitutes the
    // real session_id before redirecting the browser.
    const base       = `${window.location.origin}${window.location.pathname}`;
    const successUrl = `${base}?${RETURN_PARAM}={CHECKOUT_SESSION_ID}`;
    // cancelUrl: strip any existing query params so the user returns cleanly.
    const cancelUrl  = base;

    // The worker binds the purchase to the identity in the Bearer token and
    // rejects a mismatching userId, so make sure we hold a server-issued one.
    const session = await ensureIdentity();
    if (!session?.token) throw new Error('Could not establish a secure session. Please try again.');
    const resp = await fetch(`${STRIPE_CONFIG.workerUrl}/api/checkout`, {
        method:  'POST',
        headers: {
            'Content-Type':  'application/json',
            'Authorization': `Bearer ${session.token}`,
        },
        body:    JSON.stringify({
            priceId,
            tier,
            userId:     session.userId ?? null,
            successUrl,
            cancelUrl,
        }),
    });

    // Already paying: a second checkout would charge twice, so the worker
    // refuses it. Switching monthly/yearly happens in the billing portal.
    if (resp.status === 409) {
        await openCustomerPortal();
        return;
    }

    if (!resp.ok) {
        const err = await resp.text().catch(() => resp.statusText);
        throw new Error(`Checkout request failed (${resp.status}): ${err}`);
    }

    const { url } = await resp.json();
    window.location.href = url;
}

// Verify can briefly answer 402 or fail while Stripe finishes the payment, so
// it is tried a few times. Waits are injectable for tests.
const VERIFY_WAITS_MS = [0, 1500, 3000];

export async function _verifyCheckout(sessionId, waits = VERIFY_WAITS_MS) {
    for (const wait of waits) {
        if (wait) await new Promise(r => setTimeout(r, wait));
        try {
            const resp = await fetch(`${STRIPE_CONFIG.workerUrl}/api/verify`, {
                method:  'POST',
                headers: { 'Content-Type': 'application/json' },
                body:    JSON.stringify({ sessionId }),
            });
            if (resp.ok) return resp.json();
            // 400 is a malformed or unknown session, 403 a checkout for another
            // app on the shared Stripe account: retrying won't help either.
            if (resp.status === 400 || resp.status === 403) return null;
            console.warn('[Stripe] Session verification returned', resp.status);
        } catch (e) {
            console.warn('[Stripe] Session verification failed:', e);
        }
    }
    return null;
}

/**
 * Call once on page load — before restoring saved state — so the UI reflects
 * the newly-purchased tier on the very first render.
 *
 * Detects a returning Stripe session (?stripe_session=xxx), verifies it with
 * the worker via POST (keeping the session ID out of server access logs), then
 * stores the resulting JWT in localStorage.
 *
 * @returns {Promise<boolean>} true if a successful checkout was processed
 */
export async function handleCheckoutReturn() {
    const params    = new URLSearchParams(window.location.search);
    const sessionId = params.get(RETURN_PARAM);
    if (!sessionId || !STRIPE_CONFIG.workerUrl) return false;

    // Remove the param immediately so a hard-refresh doesn't re-trigger verify.
    window.history.replaceState({}, '', window.location.pathname + window.location.hash);

    try {
        const data = await _verifyCheckout(sessionId);
        if (data?.tier && data.token) {
            setSession({
                tier:      data.tier,
                userId:    data.userId   ?? null,
                token:     data.token,
                expiresAt: data.expiresAt ?? null,
            });
            return true;
        }
    } catch (e) {
        console.error('[Stripe] handleCheckoutReturn error:', e);
    }
    return false;
}

/**
 * Redirect the user to the Stripe Customer Portal to manage billing,
 * update payment methods, or cancel their subscription.
 * The user must have a valid session token (set after a successful checkout).
 *
 * @throws {Error} if the portal request fails
 */
export async function openCustomerPortal() {
    if (!STRIPE_CONFIG.workerUrl) {
        throw new Error('Payment system not yet configured.');
    }
    const { token } = getSession();
    if (!token) {
        throw new Error('No active session — complete a checkout first.');
    }

    const resp = await fetch(`${STRIPE_CONFIG.workerUrl}/api/portal`, {
        method:  'POST',
        headers: {
            'Content-Type':  'application/json',
            'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({
            returnUrl: `${window.location.origin}${window.location.pathname}`,
        }),
    });

    if (!resp.ok) {
        const err = await resp.text().catch(() => resp.statusText);
        throw new Error(`Portal request failed (${resp.status}): ${err}`);
    }

    const { url } = await resp.json();
    window.location.href = url;
}

/**
 * Re-validate the stored JWT against the worker on app startup.
 * Updates the local session if the subscription has renewed, been upgraded,
 * or cancelled since the token was issued.
 *
 * Safe to call when workerUrl is not yet configured — it's a no-op.
 * On network failure the existing session is kept; never downgrade silently.
 */
export async function refreshSession() {
    const session = getSession();
    if (!session.token || !STRIPE_CONFIG.workerUrl) return;

    try {
        const resp = await fetch(`${STRIPE_CONFIG.workerUrl}/api/me`, {
            headers: { Authorization: `Bearer ${session.token}` },
        });

        if (!resp.ok) {
            if (resp.status === 401) {
                // Token is invalid or expired — revert to free.
                setSession({ tier: 'free', token: null, expiresAt: null });
            }
            // 403 or other errors: leave session unchanged (subscription may
            // still be within a grace period handled server-side).
            return;
        }

        const data = await resp.json();
        if (data.tier) {
            setSession({
                tier:      data.tier,
                userId:    data.userId ?? session.userId,
                expiresAt: data.expiresAt ?? null,
                // The worker renews a token that is close to expiry (sliding session).
                ...(data.token ? { token: data.token } : {}),
            });
        }
    } catch {
        // Network failure — keep existing session, don't downgrade.
        console.warn('[Stripe] refreshSession: network error, keeping existing session.');
    }
}

/**
 * Returns true when both the worker URL and at least one price ID are set.
 * Used by UI code to decide whether to show the Stripe checkout flow vs a
 * static "coming soon" message.
 */
export function isStripeConfigured() {
    return !!(STRIPE_CONFIG.workerUrl && STRIPE_CONFIG.prices.proMonthly);
}

/**
 * Make sure the browser holds a server-issued identity token (anonymous user
 * id signed by the worker). No-op when a token is already stored. Returns the
 * current session, or null when the worker is unconfigured / unreachable.
 */
export async function ensureIdentity({ workerUrl = STRIPE_CONFIG.workerUrl } = {}) {
    const session = getSession();
    if (session.token) return session;
    if (!workerUrl) return null;
    try {
        const resp = await fetch(`${workerUrl}/api/identity`, { method: 'POST' });
        if (!resp.ok) return null;
        const data = await resp.json();
        if (!data.token || !data.userId) return null;
        // Never overwrite an admin session's tier with the anonymous free tier.
        setSession({
            userId:    data.userId,
            token:     data.token,
            expiresAt: data.expiresAt ?? null,
            ...(session.tier === TIER.ADMIN ? {} : { tier: data.tier ?? TIER.FREE }),
        });
        return getSession();
    } catch {
        return null;
    }
}

/**
 * Reserve copies against this week's and this month's allowance before an export.
 * Only an explicit 429 refuses the export. An unconfigured, unreachable or broken
 * worker, and the admin tier, export without a check: a network problem never
 * stops a teacher.
 *
 * @param {number} copies  the copies the export will hold
 * @param {{worked?: number}} [opts]  worked: how many of them carry a worked-answers copy
 *        (tracked on the account for usage and billing, see WORKED_ALLOWANCE)
 * @returns {Promise<{status:'ok'|'limit'|'unchecked', token:string|null, body:object|null}>}
 *          `token` is the receipt to release if the export does not use its copies.
 */
export async function reserveCopies(copies, { worked = 0 } = {}) {
    const unchecked = { status: 'unchecked', token: null, body: null };
    if (!STRIPE_CONFIG.workerUrl) return unchecked;
    if (getSession().tier === TIER.ADMIN) return unchecked;
    try {
        const session = await ensureIdentity();
        if (!session?.token) return unchecked;
        const resp = await fetch(`${STRIPE_CONFIG.workerUrl}/api/copies/reserve`, {
            method:  'POST',
            headers: { Authorization: `Bearer ${session.token}`, 'Content-Type': 'application/json' },
            body:    JSON.stringify({ copies, worked }),
        });
        if (resp.status === 401) setSession({ token: null, userId: null });  // stale token: re-issue next time
        const body = await resp.json().catch(() => null);
        return reserveOutcome(resp.status, body);
    } catch {
        return unchecked;   // network failure: allow the export
    }
}

/**
 * This week's and month's copy usage from the worker. Reads only an identity the
 * browser already holds, so looking at the page never mints one. Returns null when
 * the worker is unconfigured, offline or uncapped, or there is no identity yet.
 * @returns {Promise<object|null>}
 */
export async function getCopyStatus() {
    if (!STRIPE_CONFIG.workerUrl) return null;
    const token = getSession().token;
    if (!token || getSession().tier === TIER.ADMIN) return null;
    try {
        const resp = await fetch(`${STRIPE_CONFIG.workerUrl}/api/copies`, {
            headers: { Authorization: `Bearer ${token}` },
        });
        if (!resp.ok) return null;
        const body = await resp.json();
        return body?.unlimited ? null : body;
    } catch {
        return null;
    }
}

/**
 * Give back the copies of a receipt that the export did not use (for example,
 * the export failed). The worker refunds each receipt once. Best-effort: if this
 * fails, the teacher loses those copies and nothing else.
 *
 * @param {string|null} token  the receipt from reserveCopies()
 * @param {number} used        copies the export actually produced
 */
export async function releaseCopies(token, used = 0) {
    if (!token || !STRIPE_CONFIG.workerUrl) return;
    try {
        const session = await ensureIdentity();
        if (!session?.token) return;
        await fetch(`${STRIPE_CONFIG.workerUrl}/api/copies/release`, {
            method:  'POST',
            headers: { Authorization: `Bearer ${session.token}`, 'Content-Type': 'application/json' },
            body:    JSON.stringify({ token, used }),
        });
    } catch {
        // Ignored: see the note above.
    }
}

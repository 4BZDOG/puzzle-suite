// =============================================================
// payments/signin.js — Sign in by email link, Google or Microsoft
//
//   requestEmailLink()    POST /api/auth/email/start   → "check your inbox"
//   providerSignInUrl()   POST /api/auth/oauth/start   → the provider's consent URL
//   handleSignInReturn()  reads ?signin= / ?signin_error=, POSTs the token to
//                         /api/auth/complete, stores the session and tidies the URL
//   signOut()             forgets the account and gets a fresh anonymous browser id
//
// The link and the provider redirect carry only a one-time token, never a
// session. The app posts that token itself, so an email scanner that opens the
// link does not use it up. Which features are paid stays in payments/config.js.
// =============================================================

import { STRIPE_CONFIG, TIER } from './config.js';
import { getSession, setSession, clearSession } from './session.js';
import { ensureIdentity } from './stripe.js';

const SIGNIN_PARAM = 'signin';
const ERROR_PARAM  = 'signin_error';
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const ERROR_TEXT = {
    cancelled:  'Sign-in was cancelled. Nothing has changed.',
    invalid:    'That sign-in link has expired or was already used. Try again.',
    unverified: 'Google says this address is not verified. Verify it with Google, then try again.',
    noemail:    'That Microsoft account has no email address to sign in with. Try Google or the email link instead.',
    exchange:   'We could not finish signing you in with the provider. Try again.',
};
const GENERIC_FAILURE = 'Sign-in did not work. Try again.';
const UNAVAILABLE     = 'Sign-in is not available yet.';
const NETWORK_FAILURE = 'Could not reach the sign-in service. Check your connection and try again.';

/** Whether sign-in can be used at all (a worker is configured). */
export function signInAvailable(workerUrl = STRIPE_CONFIG.workerUrl) {
    return !!workerUrl;
}

/** The email on a signed-in session, or null. */
export function signedInEmail(session = getSession()) {
    return typeof session.email === 'string' && session.email ? session.email : null;
}

/** The sign-in token and error in a page's query string. */
export function parseSigninReturn(search = '') {
    const params = new URLSearchParams(search);
    const token  = params.get(SIGNIN_PARAM);
    const error  = params.get(ERROR_PARAM);
    return {
        token: token && token.length >= 20 && token.length <= 200 ? token : null,
        error: error || null,
    };
}

/** Plain words for a sign-in error code from the worker. */
export function signInErrorText(code) {
    return Object.hasOwn(ERROR_TEXT, code) ? ERROR_TEXT[code] : GENERIC_FAILURE;
}

/** What to tell the person once a sign-in completes, given the worker's `claim` result. */
export function signInSuccessText(claim, email) {
    if (claim === 'claimed') {
        return 'Signed in. The Pro plan and copy allowance from this browser now belong to your account.';
    }
    if (claim === 'conflict') {
        return 'Signed in. This browser\'s Pro plan was not moved, because your account already has its own.';
    }
    return `Signed in as ${email}.`;
}

async function _post(workerUrl, path, body, token) {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const resp = await fetch(`${workerUrl}${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
    const data = await resp.json().catch(() => ({}));
    return { ok: resp.ok, status: resp.status, data };
}

/**
 * Asks the worker to email a sign-in link. A signed-in-anonymous browser sends its
 * token, so its Pro plan and allowance move to the account when the link is used.
 * @returns {Promise<{ok:boolean, message:string}>}
 */
export async function requestEmailLink(email, {
    workerUrl = STRIPE_CONFIG.workerUrl,
    token     = getSession().token,
} = {}) {
    const address = String(email ?? '').trim();
    if (!EMAIL_PATTERN.test(address)) return { ok: false, message: 'Enter a valid email address.' };
    if (!signInAvailable(workerUrl)) return { ok: false, message: UNAVAILABLE };
    try {
        const { ok, data } = await _post(workerUrl, '/api/auth/email/start', { email: address }, token);
        if (ok && data.sent) {
            return { ok: true, message: 'Check your inbox. The link works once and expires in 15 minutes.' };
        }
        return { ok: false, message: data.error || GENERIC_FAILURE };
    } catch {
        return { ok: false, message: NETWORK_FAILURE };
    }
}

/**
 * The provider's consent URL for Google or Microsoft. The caller sends the browser there.
 * @param {'google'|'microsoft'} provider
 * @returns {Promise<{ok:true, url:string}|{ok:false, message:string}>}
 */
export async function providerSignInUrl(provider, {
    workerUrl = STRIPE_CONFIG.workerUrl,
    token     = getSession().token,
} = {}) {
    if (!signInAvailable(workerUrl)) return { ok: false, message: UNAVAILABLE };
    try {
        const { ok, data } = await _post(workerUrl, '/api/auth/oauth/start', { provider }, token);
        if (ok && typeof data.url === 'string' && data.url.startsWith('https://')) {
            return { ok: true, url: data.url };
        }
        return { ok: false, message: data.error || GENERIC_FAILURE };
    } catch {
        return { ok: false, message: NETWORK_FAILURE };
    }
}

/**
 * Finishes a sign-in when the page was opened from a sign-in link or from a provider's
 * redirect. On success it stores the account's session. The admin tier is kept, so
 * signing in never switches off admin testing.
 *
 * @param {object} [opts]
 * @param {string} [opts.search]    the page's query string
 * @param {() => void} [opts.replace] removes the sign-in parameters from the address bar
 * @returns {Promise<{status:'none'|'signed-in'|'error', message?:string}>}
 */
export async function handleSignInReturn({
    search    = '',
    replace   = null,
    workerUrl = STRIPE_CONFIG.workerUrl,
} = {}) {
    const { token, error } = parseSigninReturn(search);
    if (!token && !error) return { status: 'none' };
    replace?.();   // a refresh must not repeat the sign-in

    if (error) return { status: 'error', message: signInErrorText(error) };
    if (!signInAvailable(workerUrl)) return { status: 'error', message: UNAVAILABLE };

    let result;
    try {
        result = await _post(workerUrl, '/api/auth/complete', { token });
    } catch {
        return { status: 'error', message: NETWORK_FAILURE };
    }
    const d = result.data ?? {};
    if (!result.ok || !d.token || !d.userId) {
        return { status: 'error', message: d.error || 'That sign-in link did not work. Request a new one.' };
    }

    const current = getSession();
    setSession({
        userId:    d.userId,
        token:     d.token,
        expiresAt: d.expiresAt ?? null,
        email:     d.email ?? null,
        tier:      current.tier === TIER.ADMIN ? TIER.ADMIN : (d.tier ?? TIER.FREE),
    });
    return { status: 'signed-in', message: signInSuccessText(d.claim, d.email) };
}

/**
 * Forgets the signed-in account and takes a fresh anonymous browser id, on the free plan.
 * Use on a shared computer. The account's Pro plan stays with the account.
 */
export async function signOut({ workerUrl = STRIPE_CONFIG.workerUrl } = {}) {
    clearSession();
    await ensureIdentity({ workerUrl });
}

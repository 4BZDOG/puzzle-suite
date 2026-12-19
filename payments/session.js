// =============================================================
// payments/session.js — The subscription session cached in this browser
//
// Stores tier, token and user id in localStorage so the access module
// can read them without a network call.
//
// HOW TO REPLACE WITH A REAL BACKEND:
//   After a successful Stripe checkout + your backend webhook:
//     1. Issue a signed JWT containing { userId, tier, expiresAt }.
//     2. Store it with: session.setSession({ tier, token, expiresAt })
//     3. Expose a GET /api/me endpoint that re-validates the token and
//        returns the current tier (handles subscription lapses, etc.).
//     4. Call session.refreshFromServer() on page load to stay in sync.
//   Everything downstream (access.js, feature gates) reads via
//   session.getSession() and requires no further changes.
// =============================================================

// Maths Suite (a fork of this app) stores its session under
// 'puzzleSuiteSession_v1', and both sites live on 4bzdog.github.io, which
// shares one localStorage across paths. This key is different so a Maths
// Suite Pro or Admin session never unlocks Puzzle Suite, and the other way.
const SESSION_KEY = 'puzzleSuiteBilling_v1';

/**
 * @typedef {Object} Session
 * @property {string}           tier             - One of TIER.FREE | TIER.PRO | TIER.ADMIN
 * @property {string|null}      userId           - Opaque user id from backend (null = anonymous)
 * @property {string|null}      token            - Auth token (null until backend wired)
 * @property {number|null}      expiresAt        - Unix timestamp ms (null = no expiry)
 * @property {Object|null}      featureOverrides - Per-feature boolean map set by access panel (null = use tier defaults)
 */

/** @returns {Session} */
export function getSession() {
    try {
        const raw = localStorage.getItem(SESSION_KEY);
        if (raw) {
            const s = JSON.parse(raw);
            // Expired sessions silently downgrade to free tier.
            // Clearing storage is left to pruneExpiredSession() to avoid getter side-effects.
            if (s.expiresAt && Date.now() > s.expiresAt) {
                return _defaultSession();
            }
            return s;
        }
    } catch (_) { /* corrupt storage — fall through */ }
    return _defaultSession();
}

/**
 * Persist a session (called after login / subscription verification).
 * @param {Partial<Session>} data
 */
export function setSession(data) {
    const current = getSession();
    const next = { ...current, ...data };
    localStorage.setItem(SESSION_KEY, JSON.stringify(next));
}

/** Remove session (called on logout). */
export function clearSession() {
    localStorage.removeItem(SESSION_KEY);
}

/**
 * Remove a stored session that has expired.
 * Call this explicitly at app startup rather than inside getSession() to avoid side-effects.
 */
export function pruneExpiredSession() {
    try {
        const raw = localStorage.getItem(SESSION_KEY);
        if (!raw) return;
        const s = JSON.parse(raw);
        if (s.expiresAt && Date.now() > s.expiresAt) clearSession();
    } catch (_) { clearSession(); }
}

/**
 * Set an admin session for local testing — unlocks all features with no expiry.
 * Explicitly clears any featureOverrides so the full admin tier takes effect.
 * Call clearSession() to revert to the free tier.
 */
export function setAdminSession() {
    setSession({ tier: 'admin', userId: 'admin', token: null, expiresAt: null, featureOverrides: null });
}

/**
 * Re-validate the stored auth token with the Cloudflare Worker (/api/me).
 * Updates the local session if tier or expiry has changed (e.g. renewal, cancellation).
 * No-op when no token is stored or the worker URL is not yet configured.
 * Imported lazily to avoid a circular dependency with payments/stripe.js.
 * @returns {Promise<Session>}
 */
export async function refreshFromServer() {
    // Lazy import avoids circular: session ← stripe ← config ← session
    const { refreshSession } = await import('./stripe.js');
    await refreshSession();
    return getSession();
}

function _defaultSession() {
    return { tier: 'free', userId: null, token: null, expiresAt: null, featureOverrides: null };
}

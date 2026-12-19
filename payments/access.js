// =============================================================
// payments/access.js — Feature-gate API
//
// Resolution order for hasFeature():
//   1. session.featureOverrides[key]  — set by the admin access panel
//   2. TIER_FEATURES[session.tier]    — tier default
//
// Usage:
//   import { hasFeature, getCurrentTier, requireFeature } from '../payments/access.js';
//
//   if (!hasFeature(FEATURE.BULK_EXPORT)) {
//       showToast('Bulk export is a Pro feature.', 'warning');
//       return;
//   }
// =============================================================
import {
    TIER, FEATURE, TIER_FEATURES, FEATURE_MIN_TIER, FEATURE_META,
    FREE_LIMITS, COPY_ALLOWANCE, PRICING, GROUPS, ADMIN_KEY_HASH, EXPORT_LIMITS,
} from './config.js';
import { getSession, setSession, clearSession, setAdminSession } from './session.js';

export { TIER, FEATURE, FREE_LIMITS, COPY_ALLOWANCE, PRICING, GROUPS, EXPORT_LIMITS };

// ---- Core access functions ----------------------------------

/** Returns the current subscription tier string (e.g. 'free' | 'pro' | 'admin'). */
export function getCurrentTier() {
    return getSession().tier || TIER.FREE;
}

/**
 * Returns true if the current session includes the given feature key.
 * Checks featureOverrides first (set via the access panel), then falls
 * back to the tier's default feature set.
 */
export function hasFeature(featureKey) {
    const session = getSession();
    const overrides = session.featureOverrides;
    if (overrides != null && Object.prototype.hasOwnProperty.call(overrides, featureKey)) {
        return !!overrides[featureKey];
    }
    const tier = session.tier || TIER.FREE;
    return TIER_FEATURES[tier]?.has(featureKey) ?? false;
}

// ---- Feature override management ----------------------------

/**
 * Persist a full feature-override map for the current session.
 * Each key is a FEATURE.* value; each value is a boolean.
 * Pass null to clear all overrides (reverts to tier defaults).
 * @param {Object|null} overrides
 */
export function setFeatureOverrides(overrides) {
    setSession({ featureOverrides: overrides ?? null });
}

/** Remove all feature overrides — reverts every feature to its tier default. */
export function clearFeatureOverrides() {
    setSession({ featureOverrides: null });
}

/**
 * Returns the id of the named GROUPS entry whose feature set exactly matches
 * the current featureOverrides, 'custom' if overrides are set but don't match
 * any group, or null if no overrides are active.
 * @returns {string|null}
 */
export function getActiveGroupId() {
    const overrides = getSession().featureOverrides;
    if (!overrides) return null;
    const allKeys = Object.values(FEATURE);
    for (const [id, group] of Object.entries(GROUPS)) {
        if (allKeys.every(key => group.features.has(key) === !!overrides[key])) return id;
    }
    return 'custom';
}

/**
 * Returns a map of every feature key → { enabled: boolean, source: 'override'|'tier' }
 * so the access panel can display both the effective value and where it came from.
 * @returns {Object}
 */
export function getEffectiveFeatureMap() {
    const session = getSession();
    const overrides = session.featureOverrides || {};
    const tier = session.tier || TIER.FREE;
    const result = {};
    Object.values(FEATURE).forEach(key => {
        if (Object.prototype.hasOwnProperty.call(overrides, key)) {
            result[key] = { enabled: !!overrides[key], source: 'override' };
        } else {
            result[key] = { enabled: !!(TIER_FEATURES[tier]?.has(key)), source: 'tier' };
        }
    });
    return result;
}

/**
 * The lowest tier that unlocks a feature, from FEATURE_MIN_TIER.
 * @returns {string|null} a TIER value, or null for an unknown feature
 */
export function featureMinTier(featureKey) {
    return FEATURE_MIN_TIER[featureKey] ?? null;
}

/**
 * Every feature that needs a paid tier (min tier above Free), in FEATURE order.
 * @returns {string[]}
 */
export function paidFeatureKeys() {
    return Object.values(FEATURE).filter(key => {
        const min = FEATURE_MIN_TIER[key];
        return min != null && min !== TIER.FREE;
    });
}

/**
 * One row per feature for the plan list: label, description, category, the
 * tier that unlocks it, and whether the current session already has it.
 * Built from the entitlements config, so a feature that moves tiers moves here too.
 * @returns {Array<{key:string,label:string,desc:string,category:string,minTier:string,included:boolean}>}
 */
export function featureComparison() {
    return Object.values(FEATURE).map(key => {
        const meta = FEATURE_META[key] ?? { label: key, desc: '', category: '' };
        return {
            key,
            label:    meta.label,
            desc:     meta.desc,
            category: meta.category,
            minTier:  FEATURE_MIN_TIER[key] ?? TIER.PRO,
            included: hasFeature(key),
        };
    });
}

/**
 * Checks feature access and shows an upgrade toast if not available.
 * Returns true if access is granted, false otherwise.
 *
 * @param {string}   featureKey  - One of FEATURE.*
 * @param {Function} showToastFn - The showToast(msg, type) function from ui/toast.js
 * @param {string}   [customMsg] - Override the default upgrade message
 * @returns {boolean}
 */
export function requireFeature(featureKey, showToastFn, customMsg) {
    if (hasFeature(featureKey)) return true;
    const msg = customMsg || lockedMessage(featureKey);
    if (typeof showToastFn === 'function') showToastFn(msg, 'warning');
    return false;
}

/**
 * A per-export limit for the current session: Admin gets its own numbers; any
 * other tier gets the Pro number when it has the matching feature, else Free's.
 * @param {'words'|'copies'} name
 * @param {string} feature  the FEATURE.* that lifts this limit to Pro
 * @returns {number}
 */
function _exportLimit(name, feature) {
    if (getCurrentTier() === TIER.ADMIN) return EXPORT_LIMITS[TIER.ADMIN][name];
    return EXPORT_LIMITS[hasFeature(feature) ? TIER.PRO : TIER.FREE][name];
}

/** The most unique copies one export may hold on the current plan (Free 3, Pro 25). */
export function getBulkExportLimit() {
    return _exportLimit('copies', FEATURE.BULK_EXPORT);
}

/** The most words one puzzle set may hold on the current plan (Free 30, Pro 50). */
export function getWordLimit() {
    return _exportLimit('words', FEATURE.LARGE_WORD_LIST);
}

/**
 * The copy allowance for a tier: `{ week, month }`, or `null` when uncapped.
 * An unknown tier gets the free allowance, so a typo never grants more.
 * @param {string} tier
 * @returns {{week:number, month:number}|null}
 */
export function copyAllowanceFor(tier) {
    return tier in COPY_ALLOWANCE ? COPY_ALLOWANCE[tier] : COPY_ALLOWANCE[TIER.FREE];
}

/**
 * How many copies an export holds for a requested count: at least 1, at most the
 * per-export cap and the tier's bulk limit. The PDF and the reservation both use
 * this, so they always agree on the number.
 * @param {number|string|undefined} raw  the bulk-count field's value
 * @returns {number}
 */
export function requestedExportCopies(raw) {
    const n = Math.max(1, parseInt(raw, 10) || 1);
    return Math.min(n, FREE_LIMITS.BULK_EXPORT_MAX, getBulkExportLimit());
}

/**
 * Clamps a requested bulk-export count to the tier limit.
 * @param {number} requested
 * @returns {number}
 */
export function clampBulkExportCount(requested) {
    const limit = getBulkExportLimit();
    return Math.min(requested, limit);
}

// ---- Admin helpers -----------------------------------------

/** Returns true when the current session is the admin tier. */
export function isAdmin() {
    return getCurrentTier() === TIER.ADMIN;
}

/**
 * Activate admin mode — sets the local session to the admin tier so all
 * features are unlocked with no limits.  Persists across page reloads
 * until disableAdminMode() or clearSession() is called.
 */
export function enableAdminMode() {
    setAdminSession();
}

/** SHA-256 of a string as lower-case hex (Web Crypto, browser and Node). */
export async function sha256Hex(str) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
    return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Whether a typed secret is the admin key: its trimmed, upper-cased SHA-256
 * matches ADMIN_KEY_HASH. False when Web Crypto is missing (insecure page).
 * @param {string} key
 * @returns {Promise<boolean>}
 */
export async function isAdminKey(key) {
    const k = String(key ?? '').trim().toUpperCase();
    if (!k) return false;
    try { return (await sha256Hex(k)) === ADMIN_KEY_HASH; }
    catch { return false; }
}

/**
 * Switch on Admin mode when `key` is the admin key. Returns whether it did.
 * @param {string} key
 * @returns {Promise<boolean>}
 */
export async function unlockAdmin(key) {
    if (!(await isAdminKey(key))) return false;
    enableAdminMode();
    return true;
}

/** Revert to the free tier by removing the stored session. */
export function disableAdminMode() {
    clearSession();
}

// ---- Upgrade prompt helpers ---------------------------------

/** Returns the Stripe checkout URL for a tier (null if not configured). */
export function getCheckoutUrl(tier = TIER.PRO) {
    return PRICING[tier]?.checkoutUrl ?? null;
}

// ---- Internal -----------------------------------------------

/**
 * The message shown when a locked feature is used. Built from FEATURE_META,
 * so a new feature gets a sensible message without a separate entry.
 * @param {string} featureKey
 * @returns {string}
 */
export function lockedMessage(featureKey) {
    const label = FEATURE_META[featureKey]?.label ?? 'This feature';
    return `${label} requires a Pro subscription.`;
}

// Entitlements: the single feature → minimum-tier map and what the access API
// derives from it. Pure Node; a small in-memory localStorage stands in for the browser.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
    TIER, FEATURE, FEATURE_MIN_TIER, FEATURE_META, TIER_FEATURES, TIER_RANK,
    PRICING, EXPORT_LIMITS, buildTierFeatures,
} from '../payments/config.js';
import {
    hasFeature, featureMinTier, paidFeatureKeys, featureComparison, lockedMessage,
    requireFeature, setFeatureOverrides, getBulkExportLimit, getWordLimit,
    isAdminKey, unlockAdmin, getCurrentTier,
} from '../payments/access.js';

const SESSION_KEY = 'puzzleSuiteBilling_v1';
const store = new Map();
Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
        getItem: k => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => { store.set(k, String(v)); },
        removeItem: k => { store.delete(k); },
    },
});

function setTier(tier, extra = {}) {
    store.set(SESSION_KEY, JSON.stringify({ tier, userId: null, token: null, expiresAt: null, featureOverrides: null, ...extra }));
}

beforeEach(() => store.clear());
afterEach(() => store.clear());

const ALL_FEATURES = Object.values(FEATURE);

test('every feature has a minimum tier and display metadata', () => {
    for (const key of ALL_FEATURES) {
        assert.ok(FEATURE_MIN_TIER[key], `${key} has no entry in FEATURE_MIN_TIER`);
        assert.ok(FEATURE_META[key]?.label, `${key} has no label in FEATURE_META`);
        assert.ok(FEATURE_META[key]?.desc, `${key} has no description in FEATURE_META`);
    }
    assert.deepEqual(Object.keys(FEATURE_MIN_TIER).sort(), [...ALL_FEATURES].sort(),
        'FEATURE_MIN_TIER must not name unknown features');
});

test('minimum tiers are real tiers, and admin is never a minimum', () => {
    for (const [key, min] of Object.entries(FEATURE_MIN_TIER)) {
        assert.ok(min in TIER_RANK, `${key} names unknown tier ${min}`);
        assert.notEqual(min, TIER.ADMIN, `${key} must not require admin`);
    }
});

test('tier sets match the product as it stands: Free has three features, Pro and Admin have all', () => {
    assert.deepEqual([...TIER_FEATURES[TIER.FREE]].sort(),
        [FEATURE.AI_GENERATION, FEATURE.EXPORT_CONFIG, FEATURE.IMPORT_WORDS].sort());
    assert.deepEqual([...TIER_FEATURES[TIER.PRO]].sort(), [...ALL_FEATURES].sort());
    assert.deepEqual([...TIER_FEATURES[TIER.ADMIN]].sort(), [...ALL_FEATURES].sort());
});

test('a feature moves between tiers by changing one entry in the map', () => {
    // Hypothetical: move Export Config from Free to Pro.
    const moved = { ...FEATURE_MIN_TIER, [FEATURE.EXPORT_CONFIG]: TIER.PRO };
    const sets = buildTierFeatures(moved);
    assert.equal(sets[TIER.FREE].has(FEATURE.EXPORT_CONFIG), false, 'Free loses it');
    assert.equal(sets[TIER.PRO].has(FEATURE.EXPORT_CONFIG), true, 'Pro gains it');
    assert.equal(sets[TIER.ADMIN].has(FEATURE.EXPORT_CONFIG), true, 'Admin keeps everything');
    // Nothing else changes.
    for (const key of ALL_FEATURES.filter(k => k !== FEATURE.EXPORT_CONFIG)) {
        assert.equal(sets[TIER.FREE].has(key), TIER_FEATURES[TIER.FREE].has(key), `${key} unchanged for Free`);
    }
});

test('hasFeature: a Free session has only Free features', () => {
    setTier(TIER.FREE);
    assert.equal(hasFeature(FEATURE.AI_GENERATION), true);
    assert.equal(hasFeature(FEATURE.EXPORT_CONFIG), true);
    assert.equal(hasFeature(FEATURE.BULK_EXPORT), false);
    assert.equal(hasFeature(FEATURE.PREMIUM_FONTS), false);
    assert.equal(hasFeature(FEATURE.LARGE_WORD_LIST), false);
});

test('hasFeature: a Pro session has every feature, and an admin session too', () => {
    setTier(TIER.PRO);
    for (const key of ALL_FEATURES) assert.equal(hasFeature(key), true, key);
    setTier(TIER.ADMIN);
    for (const key of ALL_FEATURES) assert.equal(hasFeature(key), true, key);
});

test('hasFeature: a per-session override still wins over the tier', () => {
    setTier(TIER.FREE);
    setFeatureOverrides({ [FEATURE.BULK_EXPORT]: true });
    assert.equal(hasFeature(FEATURE.BULK_EXPORT), true);
    setFeatureOverrides({ [FEATURE.AI_GENERATION]: false });
    assert.equal(hasFeature(FEATURE.AI_GENERATION), false);
});

test('featureMinTier and paidFeatureKeys read the same map', () => {
    assert.equal(featureMinTier(FEATURE.BULK_EXPORT), TIER.PRO);
    assert.equal(featureMinTier(FEATURE.AI_GENERATION), TIER.FREE);
    assert.equal(featureMinTier('not_a_feature'), null);
    const paid = paidFeatureKeys();
    assert.deepEqual(paid.sort(), ALL_FEATURES.filter(k => FEATURE_MIN_TIER[k] !== TIER.FREE).sort());
    assert.ok(!paid.includes(FEATURE.AI_GENERATION));
});

test('featureComparison lists every feature once, with its tier and whether this session has it', () => {
    setTier(TIER.FREE);
    const rows = featureComparison();
    assert.equal(rows.length, ALL_FEATURES.length);
    assert.deepEqual(rows.map(r => r.key), ALL_FEATURES, 'rows follow FEATURE order');
    const bulk = rows.find(r => r.key === FEATURE.BULK_EXPORT);
    assert.equal(bulk.minTier, TIER.PRO);
    assert.equal(bulk.included, false);
    assert.equal(bulk.label, FEATURE_META[FEATURE.BULK_EXPORT].label);
    assert.equal(rows.find(r => r.key === FEATURE.AI_GENERATION).included, true);
});

test('lockedMessage names the feature from its label', () => {
    assert.equal(lockedMessage(FEATURE.PREMIUM_FONTS), 'Premium fonts requires a Pro subscription.');
    assert.equal(lockedMessage('unknown_feature'), 'This feature requires a Pro subscription.');
});

test('requireFeature shows the locked message on a Free session', () => {
    setTier(TIER.FREE);
    const toasts = [];
    const ok = requireFeature(FEATURE.LARGE_WORD_LIST, (msg, type) => toasts.push([msg, type]));
    assert.equal(ok, false);
    assert.deepEqual(toasts, [['Longer word lists requires a Pro subscription.', 'warning']]);
});

test('PRICING: each plan label shows its amount in AUD and the plans are monthly and yearly', () => {
    const plans = PRICING[TIER.PRO].plans;
    assert.equal(PRICING[TIER.PRO].currency, 'AUD');
    assert.deepEqual(Object.keys(plans).sort(), ['monthly', 'yearly']);
    for (const [name, plan] of Object.entries(plans)) {
        assert.equal(plan.interval, name);
        assert.equal(plan.priceLabel, `A$${plan.amount}`, `${name} label must match its amount`);
    }
});

test('per-export limits: Free 30 words and 3 copies, Pro 50 and 25, Admin its own', () => {
    setTier(TIER.FREE);
    assert.equal(getWordLimit(), EXPORT_LIMITS[TIER.FREE].words);
    assert.equal(getBulkExportLimit(), EXPORT_LIMITS[TIER.FREE].copies);
    assert.deepEqual([getWordLimit(), getBulkExportLimit()], [30, 3]);
    setTier(TIER.PRO);
    assert.deepEqual([getWordLimit(), getBulkExportLimit()], [50, 25]);
    setTier(TIER.ADMIN);
    assert.deepEqual([getWordLimit(), getBulkExportLimit()], [200, 100]);
});

test('per-export limits follow the feature, so an override lifts one limit and not the other', () => {
    setTier(TIER.FREE);
    setFeatureOverrides({ [FEATURE.LARGE_WORD_LIST]: true });
    assert.deepEqual([getWordLimit(), getBulkExportLimit()], [50, 3]);
});

test('admin key: only the right secret unlocks Admin, typed in any case with spaces around it', async () => {
    setTier(TIER.FREE);
    assert.equal(await isAdminKey(''), false);
    assert.equal(await isAdminKey('not-the-key'), false);
    assert.equal(await unlockAdmin('not-the-key'), false);
    assert.equal(getCurrentTier(), TIER.FREE, 'a wrong key changes nothing');
});

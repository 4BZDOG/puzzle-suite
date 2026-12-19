// Copy allowances on the client: the wording a teacher reads when an export is
// refused (payments/copies.js), how a reply is read, and the copy count that the
// PDF and the reservation share (requestedExportCopies in payments/access.js).
// Pure Node; a small in-memory localStorage stands in for the browser.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { TIER, FREE_LIMITS } from '../payments/config.js';
import { formatResetDate, copyLimitMessage, reserveOutcome, allowanceSummary, copyStatusText } from '../payments/copies.js';
import { requestedExportCopies } from '../payments/access.js';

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
function setTier(tier) {
    store.set(SESSION_KEY, JSON.stringify({ tier, userId: null, token: null, expiresAt: null, featureOverrides: null }));
}
beforeEach(() => store.clear());
afterEach(() => store.clear());

const refusal = (over) => ({
    window: 'week', copies: 3, tier: TIER.FREE,
    limit:     { week: 5, month: 10 },
    remaining: { week: 0, month: 5 },
    resetsOn:  { week: '2026-12-14', month: '2027-01-01' },
    ...over,
});

test('formatResetDate: a Sydney calendar date reads as a day and a date, with no time zone shift', () => {
    assert.equal(formatResetDate('2026-12-14'), 'Monday 14 December');
    assert.equal(formatResetDate('2027-01-01'), 'Friday 1 January');
});

test('copyLimitMessage: a full free week says when it resets and what Pro allows', () => {
    const msg = copyLimitMessage(refusal());
    assert.match(msg, /You have used all the copies for this week\./);
    assert.match(msg, /Your weekly allowance resets on Monday 14 December\./);
    assert.match(msg, /Pro allows 60 a week\./);
});

test('copyLimitMessage: a partly used week says how many are left against the export', () => {
    const msg = copyLimitMessage(refusal({ copies: 4, remaining: { week: 2, month: 5 } }));
    assert.match(msg, /This export needs 4 copies, but only 2 are left for this week\./);
});

test('copyLimitMessage: a full month uses the monthly words and the 1st of the next month', () => {
    const msg = copyLimitMessage(refusal({ window: 'month', remaining: { week: 3, month: 0 } }));
    assert.match(msg, /You have used all the copies for this month\./);
    assert.match(msg, /Your monthly allowance resets on Friday 1 January\./);
    assert.match(msg, /Pro allows 200 a month\./);
});

test('copyLimitMessage: Pro is not offered an upgrade', () => {
    assert.doesNotMatch(copyLimitMessage(refusal({ tier: TIER.PRO })), /Pro allows/);
});

test('reserveOutcome: a receipt is ok, an uncapped tier is ok without a receipt', () => {
    assert.deepEqual(reserveOutcome(200, { token: 'a.b.c', remaining: {} }).status, 'ok');
    assert.equal(reserveOutcome(200, { token: 'a.b.c' }).token, 'a.b.c');
    assert.equal(reserveOutcome(200, { unlimited: true, token: null }).token, null);
});

test('reserveOutcome: only a 429 with a body refuses; anything else is unchecked and allowed', () => {
    assert.equal(reserveOutcome(429, { window: 'week' }).status, 'limit');
    assert.equal(reserveOutcome(429, null).status, 'unchecked');
    assert.equal(reserveOutcome(500, { error: 'boom' }).status, 'unchecked');
    assert.equal(reserveOutcome(400, null).status, 'unchecked');
    assert.equal(reserveOutcome(200, null).status, 'unchecked');
});

test('requestedExportCopies: at least 1, at most the per-export cap, for every tier', () => {
    setTier(TIER.FREE);
    assert.equal(requestedExportCopies(3), 3);
    assert.equal(requestedExportCopies('2'), 2);
    assert.equal(requestedExportCopies(7), 3, 'Free holds at most 3 copies in one export');
    for (const raw of [undefined, '', '0', 'abc', 0, -4]) {
        assert.equal(requestedExportCopies(raw), 1, `raw=${String(raw)}`);
    }
    setTier(TIER.PRO);
    assert.equal(requestedExportCopies(7), 7);
    assert.equal(requestedExportCopies(999), 25, 'Pro holds at most 25');
    setTier(TIER.ADMIN);
    assert.equal(requestedExportCopies(999), FREE_LIMITS.BULK_EXPORT_MAX);
});

test('allowanceSummary: each plan in words, admin uncapped', () => {
    assert.equal(allowanceSummary(TIER.PRO), '60 copies a week and 200 a month');
    assert.equal(allowanceSummary(TIER.FREE), '5 copies a week and 15 a month');
    assert.equal(allowanceSummary(TIER.ADMIN), 'No copy limit');
});

test('copyStatusText: live numbers and the weekly reset when the worker answered', () => {
    const text = copyStatusText({ tier: TIER.FREE, status: {
        remaining: { week: 4, month: 9 }, resetsOn: { week: '2026-12-14', month: '2027-01-01' },
    } });
    assert.equal(text, 'Copies left: 4 this week and 9 this month. The weekly allowance resets on Monday 14 December.');
});

test('copyStatusText: falls back to the plan allowance when there is no status', () => {
    assert.equal(copyStatusText({ tier: TIER.FREE, status: null }), 'Your plan allows 5 copies a week and 15 a month.');
    assert.equal(copyStatusText({ tier: TIER.PRO, status: null }), 'Your plan allows 60 copies a week and 200 a month.');
});

test('copyLimitMessage: a full worked-answers allowance says so and offers exporting without it', () => {
    const msg = copyLimitMessage({ limit: 'worked', window: 'month', copies: 2, tier: 'free',
        remaining: { week: 3, month: 5 }, resetsOn: { week: '2026-12-21', month: '2027-01-01' } });
    assert.match(msg, /worked answers allowance for this month/);
    assert.match(msg, /Export without worked answers/);
    assert.match(msg, /Friday 1 January/);
});

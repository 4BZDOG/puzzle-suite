// Copy usage for the plan dashboard and the sidebar meter (payments/usage.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    weekKey, monthKey, windowResets, readLocalUsage, recordLocalExport,
    usageView, meterSentence, yearlySaving,
} from '../payments/usage.js';
import { weekKey as wWeekKey, sydneyMonthKey, copyWindowResets } from '../stripe-worker/index.js';
import { COPY_ALLOWANCE, TIER } from '../payments/config.js';

// 10:00 Sydney on Thursday 17 December 2026 (AEDT, UTC+11).
const THU = new Date('2026-12-16T23:00:00Z');

test('the browser uses the same Sydney weeks and months as the worker', () => {
    const start = Date.parse('2026-01-01T00:00:00Z');
    for (let h = 0; h < 24 * 400; h += 7) {          // every 7 hours for 400 days, crossing DST both ways
        const d = new Date(start + h * 3600_000);
        assert.equal(weekKey(d), wWeekKey(d), d.toISOString());
        assert.equal(monthKey(d), sydneyMonthKey(d), d.toISOString());
        assert.deepEqual(windowResets(d), copyWindowResets(d), d.toISOString());
    }
});

test('the browser tally adds up within a window and restarts in a new one', () => {
    let raw = recordLocalExport(null, { copies: 3, worked: 3 }, THU);
    raw = recordLocalExport(raw, { copies: 2 }, THU);
    assert.deepEqual(readLocalUsage(raw, THU), { week: 5, month: 5, workedWeek: 3, workedMonth: 3 });

    const nextMonday = new Date('2026-12-20T14:00:00Z');   // Monday 21 Dec, 01:00 Sydney
    assert.deepEqual(readLocalUsage(raw, nextMonday), { week: 0, month: 5, workedWeek: 0, workedMonth: 3 });

    // A new month inside the same week: the month restarts, the week does not.
    const tue = new Date('2026-12-28T23:00:00Z');          // Tuesday 29 Dec, 10:00 Sydney
    const lateDec = recordLocalExport(null, { copies: 4, worked: 1 }, tue);
    const january = new Date('2026-12-31T14:00:00Z');      // Friday 1 Jan, 01:00 Sydney
    assert.deepEqual(readLocalUsage(lateDec, january), { week: 4, month: 0, workedWeek: 1, workedMonth: 0 });
});

test('a damaged tally reads as zero', () => {
    for (const raw of ['{', 'null', '{"week":{"key":"x","copies":-4}}', '[]']) {
        assert.deepEqual(readLocalUsage(raw, THU), { week: 0, month: 0, workedWeek: 0, workedMonth: 0 });
    }
});

test('admin has no limit, so the meter is hidden', () => {
    assert.deepEqual(usageView({ tier: TIER.ADMIN }), { capped: false, tier: TIER.ADMIN });
    assert.equal(meterSentence({ capped: false }).text, 'No copy limit on this plan.');
});

test('free plan: the meter draws used copies and this export on the allowance', () => {
    const v = usageView({ tier: TIER.FREE, local: { week: 1, month: 4, workedWeek: 0, workedMonth: 0 }, pending: 2, now: THU });
    assert.equal(v.source, 'browser');
    assert.equal(v.month.limit, COPY_ALLOWANCE[TIER.FREE].month);
    assert.equal(v.month.used, 4);
    assert.equal(v.month.leftAfter, 9);
    assert.equal(Math.round(v.month.pct), 27);
    assert.equal(Math.round(v.month.pendingPct), 13);
    assert.equal(v.binding, 'month');   // 2 left this week after it, so the week does not stop it
    assert.equal(meterSentence(v).text, 'This export uses 2 copies, leaving 9 this month.');
});

test('the week decides when fewer copies are left this week than this month', () => {
    // Free: 5 a week, 15 a month. 4 used this week, 4 this month: 1 left this week.
    const v = usageView({ tier: TIER.FREE, local: { week: 4, month: 4 }, pending: 3, now: THU });
    assert.equal(v.binding, 'week');
    assert.equal(v.week.over, true);
    const s = meterSentence(v);
    assert.equal(s.tone, 'over');
    assert.equal(s.text, 'This export needs 3 copies, and 1 is left this week.');
});

test('an export that uses the last copies of the week says so', () => {
    const v = usageView({ tier: TIER.FREE, local: { week: 3, month: 3 }, pending: 2, now: THU });
    assert.equal(v.binding, 'week');
    assert.deepEqual(meterSentence(v), { text: 'This export uses 2 copies, leaving 0 this week.', tone: 'warn' });
});

test('a full allowance says when more copies arrive', () => {
    const v = usageView({ tier: TIER.FREE, local: { week: 2, month: 15 }, pending: 1, now: THU });
    const s = meterSentence(v);
    assert.equal(s.tone, 'over');
    assert.equal(s.text, 'You have used every copy this month. More copies arrive on Friday 1 January.');
});

test("the account's count, when the worker answers, wins over the browser tally", () => {
    const status = {
        unlimited: false, tier: 'pro',
        used: { week: 12, month: 50 },
        remaining: { week: 48, month: 150 },
        resetsOn: { week: '2026-12-21', month: '2027-01-01' },
        worked: { used: { week: 2, month: 7 }, limit: null },
    };
    const v = usageView({ tier: TIER.PRO, status, local: { week: 99, month: 99 }, pending: 0, now: THU });
    assert.equal(v.source, 'account');
    assert.equal(v.month.used, 50);
    assert.equal(v.month.limit, 200);
    assert.deepEqual(v.worked, { week: 2, month: 7 });
    assert.equal(meterSentence(v).text, '150 copies left this month. The count restarts on Friday 1 January.');
});

test('a big allowance still caps the bar at 100%', () => {
    const v = usageView({ tier: TIER.PRO, local: { week: 10, month: 190 }, pending: 50, now: THU });
    assert.equal(v.month.pct + v.month.pendingPct, 100);
    assert.equal(v.month.over, true);
});

test('the yearly saving comes from the prices in the config', () => {
    assert.equal(yearlySaving({ monthly: { amount: 8 }, yearly: { amount: 49 } }), 47);
    assert.equal(yearlySaving({ monthly: { amount: 5 }, yearly: { amount: 80 } }), 0);
    assert.equal(yearlySaving({ monthly: { amount: 8 } }), 0);
});

test('plan table labels are in sentence case', async () => {
    const { sentenceCase } = await import('../ui/planDashboard.js');
    assert.equal(sentenceCase('Premium Fonts'), 'Premium fonts');
    assert.equal(sentenceCase('More copies per export'), 'More copies per export');
    assert.equal(sentenceCase('Import CSV'), 'Import CSV');
});

test('the Free offer names what Pro adds, from the config', async () => {
    const { proOfferText, proFeatures } = await import('../ui/planDashboard.js');
    const keys = proFeatures().map(f => f.key);
    assert.deepEqual(keys.sort(), ['bulk_export', 'large_word_list', 'premium_fonts']);
    assert.equal(proOfferText(),
        `Pro gives you ${COPY_ALLOWANCE[TIER.PRO].week} copies a week and ${COPY_ALLOWANCE[TIER.PRO].month} a month, 25 copies in one export, 50 words in a puzzle set and the Classic and Playful fonts.`);
});

// Copy allowances: the per-tier weekly and monthly caps in payments/config.js.
// Pure Node; checks the table's shape and the lookup the UI and worker rely on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TIER, COPY_ALLOWANCE, FEATURE_MIN_TIER, FEATURE_META, FEATURE } from '../payments/config.js';
import { copyAllowanceFor } from '../payments/access.js';

test('every tier has an allowance entry (null means uncapped)', () => {
    for (const tier of Object.values(TIER)) {
        assert.ok(tier in COPY_ALLOWANCE, `missing COPY_ALLOWANCE entry for ${tier}`);
    }
});

test('capped tiers have positive whole-number week and month limits', () => {
    for (const [tier, a] of Object.entries(COPY_ALLOWANCE)) {
        if (a === null) continue;
        for (const window of ['week', 'month']) {
            assert.ok(Number.isInteger(a[window]) && a[window] > 0, `${tier}.${window} must be a positive integer`);
        }
    }
});

test('a week never allows more than a month', () => {
    for (const [tier, a] of Object.entries(COPY_ALLOWANCE)) {
        if (a === null) continue;
        assert.ok(a.week <= a.month, `${tier}: week (${a.week}) exceeds month (${a.month})`);
    }
});

test('paid tiers allow more than free, and admin is uncapped', () => {
    const free = COPY_ALLOWANCE[TIER.FREE];
    const pro = COPY_ALLOWANCE[TIER.PRO];
    assert.ok(pro.week > free.week && pro.month > free.month);
    assert.equal(COPY_ALLOWANCE[TIER.ADMIN], null);
});

test('copyAllowanceFor returns the tier entry, and falls back to free for unknown tiers', () => {
    assert.equal(copyAllowanceFor(TIER.PRO), COPY_ALLOWANCE[TIER.PRO]);
    assert.equal(copyAllowanceFor(TIER.ADMIN), null);
    assert.equal(copyAllowanceFor('school'), COPY_ALLOWANCE[TIER.FREE]);
    assert.equal(copyAllowanceFor(undefined), COPY_ALLOWANCE[TIER.FREE]);
});

test('the old unlimited-exports feature is gone; allowances replace it', () => {
    assert.equal(FEATURE.UNLIMITED_EXPORTS, undefined);
    for (const key of Object.values(FEATURE)) {
        assert.ok(key in FEATURE_MIN_TIER && key in FEATURE_META, `${key} needs a tier and a label`);
    }
});

test('worked-answer copies have an entry for every tier (null tracks without a cap)', async () => {
    const { WORKED_ALLOWANCE } = await import('../payments/config.js');
    for (const tier of Object.values(TIER)) assert.ok(tier in WORKED_ALLOWANCE, `missing WORKED_ALLOWANCE entry for ${tier}`);
});

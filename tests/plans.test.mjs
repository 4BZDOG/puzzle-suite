// Pro plan options: labels from PRICING, and whether each interval can be bought.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isPlanConfigured, proPlanOptions } from '../payments/plans.js';

const UNCONFIGURED = { publishableKey: '', workerUrl: '', prices: { proMonthly: '', proYearly: '' } };
const FULL = {
    publishableKey: 'pk_test_placeholder',
    workerUrl: 'https://worker.test',
    prices: { proMonthly: 'price_m_test', proYearly: 'price_y_test' },
};

test('with nothing configured, every plan shows its price but cannot be bought', () => {
    const opts = proPlanOptions(UNCONFIGURED);
    assert.deepEqual(opts.map(o => o.interval), ['monthly', 'yearly']);
    assert.deepEqual(opts.map(o => o.priceLabel), ['A$5', 'A$39']);
    assert.ok(opts.every(o => o.configured === false));
});

test('with the worker and both Price IDs set, both plans can be bought', () => {
    const opts = proPlanOptions(FULL);
    assert.ok(opts.every(o => o.configured === true));
    assert.equal(isPlanConfigured('monthly', FULL), true);
    assert.equal(isPlanConfigured('yearly', FULL), true);
});

test('a plan is bought only when its own Price ID is set', () => {
    const yearlyOnly = { ...FULL, prices: { proMonthly: '', proYearly: 'price_y_test' } };
    assert.equal(isPlanConfigured('monthly', yearlyOnly), false);
    assert.equal(isPlanConfigured('yearly', yearlyOnly), true);
});

test('no worker URL means no plan can be bought, even with Price IDs', () => {
    const noWorker = { ...FULL, workerUrl: '' };
    assert.equal(isPlanConfigured('monthly', noWorker), false);
    assert.equal(isPlanConfigured('yearly', noWorker), false);
});

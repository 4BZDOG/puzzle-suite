// Checkout return on the client (payments/stripe.js): verifying the Stripe
// session is retried while Stripe finishes the payment, so a teacher who just
// paid isn't left on Free because of one slow or failed request.
// Pure Node; a stubbed fetch stands in for the payment worker.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';

const store = new Map();
Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
        getItem: k => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => { store.set(k, String(v)); },
        removeItem: k => { store.delete(k); },
    },
});

const { _verifyCheckout } = await import('../payments/stripe.js');

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

function stub(replies) {
    let n = 0;
    globalThis.fetch = async () => {
        const r = replies[Math.min(n++, replies.length - 1)];
        if (r instanceof Error) throw r;
        return new Response(JSON.stringify(r.body ?? {}), { status: r.status });
    };
    return () => n;
}

const NO_WAIT = [0, 0, 0];
const PRO = { tier: 'pro', token: 't', userId: 'u', expiresAt: 1 };

test('verify: a 402 then a 200 still lands the purchase', async () => {
    const calls = stub([{ status: 402 }, { status: 200, body: PRO }]);
    assert.deepEqual(await _verifyCheckout('cs_test_1', NO_WAIT), PRO);
    assert.equal(calls(), 2);
});

test('verify: a network error is retried', async () => {
    const calls = stub([new Error('offline'), { status: 200, body: PRO }]);
    assert.deepEqual(await _verifyCheckout('cs_test_1', NO_WAIT), PRO);
    assert.equal(calls(), 2);
});

test('verify: a 400 (bad session) is not retried', async () => {
    const calls = stub([{ status: 400 }, { status: 200, body: PRO }]);
    assert.equal(await _verifyCheckout('cs_test_1', NO_WAIT), null);
    assert.equal(calls(), 1);
});

test('verify: gives up after its tries and returns null', async () => {
    const calls = stub([{ status: 500 }]);
    assert.equal(await _verifyCheckout('cs_test_1', NO_WAIT), null);
    assert.equal(calls(), 3);
});

test('verify: a 403 (another app\'s checkout) is not retried', async () => {
    const calls = stub([{ status: 403 }, { status: 200, body: PRO }]);
    assert.equal(await _verifyCheckout('cs_test_1', NO_WAIT), null);
    assert.equal(calls(), 1);
});

// Sign-in client (payments/signin.js): the helpers and the request flow, with fetch and
// localStorage stubbed. No network, no DOM.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
    parseSigninReturn, signInErrorText, signInSuccessText, requestEmailLink, providerSignInUrl,
    handleSignInReturn, signOut, signedInEmail, signInAvailable,
} from '../payments/signin.js';
import { getSession, setSession } from '../payments/session.js';
import { TIER } from '../payments/config.js';

const WORKER = 'https://worker.test';
const TOKEN  = 'signin-token-placeholder-0123456789abcdefghij';

function memoryStorage() {
    const m = new Map();
    return {
        getItem:    k => (m.has(k) ? m.get(k) : null),
        setItem:    (k, v) => m.set(k, String(v)),
        removeItem: k => m.delete(k),
    };
}

let calls;
let realFetch;
beforeEach(() => {
    globalThis.localStorage = memoryStorage();
    calls = [];
    realFetch = globalThis.fetch;
});
afterEach(() => {
    globalThis.fetch = realFetch;
    delete globalThis.localStorage;
});

/**
 * Answers each worker path with routes[path](body) → { status?, json }. A route that
 * throws makes the request fail, as an offline browser would see it.
 */
function stubWorker(routes) {
    calls = [];
    globalThis.fetch = async (url, init) => {
        const path = new URL(String(url)).pathname;
        const body = init?.body ? JSON.parse(init.body) : null;
        calls.push({ path, body, auth: init?.headers?.Authorization ?? null });
        const route = routes[path];
        if (!route) return new Response('{}', { status: 404 });
        const r = route(body);
        return new Response(JSON.stringify(r.json), { status: r.status ?? 200 });
    };
}

test('parseSigninReturn reads a token or an error from the query, and ignores a malformed token', () => {
    assert.deepEqual(parseSigninReturn(`?signin=${TOKEN}`), { token: TOKEN, error: null });
    assert.deepEqual(parseSigninReturn('?signin_error=cancelled'), { token: null, error: 'cancelled' });
    assert.deepEqual(parseSigninReturn('?signin=short'), { token: null, error: null });
    assert.deepEqual(parseSigninReturn('?stripe_session=cs_test_1'), { token: null, error: null });
});

test('signInErrorText gives plain words for each code, and a fallback for anything else', () => {
    assert.match(signInErrorText('unverified'), /not verified/);
    assert.equal(signInErrorText('__proto__'), 'Sign-in did not work. Try again.');
    assert.equal(signInErrorText('nonsense'), 'Sign-in did not work. Try again.');
});

test('signInSuccessText tells the person what happened to a Pro plan from this browser', () => {
    assert.match(signInSuccessText('claimed', 'teacher@example.test'), /now belong to your account/);
    assert.match(signInSuccessText('conflict', 'teacher@example.test'), /was not moved/);
    assert.equal(signInSuccessText('none', 'teacher@example.test'), 'Signed in as teacher@example.test.');
});

test('signInAvailable needs a worker URL', () => {
    assert.equal(signInAvailable(''), false);
    assert.equal(signInAvailable(WORKER), true);
});

test('requestEmailLink checks the address before sending anything', async () => {
    stubWorker({});
    const r = await requestEmailLink('not-an-email', { workerUrl: WORKER, token: null });
    assert.equal(r.ok, false);
    assert.equal(r.message, 'Enter a valid email address.');
    assert.equal(calls.length, 0);
});

test('requestEmailLink sends the trimmed address, with the browser token so a Pro plan can move', async () => {
    stubWorker({ '/api/auth/email/start': () => ({ json: { sent: true } }) });
    const r = await requestEmailLink('  Teacher@Example.test ', { workerUrl: WORKER, token: 'anon-token' });
    assert.equal(r.ok, true);
    assert.match(r.message, /Check your inbox/);
    assert.deepEqual(calls[0].body, { email: 'Teacher@Example.test' });
    assert.equal(calls[0].auth, 'Bearer anon-token');
});

test('requestEmailLink shows the worker\'s reason when it refuses, and a plain message when offline', async () => {
    stubWorker({ '/api/auth/email/start': () => ({ status: 429, json: { error: 'Too many sign-in links requested. Try again later.' } }) });
    const refused = await requestEmailLink('a@example.test', { workerUrl: WORKER, token: null });
    assert.equal(refused.message, 'Too many sign-in links requested. Try again later.');

    stubWorker({ '/api/auth/email/start': () => { throw new TypeError('offline'); } });
    const offline = await requestEmailLink('a@example.test', { workerUrl: WORKER, token: null });
    assert.equal(offline.ok, false);
    assert.match(offline.message, /Could not reach/);
});

test('requestEmailLink says sign-in is not available when no worker is configured', async () => {
    stubWorker({});
    const r = await requestEmailLink('a@example.test', { workerUrl: '', token: null });
    assert.deepEqual(r, { ok: false, message: 'Sign-in is not available yet.' });
    assert.equal(calls.length, 0);
});

test('providerSignInUrl returns the consent URL, and the worker\'s reason when a provider is not set up', async () => {
    stubWorker({ '/api/auth/oauth/start': () => ({ json: { url: 'https://accounts.google.com/o/oauth2/v2/auth?state=x' } }) });
    const ok = await providerSignInUrl('google', { workerUrl: WORKER, token: null });
    assert.equal(ok.ok, true);
    assert.match(ok.url, /^https:\/\/accounts\.google\.com\//);
    assert.deepEqual(calls[0].body, { provider: 'google' });

    stubWorker({ '/api/auth/oauth/start': () => ({ status: 503, json: { error: 'Sign in with Microsoft is not set up yet' } }) });
    const no = await providerSignInUrl('microsoft', { workerUrl: WORKER, token: null });
    assert.deepEqual(no, { ok: false, message: 'Sign in with Microsoft is not set up yet' });
});

test('handleSignInReturn does nothing without sign-in parameters', async () => {
    stubWorker({});
    assert.deepEqual(await handleSignInReturn({ search: '?stripe_session=cs_test_1', workerUrl: WORKER }), { status: 'none' });
    assert.equal(calls.length, 0);
});

test('handleSignInReturn stores the account session and tidies the address bar', async () => {
    stubWorker({ '/api/auth/complete': () => ({ json: {
        userId: 'acct:1', tier: 'pro', token: 'session-jwt-test', expiresAt: Date.now() + 60000,
        email: 'teacher@example.test', claim: 'claimed',
    } }) });
    let tidied = false;
    const r = await handleSignInReturn({
        search: `?signin=${TOKEN}`, workerUrl: WORKER, replace: () => { tidied = true; },
    });
    assert.equal(r.status, 'signed-in');
    assert.match(r.message, /now belong to your account/);
    assert.equal(tidied, true);
    assert.deepEqual(calls[0].body, { token: TOKEN });

    const s = getSession();
    assert.equal(s.userId, 'acct:1');
    assert.equal(s.tier, 'pro');
    assert.equal(s.token, 'session-jwt-test');
    assert.equal(signedInEmail(), 'teacher@example.test');
});

test('handleSignInReturn keeps the admin tier, so signing in never switches off admin testing', async () => {
    setSession({ tier: TIER.ADMIN, userId: 'anon:admin-test', token: 'anon-jwt' });
    stubWorker({ '/api/auth/complete': () => ({ json: {
        userId: 'acct:2', tier: 'free', token: 'session-jwt-2', expiresAt: null, email: 'a@example.test', claim: 'none',
    } }) });
    await handleSignInReturn({ search: `?signin=${TOKEN}`, workerUrl: WORKER, replace: () => {} });
    assert.equal(getSession().tier, TIER.ADMIN);
    assert.equal(getSession().email, 'a@example.test');
});

test('handleSignInReturn reports a provider error, and signs nobody in', async () => {
    stubWorker({});
    const r = await handleSignInReturn({ search: '?signin_error=noemail', workerUrl: WORKER, replace: () => {} });
    assert.deepEqual(r, { status: 'error', message: signInErrorText('noemail') });
    assert.equal(calls.length, 0);
    assert.equal(signedInEmail(), null);
});

test('handleSignInReturn refuses a used or expired token and leaves the browser as it was', async () => {
    setSession({ tier: 'free', userId: 'anon:1', token: 'anon-jwt' });
    stubWorker({ '/api/auth/complete': () => ({ status: 400, json: {
        error: 'This sign-in link has expired or was already used. Request a new one.',
    } }) });
    const r = await handleSignInReturn({ search: `?signin=${TOKEN}`, workerUrl: WORKER, replace: () => {} });
    assert.equal(r.status, 'error');
    assert.match(r.message, /expired or was already used/);
    assert.equal(getSession().userId, 'anon:1');
});

test('signOut forgets the account and takes a fresh anonymous browser id on the free plan', async () => {
    setSession({ tier: 'pro', userId: 'acct:1', token: 'session-jwt', email: 'teacher@example.test' });
    stubWorker({ '/api/identity': () => ({ json: { userId: 'anon:new', token: 'anon-new-jwt', tier: 'free', expiresAt: null } }) });
    await signOut({ workerUrl: WORKER });
    assert.equal(calls[0].path, '/api/identity');
    assert.equal(signedInEmail(), null);
    assert.equal(getSession().userId, 'anon:new');
    assert.equal(getSession().tier, 'free');
});

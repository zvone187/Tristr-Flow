'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { once } = require('node:events');
const http = require('node:http');
const test = require('node:test');
const { createDesktopSession } = require('../src/desktop-session');
const { signInWithGoogle } = require('../src/google-signin');
const service = require('../src/service');

const host = '127.0.0.1';
const code = 'A'.repeat(43);
const device = { email: 'google@example.test', apiToken: 'tfdesk_example', creditsMicros: 90000 };

async function begin(t, options = {}) {
  const controller = new AbortController();
  t.after(() => controller.abort());
  const opened = Promise.withResolvers();
  const result = signInWithGoogle({
    baseUrl: 'https://reader.example.test',
    action: 'login',
    signal: controller.signal,
    openExternal: opened.resolve,
    exchange: async () => device,
    ...options,
  });
  const url = new URL(await Promise.race([opened.promise, result]));
  const query = Object.fromEntries(url.searchParams);
  const path = '/google/callback?state=' + query.state + '&code=' + code;
  const request = (overrides = {}) => new Promise((resolve, reject) => {
    const req = http.request({ host, port: query.port, path, agent: false, ...overrides }, res => {
      let html = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { html += chunk; });
      res.on('error', reject);
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, html }));
    });
    req.on('error', reject);
    req.end();
  });
  return { controller, result, url, query, path, request };
}

test('one valid callback redeems a verifier-bound code for a scoped device session', async t => {
  const requests = [];
  const server = http.createServer((req, res) => {
    let text = '';
    req.on('data', chunk => { text += chunk; });
    req.on('end', () => {
      requests.push({ path: req.url, method: req.method, headers: req.headers, body: JSON.parse(text) });
      res.end(JSON.stringify(device));
    });
  });
  t.after(() => server.close());
  server.listen(0, host);
  await once(server, 'listening');
  const baseUrl = 'http://' + host + ':' + server.address().port;
  const state = {};
  const changes = [];
  const session = createDesktopSession({ state, baseUrl, service, onChange: action => changes.push(action) });
  const { url, query, result, request } = await begin(t, {
    action: 'signup', baseUrl, exchange: session.authenticateGoogle,
  });
  assert.equal(url.origin, baseUrl);
  assert.equal(url.pathname, '/signup');
  assert.deepEqual(Object.keys(query).sort(), ['challenge', 'desktop', 'port', 'state']);
  assert.equal(query.desktop, '1');
  assert.match(query.state, /^[a-zA-Z0-9_-]{43}$/);
  assert.match(query.challenge, /^[a-zA-Z0-9_-]{43}$/);
  assert.ok(Number(query.port) > 0 && Number(query.port) <= 65535);
  const { status, headers, html } = await request();
  assert.deepEqual(await result, device);
  assert.equal(status, 200);
  assert.equal(headers['cache-control'], 'no-store');
  assert.equal(headers['referrer-policy'], 'no-referrer');
  assert.match(headers['content-security-policy'], /default-src 'none'/);
  assert.deepEqual(changes, ['google']);
  assert.equal(state.serviceToken, device.apiToken);
  assert.equal(state.serviceEmail, device.email);
  assert.equal(requests.length, 1);
  const sent = requests[0];
  assert.equal(sent.method, 'POST');
  assert.equal(sent.path, '/api/auth/google/desktop');
  assert.equal(sent.headers['x-tristr-client'], 'desktop');
  assert.equal(sent.headers.authorization, undefined);
  assert.deepEqual(Object.keys(sent.body).sort(), ['code', 'verifier']);
  assert.equal(sent.body.code, code);
  const { verifier } = sent.body;
  assert.match(verifier, /^[a-zA-Z0-9_-]{43}$/);
  assert.notEqual(query.state, verifier);
  assert.equal(query.challenge, createHash('sha256').update(verifier).digest('base64url'));
  for (const secret of [query.state, verifier, code, device.email, device.apiToken]) {
    assert.ok(!html.includes(secret));
  }
  await assert.rejects(request(), { code: 'ECONNREFUSED' });
  await assert.rejects(session.authenticateGoogle({ code, verifier }), /Sign out/);
  assert.equal(requests.length, 1);
});

test('unrelated or malformed requests cannot consume the desktop callback', async t => {
  let exchanges = 0;
  const { url, request, path, query, result } = await begin(t, {
    exchange: async () => { exchanges++; return device; },
  });
  assert.equal(url.pathname, '/login');
  for (const invalid of [
    { headers: { Host: 'example.test:' + query.port } },
    { method: 'POST' },
    { path: '/favicon.ico' },
    { path: path.replace('/callback', '/callback/extra') },
    { path: path.replace(query.state, 'X'.repeat(43)) },
    { path: path + '&state=' + query.state },
    { path: path + '&code=' + code },
    { path: path.slice(0, -1) },
    { path: path.slice(0, -1) + '!' },
  ]) {
    assert.equal((await request(invalid)).status, 400);
  }
  assert.equal(exchanges, 0);
  assert.equal((await request()).status, 200);
  assert.deepEqual(await result, device);
  assert.equal(exchanges, 1);
});

test('cancellation while redeeming a code revokes the credential even with no newer login', async t => {
  const pending = Promise.withResolvers();
  const started = Promise.withResolvers();
  const revoked = Promise.withResolvers();
  const state = {};
  const session = createDesktopSession({
    state, onChange() {},
    service: {
      googleDesktop() { started.resolve(); return pending.promise; },
      async logout({ token }) { revoked.resolve(token); },
    },
  });
  const { controller, result, request } = await begin(t, { exchange: session.authenticateGoogle });
  const reply = request();
  await started.promise;
  await assert.rejects(request(), { code: 'ECONNREFUSED' });
  controller.abort();
  await assert.rejects(result, { name: 'AbortError' });
  assert.equal((await reply).status, 400);
  pending.resolve(device);
  assert.equal(await revoked.promise, device.apiToken);
  assert.ok(!state.serviceToken);
});

test('an immediate cancellation never opens the external browser', async () => {
  const controller = new AbortController();
  let opened = false;
  const result = signInWithGoogle({
    baseUrl: 'https://reader.example.test',
    action: 'login',
    signal: controller.signal,
    openExternal() { opened = true; },
  });
  controller.abort();
  await assert.rejects(result, { name: 'AbortError' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(opened, false);
});

test('a timed-out browser sign-in leaves no listener and uses fresh state on retry', async t => {
  const first = await begin(t, { timeoutMs: 100 });
  await assert.rejects(first.result, /timed out/);
  await assert.rejects(first.request(), { code: 'ECONNREFUSED' });
  const next = await begin(t);
  assert.notEqual(first.query.state, next.query.state);
  assert.notEqual(first.query.challenge, next.query.challenge);
  assert.equal((await next.request({ path: first.path })).status, 400);
  next.controller.abort();
  await assert.rejects(next.result, { name: 'AbortError' });
  await assert.rejects(next.request(), { code: 'ECONNREFUSED' });
});

test('the browser only opens trusted sign-in routes and launch errors are safe', async t => {
  let opened = 0;
  const openExternal = () => { opened++; throw new Error('secret'); };
  await assert.rejects(begin(t, { action: '/settings', openExternal }), /Choose/);
  await assert.rejects(begin(t, { baseUrl: 'http://example.test', openExternal }), /service address/);
  await assert.rejects(begin(t, { baseUrl: 'https://account:secret@example.test', openExternal }), /service address/);
  assert.equal(opened, 0);
  await assert.rejects(begin(t, { openExternal }), /open your browser/);
  assert.equal(opened, 1);
});

test('exchange errors never echo service messages, secrets or account data', async t => {
  const { result, request } = await begin(t, {
    exchange: async () => { throw Object.assign(new Error(device.apiToken), { status: 429 }); },
  });
  const failed = assert.rejects(result, /Please wait a minute/);
  const { html, status } = await request();
  await failed;
  assert.equal(status, 400);
  assert.ok(!html.includes(device.apiToken));
});

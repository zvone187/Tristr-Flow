'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { billingUrl, isPreferences, actOnUpdate } = require('../src/preferences-actions');

test('billing only passes a selected plan or billing anchor to the web account', () => {
  const base = 'https://service.test/old-path?token=drop#ignore';
  for (const plan of ['basic', 'pro', 'plans']) {
    assert.equal(billingUrl(base, plan), 'https://service.test/account?upgrade=' + plan);
  }
  assert.equal(billingUrl(base), 'https://service.test/account#billing');
  assert.equal(billingUrl('http://127.0.0.1:8000', 'basic'), 'http://127.0.0.1:8000/account?upgrade=basic');
  for (const plan of [null, 'free', 'pro&billing=linked', ['pro'], 'https://elsewhere.test/']) {
    assert.equal(billingUrl(base, plan), null);
  }
  assert.equal(billingUrl('file:///tmp/test'), null);
  assert.equal(billingUrl('https://user:password@service.test/'), null);
});

test('billing and updater actions require the active Preferences main frame', () => {
  const webContents = { mainFrame: {} };
  const win = { webContents, isDestroyed: () => false };
  const event = { sender: webContents, senderFrame: webContents.mainFrame };
  assert.equal(isPreferences(event, win), true);
  assert.equal(isPreferences({ ...event, senderFrame: {} }, win), false);
  assert.equal(isPreferences({ ...event, sender: {} }, win), false);
  assert.equal(isPreferences(event, null), false);
  assert.equal(isPreferences(event, { ...win, isDestroyed: () => true }), false);
});

test('a stale action or repeated click cannot approve download or restart', async () => {
  const calls = [];
  let phase = 'idle';
  const actions = {
    snapshot: () => ({ phase }),
    check() { calls.push('check'); phase = 'available'; },
    download() { calls.push('download'); phase = 'ready'; },
    install() { calls.push('install'); phase = 'installing'; },
  };
  for (const next of ['idle', 'available', 'ready']) {
    await actOnUpdate(next, actions);
    assert.equal((await actOnUpdate(next, actions)).phase, phase);
  }
  assert.deepEqual(calls, ['check', 'download', 'install']);
});

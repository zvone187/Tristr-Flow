'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { previewError } = require('../src/service');

const src = path.join(__dirname, '../src');
const html = fs.readFileSync(path.join(src, 'settings.html'), 'utf8');
const script = fs.readFileSync(path.join(src, 'settings-renderer.js'), 'utf8');
const labels = fs.readFileSync(path.join(__dirname, '../src/ui/voice-label.js'), 'utf8');
const tick = () => new Promise(setImmediate);

function openPreferences(account, { api = {}, Audio } = {}) {
  const elements = new Map();
  const created = [];
  function element() {
    const el = new EventTarget();
    return Object.assign(el, {
      textContent: '', value: '', dataset: {}, style: {}, classList: { toggle() {}, remove() {} },
      querySelectorAll: () => [], children: [], appendChild(child) { el.children.push(child); },
    });
  }
  for (const [, id] of html.matchAll(/ id="([^"]+)"/g)) elements.set(id, element());
  const providerButtons = ['', 'fish', 'elevenlabs'].map(value => {
    const button = element();
    button.dataset.val = value;
    return button;
  });
  elements.get('providers').querySelectorAll = () => providerButtons;
  Object.defineProperty(elements.get('list'), 'innerHTML', {
    set() { this.children = []; },
  });
  const document = new EventTarget();
  Object.assign(document, {
    getElementById: id => elements.get(id),
    querySelectorAll: selector => created.filter(el => '.' + el.className === selector),
    createElement: () => { const el = element(); created.push(el); return el; },
  });
  const window = new EventTarget();
  let signalChange;
  let logouts = 0;
  window.location = { hash: '' };
  window.prefs = {
    onPanel() { return () => {}; },
    get: async () => ({ speed: 1 }),
    listVoices: () => new Promise(() => {}),
    account,
    onAccountChanged(callback) { signalChange = callback; return () => {}; },
    logout: async () => { logouts++; return { ok: true }; },
    ...api,
  };
  vm.runInNewContext(labels + '\n' + script, { window, document, Audio });
  return { get: id => elements.get(id), balanceChanged: () => signalChange(), window, preview: () => document.querySelectorAll('.preview')[0], logouts: () => logouts };
}

test('account controls display an exhausted Basic balance and work while voices load', async () => {
  let charactersLeft = 0;
  let openedBilling = false;
  const prefs = openPreferences(async () => ({
    signedIn: true, email: 'reader@example.test', plan: 'basic', creditsDollars: '1.00', minutesLeft: 0, charactersLeft,
  }), { api: { async openBilling() { openedBilling = true; return { ok: true }; } } });
  await tick();
  assert.match(prefs.get('acctinfo').textContent, /reader@example\.test/);
  assert.match(prefs.get('acctinfo').textContent, /Basic/);
  assert.match(prefs.get('acctinfo').textContent, /0 characters left/);
  assert.doesNotMatch(prefs.get('acctinfo').textContent, /\$/);
  prefs.get('btnbilling').dispatchEvent(new Event('click'));
  assert.equal(openedBilling, true);
  charactersLeft = 321;
  prefs.balanceChanged();
  await tick();
  assert.match(prefs.get('acctinfo').textContent, /321 characters left/);
  assert.doesNotMatch(prefs.get('acctinfo').textContent, /0 min/);
  prefs.get('btnlogout').dispatchEvent(new Event('click'));
  await tick();
  assert.equal(prefs.logouts(), 1);
});

test('preferences report a failed attempt to open browser billing', async () => {
  const prefs = openPreferences(async () => ({ signedIn: true }), {
    api: { async openBilling() { throw new Error('No browser available'); } },
  });
  await tick();
  prefs.get('btnbilling').dispatchEvent(new Event('click'));
  await tick();
  assert.equal(prefs.get('acctmsg').hidden, false);
  assert.match(prefs.get('acctmsg').textContent, /could not open.*browser/i);
});

test('a late account refresh cannot overwrite a newer backend balance', async () => {
  let finishFirst;
  let calls = 0;
  const zero = { signedIn: true, email: 'reader@example.test', creditsDollars: '0.00', minutesLeft: 0 };
  const prefs = openPreferences(() => ++calls === 1
    ? new Promise(resolve => { finishFirst = resolve; })
    : Promise.resolve(zero));
  await tick();
  prefs.window.dispatchEvent(new Event('focus'));
  await tick();
  assert.match(prefs.get('acctinfo').textContent, /0 min left/);
  finishFirst({ ...zero, creditsDollars: '8.00', minutesLeft: 40 });
  await tick();
  assert.match(prefs.get('acctinfo').textContent, /0 min left/);
});

test('preferences let readers retry Fish Audio, filter by provider and select either voice', async () => {
  const eleven = { voice_id: 'el', provider: 'elevenlabs', name: 'Sarah' };
  const fish = { voice_id: 'fish:sample', provider: 'fish', name: 'River' };
  const selections = [];
  let attempts = 0;
  const prefs = openPreferences(async () => ({ signedIn: true, minutesLeft: 10 }), {
    api: {
      listVoices: async () => ++attempts === 1 ? [eleven] : [eleven, fish],
      setVoice: (id, name) => selections.push([id, name]),
    },
  });
  await tick();
  const list = prefs.get('list');
  const [, fishFilter, elevenFilter] = prefs.get('providers').querySelectorAll('button');
  assert.equal(prefs.get('voiceNotice').hidden, false);
  assert.match(prefs.get('voiceStatus').textContent, /Fish Audio/);
  assert.equal(list.children[0].dataset.id, 'el');
  fishFilter.dispatchEvent(new Event('click'));
  assert.equal(fishFilter.ariaPressed, 'true');
  prefs.get('retryVoices').dispatchEvent(new Event('click'));
  await tick();
  assert.equal(prefs.get('voiceNotice').hidden, true);
  assert.deepEqual(list.children.map(row => row.dataset.id), ['fish:sample']);
  list.children[0].dispatchEvent(new Event('click'));
  assert.equal(prefs.get('stabilityrow').hidden, true);
  elevenFilter.dispatchEvent(new Event('click'));
  assert.equal(elevenFilter.ariaPressed, 'true');
  assert.deepEqual(list.children.map(row => row.dataset.id), ['el']);
  list.children[0].dispatchEvent(new Event('click'));
  assert.equal(prefs.get('stabilityrow').hidden, false);
  assert.deepEqual(selections, [['fish:sample', 'River'], ['el', 'Sarah']]);
});

test('an exhausted preview directs the user to the account controls', async () => {
  const prefs = openPreferences(async () => ({ signedIn: true, creditsDollars: '0.00' }), {
    api: {
      listVoices: async () => [{ voice_id: 'example', name: 'Example' }],
      preview: async () => ({ error: previewError({ status: 402 }) }),
    },
  });
  await tick();
  prefs.preview().dispatchEvent(new Event('click'));
  await tick();
  assert.equal(prefs.get('previewStatus').hidden, false);
  assert.match(prefs.get('previewStatus').textContent, /not enough credits.*upgrade or manage plan/i);
});

test('leaving Preferences stops playback and discards late voice previews', async () => {
  let resolvePreview;
  let playCount = 0;
  let pauseCount = 0;
  class TestAudio extends EventTarget {
    async play() { playCount++; }
    pause() { pauseCount++; }
  }
  const prefs = openPreferences(async () => ({ signedIn: true }), {
    Audio: TestAudio,
    api: {
      listVoices: async () => [{ voice_id: 'example', name: 'Example' }],
      preview: () => new Promise(resolve => { resolvePreview = resolve; }),
    },
  });
  await tick();
  const clickPreview = () => prefs.preview().dispatchEvent(new Event('click'));
  clickPreview();
  resolvePreview({ audioBase64: 'fake' });
  await tick();
  assert.equal(playCount, 1);
  prefs.get('btnlogout').dispatchEvent(new Event('click'));
  assert.equal(pauseCount, 1);
  clickPreview();
  prefs.window.dispatchEvent(new Event('pagehide'));
  resolvePreview({ audioBase64: 'late' });
  await tick();
  assert.equal(playCount, 1);
});

test('desktop windows and their preloads expose no provider-key entry point', () => {
  for (const file of ['settings.html', 'settings-preload.js', 'onboarding.html', 'onboarding-preload.js']) {
    const source = fs.readFileSync(path.join(src, file), 'utf8');
    assert.doesNotMatch(source, /setOwnKey|setFishKey|ownkey|fishkey|API key|btnContinueKey/i, file);
  }
});

test('the balance meter shows usable credits and leaves larger existing balances intact', async () => {
  const account = {
    plan: 'basic', charactersPerPeriod: 70275, charactersLeft: 39354,
    minutesLeft: 42, creditsRenewAt: '2027-01-21T18:00:00Z',
  };
  const prefs = openPreferences(async () => account);
  await tick();
  const meter = prefs.get('credit-meter');
  assert.equal(meter.hidden, false);
  assert.equal(meter.max, 70275);
  assert.equal(meter.value, 39354);
  assert.equal(prefs.get('sidetime').textContent, 'About 42 min left');
  assert.match(prefs.get('renewal').textContent, /^Paid through /);
  account.charactersLeft = 80000;
  prefs.balanceChanged();
  await tick();
  assert.equal(meter.hidden, true);
  assert.equal(prefs.get('characters').textContent, (80000).toLocaleString() + ' characters left');
});

test('filtering discards a pending preview and keeps the selected voice unambiguous', async () => {
  const { CURATED } = require('../src/voices');
  let done;
  let played = false;
  const prefs = openPreferences(async () => ({ signedIn: true }), {
    Audio: class extends EventTarget { play() { played = true; } },
    api: {
      get: async () => ({ voiceId: CURATED[0].voice_id, voiceName: CURATED[0].name, speed: 1 }),
      listVoices: async () => CURATED,
      preview: () => new Promise(resolve => { done = resolve; }),
      setVoice() {},
    },
  });
  await tick();
  assert.equal(prefs.get('active-name').textContent, 'Hope · Clear');
  prefs.get('list').children[1].dispatchEvent(new Event('click'));
  assert.equal(prefs.get('active-name').textContent, 'Hope · Conversational');
  const button = prefs.preview();
  button.dispatchEvent(new Event('click'));
  assert.equal(button.dataset.state, 'loading');
  prefs.get('providers').querySelectorAll('button')[1].dispatchEvent(new Event('click'));
  done({ audioBase64: 'late' });
  await tick();
  assert.equal(button.dataset.state, 'idle');
  assert.equal(played, false);
});

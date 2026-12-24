'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const script = fs.readFileSync(path.join(__dirname, '../src/onboarding-renderer.js'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '../src/onboarding.html'), 'utf8');
const labels = fs.readFileSync(path.join(__dirname, '../src/ui/voice-label.js'), 'utf8');
const tick = () => new Promise((resolve) => setImmediate(resolve));

function setup(overrides = {}, Audio) {
  const elements = new Map();
  function element() {
    const handlers = {};
    return {
      hidden: false, disabled: false, textContent: '', value: '', dataset: {},
      classList: { toggle() {} },
      setAttribute() {},
      focus() { this.focused = true; },
      addEventListener(event, handler) { handlers[event] = handler; },
      emit(event, data = {}) { return handlers[event]?.({ preventDefault() {}, ...data }); },
      appendChild() {},
    };
  }
  for (const [tag, id] of html.matchAll(/<[a-z][a-z0-9]*\b[^>]*? id="([^"]+)"[^>]*>/g)) {
    const node = element();
    node.hidden = /\shidden\b/.test(tag);
    node.disabled = /\sdisabled\b/.test(tag);
    node.checked = /\schecked\b/.test(tag);
    elements.set(id, node);
  }
  const get = (id) => elements.get(id);
  const voice = get('voice');
  voice.options = [];
  voice.appendChild = option => {
    if (option.label) {
      option.appendChild = child => {
        child.group = option.label;
        voice.appendChild(child);
      };
      return;
    }
    if (option.selected || !voice.options.length) voice.selectedIndex = voice.options.length;
    voice.options.push(option);
  };
  Object.defineProperties(voice, {
    innerHTML: { set() { voice.options = []; } },
    selectedOptions: { get() { return [voice.options[voice.selectedIndex]]; } },
  });
  const document = { ...element(), getElementById: get, querySelectorAll: () => [], createElement: element };
  const onb = {
    account: async () => ({ mode: 'unconfigured' }),
    get: async () => ({}),
    curatedVoices: async () => [],
    track() {},
    ...overrides,
  };
  const window = Object.assign(new EventTarget(), { onb });
  vm.runInNewContext(labels + '\n' + script, { document, window, Event, Audio });
  get('email').value = ' user@example.test ';
  get('pass').value = 'mock-password';
  async function submit() {
    await get('accountForm').emit('submit');
    await tick();
  }
  return { get, submit, window };
}

test('the default account form signs in and shows setup while voice loading is pending', async () => {
  const requests = [];
  const { get, submit } = setup({
    login: async (email, password) => { requests.push(['login', email, password]); return { ok: true, email }; },
    signup: async () => { requests.push(['signup']); return { ok: false }; },
    curatedVoices: () => new Promise(() => {}),
  });
  await tick();
  await submit();
  assert.deepEqual(requests, [['login', 'user@example.test', 'mock-password']]);
  assert.equal(get('step2').hidden, false);
  assert.equal(get('setupTitle').focused, true);
});

test('selecting Create account makes a form submission sign up and allows retry after an error', async () => {
  let attempts = 0;
  const { get, submit } = setup({
    signup: async () => {
      attempts++;
      if (attempts === 1) throw new Error('Connection interrupted');
      return { ok: true, email: 'user@example.test' };
    },
  });
  await tick();
  await get('btnSignup').emit('click');
  assert.match(get('accountTitle').textContent, /Create your/);
  assert.equal(get('pass').autocomplete, 'new-password');
  assert.equal(attempts, 0);
  await submit();
  assert.ok(get('acctMsg').textContent);
  assert.equal(get('step2').hidden, true);
  assert.equal(get('btnAuthSubmit').disabled, false);
  await submit();
  assert.equal(attempts, 2);
  assert.equal(get('step2').hidden, false);
});

test('repeated Return transmits one login and permits correction after rejection', async () => {
  let respond;
  let calls = 0;
  const { get, submit } = setup({
    login: () => { calls++; return new Promise(resolve => { respond = resolve; }); },
  });
  await tick();
  const inProgress = submit();
  await submit();
  assert.equal(calls, 1);
  respond({ ok: false, error: 'Invalid email or password' });
  await inProgress;
  assert.equal(get('step1').hidden, false);
  assert.equal(get('btnAuthSubmit').disabled, false);
  assert.equal(get('acctMsg').textContent, 'Invalid email or password');
});

test('Google opens only on request, uses the selected mode and restores the existing setup flow', async () => {
  for (const action of ['login', 'signup']) {
    const calls = [];
    const response = Promise.withResolvers();
    const { get, submit } = setup({
      google: mode => { calls.push(mode); return response.promise; },
      [action]: () => calls.push('email'),
    });
    await tick();
    if (action === 'signup') await get('btnSignup').emit('click');
    assert.deepEqual(calls, []);
    const pending = get('btnGoogle').emit('click');
    assert.equal(get('googleWait').hidden, false);
    assert.equal(get('btnCancelGoogle').focused, true);
    for (const id of ['btnLogin', 'btnSignup', 'btnGoogle', 'email', 'pass', 'btnAuthSubmit']) {
      assert.equal(get(id).disabled, true, id);
    }
    await get('btnGoogle').emit('click');
    await submit();
    assert.deepEqual(calls, [action]);
    response.resolve({ ok: true, email: 'google@example.test' });
    await pending;
    assert.equal(get('pass').value, '');
    assert.equal(get('step1').hidden, true);
    assert.equal(get('setupTitle').focused, true);
    assert.equal(get('who').textContent, 'google@example.test');
  }
});

test('Google cancellation and timeouts allow a retry or switching to email', async () => {
  const pending = Promise.withResolvers();
  let starts = 0;
  let cancels = 0;
  const { get, submit } = setup({
    google: async () => ++starts === 1 ? pending.promise : { ok: false, error: 'Sign-in timed out.' },
    cancelGoogle() { cancels++; pending.resolve({ ok: false, cancelled: true }); },
    login: async email => ({ ok: true, email }),
  });
  await tick();
  const first = get('btnGoogle').emit('click');
  get('btnCancelGoogle').emit('click');
  get('btnCancelGoogle').emit('click');
  await first;
  assert.equal(cancels, 1);
  assert.match(get('acctMsg').textContent, /cancelled/);
  assert.equal(get('googleWait').hidden, true);
  assert.equal(get('btnGoogle').focused, true);
  await get('btnGoogle').emit('click');
  assert.match(get('acctMsg').textContent, /timed out/);
  assert.equal(get('btnAuthSubmit').disabled, false);
  await submit();
  assert.equal(get('who').textContent, 'user@example.test');
});

test('leaving the page cancels an outstanding browser request', async () => {
  const response = Promise.withResolvers();
  let cancels = 0;
  const { get, window } = setup({
    google: () => response.promise,
    cancelGoogle() { cancels++; response.resolve({ ok: false, cancelled: true }); },
  });
  await tick();
  const pending = get('btnGoogle').emit('click');
  window.dispatchEvent(new Event('pagehide'));
  await pending;
  assert.equal(cancels, 1);
  assert.equal(get('step1').hidden, false);
});

test('reopening setup restores the signed-in account without reentering a password', async () => {
  const { get } = setup({
    account: async () => ({ mode: 'service', email: 'saved@example.test' }),
    curatedVoices: () => new Promise(() => {}),
  });
  await tick();
  assert.equal(get('step2').hidden, false);
  assert.equal(get('step1').hidden, true);
  assert.equal(get('who').textContent, 'saved@example.test');
});

test('setup puts recommendations ahead of the remaining voices and keeps the saved selection', async () => {
  const { get } = setup({
    account: async () => ({ mode: 'service' }),
    get: async () => ({ voiceId: 'original', voiceName: 'Original' }),
    curatedVoices: async () => [
      { voice_id: 'hope', name: 'Hope · Your Conversational Bestie', recommended: true },
      { voice_id: 'fish:tristr-narrator', name: 'Narrator', recommended: true },
      { voice_id: 'original', name: 'Original' },
    ],
  });
  await tick();
  const voice = get('voice');
  assert.deepEqual(voice.options.map(v => v.group), ['Recommended', 'Recommended', 'More voices']);
  assert.equal(voice.selectedOptions[0].value, 'original');
  assert.equal(voice.options[1].textContent, 'Narrator · Less expensive');
});

test('setup shows price tiers and preserves the selected voice across a retry', async () => {
  const fish = { voice_id: 'fish:first', name: 'Taylor', provider: 'fish' };
  const eleven = { voice_id: 'el', name: 'Taylor', provider: 'elevenlabs' };
  let attempts = 0;
  const choices = [];
  const { get } = setup({
    account: async () => ({ mode: 'service' }),
    get: async () => ({ voiceId: fish.voice_id, voiceName: fish.name }),
    curatedVoices: async () => ++attempts === 1 ? [eleven] : [eleven, fish],
    setVoice: (id, name) => choices.push([id, name]),
  });
  await tick();
  const voice = get('voice');
  assert.equal(get('voiceNotice').hidden, false);
  assert.equal(voice.selectedOptions[0].value, fish.voice_id);
  voice.selectedIndex = 1;
  await voice.emit('change');
  await get('retryVoices').emit('click');
  assert.equal(get('voiceNotice').hidden, true);
  assert.equal(voice.selectedOptions[0].value, eleven.voice_id);
  assert.deepEqual(voice.options.map(v => v.textContent), ['Taylor · More expensive', 'Taylor · Less expensive']);
  voice.selectedIndex = 1;
  await voice.emit('change');
  assert.deepEqual(choices, [['el', 'Taylor'], ['fish:first', 'Taylor']]);
});

test('a migrated API-key profile must sign in before setup or permission controls', async () => {
  const { get } = setup({
    account: async () => ({ mode: 'unconfigured', email: '', onboarded: true }),
  });
  await tick();
  assert.equal(get('step1').hidden, false);
  assert.equal(get('step2').hidden, true);
  assert.doesNotMatch(html, /ownKey|btnContinueKey|ElevenLabs key/);
  assert.ok(html.indexOf('id="accessCard"') > html.indexOf('id="step2"'));
});

function previewSetup(preview) {
  const players = [];
  class TestAudio extends EventTarget {
    constructor(url) {
      super();
      this.url = url;
      players.push(this);
    }
    async play() { this.playing = true; }
    pause() { this.playing = false; }
  }
  const panel = setup({
    login: async () => ({ ok: true, email: 'user@example.test' }),
    logout: async () => ({ ok: true }),
    get: async () => ({ speed: 1.5 }),
    curatedVoices: async () => [
      { voice_id: 'el', provider: 'elevenlabs', name: 'Taylor' },
      { voice_id: 'fish:first', provider: 'fish', name: 'Taylor' },
    ],
    setVoice() {},
    setOpenAtLogin: async () => {},
    finish() {},
    preview,
  }, TestAudio);
  return { ...panel, players, click: () => panel.get('btnPreview').emit('click') };
}

test('previews require sign-in and an explicit click, then use the selected voice and saved speed', async () => {
  const calls = [];
  const { get, submit, players, click } = previewSetup(async (...args) => {
    calls.push(args);
    return { audioBase64: 'ZGF0YQ==' };
  });
  assert.equal(get('btnPreview').disabled, true);
  await click();
  await submit();
  assert.equal(get('btnPreview').disabled, false);
  assert.deepEqual(calls, []);
  await click();
  assert.deepEqual(calls, [['el', 1.5]]);
  assert.equal(players[0].playbackRate, 1.5);
  assert.equal(players[0].playing, true);
  assert.equal(get('previewLabel').textContent, 'Stop');
  get('voice').selectedIndex = 1;
  await get('voice').emit('change');
  assert.equal(players[0].playing, false);
  assert.equal(calls.length, 1);
  await click();
  assert.deepEqual(calls[1], ['fish:first', 1.5]);
  players[0].dispatchEvent(new Event('ended'));
  assert.equal(players[1].playing, true);
  players[1].dispatchEvent(new Event('ended'));
  assert.equal(get('previewLabel').textContent, 'Preview');
});

test('stopped, switched and closed previews ignore late results and never play after sign-out', async () => {
  let resolve;
  const { get, submit, players, window, click } = previewSetup(() => new Promise(done => { resolve = done; }));
  await submit();
  for (const stop of [
    click, () => get('voice').emit('change'), () => get('btnDone').emit('click'),
    () => get('btnSignOut').emit('click'), () => window.dispatchEvent(new Event('pagehide')),
  ]) {
    const pending = click();
    assert.equal(get('btnPreview').dataset.state, 'loading');
    await stop();
    resolve({ audioBase64: 'ZGF0YQ==' });
    await pending;
    assert.equal(get('previewLabel').textContent, 'Preview');
  }
  assert.deepEqual(players, []);
});

test('onboarding shows provider errors, recovers on retry, and stops playing on completion', async () => {
  let calls = 0;
  const { submit, get, players, click } = previewSetup(async () => ++calls === 1
    ? { error: 'Not enough credits for a preview.' }
    : { audioBase64: 'ZGF0YQ==' });
  await submit();
  await click();
  assert.match(get('previewStatus').textContent, /Not enough credits/);
  await click();
  assert.equal(get('previewStatus').textContent, '');
  assert.equal(players[0].playing, true);
  await get('btnDone').emit('click');
  assert.equal(players[0].playing, false);
});

test('a signed-in user can log out before completing setup', async () => {
  let signouts = 0;
  const { get } = setup({
    account: async () => ({ mode: 'service', email: 'saved@example.test' }),
    logout: async () => { signouts++; return { ok: true }; },
  });
  await tick();
  await get('btnSignOut').emit('click');
  assert.equal(signouts, 1);
});

test('finishing repeat setup preserves the existing Open at Login choice', async () => {
  const writes = [];
  let finished = false;
  let resolveSettings;
  const { get } = setup({
    account: async () => ({ mode: 'service', email: 'saved@example.test', onboarded: true }),
    get: () => new Promise(resolve => { resolveSettings = resolve; }),
    setOpenAtLogin: async value => { writes.push(value); },
    finish: () => { finished = true; },
  });
  await tick();
  resolveSettings({ openAtLogin: false });
  await tick();
  assert.equal(get('openAtLogin').checked, false);
  await get('btnDone').emit('click');
  assert.deepEqual(writes, []);
  assert.equal(finished, true);
});

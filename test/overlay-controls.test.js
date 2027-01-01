'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = name => fs.readFileSync(path.join(__dirname, '../src/overlay.' + name), 'utf8');
const labels = fs.readFileSync(path.join(__dirname, '../src/ui/voice-label.js'), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));

function element() {
  const classes = new Set();
  return Object.assign(new EventTarget(), {
    style: {}, dataset: {}, textContent: '',
    classList: {
      add(name) { classes.add(name); },
      remove(name) { classes.delete(name); },
      contains(name) { return classes.has(name); },
      toggle(name, on) { if (on) classes.add(name); else classes.delete(name); },
    },
    setAttribute(name, value) { this[name] = value; },
    getAttribute(name) { return this[name]; },
    contains() { return false; },
    appendChild() {},
    click() { this.dispatchEvent(new Event('click')); },
  });
}

function setup() {
  const elements = new Map(Array.from(source('html').matchAll(/ id="([^"]+)"/g), ([, id]) => [id, element()]));
  const get = id => elements.get(id);
  get('voicepanel').hidden = true;
  const document = Object.assign(element(), { getElementById: get, createElement: element, querySelectorAll: () => [] });
  for (const el of elements.values()) el.focus = () => { document.activeElement = el; };
  const events = {};
  const speak = { started() {}, paused() {}, ended() {}, listVoices: () => new Promise(() => {}), currentVoiceId: () => null };
  for (const name of ['Loading', 'Segment', 'Chunk', 'AllDone', 'Error', 'FontSize', 'Speed', 'Stop']) {
    speak['on' + name] = callback => { events[name] = callback; };
  }
  const clips = [];
  class Audio extends EventTarget {
    constructor() {
      super();
      this.paused = true;
      this.buffered = { length: 0 };
      this.currentTime = 0;
      clips.push(this);
    }
    removeAttribute() {}
    async play() { this.paused = false; this.dispatchEvent(new Event('playing')); }
    pause() { this.paused = true; this.dispatchEvent(new Event('pause')); }
  }
  const context = {
    document, window: { speak }, Audio, MediaSource: EventTarget,
    URL: { createObjectURL: () => 'blob:sample', revokeObjectURL() {} },
    requestAnimationFrame() {}, clearTimeout,
  };
  vm.runInNewContext(labels + '\n' + source('js'), context);
  events.Loading({ gen: 1, voice: 'Adrian', speed: 1 });
  return { get, document, events, speak, clips, preview: context.previewVoice };
}

test('the overlay shows the current transport state and includes the tail after the last word', async () => {
  const { get, events, clips: [reader] } = setup();
  const play = get('playpause');
  assert.equal(play.disabled, true);
  reader.buffered = { length: 1, end: () => 9 };
  events.Chunk({ alignment: {
    characters: ['A'], character_start_times_seconds: [0], character_end_times_seconds: [8.7],
  } });
  await reader.play();
  assert.equal(play['aria-label'], 'Pause');
  play.click();
  assert.equal(play['aria-label'], 'Play');
  assert.equal(get('status').textContent, 'Paused');
  reader.currentTime = 9;
  reader.dispatchEvent(new Event('timeupdate'));
  assert.equal(get('tcur').textContent, '0:09');
  assert.equal(get('tdur').textContent, '0:09');
  events.Speed({ speed: 2.5 });
  assert.equal(get('speedup').disabled, true);
  events.Speed({ speed: 0.7 });
  assert.equal(get('speeddown').disabled, true);
  assert.equal(get('speedup').disabled, false);
});

test('minimizing keeps the same playing or paused reading and never requests a stop', async () => {
  const { get, speak, clips } = setup();
  const actions = [];
  speak.minimize = () => actions.push('minimize');
  speak.close = () => actions.push('close');
  const [reader] = clips;
  await reader.play();
  reader.currentTime = 3;
  get('minimize').click();
  assert.equal(reader.paused, false);
  assert.equal(reader.currentTime, 3);
  reader.pause();
  get('minimize').click();
  assert.equal(reader.paused, true);
  assert.equal(clips.length, 1);
  assert.deepEqual(actions, ['minimize', 'minimize']);
  get('close').click();
  assert.deepEqual(actions, ['minimize', 'minimize', 'close']);
});

test('the desktop pin mirrors the saved choice on load and can be toggled mid-reading', async () => {
  const { get, speak, events, clips } = setup();
  const pin = get('pin');
  const saved = [];
  speak.setPinned = value => saved.push(value);
  assert.equal(pin.getAttribute('aria-pressed'), 'false');
  await clips[0].play();
  pin.click();
  assert.equal(pin.getAttribute('aria-pressed'), 'true');
  assert.match(pin.title, /all desktops/i);
  assert.equal(clips[0].paused, false);
  events.Loading({ gen: 2, voice: 'Adrian', pinned: true });
  assert.equal(pin.getAttribute('aria-pressed'), 'true');
  pin.click();
  assert.equal(pin.getAttribute('aria-pressed'), 'false');
  assert.match(pin.title, /this desktop/i);
  assert.deepEqual(saved, [true, false]);
  events.Loading({ gen: 3, voice: 'Adrian', pinned: true });
  assert.equal(pin.getAttribute('aria-pressed'), 'true');
  assert.deepEqual(saved, [true, false]);
});

test('ending a reading clears its quick picker and ignores a pending preview', async () => {
  const { get, events, speak, clips, preview } = setup();
  let resolve;
  speak.previewVoice = () => new Promise(done => { resolve = done; });
  get('voice').click();
  assert.equal(get('voice')['aria-expanded'], 'true');
  const button = element();
  const request = preview('fish:test', button);
  assert.equal(button.dataset.state, 'loading');
  events.Stop();
  assert.equal(get('voicepanel').hidden, true);
  assert.equal(get('voice')['aria-expanded'], 'false');
  assert.equal(button.dataset.state, 'idle');
  resolve({ audioBase64: 'mock' });
  await request;
  assert.equal(clips.length, 1);
});

test('stopping an open preview also stops the main audio without resuming it', async () => {
  const { get, events, speak, clips, preview } = setup();
  speak.previewVoice = async () => ({ audioBase64: 'mock' });
  await clips[0].play();
  get('voice').click();
  const button = element();
  await preview('fish:test', button);
  assert.equal(clips[0].paused, true);
  assert.equal(clips[1].paused, false);
  events.Stop();
  await tick();
  assert.ok(clips.every(clip => clip.paused));
  assert.equal(button.dataset.state, 'idle');
});

test('speed keys follow the requested direction between presets and stop at both limits', () => {
  const { document, events, speak } = setup();
  const saved = [];
  speak.setSpeed = value => saved.push(value);
  const press = key => document.dispatchEvent(Object.assign(new Event('keydown'), { key }));
  events.Speed({ speed: 0.7 });
  press('ArrowLeft');
  press('ArrowRight');
  press('ArrowLeft');
  events.Speed({ speed: 1.1 });
  press('ArrowRight');
  events.Speed({ speed: 1.1 });
  press('ArrowLeft');
  events.Speed({ speed: 2.5 });
  press('ArrowRight');
  assert.deepEqual(saved, [0.75, 0.7, 1.25, 1]);
});

test('More voices specifically requests the voice library when opening Preferences', () => {
  const { get, speak } = setup();
  const panels = [];
  speak.openSettings = panel => panels.push(panel);
  get('settings').click();
  get('voice').click();
  get('voicemore').click();
  assert.deepEqual(panels, [undefined, 'voices']);
});

test('only account credit errors show the billing action and a new read clears it', () => {
  const { get, document, events, speak } = setup();
  const panels = [];
  speak.openSettings = panel => panels.push(panel);
  const billing = get('view-billing');
  const payload = '<img src=x onerror=alert(1)> Not enough credits.';
  assert.equal(billing.hidden, true);
  events.Error({ message: payload });
  assert.equal(billing.hidden, true);
  billing.click();
  assert.deepEqual(panels, []);
  get('textwrap').focus();
  events.Error({ message: payload, insufficientCredits: true });
  assert.equal(get('text').textContent, payload);
  assert.equal(get('text').innerHTML, '');
  assert.equal(billing.hidden, false);
  assert.equal(document.activeElement, billing);
  billing.click();
  assert.deepEqual(panels, ['account']);
  events.Loading({ gen: 2, voice: 'Hope', speed: 1 });
  assert.equal(billing.hidden, true);
  assert.equal(document.activeElement, get('textwrap'));
  events.Error({ message: 'Not enough credits.', insufficientCredits: true });
  events.Error({ message: 'Voice unavailable.', insufficientCredits: false });
  assert.equal(billing.hidden, true);
  events.Error({ message: 'Not enough credits.', insufficientCredits: true });
  events.Stop();
  assert.equal(billing.hidden, true);
});

test('picker navigation skips headings and uses the same price labels in both windows', () => {
  const window = {};
  const document = { createElement: element };
  vm.runInNewContext(labels, { window, document });
  const items = [];
  const list = {
    appendChild(row) { row.parentElement = list; items.push(row); },
    querySelectorAll(selector) {
      assert.equal(selector, ':scope > [data-id]');
      return items.filter(row => row.dataset.id);
    },
  };
  const voices = [{ voice_id: 'fish:ava', recommended: true }, { voice_id: 'other' }];
  window.appendVoiceRows(list, voices, element, 'h3');
  assert.deepEqual(items.map(item => item.dataset.id || item.textContent), ['Recommended', 'fish:ava', 'More voices', 'other']);
  const [, first, , last] = items;
  assert.equal(window.voiceRowForKey(first, 'ArrowDown'), last);
  assert.equal(window.voiceRowForKey(last, 'ArrowUp'), first);
  assert.equal(window.voiceRowForKey(first, 'End'), last);
  assert.equal(window.voiceRowForKey(last, 'Home'), first);
  assert.equal(window.voiceRowForKey(first, 'ArrowUp'), null);
  assert.equal(window.voiceRowForKey(last, 'ArrowDown'), null);
  assert.equal(window.voiceRowForKey(first, 'Enter'), undefined);
  assert.equal(window.voicePriceLabel(first.dataset.id), 'Less expensive');
  assert.equal(window.voicePriceLabel(last.dataset.id), 'More expensive');
});

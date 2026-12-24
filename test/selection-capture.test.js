'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const selection = fs.readFileSync(path.join(__dirname, '../src/selection.js'), 'utf8');
const object = properties => ({ isNil: () => false, ...properties });
// Opaque AX references are functions without Objective-C's isNil() in JXA.
const opaque = properties => Object.assign(() => {}, properties);
const box = value => object({ value });
const array = (...items) => object({ count: items.length, objectAtIndex: i => items[i] });

// Run both sides of getSelectedText without launching osascript. The fake Mac
// has a focused text field and a clipboard that starts with unrelated text.
async function capture({
  copy, delay = 0, selected, secure, denied, held, unavailable, interrupted, tray, failedActivation, enabled = true,
} = {}) {
  let elapsed = 0;
  let changeCount = 1;
  let clipboard = { text: 'Previous clipboard' };
  let environment;
  const tristr = object({ processIdentifier: 102 });
  const calls = { presses: 0, posts: 0, clears: 0, reads: 0 };
  const field = opaque({
    AXRole: box('AXTextField'),
    AXSubrole: box(secure ? 'AXSecureTextField' : 'AXStandardTextField'),
    AXSelectedText: selected && box(selected),
    AXValue: box('Entire document'),
  });
  const item = opaque({ AXMenuItemCmdChar: opaque({ value: 'C' }), AXMenuItemCmdModifiers: 0, AXEnabled: enabled });
  const parent = child => opaque({ AXChildren: array(child) });
  const axApp = opaque({
    AXFocusedUIElement: field,
    AXMenuBar: copy && parent(parent(parent(item))),
  });
  const app = object({
    processIdentifier: 101,
    activateWithOptions() { if (!failedActivation) workspace.frontmostApplication = app; },
  });
  const workspace = { frontmostApplication: tray ? tristr : app };
  const pb = {
    accessBehavior: denied ? 3 : 1,
    get changeCount() { return changeCount; },
    get pasteboardItems() {
      calls.reads++;
      if (unavailable) return null;
      return array(object({ types: array('text'), dataForType: () => box(clipboard.text) }));
    },
    stringForType(type) {
      calls.reads++;
      return elapsed >= delay && clipboard[type] ? box(clipboard[type]) : null;
    },
    dataForType(type) { return this.stringForType(type); },
    get clearContents() {
      calls.clears++;
      clipboard = {};
      return ++changeCount;
    },
    writeObjects(items) { clipboard = items[0]; return true; },
  };
  const $ = Object.assign(value => value, {
    NSProcessInfo: { processInfo: { environment: { objectForKey: name => box(environment[name]) } } },
    NSRunningApplication: { runningApplicationWithProcessIdentifier: pid => pid === app.processIdentifier ? app : null },
    NSWorkspace: { sharedWorkspace: workspace },
    NSThread: {
      sleepForTimeInterval(seconds) {
        elapsed += seconds;
        if (interrupted === 'focus') workspace.frontmostApplication = object({ processIdentifier: 103 });
        if (interrupted === 'clipboard') {
          clipboard = { text: 'Concurrent clipboard write' };
          changeCount++;
        }
      },
    },
    NSPasteboard: { generalPasteboard: pb },
    NSPasteboardTypeString: 'text', NSPasteboardTypeHTML: 'html',
    NSPasteboardItem: { alloc: { get init() {
      return { setDataForType(data, type) { this[type] = data.value; return true; } };
    } } },
    NSArray: { arrayWithArray: items => items },
    NSString: { alloc: { initWithDataEncoding: data => data } },
    IsSecureEventInputEnabled: () => false,
    AXIsProcessTrusted: () => true,
    AXUIElementCreateApplication(pid) {
      assert.equal(pid, app.processIdentifier);
      return axApp;
    },
    AXUIElementCopyAttributeValue(element, key, ref) {
      if (element[key] === undefined) return -25205;
      ref[0] = element[key];
      return 0;
    },
    AXUIElementPerformAction(element, action) {
      assert.equal(element, item);
      assert.equal(action, 'AXPress');
      calls.presses++;
      changeCount++;
      clipboard = copy;
      return 0;
    },
    CGEventSourceFlagsState: () => held || (interrupted === 'focus' && elapsed === 0) ? 0x60000 : 0,
    CGEventSourceCreate: () => ({}), CGEventCreateKeyboardEvent: () => ({}),
    CGEventSetFlags() {}, CGEventPost() { calls.posts++; },
  });
  const ObjC = { import() {}, unwrap: obj => obj.value ?? obj };
  function execFile(file, args, options, done) {
    assert.equal(file, '/usr/bin/osascript');
    environment = options.env;
    const script = args[args.indexOf('-e') + 1];
    const output = vm.runInNewContext(script + '\nrun()', { $, ObjC, Ref: () => [] }, { timeout: 1000 });
    done(null, output);
  }
  const mod = { exports: {} };
  vm.runInNewContext(selection, {
    module: mod,
    process: { platform: 'darwin', pid: tristr.processIdentifier, env: {} },
    require(name) {
      assert.match(name, /^(node:)?child_process$/);
      return { execFile };
    },
  });
  const result = await mod.exports.getSelectedText({ targetPid: tray ? app.processIdentifier : 0 });
  return { result, calls, clipboard };
}

test('waits for the selected text after Copy announces a change, then restores the clipboard', async () => {
  const { result, calls, clipboard } = await capture({ copy: { text: 'New selection' }, delay: 0.06 });
  assert.equal(result.text, 'New selection');
  assert.equal(result.source, 'ax-menu');
  assert.equal(calls.presses, 1);
  assert.equal(calls.posts, 0);
  assert.equal(clipboard.text, 'Previous clipboard');
});

test('preserves copied HTML when the source has no plain text flavor', async () => {
  const html = '<p>One<br>Two</p>';
  const { result, clipboard } = await capture({ copy: { html } });
  assert.equal(result.html, html);
  assert.equal(result.reason, '');
  assert.equal(clipboard.text, 'Previous clipboard');
});

test('menu Copy preserves formatted posts even with held modifiers and a plain AX selection', async () => {
  const copy = { text: 'First\nSecond', html: '<div style="white-space:pre-wrap">First\nSecond</div>' };
  const { result, calls } = await capture({ copy, held: true, selected: copy.text });
  assert.equal(result.text, copy.text);
  assert.equal(result.html, copy.html);
  assert.equal(calls.posts, 0);
});

test('an unchanged clipboard never becomes a new selection', async () => {
  const { result, calls } = await capture();
  assert.equal(result.text, '');
  assert.equal(result.html, '');
  assert.equal(calls.clears, 0);
});

test('paste denial prevents copying and changing the clipboard', async () => {
  const { result, calls } = await capture({ denied: true, copy: { text: 'Selection' } });
  assert.equal(result.reason, 'paste-denied');
  assert.deepEqual(calls, { presses: 0, posts: 0, clears: 0, reads: 0 });
});

test('with paste access off, an authorized Accessibility selection needs no clipboard access', async () => {
  const { result, calls } = await capture({ denied: true, selected: 'Selected words' });
  assert.equal(result.source, 'ax-selected');
  assert.equal(result.text, 'Selected words');
  assert.deepEqual(calls, { presses: 0, posts: 0, clears: 0, reads: 0 });
});

test('cannot overwrite a clipboard that could not be backed up', async () => {
  const { result, calls } = await capture({ copy: { text: 'Other words' }, unavailable: true, selected: 'AX only' });
  assert.equal(result.text, 'AX only');
  assert.equal(calls.presses, 0);
  assert.equal(calls.posts, 0);
  assert.equal(calls.clears, 0);
});

test('a later clipboard write is neither read nor overwritten while waiting for promised data', async () => {
  const { result, calls, clipboard } = await capture({ copy: {}, interrupted: 'clipboard' });
  assert.equal(result.text, '');
  assert.equal(calls.clears, 0);
  assert.equal(clipboard.text, 'Concurrent clipboard write');
});

test('a held hotkey never posts a modified Copy shortcut', async () => {
  const { result, calls } = await capture({ held: true });
  assert.equal(calls.posts, 0);
  assert.equal(result.text, '');
});

test('opaque Accessibility elements and primitive false keep disabled Copy inactive', async () => {
  const { result, calls } = await capture({ enabled: false, copy: { text: 'Unavailable' }, selected: 'Selected' });
  assert.equal(calls.presses, 0);
  assert.equal(result.text, 'Selected');
  assert.equal(result.source, 'ax-selected');
});

test('a focus switch while releasing the hotkey cancels synthetic Copy', async () => {
  const { calls } = await capture({ interrupted: 'focus' });
  assert.equal(calls.posts, 0);
});

test('the tray fallback posts Copy only after the selection owner is frontmost again', async () => {
  const success = await capture({ tray: true });
  assert.equal(success.calls.posts, 4);
  const failed = await capture({ tray: true, failedActivation: true });
  assert.equal(failed.calls.posts, 0);
});

test('uses just the focused Accessibility selection when Copy does not work', async () => {
  const { result, calls } = await capture({ selected: 'Only these words' });
  assert.equal(result.text, 'Only these words');
  assert.equal(result.source, 'ax-selected');
  assert.equal(calls.clears, 0);
});

test('a secure field blocks both Copy and the Accessibility selection fallback', async () => {
  const { result, calls } = await capture({ secure: true, selected: 'Private', copy: { text: 'Private' } });
  assert.equal(result.reason, 'secure-input');
  assert.equal(result.text, '');
  assert.equal(calls.presses, 0);
  assert.equal(calls.posts, 0);
});

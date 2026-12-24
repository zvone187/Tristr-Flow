'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  createShortcutManager,
  isCopyShortcut,
  isQuitShortcut,
  restoreShortcuts,
  shortcutHint,
  selectedTextMenuPresentation,
} = require('../src/shortcut-manager');

function fakeGlobalShortcut({ rejected = [] } = {}) {
  const registered = new Map();
  const registerCalls = [];
  const rejectedSet = new Set(rejected);
  return {
    registered,
    registerCalls,
    register(accelerator, callback) {
      registerCalls.push(accelerator);
      if (rejectedSet.has(accelerator)) return false;
      registered.set(accelerator, callback);
      return true;
    },
    unregister(accelerator) {
      registered.delete(accelerator);
    },
    unregisterAll() {
      registered.clear();
    },
    isRegistered(accelerator) {
      return registered.has(accelerator);
    },
  };
}

test('Copy stays free during startup, recovery, and re-registration', () => {
  for (const copy of ['Command+C', 'Cmd+C', 'cmdorctrl+c', 'CommandOrControl+C', 'Super+C', 'Meta+C', 'C+Cmd']) {
    assert.ok(isCopyShortcut(copy));
    const globalShortcut = fakeGlobalShortcut();
    const manager = createShortcutManager({ globalShortcut, onShortcut() {} });
    manager.registerAll(copy, 'Control+X');
    manager.repair();
    manager.refreshAll();
    manager.registerAll('Command+X', copy);
    manager.repair();
    assert.ok(!globalShortcut.registerCalls.includes(copy));
    assert.ok(globalShortcut.isRegistered('Command+X'));
  }
});

test('Quit stays free in both shortcut slots during startup, recovery, and re-registration', () => {
  for (const quit of ['Command+Q', 'Cmd+Q', 'cmdorctrl+q', 'CommandOrControl+Q', 'Super+Q', 'Meta+Q', 'Q + Cmd']) {
    assert.ok(isQuitShortcut(quit));
    const globalShortcut = fakeGlobalShortcut();
    const manager = createShortcutManager({ globalShortcut, onShortcut() {} });
    for (const pair of [[quit, 'Control+Q'], ['Control+Q', quit]]) {
      manager.registerAll(...pair);
      manager.repair();
      manager.refreshAll();
      assert.ok(globalShortcut.isRegistered('Control+Q'));
      assert.ok(!globalShortcut.registerCalls.includes(quit));
    }
  }
  assert.equal(isQuitShortcut('Control+Q'), false);
  assert.equal(isQuitShortcut('Command+Shift+Q'), false);
});

test('an upgrade repairs Quit conflicts without duplicating or overwriting other shortcuts', () => {
  const config = { hotkey: 'Control+Shift+Space', hotkey2: 'Control+Alt+D' };
  const repaired = { repairedCopy: false, repairedQuit: true };
  assert.deepEqual(restoreShortcuts({ hotkey: 'Command+Q', hotkey2: 'Control+Q' }, config),
    { hotkey: config.hotkey, hotkey2: 'Control+Q', ...repaired });
  assert.deepEqual(restoreShortcuts({ hotkey: 'Command+X', hotkey2: 'Cmd+Q' }, config),
    { hotkey: 'Command+X', hotkey2: '', ...repaired });
  assert.deepEqual(restoreShortcuts({ hotkey: 'Command+Q', hotkey2: config.hotkey }, config),
    { hotkey: config.hotkey, hotkey2: '', ...repaired });
  assert.deepEqual(restoreShortcuts({ hotkey: 'Command+C', hotkey2: 'Cmd+Q' }, config),
    { hotkey: config.hotkey, hotkey2: '', repairedCopy: true, repairedQuit: true });
  assert.deepEqual(restoreShortcuts({}, { hotkey: 'Cmd+Q', hotkey2: 'Command+Q' }),
    { hotkey: config.hotkey, hotkey2: '', ...repaired });
  assert.deepEqual(restoreShortcuts({ hotkey: 'Control+Q', hotkey2: '' }, config),
    { hotkey: 'Control+Q', hotkey2: '', repairedCopy: false });
});

test('an upgrade repairs Copy conflicts and never changes valid custom shortcuts', () => {
  const config = { hotkey: 'Control+Shift+Space', hotkey2: 'Control+Alt+D' };
  const custom = { hotkey: 'Command+X', hotkey2: 'Control+X' };
  assert.deepEqual(restoreShortcuts(custom, config), { ...custom, repairedCopy: false });
  assert.match(shortcutHint(custom.hotkey, custom.hotkey2), /Edit > Cut/);
  assert.equal(shortcutHint('Control+X', 'Command+Shift+C'), '');
  assert.deepEqual(restoreShortcuts({ ...custom, hotkey: 'Command+C' }, config),
    { hotkey: config.hotkey, hotkey2: custom.hotkey2, repairedCopy: true });
  assert.deepEqual(restoreShortcuts({ ...custom, hotkey2: 'Cmd+C' }, config),
    { hotkey: custom.hotkey, hotkey2: '', repairedCopy: true });
  assert.deepEqual(restoreShortcuts({ hotkey: 'Command+C', hotkey2: config.hotkey }, config),
    { hotkey: config.hotkey, hotkey2: '', repairedCopy: true });
  assert.equal(restoreShortcuts({ hotkey2: '' }, config).hotkey2, '');
  assert.equal(isCopyShortcut('Control+C'), false);
  assert.equal(isCopyShortcut('Command+Shift+C'), false);
});

test('registers both configured shortcuts and invokes the shared callback', () => {
  const globalShortcut = fakeGlobalShortcut();
  let calls = 0;
  const manager = createShortcutManager({
    globalShortcut,
    onShortcut: () => { calls += 1; },
  });

  const status = manager.registerAll('Control+Shift+Space', 'Control+Alt+D');

  assert.equal(status.allRegistered, true);
  assert.equal(status.anyRegistered, true);
  globalShortcut.registered.get('Control+Shift+Space')();
  assert.equal(calls, 1);
});

test('repairs a shortcut that disappears while the app is running', () => {
  const globalShortcut = fakeGlobalShortcut();
  const manager = createShortcutManager({ globalShortcut, onShortcut() {} });
  manager.registerAll('Control+Shift+Space', 'Control+Alt+D');
  globalShortcut.registered.delete('Control+Shift+Space');

  const result = manager.repair();

  assert.deepEqual(result.recovered, ['Control+Shift+Space']);
  assert.equal(result.status.primary.registered, true);
  assert.equal(result.status.allRegistered, true);
});

test('force-refreshes stale native registrations after a system transition', () => {
  const globalShortcut = fakeGlobalShortcut();
  const manager = createShortcutManager({ globalShortcut, onShortcut() {} });
  manager.registerAll('Control+Shift+Space', 'Control+Alt+D');

  const status = manager.refreshAll();

  assert.equal(status.allRegistered, true);
  assert.deepEqual(globalShortcut.registerCalls, [
    'Control+Shift+Space',
    'Control+Alt+D',
    'Control+Shift+Space',
    'Control+Alt+D',
  ]);
});

test('keeps failed registrations visible in health status', () => {
  const globalShortcut = fakeGlobalShortcut({ rejected: ['Control+Alt+D'] });
  const manager = createShortcutManager({ globalShortcut, onShortcut() {} });

  const status = manager.registerAll('Control+Shift+Space', 'Control+Alt+D');

  assert.equal(status.primary.registered, true);
  assert.equal(status.secondary.registered, false);
  assert.equal(status.allRegistered, false);
  assert.equal(status.anyRegistered, true);
});

test('highlights Read selected text when Accessibility is unavailable', () => {
  const presentation = selectedTextMenuPresentation({
    accessibilityGranted: false,
    status: {
      primary: { configured: true, registered: true },
      secondary: { configured: true, registered: true },
      allRegistered: true,
      anyRegistered: true,
    },
  });

  assert.equal(presentation.needsAttention, true);
  assert.match(presentation.label, /^\u26a0\ufe0f/);
  assert.match(presentation.sublabel, /Accessibility/);
});

test('highlights Read selected text when either shortcut is unavailable', () => {
  const presentation = selectedTextMenuPresentation({
    accessibilityGranted: true,
    status: {
      primary: { configured: true, registered: true },
      secondary: { configured: true, registered: false },
      allRegistered: false,
      anyRegistered: true,
    },
  });

  assert.equal(presentation.needsAttention, true);
  assert.match(presentation.label, /^\u26a0\ufe0f/);
  assert.match(presentation.sublabel, /One shortcut/);
});

test('keeps Read selected text prominent without a warning when healthy', () => {
  const presentation = selectedTextMenuPresentation({
    accessibilityGranted: true,
    status: {
      primary: { configured: true, registered: true },
      secondary: { configured: true, registered: true },
      allRegistered: true,
      anyRegistered: true,
    },
  });

  assert.equal(presentation.needsAttention, false);
  assert.equal(presentation.label, '\u25b6 Read selected text');
  assert.equal(presentation.sublabel, 'Uses the current selection, just like the shortcut');
});

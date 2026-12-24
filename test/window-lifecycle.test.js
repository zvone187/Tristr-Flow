'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');
const { createWindowLifecycle, applicationMenu } = require('../src/window-lifecycle');

function fixture() {
  const app = new EventEmitter();
  const nativeUpdater = new EventEmitter();
  const powerMonitor = new EventEmitter();
  const policies = [];
  const exits = [];
  let installing = false;
  app.setActivationPolicy = policy => {
    policies.push(policy);
    assert.equal(life.canReopen(false), false);
  };
  app.quit = () => {
    const event = new Event('before-quit', { cancelable: true });
    app.emit('before-quit', event);
    exits.push(event.defaultPrevented ? 'stay' : 'quit');
  };
  function window() {
    const win = Object.assign(new EventEmitter(), {
      state: 'hide',
      isVisible: () => ['restore', 'show'].includes(win.state),
      isMinimized: () => win.state === 'minimize',
      isDestroyed: () => win.state === 'closed',
      change(event) { win.state = event; win.emit(event); },
    });
    app.emit('browser-window-created', {}, win);
    return win;
  }
  function closeWindows() {
    reader.change('hide');
    prefs.change('closed');
  }
  const life = createWindowLifecycle({
    app, nativeUpdater, powerMonitor, closeWindows, isInstalling: () => installing,
  });
  life.start();
  const reader = window();
  const prefs = window();
  return {
    app, life, reader, prefs, exits, policies, nativeUpdater, powerMonitor, closeWindows,
    startInstall: () => { installing = true; },
  };
}

test('only an open window belongs in the app switcher, including a minimized window', () => {
  const { reader, prefs, policies, life } = fixture();
  assert.deepEqual(policies, ['accessory']);
  assert.equal(life.canReopen(true), false);
  assert.equal(life.canReopen(false), true);
  reader.change('show');
  assert.equal(life.canReopen(false), false);
  prefs.change('show');
  reader.change('hide');
  prefs.change('minimize');
  prefs.change('restore');
  assert.deepEqual(policies, ['accessory', 'regular']);
  prefs.change('closed');
  reader.change('show');
  reader.change('hide');
  assert.deepEqual(policies, ['accessory', 'regular', 'accessory', 'regular', 'accessory']);
});

test('Command+Q and Dock Quit close windows without retiring the reader', () => {
  const { app, reader, prefs, life, closeWindows, exits } = fixture();
  const menu = applicationMenu({ closeWindows });
  const items = menu.flatMap(item => item.submenu || item);
  assert.equal(items.some(item => ['appMenu', 'quit'].includes(item.role)), false);
  assert.equal(items.some(item => item.role === 'editMenu'), true);
  prefs.change('show');
  reader.change('show');
  items.find(item => item.accelerator === 'Command+Q').click();
  assert.equal(reader.state, 'hide');
  assert.equal(prefs.isDestroyed(), true);
  assert.deepEqual(exits, []);
  reader.change('show');
  app.quit();
  assert.deepEqual(exits, ['stay']);
  assert.equal(reader.state, 'hide');
  assert.equal(life.isExiting(), false);
  assert.equal(life.canFlushAnalytics(), false);
  assert.equal(life.canReopen(false), true);
});

test('explicit tray quit permits a second quit after analytics flush', () => {
  const { app, life, exits } = fixture();
  life.quitFromTray();
  assert.equal(life.canReopen(false), false);
  assert.equal(life.canFlushAnalytics(), true);
  app.quit();
  assert.deepEqual(exits, ['quit', 'quit']);
});

test('native updater, early install and system shutdown can all exit before or after window closure', () => {
  for (const reason of ['update', 'installing', 'shutdown']) {
    const { app, life, prefs, nativeUpdater, powerMonitor, exits, startInstall } = fixture();
    prefs.change('show');
    if (reason === 'update') nativeUpdater.emit('before-quit-for-update');
    if (reason === 'installing') startInstall();
    if (reason === 'shutdown') powerMonitor.emit('shutdown');
    assert.equal(life.isExiting(), true);
    prefs.change('closed');
    assert.equal(life.canFlushAnalytics(), false);
    assert.equal(life.canReopen(false), false);
    app.quit();
    assert.deepEqual(exits, ['quit']);
  }
});

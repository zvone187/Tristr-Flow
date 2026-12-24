'use strict';

// Keep the preloaded, hidden reader out of the app switcher. A minimized
// window is still open and must be reachable to restore it.
function createWindowLifecycle({ app, powerMonitor, nativeUpdater, isInstalling, closeWindows }) {
  const windows = new Set();
  let regular;
  let exitReason;
  let changingPolicy = false;

  function isExiting() {
    return !!exitReason || isInstalling();
  }

  function hasWindows() {
    for (const win of windows) {
      if (!win.isDestroyed() && (win.isVisible() || win.isMinimized())) return true;
    }
    return false;
  }

  function sync() {
    if (isExiting()) return;
    const show = hasWindows();
    if (regular === show) return;
    regular = show;
    changingPolicy = true;
    try {
      app.setActivationPolicy(show ? 'regular' : 'accessory');
    } finally {
      changingPolicy = false;
    }
  }

  function track(_event, win) {
    windows.add(win);
    for (const name of ['show', 'hide', 'minimize', 'restore']) win.on(name, sync);
    win.once('closed', () => {
      windows.delete(win);
      sync();
    });
    sync();
  }

  function start() {
    app.on('browser-window-created', track);
    // macOS may start closing windows before Electron's before-quit event.
    nativeUpdater.on('before-quit-for-update', () => { exitReason = 'update'; });
    powerMonitor.on('shutdown', () => { exitReason = 'shutdown'; });
    app.on('before-quit', (event) => {
      if (isExiting()) return;
      // Dock > Quit and Command+Q in the switcher bypass the app menu.
      event.preventDefault();
      closeWindows();
    });
    sync();
  }

  function quitFromTray() {
    if (isExiting()) return;
    exitReason = 'tray';
    app.quit();
  }

  return {
    start, quitFromTray, isExiting,
    canReopen: visible => !visible && !changingPolicy && !hasWindows() && !isExiting(),
    canFlushAnalytics: () => exitReason === 'tray' && !isInstalling(),
  };
}

function applicationMenu({ openPreferences, openBilling, closeWindows }) {
  return [
    {
      label: 'Tristr Flow',
      submenu: [
        { role: 'about', label: 'About Tristr Flow' },
        { type: 'separator' },
        { label: 'Preferences…', accelerator: 'Command+,', click: openPreferences },
        { label: 'Plans & Billing…', click: openBilling },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' },
        { type: 'separator' },
        { label: 'Close Windows and Keep Running', accelerator: 'Command+Q', click: closeWindows },
      ],
    },
    { label: 'File', submenu: [{ role: 'close' }] },
    { role: 'editMenu' },
  ];
}

module.exports = { createWindowLifecycle, applicationMenu };

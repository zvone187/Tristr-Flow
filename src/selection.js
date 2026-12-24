'use strict';

// Captures the text selected in the FRONTMOST app and returns it, restoring the
// user's clipboard afterward. Returns { text, reason }.
//
//   When the hotkey fires the user may still be holding the modifiers.
//   An immediate synthetic Cmd+C can therefore reach Chrome with extra
//   modifiers, preventing its Copy accelerator from matching.
//
//   Capture in this order:
//     1) PRIMARY: AXPress the frontmost app's Edit > Copy menu item, located by
//        its ⌘C shortcut (cmdChar 'c' + command-only modifiers) so it's
//        localization-proof. This involves NO keystroke, so held modifiers are
//        irrelevant. Works for Chrome, Safari, and native apps.
//     2) FALLBACK: a clean Cmd+C posted to kCGSessionEventTap (which is above
//        the HID modifier-merge) AFTER actively waiting for the held modifiers
//        to clear. Covers apps with non-standard menus.
//     3) Read just the focused element's selected text through Accessibility
//        if clipboard capture is unavailable.
//
//   Clipboard safety (data-loss bugs found in review and fixed here):
//     - Save/restore ALL pasteboard items/types losslessly via writeObjects, so
//       a copied image/file/custom-UTI is never destroyed.
//     - Only restore if no other process wrote the clipboard after our copy
//       (concurrent clipboard-manager guard).

const { execFile, execFileSync } = require('child_process');

function probeSelectionAccessibility() {
  if (process.platform !== 'darwin') return Promise.resolve(true);
  const probe = "ObjC.import('ApplicationServices'); $.AXIsProcessTrusted() ? 'granted' : 'denied';";
  return new Promise((resolve, reject) => {
    execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', probe], { timeout: 3000 }, (error, out) => {
      if (error) return reject(error);
      const result = String(out).trim();
      if (result === 'granted' || result === 'denied') return resolve(result === 'granted');
      reject(new Error('Could not check Accessibility for selection capture.'));
    });
  });
}

function normalizeTargetPid(value) {
  const pid = Number(value);
  return Number.isInteger(pid) && pid > 0 ? pid : 0;
}

// Capture this on the tray's mouse-down event, before opening a native menu can
// make Tristr Flow itself appear frontmost. osascript stays in the background.
function getFrontmostApplicationPid() {
  if (process.platform !== 'darwin') return 0;
  try {
    const output = execFileSync(
      '/usr/bin/osascript',
      [
        '-l',
        'JavaScript',
        '-e',
        "ObjC.import('AppKit'); var a=$.NSWorkspace.sharedWorkspace.frontmostApplication; a && (typeof a.isNil !== 'function' || !a.isNil()) ? String(a.processIdentifier) : '0';",
      ],
      { encoding: 'utf8', timeout: 750 }
    );
    return normalizeTargetPid(String(output).trim());
  } catch {
    return 0;
  }
}

const CAPTURE_JXA = `
ObjC.import('AppKit');
ObjC.import('Foundation');
ObjC.import('Carbon');
ObjC.import('CoreGraphics');
ObjC.import('ApplicationServices');

function sleep(s) { $.NSThread.sleepForTimeInterval(s); }

// JXA exposes Objective-C objects with isNil(), opaque CF references without
// it, and sometimes primitive attribute values such as false and 0.
function missing(value) {
  return value == null || (typeof value.isNil === 'function' && value.isNil());
}

function requestedTargetApplication() {
  var envValue = $.NSProcessInfo.processInfo.environment.objectForKey('TRISTR_FLOW_TARGET_PID');
  if (!missing(envValue)) {
    var pid = parseInt(String(ObjC.unwrap(envValue)), 10);
    if (pid > 0) {
      return $.NSRunningApplication.runningApplicationWithProcessIdentifier(pid);
    }
  }
  return $.NSWorkspace.sharedWorkspace.frontmostApplication;
}

function attribute(element, name) {
  if (missing(element)) return null;
  var ref = Ref();
  if ($.AXUIElementCopyAttributeValue(element, name, ref) !== 0 || missing(ref[0])) return null;
  return ref[0];
}

function focusedElement(target) {
  return attribute($.AXUIElementCreateApplication(target.processIdentifier), 'AXFocusedUIElement');
}

function secureField(element) {
  var subrole = attribute(element, 'AXSubrole');
  return !!subrole && ObjC.unwrap(subrole) === 'AXSecureTextField';
}

function pasteDenied(pb) {
  // NSPasteboardAccessBehaviorAlwaysDeny was added in macOS 15.4.
  try { return Number(pb.accessBehavior) === 3; } catch (_) { return false; }
}

// --- lossless clipboard snapshot / restore -------------------------------
function snapshot(pb) {
  var saved = [];
  var items = pb.pasteboardItems;
  if (missing(items)) return null;
  var n = items.count;
  for (var i = 0; i < n; i++) {
    var it = items.objectAtIndex(i);
    var types = it.types;
    if (missing(types) || !types.count) return null;
    var ni = $.NSPasteboardItem.alloc.init;
    var m = types.count;
    for (var j = 0; j < m; j++) {
      var t = types.objectAtIndex(j);
      var d = it.dataForType(t);
      if (missing(d) || !ni.setDataForType(d, t)) return null;
    }
    saved.push(ni);
  }
  return saved;
}
function restore(pb, saved) {
  pb.clearContents;
  if (saved.length) pb.writeObjects($.NSArray.arrayWithArray($(saved)));
}

function pollChange(pb, startCount, capSeconds) {
  var t = 0, waitMs = 0.008;
  while (t < capSeconds) {
    var count = Number(pb.changeCount);
    if (count !== startCount) return count;
    sleep(waitMs); t += waitMs;
    if (waitMs < 0.04) waitMs += 0.008;
  }
  return Number(pb.changeCount);
}

// Some apps announce a copy before the promised flavors can be read. Wait
// briefly for data, but never read or restore over a newer clipboard owner.
function readCopy(pb, copyCount) {
  for (var i = 0; i <= 10; i++) {
    if (Number(pb.changeCount) !== copyCount || pasteDenied(pb)) return null;
    var text = '', html = '';
    var s = pb.stringForType($.NSPasteboardTypeString);
    if (!missing(s)) text = ObjC.unwrap(s) || '';
    var h = pb.dataForType($.NSPasteboardTypeHTML);
    if (!missing(h)) {
      var hs = $.NSString.alloc.initWithDataEncoding(h, $.NSUTF8StringEncoding);
      if (!missing(hs)) html = ObjC.unwrap(hs) || '';
    }
    if (Number(pb.changeCount) !== copyCount) return null;
    if (text.trim() || html.trim()) return { text: text, html: html };
    if (i < 10) sleep(0.02);
  }
  return null;
}

// --- PRIMARY: press Edit > Copy via Accessibility (modifier-immune) -------
// Returns 'pressed' | 'disabled' | 'notfound' | 'untrusted' | 'interrupted'.
function tryAXCopy(fa, pb, startCount) {
  if (!$.AXIsProcessTrusted()) return 'untrusted';
  if (missing(fa)) return 'notfound';
  var app = $.AXUIElementCreateApplication(fa.processIdentifier);

  var bar = attribute(attribute(app, 'AXMenuBar'), 'AXChildren');
  if (!bar) return 'notfound';
  var bn = bar.count;

  for (var i = 0; i < bn; i++) {
    var barItem = bar.objectAtIndex(i);
    var subs = attribute(barItem, 'AXChildren');
    if (!subs || subs.count === 0) continue; // lazy/empty menu -> skip
    var menu = subs.objectAtIndex(0);
    var items = attribute(menu, 'AXChildren');
    if (!items) continue;
    var mn = items.count;
    for (var j = 0; j < mn; j++) {
      var it = items.objectAtIndex(j);
      var ch = attribute(it, 'AXMenuItemCmdChar');
      if (ch === null || String(ObjC.unwrap(ch)).toLowerCase() !== 'c') continue;
      // require command-ONLY (mods === 0); skip ⇧⌘C, ⌥⌘C, etc.
      var mods = attribute(it, 'AXMenuItemCmdModifiers');
      if (mods !== null && Number(ObjC.unwrap(mods)) !== 0) continue;
      var enabled = attribute(it, 'AXEnabled');
      if (enabled !== null && !ObjC.unwrap(enabled)) return 'disabled';
      if ($.IsSecureEventInputEnabled() || secureField(focusedElement(fa)) ||
          pasteDenied(pb) || Number(pb.changeCount) !== startCount) return 'interrupted';
      return $.AXUIElementPerformAction(it, 'AXPress') === 0 ? 'pressed' : 'notfound';
    }
  }
  return 'notfound';
}

// --- FALLBACK: clean Cmd+C via session tap after modifiers clear ----------
function postCleanCmdC(targetApp, pb, startCount) {
  var C = 8, CMD = 0x37;
  var CMD_FLAG = 0x100000;            // kCGEventFlagMaskCommand
  var SESSION_TAP = 1;                // kCGSessionEventTap (above HID merge)
  var HIDSTATE = 1;                   // kCGEventSourceStateHIDSystemState
  var MODBITS = 0x100000 | 0x80000 | 0x40000 | 0x20000; // cmd|opt|ctrl|shift

  // Wait (<=700ms) for the user's physically-held hotkey modifiers to release;
  // this is the decisive part — a clean Cmd+C only lands once they're gone.
  var waited = 0;
  while (waited < 0.7) {
    if ((Number($.CGEventSourceFlagsState(HIDSTATE)) & MODBITS) === 0) break;
    sleep(0.02); waited += 0.02;
  }

  // A tray-menu click can make Tristr Flow frontmost. Reactivate the owner
  // only in that case, never when the user has switched to another app.
  var current = $.NSWorkspace.sharedWorkspace.frontmostApplication;
  if (missing(current)) return false;
  if (Number(current.processIdentifier) !== Number(targetApp.processIdentifier)) {
    var parent = $.NSProcessInfo.processInfo.environment.objectForKey('TRISTR_FLOW_APP_PID');
    if (missing(parent) || Number(current.processIdentifier) !== Number(ObjC.unwrap(parent))) return false;
    targetApp.activateWithOptions(2);
    sleep(0.08);
  }

  if (!$.AXIsProcessTrusted() || $.IsSecureEventInputEnabled() || secureField(focusedElement(targetApp))) return false;
  current = $.NSWorkspace.sharedWorkspace.frontmostApplication;
  if (missing(current) || Number(current.processIdentifier) !== Number(targetApp.processIdentifier)) return false;
  if ((Number($.CGEventSourceFlagsState(HIDSTATE)) & MODBITS) !== 0 ||
      pasteDenied(pb) || Number(pb.changeCount) !== startCount) return false;

  var src = $.CGEventSourceCreate(0); // combined session state
  function post(vk, down, flags) {
    var e = $.CGEventCreateKeyboardEvent(src, vk, down);
    $.CGEventSetFlags(e, flags);
    $.CGEventPost(SESSION_TAP, e);
  }
  post(CMD, true, CMD_FLAG);
  post(C, true, CMD_FLAG);
  sleep(0.02);
  post(C, false, CMD_FLAG);
  post(CMD, false, 0);
  return true;
}

function run() {
  var pb = $.NSPasteboard.generalPasteboard;
  var res = { ok: true, changed: false, text: '', html: '', source: 'none', reason: '' };
  var targetApp = requestedTargetApplication();

  if ($.IsSecureEventInputEnabled()) { res.reason = 'secure-input'; return JSON.stringify(res); }
  if (!$.AXIsProcessTrusted()) { res.reason = 'not-trusted'; return JSON.stringify(res); }
  if (missing(targetApp)) { res.reason = 'empty-or-nocopy'; return JSON.stringify(res); }
  if (secureField(focusedElement(targetApp))) { res.reason = 'secure-input'; return JSON.stringify(res); }

  var startCount, saved = null;
  if (!pasteDenied(pb)) {
    startCount = Number(pb.changeCount);
    try { saved = snapshot(pb); } catch (_) { saved = null; }
  }
  if (saved && !pasteDenied(pb) && Number(pb.changeCount) === startCount) {
    var ax = tryAXCopy(targetApp, pb, startCount);
    if (ax === 'untrusted') { res.reason = 'not-trusted'; return JSON.stringify(res); }
    var copyCount = ax === 'pressed' ? pollChange(pb, startCount, 0.4) : startCount;
    var source = 'ax-menu';
    if (ax !== 'interrupted' && copyCount === startCount && postCleanCmdC(targetApp, pb, startCount)) {
      source = 'cmd-c';
      copyCount = pollChange(pb, startCount, 0.4);
    }
    if (copyCount !== startCount) {
      res.changed = true;
      try {
        var content = readCopy(pb, copyCount);
        if (content) {
          res.source = source;
          res.text = content.text;
          res.html = content.html;
          return JSON.stringify(res);
        }
      } finally {
        if (!pasteDenied(pb) && Number(pb.changeCount) === copyCount) restore(pb, saved);
      }
    }
  }

  // Clipboard-free fallback. Query only the target's focused selection.
  if (!$.AXIsProcessTrusted()) { res.reason = 'not-trusted'; return JSON.stringify(res); }
  var field = focusedElement(targetApp);
  if ($.IsSecureEventInputEnabled() || secureField(field)) { res.reason = 'secure-input'; return JSON.stringify(res); }
  var value = attribute(field, 'AXSelectedText');
  var selected = value && ObjC.unwrap(value);
  if (typeof selected === 'string' && selected.trim()) {
    res.text = selected;
    res.source = 'ax-selected';
  } else if (pasteDenied(pb)) {
    res.reason = 'paste-denied';
  } else {
    res.reason = saved ? 'empty-or-nocopy' : 'capture-failed';
  }
  return JSON.stringify(res);
}
`;

let inFlight = false;

// Rich selections can contain HTML with no plain-text flavor.
function getSelectedText({ targetPid = 0 } = {}) {
  return new Promise((resolve) => {
    if (process.platform !== 'darwin') {
      resolve({ text: '', html: '', reason: 'unsupported', source: 'none' });
      return;
    }
    if (inFlight) {
      resolve({ text: '', html: '', reason: 'busy', source: 'none' });
      return;
    }
    inFlight = true;
    const requestedPid = normalizeTargetPid(targetPid);
    execFile(
      '/usr/bin/osascript',
      ['-l', 'JavaScript', '-e', CAPTURE_JXA],
      {
        timeout: 3000,
        maxBuffer: 64 * 1024 * 1024,
        env: {
          ...process.env,
          TRISTR_FLOW_APP_PID: String(requestedPid ? process.pid : 0),
          TRISTR_FLOW_TARGET_PID: String(requestedPid),
        },
      },
      (err, stdout) => {
        inFlight = false;
        if (err) {
          resolve({ text: '', html: '', reason: 'capture-failed', source: 'none' });
          return;
        }
        try {
          const r = JSON.parse(String(stdout).trim());
          resolve({
            text: (r.text || '').trim(),
            html: r.html || '',
            reason: r.reason || '',
            source: r.source || 'none',
          });
        } catch {
          resolve({ text: '', html: '', reason: 'capture-failed', source: 'none' });
        }
      }
    );
  });
}

module.exports = { getSelectedText, getFrontmostApplicationPid, normalizeTargetPid, probeSelectionAccessibility };

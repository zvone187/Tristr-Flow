'use strict';

const $ = id => document.getElementById(id);
const listEl = $('list');
const searchEl = $('search');
const providers = $('providers');
const retryVoicesEl = $('retryVoices');
const voiceNoticeEl = $('voiceNotice');
const voiceStatusEl = $('voiceStatus');
const speedEl = $('speed');
const speedValEl = $('speedval');
const acctInfoEl = $('acctinfo');
const acctMsgEl = $('acctmsg');
const btnLogout = $('btnlogout');
const previewStatusEl = $('previewStatus');
const stabilityEl = $('stability');
const themeEl = $('theme');
const overlayModeEl = $('overlaymode');
const pauseMusicEl = $('pausemusic');
const openAtLoginEl = $('openatlogin');
const fontSizeEl = $('fontsize');
const fontSizeValEl = $('fontsizeval');
const combo1El = $('combo1');
const combo2El = $('combo2');
const scHintEl = $('schint');
const DEFAULT_SC_HINT = scHintEl.textContent;
const tabs = document.querySelectorAll('nav button');
let recordingWhich = 0;
let voices = [];
let provider = '';
let selectedId;
let latestBalance;
let preview;
let focusedRow;

function openPanel(id) {
  if (recordingWhich) cancelRecording();
  if (id !== 'voices') stopPreview();
  for (const tab of tabs) {
    const active = tab.dataset.panel === id;
    tab.ariaCurrent = active ? 'page' : null;
    $(tab.dataset.panel).hidden = !active;
  }
}
tabs.forEach(tab => tab.addEventListener('click', () => openPanel(tab.dataset.panel)));
$('balance').addEventListener('click', () => openPanel('account'));

function buttons(group, value) {
  group.querySelectorAll('button').forEach(button => {
    button.ariaPressed = String(button.dataset.val === String(value));
  });
}

function bindSegments(group, action) {
  group.querySelectorAll('button').forEach(button => {
    button.addEventListener('click', () => {
      buttons(group, button.dataset.val);
      action(button.dataset.val);
    });
  });
}

bindSegments(providers, value => {
  provider = value;
  render();
});
bindSegments(stabilityEl, value => window.prefs.setStability(Number(value)));
bindSegments(themeEl, value => window.prefs.setTheme(value));
bindSegments(overlayModeEl, value => window.prefs.setOverlayMode(value));

function updateSize() {
  fontSizeValEl.textContent = fontSizeEl.value + ' px';
  $('sampleText').style.fontSize = fontSizeEl.value + 'px';
}

function updateSpeed() {
  const speed = Number(speedEl.value);
  speedValEl.textContent = speed + '×';
  if (preview?.audio) preview.audio.playbackRate = speed;
}

function stopPreview() {
  if (!preview) return;
  const previous = preview;
  preview = null;
  previous.audio?.pause();
  previous.button.dataset.state = 'idle';
  previous.button.textContent = 'Preview';
  previous.button.ariaLabel = 'Preview ' + previous.name;
}

async function doPreview(voice, button) {
  const stopping = preview?.button === button;
  stopPreview();
  previewStatusEl.hidden = true;
  if (stopping) return;
  const request = { button, name: window.voiceLabel(voice.name).full };
  preview = request;
  button.textContent = 'Stop';
  button.ariaLabel = 'Stop preview of ' + request.name;
  button.dataset.state = 'loading';
  const failed = 'Could not play this preview. Try another voice.';
  function finish(error) {
    if (preview !== request) return;
    stopPreview();
    if (error) {
      previewStatusEl.textContent = error;
      previewStatusEl.hidden = false;
    }
  }
  try {
    const result = await window.prefs.preview(voice.voice_id, Number(speedEl.value));
    if (preview !== request) return;
    if (result?.error || !result?.audioBase64) return finish(result?.error || failed);
    const audio = new Audio('data:audio/mpeg;base64,' + result.audioBase64);
    request.audio = audio;
    audio.preservesPitch = true;
    audio.playbackRate = Number(speedEl.value);
    audio.addEventListener('ended', () => finish(), { once: true });
    audio.addEventListener('error', () => finish(failed), { once: true });
    await audio.play();
    if (preview === request) button.dataset.state = 'playing';
  } catch {
    finish(failed);
  }
}

function showSelection(voiceId, name) {
  selectedId = voiceId;
  const fish = !!voiceId?.startsWith('fish:');
  $('stabilityrow').hidden = fish;
  $('stabilityhint').hidden = fish;
  const label = window.voiceLabel(name);
  $('active-name').textContent = label.compact;
  $('current').hidden = !name;
  $('current').title = 'Show selected voice · ' + label.full;
  if (latestBalance) displayBalance(latestBalance);
  for (const row of listEl.children) {
    if (!row.dataset.id) continue;
    const active = row.dataset.id === selectedId;
    row.classList.toggle('selected', active);
    row.children[0].ariaPressed = String(active);
  }
}

function selectVoice(voice) {
  if (preview && preview.button.dataset.id !== voice.voice_id) stopPreview();
  previewStatusEl.hidden = true;
  showSelection(voice.voice_id, voice.name);
  window.prefs.setVoice(voice.voice_id, voice.name);
}

function setTabRow(row) {
  if (focusedRow === row) return;
  if (focusedRow) for (const button of focusedRow.children) button.tabIndex = -1;
  focusedRow = row;
  if (row) for (const button of row.children) button.tabIndex = 0;
}

function focusRow(row, column = 0) {
  if (!row?.dataset.id) return;
  setTabRow(row);
  row.children[column].focus({ preventScroll: true });
  row.scrollIntoView({ block: 'nearest' });
}

function addLabel(parent, tag, className, value) {
  const label = document.createElement(tag);
  label.className = className;
  label.textContent = value;
  parent.appendChild(label);
  return label;
}

function voiceRow(voice) {
  const row = document.createElement('div');
  row.className = 'voice';
  const { name, description: subtitle, full } = window.voiceLabel(voice.name);
  const price = window.voicePriceLabel(voice.voice_id);
  const choose = document.createElement('button');
  choose.className = 'choose';
  choose.ariaLabel = 'Select ' + full + ', ' + price;
  choose.title = [subtitle, voice.description].filter(Boolean).join(' · ');
  const initials = addLabel(choose, 'span', 'initial', Array.from(name.trim())[0]?.toUpperCase() || '♪');
  const hash = Array.from(voice.voice_id).reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 0);
  initials.dataset.tone = hash % 6;
  const meta = addLabel(choose, 'span', 'meta', '');
  addLabel(meta, 'span', 'vname', name);
  if (subtitle || voice.description) addLabel(meta, 'span', 'vdesc', subtitle || voice.description);
  addLabel(choose, 'span', 'voice-price', price);
  addLabel(choose, 'span', 'indicator', '');
  const button = document.createElement('button');
  button.className = 'preview';
  button.textContent = 'Preview';
  button.ariaLabel = 'Preview ' + full;
  button.dataset.id = voice.voice_id;
  button.addEventListener('click', event => {
    event.stopPropagation();
    doPreview(voice, button);
  });
  row.appendChild(choose);
  row.appendChild(button);
  row.addEventListener('click', () => selectVoice(voice));
  row.addEventListener('focusin', () => setTabRow(row));
  row.addEventListener('keydown', event => {
    const next = window.voiceRowForKey(row, event.key);
    if (next === undefined) return;
    event.preventDefault();
    focusRow(next, event.target === button ? 1 : 0);
  });
  const selected = voice.voice_id === selectedId;
  choose.ariaPressed = String(selected);
  row.classList.toggle('selected', selected);
  choose.tabIndex = button.tabIndex = -1;
  if (!focusedRow || selected) setTabRow(row);
  return row;
}

function render() {
  stopPreview();
  previewStatusEl.hidden = true;
  const filter = searchEl.value.toLowerCase().trim();
  const shown = voices.filter(voice => {
    if (provider && voice.provider !== provider) return false;
    if (!filter) return true;
    const source = voice.provider === 'fish' ? 'fish audio fish' : 'elevenlabs eleven 11l';
    return [voice.name, voice.description || '', source, window.voicePriceLabel(voice.voice_id)]
      .some(s => s.toLowerCase().includes(filter));
  });
  setTabRow(null);
  listEl.innerHTML = '';
  listEl.scrollTop = 0;
  $('result-count').textContent = shown.length + (shown.length === 1 ? ' voice' : ' voices');
  if (!shown.length) {
    const message = retryVoicesEl.disabled ? 'Loading voices…'
      : !voices.length ? 'No voices available. Try again when you’re connected.'
      : 'No matches. Try a different name or price filter.';
    addLabel(listEl, 'p', 'empty', message);
    return;
  }
  window.appendVoiceRows(listEl, shown, voiceRow, 'h2');
}

$('current').addEventListener('click', () => {
  provider = '';
  buttons(providers, provider);
  searchEl.value = '';
  render();
  if (focusedRow?.dataset.id === selectedId) focusRow(focusedRow);
  else {
    previewStatusEl.textContent = 'Your selected voice is unavailable. Try another voice.';
    previewStatusEl.hidden = false;
  }
});

async function loadVoices() {
  if (retryVoicesEl.disabled) return;
  retryVoicesEl.disabled = true;
  voiceStatusEl.textContent = 'Loading voices…';
  voices = await window.prefs.listVoices().catch(() => []);
  retryVoicesEl.disabled = false;
  voiceNoticeEl.hidden = voices.some(voice => voice.provider === 'fish');
  voiceStatusEl.textContent = voices.length ? 'Could not load less expensive voices.' : 'Could not load voices.';
  render();
}
retryVoicesEl.addEventListener('click', loadVoices);

let voiceSearchTracked = false;
searchEl.addEventListener('input', () => {
  render();
  if (!voiceSearchTracked && searchEl.value.trim()) {
    voiceSearchTracked = true;
    window.prefs.track('voice_search_used', { surface: 'preferences' });
  }
});
searchEl.addEventListener('keydown', event => {
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    focusRow(listEl.querySelector('.voice'));
  }
});

speedEl.addEventListener('input', updateSpeed);
speedEl.addEventListener('change', () => window.prefs.setSpeed(Number(speedEl.value)));
fontSizeEl.addEventListener('input', updateSize);
fontSizeEl.addEventListener('change', () => window.prefs.setFontSize(Number(fontSizeEl.value)));
pauseMusicEl.addEventListener('change', () => window.prefs.setPauseMusic(pauseMusicEl.checked));
openAtLoginEl.addEventListener('change', async () => {
  const result = await window.prefs.setOpenAtLogin(openAtLoginEl.checked);
  if (typeof result?.openAtLogin === 'boolean') openAtLoginEl.checked = result.openAtLogin;
});

async function loadSettings() {
  const cfg = await window.prefs.get();
  showSelection(cfg.voiceId, cfg.voiceName);
  renderCombos(cfg.hotkey, cfg.hotkey2);
  if (cfg.shortcutHint && !recordingWhich) scHintEl.textContent = cfg.shortcutHint;
  buttons(themeEl, cfg.theme || 'system');
  buttons(overlayModeEl, cfg.overlayMode === 'menubar' ? 'menubar' : 'floating');
  buttons(stabilityEl, cfg.stability);
  pauseMusicEl.checked = cfg.pauseMusic !== false;
  openAtLoginEl.checked = !!cfg.openAtLogin;
  fontSizeEl.value = cfg.fontSize || 20;
  updateSize();
  speedEl.value = cfg.speed;
  updateSpeed();
}

// ---- shortcuts ----------------------------------------------------------
function accelToSymbols(accel) {
  if (!accel) return 'Unset';
  return accel
    .replace('CommandOrControl', '⌘').replace('Command', '⌘')
    .replace('Control', '⌃').replace('Alt', '⌥').replace('Option', '⌥')
    .replace('Shift', '⇧').replace(/\+/g, ' ');
}
function renderCombos(hotkey, hotkey2) {
  if (combo1El) combo1El.textContent = accelToSymbols(hotkey);
  if (combo2El) combo2El.textContent = accelToSymbols(hotkey2);
}
function eventToAccel(e) {
  const mods = [];
  if (e.metaKey) mods.push('Command');
  if (e.ctrlKey) mods.push('Control');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');
  const code = e.code;
  let key = null;
  if (code === 'Space') key = 'Space';
  else if (/^Key[A-Z]$/.test(code)) key = code.slice(3);
  else if (/^Digit[0-9]$/.test(code)) key = code.slice(5);
  else if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) key = code;
  else {
    const m = { Comma: ',', Period: '.', Slash: '/', Backslash: '\\', Semicolon: ';',
      Quote: "'", Minus: '-', Equal: '=', Backquote: '`', BracketLeft: '[', BracketRight: ']',
      ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Enter: 'Return', Tab: 'Tab',
      Delete: 'Delete', Backspace: 'Backspace', Home: 'Home', End: 'End',
      PageUp: 'PageUp', PageDown: 'PageDown', Insert: 'Insert' };
    key = m[code] || null;
  }
  return { mods, key };
}
function startRecording(which) {
  if (recordingWhich) cancelRecording();
  recordingWhich = which;
  const el = which === 2 ? combo2El : combo1El;
  el.dataset.previous = el.textContent;
  el.classList.add('recording');
  el.textContent = 'Press keys…';
  scHintEl.textContent = 'Listening… press a ⌃⌥⌘⇧ combo or a function key (F1–F12). Esc to cancel.';
}
function stopRecording() {
  recordingWhich = 0;
  if (combo1El) combo1El.classList.remove('recording');
  if (combo2El) combo2El.classList.remove('recording');
}

document.querySelectorAll('.rec').forEach((b) =>
  b.addEventListener('click', () => { b.blur(); startRecording(Number(b.dataset.which)); })
);
document.querySelectorAll('.clr').forEach((b) =>
  b.addEventListener('click', async () => {
    cancelRecording();
    const res = await window.prefs.setHotkey(2, '');
    renderCombos(res.hotkey, res.hotkey2);
    scHintEl.textContent = res.shortcutHint || 'Removed.';
  })
);

// Capture phase so Esc cancels recording instead of closing the window.
document.addEventListener('keydown', async (e) => {
  if (recordingWhich) {
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape') {
      cancelRecording();
      return;
    }
    if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) {
      scHintEl.textContent = 'Modifiers held. Now press a key (a letter, number, or F-key)…';
      return;
    }
    const { mods, key } = eventToAccel(e);
    if (!key) {
      if (e.key === 'Fn' || e.key === 'Globe' || e.code === 'Fn') {
        scHintEl.textContent = 'The Fn/Globe key can’t be a shortcut. Try a function key like F6, or a ⌃⌥⌘⇧ combo.';
      } else if (/^(AudioVolume|Media|Browser|Brightness|Launch|Eject)/.test(e.code || '')) {
        scHintEl.textContent = 'That media key isn’t available. For F-keys, hold Fn (top-row keys are media keys by default).';
      } else {
        scHintEl.textContent = 'That key isn’t supported. Try another.';
      }
      return;
    }
    // Function keys are valid as standalone shortcuts; everything else needs a modifier.
    const isFunctionKey = /^F([1-9]|1[0-9]|2[0-4])$/.test(key);
    if (mods.length === 0 && !isFunctionKey) {
      scHintEl.textContent = 'Add a modifier (⌃ ⌥ ⌘ or ⇧), or use a function key (F1–F12).';
      return;
    }
    const which = recordingWhich;
    stopRecording();
    const res = await window.prefs.setHotkey(which, mods.concat(key).join('+'));
    renderCombos(res.hotkey, res.hotkey2);
    scHintEl.textContent = res.ok ? (res.shortcutHint || 'Saved ✓') : (res.error || 'Could not set that shortcut.');
    return;
  }
  if (e.metaKey && e.key.toLowerCase() === 'f') {
    e.preventDefault();
    openPanel('voices');
    searchEl.focus();
    searchEl.select();
  }
  if (e.key === 'Escape') {
    if (e.target === searchEl && searchEl.value) return;
    window.prefs.close();
  }
}, true);

// If the window loses focus mid-recording, cancel cleanly (keys won't arrive).
function cancelRecording() {
  if (!recordingWhich) return;
  const el = recordingWhich === 2 ? combo2El : combo1El;
  el.textContent = el.dataset.previous;
  stopRecording();
  scHintEl.textContent = DEFAULT_SC_HINT;
}
window.addEventListener('blur', cancelRecording);

let accountRevision = 0;

function displayBalance(account) {
  latestBalance = account;
  const { charactersLeft, charactersPerPeriod: allowance } = account;
  const lessExpensive = selectedId?.startsWith('fish:');
  const left = lessExpensive ? account.lessExpensiveCharactersLeft ?? charactersLeft : charactersLeft;
  const minutesLeft = lessExpensive ? account.lessExpensiveMinutesLeft ?? account.minutesLeft : account.minutesLeft;
  const plan = account.plan ? account.plan[0].toUpperCase() + account.plan.slice(1) : '';
  const count = left == null ? '' : `${left.toLocaleString()} ${left === 1 ? 'character' : 'characters'} left`;
  let time = '';
  if (minutesLeft > 0) time = `About ${minutesLeft} min left`;
  else if (minutesLeft === 0 || left === 0) {
    time = left > 0 || Number(account.creditsMicros) > 0 ? '< 1 min left' : '0 min left';
  }
  $('sideplan').textContent = plan ? plan + ' plan' : 'Account';
  $('sidetime').textContent = time || count || 'View account';
  $('plan').hidden = !plan;
  $('plan').textContent = plan + ' plan';
  $('account-email').textContent = account.email || '';
  $('minutes').textContent = time || (count ? '' : 'Balance unavailable');
  $('characters').textContent = count;
  const meter = $('credit-meter');
  // The estimate changes with the voice. The share of the plan left does not.
  // An older period may carry more credits than the current plan offers.
  meter.hidden = !(allowance > 0 && charactersLeft >= 0 && charactersLeft != null && charactersLeft <= allowance);
  if (!meter.hidden) {
    meter.max = allowance;
    meter.value = charactersLeft;
  }
  const reset = new Date(account.creditsRenewAt);
  $('renewal').textContent = account.creditsRenewAt && Number.isFinite(reset.getTime())
    ? (plan === 'Free' ? 'Resets on ' : 'Paid through ') + reset.toLocaleDateString(undefined, { dateStyle: 'medium' })
    : '';
  acctInfoEl.textContent = [account.email, plan, count, time].filter(Boolean).join(' · ') || 'Account unavailable';
}

async function loadAccount() {
  const revision = ++accountRevision;
  try {
    const account = await window.prefs.account();
    if (revision !== accountRevision) return;
    displayBalance(account);
    acctMsgEl.textContent = account.error ? 'Could not refresh your balance. Check your connection and reopen Preferences.' : '';
    acctMsgEl.hidden = !account.error;
  } catch {
    if (revision !== accountRevision) return;
    displayBalance({});
    acctMsgEl.textContent = 'Could not load your account. Check your connection and reopen Preferences.';
    acctMsgEl.hidden = false;
  }
}

btnLogout.addEventListener('click', async () => {
  if (btnLogout.disabled) return;
  btnLogout.disabled = true;
  stopPreview();
  try {
    await window.prefs.logout();
  } catch {
    acctMsgEl.textContent = 'Could not sign out. Try again.';
    acctMsgEl.hidden = false;
  } finally {
    btnLogout.disabled = false;
  }
});
document.getElementById('btnbilling').addEventListener('click', async () => {
  const result = await window.prefs.openBilling().catch(() => null);
  if (!result?.ok) {
    acctMsgEl.textContent = 'Could not open your account. Check your default browser and try again.';
    acctMsgEl.hidden = false;
  }
});
if (window.location.hash === '#account') openPanel('account');
const unsubscribePanel = window.prefs.onPanel(openPanel);
const unsubscribeAccount = window.prefs.onAccountChanged(loadAccount);
window.addEventListener('pagehide', () => {
  stopPreview();
  unsubscribePanel();
  unsubscribeAccount();
}, { once: true });
window.addEventListener('focus', () => { loadAccount(); loadSettings(); });
loadAccount();
loadSettings().then(loadVoices);

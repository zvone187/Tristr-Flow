'use strict';

const $ = (id) => document.getElementById(id);

const step1 = $('step1');
const step2 = $('step2');
const stepLabels = document.querySelectorAll('.step-label');

const emailEl = $('email');
const passEl = $('pass');
const acctMsgEl = $('acctMsg');
const btnSignup = $('btnSignup');
const btnLogin = $('btnLogin');
const btnAuthSubmit = $('btnAuthSubmit');
const btnGoogle = $('btnGoogle');
const googleWait = $('googleWait');
const btnCancelGoogle = $('btnCancelGoogle');
const btnSignOut = $('btnSignOut');
const logoutMessage = $('logoutMessage');

const voiceEl = $('voice');
const retryVoicesEl = $('retryVoices');
const btnPreview = $('btnPreview');
const previewLabel = $('previewLabel');
const previewStatus = $('previewStatus');
const whoEl = $('who');
const comboEl = $('combo');
const btnRec = $('btnRec');
const scHintEl = $('scHint');
const DEFAULT_SC_HINT = scHintEl.textContent;
const btnDone = $('btnDone');
const openAtLoginEl = $('openAtLogin');

let recording = false;
let useExistingLoginPreference = true;
let previewSpeed = 1;
let activePreview = null;

// ---- shortcut encoding (mirrors settings-renderer) ----------------------
function accelToSymbols(accel) {
  if (!accel) return 'Unset';
  return accel
    .replace('CommandOrControl', '⌘').replace('Command', '⌘')
    .replace('Control', '⌃').replace('Alt', '⌥').replace('Option', '⌥')
    .replace('Shift', '⇧').replace(/\+/g, ' ');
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
      ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
      Enter: 'Return', Tab: 'Tab', Delete: 'Delete', Backspace: 'Backspace',
      Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', Insert: 'Insert' };
    key = m[code] || null;
  }
  return { mods, key };
}

// ---- account -------------------------------------------------------------
function acctMsg(text, isErr) {
  acctMsgEl.textContent = text || '';
  acctMsgEl.classList.toggle('err', !!isErr);
}

function goStep2(email = '') {
  if (!step2.hidden) return;
  openAtLoginEl.disabled = useExistingLoginPreference;
  whoEl.textContent = email || 'your Tristr Flow account';
  step1.hidden = true;
  step2.hidden = false;
  $('setupTitle').focus();
  window.dispatchEvent(new Event('onboarding-setup-opened'));
  stepLabels.forEach(label => label.setAttribute('aria-current', label.dataset.step === '2' ? 'step' : 'false'));
  window.onb.track('onboarding_step_viewed', { surface: 'onboarding', step: 2 });
  loadStep2Data();
}

let accountAction = 'login';

function selectAccountAction(action) {
  accountAction = action;
  const login = action === 'login';
  $('accountTitle').textContent = login ? 'Your text,' : 'Create your';
  $('accountAccent').textContent = login ? 'out loud.' : 'account.';
  $('accountIntro').textContent = login
    ? 'Sign in to listen to selected text on your Mac.'
    : 'Start with free reading credits. No card required.';
  btnLogin.setAttribute('aria-pressed', String(login));
  btnSignup.setAttribute('aria-pressed', String(!login));
  passEl.autocomplete = login ? 'current-password' : 'new-password';
  passEl.minLength = login ? 0 : 8;
  passEl.placeholder = login ? 'Password' : 'At least 8 characters';
  btnAuthSubmit.textContent = login ? 'Sign in' : 'Create account';
  acctMsg('');
}

function setAccountBusy(busy) {
  for (const control of [btnAuthSubmit, btnSignup, btnLogin, btnGoogle, emailEl, passEl]) {
    control.disabled = busy;
  }
}

btnLogin.addEventListener('click', () => selectAccountAction('login'));
btnSignup.addEventListener('click', () => selectAccountAction('signup'));
btnGoogle.addEventListener('click', async () => {
  if (btnGoogle.disabled || step1.hidden) return;
  acctMsg('');
  setAccountBusy(true);
  btnGoogle.hidden = true;
  googleWait.hidden = false;
  btnCancelGoogle.disabled = false;
  btnCancelGoogle.focus();
  try {
    const result = await window.onb.google(accountAction);
    if (result.ok) {
      passEl.value = '';
      goStep2(result.email);
    } else if (result.cancelled) {
      acctMsg('Google sign-in cancelled.');
    } else {
      acctMsg(result.error || 'Google sign-in failed. Please try again.', true);
    }
  } catch {
    acctMsg('Google sign-in failed. Please try again or use email.', true);
  } finally {
    setAccountBusy(false);
    googleWait.hidden = true;
    btnGoogle.hidden = false;
    if (!step1.hidden) btnGoogle.focus();
  }
});
btnCancelGoogle.addEventListener('click', () => {
  if (googleWait.hidden || btnCancelGoogle.disabled) return;
  btnCancelGoogle.disabled = true;
  window.onb.cancelGoogle();
});
window.addEventListener('pagehide', () => {
  if (!googleWait.hidden) window.onb.cancelGoogle();
});
$('accountForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (btnAuthSubmit.disabled) return;
  const email = emailEl.value.trim();
  const password = passEl.value;
  acctMsg(accountAction === 'login' ? 'Signing in…' : 'Creating your account…');
  setAccountBusy(true);
  try {
    const result = await window.onb[accountAction](email, password);
    if (result && result.ok) {
      passEl.value = '';
      goStep2(result.email || email);
    } else {
      acctMsg((result && result.error) || 'Could not reach your account. Try again.', true);
    }
  } catch {
    acctMsg('Could not connect. Check your connection and try again.', true);
  } finally {
    setAccountBusy(false);
  }
});

btnSignOut.addEventListener('click', async () => {
  if (btnSignOut.disabled) return;
  btnSignOut.disabled = true;
  stopPreview();
  logoutMessage.hidden = true;
  try {
    await window.onb.logout();
  } catch {
    logoutMessage.textContent = 'Could not sign out. Try again.';
    logoutMessage.hidden = false;
  } finally {
    btnSignOut.disabled = false;
  }
});

// Show the saved shortcut and voice immediately, even if the catalogue is slow.
async function loadStep2Data() {
  const cfg = await window.onb.get().catch(() => ({}));
  if (Number.isFinite(cfg.speed) && cfg.speed > 0) previewSpeed = cfg.speed;
  if (useExistingLoginPreference && typeof cfg.openAtLogin === 'boolean') {
    openAtLoginEl.checked = cfg.openAtLogin;
    openAtLoginEl.disabled = false;
  }
  if (cfg.hotkey) comboEl.textContent = accelToSymbols(cfg.hotkey);
  if (cfg.shortcutHint) scHintEl.textContent = cfg.shortcutHint;
  if (cfg.voiceId) {
    voiceEl.innerHTML = '';
    addVoice(cfg.voiceId, cfg.voiceName || cfg.voiceId, true);
  }
  await loadVoices();
}

function addVoice(id, name, selected, group = voiceEl) {
  const option = document.createElement('option');
  option.value = id;
  option.dataset.name = name;
  const label = window.voiceLabel(name);
  option.textContent = label.compact + ' · ' + window.voicePriceLabel(id);
  option.title = label.full;
  option.selected = selected;
  group.appendChild(option);
}

async function loadVoices() {
  if (retryVoicesEl.disabled) return;
  retryVoicesEl.disabled = true;
  $('voiceStatus').textContent = 'Loading voices…';
  const voices = await window.onb.curatedVoices().catch(() => []);
  retryVoicesEl.disabled = false;
  $('voiceNotice').hidden = voices.some(voice => voice.provider === 'fish');
  $('voiceStatus').textContent = voices.length ? 'Could not load less expensive voices.' : 'Could not load voices.';
  if (!voices.length) return;
  const current = voiceEl.selectedOptions[0];
  voiceEl.innerHTML = '';
  if (current?.dataset.name && !voices.some(v => v.voice_id === current.value)) {
    addVoice(current.value, current.dataset.name, true);
  }
  let group = voiceEl;
  for (const voice of voices) {
    if (voice.recommended && group === voiceEl) {
      group = document.createElement('optgroup');
      group.label = 'Recommended';
      voiceEl.appendChild(group);
    } else if (!voice.recommended && group.label === 'Recommended') {
      group = document.createElement('optgroup');
      group.label = 'More voices';
      voiceEl.appendChild(group);
    }
    addVoice(voice.voice_id, voice.name, voice.voice_id === current?.value, group);
  }
  voiceEl.disabled = false;
  btnPreview.disabled = false;
}

// A preview only plays while its request still belongs to this selection.
// Stopping an in-flight request suppresses playback even if it resolves later.
function stopPreview(error = '') {
  const previous = activePreview;
  activePreview = null;
  previous?.audio?.pause();
  btnPreview.dataset.state = 'idle';
  previewLabel.textContent = 'Preview';
  previewStatus.textContent = error;
}

btnPreview.addEventListener('click', async () => {
  if (activePreview) return stopPreview();
  const selected = voiceEl.selectedOptions[0];
  if (step2.hidden || btnSignOut.disabled || voiceEl.disabled || !selected?.value) return;
  const request = {};
  activePreview = request;
  btnPreview.dataset.state = 'loading';
  previewLabel.textContent = 'Stop';
  previewStatus.textContent = '';
  function finish(error) {
    if (activePreview === request) stopPreview(error);
  }
  const failed = 'Could not play this preview. Try another voice.';
  try {
    const result = await window.onb.preview(selected.value, previewSpeed);
    if (activePreview !== request) return;
    if (!result?.audioBase64 || result.error) return finish(result?.error || failed);
    const audio = new Audio('data:audio/mpeg;base64,' + result.audioBase64);
    request.audio = audio;
    audio.playbackRate = previewSpeed;
    audio.addEventListener('ended', () => finish(), { once: true });
    audio.addEventListener('error', () => finish(failed), { once: true });
    await audio.play();
    if (activePreview === request) btnPreview.dataset.state = 'playing';
  } catch {
    finish(failed);
  }
});
window.addEventListener('pagehide', () => stopPreview());

retryVoicesEl.addEventListener('click', loadVoices);
voiceEl.addEventListener('change', () => {
  stopPreview();
  const opt = voiceEl.options[voiceEl.selectedIndex];
  if (opt) window.onb.setVoice(opt.value, opt.dataset.name || '');
});

btnRec.addEventListener('click', () => {
  recording = true;
  comboEl.classList.add('recording');
  comboEl.textContent = 'Press keys…';
  scHintEl.textContent = 'Hold a modifier (⌃ ⌥ ⌘ ⇧) and press a key, or press a function key.';
});

document.addEventListener('keydown', async (e) => {
  if (!recording) return;
  e.preventDefault();
  e.stopPropagation();
  if (e.key === 'Escape') {
    recording = false;
    comboEl.classList.remove('recording');
    const cfg = await window.onb.get();
    comboEl.textContent = accelToSymbols(cfg.hotkey);
    scHintEl.textContent = DEFAULT_SC_HINT;
    return;
  }
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
  const { mods, key } = eventToAccel(e);
  if (!key) { scHintEl.textContent = 'That key isn’t supported. Try another.'; return; }
  const isFn = /^F([1-9]|1[0-9]|2[0-4])$/.test(key);
  if (mods.length === 0 && !isFn) {
    scHintEl.textContent = 'Add a modifier (⌃ ⌥ ⌘ ⇧), or use a function key.';
    return;
  }
  recording = false;
  comboEl.classList.remove('recording');
  const res = await window.onb.setHotkey(1, mods.concat(key).join('+'));
  comboEl.textContent = accelToSymbols(res.hotkey);
  scHintEl.textContent = res.ok ? (res.shortcutHint || 'Saved. ' + DEFAULT_SC_HINT) : (res.error || 'That combo is unavailable.');
}, true);

if (openAtLoginEl) {
  openAtLoginEl.addEventListener('change', () => window.onb.setOpenAtLogin(openAtLoginEl.checked));
}

btnDone.addEventListener('click', async () => {
  stopPreview();
  // Returning users already have an OS preference. Only a checkbox change
  // should modify it when they revisit setup to repair a permission.
  if (!useExistingLoginPreference) await window.onb.setOpenAtLogin(openAtLoginEl.checked);
  window.onb.finish();
});

window.onb.account().catch(() => ({})).then((account) => {
  useExistingLoginPreference = !!(account.onboarded || account.mode === 'service');
  if (account.mode === 'service') {
    goStep2(account.email);
  } else {
    window.onb.track('onboarding_step_viewed', { surface: 'onboarding', step: 1 });
  }
});

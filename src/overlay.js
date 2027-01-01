'use strict';

const card = document.getElementById('card');
const textEl = document.getElementById('text');
const wrapEl = document.getElementById('textwrap');
const statusEl = document.getElementById('status');
const voiceEl = document.getElementById('voice');
const voiceNameEl = document.getElementById('voicename');
const voicePanel = document.getElementById('voicepanel');
const voiceListEl = document.getElementById('voicelist');
const voiceMoreBtn = document.getElementById('voicemore');
const dotEl = document.getElementById('dot');
const fillEl = document.getElementById('bar-fill');
const tcurEl = document.getElementById('tcur');
const tdurEl = document.getElementById('tdur');
const pinBtn = document.getElementById('pin');
const minimizeBtn = document.getElementById('minimize');
const closeBtn = document.getElementById('close');
const playBtn = document.getElementById('playpause');
const settingsBtn = document.getElementById('settings');
const billingBtn = document.getElementById('view-billing');
const speedValEl = document.getElementById('speedval');
const speedDownBtn = document.getElementById('speeddown');
const speedUpBtn = document.getElementById('speedup');

// Discrete speed steps for the overlay's ‹ 1× › control.
const SPEED_STEPS = [0.7, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5];
function fmtSpeed(v) {
  return (Math.round(v * 100) / 100).toString().replace(/\.0+$/, '') + '×';
}

// ---- media (MediaSource progressive MP3 playback) -----------------------
let audio = null;
let mediaSource = null;
let sb = null;
const appendQueue = [];
let allReceived = false;
let endedStream = false;
let playRequested = false;
let raf = null;
let playbackSpeed = 1; // client-side playback rate (works on every model)
let following = true; // auto-scroll follows the current word; paused while the user scrolls
let followResumeTimer = null;

// ---- karaoke / alignment state ------------------------------------------
let charStart = []; // absolute seconds, accumulated across chunks/segments
let charEnd = [];
let charToWord = []; // char index -> word index (-1 for whitespace)
let words = []; // { el, first, last, sent }
let sentences = []; // [{ first, last }] word indices
let currentWord = -1;
let currentSentence = -1;
let curSentIdx = 0; // sentence counter while building words
let timeOffset = 0; // added to a segment's relative timestamps (multi-request)
let genWord = 0; // words already lifted to full opacity (audio generated)

// Continuous highlight via the CSS Custom Highlight API (one range per sentence,
// one for the word) — no per-word boxes, so the sentence reads as one block.
const hlSupported = typeof Highlight !== 'undefined' && typeof CSS !== 'undefined' && CSS.highlights;
let hlSentence = null;
let hlWord = null;
if (hlSupported) {
  hlSentence = new Highlight();
  hlWord = new Highlight();
  hlWord.priority = 1; // word paints on top of the sentence
  CSS.highlights.set('ov-sentence', hlSentence);
  CSS.highlights.set('ov-word', hlWord);
}
let richMode = false; // true when formatted (HTML) text was rendered up-front
let loadGen = 0; // gen id from main, echoed back in richReady
// incremental word builder
let curWordEl = null;
let curWordFirst = -1;
let curWordLast = -1;
let pendingWS = '';

function setStatus(message) {
  statusEl.textContent = message;
  statusEl.title = message;
}

function displayVoice(name) {
  const { compact, full } = window.voiceLabel(name);
  voiceNameEl.textContent = compact;
  voiceEl.title = full + '. Change voice for the next reading.';
}

function b64ToBytes(b64) {
  const bin = atob(b64);
  const len = bin.length;
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// ---- teardown / reset ----------------------------------------------------
function teardown() {
  hideBilling();
  if (raf) cancelAnimationFrame(raf);
  raf = null;
  if (audio) {
    try { audio.pause(); } catch {}
    try { if (audio.src) URL.revokeObjectURL(audio.src); } catch {}
    audio.removeAttribute('src');
    audio = null;
  }
  if (!voicePanel.hidden) closeVoicePanel();
  clearTimeout(flashTimer);
  flashTimer = null;
  mediaSource = null;
  sb = null;
  appendQueue.length = 0;
  allReceived = false;
  endedStream = false;
  playRequested = false;
  charStart = [];
  charEnd = [];
  charToWord = [];
  words = [];
  sentences = [];
  currentWord = -1;
  currentSentence = -1;
  curSentIdx = 0;
  timeOffset = 0;
  genWord = 0;
  richMode = false;
  following = true;
  if (followResumeTimer) { clearTimeout(followResumeTimer); followResumeTimer = null; }
  if (hlSupported) { hlSentence.clear(); hlWord.clear(); }
  curWordEl = null;
  curWordFirst = -1;
  curWordLast = -1;
  pendingWS = '';
}

function resetForNew(voice) {
  teardown();
  card.classList.remove('error');
  textEl.innerHTML = '';
  fillEl.style.width = '0%';
  if (tcurEl) tcurEl.textContent = '0:00';
  if (tdurEl) tdurEl.textContent = '0:00';
  wrapEl.scrollTop = 0;
  displayVoice(voice);
  setStatus('Preparing…');
  updatePlayBtn();

  audio = new Audio();
  audio.addEventListener('timeupdate', updateTimes);   // live during playback + after seeks
  audio.addEventListener('durationchange', updateTimes); // total grows as the stream buffers
  audio.preservesPitch = true; // speed up without chipmunk pitch
  // defaultPlaybackRate survives the load (assigning src resets playbackRate to it)
  audio.defaultPlaybackRate = playbackSpeed;
  audio.playbackRate = playbackSpeed;
  mediaSource = new MediaSource();
  audio.src = URL.createObjectURL(mediaSource);

  mediaSource.addEventListener('sourceopen', (event) => {
    if (event.target !== mediaSource || sb) return;
    try {
      sb = mediaSource.addSourceBuffer('audio/mpeg');
    } catch (e) {
      showError('Audio init failed: ' + e.message);
      return;
    }
    sb.addEventListener('updateend', pump);
    pump();
  });

  audio.addEventListener('canplay', updatePlayBtn);
  audio.addEventListener('playing', (event) => {
    if (event.target !== audio) return;
    if (audio.playbackRate !== playbackSpeed) audio.playbackRate = playbackSpeed;
    if (!card.classList.contains('error')) setStatus('Reading');
    if (window.speak) window.speak.started();
    startRaf();
    updatePlayBtn();
  });
  audio.addEventListener('pause', (event) => {
    if (event.target !== audio) return;
    if (!audio.ended && !card.classList.contains('error')) setStatus('Paused');
    updatePlayBtn();
    if (window.speak) window.speak.paused();
  });
  audio.addEventListener('ended', onPlaybackEnded);
}

// ---- MSE append queue ----------------------------------------------------
function pump() {
  if (!sb || sb.updating) return;
  if (appendQueue.length) {
    const buf = appendQueue.shift();
    try {
      sb.appendBuffer(buf);
    } catch (e) {
      if (e && e.name === 'QuotaExceededError') {
        // Evict already-played audio to make room for very long readings.
        try {
          const cur = audio ? audio.currentTime : 0;
          if (sb.buffered.length && cur > 35) sb.remove(0, cur - 30);
        } catch {}
        appendQueue.unshift(buf); // retry after the remove's updateend
      }
    }
    return;
  }
  // start playback as soon as we have anything buffered
  if (!playRequested && audio && audio.paused && audio.buffered.length && audio.buffered.end(0) > 0.05) {
    playRequested = true;
    audio.play().catch(() => {});
  }
  // finalize the stream once everything is appended
  if (allReceived && !sb.updating && mediaSource && mediaSource.readyState === 'open' && !endedStream) {
    endedStream = true;
    try { mediaSource.endOfStream(); } catch {}
  }
}

// ---- incremental alignment -> word DOM ----------------------------------
function endsSentence(text) {
  return /[.!?…]["'”’)\]]?$/.test(text);
}

function flushWord() {
  if (curWordEl) {
    const wi = words.length;
    const w = { el: curWordEl, first: curWordFirst, last: curWordLast, sent: curSentIdx };
    words.push(w);
    if (!sentences[w.sent]) sentences[w.sent] = { first: wi, last: wi };
    else sentences[w.sent].last = wi;
    if (endsSentence(curWordEl.textContent)) curSentIdx++; // next word begins a new sentence
    curWordEl = null;
    curWordFirst = -1;
    curWordLast = -1;
  }
}

// Rich mode: words + charToWord are pre-built from the HTML, so streamed
// alignment only fills in the per-character timings (same canonical index space).
function appendAlignmentTimings(a) {
  const s = a.character_start_times_seconds || [];
  const e = a.character_end_times_seconds || [];
  for (let k = 0; k < s.length; k++) {
    charStart.push((s[k] || 0) + timeOffset);
    charEnd.push((e[k] || 0) + timeOffset);
  }
}

function appendAlignment(a) {
  const chars = a.characters || [];
  const s = a.character_start_times_seconds || [];
  const e = a.character_end_times_seconds || [];
  for (let k = 0; k < chars.length; k++) {
    const idx = charStart.length;
    charStart.push((s[k] || 0) + timeOffset);
    charEnd.push((e[k] || 0) + timeOffset);
    const ch = chars[k];
    if (/\s/.test(ch)) {
      charToWord[idx] = -1;
      flushWord();
      pendingWS += ch;
    } else {
      if (pendingWS) { textEl.appendChild(document.createTextNode(pendingWS)); pendingWS = ''; }
      if (!curWordEl) {
        curWordEl = document.createElement('span');
        curWordEl.className = 'word';
        curWordFirst = idx;
        textEl.appendChild(curWordEl);
      }
      curWordEl.textContent += ch;
      curWordLast = idx;
      charToWord[idx] = words.length; // index this word will get on flush
    }
  }
}

// ---- generation progress -------------------------------------------------
// A word is "generated" once every one of its characters has a timing, i.e.
// its last char index is inside charEnd. words[] is in document order and
// charEnd only grows, so a single advancing cursor covers it.
function markGenerated() {
  const upto = charEnd.length;
  while (genWord < words.length && words[genWord].last < upto) {
    words[genWord].el.classList.add('gen');
    genWord++;
  }
}

// Synthesis finished: nothing may stay dimmed, even if the returned alignment
// ran short of the text we rendered (ElevenLabs normalises what it speaks).
function markAllGenerated() {
  while (genWord < words.length) {
    words[genWord].el.classList.add('gen');
    genWord++;
  }
}

// ---- highlight loop (binary search => robust to seeks) -------------------
function startRaf() {
  if (raf) cancelAnimationFrame(raf);
  raf = requestAnimationFrame(frame);
}

function fmtTime(s) {
  s = Math.max(0, Math.floor(s || 0));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}
function totalDur() {
  // A voice can finish its last word before the last audio frame.
  if (endedStream && Number.isFinite(audio?.duration)) return audio.duration;
  return Math.max(charEnd.at(-1) || 0, bufferedEnd(), audio?.currentTime || 0);
}
function updateTimes() {
  const current = fmtTime(audio?.currentTime);
  const duration = fmtTime(totalDur());
  if (tcurEl.textContent !== current) tcurEl.textContent = current;
  if (tdurEl.textContent !== duration) tdurEl.textContent = duration;
}

function frame() {
  if (!audio) return;
  const t = audio.currentTime;
  // largest i with charStart[i] <= t
  let lo = 0, hi = charStart.length - 1, idx = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (charStart[mid] <= t) { idx = mid; lo = mid + 1; } else hi = mid - 1;
  }
  const wi = idx >= 0 ? charToWord[idx] : -1;
  if (wi >= 0 && wi !== currentWord) setActive(wi);

  const dur = totalDur();
  if (dur && isFinite(dur)) fillEl.style.width = Math.min(100, (t / dur) * 100) + '%';
  updateTimes();

  if (!audio.paused && !audio.ended) raf = requestAnimationFrame(frame);
  else raf = null;
}

function rangeOfEl(el) {
  const r = document.createRange();
  r.selectNodeContents(el);
  return r;
}
// Continuous range from the first word to the last word of a sentence (includes
// the spaces between them, so it paints as one block).
function rangeSpan(firstIdx, lastIdx) {
  const a = words[firstIdx] && words[firstIdx].el;
  const b = words[lastIdx] && words[lastIdx].el;
  if (!a || !b) return null;
  const r = document.createRange();
  try { r.setStartBefore(a); r.setEndAfter(b); } catch { return null; }
  return r;
}

// Medium-style: the current sentence gets one soft, continuous highlight; the
// current word a strong one on top.
function setActive(wi) {
  if (!words[wi]) return;
  if (!hlSupported) {
    if (currentWord >= 0 && words[currentWord]) words[currentWord].el.classList.remove('active');
    words[wi].el.classList.add('active');
    currentWord = wi;
    scrollToWord(words[wi].el);
    return;
  }
  hlWord.clear();
  hlWord.add(rangeOfEl(words[wi].el));
  const si = words[wi].sent;
  const sent = sentences[si];
  if (sent) {
    hlSentence.clear();
    const sr = rangeSpan(sent.first, sent.last); // recomputed: grows as words stream in
    if (sr) hlSentence.add(sr);
  }
  if (wi !== currentWord) scrollToWord(words[wi].el);
  currentWord = wi;
  currentSentence = si;
}

// Pause auto-follow while the user is scrolling; resume after they settle.
function pauseFollow() {
  following = false;
  if (followResumeTimer) clearTimeout(followResumeTimer);
  followResumeTimer = setTimeout(() => { following = true; }, 4000);
}
function resumeFollow() {
  if (followResumeTimer) { clearTimeout(followResumeTimer); followResumeTimer = null; }
  following = true;
}

function scrollToWord(el) {
  if (!following) return; // don't fight a user who's scrolling/reading elsewhere
  const wr = wrapEl.getBoundingClientRect();
  const er = el.getBoundingClientRect();
  const margin = wr.height * 0.2;
  // already in the comfortable middle band — leave the scroll where it is
  if (er.top >= wr.top + margin && er.bottom <= wr.bottom - margin) return;
  const delta = er.top - wr.top - wr.height / 2 + er.height / 2;
  wrapEl.scrollTo({ top: wrapEl.scrollTop + delta });
}

wrapEl.addEventListener('wheel', pauseFollow, { passive: true });
wrapEl.addEventListener('touchmove', pauseFollow, { passive: true });

// ---- click-to-seek -------------------------------------------------------
function bufferedEnd() {
  return audio && audio.buffered.length ? audio.buffered.end(audio.buffered.length - 1) : 0;
}

textEl.addEventListener('click', (e) => {
  // If the user dragged a text selection, treat it as select (not seek).
  const sel = window.getSelection();
  if (sel && !sel.isCollapsed) return;
  const w = e.target.closest('.word');
  if (!w || !audio) return;
  const wi = words.findIndex((x) => x.el === w);
  if (wi < 0) return;
  const t = charStart[words[wi].first]; // timing for this word's first char
  if (t == null || t > bufferedEnd() - 0.05) { flashStatus('Not generated yet…'); return; }
  audio.currentTime = Math.max(0, t);
  if (window.speak && window.speak.track) {
    const total = totalDur();
    window.speak.track('overlay_interaction', {
      surface: 'overlay',
      interaction: 'seek',
      position_percent: total > 0 ? Math.round((audio.currentTime / total) * 100) : 0,
    });
  }
  currentWord = -1; // force re-highlight from the new position
  resumeFollow(); // clicking a word means "follow from here"
  if (audio.paused) audio.play().catch(() => {});
  startRaf();
});

let flashTimer = null;
function flashStatus(msg) {
  setStatus(msg);
  if (flashTimer) clearTimeout(flashTimer);
  flashTimer = setTimeout(() => {
    if (!audio || statusEl.textContent !== msg) return;
    setStatus(audio.ended ? 'Finished' : audio.paused ? 'Paused' : 'Reading');
  }, 1600);
}

// ---- pause / play --------------------------------------------------------
function togglePause() {
  if (!audio || playBtn.disabled) return;
  if (audio.paused) { audio.play().catch(() => {}); }
  else { audio.pause(); }
  updatePlayBtn();
}

function updatePlayBtn() {
  const playing = Boolean(audio && !audio.paused && !audio.ended);
  const label = playing ? 'Pause' : audio?.ended ? 'Replay' : 'Play';
  playBtn.disabled = !audio || (!playing && !audio.buffered.length);
  playBtn.classList.toggle('playing', playing);
  playBtn.title = label + ' (Space)';
  playBtn.setAttribute('aria-label', label);
  dotEl.classList.toggle('live', playing && !card.classList.contains('error'));
}

// ---- speed ---------------------------------------------------------------
function renderSpeed() {
  speedValEl.textContent = fmtSpeed(playbackSpeed);
  speedDownBtn.disabled = playbackSpeed <= SPEED_STEPS[0];
  speedUpBtn.disabled = playbackSpeed >= SPEED_STEPS.at(-1);
}
function applySpeed(v) {
  playbackSpeed = v;
  if (audio) { audio.defaultPlaybackRate = playbackSpeed; audio.playbackRate = playbackSpeed; }
  renderSpeed();
  if (window.speak && window.speak.setSpeed) window.speak.setSpeed(playbackSpeed); // persist + sync Preferences
}
function stepSpeed(dir) {
  const next = dir < 0
    ? SPEED_STEPS.findLast(step => step < playbackSpeed)
    : SPEED_STEPS.find(step => step > playbackSpeed);
  if (next != null) applySpeed(next);
}

function onPlaybackEnded(event) {
  if (event.target !== audio) return;
  fillEl.style.width = '100%';
  if (!card.classList.contains('error')) setStatus('Finished');
  dotEl.classList.remove('live');
  updatePlayBtn();
  if (window.speak) window.speak.ended();
}

function hideBilling() {
  if (document.activeElement === billingBtn) wrapEl.focus({ preventScroll: true });
  billingBtn.hidden = true;
}

function showError(message, insufficientCredits = false) {
  if (raf) cancelAnimationFrame(raf);
  raf = null;
  card.classList.add('error');
  textEl.textContent = message;
  wrapEl.scrollTop = 0;
  if (insufficientCredits === true) {
    billingBtn.hidden = false;
    if (document.activeElement === wrapEl || document.activeElement === playBtn) billingBtn.focus();
  } else hideBilling();
  setStatus('Error');
  updatePlayBtn();
}

// ---- voice picker --------------------------------------------------------
const voicePreviewStatus = document.getElementById('voicepreviewstatus');
let voicesCache = null;
let vPreviewAudio = null;
let vPreviewBtn = null;
let voiceRequest = 0;
let previewRequest = 0;
let mainWasPlayingForPreview = false;

function setPreviewState(button, state) {
  button.dataset.state = state;
  const action = state === 'playing' ? 'Stop preview' : state === 'loading' ? 'Cancel preview' : 'Preview';
  button.title = action + ' · ' + button.dataset.voice;
  button.setAttribute('aria-label', button.title);
}

function stopVoicePreview() {
  previewRequest++;
  voicePreviewStatus.hidden = true;
  if (vPreviewAudio) { try { vPreviewAudio.pause(); } catch {} vPreviewAudio = null; }
  if (vPreviewBtn) { setPreviewState(vPreviewBtn, 'idle'); vPreviewBtn = null; }
}
function closeVoicePanel() {
  const wasOpen = !voicePanel.hidden;
  stopVoicePreview();
  voiceRequest++;
  if (voicePanel.contains(document.activeElement)) voiceEl.focus();
  voicePanel.hidden = true;
  voiceEl.setAttribute('aria-expanded', 'false');
  if (wasOpen && window.speak && window.speak.track) {
    window.speak.track('overlay_interaction', {
      surface: 'overlay',
      interaction: 'voice_picker_closed',
    });
  }
  if (mainWasPlayingForPreview && audio && audio.paused) { audio.play().catch(() => {}); updatePlayBtn(); }
  mainWasPlayingForPreview = false;
}
async function openVoicePanel(keyboard) {
  const request = ++voiceRequest;
  voicePanel.hidden = false;
  voiceEl.setAttribute('aria-expanded', 'true');
  if (window.speak && window.speak.track) {
    window.speak.track('overlay_interaction', {
      surface: 'overlay',
      interaction: 'voice_picker_opened',
    });
  }
  if (!voicesCache) voiceListEl.textContent = 'Loading voices…';
  try {
    const [voices, curId] = await Promise.all([voicesCache || window.speak.listVoices(), window.speak.currentVoiceId()]);
    if (request !== voiceRequest) return;
    if (voices.some(voice => voice.provider === 'fish')) voicesCache = voices;
    renderVoices(voices, curId);
    const selected = voiceListEl.querySelector('.sel .vmeta') || voiceListEl.querySelector('.vmeta');
    voiceListEl.scrollTop = 0;
    if (keyboard && document.activeElement === voiceEl) (selected || voiceMoreBtn).focus();
  } catch {
    if (request === voiceRequest) voiceListEl.textContent = 'Could not load voices.';
  }
}

function renderVoices(voices, currentId) {
  const template = document.getElementById('voiceoption');
  voiceListEl.replaceChildren();
  if (!voices.length) {
    voiceListEl.textContent = 'No voices available. Check Preferences.';
    return;
  }
  window.appendVoiceRows(voiceListEl, voices, v => {
    const row = template.content.firstElementChild.cloneNode(true);
    const selected = v.voice_id === currentId;
    row.classList.toggle('sel', selected);
    const meta = row.querySelector('.vmeta');
    meta.setAttribute('aria-pressed', String(selected));
    const { full: label, name, description } = window.voiceLabel(v.name);
    meta.title = [label, v.description].filter(Boolean).join(' · ');
    row.querySelector('.vtitle').textContent = name;
    row.querySelector('.vdesc').textContent = description || v.description || '';
    const price = window.voicePriceLabel(v.voice_id);
    row.querySelector('.voice-price').textContent = v.tag === 'custom' ? price + ' · Yours' : price;
    const play = row.querySelector('.vplay');
    play.dataset.voice = label;
    setPreviewState(play, 'idle');
    play.addEventListener('click', (e) => { e.stopPropagation(); previewVoice(v.voice_id, play); });
    row.addEventListener('click', () => selectVoice(v.voice_id, v.name));
    return row;
  }, 'h3');
}
function showVoicePreviewError(message) {
  stopVoicePreview();
  voicePreviewStatus.textContent = message || 'Could not play this preview.';
  voicePreviewStatus.hidden = false;
  voicePreviewStatus.scrollTop = 0;
}
async function previewVoice(voiceId, btn) {
  const same = vPreviewBtn === btn;
  stopVoicePreview();
  if (same) return; // A second click stops playback or discards a pending response.
  const request = previewRequest;
  if (audio && !audio.paused) { mainWasPlayingForPreview = true; audio.pause(); updatePlayBtn(); }
  setPreviewState(btn, 'loading');
  vPreviewBtn = btn;
  try {
    const res = await window.speak.previewVoice(voiceId);
    if (request !== previewRequest) return;
    if (res && res.audioBase64) {
      vPreviewAudio = new Audio('data:audio/mpeg;base64,' + res.audioBase64);
      vPreviewAudio.addEventListener('ended', () => {
        if (request === previewRequest) stopVoicePreview();
      });
      setPreviewState(btn, 'playing');
      await vPreviewAudio.play();
    } else showVoicePreviewError(res?.error);
  } catch {
    if (request === previewRequest) showVoicePreviewError();
  }
}
function selectVoice(voiceId, name) {
  window.speak.pickVoice(voiceId, name);
  displayVoice(name);
  closeVoicePanel();
  flashStatus('Voice set');
}

// ---- wiring --------------------------------------------------------------
function renderPin(pinned) {
  pinBtn.setAttribute('aria-pressed', String(pinned));
  pinBtn.title = pinned ? 'Show on all desktops' : 'Keep on this desktop';
}

pinBtn.addEventListener('click', () => {
  const pinned = pinBtn.getAttribute('aria-pressed') !== 'true';
  renderPin(pinned);
  window.speak?.setPinned(pinned);
});
minimizeBtn.addEventListener('click', () => window.speak?.minimize());
playBtn.addEventListener('click', togglePause);
closeBtn.addEventListener('click', () => {
  if (window.speak && window.speak.track) {
    window.speak.track('overlay_interaction', { surface: 'overlay', interaction: 'close' });
  }
  teardown();
  if (window.speak) window.speak.close();
});
settingsBtn.addEventListener('click', () => {
  if (window.speak && window.speak.track) {
    window.speak.track('overlay_interaction', { surface: 'overlay', interaction: 'open_settings' });
  }
  if (window.speak && window.speak.openSettings) window.speak.openSettings();
});
billingBtn.addEventListener('click', () => {
  if (!billingBtn.hidden) window.speak?.openSettings?.('account');
});
if (speedDownBtn) speedDownBtn.addEventListener('click', () => stepSpeed(-1));
if (speedUpBtn) speedUpBtn.addEventListener('click', () => stepSpeed(1));
voiceEl.addEventListener('click', (e) => { e.stopPropagation(); if (voicePanel.hidden) openVoicePanel(e.detail === 0); else closeVoicePanel(); });
voiceMoreBtn.addEventListener('click', () => {
  closeVoicePanel();
  window.speak?.openSettings?.('voices');
});
voicePanel.addEventListener('keydown', (event) => {
  const row = event.target.closest('.vrow');
  if (!row) return;
  const next = window.voiceRowForKey(row, event.key);
  if (next === undefined) return;
  event.preventDefault();
  event.stopPropagation();
  next?.querySelector(event.target.matches('.vplay') ? '.vplay' : '.vmeta').focus();
});
document.addEventListener('click', (e) => {
  if (!voicePanel.hidden && !voicePanel.contains(e.target) && !voiceEl.contains(e.target)) closeVoicePanel();
});

const SCROLL_KEYS = ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'];
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !voicePanel.hidden) { closeVoicePanel(); return; } // close the picker first
  if (e.code === 'Space' || e.key === ' ') {
    if (voicePanel.contains(e.target) || e.target === billingBtn) return;
    e.preventDefault();
    togglePause();
  }
  else if (e.key === 'Escape') {
    if (window.speak && window.speak.track) {
      window.speak.track('overlay_interaction', { surface: 'overlay', interaction: 'close' });
    }
    teardown();
    if (window.speak) window.speak.close();
  }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); stepSpeed(-1); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); stepSpeed(1); }
  else if (SCROLL_KEYS.includes(e.key)) { pauseFollow(); } // user is scrolling with the keyboard
});

if (window.speak) {
  window.speak.onLoading(({ gen, voice, html, fontSize, speed, pinned = false }) => {
    renderPin(pinned);
    if (speed) playbackSpeed = speed;
    renderSpeed();
    resetForNew(voice);
    loadGen = gen || 0;
    if (fontSize) textEl.style.fontSize = fontSize + 'px';
    if (html && window.SpeakRich) {
      let built = null;
      try { built = window.SpeakRich.build(html); } catch { built = null; }
      if (built && built.text && built.text.trim()) {
        richMode = true;
        words = built.words;
        charToWord = built.charToWord; // full canonical index space, pre-built
        // assign sentence index + ranges to each pre-built word
        let sIdx = 0;
        for (let i = 0; i < words.length; i++) {
          const w = words[i];
          w.sent = sIdx;
          if (!sentences[sIdx]) sentences[sIdx] = { first: i, last: i };
          else sentences[sIdx].last = i;
          if (endsSentence(w.el.textContent)) sIdx++;
        }
        textEl.appendChild(built.fragment);
        window.speak.richReady(loadGen, built.text, true);
        return;
      }
    }
    // plain mode: words/timings are built incrementally from the stream
    if (html) window.speak.richReady(loadGen, null, false);
  });

  window.speak.onSegment(({ index }) => {
    // New request segment: continue the same audio timeline. Offset this
    // segment's (relative) timestamps by the audio generated so far.
    if (index > 0) {
      flushWord();
      timeOffset = Math.max(bufferedEnd(), charEnd.length ? charEnd[charEnd.length - 1] : 0);
    }
  });

  window.speak.onChunk(({ audioBase64, alignment }) => {
    if (audioBase64) { appendQueue.push(b64ToBytes(audioBase64)); pump(); }
    if (alignment) {
      if (richMode) appendAlignmentTimings(alignment); else appendAlignment(alignment);
      markGenerated();
    }
  });

  window.speak.onAllDone(() => { flushWord(); markAllGenerated(); allReceived = true; pump(); });

  window.speak.onError(({ message, insufficientCredits }) => showError(message, insufficientCredits));

  window.speak.onFontSize(({ fontSize }) => { if (fontSize) textEl.style.fontSize = fontSize + 'px'; });

  window.speak.onSpeed(({ speed }) => { if (speed) { playbackSpeed = speed; if (audio) { audio.defaultPlaybackRate = speed; audio.playbackRate = speed; } renderSpeed(); } });

  window.speak.onStop(() => { teardown(); });
}

// ---- window resize handles ----------------------------------------------
// The native frameless resize band is disabled, so resizing only happens from
// the strips drawn on the card's outline. Pointer capture keeps the drag alive
// once the cursor leaves the window; main polls the cursor and moves the edge.
for (const handle of document.querySelectorAll('.rz')) {
  let dragging = false;

  const endResize = () => {
    if (!dragging) return;
    dragging = false;
    document.body.classList.remove('rz-active');
    window.speak.resizeEnd();
  };

  handle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    dragging = true;
    try { handle.setPointerCapture(e.pointerId); } catch { /* capture is best-effort */ }
    document.body.classList.add('rz-active');
    window.speak.resizeStart(handle.dataset.edge);
  });

  handle.addEventListener('pointerup', endResize);
  handle.addEventListener('pointercancel', endResize);
  handle.addEventListener('lostpointercapture', endResize);
}

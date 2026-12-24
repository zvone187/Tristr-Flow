'use strict';

// Preserve the provider's original name for saving and speech requests.
// In tight spaces, keep one distinguishing detail for voices with the same name.
window.voiceLabel = function voiceLabel(value) {
  const full = String(value || 'Voice').replace(/\s+[\u2013\u2014]\s+/g, ' · ');
  const [name, ...details] = full.split(' · ');
  const description = details.join(' · ');
  const style = description.replace(/^Your /, '').split(/[, &]/)[0];
  return { name, description, full, compact: style ? name + ' · ' + style : name };
};

window.voicePriceLabel = function voicePriceLabel(voiceId) {
  return voiceId?.startsWith('fish:') ? 'Less expensive' : 'More expensive';
};

// The catalogue supplies the order. Both pickers keep the same boundaries
// after filtering, without duplicating a voice in the rest of the list.
window.appendVoiceRows = function appendVoiceRows(list, voices, makeRow, level) {
  let recommended = false;
  for (const voice of voices) {
    if (recommended !== !!voice.recommended) {
      recommended = !!voice.recommended;
      const heading = document.createElement(level);
      heading.className = 'voice-group';
      heading.textContent = recommended ? 'Recommended' : 'More voices';
      list.appendChild(heading);
    }
    const row = makeRow(voice);
    row.dataset.id = voice.voice_id;
    list.appendChild(row);
  }
};

window.voiceRowForKey = function voiceRowForKey(row, key) {
  const rows = [...row.parentElement.querySelectorAll(':scope > [data-id]')];
  switch (key) {
    case 'Home': return rows[0];
    case 'End': return rows[rows.length - 1];
    case 'ArrowDown': return rows[rows.indexOf(row) + 1] || null;
    case 'ArrowUp': return rows[rows.indexOf(row) - 1] || null;
    default: return undefined;
  }
};

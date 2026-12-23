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

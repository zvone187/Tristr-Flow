'use strict';

// The browser uses its own sign-in. Only an allowlisted display hint crosses
// the boundary. The service verifies the customer and plan at checkout.
function billingUrl(baseUrl, plan) {
  const url = new URL('/account', baseUrl);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' &&
    ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) return null;
  if (url.username || url.password) return null;
  if (plan === undefined) url.hash = 'billing';
  else if (['basic', 'pro', 'plans'].includes(plan)) url.searchParams.set('upgrade', plan);
  else return null;
  return url.href;
}

function isPreferences(event, win) {
  return !!win && !win.isDestroyed() && event.sender === win.webContents &&
    event.senderFrame === win.webContents.mainFrame;
}

// A tick from the automatic checker can land between a user seeing a button
// and clicking it. Never interpret a stale action as consent to the next step.
async function actOnUpdate(expected, { snapshot, check, download, install }) {
  const state = snapshot();
  if (expected !== state.phase) return state;
  if (expected === 'idle') await check();
  if (expected === 'available') await download();
  if (expected === 'ready') install();
  return snapshot();
}

module.exports = { billingUrl, isPreferences, actOnUpdate };

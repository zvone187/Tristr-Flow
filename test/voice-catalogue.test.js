'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { CURATED, mergeVoices, restoreVoice } = require('../src/voices');

const ava = { voice_id: 'fish:tristr-narrator', name: 'Ava', provider: 'fish' };
const sawyer = { voice_id: 'fish:fa4c9eb3dccc4806b382b40d61c6b10a', name: 'Sawyer', provider: 'fish' };
const hopeId = 'uYXf8XasLslADfZ2MB4u';
const calebId = 'AaOhDHYJ1XLZk74lXhdE';
const ids = voices => voices.map(voice => voice.voice_id);

test('recommended voices begin with Hope and Ava, then Caleb and Sawyer, across both price tiers', () => {
  const other = { voice_id: 'fish:other', name: 'Other' };
  const voices = mergeVoices(CURATED, [other, sawyer, ava, sawyer, { voice_id: hopeId, name: 'Duplicate' }]);
  const top = voices.filter(voice => voice.recommended);
  assert.deepEqual(ids(top), [hopeId, ava.voice_id, calebId, sawyer.voice_id]);
  assert.deepEqual(voices.slice(0, 4), top);
  assert.deepEqual(top.map(voice => voice.provider), ['elevenlabs', 'fish', 'elevenlabs', 'fish']);
  assert.equal(top[0].name, 'Hope · Your Conversational Bestie');
  assert.equal(top[2].name, 'Caleb · Trusted Guide');
  assert.deepEqual(ids(voices.slice(4)), [...ids(CURATED.slice(2)), other.voice_id]);
  assert.equal(new Set(ids(voices)).size, voices.length);
  assert.equal(ava.recommended, undefined);
  assert.equal(mergeVoices(voices, [ava]).length, voices.length);
});

test('missing voices are never fabricated or matched to a different voice with the same name', () => {
  const homonym = { ...ava, voice_id: 'fish:different-model', recommended: true };
  const voices = mergeVoices(CURATED, [homonym, null, sawyer]);
  assert.deepEqual(ids(voices.filter(v => v.recommended)), [hopeId, calebId, sawyer.voice_id]);
  assert.ok(!ids(voices).includes(ava.voice_id));
  assert.deepEqual(ids(CURATED.filter(v => v.recommended)), [hopeId, calebId]);
  assert.deepEqual(mergeVoices(CURATED, []), CURATED);
  for (const voice of CURATED) assert.doesNotMatch(voice.description, /ElevenLabs|Fish Audio/i);
});

test('new order preserves saved voices, including the other Hope on an older install', () => {
  const defaults = { voiceId: CURATED[0].voice_id, voiceName: CURATED[0].name };
  assert.equal(defaults.voiceId, hopeId);
  assert.deepEqual(restoreVoice({}, defaults), defaults);
  const prior = { voiceId: 'zGjIP4SZlMnY9m93k97r', voiceName: 'Hope · Clear, Relatable & Charismatic' };
  assert.deepEqual(restoreVoice({ voiceId: prior.voiceId }, defaults), prior);
  for (const saved of [prior, { voiceId: ava.voice_id, voiceName: 'Ava' }, { voiceId: sawyer.voice_id, voiceName: 'Sawyer' }]) {
    assert.deepEqual(restoreVoice(saved, defaults), saved);
  }
});

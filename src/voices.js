'use strict';

const HOPE_BESTIE = 'uYXf8XasLslADfZ2MB4u';
const CALEB = 'AaOhDHYJ1XLZk74lXhdE';
// Match exact models so duplicate display names never change the recommendations.
// Only the service can make a Fish voice available to the reader.
const RECOMMENDED = [
  HOPE_BESTIE,
  'fish:tristr-narrator',
  CALEB,
  'fish:fa4c9eb3dccc4806b382b40d61c6b10a', // Sawyer
];

// Keep the local recommendations available if the service catalogue is offline.
const CURATED = mergeVoices([
  {
    voice_id: HOPE_BESTIE,
    name: 'Hope · Your Conversational Bestie',
    description: 'Bubbly, gossipy, genuine best-friend energy.',
    tag: 'default',
  },
  {
    voice_id: CALEB,
    name: 'Caleb · Trusted Guide',
    description: 'A relaxed American voice with a warm, conversational tone.',
  },
  {
    voice_id: 'zGjIP4SZlMnY9m93k97r',
    name: 'Hope · Clear, Relatable & Charismatic',
    description: 'The podcaster. Warm, conversational, easy to listen to.',
    tag: 'hope',
  },
  {
    voice_id: 'EXAVITQu4vr4xnSDxMaL',
    name: 'Sarah · Mature & Reassuring',
    description: 'Confident, calm, trustworthy.',
  },
  {
    voice_id: 'cgSgspJ2msm6clMCkdW9',
    name: 'Jessica · Playful, Bright, Warm',
    description: 'Friendly and upbeat.',
  },
  {
    voice_id: 'FGY2WhTYpPnrIDTdsKH5',
    name: 'Laura · Enthusiast, Quirky',
    description: 'Lively with attitude.',
  },
  {
    voice_id: '21m00Tcm4TlvDq8ikWAM',
    name: 'Rachel · Calm Narration',
    description: 'A calm, steady voice for long reads.',
  },
  {
    voice_id: 'pFZP5JQG7iQjIQuC4Bku',
    name: 'Lily · Velvety',
    description: 'Smooth, expressive.',
  },
].map(voice => ({ ...voice, provider: 'elevenlabs' })));

function isFishVoice(voiceId) {
  return typeof voiceId === 'string' && voiceId.startsWith('fish:');
}

function mergeVoices(localVoices, serviceVoices) {
  const voices = new Map();
  for (const voice of [...(localVoices || []), ...(serviceVoices || [])]) {
    if (!voice?.voice_id || voices.has(voice.voice_id)) continue;
    voices.set(voice.voice_id, { ...voice, recommended: RECOMMENDED.includes(voice.voice_id) });
  }
  const recommended = RECOMMENDED.map(id => voices.get(id)).filter(Boolean);
  return recommended.concat([...voices.values()].filter(voice => !voice.recommended));
}

function restoreVoice(saved, config) {
  const id = saved.voiceId || config.voiceId;
  // A provider's private voices belonged to the old personal key. Its public
  // catalogue is available again in the picker after account sign-in.
  const hadPersonalProvider = isFishVoice(id) ? saved.fishKey : saved.ownKey;
  const known = CURATED.find(voice => voice.voice_id === id);
  if (hadPersonalProvider && !known) {
    return { voiceId: CURATED[0].voice_id, voiceName: CURATED[0].name };
  }
  const name = saved.voiceId && (saved.voiceName || known?.name);
  return { voiceId: id, voiceName: name || config.voiceName };
}

module.exports = { restoreVoice, CURATED, mergeVoices, isFishVoice };

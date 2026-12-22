import type { AudioEqSettings, VoiceAccent, VoiceGender, VoiceProfile } from '../types/audiobook';

export const VOICE_PROFILES: VoiceProfile[] = [
  // FEMALE VOICES
  {
    id: 'clara-us',
    name: 'Clara',
    gender: 'female',
    accent: 'American',
    langPrefs: ['en-us', 'en'],
    description: 'Warm, relaxed pacing suited for novels and everyday essays.',
    defaultPitch: 1.02,
    defaultRate: 0.98,
    sentencePauseMs: 260,
    paragraphPauseMs: 680,
    avatarBg: '#DBEAFE',
    avatarInk: '#1E3A8A',
  },
  {
    id: 'eleanor-gb',
    name: 'Eleanor',
    gender: 'female',
    accent: 'British',
    langPrefs: ['en-gb', 'en'],
    description: 'Crisp, expressive British cadence for classics and long reads.',
    defaultPitch: 1.0,
    defaultRate: 0.96,
    sentencePauseMs: 300,
    paragraphPauseMs: 740,
    avatarBg: '#FEF3C7',
    avatarInk: '#92400E',
  },
  {
    id: 'meera-in',
    name: 'Meera',
    gender: 'female',
    accent: 'Indian',
    langPrefs: ['en-in', 'en-gb', 'en'],
    description: 'Clear, balanced Indian English voice for study and non-fiction.',
    defaultPitch: 1.04,
    defaultRate: 0.97,
    sentencePauseMs: 260,
    paragraphPauseMs: 650,
    avatarBg: '#FCE7F3',
    avatarInk: '#9D174D',
  },
  {
    id: 'sienna-au',
    name: 'Sienna',
    gender: 'female',
    accent: 'Australian',
    langPrefs: ['en-au', 'en-nz', 'en'],
    description: 'Bright, natural conversational flow with soft sentence endings.',
    defaultPitch: 1.05,
    defaultRate: 1.0,
    sentencePauseMs: 240,
    paragraphPauseMs: 620,
    avatarBg: '#D1FAE5',
    avatarInk: '#065F46',
  },
  {
    id: 'aoife-ie',
    name: 'Aoife',
    gender: 'female',
    accent: 'Irish',
    langPrefs: ['en-ie', 'en-gb', 'en'],
    description: 'Gentle melodic lilt made for late-night stories and memoirs.',
    defaultPitch: 1.03,
    defaultRate: 0.94,
    sentencePauseMs: 320,
    paragraphPauseMs: 800,
    avatarBg: '#E0E7FF',
    avatarInk: '#3730A3',
  },

  // MALE VOICES
  {
    id: 'marcus-us',
    name: 'Marcus',
    gender: 'male',
    accent: 'American',
    langPrefs: ['en-us', 'en'],
    description: 'Deep, grounded narrator ideal for biographies and deep dives.',
    defaultPitch: 0.9,
    defaultRate: 0.96,
    sentencePauseMs: 280,
    paragraphPauseMs: 720,
    avatarBg: '#1D4ED8',
    avatarInk: '#FFFFFF',
  },
  {
    id: 'arthur-gb',
    name: 'Arthur',
    gender: 'male',
    accent: 'British',
    langPrefs: ['en-gb', 'en'],
    description: 'Classic documentary timbre with poised pauses between phrases.',
    defaultPitch: 0.88,
    defaultRate: 0.94,
    sentencePauseMs: 320,
    paragraphPauseMs: 780,
    avatarBg: '#141518',
    avatarInk: '#FBBF24',
  },
  {
    id: 'rohan-in',
    name: 'Rohan',
    gender: 'male',
    accent: 'Indian',
    langPrefs: ['en-in', 'en-gb', 'en'],
    description: 'Measured, articulate Indian English tone built for clarity.',
    defaultPitch: 0.92,
    defaultRate: 0.97,
    sentencePauseMs: 270,
    paragraphPauseMs: 680,
    avatarBg: '#B45309',
    avatarInk: '#FFFFFF',
  },
  {
    id: 'callum-sc',
    name: 'Callum',
    gender: 'male',
    accent: 'Scottish',
    langPrefs: ['en-scot', 'en-gb', 'en-ie', 'en'],
    description: 'Rich, warm storytelling register with unhurried rhythm.',
    defaultPitch: 0.86,
    defaultRate: 0.93,
    sentencePauseMs: 310,
    paragraphPauseMs: 760,
    avatarBg: '#0F766E',
    avatarInk: '#FFFFFF',
  },
  {
    id: 'liam-au',
    name: 'Liam',
    gender: 'male',
    accent: 'Australian',
    langPrefs: ['en-au', 'en-nz', 'en'],
    description: 'Easygoing, approachable delivery for articles and podcasts.',
    defaultPitch: 0.91,
    defaultRate: 1.0,
    sentencePauseMs: 230,
    paragraphPauseMs: 600,
    avatarBg: '#4338CA',
    avatarInk: '#FFFFFF',
  },
];

export const ALL_ACCENTS: ('All' | VoiceAccent)[] = [
  'All',
  'American',
  'British',
  'Indian',
  'Australian',
  'Irish',
  'Scottish',
];

export interface EqPreset {
  id: string;
  label: string;
  description: string;
  eq: AudioEqSettings;
  pitchOffset?: number;
}

export const EQ_PRESETS: EqPreset[] = [
  {
    id: 'studio-clear',
    label: 'Studio Clear',
    description: 'Balanced voice presence and crisp clarity.',
    eq: { bassGain: 1, midGain: 3, trebleGain: 2, voiceBoost: true },
  },
  {
    id: 'warm-night',
    label: 'Warm Night',
    description: 'Softer highs with gentle low-end warmth.',
    eq: { bassGain: 3, midGain: 0, trebleGain: -3, voiceBoost: false },
  },
  {
    id: 'podcast-crisp',
    label: 'Podcast Crisp',
    description: 'Punchy midrange and vocal leveling.',
    eq: { bassGain: 2, midGain: 5, trebleGain: 3, voiceBoost: true },
  },
  {
    id: 'flat',
    label: 'Natural Flat',
    description: 'Uncolored original audio response.',
    eq: { bassGain: 0, midGain: 0, trebleGain: 0, voiceBoost: false },
  },
];

const FEMALE_HINTS =
  /female|woman|aria|jenny|samantha|victoria|karen|moira|tessa|serena|susan|zira|hazel|libby|sonia|natasha|neerja|veena|heera|ava|allison|kate|emma|clara|eleanor|sienna|aoife|fiona|tessa|joanna|salli|kendra|ivy|kimberly|amelia|charlotte|mia|olivia|emily|sarah|linda|google uk english female|google us english/i;

const MALE_HINTS =
  /\bmale\b|\bman\b|guy|ryan|daniel|david|george|mark|richard|oliver|thomas|rishi|prabhat|william|james|arthur|marcus|liam|callum|alex|fred|lee|gordon|aaron|nathan|matthew|joey|justin|brian|google uk english male/i;

const NATURAL_HINTS = /natural|neural|enhanced|premium|online|siri|studio/i;

function voiceMatchesGender(name: string, gender: VoiceGender): boolean {
  if (gender === 'female') {
    if (MALE_HINTS.test(name) && !FEMALE_HINTS.test(name)) return false;
    return FEMALE_HINTS.test(name);
  }
  if (FEMALE_HINTS.test(name) && !/google uk english male/i.test(name)) return false;
  return MALE_HINTS.test(name);
}

/**
 * Picks the closest human-sounding browser/OS voice matching a VoiceProfile's
 * gender and regional accent. Scores natural/neural voices highest.
 */
export function matchBestVoice(
  availableVoices: SpeechSynthesisVoice[],
  profile: VoiceProfile,
  explicitVoiceURI?: string
): SpeechSynthesisVoice | null {
  if (availableVoices.length === 0) return null;

  if (explicitVoiceURI) {
    const exact = availableVoices.find((v) => v.voiceURI === explicitVoiceURI);
    if (exact) return exact;
  }

  let best: SpeechSynthesisVoice | null = null;
  let bestScore = -1;

  for (const v of availableVoices) {
    const lang = v.lang.toLowerCase();
    const name = v.name;
    let score = 0;

    // Accent / locale score
    const langMatchIdx = profile.langPrefs.findIndex((p) => lang.startsWith(p));
    if (langMatchIdx === 0) score += 60;
    else if (langMatchIdx === 1) score += 32;
    else if (langMatchIdx > 1) score += 16;
    else if (lang.startsWith('en')) score += 8;

    // Human-quality voice boost
    if (NATURAL_HINTS.test(name)) score += 30;
    if (/microsoft/i.test(name) && /online/i.test(name)) score += 18;
    if (/google/i.test(name)) score += 10;

    // Gender score
    if (voiceMatchesGender(name, profile.gender)) {
      score += 42;
    } else if (
      profile.gender === 'male' &&
      FEMALE_HINTS.test(name)
    ) {
      score -= 35;
    } else if (
      profile.gender === 'female' &&
      MALE_HINTS.test(name)
    ) {
      score -= 35;
    }

    if (score > bestScore) {
      bestScore = score;
      best = v;
    }
  }

  return best;
}

export function getVoiceProfileById(id: string): VoiceProfile {
  return VOICE_PROFILES.find((p) => p.id === id) ?? VOICE_PROFILES[0];
}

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
    defaultPitch: 1.0,
    defaultRate: 0.98,
    sentencePauseMs: 260,
    paragraphPauseMs: 680,
    avatarBg: '#E4EBE5',
    avatarInk: '#254636',
  },
  {
    id: 'emma-us',
    name: 'Emma',
    gender: 'female',
    accent: 'American',
    langPrefs: ['en-us', 'en'],
    description: 'Clear, natural conversational narrator trained for modern fiction and essays.',
    defaultPitch: 1.0,
    defaultRate: 0.98,
    sentencePauseMs: 250,
    paragraphPauseMs: 660,
    avatarBg: '#E6ECE3',
    avatarInk: '#214231',
  },
  {
    id: 'aria-us',
    name: 'Aria',
    gender: 'female',
    accent: 'American',
    langPrefs: ['en-us', 'en'],
    description: 'Confident, expressive novel storyteller with crisp literary phrasing.',
    defaultPitch: 1.0,
    defaultRate: 0.97,
    sentencePauseMs: 270,
    paragraphPauseMs: 700,
    avatarBg: '#F0E7E4',
    avatarInk: '#5E3833',
  },
  {
    id: 'michelle-us',
    name: 'Michelle',
    gender: 'female',
    accent: 'American',
    langPrefs: ['en-us', 'en'],
    description: 'Gentle, pleasant novel reader tailored for quiet, relaxed evening sessions.',
    defaultPitch: 1.0,
    defaultRate: 0.95,
    sentencePauseMs: 290,
    paragraphPauseMs: 730,
    avatarBg: '#EAE6EF',
    avatarInk: '#3E3750',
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
    avatarBg: '#EFEAE0',
    avatarInk: '#4A4338',
  },
  {
    id: 'libby-gb',
    name: 'Libby',
    gender: 'female',
    accent: 'British',
    langPrefs: ['en-gb', 'en'],
    description: 'Warm, contemporary British narrator with effortless storytelling warmth.',
    defaultPitch: 1.0,
    defaultRate: 0.98,
    sentencePauseMs: 260,
    paragraphPauseMs: 670,
    avatarBg: '#EDE7DE',
    avatarInk: '#4C3D2D',
  },
  {
    id: 'meera-in',
    name: 'Meera',
    gender: 'female',
    accent: 'Indian',
    langPrefs: ['en-in', 'en-gb', 'en'],
    description: 'Clear, balanced Indian English voice for study and non-fiction.',
    defaultPitch: 1.0,
    defaultRate: 0.97,
    sentencePauseMs: 260,
    paragraphPauseMs: 650,
    avatarBg: '#F1E6E8',
    avatarInk: '#6D434B',
  },
  {
    id: 'sienna-au',
    name: 'Sienna',
    gender: 'female',
    accent: 'Australian',
    langPrefs: ['en-au', 'en-nz', 'en'],
    description: 'Bright, natural conversational flow with soft sentence endings.',
    defaultPitch: 1.0,
    defaultRate: 1.0,
    sentencePauseMs: 240,
    paragraphPauseMs: 620,
    avatarBg: '#E1E9E4',
    avatarInk: '#1F3B2E',
  },
  {
    id: 'aoife-ie',
    name: 'Aoife',
    gender: 'female',
    accent: 'Irish',
    langPrefs: ['en-ie', 'en-gb', 'en'],
    description: 'Gentle melodic lilt made for late-night stories and memoirs.',
    defaultPitch: 1.0,
    defaultRate: 0.94,
    sentencePauseMs: 320,
    paragraphPauseMs: 800,
    avatarBg: '#EBE6E2',
    avatarInk: '#4C4246',
  },
  {
    id: 'emily-ie',
    name: 'Emily',
    gender: 'female',
    accent: 'Irish',
    langPrefs: ['en-ie', 'en-gb', 'en'],
    description: 'Authentic lyrical Irish storyteller suited for poetry, folklore, and prose.',
    defaultPitch: 1.0,
    defaultRate: 0.96,
    sentencePauseMs: 290,
    paragraphPauseMs: 740,
    avatarBg: '#E3ECE6',
    avatarInk: '#254434',
  },
  {
    id: 'chloe-ca',
    name: 'Chloe',
    gender: 'female',
    accent: 'Canadian',
    langPrefs: ['en-ca', 'en-us', 'en'],
    description: 'Crisp, steady Canadian narrator crafted for journalism, essays, and history.',
    defaultPitch: 1.0,
    defaultRate: 0.98,
    sentencePauseMs: 255,
    paragraphPauseMs: 660,
    avatarBg: '#ECE8DF',
    avatarInk: '#443F34',
  },
  {
    id: 'leah-za',
    name: 'Leah',
    gender: 'female',
    accent: 'South African',
    langPrefs: ['en-za', 'en-gb', 'en'],
    description: 'Grounded, articulate South African tone with balanced chapter pacing.',
    defaultPitch: 1.0,
    defaultRate: 0.97,
    sentencePauseMs: 270,
    paragraphPauseMs: 690,
    avatarBg: '#EFE5DF',
    avatarInk: '#543A2E',
  },

  // MALE VOICES
  {
    id: 'marcus-us',
    name: 'Marcus',
    gender: 'male',
    accent: 'American',
    langPrefs: ['en-us', 'en'],
    description: 'Deep, grounded narrator ideal for biographies and deep dives.',
    defaultPitch: 1.0,
    defaultRate: 0.96,
    sentencePauseMs: 280,
    paragraphPauseMs: 720,
    avatarBg: '#254636',
    avatarInk: '#F6F4EF',
  },
  {
    id: 'andrew-us',
    name: 'Andrew',
    gender: 'male',
    accent: 'American',
    langPrefs: ['en-us', 'en'],
    description: 'Warm, authentic flagship narrator tuned for effortless long-form audiobooks.',
    defaultPitch: 1.0,
    defaultRate: 0.97,
    sentencePauseMs: 270,
    paragraphPauseMs: 700,
    avatarBg: '#1F3A2D',
    avatarInk: '#F6F4EF',
  },
  {
    id: 'brian-us',
    name: 'Brian',
    gender: 'male',
    accent: 'American',
    langPrefs: ['en-us', 'en'],
    description: 'Rich, approachable baritone ideal for memoirs, philosophy, and history.',
    defaultPitch: 1.0,
    defaultRate: 0.96,
    sentencePauseMs: 285,
    paragraphPauseMs: 720,
    avatarBg: '#2E3A33',
    avatarInk: '#F2EFE9',
  },
  {
    id: 'guy-us',
    name: 'Guy',
    gender: 'male',
    accent: 'American',
    langPrefs: ['en-us', 'en'],
    description: 'Expressive novel narrator with dynamic emphasis for fiction and drama.',
    defaultPitch: 1.0,
    defaultRate: 0.97,
    sentencePauseMs: 265,
    paragraphPauseMs: 690,
    avatarBg: '#463834',
    avatarInk: '#F6F4EF',
  },
  {
    id: 'arthur-gb',
    name: 'Arthur',
    gender: 'male',
    accent: 'British',
    langPrefs: ['en-gb', 'en'],
    description: 'Classic documentary timbre with poised pauses between phrases.',
    defaultPitch: 1.0,
    defaultRate: 0.94,
    sentencePauseMs: 320,
    paragraphPauseMs: 780,
    avatarBg: '#2B312D',
    avatarInk: '#E8E3D9',
  },
  {
    id: 'oliver-gb',
    name: 'Oliver',
    gender: 'male',
    accent: 'British',
    langPrefs: ['en-gb', 'en'],
    description: 'Polished, friendly British voice with clear diction for study and essays.',
    defaultPitch: 1.0,
    defaultRate: 0.97,
    sentencePauseMs: 270,
    paragraphPauseMs: 700,
    avatarBg: '#39453D',
    avatarInk: '#F4F1EA',
  },
  {
    id: 'rohan-in',
    name: 'Rohan',
    gender: 'male',
    accent: 'Indian',
    langPrefs: ['en-in', 'en-gb', 'en'],
    description: 'Measured, articulate Indian English tone built for clarity.',
    defaultPitch: 1.0,
    defaultRate: 0.97,
    sentencePauseMs: 270,
    paragraphPauseMs: 680,
    avatarBg: '#6B5A4E',
    avatarInk: '#F6F4EF',
  },
  {
    id: 'callum-sc',
    name: 'Callum',
    gender: 'male',
    accent: 'Scottish',
    langPrefs: ['en-scot', 'en-gb', 'en-ie', 'en'],
    description: 'Rich, warm storytelling register with unhurried rhythm.',
    defaultPitch: 1.0,
    defaultRate: 0.93,
    sentencePauseMs: 310,
    paragraphPauseMs: 760,
    avatarBg: '#3A5448',
    avatarInk: '#F6F4EF',
  },
  {
    id: 'liam-au',
    name: 'Liam',
    gender: 'male',
    accent: 'Australian',
    langPrefs: ['en-au', 'en-nz', 'en'],
    description: 'Easygoing, approachable delivery for articles and podcasts.',
    defaultPitch: 1.0,
    defaultRate: 1.0,
    sentencePauseMs: 230,
    paragraphPauseMs: 600,
    avatarBg: '#5C4A4F',
    avatarInk: '#F6F4EF',
  },
  {
    id: 'william-au',
    name: 'William',
    gender: 'male',
    accent: 'Australian',
    langPrefs: ['en-au', 'en-nz', 'en'],
    description: 'Trained multilingual Australian voice with smooth, resonant narration.',
    defaultPitch: 1.0,
    defaultRate: 0.97,
    sentencePauseMs: 265,
    paragraphPauseMs: 680,
    avatarBg: '#274239',
    avatarInk: '#F6F4EF',
  },
  {
    id: 'noah-ca',
    name: 'Noah',
    gender: 'male',
    accent: 'Canadian',
    langPrefs: ['en-ca', 'en-us', 'en'],
    description: 'Calm, even-toned Canadian reader well suited for long chapters and notes.',
    defaultPitch: 1.0,
    defaultRate: 0.97,
    sentencePauseMs: 265,
    paragraphPauseMs: 675,
    avatarBg: '#353F4B',
    avatarInk: '#F6F4EF',
  },
  {
    id: 'luke-za',
    name: 'Luke',
    gender: 'male',
    accent: 'South African',
    langPrefs: ['en-za', 'en-gb', 'en'],
    description: 'Warm, poised South African narrator built for travelogues and memoirs.',
    defaultPitch: 1.0,
    defaultRate: 0.96,
    sentencePauseMs: 280,
    paragraphPauseMs: 710,
    avatarBg: '#4A4138',
    avatarInk: '#F6F4EF',
  },
];

export const ALL_ACCENTS: ('All' | VoiceAccent)[] = [
  'All',
  'American',
  'British',
  'Canadian',
  'Indian',
  'Australian',
  'Irish',
  'Scottish',
  'South African',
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
  /female|woman|aria|jenny|samantha|victoria|karen|moira|tessa|serena|susan|zira|hazel|libby|sonia|natasha|neerja|veena|heera|ava|allison|kate|emma|clara|eleanor|sienna|aoife|fiona|joanna|salli|kendra|ivy|kimberly|amelia|charlotte|mia|olivia|emily|sarah|linda|michelle|chloe|leah|molly|google uk english female|google us english/i;

const MALE_HINTS =
  /\bmale\b|\bman\b|guy|ryan|daniel|david|george|mark|richard|oliver|thomas|rishi|prabhat|william|james|arthur|marcus|liam|callum|alex|fred|lee|gordon|aaron|nathan|matthew|joey|justin|brian|andrew|noah|luke|eric|steffan|google uk english male/i;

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

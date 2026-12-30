import type { VoiceProfile } from '../types/audiobook';

export interface BrowserTtsSpeakOptions {
  text: string;
  voice?: SpeechSynthesisVoice | null;
  lang?: string;
  rate?: number;
  pitch?: number;
  volume?: number;
  onStart?: () => void;
  onBoundary?: (charIndex: number) => void;
  onEnd?: () => void;
  onError?: (message: string) => void;
}

export interface BrowserTtsController {
  cancel: () => void;
}

const FEMALE_NAME_HINTS = [
  'samantha', 'victoria', 'karen', 'moira', 'tessa', 'fiona', 'serena', 'martha',
  'allison', 'ava', 'susan', 'zoe', 'zira', 'hazel', 'aria', 'jenny', 'michelle',
  'emma', 'clara', 'libby', 'sonia', 'natasha', 'sara', 'sarah', 'google uk english female',
  'google us english', 'joanna', 'salli', 'kimberly', 'kendra', 'ivy', 'amy', 'olivia',
  'female', 'woman', 'katja', 'amelie', 'anna', 'alice', 'milena', 'helena',
];

const MALE_NAME_HINTS = [
  'daniel', 'alex', 'fred', 'oliver', 'arthur', 'gordon', 'aaron', 'rishi',
  'david', 'mark', 'george', 'guy', 'andrew', 'brian', 'christopher', 'eric',
  'ryan', 'thomas', 'william', 'liam', 'connor', 'google uk english male',
  'matthew', 'joey', 'justin', 'russell', 'male', 'man', 'lee', 'malcolm',
  'stephen', 'james', 'nathan', 'lucas', 'tom',
];

const QUALITY_HINTS = [
  'natural', 'neural', 'enhanced', 'premium', 'google', 'siri', 'online',
];

export function isBrowserTtsSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof SpeechSynthesisUtterance !== 'undefined'
  );
}

export function getBrowserVoices(): SpeechSynthesisVoice[] {
  if (!isBrowserTtsSupported()) return [];
  try {
    const raw = window.speechSynthesis.getVoices();
    const seen = new Set<string>();
    const unique: SpeechSynthesisVoice[] = [];
    for (const v of raw) {
      const key = `${v.voiceURI}::${v.lang}`;
      if (!v.voiceURI || seen.has(key)) continue;
      seen.add(key);
      unique.push(v);
    }
    return unique.sort((a, b) => {
      const aEn = a.lang.toLowerCase().startsWith('en') ? 0 : 1;
      const bEn = b.lang.toLowerCase().startsWith('en') ? 0 : 1;
      if (aEn !== bEn) return aEn - bEn;
      return a.name.localeCompare(b.name);
    });
  } catch {
    return [];
  }
}

function scoreVoiceForProfile(
  voice: SpeechSynthesisVoice,
  profile: VoiceProfile
): number {
  const nameLower = (voice.name || '').toLowerCase();
  const langLower = (voice.lang || '').toLowerCase().replace('_', '-');
  let score = 0;

  // Prefer matching language preferences in order
  const prefs = (profile.langPrefs || ['en']).map((p) =>
    p.toLowerCase().replace('_', '-')
  );
  let langMatched = false;
  for (let i = 0; i < prefs.length; i += 1) {
    const pref = prefs[i];
    if (langLower === pref) {
      score += 120 - i * 20;
      langMatched = true;
      break;
    }
    if (langLower.startsWith(`${pref}-`) || pref.startsWith(`${langLower}-`)) {
      score += 90 - i * 15;
      langMatched = true;
      break;
    }
    const base = pref.split('-')[0];
    if (langLower.startsWith(base)) {
      score += 50 - i * 10;
      langMatched = true;
    }
  }
  if (!langMatched && langLower.startsWith('en')) {
    score += 20;
  }

  // Exact profile first-name bonus if installed (e.g. Samantha, Ava, Daniel, Aria)
  const firstToken = profile.name.toLowerCase().split(/\s+/)[0];
  if (firstToken && firstToken.length >= 3 && nameLower.includes(firstToken)) {
    score += 45;
  }

  // Gender matching hints
  const isFemaleMatch = FEMALE_NAME_HINTS.some((h) => nameLower.includes(h));
  const isMaleMatch = MALE_NAME_HINTS.some((h) => nameLower.includes(h));
  if (profile.gender === 'female') {
    if (isFemaleMatch && !isMaleMatch) score += 28;
    if (isMaleMatch && !isFemaleMatch) score -= 22;
  } else if (profile.gender === 'male') {
    if (isMaleMatch && !isFemaleMatch) score += 28;
    if (isFemaleMatch && !isMaleMatch) score -= 22;
  }

  // Prefer higher-quality neural/enhanced/natural browser voices
  if (QUALITY_HINTS.some((h) => nameLower.includes(h))) {
    score += 16;
  }
  if (voice.localService) {
    score += 4;
  }
  if (voice.default) {
    score += 2;
  }

  // Accent hints
  const accentLower = (profile.accent || '').toLowerCase();
  if (accentLower.includes('british') && (langLower.includes('en-gb') || nameLower.includes('uk') || nameLower.includes('british'))) {
    score += 35;
  } else if (accentLower.includes('australian') && langLower.includes('en-au')) {
    score += 35;
  } else if (accentLower.includes('irish') && langLower.includes('en-ie')) {
    score += 35;
  } else if (accentLower.includes('scottish') && (langLower.includes('en-gb') && nameLower.includes('scot'))) {
    score += 35;
  } else if (accentLower.includes('indian') && langLower.includes('en-in')) {
    score += 35;
  } else if (accentLower.includes('american') && (langLower.includes('en-us') || nameLower.includes('us'))) {
    score += 30;
  }

  return score;
}

export function pickBestBrowserVoice(
  profile: VoiceProfile | null,
  preferredVoiceURI?: string,
  fallbackLang = 'en-US'
): SpeechSynthesisVoice | null {
  const voices = getBrowserVoices();
  if (voices.length === 0) return null;

  if (preferredVoiceURI) {
    const exact = voices.find((v) => v.voiceURI === preferredVoiceURI);
    if (exact) return exact;
  }

  if (profile) {
    let best: SpeechSynthesisVoice | null = null;
    let bestScore = -Infinity;
    for (const v of voices) {
      const s = scoreVoiceForProfile(v, profile);
      if (s > bestScore) {
        bestScore = s;
        best = v;
      }
    }
    if (best) return best;
  }

  const normalizedFallback = fallbackLang.toLowerCase();
  return (
    voices.find((v) => v.lang.toLowerCase() === normalizedFallback) ??
    voices.find((v) => v.lang.toLowerCase().startsWith('en')) ??
    voices[0]
  );
}

/**
 * Speaks text using the browser's built-in Web Speech API (window.speechSynthesis).
 * Works 100% client-side with zero backend servers and zero API keys.
 */
export function speakWithBrowserTts(
  options: BrowserTtsSpeakOptions
): BrowserTtsController {
  if (!isBrowserTtsSupported()) {
    options.onError?.('Your browser does not support built-in text-to-speech.');
    return { cancel: () => {} };
  }

  const text = options.text.trim();
  if (!text) {
    options.onEnd?.();
    return { cancel: () => {} };
  }

  const synth = window.speechSynthesis;
  let cancelled = false;
  let settled = false;
  let keepAliveTimer: number | null = null;

  const clearKeepAlive = () => {
    if (keepAliveTimer !== null) {
      window.clearInterval(keepAliveTimer);
      keepAliveTimer = null;
    }
  };

  try {
    synth.cancel();
  } catch {
    // Ignore
  }

  const utterance = new SpeechSynthesisUtterance(text);
  if (options.voice) {
    utterance.voice = options.voice;
    utterance.lang = options.voice.lang || options.lang || 'en-US';
  } else {
    utterance.lang = options.lang || 'en-US';
  }
  utterance.rate = Math.max(0.5, Math.min(2.0, options.rate ?? 1));
  utterance.pitch = Math.max(0.5, Math.min(1.8, options.pitch ?? 1));
  utterance.volume = Math.max(0, Math.min(1, options.volume ?? 1));

  utterance.onstart = () => {
    if (cancelled) return;
    options.onStart?.();
    // Work around Chromium's ~15s speechSynthesis stall bug on longer passages
    clearKeepAlive();
    keepAliveTimer = window.setInterval(() => {
      if (cancelled || settled) {
        clearKeepAlive();
        return;
      }
      try {
        if (synth.speaking && !synth.paused) {
          synth.pause();
          synth.resume();
        }
      } catch {
        clearKeepAlive();
      }
    }, 10_000);
  };

  utterance.onboundary = (event) => {
    if (cancelled) return;
    if (typeof event.charIndex === 'number') {
      options.onBoundary?.(event.charIndex);
    }
  };

  utterance.onend = () => {
    clearKeepAlive();
    if (cancelled || settled) return;
    settled = true;
    options.onEnd?.();
  };

  utterance.onerror = (event) => {
    clearKeepAlive();
    if (cancelled || settled) return;
    const code = (event as SpeechSynthesisErrorEvent).error || '';
    if (code === 'canceled' || code === 'interrupted') {
      return;
    }
    settled = true;
    options.onError?.(
      code === 'audio-busy'
        ? 'Your browser voice is busy. Tap Play to try again.'
        : code === 'synthesis-unavailable' || code === 'voice-unavailable'
        ? 'No compatible voice is installed on this device.'
        : 'Could not speak this passage using your browser voice.'
    );
  };

  try {
    synth.speak(utterance);
  } catch {
    clearKeepAlive();
    settled = true;
    options.onError?.('Could not start browser speech playback.');
  }

  return {
    cancel: () => {
      cancelled = true;
      clearKeepAlive();
      try {
        synth.cancel();
      } catch {
        // Ignore
      }
    },
  };
}

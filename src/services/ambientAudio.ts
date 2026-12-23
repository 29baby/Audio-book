import type { AmbientSound } from '../types/audiobook';

export interface SoundscapeMeta {
  id: Extract<AmbientSound, 'off' | 'rain' | 'fireplace' | 'brown-noise'>;
  label: string;
  note: string;
}

export const SOUNDSCAPE_CATALOG: SoundscapeMeta[] = [
  { id: 'off', label: 'Off', note: 'Pure voice' },
  { id: 'rain', label: 'Soft Rain', note: 'Gentle drizzle' },
  { id: 'fireplace', label: 'Fireplace', note: 'Warm crackle' },
  { id: 'brown-noise', label: 'Library Hush', note: 'Deep focus bed' },
];

export function getSoundscapeMeta(id: AmbientSound): SoundscapeMeta {
  return SOUNDSCAPE_CATALOG.find((t) => t.id === id) ?? SOUNDSCAPE_CATALOG[0];
}

export interface AmbientPlaybackState {
  isPlaying: boolean;
  isLoading: boolean;
  standalone: boolean;
  sound: AmbientSound;
  error: string | null;
}

type StateListener = (state: AmbientPlaybackState) => void;

const GAIN_STEPS = [10, 20, 35, 55, 75, 100];

function quantizeGainStep(vol: number): number {
  const pct = Math.max(0, Math.min(100, Math.round(vol * 100)));
  if (pct <= 0) return 0;
  let best = GAIN_STEPS[0];
  let bestDiff = Math.abs(pct - best);
  for (const step of GAIN_STEPS) {
    const diff = Math.abs(pct - step);
    if (diff < bestDiff) {
      best = step;
      bestDiff = diff;
    }
  }
  return best;
}

function perceptualVolume(vol: number): number {
  const clamped = Math.max(0, Math.min(1, vol));
  if (clamped <= 0) return 0;
  return Math.pow(clamped, 2.2);
}

function detectLockedVolumeDevice(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/iPad|iPhone|iPod/.test(ua)) return true;
  if (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) return true;
  try {
    const probe = new Audio();
    probe.volume = 0.25;
    return probe.volume > 0.99;
  } catch {
    return false;
  }
}

function encodeMonoWavBlob(
  samples: Float32Array,
  sampleRate: number,
  gain = 1
): Blob {
  const numSamples = samples.length;
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i] * gain));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

function applyCircularCrossfade(samples: Float32Array, fadeLen: number): Float32Array {
  const total = samples.length;
  const safeFade = Math.min(fadeLen, Math.floor(total / 4));
  const out = new Float32Array(total - safeFade);
  for (let i = 0; i < out.length; i += 1) {
    if (i < safeFade) {
      const t = i / safeFade;
      out[i] = samples[i] * t + samples[out.length + i] * (1 - t);
    } else {
      out[i] = samples[i];
    }
  }
  return out;
}

function generateSoundscapeSamples(
  type: 'rain' | 'fireplace' | 'brown-noise'
): { samples: Float32Array; sampleRate: number } {
  const sampleRate = 22050;
  const durationSec = 13; // 12s seamless loop after 1s circular crossfade
  const len = sampleRate * durationSec;
  const raw = new Float32Array(len);

  if (type === 'rain') {
    let b0 = 0,
      b1 = 0,
      b2 = 0,
      b3 = 0,
      b4 = 0,
      b5 = 0,
      b6 = 0;
    let lpState = 0;
    let hpPrevIn = 0;
    let hpPrevOut = 0;
    for (let i = 0; i < len; i += 1) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.969 * b2 + white * 0.153852;
      b3 = 0.8665 * b3 + white * 0.3104856;
      b4 = 0.55 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.016898;
      const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.085;
      b6 = white * 0.115926;

      lpState += 0.42 * (pink - lpState);
      const hp = 0.945 * (hpPrevOut + lpState - hpPrevIn);
      hpPrevIn = lpState;
      hpPrevOut = hp;
      raw[i] = hp * 1.15;
    }
  } else if (type === 'brown-noise') {
    let last = 0;
    let lp = 0;
    for (let i = 0; i < len; i += 1) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;
      lp += 0.12 * (last * 2.1 - lp);
      raw[i] = lp;
    }
  } else {
    let last = 0;
    let lp = 0;
    for (let i = 0; i < len; i += 1) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;
      lp += 0.08 * (last * 2.0 - lp);
      raw[i] = lp * 0.85;
    }
    let idx = Math.floor(sampleRate * 0.35);
    while (idx < len - 600) {
      if (Math.random() < 0.55) {
        const popLen = 120 + Math.floor(Math.random() * 220);
        const amp = 0.25 + Math.random() * 0.42;
        for (let j = 0; j < popLen && idx + j < len; j += 1) {
          const env = Math.exp(-j / (popLen * 0.22));
          raw[idx + j] += (Math.random() * 2 - 1) * env * amp;
        }
      }
      idx += Math.floor(sampleRate * (0.18 + Math.random() * 0.55));
    }
  }

  return { samples: applyCircularCrossfade(raw, sampleRate), sampleRate };
}

function normalizeLandscapeId(sound: AmbientSound): 'off' | 'rain' | 'fireplace' | 'brown-noise' {
  if (sound === 'rain' || sound === 'fireplace' || sound === 'brown-noise') return sound;
  return 'off';
}

/**
 * Independent native HTML5 <audio loop playsInline> Landscape Soundscape Engine.
 * Handles only Soft Rain, Fireplace, and Library Hush — completely independent from
 * the Music Library player so soundscapes can play alone, over music, or under books.
 */
class AmbientAudioEngine {
  private audio: HTMLAudioElement | null = null;
  private rawSoundscapeCache = new Map<
    string,
    { samples: Float32Array; sampleRate: number }
  >();
  private wavUrlCache = new Map<string, string>();
  private currentType: 'off' | 'rain' | 'fireplace' | 'brown-noise' = 'off';
  private activeGainStep = 100;
  private volume = 0.2;
  private standalone = false;
  private isPlaying = false;
  private isLoading = false;
  private error: string | null = null;
  private listeners = new Set<StateListener>();
  private lockedVolumeDevice: boolean | null = null;
  private gainReloadTimer: number | null = null;

  private isVolumeLocked(): boolean {
    if (this.lockedVolumeDevice === null) {
      this.lockedVolumeDevice = detectLockedVolumeDevice();
    }
    return this.lockedVolumeDevice;
  }

  private ensureAudioElement(): HTMLAudioElement | null {
    if (typeof window === 'undefined' || typeof Audio === 'undefined') return null;
    if (this.audio) return this.audio;

    const el = new Audio();
    el.loop = true;
    el.preload = 'auto';
    el.setAttribute('playsinline', '');
    el.setAttribute('webkit-playsinline', '');
    this.applyElementVolume(el, this.volume);

    el.addEventListener('playing', () => {
      this.isPlaying = true;
      this.isLoading = false;
      this.error = null;
      this.emit();
    });

    el.addEventListener('pause', () => {
      this.isPlaying = false;
      this.isLoading = false;
      this.emit();
    });

    el.addEventListener('error', () => {
      if (this.currentType === 'off') return;
      this.isPlaying = false;
      this.isLoading = false;
      this.error = 'Could not play this soundscape right now.';
      this.emit();
    });

    this.audio = el;
    return el;
  }

  private applyElementVolume(el: HTMLAudioElement, vol: number): void {
    const clamped = Math.max(0, Math.min(1, vol));
    if (clamped <= 0) {
      el.muted = true;
      el.volume = 0;
    } else {
      el.muted = false;
      el.volume = this.isVolumeLocked() ? 1 : perceptualVolume(clamped);
    }
  }

  private getSourceUrl(
    sound: 'rain' | 'fireplace' | 'brown-noise',
    gainStep: number
  ): string {
    const effectiveGainStep = this.isVolumeLocked() ? gainStep : 100;
    const cacheKey = `${sound}:${effectiveGainStep}`;
    const cached = this.wavUrlCache.get(cacheKey);
    if (cached) return cached;

    let raw = this.rawSoundscapeCache.get(sound);
    if (!raw) {
      raw = generateSoundscapeSamples(sound);
      this.rawSoundscapeCache.set(sound, raw);
    }
    const linearGain =
      effectiveGainStep >= 100 ? 1 : perceptualVolume(effectiveGainStep / 100);
    const url = URL.createObjectURL(
      encodeMonoWavBlob(raw.samples, raw.sampleRate, linearGain)
    );
    this.wavUrlCache.set(cacheKey, url);
    return url;
  }

  public getState(): AmbientPlaybackState {
    return {
      isPlaying: this.isPlaying,
      isLoading: this.isLoading,
      standalone: this.standalone,
      sound: this.currentType,
      error: this.error,
    };
  }

  public subscribe(listener: StateListener): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    const snap = this.getState();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }

  public isStandalone(): boolean {
    return this.standalone && this.currentType !== 'off' && this.isPlaying;
  }

  public setVolume(vol: number): void {
    const next = Math.max(0, Math.min(1, vol));
    this.volume = next;
    const el = this.audio;
    if (!el) return;

    this.applyElementVolume(el, next);
    if (this.currentType === 'off') return;

    if (next <= 0) {
      if (this.gainReloadTimer !== null) {
        window.clearTimeout(this.gainReloadTimer);
        this.gainReloadTimer = null;
      }
      el.muted = true;
      el.volume = 0;
      return;
    }

    if (this.isVolumeLocked()) {
      const nextStep = quantizeGainStep(next);
      if (nextStep !== this.activeGainStep && nextStep > 0) {
        if (this.gainReloadTimer !== null) {
          window.clearTimeout(this.gainReloadTimer);
        }
        this.gainReloadTimer = window.setTimeout(() => {
          this.gainReloadTimer = null;
          if (this.currentType === 'off' || this.volume <= 0 || !this.audio) return;
          const prevTime = this.audio.currentTime || 0;
          const wasPlaying = !this.audio.paused || this.isPlaying;
          const nextSrc = this.getSourceUrl(this.currentType, nextStep);
          this.activeGainStep = nextStep;
          this.audio.src = nextSrc;
          this.audio.load();
          this.audio.addEventListener(
            'loadedmetadata',
            () => {
              if (!this.audio) return;
              if (prevTime > 0 && Number.isFinite(this.audio.duration)) {
                this.audio.currentTime = prevTime % Math.max(0.5, this.audio.duration);
              }
            },
            { once: true }
          );
          if (wasPlaying) {
            this.audio.play().catch(() => {});
          }
        }, 120);
      }
    }
  }

  public play(
    sound: AmbientSound,
    volume: number,
    options?: { standalone?: boolean }
  ): void {
    const cleanSound = normalizeLandscapeId(sound);
    this.volume = Math.max(0, Math.min(1, volume));
    if (options?.standalone !== undefined) {
      this.standalone = options.standalone;
    }

    if (cleanSound === 'off') {
      this.stop();
      return;
    }

    const el = this.ensureAudioElement();
    if (!el) return;

    const desiredStep = this.isVolumeLocked() ? quantizeGainStep(this.volume) || 100 : 100;
    const src = this.getSourceUrl(cleanSound, desiredStep);
    this.applyElementVolume(el, this.volume);

    if (
      this.currentType === cleanSound &&
      this.activeGainStep === desiredStep &&
      el.src === src
    ) {
      if (el.paused && this.volume > 0) {
        this.isLoading = true;
        this.error = null;
        this.emit();
        el.play().catch(() => {
          this.isLoading = false;
          this.emit();
        });
      }
      return;
    }

    this.currentType = cleanSound;
    this.activeGainStep = desiredStep;
    this.isLoading = true;
    this.error = null;
    this.emit();

    el.src = src;
    el.load();
    el.play().catch(() => {
      this.isLoading = false;
      this.emit();
    });
  }

  public toggleStandalone(sound: AmbientSound, volume: number): void {
    const cleanSound = normalizeLandscapeId(sound);
    if (cleanSound === 'off') {
      this.stop();
      return;
    }
    if (this.standalone && this.currentType === cleanSound && this.isPlaying) {
      this.stop();
      return;
    }
    this.play(cleanSound, volume, { standalone: true });
  }

  public stopFromBook(): void {
    if (this.standalone) return;
    this.stop();
  }

  public stop(): void {
    if (this.gainReloadTimer !== null) {
      window.clearTimeout(this.gainReloadTimer);
      this.gainReloadTimer = null;
    }
    this.standalone = false;
    this.currentType = 'off';
    this.isPlaying = false;
    this.isLoading = false;
    this.error = null;
    if (this.audio) {
      try {
        this.audio.pause();
        this.audio.currentTime = 0;
      } catch {
        // Ignore
      }
    }
    this.emit();
  }

  public startKeepAlive(): void {
    // No-op: native <audio loop playsInline> stays alive in background tabs.
  }

  public stopKeepAlive(): void {
    // No-op
  }
}

export const ambientEngine = new AmbientAudioEngine();

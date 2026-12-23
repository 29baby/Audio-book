import type { AmbientSound } from '../types/audiobook';

/**
 * Pure Web Audio API ambient soundscape generator (zero external assets, offline-ready).
 * Fully optimized for background playback across tab switches and hidden states.
 */
class AmbientAudioEngine {
  private ctx: AudioContext | null = null;
  private source: AudioBufferSourceNode | null = null;
  private crackleTimeoutId: number | null = null;
  private masterGain: GainNode | null = null;
  private currentType: AmbientSound = 'off';
  private volume = 0.22;
  private keepAliveOsc: OscillatorNode | null = null;
  private keepAliveGain: GainNode | null = null;

  constructor() {
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) {
          if (this.ctx && this.ctx.state === 'suspended') {
            this.ctx.resume().catch(() => {});
          }
        }
      });
    }
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private createNoiseBuffer(
    ctx: AudioContext,
    type: 'pink' | 'brown' | 'white',
    durationSec = 5
  ): AudioBuffer {
    const sampleRate = ctx.sampleRate;
    const length = sampleRate * durationSec;
    const buffer = ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);

    if (type === 'white') {
      for (let i = 0; i < length; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      return buffer;
    }

    if (type === 'pink') {
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.06;
        b6 = white * 0.115926;
      }
      return buffer;
    }

    // Brown noise
    let lastOut = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      data[i] = (lastOut + 0.02 * white) / 1.02;
      lastOut = data[i];
      data[i] *= 1.8;
    }
    return buffer;
  }

  public stop(): void {
    if (this.crackleTimeoutId !== null) {
      window.clearTimeout(this.crackleTimeoutId);
      this.crackleTimeoutId = null;
    }
    if (this.source) {
      try {
        this.source.stop();
        this.source.disconnect();
      } catch {
        // Already stopped
      }
      this.source = null;
    }
    if (this.masterGain) {
      try {
        this.masterGain.disconnect();
      } catch {
        // Ignore
      }
      this.masterGain = null;
    }
    this.stopKeepAlive();
    this.currentType = 'off';
  }

  public setVolume(vol: number): void {
    this.volume = Math.max(0, Math.min(1, vol));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(
        this.volume * 0.45,
        this.ctx.currentTime,
        0.08
      );
    }
  }

  public play(sound: AmbientSound, volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume));
    if (sound === 'off') {
      this.stop();
      return;
    }
    if (this.currentType === sound && this.source) {
      this.setVolume(volume);
      this.startKeepAlive();
      return;
    }

    this.stop();
    const ctx = this.ensureContext();
    if (!ctx) return;

    // Ensure keep-alive anchor runs so background audio thread stays active
    this.startKeepAlive();

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(this.volume * 0.45, ctx.currentTime + 0.45);
    gain.connect(ctx.destination);
    this.masterGain = gain;

    const source = ctx.createBufferSource();
    source.loop = true;

    if (sound === 'rain') {
      source.buffer = this.createNoiseBuffer(ctx, 'pink', 6);
      const lowpass = ctx.createBiquadFilter();
      lowpass.type = 'lowpass';
      lowpass.frequency.value = 1850;
      const highpass = ctx.createBiquadFilter();
      highpass.type = 'highpass';
      highpass.frequency.value = 220;
      source.connect(highpass);
      highpass.connect(lowpass);
      lowpass.connect(gain);
    } else if (sound === 'brown-noise') {
      source.buffer = this.createNoiseBuffer(ctx, 'brown', 6);
      const lowpass = ctx.createBiquadFilter();
      lowpass.type = 'lowpass';
      lowpass.frequency.value = 420;
      source.connect(lowpass);
      lowpass.connect(gain);
    } else {
      // Fireplace warmth: deep low rumble + realistic random crackles
      source.buffer = this.createNoiseBuffer(ctx, 'brown', 6);
      const lowpass = ctx.createBiquadFilter();
      lowpass.type = 'lowpass';
      lowpass.frequency.value = 260;
      source.connect(lowpass);
      lowpass.connect(gain);

      this.scheduleCrackle();
    }

    source.start();
    this.source = source;
    this.currentType = sound;
  }

  private scheduleCrackle(): void {
    if (this.currentType !== 'fireplace') return;
    const delay = 0.2 + Math.random() * 0.35;
    this.crackleTimeoutId = window.setTimeout(() => {
      if (this.currentType !== 'fireplace' || !this.ctx || !this.masterGain) return;
      if (Math.random() <= 0.42) {
        try {
          const popCtx = this.ctx;
          if (popCtx.state === 'suspended') {
            popCtx.resume().catch(() => {});
          }
          const osc = popCtx.createBufferSource();
          const len = Math.floor(popCtx.sampleRate * 0.012);
          const buf = popCtx.createBuffer(1, len, popCtx.sampleRate);
          const ch = buf.getChannelData(0);
          for (let i = 0; i < len; i++) {
            ch[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.22));
          }
          osc.buffer = buf;
          const popFilter = popCtx.createBiquadFilter();
          popFilter.type = 'bandpass';
          popFilter.frequency.value = 1700 + Math.random() * 2300;
          const popGain = popCtx.createGain();
          popGain.gain.value = 0.26 * (0.35 + Math.random() * 0.65);
          osc.connect(popFilter);
          popFilter.connect(popGain);
          popGain.connect(this.masterGain);
          osc.start();
        } catch {
          // Ignore
        }
      }
      this.scheduleCrackle();
    }, delay * 1000);
  }

  /** Nearly silent Web Audio anchor that keeps the audio thread active during background tab or multi-hour narration. */
  public startKeepAlive(): void {
    const ctx = this.ensureContext();
    if (!ctx || this.keepAliveOsc) return;
    try {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = 180;
      gain.gain.value = 0.00001;
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      this.keepAliveOsc = osc;
      this.keepAliveGain = gain;
    } catch {
      // Ignore if blocked by autoplay policy
    }
  }

  public stopKeepAlive(): void {
    if (this.keepAliveOsc) {
      try {
        this.keepAliveOsc.stop();
        this.keepAliveOsc.disconnect();
      } catch {
        // Ignore
      }
      this.keepAliveOsc = null;
    }
    if (this.keepAliveGain) {
      try {
        this.keepAliveGain.disconnect();
      } catch {
        // Ignore
      }
      this.keepAliveGain = null;
    }
  }
}

export const ambientEngine = new AmbientAudioEngine();

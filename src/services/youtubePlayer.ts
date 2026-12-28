export type YouTubePlaybackStatus =
  | 'idle'
  | 'loading'
  | 'playing'
  | 'paused'
  | 'ended'
  | 'error';

export interface YouTubePlayerCallbacks {
  onStatusChange?: (status: YouTubePlaybackStatus, errorMessage?: string) => void;
  onTimeUpdate?: (currentTime: number, duration: number) => void;
}

interface YTPlayerInstance {
  loadVideoById: (options: { videoId: string; startSeconds?: number } | string) => void;
  cueVideoById: (options: { videoId: string; startSeconds?: number } | string) => void;
  playVideo: () => void;
  pauseVideo: () => void;
  stopVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  setVolume: (volume: number) => void;
  mute: () => void;
  unMute: () => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  getPlayerState: () => number;
  destroy: () => void;
}

interface YTNamespace {
  Player: new (
    element: HTMLElement | string,
    options: {
      width?: string | number;
      height?: string | number;
      videoId?: string;
      host?: string;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: () => void;
        onStateChange?: (event: { data: number }) => void;
        onError?: (event: { data: number }) => void;
      };
    }
  ) => YTPlayerInstance;
  PlayerState?: {
    UNSTARTED: number;
    ENDED: number;
    PLAYING: number;
    PAUSED: number;
    BUFFERING: number;
    CUED: number;
  };
}

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

const HOST_ID = 'folio-yt-player-host';
const MOUNT_ID = 'folio-yt-player-mount';

const ERROR_MESSAGES: Record<number, string> = {
  2: 'Invalid YouTube video ID.',
  5: 'YouTube player could not play this video in the browser.',
  100: 'This YouTube video is unavailable or has been removed.',
  101: 'This YouTube video cannot be embedded in external players.',
  150: 'This YouTube video cannot be embedded in external players.',
};

class YouTubePlayerController {
  private apiPromise: Promise<YTNamespace> | null = null;
  private player: YTPlayerInstance | null = null;
  private playerReady = false;
  private initPromise: Promise<YTPlayerInstance> | null = null;
  private hostEl: HTMLDivElement | null = null;
  private callbacks: YouTubePlayerCallbacks = {};
  private pollTimer: number | null = null;
  private currentVideoId: string | null = null;
  private pendingVolume = 70;
  private pendingStartSeconds = 0;
  private pendingAutoPlay = false;

  public setCallbacks(callbacks: YouTubePlayerCallbacks): void {
    this.callbacks = callbacks;
  }

  public getCurrentVideoId(): string | null {
    return this.currentVideoId;
  }

  private ensureHostElement(): HTMLDivElement {
    if (this.hostEl && document.body.contains(this.hostEl)) {
      return this.hostEl;
    }
    const existing = document.getElementById(HOST_ID) as HTMLDivElement | null;
    if (existing) {
      this.hostEl = existing;
      this.applyHostStyle();
      return existing;
    }

    const host = document.createElement('div');
    host.id = HOST_ID;
    host.setAttribute('aria-hidden', 'true');

    const mountWrap = document.createElement('div');
    mountWrap.style.position = 'relative';
    mountWrap.style.width = '100%';
    mountWrap.style.aspectRatio = '16 / 9';

    const mount = document.createElement('div');
    mount.id = MOUNT_ID;
    mount.style.width = '100%';
    mount.style.height = '100%';

    mountWrap.appendChild(mount);
    host.appendChild(mountWrap);
    document.body.appendChild(host);

    this.hostEl = host;
    this.applyHostStyle();
    return host;
  }

  private applyHostStyle(): void {
    const host = this.hostEl;
    if (!host) return;
    // Permanently hidden audio-only host (>=240x135 so browsers keep YouTube audio active across tabs)
    host.style.position = 'fixed';
    host.style.right = '0px';
    host.style.bottom = '0px';
    host.style.width = '240px';
    host.style.height = '135px';
    host.style.overflow = 'hidden';
    host.style.opacity = '0.001';
    host.style.pointerEvents = 'none';
    host.style.zIndex = '-1';
    host.style.background = 'transparent';
    host.style.border = 'none';
    host.style.boxShadow = 'none';
  }

  private loadApi(): Promise<YTNamespace> {
    if (typeof window === 'undefined') {
      return Promise.reject(new Error('YouTube player requires a browser environment.'));
    }
    if (window.YT && typeof window.YT.Player === 'function') {
      return Promise.resolve(window.YT);
    }
    if (this.apiPromise) return this.apiPromise;

    this.apiPromise = new Promise<YTNamespace>((resolve, reject) => {
      const prevReady = window.onYouTubeIframeAPIReady;
      const timeoutId = window.setTimeout(() => {
        this.apiPromise = null;
        reject(new Error('YouTube player API timed out while loading.'));
      }, 15_000);

      window.onYouTubeIframeAPIReady = () => {
        window.clearTimeout(timeoutId);
        if (typeof prevReady === 'function') {
          try {
            prevReady();
          } catch {
            // ignore upstream listener errors
          }
        }
        if (window.YT && typeof window.YT.Player === 'function') {
          resolve(window.YT);
        } else {
          this.apiPromise = null;
          reject(new Error('YouTube player API failed to initialize.'));
        }
      };

      const existingScript = document.querySelector(
        'script[src="https://www.youtube.com/iframe_api"]'
      );
      if (!existingScript) {
        const script = document.createElement('script');
        script.src = 'https://www.youtube.com/iframe_api';
        script.async = true;
        script.onerror = () => {
          window.clearTimeout(timeoutId);
          this.apiPromise = null;
          reject(new Error('Could not load YouTube IFrame Player API.'));
        };
        document.head.appendChild(script);
      }
    });

    return this.apiPromise;
  }

  private ensurePlayer(): Promise<YTPlayerInstance> {
    if (this.player && this.playerReady) {
      return Promise.resolve(this.player);
    }
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      const YT = await this.loadApi();
      this.ensureHostElement();
      const mount = document.getElementById(MOUNT_ID);
      if (!mount) {
        throw new Error('Could not mount YouTube player container.');
      }

      return new Promise<YTPlayerInstance>((resolve, reject) => {
        let settled = false;
        const timeoutId = window.setTimeout(() => {
          if (!settled) {
            settled = true;
            this.initPromise = null;
            reject(new Error('YouTube player took too long to become ready.'));
          }
        }, 15_000);

        const instance = new YT.Player(mount, {
          width: '100%',
          height: '100%',
          videoId: this.currentVideoId ?? undefined,
          playerVars: {
            autoplay: 0,
            controls: 1,
            rel: 0,
            modestbranding: 1,
            playsinline: 1,
            iv_load_policy: 3,
            origin: window.location.origin,
          },
          events: {
            onReady: () => {
              window.clearTimeout(timeoutId);
              this.player = instance;
              this.playerReady = true;
              try {
                instance.setVolume(this.pendingVolume);
                if (this.pendingVolume > 0) instance.unMute();
              } catch {
                // ignore
              }
              // Keep iframe sized cleanly inside its wrapper
              const iframe = document.querySelector(`#${MOUNT_ID}`) as HTMLIFrameElement | null;
              if (iframe) {
                iframe.style.width = '100%';
                iframe.style.height = '100%';
                iframe.style.border = '0';
                iframe.allow = 'autoplay; encrypted-media; picture-in-picture';
              }
              if (this.currentVideoId && this.pendingAutoPlay) {
                try {
                  instance.loadVideoById({
                    videoId: this.currentVideoId,
                    startSeconds: this.pendingStartSeconds,
                  });
                } catch {
                  // ignore
                }
              }
              if (!settled) {
                settled = true;
                resolve(instance);
              }
            },
            onStateChange: (event) => {
              const s = event.data;
              // -1 unstarted, 0 ended, 1 playing, 2 paused, 3 buffering, 5 cued
              if (s === 1) {
                this.startPolling();
                this.callbacks.onStatusChange?.('playing');
                this.emitTimeNow();
              } else if (s === 2) {
                this.stopPolling();
                this.emitTimeNow();
                this.callbacks.onStatusChange?.('paused');
              } else if (s === 3) {
                this.callbacks.onStatusChange?.('loading');
              } else if (s === 0) {
                this.stopPolling();
                this.emitTimeNow();
                this.callbacks.onStatusChange?.('ended');
              }
            },
            onError: (event) => {
              this.stopPolling();
              const msg = ERROR_MESSAGES[event.data] ?? 'Unable to play this YouTube track.';
              this.callbacks.onStatusChange?.('error', msg);
            },
          },
        });
      });
    })();

    return this.initPromise;
  }

  private emitTimeNow(): void {
    if (!this.player || !this.playerReady) return;
    try {
      const ct = Number(this.player.getCurrentTime?.() ?? 0);
      const dur = Number(this.player.getDuration?.() ?? 0);
      this.callbacks.onTimeUpdate?.(
        Number.isFinite(ct) && ct >= 0 ? ct : 0,
        Number.isFinite(dur) && dur >= 0 ? dur : 0
      );
    } catch {
      // ignore
    }
  }

  private startPolling(): void {
    this.stopPolling();
    this.pollTimer = window.setInterval(() => {
      this.emitTimeNow();
    }, 250);
  }

  private stopPolling(): void {
    if (this.pollTimer !== null) {
      window.clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  public async loadAndPlay(
    videoId: string,
    options?: { startSeconds?: number; title?: string; artist?: string; volume?: number }
  ): Promise<void> {
    this.currentVideoId = videoId;
    this.pendingStartSeconds = Math.max(0, options?.startSeconds ?? 0);
    this.pendingAutoPlay = true;
    if (typeof options?.volume === 'number') {
      this.pendingVolume = Math.round(Math.max(0, Math.min(1, options.volume)) * 100);
    }
    this.applyHostStyle();
    this.callbacks.onStatusChange?.('loading');

    try {
      const player = await this.ensurePlayer();
      // Abort if another track was requested while initializing
      if (this.currentVideoId !== videoId) return;
      player.setVolume(this.pendingVolume);
      if (this.pendingVolume > 0) player.unMute();
      player.loadVideoById({
        videoId,
        startSeconds: this.pendingStartSeconds,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to load YouTube player.';
      this.callbacks.onStatusChange?.('error', message);
    }
  }

  public play(): void {
    this.pendingAutoPlay = true;
    if (!this.player || !this.playerReady) {
      if (this.currentVideoId) {
        void this.loadAndPlay(this.currentVideoId, {
          startSeconds: this.pendingStartSeconds,
          volume: this.pendingVolume / 100,
        });
      }
      return;
    }
    try {
      this.player.setVolume(this.pendingVolume);
      if (this.pendingVolume > 0) this.player.unMute();
      this.player.playVideo();
    } catch {
      // ignore
    }
  }

  public pause(): void {
    this.pendingAutoPlay = false;
    this.stopPolling();
    if (!this.player || !this.playerReady) return;
    try {
      this.player.pauseVideo();
    } catch {
      // ignore
    }
  }

  public stop(): void {
    this.pendingAutoPlay = false;
    this.currentVideoId = null;
    this.stopPolling();
    this.applyHostStyle();
    if (!this.player || !this.playerReady) return;
    try {
      this.player.stopVideo();
    } catch {
      // ignore
    }
  }

  public seekTo(seconds: number): void {
    const clamped = Math.max(0, seconds);
    this.pendingStartSeconds = clamped;
    if (!this.player || !this.playerReady) return;
    try {
      this.player.seekTo(clamped, true);
      this.emitTimeNow();
    } catch {
      // ignore
    }
  }

  public setVolume(normalizedVolume: number): void {
    const pct = Math.round(Math.max(0, Math.min(1, normalizedVolume)) * 100);
    this.pendingVolume = pct;
    if (!this.player || !this.playerReady) return;
    try {
      this.player.setVolume(pct);
      if (pct <= 0) {
        this.player.mute();
      } else {
        this.player.unMute();
      }
    } catch {
      // ignore
    }
  }

  public getCurrentTime(): number {
    if (!this.player || !this.playerReady) return 0;
    try {
      const t = Number(this.player.getCurrentTime?.() ?? 0);
      return Number.isFinite(t) && t >= 0 ? t : 0;
    } catch {
      return 0;
    }
  }

  public getDuration(): number {
    if (!this.player || !this.playerReady) return 0;
    try {
      const d = Number(this.player.getDuration?.() ?? 0);
      return Number.isFinite(d) && d >= 0 ? d : 0;
    } catch {
      return 0;
    }
  }
}

export const youtubePlayer = new YouTubePlayerController();

import { useCallback, useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

const DISMISS_SESSION_KEY = 'folio_pwa_prompt_dismissed_v1';

interface StoreState {
  deferredPrompt: BeforeInstallPromptEvent | null;
  isInstalled: boolean;
  isIOS: boolean;
  popupOpen: boolean;
  dismissedThisSession: boolean;
}

function detectStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

function detectIOS(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent.toLowerCase();
  return (
    /iphone|ipad|ipod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

function readDismissed(): boolean {
  try {
    return window.sessionStorage.getItem(DISMISS_SESSION_KEY) === '1';
  } catch {
    return false;
  }
}

function writeDismissed(): void {
  try {
    window.sessionStorage.setItem(DISMISS_SESSION_KEY, '1');
  } catch {
    // ignore storage quota errors
  }
}

const initialDismissed = readDismissed();
const initialInstalled = detectStandalone();
const initialIOS = detectIOS();

let store: StoreState = {
  deferredPrompt: null,
  isInstalled: initialInstalled,
  isIOS: initialIOS,
  popupOpen: !initialInstalled && !initialDismissed && initialIOS,
  dismissedThisSession: initialDismissed,
};

const listeners = new Set<(next: StoreState) => void>();

function emit(patch: Partial<StoreState>) {
  store = { ...store, ...patch };
  for (const listener of listeners) {
    listener(store);
  }
}

let listenersAttached = false;

function ensureGlobalListeners() {
  if (listenersAttached || typeof window === 'undefined') return;
  listenersAttached = true;

  const standaloneQuery = window.matchMedia('(display-mode: standalone)');
  const syncStandalone = () => {
    const installed = detectStandalone();
    if (installed !== store.isInstalled) {
      emit({
        isInstalled: installed,
        popupOpen: installed ? false : store.popupOpen,
      });
    }
  };

  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    const promptEvent = e as BeforeInstallPromptEvent;
    emit({
      deferredPrompt: promptEvent,
      popupOpen: !store.isInstalled && !store.dismissedThisSession,
    });
  });

  window.addEventListener('appinstalled', () => {
    emit({
      isInstalled: true,
      deferredPrompt: null,
      popupOpen: false,
    });
  });

  standaloneQuery.addEventListener?.('change', syncStandalone);
}

ensureGlobalListeners();

export function usePWAInstall() {
  const [state, setState] = useState<StoreState>(() => store);

  useEffect(() => {
    ensureGlobalListeners();
    setState(store);
    listeners.add(setState);
    return () => {
      listeners.delete(setState);
    };
  }, []);

  const install = useCallback(async (): Promise<'accepted' | 'dismissed' | 'unavailable'> => {
    const promptEvent = store.deferredPrompt;
    if (!promptEvent) {
      emit({ popupOpen: true });
      return 'unavailable';
    }
    await promptEvent.prompt();
    const { outcome } = await promptEvent.userChoice;
    if (outcome === 'accepted') {
      emit({
        isInstalled: true,
        deferredPrompt: null,
        popupOpen: false,
      });
      return 'accepted';
    }
    writeDismissed();
    emit({
      deferredPrompt: null,
      dismissedThisSession: true,
      popupOpen: false,
    });
    return 'dismissed';
  }, []);

  const openPopup = useCallback(() => {
    emit({ popupOpen: true });
  }, []);

  const dismissPopup = useCallback(() => {
    writeDismissed();
    emit({
      popupOpen: false,
      dismissedThisSession: true,
    });
  }, []);

  return {
    isInstallable: Boolean(state.deferredPrompt),
    isInstalled: state.isInstalled,
    isIOS: state.isIOS,
    popupOpen: state.popupOpen,
    install,
    openPopup,
    dismissPopup,
  };
}

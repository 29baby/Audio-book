import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { ErrorBoundary } from './components/ErrorBoundary';
import App from './App.tsx';
import './index.css';

if (typeof window !== 'undefined') {
  (window as unknown as { __folioAppBooted?: boolean }).__folioAppBooted = true;
  const CHUNK_RELOAD_KEY = 'folio.chunkReloadAt.v1';

  const recoverFromStaleBundle = async () => {
    try {
      const lastAt = Number(window.sessionStorage.getItem(CHUNK_RELOAD_KEY) || 0);
      if (Date.now() - lastAt < 15_000) return;
      window.sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
    } catch {
      // Ignore storage errors
    }

    if ('serviceWorker' in navigator) {
      try {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.update().catch(() => false)));
      } catch {
        // Ignore SW update errors
      }
    }

    if ('caches' in window) {
      try {
        const keys = await window.caches.keys();
        await Promise.all(
          keys
            .filter((k) => k.includes('html') || k.includes('workbox-precache'))
            .map((k) => window.caches.delete(k))
        );
      } catch {
        // Ignore cache cleanup errors
      }
    }

    window.location.reload();
  };

  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    void recoverFromStaleBundle();
  });

  if ('serviceWorker' in navigator) {
    registerSW({
      immediate: true,
      onRegisteredSW(_swUrl, registration) {
        if (!registration) return;
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') {
            void registration.update().catch(() => {});
          }
        });
      },
    });
  }
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);

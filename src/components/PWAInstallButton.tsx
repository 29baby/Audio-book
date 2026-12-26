import { useState } from 'react';
import { Loader2, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallPromptProps {
  splashVisible?: boolean;
  onInstalled?: () => void;
}

export function PWAInstallPrompt({
  splashVisible = false,
  onInstalled,
}: PWAInstallPromptProps) {
  const { isInstallable, isInstalled, isIOS, popupOpen, install, dismissPopup } =
    usePWAInstall();
  const [installing, setInstalling] = useState(false);

  if (splashVisible || isInstalled || !popupOpen) {
    return null;
  }

  const handleInstallClick = async () => {
    setInstalling(true);
    try {
      const outcome = await install();
      if (outcome === 'accepted') {
        onInstalled?.();
      }
    } finally {
      setInstalling(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="false"
      aria-labelledby="folio-install-popup-title"
      className="fixed right-4 bottom-20 left-4 z-50 sm:left-auto sm:bottom-6 sm:right-6 sm:w-[360px]"
    >
      <div className="folio-card rounded-2xl bg-[#fcfbf8] p-4 sm:p-5 text-[#121614] shadow-xl dark:bg-[#191e1b] dark:text-[#eae7e0]">
        <div className="flex items-start gap-3.5">
          <img
            src="/pwa-192x192.png"
            alt="Folio app icon"
            className="h-12 w-12 shrink-0 rounded-xl border border-[#cfc9bb] bg-[#001023] object-cover dark:border-[#2c322e]"
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-start justify-between gap-2">
              <h3
                id="folio-install-popup-title"
                className="font-display text-base font-semibold leading-snug text-[#121614] dark:text-[#eae7e0]"
              >
                Install Folio App
              </h3>
              <button
                type="button"
                onClick={dismissPopup}
                aria-label="Dismiss install message"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[#59635b] hover:bg-[#ece6d9] dark:text-[#9ca59e] dark:hover:bg-[#242a26] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {isInstallable ? (
              <p className="mt-1 text-xs sm:text-sm leading-relaxed text-[#49524b] dark:text-[#a4aba5]">
                Install Folio on your device for full-screen listening, quick launch, and offline playback.
              </p>
            ) : isIOS ? (
              <p className="mt-1 text-xs sm:text-sm leading-relaxed text-[#49524b] dark:text-[#a4aba5]">
                Tap{' '}
                <span className="inline-flex items-center gap-1 font-semibold text-[#121614] dark:text-[#eae7e0]">
                  Share <Share className="inline h-3.5 w-3.5" />
                </span>{' '}
                in Safari, then choose <strong>Add to Home Screen</strong>.
              </p>
            ) : (
              <p className="mt-1 text-xs sm:text-sm leading-relaxed text-[#49524b] dark:text-[#a4aba5]">
                Open Folio in your browser tab and select <strong>Install App</strong> from the browser bar or menu.
              </p>
            )}
          </div>
        </div>

        <div className="mt-3.5 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={dismissPopup}
            className="folio-btn rounded-xl bg-[#f1ede4] px-3.5 py-2 text-xs font-semibold text-[#49524b] hover:bg-[#e6e0d3] dark:bg-[#232925] dark:text-[#a4aba5] dark:hover:bg-[#2c332e] cursor-pointer"
          >
            Not now
          </button>

          {isInstallable && (
            <button
              type="button"
              disabled={installing}
              onClick={() => void handleInstallClick()}
              className="folio-btn inline-flex items-center gap-1.5 rounded-xl border-transparent bg-[#1a3b2b] px-4 py-2 text-xs font-semibold text-[#fcfbf8] hover:bg-[#122a1e] disabled:opacity-65 dark:bg-[#b8cfc0] dark:text-[#141f19] dark:hover:bg-[#a6c2af] cursor-pointer"
            >
              {installing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{installing ? 'Installing...' : 'Install App'}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

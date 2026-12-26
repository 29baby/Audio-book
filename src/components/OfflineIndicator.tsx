import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();

  if (isOnline) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="folio-card-sm fixed bottom-20 left-4 z-50 md:bottom-5 flex items-center gap-2 rounded-xl bg-[#fcfbf8] px-3.5 py-2 text-xs font-semibold text-[#7a4b12] dark:bg-[#1c221e] dark:text-[#e6c280]"
    >
      <WifiOff className="h-3.5 w-3.5 shrink-0" strokeWidth={2.3} />
      <span>Offline Mode — Cached &amp; downloaded media available</span>
    </div>
  );
}

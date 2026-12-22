import { Bookmark, Headphones, Library, Sliders } from 'lucide-react';
import type { AppView } from '../types/audiobook';

interface MobileNavProps {
  activeView: AppView;
  onNavigate: (view: AppView) => void;
}

const ITEMS: { id: AppView; label: string; icon: typeof Library }[] = [
  { id: 'library', label: 'Library', icon: Library },
  { id: 'player', label: 'Player', icon: Headphones },
  { id: 'voices', label: 'Voices', icon: Sliders },
  { id: 'bookmarks', label: 'Notes', icon: Bookmark },
];

export function MobileNav({ activeView, onNavigate }: MobileNavProps) {
  return (
    <nav
      aria-label="Mobile navigation"
      className="fixed right-0 bottom-0 left-0 z-40 grid h-16 grid-cols-4 border-t-2 border-[#141518] bg-[#faf9f5] md:hidden dark:border-[#e7e5df] dark:bg-[#0f1116]"
    >
      {ITEMS.map(({ id, label, icon: Icon }) => {
        const isActive = activeView === id;
        return (
          <button
            key={id}
            type="button"
            onClick={() => onNavigate(id)}
            className={`flex flex-col items-center justify-center gap-1 text-[11px] font-bold transition-colors cursor-pointer ${
              isActive
                ? 'bg-[#f59e0b]/25 text-[#141518] dark:bg-[#fbbf24]/20 dark:text-[#fbbf24]'
                : 'text-stone-600 dark:text-stone-400'
            }`}
          >
            <Icon className="h-5 w-5" strokeWidth={isActive ? 2.5 : 2} />
            <span>{label}</span>
          </button>
        );
      })}
    </nav>
  );
}

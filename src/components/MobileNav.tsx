import { Bookmark, Headphones, Library, Sliders, User } from 'lucide-react';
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
  { id: 'profile', label: 'Profile', icon: User },
];

export function MobileNav({ activeView, onNavigate }: MobileNavProps) {
  return (
    <nav
      aria-label="Mobile navigation"
      className="fixed right-0 bottom-0 left-0 z-40 grid h-16 grid-cols-5 border-t border-[#e0dbd1] bg-[#f6f4ef]/95 backdrop-blur-sm md:hidden dark:border-[#2c322e] dark:bg-[#141715]/95"
    >
      {ITEMS.map(({ id, label, icon: Icon }) => {
        const isActive = activeView === id;
        return (
          <button
            key={id}
            type="button"
            onClick={() => onNavigate(id)}
            className={`flex flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors cursor-pointer ${
              isActive
                ? 'bg-[#e8eee9] text-[#254636] font-semibold dark:bg-[#1f2b24] dark:text-[#b8cfc0]'
                : 'text-[#666d67] dark:text-[#969e97]'
            }`}
          >
            <Icon className="h-5 w-5" strokeWidth={isActive ? 2.25 : 1.75} />
            <span>{label}</span>
          </button>
        );
      })}
    </nav>
  );
}

import { Bookmark, BookOpen, Headphones, Library, Music2, Sliders, User } from 'lucide-react';
import type { AppView } from '../types/audiobook';

interface MobileNavProps {
  activeView: AppView;
  onNavigate: (view: AppView) => void;
}

const ITEMS: { id: AppView; label: string; icon: typeof Library }[] = [
  { id: 'library', label: 'Library', icon: Library },
  { id: 'music', label: 'Music', icon: Music2 },
  { id: 'reader', label: 'Read', icon: BookOpen },
  { id: 'player', label: 'Player', icon: Headphones },
  { id: 'voices', label: 'Voices', icon: Sliders },
  { id: 'bookmarks', label: 'Notes', icon: Bookmark },
  { id: 'profile', label: 'Profile', icon: User },
];

export function MobileNav({ activeView, onNavigate }: MobileNavProps) {
  return (
    <nav
      aria-label="Mobile navigation"
      className="fixed right-0 bottom-0 left-0 z-40 grid h-[62px] grid-cols-7 border-t border-[#bfb8a8] bg-[#f8f6f1]/95 backdrop-blur-sm md:hidden dark:border-[#2c322e] dark:bg-[#141715]/95"
    >
      {ITEMS.map(({ id, label, icon: Icon }) => {
        const isActive = activeView === id;
        return (
          <button
            key={id}
            type="button"
            onClick={() => onNavigate(id)}
            className={`relative flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold transition-colors cursor-pointer ${
              isActive
                ? 'bg-[#dce8df] text-[#163626] font-bold dark:bg-[#1f2b24] dark:text-[#b8cfc0]'
                : 'text-[#4c544e] dark:text-[#969e97]'
            }`}
          >
            {isActive && (
              <span
                aria-hidden="true"
                className="absolute top-0 right-1.5 left-1.5 h-[2.5px] rounded-b-full bg-[#1a3b2b] dark:bg-[#b8cfc0]"
              />
            )}
            <Icon className="h-[19px] w-[19px]" strokeWidth={isActive ? 2.5 : 2.1} />
            <span className="whitespace-nowrap">{label}</span>
          </button>
        );
      })}
    </nav>
  );
}

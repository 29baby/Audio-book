import type { AppView } from '../types/audiobook';

interface HeaderProps {
  activeView: AppView;
  onNavigate: (view: AppView) => void;
  onOpenImport: () => void;
}

const NAV_ITEMS: { id: AppView; label: string }[] = [
  { id: 'library', label: 'Library' },
  { id: 'player', label: 'Player' },
  { id: 'voices', label: 'Voice & Audio' },
  { id: 'bookmarks', label: 'Bookmarks' },
];

export function Header({ activeView, onNavigate, onOpenImport }: HeaderProps) {
  return (
    <header className="sticky top-0 z-30 border-b-2 border-[#141518] bg-[#faf9f5] dark:border-[#e7e5df] dark:bg-[#0f1116]">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-8 px-4 sm:px-8">
        {/* Zone 1: Wordmark */}
        <button
          type="button"
          onClick={() => onNavigate('library')}
          className="font-display text-2xl font-bold tracking-tight text-[#141518] dark:text-[#f3f2ed] whitespace-nowrap shrink-0 cursor-pointer"
        >
          Folio
        </button>

        {/* Zone 2: Clean desktop nav links */}
        <nav
          aria-label="Primary navigation"
          className="hidden md:flex items-center gap-7 text-sm font-semibold"
        >
          {NAV_ITEMS.map((item) => {
            const isActive = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.id)}
                className={`relative py-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  isActive
                    ? 'text-[#1d4ed8] dark:text-[#60a5fa]'
                    : 'text-stone-700 hover:text-[#141518] dark:text-stone-300 dark:hover:text-white'
                }`}
              >
                {item.label}
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute right-0 -bottom-[2px] left-0 h-[3px] bg-[#1d4ed8] dark:bg-[#60a5fa]"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Single primary action */}
        <button
          type="button"
          onClick={onOpenImport}
          className="folio-btn rounded-lg bg-[#1d4ed8] px-4 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-[#1e40af] dark:bg-[#fbbf24] dark:text-[#141518] dark:hover:bg-[#f59e0b] whitespace-nowrap shrink-0 cursor-pointer min-h-[40px]"
        >
          Import
        </button>
      </div>
    </header>
  );
}

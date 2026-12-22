import type { AppView } from '../types/audiobook';

interface HeaderProps {
  activeView: AppView;
  profileLabel: string;
  onNavigate: (view: AppView) => void;
  onOpenImport: () => void;
}

export function Header({
  activeView,
  profileLabel,
  onNavigate,
  onOpenImport,
}: HeaderProps) {
  const navItems: { id: AppView; label: string }[] = [
    { id: 'library', label: 'Library' },
    { id: 'player', label: 'Player' },
    { id: 'voices', label: 'Voice & Audio' },
    { id: 'bookmarks', label: 'Bookmarks' },
    { id: 'profile', label: profileLabel },
  ];

  return (
    <header className="sticky top-0 z-30 border-b border-[#e0dbd1] bg-[#f6f4ef]/95 backdrop-blur-sm dark:border-[#2c322e] dark:bg-[#141715]/95">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-8 px-4 sm:px-8">
        {/* Zone 1: Wordmark */}
        <button
          type="button"
          onClick={() => onNavigate('library')}
          className="font-display text-2xl font-semibold tracking-tight text-[#1f2421] dark:text-[#eae7e0] whitespace-nowrap shrink-0 cursor-pointer"
        >
          Folio
        </button>

        {/* Zone 2: Clean desktop nav links */}
        <nav
          aria-label="Primary navigation"
          className="hidden md:flex items-center gap-7 text-sm font-medium"
        >
          {navItems.map((item) => {
            const isActive = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.id)}
                className={`relative py-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  isActive
                    ? 'text-[#254636] font-semibold dark:text-[#b8cfc0]'
                    : 'text-[#5e655f] hover:text-[#1f2421] dark:text-[#a4aba5] dark:hover:text-[#eae7e0]'
                }`}
              >
                {item.label}
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute right-0 -bottom-[2px] left-0 h-[2px] rounded-full bg-[#254636] dark:bg-[#b8cfc0]"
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
          className="folio-btn rounded-lg border-transparent bg-[#254636] px-4 py-2 text-xs sm:text-sm font-semibold text-[#f6f4ef] hover:bg-[#1b3529] dark:border-transparent dark:bg-[#b8cfc0] dark:text-[#141f19] dark:hover:bg-[#a6c2af] whitespace-nowrap shrink-0 cursor-pointer min-h-[40px]"
        >
          Import
        </button>
      </div>
    </header>
  );
}

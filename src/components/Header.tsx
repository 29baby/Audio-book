import { Moon, Plus, Sparkles, Sun } from 'lucide-react';
import type { AppView } from '../types/audiobook';

interface HeaderProps {
  activeView: AppView;
  profileLabel: string;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  companionVisible?: boolean;
  onToggleCompanion?: () => void;
  onNavigate: (view: AppView) => void;
  onOpenImport: () => void;
}

export function Header({
  activeView,
  profileLabel,
  theme,
  onToggleTheme,
  companionVisible = false,
  onToggleCompanion,
  onNavigate,
  onOpenImport,
}: HeaderProps) {
  const navItems: { id: AppView; label: string }[] = [
    { id: 'library', label: 'Library' },
    { id: 'player', label: 'Player' },
    { id: 'bookmarks', label: 'Bookmarks' },
    { id: 'voices', label: 'Voice & Audio' },
    { id: 'profile', label: profileLabel },
  ];

  const renderNavButton = (item: { id: AppView; label: string }) => {
    const isActive = activeView === item.id;
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => onNavigate(item.id)}
        className={`relative py-2 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
          isActive
            ? 'text-[#1a3b2b] font-bold dark:text-[#b8cfc0]'
            : 'text-[#49524b] hover:text-[#121614] dark:text-[#a4aba5] dark:hover:text-[#eae7e0]'
        }`}
      >
        {item.label}
        {isActive && (
          <span
            aria-hidden="true"
            className="absolute right-0 -bottom-[2px] left-0 h-[2.5px] rounded-full bg-[#1a3b2b] dark:bg-[#b8cfc0]"
          />
        )}
      </button>
    );
  };

  return (
    <header className="sticky top-0 z-30 border-b border-[#bfb8a8] bg-[#f8f6f1]/95 backdrop-blur-sm dark:border-[#2c322e] dark:bg-[#141715]/95">
      <div className="mx-auto flex h-[60px] sm:h-[74px] max-w-6xl items-center justify-between gap-3 sm:gap-4 px-3 sm:px-8">
        {/* Brand Emblem */}
        <button
          type="button"
          onClick={() => onNavigate('library')}
          className="flex shrink-0 items-center cursor-pointer group"
          aria-label="Go to Library"
        >
          <div className="h-[44px] w-[44px] sm:h-[56px] sm:w-[56px] overflow-hidden rounded-full border border-[#b8b1a3] dark:border-[#3b2e24] shadow-sm flex items-center justify-center bg-[#141715] shrink-0">
            <img
              src="/assets/aistudio/C8DB4837-A590-41F2-BD30-307517352786_a648aa8c.png"
              alt="Library home"
              className="h-full w-full object-cover scale-[2.4]"
            />
          </div>
        </button>

        {/* Primary Single-Row Navigation */}
        <nav
          aria-label="Primary navigation"
          className="hidden md:flex items-center justify-center gap-6 lg:gap-8 text-sm lg:text-[15px] font-semibold"
        >
          {navItems.map(renderNavButton)}
        </nav>

        {/* Actions: Companion + Theme + Primary Import */}
        <div className="flex items-center gap-2 shrink-0">
          {onToggleCompanion && (
            <button
              type="button"
              onClick={onToggleCompanion}
              aria-label={companionVisible ? 'Turn off room companion' : 'Turn on room companion'}
              aria-pressed={companionVisible}
              title={companionVisible ? 'Companion On' : 'Companion Off'}
              className={`flex h-10 w-10 sm:h-11 sm:w-11 items-center justify-center rounded-xl border cursor-pointer shrink-0 transition-colors ${
                companionVisible
                  ? 'border-[#1a3b2b]/50 bg-[#1a3b2b]/12 text-[#1a3b2b] hover:bg-[#1a3b2b]/18 dark:border-[#9fe5e2]/50 dark:bg-[#9fe5e2]/16 dark:text-[#b8e9e6] dark:hover:bg-[#9fe5e2]/24'
                  : 'border-[#bfb8a8] bg-[#f1ede4] text-[#5c655e] hover:bg-[#e7e1d5] dark:border-[#353c37] dark:bg-[#1e2420] dark:text-[#8f9992] dark:hover:bg-[#28302b]'
              }`}
            >
              <Sparkles className="h-[18px] w-[18px]" strokeWidth={2.2} />
            </button>
          )}

          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            className="flex h-10 w-10 sm:h-11 sm:w-11 items-center justify-center rounded-xl border border-[#bfb8a8] bg-[#f1ede4] text-[#353d37] hover:bg-[#e7e1d5] dark:border-[#353c37] dark:bg-[#1e2420] dark:text-[#d8d4cc] dark:hover:bg-[#28302b] cursor-pointer shrink-0 transition-colors"
          >
            {theme === 'dark' ? (
              <Sun className="h-[18px] w-[18px]" strokeWidth={2.3} />
            ) : (
              <Moon className="h-[18px] w-[18px]" strokeWidth={2.3} />
            )}
          </button>

          <button
            type="button"
            onClick={onOpenImport}
            className="folio-btn inline-flex items-center gap-1.5 sm:gap-2 rounded-xl border-transparent bg-[#1a3b2b] px-3.5 sm:px-5 py-2 text-sm font-semibold text-[#fcfbf8] hover:bg-[#122a1e] dark:border-transparent dark:bg-[#b8cfc0] dark:text-[#141f19] dark:hover:bg-[#a6c2af] whitespace-nowrap shrink-0 cursor-pointer min-h-[40px] sm:min-h-[44px]"
          >
            <Plus className="h-[18px] w-[18px]" strokeWidth={2.5} />
            <span>Import</span>
          </button>
        </div>
      </div>
    </header>
  );
}

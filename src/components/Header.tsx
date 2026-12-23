import { Plus } from 'lucide-react';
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
    <header className="sticky top-0 z-30 border-b border-[#bfb8a8] bg-[#f8f6f1]/95 backdrop-blur-sm dark:border-[#2c322e] dark:bg-[#141715]/95">
      <div className="mx-auto grid h-[72px] max-w-6xl grid-cols-3 items-center gap-3 px-4 sm:px-8 md:flex md:justify-between">
        {/* Left: Brand Emblem + Desktop Wordmark */}
        <div className="flex items-center justify-start gap-3">
          <button
            type="button"
            onClick={() => onNavigate('library')}
            className="flex items-center gap-3 cursor-pointer group"
            aria-label="Go to Library"
          >
            <div className="h-12 w-12 overflow-hidden rounded-full border border-[#b8b1a3] dark:border-[#3b2e24] shadow-md flex items-center justify-center bg-[#141715] shrink-0">
              <img
                src="/assets/aistudio/C8DB4837-A590-41F2-BD30-307517352786_a648aa8c.png"
                alt="Folio logo"
                className="h-full w-full object-cover scale-[2.4]"
              />
            </div>
            <span className="hidden md:inline font-display text-[32px] leading-none font-semibold tracking-tight text-[#121614] dark:text-[#eae7e0] whitespace-nowrap group-hover:opacity-90">
              Folio
            </span>
          </button>
        </div>

        {/* Mobile Center: Folio Wordmark */}
        <div className="flex items-center justify-center md:hidden">
          <button
            type="button"
            onClick={() => onNavigate('library')}
            className="font-display text-[30px] leading-none font-semibold tracking-tight text-[#121614] dark:text-[#eae7e0] whitespace-nowrap cursor-pointer hover:opacity-90"
          >
            Folio
          </button>
        </div>

        {/* Right: Nav links + Import button */}
        <div className="flex items-center justify-end gap-5 lg:gap-7">
          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-5 lg:gap-6 text-[15px] font-semibold"
          >
            {navItems.map((item) => {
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
            })}
          </nav>

          <button
            type="button"
            onClick={onOpenImport}
            className="folio-btn inline-flex items-center gap-2 rounded-xl border-transparent bg-[#1a3b2b] px-4 sm:px-5 py-2.5 text-sm font-semibold text-[#fcfbf8] hover:bg-[#122a1e] dark:border-transparent dark:bg-[#b8cfc0] dark:text-[#141f19] dark:hover:bg-[#a6c2af] whitespace-nowrap shrink-0 cursor-pointer min-h-[44px]"
          >
            <Plus className="h-5 w-5" strokeWidth={2.5} />
            <span>Import</span>
          </button>
        </div>
      </div>
    </header>
  );
}


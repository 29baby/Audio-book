import React, { useEffect, useRef, useState } from 'react';
import { Check, Disc3, Loader2, Trash2, Upload } from 'lucide-react';
import {
  addCustomVinylDisc,
  getVinylState,
  removeCustomVinylDisc,
  selectVinylDisc,
  subscribeVinylState,
  type VinylCollectionState,
  type VinylDiscRecord,
} from '../services/vinylDiscStore';

interface VinylCollectionCardProps {
  onShowToast: (message: string) => void;
}

function MiniVinylThumb({ disc }: { disc: VinylDiscRecord }) {
  return (
    <div className="relative mx-auto aspect-square w-20 sm:w-24 select-none">
      {/* Subtle light wall shadow matching the fireplace room vinyl */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -inset-[4%] rounded-full blur-[5px]"
        style={{
          transform: 'translate(-4px, 4px)',
          background:
            'radial-gradient(circle at 60% 42%, rgba(44, 37, 28, 0.28) 0%, rgba(44, 37, 28, 0.12) 58%, rgba(44, 37, 28, 0) 85%)',
        }}
      />
      {/* Dark obsidian outer rim */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -inset-[3%] rounded-full"
        style={{
          background:
            'linear-gradient(225deg, #26262a 0%, #121215 48%, #070708 100%)',
        }}
      />
      {/* Disc surface */}
      <div
        className="relative h-full w-full overflow-hidden rounded-full"
        style={{
          background: disc.fallbackGradient,
          boxShadow: 'inset 0 0 0 1.5px rgba(10, 10, 12, 0.85)',
        }}
      >
        {disc.kind === 'photo' && disc.imageUrl && (
          <img
            src={disc.imageUrl}
            alt={disc.name}
            draggable={false}
            className="pointer-events-none absolute inset-0 h-full w-full object-cover object-center"
          />
        )}
        {/* Minimal groove rings + matte black small center circle */}
        <svg
          viewBox="0 0 200 200"
          className="pointer-events-none relative block h-full w-full"
          aria-hidden="true"
        >
          {[94, 84, 74, 64, 54, 44].map((r, i) => (
            <circle
              key={r}
              cx="100"
              cy="100"
              r={r}
              fill="none"
              stroke={i % 2 === 0 ? disc.grooveDark : disc.grooveLight}
              strokeWidth={i === 2 || i === 4 ? 1.2 : 0.8}
            />
          ))}
          <circle
            cx="100"
            cy="100"
            r="38"
            fill={disc.deadWaxFill}
            stroke="rgba(16, 10, 6, 0.42)"
            strokeWidth="0.9"
          />
          <circle
            cx="100"
            cy="100"
            r="24"
            fill="#121215"
            stroke="#050506"
            strokeWidth="1.2"
          />
          <circle cx="100" cy="84" r="2.6" fill={disc.dotColor} />
          <circle
            cx="100"
            cy="100"
            r="4.2"
            fill="#040405"
            stroke="rgba(255,255,255,0.3)"
            strokeWidth="0.8"
          />
        </svg>
        {/* Subtle vinyl gloss */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-full mix-blend-screen"
          style={{
            background:
              'conic-gradient(from 24deg, rgba(255,255,255,0) 0deg, rgba(255,255,255,0.22) 34deg, rgba(255,255,255,0) 76deg, rgba(255,255,255,0) 190deg, rgba(255,255,255,0.16) 222deg, rgba(255,255,255,0) 264deg)',
          }}
        />
      </div>
    </div>
  );
}

export function VinylCollectionCard({ onShowToast }: VinylCollectionCardProps) {
  const [vinylState, setVinylState] = useState<VinylCollectionState>(() =>
    getVinylState()
  );
  const [isUploading, setIsUploading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    return subscribeVinylState(setVinylState);
  }, []);

  const handleSelect = async (disc: VinylDiscRecord) => {
    if (disc.id === vinylState.activeDiscId) return;
    setErrorMsg(null);
    try {
      await selectVinylDisc(disc.id);
      onShowToast(`Vinyl switched to ${disc.name}`);
    } catch {
      setErrorMsg('Could not sync that vinyl selection right now.');
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setErrorMsg('Please choose an image file (JPG, PNG, or WebP).');
      return;
    }

    setErrorMsg(null);
    setIsUploading(true);
    try {
      const added = await addCustomVinylDisc(file);
      onShowToast(`Uploaded "${added.name}" to your vinyl shelf`);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Could not upload that image right now.'
      );
    } finally {
      setIsUploading(false);
    }
  };

  const handleDelete = async (disc: VinylDiscRecord) => {
    if (disc.builtIn) return;
    setErrorMsg(null);
    setPendingDeleteId(disc.id);
    try {
      await removeCustomVinylDisc(disc.id);
      onShowToast(`Removed ${disc.name}`);
    } catch {
      setErrorMsg('Could not remove that custom vinyl right now.');
    } finally {
      setPendingDeleteId(null);
    }
  };

  return (
    <section
      aria-label="Vinyl Collection"
      className="folio-card-sm rounded-2xl bg-[#fcfbf8] p-6 sm:p-7 dark:bg-[#1c201d] space-y-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#cfc9bb] pb-4 dark:border-[#2c322e]">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#b8b1a3] bg-[#f1ede4] text-[#1a3b2b] dark:border-[#353c37] dark:bg-[#232925] dark:text-[#b8cfc0]">
            <Disc3 className="h-6 w-6" strokeWidth={2.25} />
          </span>
          <div>
            <h2 className="font-display text-xl sm:text-2xl font-semibold text-[#121614] dark:text-[#eae7e0]">
              Vinyl Designs
            </h2>
            <p className="text-xs sm:text-sm font-medium text-[#49524b] dark:text-[#9ca59e]">
              Switch your wall vinyl or upload custom artwork — synced to your account
            </p>
          </div>
        </div>

        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          onChange={handleFileChange}
          className="hidden"
          aria-label="Upload custom vinyl image"
        />
        <button
          type="button"
          disabled={isUploading}
          onClick={() => inputRef.current?.click()}
          className="folio-btn inline-flex min-h-[42px] items-center gap-2 rounded-xl border-transparent bg-[#1a3b2b] px-4 py-2 text-xs sm:text-sm font-semibold text-[#fcfbf8] hover:bg-[#122a1e] disabled:opacity-60 dark:border-transparent dark:bg-[#b8cfc0] dark:text-[#141f19] dark:hover:bg-[#a6c2af] cursor-pointer whitespace-nowrap shrink-0"
        >
          {isUploading ? (
            <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2.4} />
          ) : (
            <Upload className="h-4 w-4" strokeWidth={2.4} />
          )}
          {isUploading ? 'Saving...' : 'Upload Vinyl'}
        </button>
      </div>

      {errorMsg && (
        <p
          role="alert"
          className="rounded-xl border border-[#c98e8e] bg-[#f9eded] px-4 py-2.5 text-xs sm:text-sm font-semibold text-[#8c2727] dark:border-[#523232] dark:bg-[#2e1e1e] dark:text-[#e4aaaa]"
        >
          {errorMsg}
        </p>
      )}

      <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 md:grid-cols-4">
        {vinylState.allDiscs.map((disc) => {
          const isActive = disc.id === vinylState.activeDiscId;
          const isDeleting = pendingDeleteId === disc.id;
          return (
            <div
              key={disc.id}
              className={`group relative flex flex-col items-center rounded-xl border p-3.5 transition-colors ${
                isActive
                  ? 'border-[#1a3b2b] bg-[#eef3ef] dark:border-[#b8cfc0] dark:bg-[#222d26]'
                  : 'border-[#d4cec0] bg-[#f4f0e7] hover:border-[#b0a99b] dark:border-[#2e3530] dark:bg-[#161a17] dark:hover:border-[#49544c]'
              }`}
            >
              <button
                type="button"
                onClick={() => handleSelect(disc)}
                aria-pressed={isActive}
                aria-label={`Use ${disc.name} vinyl`}
                className="flex w-full flex-col items-center gap-3 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1a3b2b]/60 rounded-lg"
              >
                <MiniVinylThumb disc={disc} />
                <div className="w-full text-center">
                  <p className="truncate text-xs sm:text-sm font-semibold text-[#121614] dark:text-[#eae7e0]">
                    {disc.name}
                  </p>
                  <p className="mt-0.5 text-[11px] font-medium text-[#525b54] dark:text-[#98a29b]">
                    {isActive
                      ? 'Active on wall'
                      : disc.builtIn
                      ? 'Saved preset'
                      : 'Uploaded'}
                  </p>
                </div>
              </button>

              {isActive && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute right-2.5 top-2.5 flex h-6 w-6 items-center justify-center rounded-full bg-[#1a3b2b] text-[#fcfbf8] dark:bg-[#b8cfc0] dark:text-[#141f19]"
                >
                  <Check className="h-3.5 w-3.5" strokeWidth={2.8} />
                </span>
              )}

              {!disc.builtIn && (
                <button
                  type="button"
                  disabled={isDeleting}
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleDelete(disc);
                  }}
                  aria-label={`Delete ${disc.name} vinyl`}
                  className="absolute left-2 top-2 flex h-7 w-7 items-center justify-center rounded-lg border border-[#d4cec0] bg-[#fcfbf8]/95 text-[#6b5a5a] hover:border-[#c98e8e] hover:bg-[#f9eded] hover:text-[#8c2727] dark:border-[#353c37] dark:bg-[#1c201d]/95 dark:text-[#a89b9b] dark:hover:bg-[#2e1e1e] dark:hover:text-[#e4aaaa] cursor-pointer transition-colors"
                >
                  {isDeleting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="h-3.5 w-3.5" strokeWidth={2.2} />
                  )}
                </button>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

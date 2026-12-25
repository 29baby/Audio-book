interface LoadingSplashProps {
  message?: string;
  isFading?: boolean;
  inline?: boolean;
}

export function LoadingSplash({
  message = 'Opening your reading room…',
  isFading = false,
  inline = false,
}: LoadingSplashProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy={!isFading}
      className={`${
        inline ? 'relative flex min-h-screen' : 'fixed inset-0 z-50 flex'
      } flex-col items-center justify-center overflow-hidden bg-[#ebe7de] px-6 text-[#121614] transition-opacity duration-300 dark:bg-[#141715] dark:text-[#eae7e0] ${
        isFading ? 'pointer-events-none opacity-0' : 'opacity-100'
      }`}
    >
      {/* Subtle warm paper / twilight hearth aura */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 dark:hidden"
        style={{
          background:
            'radial-gradient(ellipse 68% 54% at 50% 45%, rgba(252, 251, 248, 0.72) 0%, rgba(235, 231, 222, 0) 76%)',
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 hidden dark:block"
        style={{
          background:
            'radial-gradient(ellipse 64% 52% at 50% 45%, rgba(36, 48, 41, 0.42) 0%, rgba(20, 23, 21, 0) 76%)',
        }}
      />

      <div className="relative z-10 flex w-full max-w-sm flex-col items-center text-center">
        {/* Folio circular emblem */}
        <div className="relative flex h-[76px] w-[76px] sm:h-[88px] sm:w-[88px] items-center justify-center overflow-hidden rounded-full border border-[#b8b1a3] bg-[#141715] shadow-md dark:border-[#3b2e24]">
          <span
            aria-hidden="true"
            className="font-display text-3xl font-bold text-[#d8473b] select-none"
          >
            F
          </span>
          <img
            src="/assets/aistudio/C8DB4837-A590-41F2-BD30-307517352786_a648aa8c.png"
            alt="Folio emblem"
            referrerPolicy="no-referrer"
            className="absolute inset-0 h-full w-full object-cover scale-[2.4] select-none"
          />
        </div>

        {/* Editorial Title */}
        <h1 className="mt-5 font-display text-3xl sm:text-4xl font-semibold tracking-tight text-[#121614] dark:text-[#eae7e0]">
          Folio
        </h1>
        <p className="mt-1.5 font-editorial text-sm sm:text-[15px] text-[#49524b] dark:text-[#a4aba5]">
          Audiobook Library &amp; Listening Studio
        </p>

        {/* Bookmark-thin compositor progress bar */}
        <div
          aria-hidden="true"
          className="mt-7 h-[2.5px] w-44 sm:w-52 overflow-hidden rounded-full bg-[#cfc9bb] dark:bg-[#2a312c]"
        >
          <div className="folio-splash-bar h-full w-full origin-left rounded-full bg-[#1a3b2b] dark:bg-[#b8cfc0]" />
        </div>

        <p className="mt-3 text-xs sm:text-[13px] font-medium text-[#5c665e] dark:text-[#8f9992]">
          {message}
        </p>
      </div>
    </div>
  );
}

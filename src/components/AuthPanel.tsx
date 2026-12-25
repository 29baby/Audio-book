import React, { useState } from 'react';
import { Eye, EyeOff, Loader2, Mail } from 'lucide-react';
import {
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  updateProfile,
} from 'firebase/auth';
import { auth, createAppleProvider, googleProvider } from '../services/firebase';
import authHeroArt from '../assets/images/cover_botanical_noir_1797930060882.jpg';

type AuthMode = 'signin' | 'signup' | 'forgot';

interface AuthPanelProps {
  onSuccessMessage?: (message: string) => void;
}

function mapFirebaseAuthError(err: unknown): string {
  const code =
    err && typeof err === 'object' && 'code' in err
      ? String((err as { code: string }).code)
      : '';

  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Incorrect email or password. Double-check your details or reset your password.';
    case 'auth/email-already-in-use':
      return 'An account with this email already exists. Try signing in instead.';
    case 'auth/weak-password':
      return 'Please choose a password with at least 6 characters.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/popup-closed-by-user':
      return 'Sign-in window was closed before completing.';
    case 'auth/popup-blocked':
      return 'Pop-up was blocked by your browser. Allow pop-ups for this site and try again.';
    case 'auth/operation-not-allowed':
      return 'This sign-in method isn’t enabled yet in Firebase Console → Authentication → Sign-in method.';
    case 'auth/unauthorized-domain':
      return 'This domain needs to be added under Firebase Console → Authentication → Settings → Authorized domains.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a moment and try again.';
    default:
      return err instanceof Error ? err.message : 'Unable to complete sign-in right now.';
  }
}

export function AuthPanel({ onSuccessMessage }: AuthPanelProps) {
  const [mode, setMode] = useState<AuthMode>('signin');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [isLoading, setIsLoading] = useState(false);
  const [activeProvider, setActiveProvider] = useState<'google' | 'apple' | 'email' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const handleGoogleSignIn = async () => {
    setError(null);
    setNotice(null);
    setIsLoading(true);
    setActiveProvider('google');
    try {
      await signInWithPopup(auth, googleProvider);
      onSuccessMessage?.('Signed in with Google');
    } catch (err) {
      setError(mapFirebaseAuthError(err));
    } finally {
      setIsLoading(false);
      setActiveProvider(null);
    }
  };

  const handleAppleSignIn = async () => {
    setError(null);
    setNotice(null);
    setIsLoading(true);
    setActiveProvider('apple');
    try {
      const provider = createAppleProvider();
      await signInWithPopup(auth, provider);
      onSuccessMessage?.('Signed in with Apple');
    } catch (err) {
      setError(mapFirebaseAuthError(err));
    } finally {
      setIsLoading(false);
      setActiveProvider(null);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setError('Enter your email address.');
      return;
    }

    setIsLoading(true);
    setActiveProvider('email');

    try {
      if (mode === 'forgot') {
        await sendPasswordResetEmail(auth, cleanEmail);
        setNotice(
          `Password reset link sent to ${cleanEmail}. Check your inbox and spam folder.`
        );
        return;
      }

      if (!password) {
        setError('Enter your password.');
        return;
      }

      if (mode === 'signup') {
        if (!displayName.trim()) {
          setError('Enter your name so we can personalize your profile.');
          return;
        }
        if (password.length < 6) {
          setError('Password must be at least 6 characters.');
          return;
        }
        if (password !== confirmPassword) {
          setError('Passwords do not match.');
          return;
        }
        const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
        await updateProfile(cred.user, {
          displayName: displayName.trim().slice(0, 80),
        });
        await sendEmailVerification(cred.user).catch(() => {});
        onSuccessMessage?.('Account created! Profile saved.');
        return;
      }

      await signInWithEmailAndPassword(auth, cleanEmail, password);
      onSuccessMessage?.('Welcome back to Folio');
    } catch (err) {
      setError(mapFirebaseAuthError(err));
    } finally {
      setIsLoading(false);
      setActiveProvider(null);
    }
  };

  return (
    <div className="mx-auto max-w-4xl px-4 py-8 sm:px-8 sm:py-12">
      <div className="folio-card overflow-hidden rounded-2xl bg-[#fcfbf8] dark:bg-[#1c201d] grid grid-cols-1 md:grid-cols-[0.9fr_1.1fr] items-stretch">
        {/* Left editorial abstract panel (pink & dark green theme) */}
        <div
          className="relative hidden md:flex flex-col justify-between p-8 text-white overflow-hidden"
          style={{
            background: 'linear-gradient(155deg, #0c3525 0%, #d8a3ad 100%)',
          }}
        >
          <img
            src={authHeroArt}
            alt="Abstract botanical pink and dark green artwork"
            className="absolute inset-0 h-full w-full object-cover scale-[1.10]"
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-t from-[#082117]/92 via-[#082117]/55 to-[#082117]/40"
          />

          <div className="relative z-10">
            <p className="text-xs font-semibold uppercase tracking-widest text-[#e8d5da]">
              Folio Account
            </p>
            <h2 className="mt-3 font-display text-3xl font-semibold leading-tight text-white">
              Your entire library, everywhere you listen.
            </h2>
          </div>

          <p className="relative z-10 text-sm leading-relaxed text-[#f0e2e6]">
            Sign in to use Folio. Your uploaded books, exact chapter and sentence progress, bookmarks, listening history, music favorites, and studio settings stay synced privately to your account across devices.
          </p>
        </div>

        {/* Right authentication form */}
        <div className="p-6 sm:p-8 flex flex-col justify-center space-y-6">
          <div>
            <h1 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight text-[#121614] dark:text-[#eae7e0]">
              {mode === 'signin'
                ? 'Sign in'
                : mode === 'signup'
                ? 'Create account'
                : 'Reset password'}
            </h1>
            <p className="mt-1.5 text-sm sm:text-base font-medium text-[#49524b] dark:text-[#a4aba5]">
              {mode === 'signin'
                ? 'Sign in to access your synced books, listening history, music, and tools.'
                : mode === 'signup'
                ? 'Create an account to save your books, history, music, and settings across devices.'
                : 'Enter your email and we’ll send a reset link.'}
            </p>
          </div>

          {mode !== 'forgot' && (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <button
                  type="button"
                  disabled={isLoading}
                  onClick={handleGoogleSignIn}
                  className="folio-btn inline-flex min-h-[48px] items-center justify-center gap-2.5 rounded-xl bg-[#f1ede4] px-4 py-2.5 text-sm sm:text-base font-semibold text-[#121614] hover:bg-[#e6e0d3] disabled:opacity-60 dark:bg-[#242926] dark:text-[#eae7e0] dark:hover:bg-[#2e3530] cursor-pointer whitespace-nowrap"
                >
                  {activeProvider === 'google' ? (
                    <Loader2 className="h-5 w-5 animate-spin" strokeWidth={2.4} />
                  ) : (
                    <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" aria-hidden="true">
                      <path
                        fill="#4285F4"
                        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                      />
                      <path
                        fill="#34A853"
                        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                      />
                      <path
                        fill="#EA4335"
                        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                      />
                    </svg>
                  )}
                  Google
                </button>

                <button
                  type="button"
                  disabled={isLoading}
                  onClick={handleAppleSignIn}
                  className="folio-btn inline-flex min-h-[48px] items-center justify-center gap-2.5 rounded-xl border-transparent bg-[#121614] px-4 py-2.5 text-sm sm:text-base font-semibold text-[#fcfbf8] hover:bg-[#090c0a] disabled:opacity-60 dark:bg-[#eae7e0] dark:text-[#141715] dark:hover:bg-[#ded9d0] cursor-pointer whitespace-nowrap"
                >
                  {activeProvider === 'apple' ? (
                    <Loader2 className="h-5 w-5 animate-spin" strokeWidth={2.4} />
                  ) : (
                    <svg viewBox="0 0 24 24" className="h-5 w-5 fill-current shrink-0" aria-hidden="true">
                      <path d="M17.05 20.28c-.98.95-2.05.8-3.08.35-1.09-.46-2.09-.48-3.24 0-1.44.62-2.2.44-3.06-.35C2.79 15.25 3.51 7.59 9.05 7.31c1.35.07 2.29.74 3.08.8 1.18-.24 2.31-.93 3.57-.84 1.51.12 2.65.72 3.4 1.8-3.12 1.87-2.38 5.98.48 7.13-.57 1.5-1.31 2.99-2.54 4.09zM12.03 7.25c-.15-2.23 1.66-4.07 3.74-4.25.29 2.58-2.34 4.5-3.74 4.25z" />
                    </svg>
                  )}
                  Apple
                </button>
              </div>

              <div className="flex items-center gap-3 text-xs sm:text-sm font-medium text-[#49524b] dark:text-[#8d968f]">
                <div className="h-[1px] flex-1 bg-[#cfc9bb] dark:bg-[#2c322e]" />
                <span>or with email</span>
                <div className="h-[1px] flex-1 bg-[#cfc9bb] dark:bg-[#2c322e]" />
              </div>
            </>
          )}

          <form onSubmit={handleEmailSubmit} className="space-y-4">
            {mode === 'signup' && (
              <label className="block">
                <span className="text-xs sm:text-sm font-semibold text-[#121614] dark:text-[#eae7e0]">
                  Full Name
                </span>
                <input
                  type="text"
                  autoComplete="name"
                  maxLength={80}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Ada Lovelace"
                  className="mt-1.5 w-full rounded-xl border border-[#b0a99b] bg-[#f1ede4] px-4 py-3 text-sm sm:text-base font-medium text-[#121614] placeholder:text-[#636b64] dark:border-[#353c37] dark:bg-[#141715] dark:text-[#eae7e0] dark:placeholder:text-[#8d968f]"
                />
              </label>
            )}

            <label className="block">
              <span className="text-xs sm:text-sm font-semibold text-[#121614] dark:text-[#eae7e0]">
                Email Address
              </span>
              <input
                type="email"
                autoComplete="email"
                maxLength={160}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="mt-1.5 w-full rounded-xl border border-[#b0a99b] bg-[#f1ede4] px-4 py-3 text-sm sm:text-base font-medium text-[#121614] placeholder:text-[#636b64] dark:border-[#353c37] dark:bg-[#141715] dark:text-[#eae7e0] dark:placeholder:text-[#8d968f]"
              />
            </label>

            {mode !== 'forgot' && (
              <label className="block">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs sm:text-sm font-semibold text-[#121614] dark:text-[#eae7e0]">
                    Password
                  </span>
                  {mode === 'signin' && (
                    <button
                      type="button"
                      onClick={() => {
                        setMode('forgot');
                        setError(null);
                        setNotice(null);
                      }}
                      className="text-xs sm:text-sm font-semibold text-[#1a3b2b] hover:underline dark:text-[#b8cfc0] cursor-pointer"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <div className="relative mt-1.5">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={mode === 'signup' ? 'At least 6 characters' : 'Enter password'}
                    className="w-full rounded-xl border border-[#b0a99b] bg-[#f1ede4] py-3 pr-12 pl-4 text-sm sm:text-base font-medium text-[#121614] placeholder:text-[#636b64] dark:border-[#353c37] dark:bg-[#141715] dark:text-[#eae7e0] dark:placeholder:text-[#8d968f]"
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-lg p-1.5 text-[#49524b] hover:text-[#121614] dark:text-[#a4aba5] dark:hover:text-[#eae7e0] cursor-pointer"
                  >
                    {showPassword ? (
                      <EyeOff className="h-5 w-5" strokeWidth={2.35} />
                    ) : (
                      <Eye className="h-5 w-5" strokeWidth={2.35} />
                    )}
                  </button>
                </div>
              </label>
            )}

            {mode === 'signup' && (
              <label className="block">
                <span className="text-xs sm:text-sm font-semibold text-[#121614] dark:text-[#eae7e0]">
                  Confirm Password
                </span>
                <input
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter password"
                  className="mt-1.5 w-full rounded-xl border border-[#b0a99b] bg-[#f1ede4] px-4 py-3 text-sm sm:text-base font-medium text-[#121614] placeholder:text-[#636b64] dark:border-[#353c37] dark:bg-[#141715] dark:text-[#eae7e0] dark:placeholder:text-[#8d968f]"
                />
              </label>
            )}

            {error && (
              <p
                role="alert"
                className="rounded-xl border border-[#c98e8e] bg-[#f9eded] px-4 py-2.5 text-xs sm:text-sm font-semibold text-[#8c2727] dark:border-[#523232] dark:bg-[#2e1e1e] dark:text-[#e4aaaa]"
              >
                {error}
              </p>
            )}

            {notice && (
              <p
                role="status"
                className="rounded-xl border border-[#8fae9a] bg-[#dce8df] px-4 py-2.5 text-xs sm:text-sm font-semibold text-[#163626] dark:border-[#354b3d] dark:bg-[#1f2b24] dark:text-[#b8cfc0]"
              >
                {notice}
              </p>
            )}

            <button
              type="submit"
              disabled={isLoading}
              className="folio-btn inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border-transparent bg-[#1a3b2b] px-5 py-2.5 text-sm sm:text-base font-semibold text-[#fcfbf8] hover:bg-[#122a1e] disabled:opacity-60 dark:bg-[#b8cfc0] dark:text-[#141f19] dark:hover:bg-[#a6c2af] cursor-pointer"
            >
              {activeProvider === 'email' ? (
                <Loader2 className="h-5 w-5 animate-spin" strokeWidth={2.4} />
              ) : (
                <Mail className="h-5 w-5" strokeWidth={2.35} />
              )}
              {mode === 'signin'
                ? 'Sign in with Email'
                : mode === 'signup'
                ? 'Create Account'
                : 'Send Reset Link'}
            </button>
          </form>

          <div className="text-center text-sm font-medium text-[#49524b] dark:text-[#a4aba5]">
            {mode === 'signin' && (
              <>
                New to Folio?{' '}
                <button
                  type="button"
                  onClick={() => {
                    setMode('signup');
                    setError(null);
                    setNotice(null);
                  }}
                  className="font-semibold text-[#1a3b2b] hover:underline dark:text-[#b8cfc0] cursor-pointer"
                >
                  Create an account
                </button>
              </>
            )}
            {mode === 'signup' && (
              <>
                Already have an account?{' '}
                <button
                  type="button"
                  onClick={() => {
                    setMode('signin');
                    setError(null);
                    setNotice(null);
                  }}
                  className="font-semibold text-[#1a3b2b] hover:underline dark:text-[#b8cfc0] cursor-pointer"
                >
                  Sign in
                </button>
              </>
            )}
            {mode === 'forgot' && (
              <button
                type="button"
                onClick={() => {
                  setMode('signin');
                  setError(null);
                  setNotice(null);
                }}
                className="font-semibold text-[#1a3b2b] hover:underline dark:text-[#b8cfc0] cursor-pointer"
              >
                Back to sign in
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

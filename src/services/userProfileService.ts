import type { User } from 'firebase/auth';
import {
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
  type Timestamp,
} from 'firebase/firestore';
import type { Genre, VoiceEngine } from '../types/audiobook';
import { db, handleFirestoreError, OperationType, withFirestoreRetry } from './firebase';

export type FavoriteGenre = Exclude<Genre, 'All'>;

export interface UserProfileRecord {
  uid: string;
  displayName: string;
  email: string;
  photoURL: string;
  bio: string;
  favoriteGenre: FavoriteGenre;
  dailyGoalMinutes: number;
  preferredVoiceEngine: VoiceEngine;
  preferredTheme: 'light' | 'dark';
  authProvider: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface EditableProfileFields {
  displayName: string;
  bio: string;
  favoriteGenre: FavoriteGenre;
  dailyGoalMinutes: number;
  preferredVoiceEngine: VoiceEngine;
  preferredTheme: 'light' | 'dark';
}

const VALID_GENRES: FavoriteGenre[] = ['Books', 'Articles', 'Study & Notes', 'Audio Files'];

function sanitizeString(value: string | null | undefined, maxLen: number): string {
  if (!value) return '';
  return value.trim().slice(0, maxLen);
}

function sanitizePhotoUrl(url: string | null | undefined): string {
  const clean = sanitizeString(url, 500);
  return clean.startsWith('https://') ? clean : '';
}

function clampDailyGoal(value: number | undefined): number {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return 30;
  return Math.max(5, Math.min(480, n));
}

function sanitizeGenre(genre: string | undefined): FavoriteGenre {
  return VALID_GENRES.includes(genre as FavoriteGenre)
    ? (genre as FavoriteGenre)
    : 'Books';
}

function sanitizeVoiceEngine(engine: string | undefined): VoiceEngine {
  if (engine === 'elevenlabs' || engine === 'deepgram') return engine;
  return 'browser';
}

export function formatAuthProviderLabel(providerId: string): string {
  if (providerId === 'google.com') return 'Google';
  if (providerId === 'apple.com') return 'Apple';
  if (providerId === 'password') return 'Email & Password';
  return providerId || 'Account';
}

export async function loadOrCreateUserProfile(
  user: User,
  defaults: { preferredTheme: 'light' | 'dark'; preferredVoiceEngine: VoiceEngine }
): Promise<UserProfileRecord> {
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);

  let snap;
  try {
    snap = await withFirestoreRetry(() => getDoc(ref));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  const providerId = sanitizeString(
    user.providerData?.[0]?.providerId || 'password',
    60
  );

  if (snap.exists()) {
    const data = snap.data() as Partial<UserProfileRecord>;
    return {
      uid: user.uid,
      displayName: sanitizeString(data.displayName || user.displayName || 'Reader', 80) || 'Reader',
      email: sanitizeString(data.email || user.email || '', 160),
      photoURL: sanitizePhotoUrl(data.photoURL || user.photoURL),
      bio: sanitizeString(data.bio, 300),
      favoriteGenre: sanitizeGenre(data.favoriteGenre),
      dailyGoalMinutes: clampDailyGoal(data.dailyGoalMinutes),
      preferredVoiceEngine: sanitizeVoiceEngine(data.preferredVoiceEngine),
      preferredTheme: data.preferredTheme === 'dark' ? 'dark' : 'light',
      authProvider: sanitizeString(data.authProvider || providerId, 60),
      createdAt: (data.createdAt as Timestamp) ?? null,
      updatedAt: (data.updatedAt as Timestamp) ?? null,
    };
  }

  const fallbackName =
    sanitizeString(
      user.displayName || user.email?.split('@')[0] || 'Folio Reader',
      80
    ) || 'Folio Reader';

  const newDoc = {
    uid: user.uid,
    displayName: fallbackName,
    email: sanitizeString(user.email, 160),
    photoURL: sanitizePhotoUrl(user.photoURL),
    bio: '',
    favoriteGenre: 'Books' as FavoriteGenre,
    dailyGoalMinutes: 30,
    preferredVoiceEngine: defaults.preferredVoiceEngine,
    preferredTheme: defaults.preferredTheme,
    authProvider: providerId,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(ref, newDoc);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  return {
    ...newDoc,
    createdAt: null,
    updatedAt: null,
  };
}

export async function updateUserProfile(
  uid: string,
  fields: Partial<EditableProfileFields> & { photoURL?: string; email?: string }
): Promise<void> {
  const path = `users/${uid}`;
  const ref = doc(db, 'users', uid);

  const patch: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };

  if (fields.displayName !== undefined) {
    const clean = sanitizeString(fields.displayName, 80);
    if (!clean) {
      throw new Error('Display name cannot be empty.');
    }
    patch.displayName = clean;
  }
  if (fields.bio !== undefined) {
    patch.bio = sanitizeString(fields.bio, 300);
  }
  if (fields.favoriteGenre !== undefined) {
    patch.favoriteGenre = sanitizeGenre(fields.favoriteGenre);
  }
  if (fields.dailyGoalMinutes !== undefined) {
    patch.dailyGoalMinutes = clampDailyGoal(fields.dailyGoalMinutes);
  }
  if (fields.preferredVoiceEngine !== undefined) {
    patch.preferredVoiceEngine = sanitizeVoiceEngine(fields.preferredVoiceEngine);
  }
  if (fields.preferredTheme !== undefined) {
    patch.preferredTheme = fields.preferredTheme === 'dark' ? 'dark' : 'light';
  }
  if (fields.photoURL !== undefined) {
    patch.photoURL = sanitizePhotoUrl(fields.photoURL);
  }
  if (fields.email !== undefined) {
    patch.email = sanitizeString(fields.email, 160);
  }

  try {
    await updateDoc(ref, patch);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

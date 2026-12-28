export type AppView = 'library' | 'reader' | 'player' | 'voices' | 'bookmarks' | 'profile';

export type Genre =
  | 'All'
  | 'Books'
  | 'Articles'
  | 'Study & Notes'
  | 'Audio Files';

export type AmbientSound =
  | 'off'
  | 'rain'
  | 'fireplace'
  | 'brown-noise'
  | 'gymnopedie-1'
  | 'prelude-c'
  | 'moonlight-hall'
  | 'night-docks-sax'
  | 'smooth-lovin'
  | 'jazz-brunch'
  | 'bossa-antigua'
  | 'lobby-time';

export interface CompanionVoiceConfig {
  voiceEngine: VoiceEngine;
  voiceProfileId: string;
  voicePitch: number;
  voiceURI: string;
  deepgramVoiceId: string;
  elevenLabsVoiceId: string;
  elevenLabsModelId: ElevenLabsModelId;
  elevenLabsStability: number;
  elevenLabsSimilarity: number;
  elevenLabsStyle: number;
  playbackRate: number;
  audioVolume: number;
  activeVoiceLabel?: string;
}

export type SleepTimerOption =
  | 'off'
  | '5'
  | '15'
  | '30'
  | '45'
  | '60'
  | '120'
  | '240'
  | '480'
  | '900'
  | 'chapter';

export type TranscriptSize = 'sm' | 'md' | 'lg';

export type ImportFormat = 'audio' | 'epub' | 'pdf' | 'text' | 'link';

export type VoiceEngine = 'browser' | 'elevenlabs' | 'deepgram';

export type ElevenLabsModelId = 'eleven_flash_v2_5' | 'eleven_multilingual_v2';

export interface ElevenLabsVoice {
  voice_id: string;
  name: string;
  category: string;
  description?: string;
  labels: Record<string, string>;
  preview_url: string;
}

export interface DeepgramVoice {
  voice_id: string;
  name: string;
  gender: 'female' | 'male';
  accent: string;
  description: string;
  useCase: string;
}

export type VoiceGender = 'female' | 'male';

export type VoiceAccent =
  | 'American'
  | 'British'
  | 'Australian'
  | 'Irish'
  | 'Canadian';

export interface VoiceProfile {
  id: string;
  name: string;
  gender: VoiceGender;
  accent: VoiceAccent;
  langPrefs: string[];
  description: string;
  defaultPitch: number;
  defaultRate: number;
  sentencePauseMs: number;
  paragraphPauseMs: number;
  avatarBg: string;
  avatarInk: string;
}

export interface AudioEqSettings {
  bassGain: number; // -10 to +10 dB
  midGain: number; // -10 to +10 dB
  trebleGain: number; // -10 to +10 dB
  voiceBoost: boolean; // DynamicsCompressor + clarity lift
}

export interface Chapter {
  id: string;
  number: number;
  title: string;
  /** Estimated duration in seconds at 1.0x speed */
  durationSeconds: number;
  paragraphs: string[];
}

export interface Audiobook {
  id: string;
  title: string;
  author: string;
  year: string;
  genre: Exclude<Genre, 'All'>;
  narratorLabel: string;
  description: string;
  coverUrl?: string;
  /** Selected pink & dark green abstract cover variation when no original cover exists */
  abstractCoverId?: string;
  /** Palette fallback for imported books */
  coverGradient: [string, string];
  coverAccent: string;
  /** 'tts' = narrated text (EPUB, PDF, text, link); 'audio' = local audio file in IndexedDB */
  sourceType: 'tts' | 'audio';
  importFormat: ImportFormat;
  sourceUrl?: string;
  /** Total duration in seconds at 1.0x speed */
  totalDurationSeconds: number;
  chapters: Chapter[];
  /** True when chapters are persisted inside IndexedDB (for huge 15-hour books) */
  chaptersInIndexedDB?: boolean;
  fileName?: string;
  fileSizeBytes?: number;
  mimeType?: string;
  addedAt: number;
}

export interface BookProgress {
  bookId: string;
  chapterIndex: number;
  sentenceIndex: number;
  currentTimeSeconds: number;
  completionRatio: number;
  lastPlayedAt: number;
  finished: boolean;
}

export interface Bookmark {
  id: string;
  bookId: string;
  bookTitle?: string;
  bookAuthor?: string;
  chapterIndex: number;
  chapterNumber?: number;
  totalChapters?: number;
  chapterTitle: string;
  sentenceIndex?: number;
  endSentenceIndex?: number;
  timeSeconds: number;
  endTimeSeconds?: number;
  excerpt: string;
  note: string;
  createdAt: number;
}

export interface CreateBookmarkInput {
  bookId?: string;
  note: string;
  excerpt?: string;
  chapterIndex?: number;
  sentenceIndex?: number;
  endSentenceIndex?: number;
  timeSeconds?: number;
  endTimeSeconds?: number;
}

export interface DailyListeningLog {
  [isoDate: string]: number;
}

export type RoomMood = 'normal' | 'storm' | 'sunset' | 'blue-hour';

export interface UserPreferences {
  theme: 'light' | 'dark';
  roomMood: RoomMood;
  voiceEngine: VoiceEngine;
  elevenLabsVoiceId: string;
  elevenLabsVoiceName: string;
  elevenLabsModelId: ElevenLabsModelId;
  elevenLabsStability: number;
  elevenLabsSimilarity: number;
  elevenLabsStyle: number;
  deepgramVoiceId: string;
  deepgramVoiceName: string;
  playbackRate: number;
  voicePitch: number;
  voiceProfileId: string;
  /** Optional explicit OS/browser voice override */
  voiceURI: string;
  sentencePauseMs: number;
  paragraphPauseMs: number;
  ambientSound: AmbientSound;
  ambientVolume: number;
  audioVolume: number;
  eq: AudioEqSettings;
  eqPreset: string;
  transcriptSize: TranscriptSize;
  autoScrollTranscript: boolean;
  dailyGoalMinutes: number;
  weeklyGoalDays: number;
  celebrateGoals: boolean;
  lastCelebratedDailyDate?: string;
  lastCelebratedWeeklyKey?: string;
}

export interface StoredState {
  progressByBookId: Record<string, BookProgress>;
  bookmarks: Bookmark[];
  importedBooks: Audiobook[];
  listeningLog: DailyListeningLog;
  lastActiveBookId: string | null;
  preferences: UserPreferences;
}

export interface SentenceSpan {
  index: number;
  paragraphIndex: number;
  text: string;
  estimatedStartSec: number;
  estimatedDurationSec: number;
}

export interface BookDigestCharacter {
  name: string;
  role: string;
  summary: string;
  relationships?: string;
  firstChapter?: number;
}

export interface BookDigestChapter {
  number: number;
  title: string;
  summary: string;
  keyEvents: string[];
  characters: string[];
}

export interface BookDigestKeyTerm {
  term: string;
  meaning: string;
}

export interface BookDigest {
  bookId: string;
  bookTitle: string;
  bookAuthor: string;
  version: number;
  learnedAt: number;
  chapterCount: number;
  coverageNote: string;
  overview: string;
  setting: string;
  spoilerFreeTeaser: string;
  mainPlotArc: string;
  themes: string[];
  characters: BookDigestCharacter[];
  chapterSummaries: BookDigestChapter[];
  keyTerms: BookDigestKeyTerm[];
}


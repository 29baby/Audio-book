export type SissyLoopStage =
  | 'approaching_chair'
  | 'chair_climb'
  | 'chair_reading'
  | 'chair_dismount'
  | 'strolling'
  | 'roaming'
  | 'heading_offscreen'
  | 'offscreen'
  | 'returning_to_chair'
  | 'handle_climb'
  | 'handle_returning_book'
  | 'handle_taking_book'
  | 'handle_standing_shelf'
  | 'handle_stepdown';

export interface SissyPersistedLoopState {
  version: 2;
  loopStage: SissyLoopStage;
  stageTimer: number;
  currentNode: string;
  targetNode: string;
  posX: number;
  posY: number;
  currentScale: number;
  currentYaw: number;
  heldBookId: string | null;
  timestamp: number;
}

const STORAGE_KEY = 'folio_sissy_companion_state_v2';

export function loadSissyLoopState(): SissyPersistedLoopState | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SissyPersistedLoopState;
    if (parsed && parsed.version === 2 && typeof parsed.loopStage === 'string') {
      return parsed;
    }
  } catch {
    // fallback to clean defaults
  }
  return null;
}

export function saveSissyLoopState(state: SissyPersistedLoopState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore quota errors
  }
}

export function clearSissyLoopState(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}

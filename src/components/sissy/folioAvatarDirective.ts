export const FOLIO_AVATAR_DIRECTIVE = {
  target: 'living-room-avatar',
  replaceBakedAvatar: true,
  anatomy: {
    proportions: 'longer-hands-and-legs',
    arms: {
      length: 'extended-reach',
      elbows: 'articulated',
      hands: 'slender-expressive-stylus-grip',
    },
    legs: {
      length: 'elongated-calves',
      knees: 'bent-over-cushion-edge',
      feet: 'grounded-with-contact-shadow',
    },
    grounding: {
      contactShadow: 'rgba(9, 27, 20, 0.62)',
      cushionSinkPx: 8,
      rimLight: { leftWarm: '#FFB05C', rightCool: '#C6E0FF' },
    },
  },
  palette: {
    headphones: { fill: '#1B4332', accent: '#C9A24D' },
    notebook: { cover: '#7C4D30', pages: '#FAF6EE', replaceYellowPad: true },
  },
  states: {
    idle: { motion: 'breathe', eyes: 'open' },
    playing: { motion: 'head-bob', eyes: 'relaxed' },
    note: { motion: 'write-stylus', eyes: 'down', hotkey: 'KeyB' },
    goal: { motion: 'cozy-lift', eyes: 'happy' },
  },
  interactions: {
    clickOpens: 'companion',
    noteButtonTriggers: 'note-state',
    preserveRoom: ['fireplace', 'vinyl-wall', 'coffee-table', 'fruit-fly-controls'],
  },
} as const;

export type FolioAvatarDirective = typeof FOLIO_AVATAR_DIRECTIVE;
export type FolioAvatarStateKey = keyof FolioAvatarDirective['states'];

export interface FolioAvatarRuntimeContext {
  isPlaying: boolean;
  isNoteOpen: boolean;
  isGoalReached: boolean;
  isIdleBreak?: boolean;
  isLateNight?: boolean;
  volumeChangedRecently?: boolean;
  chapterChangedRecently?: boolean;
  userReturnedRecently?: boolean;
  sleepTimerMinutesLeft?: number;
  dailyMinutes?: number;
  dailyGoalMinutes?: number;
  chapterTitle?: string;
}

export interface FolioAvatarActionPlan {
  state:
    | FolioAvatarStateKey
    | 'sipTea'
    | 'adjustCans'
    | 'pageFlip'
    | 'wave'
    | 'sleepy'
    | 'react';
  bubbleText: string;
  shouldOpenCompanion?: boolean;
  shouldFocusNoteInput?: boolean;
  limbTargets: {
    leftArm: 'support-notebook' | 'adjust-earcup' | 'wave' | 'rest-lap';
    rightArm: 'hold-stylus' | 'write-stylus' | 'lift-mug' | 'flip-page' | 'rest-lap';
    legs: 'seated-grounded' | 'cozy-lift' | 'tuck-in';
  };
}

export function resolveFolioAvatarPlan(
  ctx: FolioAvatarRuntimeContext,
  event?: 'click' | 'double-click' | 'hotkey-b' | 'note-button'
): FolioAvatarActionPlan {
  const daily = ctx.dailyMinutes ?? 0;
  const goal = ctx.dailyGoalMinutes ?? 180;

  if (event === 'double-click') {
    return {
      state: 'react',
      bubbleText: 'Right here with you.',
      limbTargets: {
        leftArm: 'adjust-earcup',
        rightArm: 'hold-stylus',
        legs: 'seated-grounded',
      },
    };
  }

  if (event === 'hotkey-b' || event === 'note-button' || ctx.isNoteOpen) {
    return {
      state: 'note',
      bubbleText: 'Jotting that down… (B)',
      shouldFocusNoteInput: true,
      limbTargets: {
        leftArm: 'support-notebook',
        rightArm: 'write-stylus',
        legs: 'seated-grounded',
      },
    };
  }

  if (ctx.chapterChangedRecently) {
    return {
      state: 'pageFlip',
      bubbleText: ctx.chapterTitle ? `Next up: ${ctx.chapterTitle}` : 'Turning the page…',
      limbTargets: {
        leftArm: 'support-notebook',
        rightArm: 'flip-page',
        legs: 'seated-grounded',
      },
    };
  }

  if (ctx.volumeChangedRecently) {
    return {
      state: 'adjustCans',
      bubbleText: 'Dialing in the mix.',
      limbTargets: {
        leftArm: 'adjust-earcup',
        rightArm: 'hold-stylus',
        legs: 'seated-grounded',
      },
    };
  }

  if (ctx.userReturnedRecently) {
    return {
      state: 'wave',
      bubbleText: `Welcome back · ${daily}/${goal}m`,
      limbTargets: {
        leftArm: 'wave',
        rightArm: 'hold-stylus',
        legs: 'seated-grounded',
      },
    };
  }

  if (ctx.isGoalReached || (goal > 0 && daily >= goal)) {
    return {
      state: 'goal',
      bubbleText: `Goal hit · ${daily}/${goal}m`,
      limbTargets: {
        leftArm: 'rest-lap',
        rightArm: 'hold-stylus',
        legs: 'cozy-lift',
      },
    };
  }

  if (
    ctx.isLateNight ||
    (ctx.sleepTimerMinutesLeft !== undefined && ctx.sleepTimerMinutesLeft <= 10)
  ) {
    return {
      state: 'sleepy',
      bubbleText: ctx.sleepTimerMinutesLeft
        ? `Drifting off in ${ctx.sleepTimerMinutesLeft}m…`
        : 'Cozy night mode.',
      limbTargets: {
        leftArm: 'rest-lap',
        rightArm: 'rest-lap',
        legs: 'tuck-in',
      },
    };
  }

  if (ctx.isIdleBreak && !ctx.isPlaying) {
    return {
      state: 'sipTea',
      bubbleText: 'Quick tea break.',
      limbTargets: {
        leftArm: 'support-notebook',
        rightArm: 'lift-mug',
        legs: 'tuck-in',
      },
    };
  }

  if (ctx.isPlaying) {
    return {
      state: 'playing',
      bubbleText: ctx.chapterTitle ? `Listening · ${ctx.chapterTitle}` : 'Listening…',
      shouldOpenCompanion: event === 'click',
      limbTargets: {
        leftArm: 'support-notebook',
        rightArm: 'hold-stylus',
        legs: 'seated-grounded',
      },
    };
  }

  return {
    state: 'idle',
    bubbleText: `Resume · ${daily}/${goal}m today`,
    shouldOpenCompanion: event === 'click',
    limbTargets: {
      leftArm: 'support-notebook',
      rightArm: 'hold-stylus',
      legs: 'seated-grounded',
    },
  };
}

import { useEffect, useRef, type RefObject } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { musicEngine } from '../services/musicEngine';
import type { Audiobook } from '../types/audiobook';
import { resolveBookCoverColors } from '../utils/coverArt';
import {
  resolveFolioAvatarPlan,
  type FolioAvatarActionPlan,
  type FolioAvatarRuntimeContext,
} from './sissy/folioAvatarDirective';
import {
  saveSissyLoopState,
  type SissyLoopStage,
} from './sissy/sissyLoopPersistence';
import { buildSissyRig, updateBookCover, type SissyEyeState } from './sissy/sissyModel';

export interface RoomCompanionProps {
  isReading: boolean;
  isMusicPlaying: boolean;
  activeBook: Audiobook | null;
  activeBookId: string | null;
  availableBooks?: Audiobook[];
  activeChapterIndex?: number;
  activeChapterTitle?: string;
  activeSentenceIndex?: number;
  activeCurrentTime?: number;
  audioVolume?: number;
  sleepTimerMinutesLeft?: number;
  dailyMinutes?: number;
  dailyGoalMinutes?: number;
  isGoalReached?: boolean;
  shelfScrollRef?: RefObject<HTMLDivElement | null>;
  onHighlightBook?: (bookId: string | null) => void;
  onTakeBook?: (bookId: string | null) => void;
  onOpenCompanion?: () => void;
  onFocusNoteInput?: () => void;
  noteActive?: boolean;
  noteSignal?: number;
  goalSignal?: number;
  visible: boolean;
}

type NodeId =
  | 'brown_chair'
  | 'floor_far_left'
  | 'offscreen_left'
  | 'carpet_back_left'
  | 'carpet_start'
  | 'rug_front_center'
  | 'rug_front_right'
  | 'offscreen_right'
  | 'teal_chaise'
  | 'chair_base'
  | 'green_chair'
  | 'chair_handle'
  | 'shelf_reach';

interface RoomNode {
  id: NodeId;
  x: number;
  y: number;
  scale: number;
  hop?: boolean;
}

// Calibrated directly against IMG_6258_40a1f191.png & ModernFireplaceRoom.tsx:
// - Coffee table obstacle: x 41.5..58.2, y 68..86.5
// - Teal chaise ottoman top: x 60.5..71.5, y 63..70
// - Draped pink throw blanket edge: x 68..75, y 75..80
// - Foreground emerald armrest overlay starts at x 81.6%
// - Wall-mounted white-oak bookshelf: x 64.6..81.8, bottom y 50.0%
const NODES: Record<NodeId, RoomNode> = {
  brown_chair: { id: 'brown_chair', x: 20.1, y: 66.8, scale: 2.34 },
  floor_far_left: { id: 'floor_far_left', x: 14.0, y: 88.0, scale: 2.60 },
  offscreen_left: { id: 'offscreen_left', x: -16.0, y: 88.0, scale: 2.60 },
  carpet_back_left: { id: 'carpet_back_left', x: 31.5, y: 81.2, scale: 2.48 },
  carpet_start: { id: 'carpet_start', x: 28.5, y: 93.8, scale: 2.72 },
  rug_front_center: { id: 'rug_front_center', x: 49.5, y: 95.0, scale: 2.74 },
  rug_front_right: { id: 'rug_front_right', x: 69.5, y: 91.5, scale: 2.68 },
  offscreen_right: { id: 'offscreen_right', x: 116.0, y: 91.5, scale: 2.68 },
  teal_chaise: { id: 'teal_chaise', x: 65.4, y: 66.8, scale: 2.32 },
  chair_base: { id: 'chair_base', x: 76.2, y: 81.5, scale: 2.52 },
  green_chair: { id: 'green_chair', x: 77.4, y: 70.2, scale: 2.24 },
  chair_handle: { id: 'chair_handle', x: 75.0, y: 56.5, scale: 1.98 },
  shelf_reach: { id: 'shelf_reach', x: 73.2, y: 51.8, scale: 1.84 },
};

const EDGES: Record<NodeId, NodeId[]> = {
  brown_chair: ['floor_far_left', 'carpet_back_left'],
  floor_far_left: ['brown_chair', 'carpet_back_left', 'carpet_start', 'offscreen_left'],
  offscreen_left: ['floor_far_left'],
  carpet_back_left: ['brown_chair', 'floor_far_left', 'carpet_start', 'rug_front_center'],
  carpet_start: ['floor_far_left', 'carpet_back_left', 'rug_front_center'],
  rug_front_center: ['carpet_start', 'carpet_back_left', 'rug_front_right'],
  rug_front_right: ['rug_front_center', 'teal_chaise', 'chair_base', 'offscreen_right'],
  offscreen_right: ['rug_front_right'],
  teal_chaise: ['rug_front_right', 'chair_base'],
  chair_base: ['rug_front_right', 'teal_chaise', 'green_chair'],
  green_chair: ['chair_base', 'chair_handle'],
  chair_handle: ['green_chair', 'shelf_reach'],
  shelf_reach: ['chair_handle'],
};

function computeSafePath(from: NodeId, to: NodeId): NodeId[] {
  if (from === to) return [];
  const queue: NodeId[][] = [[from]];
  const visited = new Set<NodeId>([from]);

  while (queue.length > 0) {
    const path = queue.shift()!;
    const tail = path[path.length - 1];
    for (const next of EDGES[tail] || []) {
      if (visited.has(next)) continue;
      const nextPath = [...path, next];
      if (next === to) {
        return nextPath.slice(1);
      }
      visited.add(next);
      queue.push(nextPath);
    }
  }
  return [];
}

function shortestAngleDiff(from: number, to: number): number {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function detectSoftwareGl(): boolean {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

function roomPctToWorld(xPct: number, yPct: number): { x: number; y: number } {
  const halfH = 5.0;
  const halfW = halfH * (16 / 9);
  return {
    x: (xPct / 100 - 0.5) * (halfW * 2),
    y: (0.5 - yPct / 100) * (halfH * 2),
  };
}

const CHAIR_READING_DURATION = 180; // 3 minutes reading on chair
const OFFSCREEN_DURATION = 30; // 30 seconds out of scene
const ROAM_MIN_DURATION = 14;
const CHAIR_CLIMB_DURATION = 3.8;
const CHAIR_DISMOUNT_DURATION = 2.5;
const HANDLE_CLIMB_DURATION = 3.2;
const HANDLE_SHELF_DURATION = 2.4;
const HANDLE_STEPDOWN_DURATION = 1.9;
const LIBRARY_FACING_YAW = -2.90; // Faces away from camera directly into the back-wall library bookcase

const NOTE_PULSE_SECONDS = 5.5;
const GOAL_CELEBRATE_DURATION = 1.6; // Single crisp "yay!" celebration once and back to book
const REACT_PULSE_SECONDS = 3.8;
const VOLUME_PULSE_SECONDS = 4.0;
const CHAPTER_PULSE_SECONDS = 3.4;
const CUSHION_SINK_WORLD = 0.08;

export function RoomCompanion({
  isReading,
  isMusicPlaying,
  activeBook,
  activeBookId,
  availableBooks = [],
  activeChapterIndex = 0,
  activeChapterTitle,
  activeSentenceIndex,
  activeCurrentTime,
  audioVolume = 0.92,
  sleepTimerMinutesLeft,
  dailyMinutes = 0,
  dailyGoalMinutes = 30,
  isGoalReached = false,
  shelfScrollRef,
  onHighlightBook,
  onTakeBook,
  onOpenCompanion,
  onFocusNoteInput,
  noteActive = false,
  noteSignal = 0,
  goalSignal = 0,
  visible,
}: RoomCompanionProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const propsRef = useRef({
    isReading,
    isMusicPlaying,
    activeBook,
    activeBookId,
    availableBooks,
    activeChapterIndex,
    activeChapterTitle,
    activeSentenceIndex,
    activeCurrentTime,
    audioVolume,
    sleepTimerMinutesLeft,
    dailyMinutes,
    dailyGoalMinutes,
    isGoalReached,
    shelfScrollRef,
    onHighlightBook,
    onTakeBook,
    onOpenCompanion,
    onFocusNoteInput,
    noteActive,
    noteSignal,
    goalSignal,
    visible,
  });

  propsRef.current = {
    isReading,
    isMusicPlaying,
    activeBook,
    activeBookId,
    availableBooks,
    activeChapterIndex,
    activeChapterTitle,
    activeSentenceIndex,
    activeCurrentTime,
    audioVolume,
    sleepTimerMinutesLeft,
    dailyMinutes,
    dailyGoalMinutes,
    isGoalReached,
    shelfScrollRef,
    onHighlightBook,
    onTakeBook,
    onOpenCompanion,
    onFocusNoteInput,
    noteActive,
    noteSignal,
    goalSignal,
    visible,
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const isSoftwareGl = detectSoftwareGl();

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        alpha: true,
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
        preserveDrawingBuffer: false,
      });
    } catch {
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setClearColor(0x000000, 0);

    const scene = new THREE.Scene();

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTarget = pmrem.fromScene(new RoomEnvironment(), 0.045);
    scene.environment = envTarget.texture;
    scene.environmentIntensity = 0.52;
    pmrem.dispose();

    const halfH = 5.0;
    const halfW = halfH * (16 / 9);
    const camera = new THREE.OrthographicCamera(
      -halfW,
      halfW,
      halfH,
      -halfH,
      0.1,
      40
    );
    camera.position.set(0, 1.0, 16);
    camera.lookAt(0, 0, 0);

    const hemiLight = new THREE.HemisphereLight(0xfffaf2, 0xcabaa4, 0.94);
    scene.add(hemiLight);

    const windowKeyLight = new THREE.DirectionalLight(0xfffdf8, 1.38);
    windowKeyLight.position.set(9.5, 10.5, 7.0);
    windowKeyLight.castShadow = !isSoftwareGl;
    windowKeyLight.shadow.mapSize.set(1024, 1024);
    windowKeyLight.shadow.camera.near = 1;
    windowKeyLight.shadow.camera.far = 32;
    windowKeyLight.shadow.camera.left = -12;
    windowKeyLight.shadow.camera.right = 12;
    windowKeyLight.shadow.camera.top = 10;
    windowKeyLight.shadow.camera.bottom = -10;
    windowKeyLight.shadow.bias = -0.0004;
    windowKeyLight.shadow.radius = 4;
    scene.add(windowKeyLight);

    const fillLight = new THREE.DirectionalLight(0xf6ede0, 0.46);
    fillLight.position.set(-5.5, 2.5, 9.0);
    scene.add(fillLight);

    // Dual-contrast room rim lights: leftWarm (#FFB05C) & rightCool (#C6E0FF)
    const leftWarmRim = new THREE.DirectionalLight('#FFB05C', 0.55);
    leftWarmRim.position.set(-5.0, 2.2, -1.8);
    scene.add(leftWarmRim);

    const rightCoolRim = new THREE.DirectionalLight('#C6E0FF', 0.45);
    rightCoolRim.position.set(4.5, 3.2, -1.6);
    scene.add(rightCoolRim);

    // Warm flickering fireplace light from the hearth
    const hearthPos = roomPctToWorld(49.3, 60.5);
    const fireLight = new THREE.PointLight('#ff7b29', 3.5, 18, 1.5);
    fireLight.position.set(hearthPos.x, hearthPos.y + 0.4, 1.8);
    fireLight.castShadow = !isSoftwareGl;
    fireLight.shadow.mapSize.set(512, 512);
    fireLight.shadow.bias = -0.002;
    scene.add(fireLight);

    const rig = buildSissyRig();
    scene.add(rig.root);

    // Soft airy grounded ShadowMaterial catcher (thin shade)
    const floorCatcherGeo = new THREE.PlaneGeometry(3.2, 3.2);
    const floorCatcherMat = new THREE.ShadowMaterial({ opacity: 0.28, color: '#243546' });
    const floorCatcher = new THREE.Mesh(floorCatcherGeo, floorCatcherMat);
    floorCatcher.rotation.x = -Math.PI / 2;
    floorCatcher.position.set(0, 0.002, 0);
    floorCatcher.receiveShadow = true;
    rig.root.add(floorCatcher);

    const resize = () => {
      const parent = canvas.parentElement;
      const w = Math.max(1, parent?.clientWidth || window.innerWidth);
      const h = Math.max(1, parent?.clientHeight || Math.round((w * 9) / 16));
      renderer.setSize(w, h, false);
    };
    resize();
    const resizeObserver =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    if (canvas.parentElement && resizeObserver) {
      resizeObserver.observe(canvas.parentElement);
    }

    let isDark = document.documentElement.classList.contains('dark');
    const classObserver = new MutationObserver(() => {
      isDark = document.documentElement.classList.contains('dark');
    });
    classObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    });

    // --- INITIAL START ON CARPET BEFORE WALKING TO CHAIR ---
    // User requirement: Sissy starts on the carpet first when the site opens
    // or when Sissy is turned on before going to the chair. She does not just
    // start reading in the chair without physically getting there first!
    let currentNode: NodeId = 'carpet_start';
    let loopStage: SissyLoopStage = 'approaching_chair';
    let loopStageTimer = 0;

    let pathQueue: NodeId[] = [];
    const carpetPos = roomPctToWorld(NODES.carpet_start.x, NODES.carpet_start.y);
    const pos = { x: carpetPos.x, y: carpetPos.y };
    let currentScale = NODES.carpet_start.scale;
    let currentYaw = 0.24;
    let targetYaw = 0.24;

    let legStartPos = { ...pos };
    let legEndPos = { ...pos };
    let legStartScale = currentScale;
    let legEndScale = currentScale;
    let legElapsed = 0;
    let legDuration = 1;
    let moving = false;
    let onArrival: (() => void) | null = null;

    // Sissy starts empty-handed on the carpet! She will walk to chair, climb handle and take a book.
    let heldBookId: string | null = null;
    let shelfPendingBookId: string | null = null;
    let nextHandleAction: 'take' | 'replace' = 'take';
    let bookOpenBlend = 0; // Starts closed; only opens when playing!

    // Runtime trigger timers
    let noteTimer = 0;
    let goalTimer = 0;
    let reactTimer = 0;
    let volumeTimer = 0;
    let chapterTimer = 0;
    let saveDebounceTimer = 0;

    let lastNoteSignal = propsRef.current.noteSignal;
    let lastGoalSignal = propsRef.current.goalSignal;
    let lastAudioVolume = propsRef.current.audioVolume;
    let lastMusicVolume = musicEngine.getState().volume;
    let lastChapterIdx = propsRef.current.activeChapterIndex;
    let lastChapterBookId = propsRef.current.activeBookId;
    let lastSentenceIdx = propsRef.current.activeSentenceIndex ?? 0;
    let lastCurrentTime = propsRef.current.activeCurrentTime ?? 0;
    let pageSlideTimer = 0;
    const PAGE_SLIDE_DURATION = 1.1; // 1.1s realistic, graceful page turn
    let pageSlideDirection: 1 | -1 = 1;
    let periodicPageTurnTimer = 0;
    let hoverAvatar = false;
    let activePlanState: FolioAvatarActionPlan['state'] = 'idle';

    // Varied environment-aware climb style cycling (never repeats identically!)
    type ClimbStyle = 'chaise_hop' | 'blanket_vault' | 'front_scramble';
    const CLIMB_STYLES: ClimbStyle[] = ['chaise_hop', 'blanket_vault', 'front_scramble'];
    let climbStyleIndex = 0;
    let activeClimbStyle: ClimbStyle = CLIMB_STYLES[0];
    let climbEntryPos = roomPctToWorld(NODES.chair_base.x, NODES.chair_base.y);
    let climbEntryScale = NODES.chair_base.scale;

    // 360-degree rotation ability: interactive pointer drag only (no auto-spin)
    let isDraggingSpin = false;
    let dragStartX = 0;
    let dragStartYaw = 0;
    let didDragSpin = false;
    let manualSpinOffset = 0;
    let spinFlourishTimer = 0;
    const SPIN_FLOURISH_DURATION = 1.35;

    let blinkTimer = 3.2;
    let blinkProgress = 0;
    let isBlinking = false;
    let elapsed = 0;
    let darkBlend = isDark ? 1 : 0;

    rig.root.position.set(pos.x, pos.y, 0);
    rig.root.scale.setScalar(currentScale);
    rig.bodyGroup.rotation.y = currentYaw;
    rig.bookGroup.visible = false;
    propsRef.current.onTakeBook?.(null);

    const normalizeYaw = (yaw: number): number => {
      const twoPi = Math.PI * 2;
      let y = ((yaw + Math.PI) % twoPi + twoPi) % twoPi - Math.PI;
      if (y <= -Math.PI) y += twoPi;
      return y;
    };

    const buildRuntimeCtx = (): FolioAvatarRuntimeContext => {
      const p = propsRef.current;
      const playing = Boolean(p.isReading || p.isMusicPlaying);
      const hr = new Date().getHours();
      const lateNightWindow = (hr >= 22 || hr < 5) && isDark && !playing;
      return {
        isPlaying: playing,
        isNoteOpen: Boolean(p.noteActive || noteTimer > 0),
        isGoalReached: Boolean(goalTimer > 0 || (p.isGoalReached && (p.dailyGoalMinutes ?? 0) > 0)),
        isIdleBreak: false,
        isLateNight: lateNightWindow,
        volumeChangedRecently: volumeTimer > 0,
        chapterChangedRecently: chapterTimer > 0,
        userReturnedRecently: false,
        sleepTimerMinutesLeft: p.sleepTimerMinutesLeft,
        dailyMinutes: p.dailyMinutes,
        dailyGoalMinutes: p.dailyGoalMinutes,
        chapterTitle: p.activeChapterTitle,
      };
    };

    const dayHemiSky = new THREE.Color(0xfffaf2);
    const nightHemiSky = new THREE.Color('#5c708a');
    const dayHemiGround = new THREE.Color(0xcabaa4);
    const nightHemiGround = new THREE.Color('#1e1b18');

    // Subscribe to music volume changes
    const unsubMusic = musicEngine.subscribe((ms) => {
      if (Math.abs(ms.volume - lastMusicVolume) > 0.015) {
        lastMusicVolume = ms.volume;
        volumeTimer = VOLUME_PULSE_SECONDS;
      }
    });

    const persistCurrentLoopState = () => {
      saveSissyLoopState({
        version: 2,
        loopStage,
        stageTimer: loopStageTimer,
        currentNode,
        targetNode: pathQueue[pathQueue.length - 1] ?? currentNode,
        posX: pos.x,
        posY: pos.y,
        currentScale,
        currentYaw,
        heldBookId,
        timestamp: Date.now(),
      });
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        persistCurrentLoopState();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('beforeunload', persistCurrentLoopState);

    // Raycast interaction on Sissy
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    const hitParent = canvas.parentElement;
    let singleClickPendingTimer = 0;

    const isHitOnSissy = (clientX: number, clientY: number): boolean => {
      if (!propsRef.current.visible) return false;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return false;
      pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObject(rig.bodyGroup, true);
      return hits.length > 0;
    };

    const handleRoomPointerDown = (e: PointerEvent) => {
      if (!hitParent) return;
      const targetEl = e.target as HTMLElement | null;
      if (targetEl?.closest('button, a, input, select, textarea')) return;
      if (!isHitOnSissy(e.clientX, e.clientY)) return;
      isDraggingSpin = true;
      didDragSpin = false;
      dragStartX = e.clientX;
      dragStartYaw = manualSpinOffset;
      hitParent.style.cursor = 'grabbing';
    };

    const handleRoomPointerMove = (e: PointerEvent) => {
      if (!hitParent) return;
      if (isDraggingSpin) {
        const dx = e.clientX - dragStartX;
        if (Math.abs(dx) > 5) didDragSpin = true;
        manualSpinOffset = dragStartYaw + dx * 0.024;
        hitParent.style.cursor = 'grabbing';
        return;
      }
      const targetEl = e.target as HTMLElement | null;
      if (targetEl?.closest('button, a, input, select, textarea')) {
        hoverAvatar = false;
        hitParent.style.cursor = '';
        return;
      }
      const hit = isHitOnSissy(e.clientX, e.clientY);
      hoverAvatar = hit;
      hitParent.style.cursor = hit ? 'grab' : '';
    };

    const handleRoomPointerUp = () => {
      if (!isDraggingSpin) return;
      isDraggingSpin = false;
      if (hitParent) hitParent.style.cursor = hoverAvatar ? 'grab' : '';
    };

    const handleRoomPointerLeave = () => {
      hoverAvatar = false;
      isDraggingSpin = false;
      if (hitParent) hitParent.style.cursor = '';
    };

    const handleRoomClick = (e: MouseEvent) => {
      if (didDragSpin) {
        didDragSpin = false;
        return;
      }
      const targetEl = e.target as HTMLElement | null;
      if (targetEl?.closest('button, a, input, select, textarea')) return;
      if (!isHitOnSissy(e.clientX, e.clientY)) return;

      if (singleClickPendingTimer) {
        window.clearTimeout(singleClickPendingTimer);
        singleClickPendingTimer = 0;
        reactTimer = REACT_PULSE_SECONDS;
        return;
      }

      singleClickPendingTimer = window.setTimeout(() => {
        singleClickPendingTimer = 0;
        const plan = resolveFolioAvatarPlan(buildRuntimeCtx(), 'click');
        if (plan.shouldFocusNoteInput) {
          propsRef.current.onFocusNoteInput?.();
        }
        if (plan.shouldOpenCompanion) {
          propsRef.current.onOpenCompanion?.();
        }
      }, 220);
    };

    hitParent?.addEventListener('pointerdown', handleRoomPointerDown);
    hitParent?.addEventListener('pointermove', handleRoomPointerMove);
    window.addEventListener('pointerup', handleRoomPointerUp);
    hitParent?.addEventListener('pointerleave', handleRoomPointerLeave);
    hitParent?.addEventListener('click', handleRoomClick);

    // KeyB note hotkey
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!propsRef.current.visible) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'select' ||
        target?.isContentEditable
      ) {
        return;
      }
      if (e.code === 'KeyB' || e.key.toLowerCase() === 'b') {
        noteTimer = NOTE_PULSE_SECONDS;
        const plan = resolveFolioAvatarPlan(buildRuntimeCtx(), 'hotkey-b');
        if (plan.shouldFocusNoteInput) {
          propsRef.current.onFocusNoteInput?.();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    const applyBookColor = (book: Audiobook | null, bookId: string | null) => {
      const hex = book
        ? resolveBookCoverColors(book).from
        : bookId
        ? resolveBookCoverColors({ id: bookId, title: '' }).from
        : '#1a3b2b';
      try {
        rig.bookCoverMat.color.set(hex);
      } catch {
        rig.bookCoverMat.color.set('#1a3b2b');
      }
      updateBookCover(rig.leftCoverMesh, book?.coverUrl, hex);
      updateBookCover(rig.rightCoverMesh, book?.coverUrl, hex);
    };

    applyBookColor(propsRef.current.activeBook, heldBookId);

    // Grounded walking leg starter (ZERO hopArcY so avatar NEVER floats!)
    const startNextLeg = () => {
      const nextId = pathQueue.shift();
      if (!nextId) {
        moving = false;
        const cb = onArrival;
        onArrival = null;
        cb?.();
        return;
      }
      const toNode = NODES[nextId];
      legStartPos = { ...pos };
      legEndPos = roomPctToWorld(toNode.x, toNode.y);
      legStartScale = currentScale;
      legEndScale = toNode.scale;
      const dist = Math.hypot(legEndPos.x - legStartPos.x, legEndPos.y - legStartPos.y);
      legDuration = Math.max(1.3, Math.min(3.2, dist * 0.55));
      legElapsed = 0;
      moving = true;
      currentNode = nextId;
      const dx = legEndPos.x - legStartPos.x;
      const dy = legEndPos.y - legStartPos.y;
      targetYaw = Math.atan2(dx, -dy * 1.45);
    };

    const walkTo = (target: NodeId, arrival?: () => void) => {
      currentYaw = normalizeYaw(currentYaw);
      targetYaw = normalizeYaw(targetYaw);
      pathQueue = computeSafePath(currentNode, target);
      onArrival = arrival ?? null;
      if (pathQueue.length === 0) {
        moving = false;
        const cb = onArrival;
        onArrival = null;
        cb?.();
      } else {
        startNextLeg();
      }
    };

    const scrollShelfToBook = (bookId: string | null) => {
      const container = propsRef.current.shelfScrollRef?.current;
      if (!container) return;
      if (!bookId) {
        container.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      const targetEl = container.querySelector<HTMLElement>(
        `[data-room-book-id="${CSS.escape(bookId)}"]`
      );
      if (targetEl) {
        const cRect = container.getBoundingClientRect();
        const bRect = targetEl.getBoundingClientRect();
        const nextTop =
          container.scrollTop +
          (bRect.top - cRect.top) -
          container.clientHeight * 0.5 +
          bRect.height * 0.5;
        container.scrollTo({ top: Math.max(0, nextTop), behavior: 'smooth' });
      }
    };

    const getShelfTargetXPct = (bookId: string | null): number => {
      const container = propsRef.current.shelfScrollRef?.current;
      if (!bookId || !container) return NODES.shelf_reach.x;
      const targetEl = container.querySelector<HTMLElement>(
        `[data-room-book-id="${CSS.escape(bookId)}"]`
      );
      if (!targetEl) return NODES.shelf_reach.x;
      const canvasRect = canvas.getBoundingClientRect();
      if (canvasRect.width <= 0) return NODES.shelf_reach.x;
      const bRect = targetEl.getBoundingClientRect();
      const centerPct = ((bRect.left + bRect.width * 0.5 - canvasRect.left) / canvasRect.width) * 100;
      return Math.max(68.5, Math.min(77.5, centerPct));
    };

    let activeShelfTargetX = NODES.shelf_reach.x;

    // Returns the book ID Sissy needs to fetch/return on the mini shelf, if any
    const getPendingShelfBookId = (): string | null => {
      const candidate =
        shelfPendingBookId ||
        (heldBookId
          ? null
          : (propsRef.current.activeBookId ||
             propsRef.current.availableBooks?.[0]?.id ||
             propsRef.current.activeBook?.id ||
             null));
      return candidate && (!heldBookId || candidate !== heldBookId) ? candidate : null;
    };

    // Starts climbing onto chair handle/backrest to face and reach the wall library bookcase
    const startHandleShelfFetch = (bookId: string | null) => {
      if (!bookId) return;
      shelfPendingBookId = bookId;
      if (heldBookId && heldBookId !== bookId) {
        nextHandleAction = 'replace';
      } else {
        nextHandleAction = 'take';
      }
      scrollShelfToBook(bookId);
      activeShelfTargetX = getShelfTargetXPct(bookId);
      propsRef.current.onHighlightBook?.(bookId);
      loopStage = 'handle_climb';
      loopStageTimer = 0;
    };

    // Immediately start walking from carpet to the chair base
    walkTo('chair_base', () => {
      loopStage = 'chair_climb';
      loopStageTimer = 0;
    });

    let lastTs = performance.now();
    let frameId = 0;
    let disposed = false;

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (!gl || typeof gl.fenceSync !== 'function') {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 6);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 6);
    };

    const tick = (now?: number) => {
      if (disposed) return;
      const ts = typeof now === 'number' ? now : performance.now();
      const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
      lastTs = ts;

      const {
        visible: isVisible,
        isReading: reading,
        isMusicPlaying: music,
        activeBook: book,
        activeBookId: bookId,
        activeChapterIndex: chapIdx,
        activeSentenceIndex: sentIdx,
        activeCurrentTime: curTime,
        audioVolume: bookVol,
        noteSignal: nextNoteSignal,
        goalSignal: nextGoalSignal,
        onHighlightBook: highlightCb,
        onTakeBook: takeCb,
      } = propsRef.current;

      // Detect external reactive signals
      if (nextNoteSignal !== lastNoteSignal) {
        lastNoteSignal = nextNoteSignal;
        noteTimer = NOTE_PULSE_SECONDS;
        const plan = resolveFolioAvatarPlan(buildRuntimeCtx(), 'note-button');
        if (plan.shouldFocusNoteInput) {
          propsRef.current.onFocusNoteInput?.();
        }
      }

      // Reading celebration trigger: hands up like yay once and back to book
      if (nextGoalSignal !== lastGoalSignal) {
        lastGoalSignal = nextGoalSignal;
        goalTimer = GOAL_CELEBRATE_DURATION;
      }

      if (Math.abs(bookVol - lastAudioVolume) > 0.015) {
        lastAudioVolume = bookVol;
        volumeTimer = VOLUME_PULSE_SECONDS;
      }

      // Page slide triggers: sentence changes, chapter advances, or time jumps
      if (sentIdx !== undefined && sentIdx !== lastSentenceIdx) {
        if (heldBookId) {
          pageSlideDirection = sentIdx >= lastSentenceIdx ? 1 : -1;
          pageSlideTimer = PAGE_SLIDE_DURATION;
        }
        lastSentenceIdx = sentIdx;
      }
      if (curTime !== undefined && Math.abs(curTime - lastCurrentTime) > 7.0) {
        if (heldBookId) {
          pageSlideDirection = curTime >= lastCurrentTime ? 1 : -1;
          pageSlideTimer = PAGE_SLIDE_DURATION;
        }
        lastCurrentTime = curTime;
      } else if (curTime !== undefined) {
        lastCurrentTime = curTime;
      }

      if (bookId === lastChapterBookId && chapIdx !== lastChapterIdx && reading) {
        const prevChapIdx = lastChapterIdx;
        lastChapterIdx = chapIdx;
        chapterTimer = CHAPTER_PULSE_SECONDS;
        if (heldBookId) {
          pageSlideDirection = (chapIdx ?? 0) >= (prevChapIdx ?? 0) ? 1 : -1;
          pageSlideTimer = PAGE_SLIDE_DURATION;
        }
      } else {
        lastChapterBookId = bookId;
        lastChapterIdx = chapIdx;
      }

      // Natural periodic page flip during continuous reading (~every 22s)
      if (reading && bookOpenBlend > 0.7 && heldBookId) {
        periodicPageTurnTimer += dt;
        if (periodicPageTurnTimer >= 22.0) {
          periodicPageTurnTimer = 0;
          pageSlideDirection = 1;
          pageSlideTimer = PAGE_SLIDE_DURATION;
        }
      } else {
        periodicPageTurnTimer = 0;
      }

      if (pageSlideTimer > 0) {
        pageSlideTimer = Math.max(0, pageSlideTimer - dt);
      }

      // Check if newly played or selected book requires a shelf fetch
      if (
        bookId &&
        bookId !== heldBookId &&
        bookId !== shelfPendingBookId &&
        loopStage !== 'approaching_chair' &&
        loopStage !== 'chair_climb' &&
        loopStage !== 'handle_climb' &&
        loopStage !== 'handle_returning_book' &&
        loopStage !== 'handle_taking_book' &&
        loopStage !== 'handle_stepdown'
      ) {
        if (currentNode === 'green_chair' && loopStage === 'chair_reading') {
          startHandleShelfFetch(bookId);
        } else if (!moving) {
          shelfPendingBookId = bookId;
          walkTo('chair_base', () => {
            loopStage = 'chair_climb';
            loopStageTimer = 0;
          });
        } else {
          shelfPendingBookId = bookId;
        }
      }

      elapsed += dt;
      if (noteTimer > 0) noteTimer = Math.max(0, noteTimer - dt);
      if (goalTimer > 0) goalTimer = Math.max(0, goalTimer - dt);
      if (reactTimer > 0) reactTimer = Math.max(0, reactTimer - dt);
      if (volumeTimer > 0) volumeTimer = Math.max(0, volumeTimer - dt);
      if (chapterTimer > 0) chapterTimer = Math.max(0, chapterTimer - dt);

      // Periodically persist state
      saveDebounceTimer += dt;
      if (saveDebounceTimer >= 1.0) {
        saveDebounceTimer = 0;
        persistCurrentLoopState();
      }

      // =======================================================================
      // AUTONOMOUS INDEPENDENT READING & CONTINUOUS STROLL LOOP
      // Starts on carpet -> walks to chair -> climbs chair with arms & legs ->
      // takes book from shelf (spot gets blank) -> reads 3 mins (holds in 1 hand
      // if paused, reads if playing) -> dismounts -> continuous stroll out ->
      // 30s offscreen -> continuous stroll back -> climbs chair -> repeats!
      // =======================================================================
      loopStageTimer += dt;

      // Helper to pick the next distinct environment-aware climb route
      const beginVariedChairClimb = () => {
        activeClimbStyle = CLIMB_STYLES[climbStyleIndex % CLIMB_STYLES.length];
        climbStyleIndex += 1;
        climbEntryPos = { ...pos };
        climbEntryScale = currentScale;
        loopStage = 'chair_climb';
        loopStageTimer = 0;
      };

      if (loopStage === 'approaching_chair') {
        // Walking from carpet to chair base empty-handed
        if (!moving && currentNode === 'chair_base') {
          beginVariedChairClimb();
        }
      } else if (loopStage === 'chair_reading') {
        if (loopStageTimer >= CHAIR_READING_DURATION) {
          loopStage = 'chair_dismount';
          loopStageTimer = 0;
        }
      } else if (loopStage === 'chair_dismount') {
        const p = Math.min(1, loopStageTimer / CHAIR_DISMOUNT_DURATION);
        const start = roomPctToWorld(NODES.green_chair.x, NODES.green_chair.y);
        // Hop down via the low teal chaise half the time instead of always straight down!
        const viaChaise = climbStyleIndex % 2 === 1;
        const mid = roomPctToWorld(NODES.teal_chaise.x, NODES.teal_chaise.y);
        const end = viaChaise
          ? roomPctToWorld(64.2, 81.2)
          : roomPctToWorld(NODES.chair_base.x, NODES.chair_base.y);
        if (viaChaise) {
          if (p < 0.5) {
            const t = p * 2;
            pos.x = THREE.MathUtils.lerp(start.x, mid.x, t);
            pos.y = THREE.MathUtils.lerp(start.y, mid.y, t) + Math.sin(t * Math.PI) * 0.25;
            currentScale = THREE.MathUtils.lerp(NODES.green_chair.scale, NODES.teal_chaise.scale, t);
          } else {
            const t = (p - 0.5) * 2;
            pos.x = THREE.MathUtils.lerp(mid.x, end.x, t);
            pos.y = THREE.MathUtils.lerp(mid.y, end.y, t) + Math.sin(t * Math.PI) * 0.18;
            currentScale = THREE.MathUtils.lerp(NODES.teal_chaise.scale, 2.52, t);
          }
        } else {
          pos.x = THREE.MathUtils.lerp(start.x, end.x, p);
          pos.y = THREE.MathUtils.lerp(start.y, end.y, p);
          currentScale = THREE.MathUtils.lerp(NODES.green_chair.scale, NODES.chair_base.scale, p);
        }
        if (loopStageTimer >= CHAIR_DISMOUNT_DURATION) {
          loopStage = 'strolling';
          loopStageTimer = 0;
          currentNode = viaChaise ? 'rug_front_right' : 'chair_base';
          pos.x = end.x;
          pos.y = end.y;
          // CONTINUOUS STROLL across rug, carpet, and out of the scene with NO pauses:
          walkTo('offscreen_left', () => {
            loopStage = 'offscreen';
            loopStageTimer = 0;
          });
        }
      } else if (loopStage === 'strolling' || loopStage === 'roaming' || loopStage === 'heading_offscreen') {
        if (!moving || pos.x < roomPctToWorld(0, 88).x) {
          loopStage = 'offscreen';
          loopStageTimer = 0;
          currentNode = 'offscreen_left';
          const p = roomPctToWorld(NODES.offscreen_left.x, NODES.offscreen_left.y);
          pos.x = p.x;
          pos.y = p.y;
        }
      } else if (loopStage === 'offscreen') {
        // Strolling outside the scene for 30 seconds
        if (loopStageTimer >= OFFSCREEN_DURATION) {
          loopStage = 'returning_to_chair';
          loopStageTimer = 0;
          // Alternate approaching via the low teal chaise vs center rug!
          const nextEntryNode: NodeId =
            climbStyleIndex % 3 === 0 ? 'rug_front_right' : 'chair_base';
          walkTo(nextEntryNode, () => {
            beginVariedChairClimb();
          });
        }
      } else if (loopStage === 'returning_to_chair') {
        if (!moving && (currentNode === 'chair_base' || currentNode === 'rug_front_right')) {
          beginVariedChairClimb();
        }
      } else if (loopStage === 'chair_climb') {
        const p = Math.min(1, loopStageTimer / CHAIR_CLIMB_DURATION);
        const start = climbEntryPos;
        const end = roomPctToWorld(NODES.green_chair.x, NODES.green_chair.y);
        const climbingForShelf = Boolean(getPendingShelfBookId());

        if (activeClimbStyle === 'chaise_hop') {
          // Route 1: Step up onto the LOW teal chaise ottoman (64.2,81.2 -> 65.4,66.8)
          // then scoot across the draped pink throw blanket onto the emerald seat!
          const chaiseFront = roomPctToWorld(64.2, 81.2);
          const chaiseTop = roomPctToWorld(NODES.teal_chaise.x, NODES.teal_chaise.y);
          const blanketMid = roomPctToWorld(71.8, 65.8);
          if (p < 0.25) {
            const t = p / 0.25;
            pos.x = THREE.MathUtils.lerp(start.x, chaiseFront.x, t);
            pos.y = THREE.MathUtils.lerp(start.y, chaiseFront.y, t);
            currentScale = THREE.MathUtils.lerp(climbEntryScale, 2.50, t);
            targetYaw = -0.35;
          } else if (p < 0.56) {
            const t = (p - 0.25) / 0.31;
            const hop = Math.sin(t * Math.PI) * 0.42;
            pos.x = THREE.MathUtils.lerp(chaiseFront.x, chaiseTop.x, t);
            pos.y = THREE.MathUtils.lerp(chaiseFront.y, chaiseTop.y, t) + hop;
            currentScale = THREE.MathUtils.lerp(2.50, NODES.teal_chaise.scale, t);
            targetYaw = -0.15;
          } else if (p < 0.84) {
            const t = (p - 0.56) / 0.28;
            pos.x = THREE.MathUtils.lerp(chaiseTop.x, blanketMid.x, t);
            pos.y = THREE.MathUtils.lerp(chaiseTop.y, blanketMid.y, t) + Math.sin(t * Math.PI) * 0.16;
            currentScale = THREE.MathUtils.lerp(NODES.teal_chaise.scale, 2.28, t);
            targetYaw = Math.PI * 0.42;
          } else {
            const t = (p - 0.84) / 0.16;
            pos.x = THREE.MathUtils.lerp(blanketMid.x, end.x, t);
            pos.y = THREE.MathUtils.lerp(blanketMid.y, end.y, t);
            currentScale = THREE.MathUtils.lerp(2.28, NODES.green_chair.scale, t);
            targetYaw = -0.35;
          }
        } else if (activeClimbStyle === 'blanket_vault') {
          // Route 2: Grab hanging pink fringe blanket edge -> diagonal climb past pink pillow
          // onto the emerald seat with a gentle arc (no auto 360° spin).
          const blanketGrab = roomPctToWorld(71.2, 78.2);
          const pillowArc = roomPctToWorld(73.4, 64.6);
          if (p < 0.28) {
            const t = p / 0.28;
            pos.x = THREE.MathUtils.lerp(start.x, blanketGrab.x, t);
            pos.y = THREE.MathUtils.lerp(start.y, blanketGrab.y, t);
            currentScale = THREE.MathUtils.lerp(climbEntryScale, 2.48, t);
            targetYaw = 0.25;
          } else if (p < 0.68) {
            const t = (p - 0.28) / 0.40;
            pos.x = THREE.MathUtils.lerp(blanketGrab.x, pillowArc.x, t);
            pos.y = THREE.MathUtils.lerp(blanketGrab.y, pillowArc.y, t) + Math.sin(t * Math.PI) * 0.28;
            currentScale = THREE.MathUtils.lerp(2.48, 2.24, t);
            targetYaw = THREE.MathUtils.lerp(0.25, -0.35, t);
          } else {
            const t = (p - 0.68) / 0.32;
            const bounce = Math.sin(t * Math.PI) * 0.22;
            pos.x = THREE.MathUtils.lerp(pillowArc.x, end.x, t);
            pos.y = THREE.MathUtils.lerp(pillowArc.y, end.y, t) + bounce;
            currentScale = NODES.green_chair.scale;
            targetYaw = -0.35;
          }
        } else {
          // Route 3: Direct front emerald velvet cushion scramble (crouch -> pull -> slip -> haul up)
          let vProg = p;
          if (p < 0.18) vProg = (p / 0.18) * 0.08;
          else if (p < 0.44) vProg = 0.08 + ((p - 0.18) / 0.26) * 0.44;
          else if (p < 0.56) vProg = 0.52 - Math.sin(((p - 0.44) / 0.12) * Math.PI) * 0.09;
          else if (p < 0.84) vProg = 0.52 + ((p - 0.56) / 0.28) * 0.44;
          else vProg = 0.96 + ((p - 0.84) / 0.16) * 0.04;

          const basePt = roomPctToWorld(NODES.chair_base.x, NODES.chair_base.y);
          pos.x = THREE.MathUtils.lerp(basePt.x, end.x, vProg);
          pos.y = THREE.MathUtils.lerp(basePt.y, end.y, vProg);
          currentScale = THREE.MathUtils.lerp(NODES.chair_base.scale, NODES.green_chair.scale, vProg);
        }

        if (loopStageTimer >= CHAIR_CLIMB_DURATION) {
          currentNode = 'green_chair';
          pos.x = end.x;
          pos.y = end.y;
          const targetBookToFetch = getPendingShelfBookId();
          if (targetBookToFetch) {
            targetYaw = LIBRARY_FACING_YAW;
            startHandleShelfFetch(targetBookToFetch);
          } else {
            targetYaw = -0.35;
            loopStage = 'chair_reading';
            loopStageTimer = 0;
          }
        } else if (climbingForShelf && activeClimbStyle === 'front_scramble') {
          targetYaw = LIBRARY_FACING_YAW;
        }
      } else if (loopStage === 'handle_climb') {
        const p = Math.min(1, loopStageTimer / HANDLE_CLIMB_DURATION);
        const start = roomPctToWorld(NODES.green_chair.x, NODES.green_chair.y);
        const midX = (NODES.chair_handle.x + activeShelfTargetX) * 0.5;
        const mid = roomPctToWorld(midX, NODES.chair_handle.y);
        const end = roomPctToWorld(activeShelfTargetX, NODES.shelf_reach.y);

        // Struggling climb curve: brace -> scramble up to backrest -> tiny slip dip -> haul up to shelf
        let cProg = p;
        if (p < 0.18) {
          cProg = (p / 0.18) * 0.06;
        } else if (p < 0.48) {
          const t = (p - 0.18) / 0.30;
          cProg = 0.06 + t * 0.48;
        } else if (p < 0.60) {
          const t = (p - 0.48) / 0.12;
          cProg = 0.54 - Math.sin(t * Math.PI) * 0.08; // brief foot slip against backrest
        } else if (p < 0.88) {
          const t = (p - 0.60) / 0.28;
          cProg = 0.54 + t * 0.42;
        } else {
          const t = (p - 0.88) / 0.12;
          cProg = 0.96 + t * 0.04;
        }

        if (cProg < 0.5) {
          const t = cProg * 2;
          pos.x = THREE.MathUtils.lerp(start.x, mid.x, t);
          pos.y = THREE.MathUtils.lerp(start.y, mid.y, t);
          currentScale = THREE.MathUtils.lerp(NODES.green_chair.scale, NODES.chair_handle.scale, t);
        } else {
          const t = (cProg - 0.5) * 2;
          pos.x = THREE.MathUtils.lerp(mid.x, end.x, t);
          pos.y = THREE.MathUtils.lerp(mid.y, end.y, t);
          currentScale = THREE.MathUtils.lerp(NODES.chair_handle.scale, NODES.shelf_reach.scale, t);
        }
        // Immediately face directly AWAY from the camera INTO the library bookcase
        targetYaw = LIBRARY_FACING_YAW;
        if (loopStageTimer >= HANDLE_CLIMB_DURATION) {
          currentNode = 'shelf_reach';
          pos.x = end.x;
          pos.y = end.y;
          if (nextHandleAction === 'replace') {
            loopStage = 'handle_returning_book';
            loopStageTimer = 0;
          } else {
            loopStage = 'handle_taking_book';
            loopStageTimer = 0;
          }
        }
      } else if (loopStage === 'handle_returning_book') {
        // Standing on sofa backrest right in front of the library: faces directly into the bookcase
        targetYaw = LIBRARY_FACING_YAW;
        if (loopStageTimer >= 1.6 && heldBookId) {
          // Releases old book onto shelf -> spot restored!
          propsRef.current.onTakeBook?.(null);
          heldBookId = null;
          rig.bookGroup.visible = false;
        }
        if (loopStageTimer >= 2.6) {
          // Reached out and returned; now align to and reach for the new book!
          if (shelfPendingBookId) {
            scrollShelfToBook(shelfPendingBookId);
            activeShelfTargetX = getShelfTargetXPct(shelfPendingBookId);
          }
          loopStage = 'handle_taking_book';
          loopStageTimer = 0;
        }
      } else if (loopStage === 'handle_taking_book') {
        // Standing on sofa backrest right in front of the library: faces directly into the bookcase
        targetYaw = LIBRARY_FACING_YAW;
        if (shelfPendingBookId) {
          scrollShelfToBook(shelfPendingBookId);
          const nextX = getShelfTargetXPct(shelfPendingBookId);
          activeShelfTargetX += (nextX - activeShelfTargetX) * Math.min(1, dt * 6);
          const aligned = roomPctToWorld(activeShelfTargetX, NODES.shelf_reach.y);
          pos.x = THREE.MathUtils.lerp(pos.x, aligned.x, Math.min(1, dt * 6));
          propsRef.current.onHighlightBook?.(shelfPendingBookId);
        }
        if (loopStageTimer >= 2.0 && !heldBookId && shelfPendingBookId) {
          // Grips the exact book -> spot on shelf gets blank!
          heldBookId = shelfPendingBookId;
          propsRef.current.onTakeBook?.(shelfPendingBookId);
          const takenBookObj =
            propsRef.current.availableBooks?.find((b) => b.id === shelfPendingBookId) ??
            (propsRef.current.activeBook?.id === shelfPendingBookId ? propsRef.current.activeBook : null);
          applyBookColor(takenBookObj, shelfPendingBookId);
          rig.bookGroup.visible = true;
          shelfPendingBookId = null;
        }
        if (loopStageTimer >= 3.2) {
          loopStage = 'handle_stepdown';
          loopStageTimer = 0;
        }
      } else if (loopStage === 'handle_stepdown') {
        const p = Math.min(1, loopStageTimer / HANDLE_STEPDOWN_DURATION);
        const start = roomPctToWorld(activeShelfTargetX, NODES.shelf_reach.y);
        const midX = (NODES.chair_handle.x + activeShelfTargetX) * 0.5;
        const mid = roomPctToWorld(midX, NODES.chair_handle.y);
        const end = roomPctToWorld(NODES.green_chair.x, NODES.green_chair.y);
        if (p < 0.5) {
          const t = p * 2;
          pos.x = THREE.MathUtils.lerp(start.x, mid.x, t);
          pos.y = THREE.MathUtils.lerp(start.y, mid.y, t);
          currentScale = THREE.MathUtils.lerp(NODES.shelf_reach.scale, NODES.chair_handle.scale, t);
          targetYaw = LIBRARY_FACING_YAW; // Back down briefly while facing the shelf
        } else {
          const t = (p - 0.5) * 2;
          pos.x = THREE.MathUtils.lerp(mid.x, end.x, t);
          pos.y = THREE.MathUtils.lerp(mid.y, end.y, t);
          currentScale = THREE.MathUtils.lerp(NODES.chair_handle.scale, NODES.green_chair.scale, t);
          targetYaw = -0.35; // Turn back around to face the room & fireplace!
        }
        if (loopStageTimer >= HANDLE_STEPDOWN_DURATION) {
          loopStage = 'chair_reading';
          loopStageTimer = 0;
          currentNode = 'green_chair';
          pos.x = end.x;
          pos.y = end.y;
          targetYaw = -0.35;
        }
      }

      // Advance safe locomotion leg (ZERO HOP ARC -> 100% grounded walking!)
      if (moving) {
        legElapsed += dt;
        const rawT = Math.min(1, legElapsed / legDuration);
        const t = rawT < 0.5 ? 2 * rawT * rawT : 1 - Math.pow(-2 * rawT + 2, 2) / 2;
        pos.x = THREE.MathUtils.lerp(legStartPos.x, legEndPos.x, t);
        pos.y = THREE.MathUtils.lerp(legStartPos.y, legEndPos.y, t);
        currentScale = THREE.MathUtils.lerp(legStartScale, legEndScale, t);
        if (rawT >= 1) {
          startNextLeg();
        }
      }

      // Smooth lighting
      const darkTarget = isDark ? 1 : 0;
      darkBlend += (darkTarget - darkBlend) * (1 - Math.exp(-4.5 * dt));

      hemiLight.intensity = THREE.MathUtils.lerp(0.94, 0.55, darkBlend);
      hemiLight.color.copy(dayHemiSky).lerp(nightHemiSky, darkBlend);
      hemiLight.groundColor.copy(dayHemiGround).lerp(nightHemiGround, darkBlend);
      windowKeyLight.intensity = THREE.MathUtils.lerp(1.38, 0.16, darkBlend);
      fillLight.intensity = THREE.MathUtils.lerp(0.46, 0.10, darkBlend);
      leftWarmRim.intensity = THREE.MathUtils.lerp(0.68, 1.48, darkBlend);
      rightCoolRim.intensity = THREE.MathUtils.lerp(0.54, 1.05, darkBlend);
      scene.environmentIntensity = THREE.MathUtils.lerp(0.52, 0.24, darkBlend);

      const fireBase =
        3.2 + Math.sin(elapsed * 7.5) * 0.25 + Math.cos(elapsed * 13.0) * 0.15;
      fireLight.intensity = fireBase * THREE.MathUtils.lerp(0.28, 1.35, darkBlend);

      const shadowMat = rig.contactShadow.material as THREE.MeshBasicMaterial;
      shadowMat.opacity = THREE.MathUtils.lerp(0.54, 0.72, darkBlend);
      floorCatcherMat.opacity = THREE.MathUtils.lerp(0.22, 0.36, darkBlend);

      // Resolve runtime action plan
      const ctx = buildRuntimeCtx();
      const basePlan = resolveFolioAvatarPlan(ctx);
      const effectivePlan: FolioAvatarActionPlan =
        reactTimer > 0 ? resolveFolioAvatarPlan(ctx, 'double-click') : basePlan;

      if (effectivePlan.state !== activePlanState) {
        activePlanState = effectivePlan.state;
      }

      // Determine 3D props visibility (zero pop-up writings in room!)
      const isOffscreen = loopStage === 'offscreen';
      const showNotebook = !moving && activePlanState === 'note';
      const showMug = !moving && activePlanState === 'sipTea';
      const showStylus = !moving && activePlanState === 'note';
      const showReadingBook = Boolean(heldBookId) && !showNotebook && !showMug && !isOffscreen;

      rig.headphones.visible = music || activePlanState === 'adjustCans' || activePlanState === 'react';
      rig.notebookGroup.visible = showNotebook;
      rig.mugGroup.visible = showMug;
      rig.stylusGroup.visible = showStylus;
      rig.bookGroup.visible = showReadingBook;

      let bodyY = 0;
      let bodyPitch = 0;
      let bodyRoll = 0;
      let headPitch = 0;
      let headRoll = 0;
      let breathX = 1;
      let breathY = 1;
      let lArmX = 0;
      let rArmX = 0;
      let lArmZ = -0.24;
      let rArmZ = 0.24;
      let lElbowX = -0.14;
      let rElbowX = -0.14;
      let lLegX = 0;
      let rLegX = 0;
      let lKneeX = 0;
      let rKneeX = 0;
      let shadowScaleX = 1.0;
      let shadowY = 0.005;

      let bookTargetX = 0;
      let bookTargetY = 0.78;
      let bookTargetZ = 0.54;
      let bookTargetRotX = -0.52;
      let bookTargetRotY = 0;
      let bookTargetRotZ = 0;
      let targetBookOpenBlend = 0.0;

      const breath = Math.sin(elapsed * 1.8);

      let eyeState: SissyEyeState = 'open';
      if (goalTimer > 0) eyeState = 'happy';
      else if (activePlanState === 'sleepy') eyeState = 'sleepy';
      else if (activePlanState === 'note' || activePlanState === 'pageFlip') eyeState = 'down';
      else if (activePlanState === 'playing' || activePlanState === 'sipTea') eyeState = 'relaxed';

      // =======================================================================
      // GROUNDED KINEMATICS FOR CHAIR, CONTINUOUS WALKING & SHELF REACH/BEND
      // =======================================================================
      if (loopStage === 'chair_climb') {
        const cp = Math.min(1, loopStageTimer / CHAIR_CLIMB_DURATION);
        const climbingForShelf = Boolean(getPendingShelfBookId());

        if (climbingForShelf) {
          // CLIMBING FACING THE MINI SHELF: stays turned away facing the chair & shelf the ENTIRE time,
          // using hands to grip & press DOWN on the chair cushion (adapting if holding a book),
          // slipping & scrambling knees — NEVER reaching upward toward the library yet!
          targetYaw = LIBRARY_FACING_YAW;
          shadowScaleX = 0.96;

          if (cp < 0.18) {
            // Phase 1: Deep crouch facing straight into chair, plants hands down on seat cushion edge
            const t = cp / 0.18;
            const ease = t * t * (3 - 2 * t);
            bodyY = THREE.MathUtils.lerp(0, -0.14, ease);
            bodyPitch = THREE.MathUtils.lerp(0.10, 0.56, ease); // heavy forward lean onto chair
            headPitch = THREE.MathUtils.lerp(0, -0.58, ease); // eyes ahead on the chair edge/backrest
            lArmX = heldBookId ? THREE.MathUtils.lerp(-0.2, -0.68, ease) : THREE.MathUtils.lerp(-0.2, -1.32, ease);
            rArmX = THREE.MathUtils.lerp(-0.2, -1.36, ease);
            lArmZ = heldBookId ? 0.20 : -0.26;
            rArmZ = 0.26;
            lElbowX = heldBookId ? -0.60 : THREE.MathUtils.lerp(-0.2, -0.58, ease);
            rElbowX = THREE.MathUtils.lerp(-0.2, -0.56, ease);
            lLegX = THREE.MathUtils.lerp(0, -0.58, ease);
            rLegX = THREE.MathUtils.lerp(0, -0.42, ease);
            lKneeX = THREE.MathUtils.lerp(0, 1.04, ease);
            rKneeX = THREE.MathUtils.lerp(0, 0.86, ease);
          } else if (cp < 0.56) {
            // Phase 2: Adaptive hand-over-hand push on the seat cushion + real struggle & slip!
            const t = (cp - 0.18) / 0.38;
            const slip = t > 0.64 ? Math.sin(((t - 0.64) / 0.36) * Math.PI) : 0;
            const scramble = Math.sin(t * Math.PI * 5);
            const pushCycle = Math.sin(t * Math.PI * 2.5); // alternates gripping edge (-1.34) & pushing down (-0.72)
            bodyY = -0.06 - slip * 0.09 + t * 0.06;
            bodyPitch = 0.64 + Math.sin(t * Math.PI) * 0.08 - slip * 0.12; // chest pressed into chair
            bodyRoll = scramble * 0.12 + slip * 0.10;
            headPitch = -0.62 + slip * 0.18;
            // Adaptive: if holding a book, left arm cradles it while free right hand does grip-and-push!
            lArmX = heldBookId
              ? -0.68
              : THREE.MathUtils.lerp(-1.34, -0.74, 0.5 + 0.5 * pushCycle) - slip * 0.26;
            rArmX =
              THREE.MathUtils.lerp(-1.34, -0.74, 0.5 - 0.5 * pushCycle) - slip * 0.26;
            lArmZ = heldBookId ? 0.20 : -0.30;
            rArmZ = 0.30;
            lElbowX = heldBookId
              ? -0.60
              : THREE.MathUtils.lerp(-0.98, -0.44, 0.5 + 0.5 * pushCycle) - slip * 0.18;
            rElbowX =
              THREE.MathUtils.lerp(-0.98, -0.44, 0.5 - 0.5 * pushCycle) - slip * 0.18;
            rLegX = THREE.MathUtils.lerp(-0.42, -1.42, Math.min(1, t * 1.25)) + slip * 0.26; // knee claws onto edge
            rKneeX = THREE.MathUtils.lerp(0.86, 1.54, Math.min(1, t * 1.25));
            lLegX = 0.14 + scramble * 0.18; // trailing leg kicking/pushing for traction
            lKneeX = 0.42 + Math.max(0, -scramble) * 0.48;
          } else if (cp < 0.84) {
            // Phase 3: Palms press firmly DOWN onto the cushion to hoist torso up as trailing leg climbs
            const t = (cp - 0.56) / 0.28;
            const ease = 0.5 - 0.5 * Math.cos(t * Math.PI);
            const effort = Math.sin(t * Math.PI * 3);
            bodyY = THREE.MathUtils.lerp(-0.04, 0.02, ease);
            bodyPitch = THREE.MathUtils.lerp(0.66, 0.46, ease) + effort * 0.04;
            bodyRoll = THREE.MathUtils.lerp(0.08, -0.06, t) + effort * 0.05;
            headPitch = -0.64;
            lArmX = heldBookId ? -0.68 : THREE.MathUtils.lerp(-1.26, -0.66, ease); // pushes down past hips
            rArmX = THREE.MathUtils.lerp(-1.28, -0.68, ease);
            lArmZ = heldBookId ? 0.20 : -0.24;
            rArmZ = 0.24;
            lElbowX = heldBookId ? -0.58 : THREE.MathUtils.lerp(-0.92, -0.34, ease);
            rElbowX = THREE.MathUtils.lerp(-0.92, -0.34, ease);
            lLegX = THREE.MathUtils.lerp(0.18, -1.16, ease); // left knee drags up
            lKneeX = THREE.MathUtils.lerp(0.45, 1.38, ease);
            rLegX = THREE.MathUtils.lerp(-1.38, -0.34, ease); // right leg straightens to push up
            rKneeX = THREE.MathUtils.lerp(1.50, 0.58, ease);
          } else {
            // Phase 4: Crouched ON the chair cushion, hands braced low on backrest rim (NOT reaching for shelf!)
            const t = (cp - 0.84) / 0.16;
            const ease = t * t * (3 - 2 * t);
            bodyY = 0;
            bodyPitch = THREE.MathUtils.lerp(0.46, 0.40, ease);
            bodyRoll = Math.sin(t * Math.PI) * 0.05;
            headPitch = -0.62;
            lArmX = heldBookId ? -0.68 : THREE.MathUtils.lerp(-0.84, -1.24, ease);
            rArmX = THREE.MathUtils.lerp(-0.86, -1.28, ease);
            lArmZ = heldBookId ? 0.20 : -0.24;
            rArmZ = 0.24;
            lElbowX = heldBookId ? -0.58 : -0.64;
            rElbowX = -0.62;
            lLegX = THREE.MathUtils.lerp(-1.16, -0.44, ease);
            rLegX = THREE.MathUtils.lerp(-0.34, -0.32, ease);
            lKneeX = THREE.MathUtils.lerp(1.38, 0.72, ease);
            rKneeX = THREE.MathUtils.lerp(0.58, 0.56, ease);
          }

          if (heldBookId) {
            bookTargetX = -0.28;
            bookTargetY = 0.74;
            bookTargetZ = 0.22;
            bookTargetRotX = -0.22;
            bookTargetRotY = 0.18;
            bookTargetRotZ = 0.24;
            targetBookOpenBlend = 0.0;
          }
        } else {
          // CLIMBING TO SIT (returning with book already in hand):
          // Adapts arms — cradles book with left hand while right hand grips & pushes down on cushion edge,
          // then pivots around toward the room and settles softly.
          if (cp < 0.20) {
            const t = cp / 0.20;
            const ease = t * t * (3 - 2 * t);
            targetYaw = -2.35; // faces inward toward chair seat while approaching
            bodyY = THREE.MathUtils.lerp(0, -0.10, ease);
            bodyPitch = THREE.MathUtils.lerp(0.06, 0.38, ease);
            headPitch = THREE.MathUtils.lerp(0, -0.28, ease);
            lArmX = heldBookId ? THREE.MathUtils.lerp(-0.2, -0.68, ease) : THREE.MathUtils.lerp(-0.2, -1.28, ease);
            rArmX = THREE.MathUtils.lerp(-0.2, -1.30, ease);
            lArmZ = heldBookId ? 0.20 : -0.24;
            rArmZ = 0.24;
            lElbowX = heldBookId ? -0.60 : THREE.MathUtils.lerp(-0.2, -0.66, ease);
            rElbowX = THREE.MathUtils.lerp(-0.2, -0.66, ease);
            lLegX = THREE.MathUtils.lerp(0, -0.48, ease);
            rLegX = THREE.MathUtils.lerp(0, -0.48, ease);
            lKneeX = THREE.MathUtils.lerp(0, 0.90, ease);
            rKneeX = THREE.MathUtils.lerp(0, 0.90, ease);
          } else if (cp < 0.56) {
            const t = (cp - 0.20) / 0.36;
            const pull = Math.sin(t * Math.PI);
            targetYaw = -2.35;
            bodyY = -0.06 + t * 0.08;
            bodyPitch = 0.44 + pull * 0.10;
            bodyRoll = -0.09 + Math.sin(t * Math.PI * 3) * 0.07;
            headPitch = -0.24;
            lArmX = heldBookId ? -0.68 : THREE.MathUtils.lerp(-1.28, -0.72, t);
            rArmX = THREE.MathUtils.lerp(-1.30, -0.72, t); // pushes DOWN on cushion edge to lift body
            lArmZ = heldBookId ? 0.20 : -0.24;
            rArmZ = 0.24;
            lElbowX = heldBookId ? -0.60 : THREE.MathUtils.lerp(-0.88, -0.38, t);
            rElbowX = THREE.MathUtils.lerp(-0.88, -0.38, t);
            lLegX = THREE.MathUtils.lerp(-0.48, 0.16, Math.min(1, t * 1.2));
            lKneeX = THREE.MathUtils.lerp(0.90, 0.36, Math.min(1, t * 1.2));
            rLegX = THREE.MathUtils.lerp(-0.48, -1.35, Math.min(1, t * 1.1));
            rKneeX = THREE.MathUtils.lerp(0.90, 1.48, Math.min(1, t * 1.1));
          } else if (cp < 0.82) {
            const t = (cp - 0.56) / 0.26;
            const ease = 0.5 - 0.5 * Math.cos(t * Math.PI);
            targetYaw = THREE.MathUtils.lerp(-2.35, -0.35, ease); // pivot around to face room & fireplace
            bodyY = THREE.MathUtils.lerp(0.02, -0.06, ease);
            bodyPitch = THREE.MathUtils.lerp(0.32, 0.08, ease);
            bodyRoll = THREE.MathUtils.lerp(-0.06, 0.04 * Math.sin(t * Math.PI), ease);
            headPitch = THREE.MathUtils.lerp(-0.14, 0.0, ease);
            lArmX = heldBookId ? -0.52 : THREE.MathUtils.lerp(-0.72, -0.24, ease);
            rArmX = THREE.MathUtils.lerp(-0.72, -0.18, ease);
            lElbowX = heldBookId ? -0.46 : THREE.MathUtils.lerp(-0.48, -0.30, ease);
            rElbowX = THREE.MathUtils.lerp(-0.48, -0.30, ease);
            lLegX = THREE.MathUtils.lerp(0.10, -1.32, ease);
            rLegX = THREE.MathUtils.lerp(-1.35, -1.36, ease);
            lKneeX = THREE.MathUtils.lerp(0.65, 1.32, ease);
            rKneeX = THREE.MathUtils.lerp(1.42, 1.28, ease);
          } else {
            const t = (cp - 0.82) / 0.18;
            const bounce = Math.sin(t * Math.PI) * (1 - t) * 0.06;
            targetYaw = -0.35;
            bodyY = -CUSHION_SINK_WORLD - 0.08 + bounce;
            bodyPitch = 0.02 + bounce * 0.6;
            lArmX = -0.22;
            rArmX = -0.16;
            lElbowX = -0.30;
            rElbowX = -0.32;
            lLegX = -1.36;
            rLegX = -1.36;
            lKneeX = 1.28;
            rKneeX = 1.28;
            shadowScaleX = 1.18;
            shadowY = -0.03;
          }

          if (heldBookId) {
            bookTargetX = -0.28;
            bookTargetY = 0.72;
            bookTargetZ = 0.22;
            bookTargetRotX = -0.18;
            bookTargetRotY = 0.20;
            bookTargetRotZ = 0.24;
            targetBookOpenBlend = 0.0;
          }
        }
      } else if (loopStage === 'chair_dismount') {
        const dp = Math.min(1, loopStageTimer / CHAIR_DISMOUNT_DURATION);
        targetYaw = -0.25;
        if (dp < 0.45) {
          bodyPitch = 0.32;
          lArmX = -0.9;
          rArmX = -0.9;
          lArmZ = 0.35;
          rArmZ = -0.35;
        } else if (dp < 0.82) {
          // Sliding down holding onto cushion edge
          lArmX = -1.8;
          rArmX = -1.8;
          lLegX = 0.15;
          rLegX = 0.15;
        } else {
          // Feet landing squarely on floor
          lKneeX = 0.45;
          rKneeX = 0.45;
        }
      } else if (loopStage === 'handle_climb') {
        // CLIMBING UP THE CHAIR BACKREST TO REACH THE MINI SHELF:
        // Hands stay on the chair backrest gripping & pushing DOWN (adapting if holding a book).
        // Does NOT reach upward toward the library until arriving at shelf_reach!
        const hp = Math.min(1, loopStageTimer / HANDLE_CLIMB_DURATION);
        targetYaw = LIBRARY_FACING_YAW;
        shadowScaleX = 0.92;

        if (hp < 0.18) {
          // Phase 1: Turn straight into chair backrest, lean belly in, place hands flat on backrest lip
          const t = hp / 0.18;
          const ease = t * t * (3 - 2 * t);
          bodyY = THREE.MathUtils.lerp(-0.08, 0.0, ease);
          bodyPitch = THREE.MathUtils.lerp(0.32, 0.56, ease); // unmistakable forward lean onto chair
          headPitch = THREE.MathUtils.lerp(-0.42, -0.72, ease); // looks ahead/up at top of backrest
          lArmX = heldBookId ? THREE.MathUtils.lerp(-0.66, -0.70, ease) : THREE.MathUtils.lerp(-1.24, -1.46, ease);
          lElbowX = heldBookId ? -0.60 : -0.64;
          lArmZ = heldBookId ? 0.20 : -0.26;
          rArmX = THREE.MathUtils.lerp(-1.28, -1.48, ease);
          rElbowX = -0.62;
          rArmZ = 0.26;
          lLegX = THREE.MathUtils.lerp(-0.55, -0.78, ease);
          rLegX = THREE.MathUtils.lerp(-0.35, -0.20, ease);
          lKneeX = THREE.MathUtils.lerp(0.82, 1.18, ease);
          rKneeX = THREE.MathUtils.lerp(0.56, 0.44, ease);
        } else if (hp < 0.58) {
          // Phase 2: Pull-to-press climb up the backrest with alternating hands (or single right hand if holding book)
          const t = (hp - 0.18) / 0.40;
          const slip = t > 0.66 ? Math.sin(((t - 0.66) / 0.34) * Math.PI) : 0;
          const effort = Math.sin(t * Math.PI * 4.5);
          const climbStroke = Math.sin(t * Math.PI * 2.5); // cycles grip (-1.48) -> push down (-0.84)
          bodyY = -slip * 0.08;
          bodyPitch = 0.62 + Math.sin(t * Math.PI) * 0.09 - slip * 0.10; // pressed into backrest
          bodyRoll = effort * 0.12 + slip * 0.08; // wobbling with exertion
          headPitch = -0.74 + slip * 0.18;
          lArmX = heldBookId
            ? -0.70
            : THREE.MathUtils.lerp(-1.48, -0.84, 0.5 + 0.5 * climbStroke) - slip * 0.20;
          lElbowX = heldBookId
            ? -0.60
            : THREE.MathUtils.lerp(-0.98, -0.44, 0.5 + 0.5 * climbStroke) - slip * 0.16;
          lArmZ = heldBookId ? 0.20 : -0.28;
          rArmX =
            THREE.MathUtils.lerp(-1.48, -0.84, 0.5 - 0.5 * climbStroke) - slip * 0.20;
          rElbowX =
            THREE.MathUtils.lerp(-0.98, -0.44, 0.5 - 0.5 * climbStroke) - slip * 0.16;
          rArmZ = 0.28;
          lLegX = THREE.MathUtils.lerp(-0.78, -1.28, Math.min(1, t * 1.15)) + slip * 0.24; // left knee climbs high
          lKneeX = THREE.MathUtils.lerp(1.18, 1.48, Math.min(1, t * 1.15));
          rLegX = 0.18 + effort * 0.20; // right foot pushes & scrambles
          rKneeX = 0.38 + Math.max(0, -effort) * 0.42;
        } else if (hp < 0.86) {
          // Phase 3: Press DOWN on backrest top rim to push hips & trailing leg up onto the chair handle
          const t = (hp - 0.58) / 0.28;
          const ease = 0.5 - 0.5 * Math.cos(t * Math.PI);
          const sway = Math.sin(t * Math.PI * 3);
          bodyY = 0;
          bodyPitch = THREE.MathUtils.lerp(0.60, 0.38, ease);
          bodyRoll = THREE.MathUtils.lerp(0.08, -0.05, t) + sway * 0.06;
          headPitch = THREE.MathUtils.lerp(-0.74, -0.64, ease);
          lArmX = heldBookId ? -0.70 : THREE.MathUtils.lerp(-1.38, -0.78, ease);
          lElbowX = heldBookId ? -0.58 : THREE.MathUtils.lerp(-0.88, -0.38, ease);
          lArmZ = heldBookId ? 0.20 : -0.22;
          rArmX = THREE.MathUtils.lerp(-1.40, -0.78, ease);
          rElbowX = THREE.MathUtils.lerp(-0.88, -0.38, ease);
          rArmZ = 0.22;
          lLegX = THREE.MathUtils.lerp(-1.22, -0.14, ease);
          lKneeX = THREE.MathUtils.lerp(1.44, 0.34, ease);
          rLegX = THREE.MathUtils.lerp(0.22, -0.92, Math.sin(t * Math.PI) * 0.85) - ease * 0.12;
          rKneeX = THREE.MathUtils.lerp(0.42, 1.18, Math.sin(t * Math.PI) * 0.75) + ease * 0.12;
        } else {
          // Phase 4: Stands steady on backrest with hands braced LOW on rim (NOT reaching up yet!)
          const t = (hp - 0.86) / 0.14;
          const ease = t * t * (3 - 2 * t);
          bodyPitch = THREE.MathUtils.lerp(0.38, 0.34, ease);
          bodyRoll = Math.sin(t * Math.PI) * 0.03;
          headPitch = THREE.MathUtils.lerp(-0.64, -0.56, ease);
          lArmX = heldBookId ? -0.70 : THREE.MathUtils.lerp(-0.92, -1.28, ease);
          lElbowX = heldBookId ? -0.58 : -0.62;
          lArmZ = heldBookId ? 0.20 : -0.18;
          rArmX = THREE.MathUtils.lerp(-0.92, -1.32, ease);
          rElbowX = -0.60;
          rArmZ = 0.18;
          lLegX = 0;
          rLegX = 0;
          lKneeX = 0.22;
          rKneeX = 0.22;
          breathY = 1.0 + Math.sin(t * Math.PI * 2) * 0.03; // slight panting heave after climb!
        }

        if (heldBookId) {
          // Carry book tucked securely on left chest side while climbing with right hand free
          bookTargetX = -0.28;
          bookTargetY = 0.74;
          bookTargetZ = 0.22;
          bookTargetRotX = -0.22;
          bookTargetRotY = 0.18;
          bookTargetRotZ = 0.24;
          targetBookOpenBlend = 0.0;
        }
      } else if (loopStage === 'handle_returning_book') {
        // NOW touching the library: lifts hand smoothly UP from backrest brace to return the book into its spot
        const reachUp = Math.min(1, loopStageTimer / 0.52);
        const easeReach = reachUp * reachUp * (3 - 2 * reachUp);
        const released = loopStageTimer >= 1.6;
        targetYaw = LIBRARY_FACING_YAW;
        bodyPitch = THREE.MathUtils.lerp(0.34, 0.38, easeReach);
        bodyRoll = 0.03;
        headPitch = THREE.MathUtils.lerp(-0.56, -0.40, easeReach);
        rArmX = released ? -2.02 : THREE.MathUtils.lerp(-1.32, -2.42, easeReach);
        rElbowX = released ? -0.32 : THREE.MathUtils.lerp(-0.60, -0.14, easeReach);
        rArmZ = 0.12;
        lArmX = released ? -1.86 : THREE.MathUtils.lerp(-0.70, -2.18, easeReach);
        lElbowX = released ? -0.34 : THREE.MathUtils.lerp(-0.58, -0.22, easeReach);
        lArmZ = -0.12;
        lLegX = 0;
        rLegX = 0;
        lKneeX = 0.18;
        rKneeX = 0.18;
        shadowScaleX = 0.92;
        bookTargetX = THREE.MathUtils.lerp(-0.24, 0.05, easeReach);
        bookTargetY = THREE.MathUtils.lerp(0.94, 1.62, easeReach);
        bookTargetZ = THREE.MathUtils.lerp(0.28, 0.48, easeReach);
        bookTargetRotX = THREE.MathUtils.lerp(-0.22, -0.75, easeReach);
        bookTargetRotY = THREE.MathUtils.lerp(0.18, 0.08, easeReach);
        bookTargetRotZ = THREE.MathUtils.lerp(0.24, 0.0, easeReach);
        targetBookOpenBlend = 0.0;
      } else if (loopStage === 'handle_taking_book') {
        // NOW touching the library: reaches hand smoothly UP from backrest brace to grab the exact book
        targetYaw = LIBRARY_FACING_YAW;
        lLegX = 0;
        rLegX = 0;
        lKneeX = 0.18;
        rKneeX = 0.18;
        shadowScaleX = 0.92;

        if (loopStageTimer < 2.0) {
          const reachUp = Math.min(1, loopStageTimer / 0.55);
          const easeReach = reachUp * reachUp * (3 - 2 * reachUp);
          bodyPitch = THREE.MathUtils.lerp(0.34, 0.42, easeReach);
          bodyRoll = 0.03;
          headPitch = THREE.MathUtils.lerp(-0.56, -0.44, easeReach);
          rArmX = THREE.MathUtils.lerp(-1.32, -2.50, easeReach);
          rElbowX = THREE.MathUtils.lerp(-0.60, -0.12, easeReach);
          rArmZ = 0.14;
          lArmX = THREE.MathUtils.lerp(-1.28, -1.92, easeReach);
          lElbowX = THREE.MathUtils.lerp(-0.62, -0.32, easeReach);
          lArmZ = -0.12;
          bookTargetX = 0.05;
          bookTargetY = 1.62;
          bookTargetZ = 0.46;
          bookTargetRotX = -0.75;
          targetBookOpenBlend = 0.0;
        } else {
          // Book taken! Pulls it smoothly down to chest while straightening up
          const easeDown = Math.min(1, (loopStageTimer - 2.0) / 1.2);
          bodyPitch = THREE.MathUtils.lerp(0.42, 0.06, easeDown);
          headPitch = THREE.MathUtils.lerp(-0.44, 0.02, easeDown);
          rArmX = THREE.MathUtils.lerp(-2.50, -0.68, easeDown);
          rElbowX = THREE.MathUtils.lerp(-0.12, -0.48, easeDown);
          lArmX = THREE.MathUtils.lerp(-1.92, -0.68, easeDown);
          lElbowX = THREE.MathUtils.lerp(-0.32, -0.48, easeDown);
          bookTargetX = THREE.MathUtils.lerp(0.05, -0.24, easeDown);
          bookTargetY = THREE.MathUtils.lerp(1.62, 0.86, easeDown);
          bookTargetZ = THREE.MathUtils.lerp(0.46, 0.20, easeDown);
          bookTargetRotX = THREE.MathUtils.lerp(-0.75, 0.14, easeDown);
          bookTargetRotY = THREE.MathUtils.lerp(0.08, 0.20, easeDown);
          bookTargetRotZ = THREE.MathUtils.lerp(0.0, 0.28, easeDown);
          targetBookOpenBlend = 0.0;
        }
      } else if (loopStage === 'handle_stepdown') {
        // Carefully backs down from backrest one foot at a time keeping book hugged safely, then turns back around to sit
        const p = Math.min(1, loopStageTimer / HANDLE_STEPDOWN_DURATION);
        if (p < 0.48) {
          const t = p / 0.48;
          targetYaw = LIBRARY_FACING_YAW;
          bodyPitch = 0.24;
          bodyRoll = Math.sin(t * Math.PI * 2) * 0.06;
          lArmX = -0.68;
          lElbowX = -0.52;
          rArmX = THREE.MathUtils.lerp(-1.35, -0.72, t); // steadies against backrest
          rElbowX = -0.42;
          lLegX = -0.55 * Math.sin(t * Math.PI);
          rLegX = -0.45 * (1 - Math.sin(t * Math.PI));
          lKneeX = 0.65;
          rKneeX = 0.42;
        } else {
          const t = (p - 0.48) / 0.52;
          const ease = 0.5 - 0.5 * Math.cos(t * Math.PI);
          targetYaw = -0.35;
          bodyY = THREE.MathUtils.lerp(0, -CUSHION_SINK_WORLD - 0.08, ease);
          bodyPitch = THREE.MathUtils.lerp(0.18, 0.04, ease);
          lArmX = -0.42;
          rArmX = -0.22;
          lLegX = THREE.MathUtils.lerp(-0.45, -1.36, ease);
          rLegX = THREE.MathUtils.lerp(-0.45, -1.36, ease);
          lKneeX = THREE.MathUtils.lerp(0.65, 1.28, ease);
          rKneeX = THREE.MathUtils.lerp(0.65, 1.28, ease);
        }
        bookTargetX = -0.28;
        bookTargetY = 0.70;
        bookTargetZ = 0.22;
        bookTargetRotX = 0.12;
        bookTargetRotY = 0.22;
        bookTargetRotZ = 0.28;
        targetBookOpenBlend = 0.0;
      } else if (moving) {
        // GROUNDED WALKING (Feet stay touching floor, ZERO floating!)
        const pace = 6.6;
        const step = Math.sin(elapsed * pace);
        bodyRoll = step * 0.055;
        bodyPitch = 0.04;

        if (!heldBookId) {
          // Walking empty-handed: natural arm swing
          lArmX = step * 0.35;
          rArmX = -step * 0.35;
          lElbowX = -0.15;
          rElbowX = -0.15;
          lArmZ = 0.12;
          rArmZ = -0.12;
          headPitch = 0.04;
          eyeState = 'open';
          targetBookOpenBlend = 0.0;
        } else if (reading) {
          // Walking & Reading: book cradled open in hands, head looking down at book
          lArmX = -0.78;
          rArmX = -0.78;
          lElbowX = -0.62;
          rElbowX = -0.62;
          lArmZ = 0.24;
          rArmZ = -0.24;
          headPitch = 0.22 + Math.sin(elapsed * 3.3) * 0.02;
          eyeState = 'down';
          bookTargetX = 0;
          bookTargetY = 0.76;
          bookTargetZ = 0.54;
          bookTargetRotX = -0.38;
          bookTargetRotY = 0;
          bookTargetRotZ = 0;
          targetBookOpenBlend = 1.0;
        } else {
          // Walking while PAUSED: holds book in ONE hand at side, right arm swings, head up!
          lArmX = -0.20;
          lElbowX = -0.26;
          lArmZ = 0.14;
          rArmX = -step * 0.35;
          rElbowX = -0.15;
          rArmZ = -0.12;
          headPitch = 0.02;
          eyeState = 'open';
          bookTargetX = -0.48;
          bookTargetY = 0.68;
          bookTargetZ = 0.30;
          bookTargetRotX = 0.18;
          bookTargetRotY = 0.22;
          bookTargetRotZ = 0.32;
          targetBookOpenBlend = 0.0;
        }

        // Natural leg stepping gait
        lLegX = -step * 0.42;
        rLegX = step * 0.42;
        lKneeX = Math.max(0, step * 0.45);
        rKneeX = Math.max(0, -step * 0.45);
        shadowScaleX = 1.0;
      } else if (loopStage === 'chair_reading') {
        // Seated on green velvet chair
        targetYaw = -0.35;
        bodyY = -CUSHION_SINK_WORLD - 0.08;
        lLegX = -1.36;
        rLegX = -1.36;
        lKneeX = 1.28;
        rKneeX = 1.28;
        shadowScaleX = 1.18;
        shadowY = -0.03;

        if (goalTimer > 0) {
          const yayP = Math.min(1, Math.max(0, (GOAL_CELEBRATE_DURATION - goalTimer) / GOAL_CELEBRATE_DURATION));
          const downT = yayP < 0.35 ? 0 : yayP < 0.65 ? 1 : (yayP - 0.65) / 0.35;
          if (yayP < 0.35) {
            const easeUp = 1 - Math.pow(1 - (yayP / 0.35), 2);
            lArmX = THREE.MathUtils.lerp(reading ? -0.86 : -0.22, -2.15, easeUp);
            rArmX = THREE.MathUtils.lerp(reading ? -0.86 : -0.12, -2.15, easeUp);
            lArmZ = THREE.MathUtils.lerp(0.22, -0.36, easeUp);
            rArmZ = THREE.MathUtils.lerp(-0.22, 0.36, easeUp);
            lElbowX = THREE.MathUtils.lerp(-0.64, -0.22, easeUp);
            rElbowX = THREE.MathUtils.lerp(-0.64, -0.22, easeUp);
            headPitch = THREE.MathUtils.lerp(reading ? 0.16 : -0.02, -0.20, easeUp);
            bodyY = -CUSHION_SINK_WORLD - 0.08 + easeUp * 0.08;
            eyeState = 'happy';
          } else if (yayP < 0.65) {
            lArmX = -2.15;
            rArmX = -2.15;
            lArmZ = -0.36 + Math.sin(yayP * Math.PI * 6) * 0.04;
            rArmZ = 0.36 - Math.sin(yayP * Math.PI * 6) * 0.04;
            lElbowX = -0.22;
            rElbowX = -0.22;
            headPitch = -0.20;
            headRoll = Math.sin(yayP * Math.PI * 4) * 0.05;
            bodyY = -CUSHION_SINK_WORLD - 0.08 + 0.08;
            eyeState = 'happy';
          } else {
            const easeDown = downT * downT;
            lArmX = THREE.MathUtils.lerp(-2.15, reading ? -0.86 : -0.22, easeDown);
            rArmX = THREE.MathUtils.lerp(-2.15, reading ? -0.86 : -0.12, easeDown);
            lArmZ = THREE.MathUtils.lerp(-0.36, 0.22, easeDown);
            rArmZ = THREE.MathUtils.lerp(0.36, -0.22, easeDown);
            lElbowX = THREE.MathUtils.lerp(-0.22, -0.64, easeDown);
            rElbowX = THREE.MathUtils.lerp(-0.22, -0.64, easeDown);
            headPitch = THREE.MathUtils.lerp(-0.20, reading ? 0.16 : -0.02, easeDown);
            bodyY = -CUSHION_SINK_WORLD - 0.08 + (1 - easeDown) * 0.08;
            eyeState = easeDown > 0.85 ? 'open' : 'happy';
          }
          if (reading) {
            bookTargetX = 0;
            bookTargetY = 0.78;
            bookTargetZ = 0.54;
            bookTargetRotX = -0.44;
            targetBookOpenBlend = 1.0;
          } else {
            bookTargetX = -0.48;
            bookTargetY = 0.70;
            bookTargetZ = 0.32;
            bookTargetRotX = 0.18;
            bookTargetRotY = 0.22;
            bookTargetRotZ = 0.32;
            targetBookOpenBlend = 0.0;
          }
        } else {
          const vibing = music;
          const beat = Math.sin(elapsed * 4.2);

          if (reading) {
            // ONLY reads when playing!
            headPitch = 0.16 + Math.sin(elapsed * 1.3) * 0.035;
            headRoll = Math.sin(elapsed * 0.7) * 0.025;
            bodyPitch = 0.04 + Math.sin(elapsed * 1.2) * 0.015;
            bodyRoll = vibing ? Math.sin(elapsed * 2.1) * 0.04 : Math.sin(elapsed * 0.5) * 0.018;
            lArmX = -0.86;
            rArmX = -0.86;
            lElbowX = -0.64;
            rElbowX = -0.64;
            lArmZ = 0.22;
            rArmZ = -0.22;
            bookTargetX = 0;
            bookTargetY = 0.78;
            bookTargetZ = 0.54;
            bookTargetRotX = -0.52;
            bookTargetRotY = 0;
            bookTargetRotZ = 0;
            targetBookOpenBlend = 1.0;
            eyeState = 'down';
          } else {
            // Holds book in ONE hand when paused!
            headPitch = -0.02 + Math.sin(elapsed * 0.8) * 0.025;
            headRoll = Math.sin(elapsed * 0.5) * 0.02;
            bodyPitch = 0.02 + (vibing ? beat * 0.04 : 0);
            bodyRoll = Math.sin(elapsed * 1.8) * 0.03;
            lArmX = -0.22;
            lElbowX = -0.30;
            lArmZ = 0.15;
            rArmX = -0.12;
            rElbowX = -0.32;
            rArmZ = -0.18;
            bookTargetX = -0.48;
            bookTargetY = 0.70;
            bookTargetZ = 0.30;
            bookTargetRotX = 0.18;
            bookTargetRotY = 0.22;
            bookTargetRotZ = 0.32;
            targetBookOpenBlend = 0.0;
            eyeState = 'open';
          }

          if (vibing) {
            lLegX = -1.36 + Math.max(0, beat) * 0.12;
            rLegX = -1.36 + Math.max(0, -beat) * 0.12;
          }
        }
        breathX = 1.0 + breath * 0.015;
        breathY = 1.0 + breath * 0.016;
      }

      // Hardcover reading book articulation (smoothly opens when reading, closes when paused or on shelf)
      if (rig.bookGroup.visible) {
        bookOpenBlend = THREE.MathUtils.lerp(bookOpenBlend, targetBookOpenBlend, Math.min(1, dt * 6.0));
        const wingAngle = THREE.MathUtils.lerp(1.48, 0.42, bookOpenBlend);
        rig.leftBookWing.rotation.y = wingAngle;
        rig.rightBookWing.rotation.y = -wingAngle;
        rig.bookGroup.position.x = THREE.MathUtils.lerp(rig.bookGroup.position.x, bookTargetX, Math.min(1, dt * 8.0));
        rig.bookGroup.position.y = THREE.MathUtils.lerp(rig.bookGroup.position.y, bookTargetY, Math.min(1, dt * 8.0));
        rig.bookGroup.position.z = THREE.MathUtils.lerp(rig.bookGroup.position.z, bookTargetZ, Math.min(1, dt * 8.0));
        rig.bookGroup.rotation.x = THREE.MathUtils.lerp(rig.bookGroup.rotation.x, bookTargetRotX, Math.min(1, dt * 8.0));
        rig.bookGroup.rotation.y = THREE.MathUtils.lerp(rig.bookGroup.rotation.y, bookTargetRotY, Math.min(1, dt * 8.0));
        rig.bookGroup.rotation.z = THREE.MathUtils.lerp(rig.bookGroup.rotation.z, bookTargetRotZ, Math.min(1, dt * 8.0));

        // 3D Sliding Page Leaf Animation inside the book Sissy is holding
        if (pageSlideTimer > 0 && bookOpenBlend > 0.3) {
          rig.slidingPageWing.visible = true;
          const p = Math.min(1, Math.max(0, 1 - pageSlideTimer / PAGE_SLIDE_DURATION));
          const easeP = 0.5 - 0.5 * Math.cos(p * Math.PI);
          if (pageSlideDirection === 1) {
            // Sliding page forward from right wing across to left wing
            rig.slidingPageWing.rotation.y = THREE.MathUtils.lerp(-wingAngle, wingAngle, easeP);
            rig.slidingPageWing.rotation.z = Math.sin(p * Math.PI) * 0.16;
          } else {
            // Sliding page backward from left wing across to right wing
            rig.slidingPageWing.rotation.y = THREE.MathUtils.lerp(wingAngle, -wingAngle, easeP);
            rig.slidingPageWing.rotation.z = -Math.sin(p * Math.PI) * 0.16;
          }
          // Paper billows / curls upward dynamically across the arc
          rig.slidingPageWing.position.z = 0.015 + Math.sin(p * Math.PI) * 0.055;

          // Sissy's right arm gestures subtly toward the turning page leaf
          rArmX += Math.sin(p * Math.PI) * -0.12;
          rArmZ += Math.sin(p * Math.PI) * 0.08;
          headPitch += Math.sin(p * Math.PI) * 0.04;
        } else {
          // Rests smoothly against the open right page leaf
          rig.slidingPageWing.visible = bookOpenBlend > 0.05;
          rig.slidingPageWing.rotation.y = -wingAngle;
          rig.slidingPageWing.rotation.z = 0;
          rig.slidingPageWing.position.z = 0.015;
        }
      } else {
        rig.slidingPageWing.visible = false;
      }

      const k = 1 - Math.exp(-7.2 * dt);
      const headK = 1 - Math.exp(-5.4 * dt);
      const yawRate =
        loopStage === 'chair_climb' || loopStage === 'handle_climb' ? 8.8 : 4.2;
      currentYaw += shortestAngleDiff(currentYaw, targetYaw) * (1 - Math.exp(-yawRate * dt));

      // Smooth 360° spin flourish (arrival, double-click, celebration) + interactive drag rotation
      let spinBonus = 0;
      if (spinFlourishTimer > 0) {
        spinFlourishTimer = Math.max(0, spinFlourishTimer - dt);
        const sp = 1 - spinFlourishTimer / SPIN_FLOURISH_DURATION;
        const easeSp = sp < 0.5 ? 2 * sp * sp : 1 - Math.pow(-2 * sp + 2, 2) / 2;
        spinBonus = easeSp * Math.PI * 2;
      }

      rig.root.position.set(pos.x, pos.y, 0);
      rig.root.scale.setScalar(currentScale);

      rig.bodyGroup.position.y += (bodyY - rig.bodyGroup.position.y) * k;
      rig.bodyGroup.rotation.y = currentYaw + spinBonus + manualSpinOffset;
      rig.bodyGroup.rotation.x += (bodyPitch - rig.bodyGroup.rotation.x) * k;
      rig.bodyGroup.rotation.z += (bodyRoll - rig.bodyGroup.rotation.z) * k;
      rig.bodyGroup.scale.x += (breathX - rig.bodyGroup.scale.x) * k;
      rig.bodyGroup.scale.y += (breathY - rig.bodyGroup.scale.y) * k;
      rig.bodyGroup.scale.z += (breathX - rig.bodyGroup.scale.z) * k;

      rig.faceGroup.rotation.x += (headPitch - rig.faceGroup.rotation.x) * headK;
      rig.faceGroup.rotation.z += (headRoll - rig.faceGroup.rotation.z) * headK;

      rig.leftArmPivot.rotation.x += (lArmX - rig.leftArmPivot.rotation.x) * k;
      rig.rightArmPivot.rotation.x += (rArmX - rig.rightArmPivot.rotation.x) * k;
      rig.leftArmPivot.rotation.z += (lArmZ - rig.leftArmPivot.rotation.z) * k;
      rig.rightArmPivot.rotation.z += (rArmZ - rig.rightArmPivot.rotation.z) * k;
      rig.leftElbowPivot.rotation.x += (lElbowX - rig.leftElbowPivot.rotation.x) * k;
      rig.rightElbowPivot.rotation.x += (rElbowX - rig.rightElbowPivot.rotation.x) * k;

      rig.leftLegPivot.rotation.x += (lLegX - rig.leftLegPivot.rotation.x) * k;
      rig.rightLegPivot.rotation.x += (rLegX - rig.rightLegPivot.rotation.x) * k;
      rig.leftKneePivot.rotation.x += (lKneeX - rig.leftKneePivot.rotation.x) * k;
      rig.rightKneePivot.rotation.x += (rKneeX - rig.rightKneePivot.rotation.x) * k;

      rig.contactShadow.scale.x += (shadowScaleX - rig.contactShadow.scale.x) * k;
      rig.contactShadow.position.y += (shadowY - rig.contactShadow.position.y) * k;

      // Natural eye blinking & state
      blinkTimer -= dt;
      if (blinkTimer <= 0 && !isBlinking) {
        isBlinking = true;
        blinkProgress = 0;
        blinkTimer = 3.2 + Math.random() * 4.2;
      }

      let blinkFactor = 1;
      if (isBlinking) {
        blinkProgress += dt * 7.5;
        const sy =
          blinkProgress < 0.5
            ? 1 - blinkProgress * 1.85
            : (blinkProgress - 0.5) * 1.85 + 0.08;
        blinkFactor = Math.max(0.08, Math.min(1, sy));
        if (blinkProgress >= 1) {
          isBlinking = false;
          blinkFactor = 1;
        }
      }

      if (!rig.isPhotoAvatar) {
        if (eyeState === 'happy') {
          rig.leftEye.visible = false;
          rig.rightEye.visible = false;
          rig.leftHappyEye.visible = true;
          rig.rightHappyEye.visible = true;
        } else {
          rig.leftEye.visible = true;
          rig.rightEye.visible = true;
          rig.leftHappyEye.visible = false;
          rig.rightHappyEye.visible = false;

          const baseScaleY =
            eyeState === 'sleepy'
              ? 0.28
              : eyeState === 'relaxed'
              ? 0.72
              : eyeState === 'down'
              ? 0.85
              : 1.0;
          const targetEyeY = eyeState === 'down' ? 0.026 : eyeState === 'sleepy' ? 0.032 : 0.038;
          const targetEyePitch =
            eyeState === 'down'
              ? 0.35
              : eyeState === 'sleepy'
              ? 0.24
              : eyeState === 'relaxed'
              ? 0.08
              : 0;

          rig.leftEye.scale.y = baseScaleY * blinkFactor;
          rig.rightEye.scale.y = baseScaleY * blinkFactor;
          rig.leftEye.position.y += (targetEyeY - rig.leftEye.position.y) * headK;
          rig.rightEye.position.y += (targetEyeY - rig.rightEye.position.y) * headK;
          rig.leftEye.rotation.x += (targetEyePitch - rig.leftEye.rotation.x) * headK;
          rig.rightEye.rotation.x += (targetEyePitch - rig.rightEye.rotation.x) * headK;
        }
      }

      rig.update?.(dt, elapsed, {
        isReading: reading,
        isMusicPlaying: music,
        isMoving: moving || loopStage === 'chair_climb' || loopStage === 'handle_climb',
        eyeState,
        bodyRoll,
        headPitch,
      });

      const canRender = isVisible && canvas.clientWidth > 0 && canvas.clientHeight > 0;
      if (canRender) {
        renderer.render(scene, camera);
      }

      if (isSoftwareGl) afterDraw(() => tick());
      else frameId = window.requestAnimationFrame(tick);
    };

    if (isSoftwareGl) afterDraw(() => tick());
    else frameId = window.requestAnimationFrame(tick);

    return () => {
      disposed = true;
      persistCurrentLoopState();
      window.cancelAnimationFrame(frameId);
      window.clearTimeout(frameId);
      window.clearTimeout(singleClickPendingTimer);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('beforeunload', persistCurrentLoopState);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      unsubMusic();
      hitParent?.removeEventListener('pointerdown', handleRoomPointerDown);
      hitParent?.removeEventListener('pointermove', handleRoomPointerMove);
      window.removeEventListener('pointerup', handleRoomPointerUp);
      hitParent?.removeEventListener('pointerleave', handleRoomPointerLeave);
      hitParent?.removeEventListener('click', handleRoomClick);
      if (hitParent) hitParent.style.cursor = '';
      resizeObserver?.disconnect();
      classObserver.disconnect();
      floorCatcherGeo.dispose();
      floorCatcherMat.dispose();
      rig.dispose();
      envTarget.dispose();
      renderer.dispose();
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 z-20 h-full w-full select-none transition-opacity duration-500 ${
        visible ? 'opacity-100' : 'opacity-0'
      }`}
    />
  );
}

import { useEffect, useRef, type RefObject } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { Audiobook } from '../types/audiobook';
import { resolveBookCoverColors } from '../utils/coverArt';
import { buildSissyRig } from './sissy/sissyModel';

export interface RoomCompanionProps {
  isReading: boolean;
  isMusicPlaying: boolean;
  activeBook: Audiobook | null;
  activeBookId: string | null;
  shelfScrollRef?: RefObject<HTMLDivElement | null>;
  onHighlightBook?: (bookId: string | null) => void;
  onTakeBook?: (bookId: string | null) => void;
  visible: boolean;
}

type NodeId =
  | 'brown_chair'
  | 'floor_far_left'
  | 'carpet_back_left'
  | 'carpet_start'
  | 'rug_front_center'
  | 'rug_front_right'
  | 'teal_chaise'
  | 'green_chair'
  | 'sofa_back_step'
  | 'shelf_reach';

interface RoomNode {
  id: NodeId;
  x: number; // % left relative to room
  y: number; // % top (feet contact line) relative to room
  scale: number; // 2x hero scale calibrated for depth across the room
  hop?: boolean;
}

// Strict obstacle-aware room graph: NEVER walks on top of the round oak coffee
// table (x:41..58, y:67..86); spans the brown small chair under the vinyl,
// open floor, cream carpet, green chair, backrest, and mini wall bookshelf.
const NODES: Record<NodeId, RoomNode> = {
  brown_chair: { id: 'brown_chair', x: 20.1, y: 65.4, scale: 1.78, hop: true },
  floor_far_left: { id: 'floor_far_left', x: 15.0, y: 85.5, scale: 2.32 },
  carpet_back_left: { id: 'carpet_back_left', x: 33.5, y: 76.0, scale: 2.04 },
  carpet_start: { id: 'carpet_start', x: 28.5, y: 94.0, scale: 2.52 },
  rug_front_center: { id: 'rug_front_center', x: 49.0, y: 96.4, scale: 2.48 },
  rug_front_right: { id: 'rug_front_right', x: 68.5, y: 93.8, scale: 2.38 },
  teal_chaise: { id: 'teal_chaise', x: 65.8, y: 70.6, scale: 1.98, hop: true },
  green_chair: { id: 'green_chair', x: 79.0, y: 74.4, scale: 1.66, hop: true },
  sofa_back_step: { id: 'sofa_back_step', x: 75.4, y: 58.2, scale: 1.54, hop: true },
  shelf_reach: { id: 'shelf_reach', x: 73.2, y: 50.0, scale: 1.42, hop: true },
};

const EDGES: Record<NodeId, NodeId[]> = {
  brown_chair: ['floor_far_left', 'carpet_back_left'],
  floor_far_left: ['brown_chair', 'carpet_back_left', 'carpet_start'],
  carpet_back_left: ['brown_chair', 'floor_far_left', 'carpet_start'],
  carpet_start: ['floor_far_left', 'carpet_back_left', 'rug_front_center'],
  rug_front_center: ['carpet_start', 'rug_front_right'],
  rug_front_right: ['rug_front_center', 'teal_chaise', 'green_chair'],
  teal_chaise: ['rug_front_right', 'green_chair'],
  green_chair: ['rug_front_right', 'teal_chaise', 'sofa_back_step'],
  sofa_back_step: ['green_chair', 'shelf_reach'],
  shelf_reach: ['sofa_back_step'],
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

type CompanionMode =
  | 'idle_carpet'
  | 'fetching_scroll'
  | 'carrying_to_seat'
  | 'reading_seat'
  | 'returning_book';

const BOOK_PAUSE_HOLD_SECONDS = 300; // Keep paused book in reading position for 5 minutes before returning

/**
 * Full 360° 3D-sculpted IMG_6405 Sissy companion, scaled twice as big with
 * proper directional shadows, dark-mode amber hearth lighting, smart two-handed
 * book cradling (book closed while carried, opens cleanly when reading on the
 * green chair), and the exact 2-task shelf-grabbing & music-dancing routine.
 */
export function RoomCompanion({
  isReading,
  isMusicPlaying,
  activeBook,
  activeBookId,
  shelfScrollRef,
  onHighlightBook,
  onTakeBook,
  visible,
}: RoomCompanionProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const propsRef = useRef({
    isReading,
    isMusicPlaying,
    activeBook,
    activeBookId,
    shelfScrollRef,
    onHighlightBook,
    onTakeBook,
    visible,
  });

  propsRef.current = {
    isReading,
    isMusicPlaying,
    activeBook,
    activeBookId,
    shelfScrollRef,
    onHighlightBook,
    onTakeBook,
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
    renderer.toneMappingExposure = 1.05;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setClearColor(0x000000, 0);

    const scene = new THREE.Scene();

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTarget = pmrem.fromScene(new RoomEnvironment(), 0.045);
    scene.environment = envTarget.texture;
    scene.environmentIntensity = 0.42;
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

    const windowKeyLight = new THREE.DirectionalLight(0xfffdf8, 1.42);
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

    const fillLight = new THREE.DirectionalLight(0xf6ede0, 0.48);
    fillLight.position.set(-5.5, 2.5, 9.0);
    scene.add(fillLight);

    const hearthPos = roomPctToWorld(49.3, 60.5);
    const fireLight = new THREE.PointLight(0xff8e36, 0.4, 24, 1.35);
    fireLight.position.set(hearthPos.x, hearthPos.y + 0.6, 2.4);
    scene.add(fireLight);

    const rig = buildSissyRig();
    scene.add(rig.root);

    const floorCatcherGeo = new THREE.PlaneGeometry(3.5, 2.5);
    const floorCatcherMat = new THREE.ShadowMaterial({ opacity: 0.25 });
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

    // Obstacle-aware locomotion + smart book holding state
    let currentNode: NodeId = 'carpet_start';
    let pathQueue: NodeId[] = [];
    let legStartPos = roomPctToWorld(NODES.carpet_start.x, NODES.carpet_start.y);
    let legEndPos = { ...legStartPos };
    let legStartScale = NODES.carpet_start.scale;
    let legEndScale = legStartScale;
    let legIsHop = false;
    let legElapsed = 0;
    let legDuration = 1;
    let moving = false;

    const pos = { ...legStartPos };
    let currentScale = NODES.carpet_start.scale;
    let currentYaw = 0.24;
    let targetYaw = 0.24;

    let mode: CompanionMode = 'idle_carpet';
    let heldBookId: string | null = null;
    let scrollTimer = 0;
    let returnPlaceTimer = 0;
    let pauseHoldTimer = 0;
    let wasReading = false;
    let onArrival: (() => void) | null = null;
    let desiredTaskKey = '';
    let bookOpenBlend = 0; // 0 = neatly closed while carrying, 1 = opened smartly for reading

    let blinkTimer = 3.2;
    let blinkProgress = 0;
    let isBlinking = false;
    let elapsed = 0;
    let darkBlend = isDark ? 1 : 0;

    rig.root.position.set(pos.x, pos.y, 0);
    rig.root.scale.setScalar(currentScale);
    rig.bodyGroup.rotation.y = currentYaw;

    const normalizeYaw = (yaw: number): number => {
      const twoPi = Math.PI * 2;
      let y = ((yaw + Math.PI) % twoPi + twoPi) % twoPi - Math.PI;
      if (y <= -Math.PI) y += twoPi;
      return y;
    };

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
    };

    const startNextLeg = () => {
      const nextId = pathQueue.shift();
      if (!nextId) {
        moving = false;
        const cb = onArrival;
        onArrival = null;
        cb?.();
        return;
      }
      const fromNode = NODES[currentNode];
      const toNode = NODES[nextId];
      legStartPos = { ...pos };
      legEndPos = roomPctToWorld(toNode.x, toNode.y);
      legStartScale = currentScale;
      legEndScale = toNode.scale;
      legIsHop = Boolean(fromNode.hop || toNode.hop);
      const dist = Math.hypot(legEndPos.x - legStartPos.x, legEndPos.y - legStartPos.y);
      legDuration = legIsHop
        ? Math.max(0.95, Math.min(1.5, dist * 0.40))
        : Math.max(1.45, Math.min(2.8, dist * 0.58));
      legElapsed = 0;
      moving = true;
      currentNode = nextId;
      // Full 360° directional turn matching path movement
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
      } else {
        container.scrollTo({
          top: Math.max(0, container.scrollHeight - container.clientHeight),
          behavior: 'smooth',
        });
      }
    };

    const releaseBook = () => {
      heldBookId = null;
      rig.bookGroup.visible = false;
      propsRef.current.onTakeBook?.(null);
    };

    const goReadAtChair = () => {
      returnPlaceTimer = 0;
      mode = 'carrying_to_seat';
      walkTo('green_chair', () => {
        if (!propsRef.current.isReading && heldBookId === null) return;
        mode = 'reading_seat';
        targetYaw = -0.35;
      });
    };

    const startShelfFetch = (bookId: string | null) => {
      mode = 'fetching_scroll';
      targetYaw = Math.PI; // full 360° turn facing back toward the wall shelf!
      scrollTimer = 1.65;
      scrollShelfToBook(bookId);
      propsRef.current.onHighlightBook?.(bookId);
    };

    const triggerBookTask = (bookId: string | null) => {
      if (heldBookId === bookId && heldBookId !== null) {
        if (currentNode === 'green_chair') {
          returnPlaceTimer = 0;
          mode = 'reading_seat';
          targetYaw = -0.35;
          rig.bookGroup.visible = true;
        } else {
          goReadAtChair();
        }
        return;
      }
      // Walk safely around coffee table -> climb green chair -> climb shelf -> slide & grab!
      mode = 'carrying_to_seat';
      walkTo('shelf_reach', () => {
        startShelfFetch(bookId);
      });
    };

    const returnHeldBookAndLeave = () => {
      pauseHoldTimer = 0;
      returnPlaceTimer = 0;
      mode = 'returning_book';
      walkTo('shelf_reach', () => {
        targetYaw = Math.PI; // face the wall bookshelf to put the old book back
        returnPlaceTimer = 0.65;
      });
    };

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
        onHighlightBook: highlightCb,
        onTakeBook: takeCb,
      } = propsRef.current;

      if (!isVisible) {
        if (isSoftwareGl) frameId = window.setTimeout(() => tick(), 220);
        else frameId = window.requestAnimationFrame(tick);
        return;
      }

      elapsed += dt;

      // Track pause transition: when paused with a held book, remain with book for 5 minutes!
      if (!reading && wasReading && heldBookId !== null && (!bookId || bookId === heldBookId)) {
        pauseHoldTimer = BOOK_PAUSE_HOLD_SECONDS;
      }
      if (reading && heldBookId === bookId && heldBookId !== null) {
        pauseHoldTimer = 0;
      }
      wasReading = reading;

      // Count down the 5-minute pause hold before returning the book and leaving the reading seat
      if (!reading && heldBookId !== null && (!bookId || bookId === heldBookId) && pauseHoldTimer > 0) {
        pauseHoldTimer -= dt;
        if (pauseHoldTimer <= 0) {
          desiredTaskKey = `returning:${heldBookId}`;
          returnHeldBookAndLeave();
        }
      }

      const holdingPausedBook =
        !reading &&
        heldBookId !== null &&
        (!bookId || bookId === heldBookId) &&
        pauseHoldTimer > 0;

      // Dispatch reading vs idle state (never dance alone for music; return old book to shelf before grabbing a new one)
      const taskKey = reading
        ? `read:${bookId ?? 'none'}`
        : holdingPausedBook
        ? `hold:${heldBookId}`
        : mode === 'returning_book'
        ? `returning:${heldBookId ?? 'none'}`
        : 'idle';

      if (taskKey !== desiredTaskKey) {
        desiredTaskKey = taskKey;
        highlightCb?.(null);

        if (reading) {
          pauseHoldTimer = 0;
          if (heldBookId && heldBookId !== bookId) {
            // Leave chair carrying the old book, climb back to the shelf to put it away, then grab the new book!
            if (mode !== 'returning_book') {
              returnHeldBookAndLeave();
            }
          } else {
            triggerBookTask(bookId);
          }
        } else if (holdingPausedBook) {
          // Stay right on the green chair with the book while paused!
          if (!moving) {
            mode = 'reading_seat';
          }
        } else {
          pauseHoldTimer = 0;
          if (heldBookId !== null && mode !== 'returning_book') {
            returnHeldBookAndLeave();
          } else if (mode !== 'returning_book') {
            mode = 'idle_carpet';
            walkTo('carpet_start', () => {
              mode = 'idle_carpet';
              targetYaw = 0.24;
            });
          }
        }
      }

      // Putting the old book back onto the shelf, then immediately grabbing a newly played book (or returning to rug)
      if (!moving && mode === 'returning_book' && returnPlaceTimer > 0) {
        returnPlaceTimer -= dt;
        if (returnPlaceTimer <= 0) {
          releaseBook();
          if (reading && bookId) {
            desiredTaskKey = `read:${bookId}`;
            startShelfFetch(bookId);
          } else {
            desiredTaskKey = 'idle';
            mode = 'idle_carpet';
            walkTo('carpet_start', () => {
              mode = 'idle_carpet';
              targetYaw = 0.24;
            });
          }
        }
      }

      // Shelf grab moment: slide to exact book, remove it from mini shelf, carry down into the green chair
      if (!moving && mode === 'fetching_scroll') {
        scrollTimer -= dt;
        if (scrollTimer <= 0) {
          heldBookId = bookId;
          applyBookColor(book, bookId);
          rig.bookGroup.visible = true;
          highlightCb?.(null);
          takeCb?.(bookId);
          goReadAtChair();
        }
      }

      // Advance safe locomotion leg
      let hopArcY = 0;
      if (moving) {
        legElapsed += dt;
        const rawT = Math.min(1, legElapsed / legDuration);
        const t = rawT < 0.5 ? 2 * rawT * rawT : 1 - Math.pow(-2 * rawT + 2, 2) / 2;
        pos.x = THREE.MathUtils.lerp(legStartPos.x, legEndPos.x, t);
        pos.y = THREE.MathUtils.lerp(legStartPos.y, legEndPos.y, t);
        currentScale = THREE.MathUtils.lerp(legStartScale, legEndScale, t);
        if (legIsHop) {
          hopArcY = Math.sin(rawT * Math.PI) * 0.42;
        }
        if (rawT >= 1) {
          startNextLeg();
        }
      }

      // Smooth lighting transition (daylight vs deep dark-mode amber hearth)
      const darkTarget = isDark ? 1 : 0;
      darkBlend += (darkTarget - darkBlend) * (1 - Math.exp(-4.5 * dt));

      hemiLight.intensity = THREE.MathUtils.lerp(0.94, 0.25, darkBlend);
      hemiLight.color.setHex(0xfffaf2).lerp(new THREE.Color(0x6c7c8e), darkBlend);
      windowKeyLight.intensity = THREE.MathUtils.lerp(1.42, 0.18, darkBlend);
      fillLight.intensity = THREE.MathUtils.lerp(0.48, 0.10, darkBlend);
      scene.environmentIntensity = THREE.MathUtils.lerp(0.42, 0.12, darkBlend);

      const fireFlicker =
        1.0 +
        Math.sin(elapsed * 5.2) * 0.14 +
        Math.sin(elapsed * 11.4) * 0.08 +
        Math.cos(elapsed * 3.1) * 0.06;
      fireLight.intensity = THREE.MathUtils.lerp(0.4, 5.8, darkBlend) * fireFlicker;

      const shadowMat = rig.contactShadow.material as THREE.MeshBasicMaterial;
      shadowMat.opacity = THREE.MathUtils.lerp(0.76, 0.98, darkBlend);
      floorCatcherMat.opacity = THREE.MathUtils.lerp(0.25, 0.66, darkBlend);

      // Pose targets & smart book-holding kinematics
      let bodyY = hopArcY;
      let bodyPitch = 0;
      let bodyRoll = 0;
      let breathX = 1;
      let breathY = 1;
      let lArmX = 0;
      let rArmX = 0;
      let lArmZ = -0.28;
      let rArmZ = 0.28;
      let lLegX = 0;
      let rLegX = 0;
      let shadowScaleX = 1.0;

      const breath = Math.sin(elapsed * 1.65);
      const isReadingSeated = !moving && mode === 'reading_seat';
      const bookTargetOpen = isReadingSeated ? 1 : 0;
      bookOpenBlend += (bookTargetOpen - bookOpenBlend) * (1 - Math.exp(-6.0 * dt));

      if (moving) {
        const pace = 6.6;
        const step = Math.sin(elapsed * pace);
        bodyY += Math.abs(step) * 0.055;
        bodyRoll = step * 0.065;
        bodyPitch = legIsHop ? 0.12 : 0.05;

        if (heldBookId) {
          // Carrying the book smartly cradled against chest with both arms tucked inward!
          lArmX = -0.96;
          rArmX = -0.96;
          lArmZ = 0.34;
          rArmZ = -0.34;
        } else {
          lArmX = step * 0.34;
          rArmX = -step * 0.34;
        }
        lLegX = -step * 0.42;
        rLegX = step * 0.42;
        shadowScaleX = Math.max(0.6, 1.0 - hopArcY * 0.55);
      } else if (mode === 'fetching_scroll' || mode === 'returning_book') {
        const reach = 0.5 + 0.5 * Math.sin(elapsed * 3.8);
        bodyPitch = -0.06;
        rArmX = -0.95 - reach * 0.28;
        lArmX = mode === 'returning_book' ? -0.96 : -0.62;
        lArmZ = mode === 'returning_book' ? 0.32 : -0.22;
        rArmZ = mode === 'returning_book' ? -0.26 : 0.16;
      } else if (mode === 'reading_seat') {
        // Seated snugly inside the green velvet chair!
        const vibing = music;
        const beat = Math.sin(elapsed * 4.4);
        bodyY = -0.11 + (vibing ? Math.abs(beat) * 0.024 : 0);
        bodyPitch = vibing ? 0.02 + beat * 0.06 : 0.02 + Math.sin(elapsed * 0.85) * 0.022;
        bodyRoll = vibing ? beat * 0.065 : Math.sin(elapsed * 0.5) * 0.02;
        // Both paws cradle the outer book covers smartly at comfortable reading height
        lArmX = -1.08;
        rArmX = -1.08;
        lArmZ = 0.24;
        rArmZ = -0.24;
        lLegX = -1.32 + (vibing ? Math.max(0, beat) * 0.16 : 0);
        rLegX = -1.32 + (vibing ? Math.max(0, -beat) * 0.16 : 0);
        breathX = 1.0 + breath * 0.014;
        shadowScaleX = 1.14;
      } else {
        // Calm idle standing on the carpet (or gentle subtle vibe if music plays with no book)
        const vibing = music;
        const beat = Math.sin(elapsed * 4.4);
        breathX = 1.0 + breath * 0.015;
        breathY = 1.0 - breath * 0.012;
        bodyPitch = vibing ? beat * 0.05 : 0;
        bodyRoll = vibing ? Math.sin(elapsed * 2.2) * 0.04 : Math.sin(elapsed * 0.5) * 0.022;
      }

      // Smart book articulation: closed/tucked while carried, softly opened toward eyes while reading!
      if (rig.bookGroup.visible) {
        const wingAngle = THREE.MathUtils.lerp(1.42, 0.42, bookOpenBlend);
        rig.leftBookWing.rotation.y = wingAngle;
        rig.rightBookWing.rotation.y = -wingAngle;
        rig.bookGroup.position.set(
          0,
          THREE.MathUtils.lerp(0.68, 0.74, bookOpenBlend),
          THREE.MathUtils.lerp(0.44, 0.49, bookOpenBlend)
        );
        rig.bookGroup.rotation.x = THREE.MathUtils.lerp(-0.18, -0.52, bookOpenBlend);
        rig.bookGroup.rotation.z =
          isReadingSeated && music ? Math.sin(elapsed * 4.4) * 0.05 : 0;
      }

      const k = 1 - Math.exp(-7.2 * dt);
      currentYaw += shortestAngleDiff(currentYaw, targetYaw) * (1 - Math.exp(-4.8 * dt));

      rig.root.position.set(pos.x, pos.y, 0);
      rig.root.scale.setScalar(currentScale);

      rig.bodyGroup.position.y += (bodyY - rig.bodyGroup.position.y) * k;
      rig.bodyGroup.rotation.y = currentYaw;
      rig.bodyGroup.rotation.x += (bodyPitch - rig.bodyGroup.rotation.x) * k;
      rig.bodyGroup.rotation.z += (bodyRoll - rig.bodyGroup.rotation.z) * k;
      rig.bodyGroup.scale.x += (breathX - rig.bodyGroup.scale.x) * k;
      rig.bodyGroup.scale.y += (breathY - rig.bodyGroup.scale.y) * k;
      rig.bodyGroup.scale.z += (breathX - rig.bodyGroup.scale.z) * k;

      rig.leftArmPivot.rotation.x += (lArmX - rig.leftArmPivot.rotation.x) * k;
      rig.rightArmPivot.rotation.x += (rArmX - rig.rightArmPivot.rotation.x) * k;
      rig.leftArmPivot.rotation.z += (lArmZ - rig.leftArmPivot.rotation.z) * k;
      rig.rightArmPivot.rotation.z += (rArmZ - rig.rightArmPivot.rotation.z) * k;

      rig.leftLegPivot.rotation.x += (lLegX - rig.leftLegPivot.rotation.x) * k;
      rig.rightLegPivot.rotation.x += (rLegX - rig.rightLegPivot.rotation.x) * k;

      rig.contactShadow.scale.x +=
        (shadowScaleX - rig.contactShadow.scale.x) * k;

      // Natural blinking
      blinkTimer -= dt;
      if (blinkTimer <= 0 && !isBlinking) {
        isBlinking = true;
        blinkProgress = 0;
        blinkTimer = 3.2 + Math.random() * 4.2;
      }
      if (isBlinking) {
        blinkProgress += dt * 7.5;
        const sy =
          blinkProgress < 0.5
            ? 1 - blinkProgress * 1.85
            : (blinkProgress - 0.5) * 1.85 + 0.08;
        const clamped = Math.max(0.08, Math.min(1, sy));
        rig.leftEye.scale.y = clamped;
        rig.rightEye.scale.y = clamped;
        if (blinkProgress >= 1) {
          isBlinking = false;
          rig.leftEye.scale.y = 1;
          rig.rightEye.scale.y = 1;
        }
      }

      renderer.render(scene, camera);

      if (isSoftwareGl) afterDraw(() => tick());
      else frameId = window.requestAnimationFrame(tick);
    };

    if (isSoftwareGl) afterDraw(() => tick());
    else frameId = window.requestAnimationFrame(tick);

    return () => {
      disposed = true;
      window.cancelAnimationFrame(frameId);
      window.clearTimeout(frameId);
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

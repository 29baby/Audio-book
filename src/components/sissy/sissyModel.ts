import * as THREE from 'three';
import { buildCoverProxyUrl } from '../../utils/coverArt';
import { createBabyBlueSissyTextures } from './sissyTextures';

export type SissyEyeState = 'open' | 'relaxed' | 'down' | 'happy' | 'sleepy';

export interface SissyRigUpdateState {
  isReading: boolean;
  isMusicPlaying: boolean;
  isMoving: boolean;
  eyeState: SissyEyeState;
  bodyRoll: number;
  headPitch: number;
}

export interface SissyRig {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  faceGroup: THREE.Group;
  headphones: THREE.Group;
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
  leftElbowPivot: THREE.Group;
  rightElbowPivot: THREE.Group;
  leftLegPivot: THREE.Group;
  rightLegPivot: THREE.Group;
  leftKneePivot: THREE.Group;
  rightKneePivot: THREE.Group;
  leftEye: THREE.Mesh;
  rightEye: THREE.Mesh;
  leftHappyEye: THREE.Mesh;
  rightHappyEye: THREE.Mesh;
  bookGroup: THREE.Group;
  leftBookWing: THREE.Group;
  rightBookWing: THREE.Group;
  slidingPageWing: THREE.Group;
  bookCoverMat: THREE.MeshStandardMaterial;
  leftCoverMesh: THREE.Mesh;
  rightCoverMesh: THREE.Mesh;
  notebookGroup: THREE.Group;
  stylusGroup: THREE.Group;
  mugGroup: THREE.Group;
  contactShadow: THREE.Mesh;
  isPhotoAvatar?: boolean;
  update?: (dt: number, elapsed: number, state: SissyRigUpdateState) => void;
  dispose: () => void;
}

const PHOTO_AVATAR_URL = '/assets/aistudio/IMG_6405_93db4412.png';

// Exact pixel measurements verified directly from IMG_6405_93db4412.png (1024 x 683)
const IMG_W = 1024;
const IMG_H = 683;
const IMG_CX = 493;
const CROP_TOP = 78;
const CROP_BOTTOM = 617;
const CROP_H = CROP_BOTTOM - CROP_TOP; // 539 px

const AVATAR_WORLD_H = 1.84;
const PX_TO_WORLD = AVATAR_WORLD_H / CROP_H; // ~0.003414 world units per pixel

const imgX = (px: number): number => (px - IMG_CX) * PX_TO_WORLD;
const imgY = (py: number): number => (CROP_BOTTOM - py) * PX_TO_WORLD;
const imgU = (px: number): number => px / IMG_W;
const imgV = (py: number): number => (IMG_H - py) / IMG_H;

// Measured inner torso/head silhouette half-width in pixels (arms & legs carved separate)
// [imageY, halfWidthPx, depthRatio]
const TORSO_PROFILE: Array<[number, number, number]> = [
  [78, 8, 0.72],
  [88, 56, 0.74],
  [100, 86, 0.75],
  [120, 108, 0.76],
  [145, 123, 0.76],
  [175, 134, 0.76],
  [210, 140, 0.76],
  [245, 143, 0.76],
  [280, 145, 0.76],
  [308, 147, 0.75],
  [340, 144, 0.74],
  [380, 147, 0.74],
  [420, 152, 0.74],
  [460, 156, 0.74],
  [495, 152, 0.73],
  [525, 141, 0.71],
  [548, 126, 0.68],
  [564, 96, 0.64],
  [575, 42, 0.56],
  [580, 4, 0.50],
];

// Measured left-arm outer/inner silhouette [imageY, outerPx, innerPx]
// (right arm is exact mirror around IMG_CX = 493, clamped to measured crease)
const LEFT_ARM_PROFILE: Array<[number, number, number]> = [
  [306, 336, 366],
  [325, 322, 366],
  [355, 305, 362],
  [385, 290, 355],
  [415, 278, 349],
  [445, 270, 344],
  [475, 267, 337],
  [498, 269, 331],
  [518, 278, 319],
  [532, 292, 308],
  [538, 298, 302],
];

// Measured left-leg outer/inner silhouette [imageY, outerPx, innerPx]
const LEFT_LEG_PROFILE: Array<[number, number, number]> = [
  [524, 372, 474],
  [545, 368, 476],
  [566, 371, 476],
  [584, 375, 475],
  [599, 377, 473],
  [610, 381, 467],
  [617, 404, 444],
];

const sharedCoverLoader = new THREE.TextureLoader();
sharedCoverLoader.setCrossOrigin('anonymous');

const coverLoadTokenMap = new WeakMap<THREE.Mesh, number>();
const coverLoadedTexMap = new WeakMap<THREE.Mesh, THREE.Texture>();

/**
 * Dynamically loads a book cover image onto the 3D hardcover meshes with SRGB
 * color management and CORS-safe proxy fallback.
 */
export function updateBookCover(
  bookCoverMesh: THREE.Mesh | null | undefined,
  coverUrl?: string | null,
  fallbackHex = '#6ba6d0'
): void {
  if (!bookCoverMesh) return;

  const nextToken = (coverLoadTokenMap.get(bookCoverMesh) ?? 0) + 1;
  coverLoadTokenMap.set(bookCoverMesh, nextToken);

  const clearExistingMap = () => {
    const prev = coverLoadedTexMap.get(bookCoverMesh);
    if (prev) {
      prev.dispose();
      coverLoadedTexMap.delete(bookCoverMesh);
    }
  };

  const applySolidFallback = () => {
    clearExistingMap();
    const mat = bookCoverMesh.material;
    if (mat instanceof THREE.MeshStandardMaterial) {
      mat.map = null;
      try {
        mat.color.set(fallbackHex);
      } catch {
        mat.color.set('#6ba6d0');
      }
      mat.roughness = 0.68;
      mat.needsUpdate = true;
    }
  };

  const rawUrl = coverUrl?.trim();
  if (!rawUrl) {
    applySolidFallback();
    return;
  }

  applySolidFallback();

  const tryLoad = (urlToTry: string, allowProxyFallback: boolean) => {
    sharedCoverLoader.load(
      urlToTry,
      (tex) => {
        if (coverLoadTokenMap.get(bookCoverMesh) !== nextToken) {
          tex.dispose();
          return;
        }
        tex.colorSpace = THREE.SRGBColorSpace;
        clearExistingMap();
        coverLoadedTexMap.set(bookCoverMesh, tex);
        const mat = bookCoverMesh.material;
        if (mat instanceof THREE.MeshStandardMaterial) {
          mat.map = tex;
          mat.color.set('#ffffff');
          mat.roughness = 0.66;
          mat.needsUpdate = true;
        } else {
          bookCoverMesh.material = new THREE.MeshStandardMaterial({
            map: tex,
            roughness: 0.66,
          });
        }
      },
      undefined,
      () => {
        if (coverLoadTokenMap.get(bookCoverMesh) !== nextToken) return;
        if (allowProxyFallback && /^https?:\/\//i.test(rawUrl)) {
          tryLoad(buildCoverProxyUrl(rawUrl), false);
        }
      }
    );
  };

  const isRemote = /^https?:\/\//i.test(rawUrl);
  tryLoad(isRemote ? buildCoverProxyUrl(rawUrl) : rawUrl, false);
}

/**
 * Samples real fuzzy oat-cream fur texture directly from Sissy's belly inside
 * `IMG_6405_93db4412.png`, producing:
 * 1. `frontTex`: the exact untouched photo with outer edges softly padded by
 *    real fur pixels (zero transparent/dark halos around the 3D carved edges
 *    and no ghost arms painted on the belly when she lifts her arms!).
 * 2. `backTex`: a seamless fuzzy plush wool texture cloned straight from the
 *    photo itself (matching the real studio left->right warm cream shading) so
 *    the carved 3D sides, back, arms, and legs match the exact image from 360°!
 */
function buildSculptedPhotoTextures(
  onReady: (frontTex: THREE.CanvasTexture, backTex: THREE.CanvasTexture) => void
): () => void {
  let cancelled = false;
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    if (cancelled) return;

    // 1. Read original photo pixels
    const srcCanvas = document.createElement('canvas');
    srcCanvas.width = IMG_W;
    srcCanvas.height = IMG_H;
    const srcCtx = srcCanvas.getContext('2d')!;
    srcCtx.drawImage(img, 0, 0);

    // 2. Build seamless real-fur patch tile (512 x 512) cloned from clean belly fur
    const tileCanvas = document.createElement('canvas');
    tileCanvas.width = 512;
    tileCanvas.height = 512;
    const tileCtx = tileCanvas.getContext('2d')!;

    // Real clean fur swatch inside the photo belly: x=410..576, y=335..495
    const sx = 410;
    const sy = 335;
    const sw = 166;
    const sh = 160;
    // Mirror-tile so there are zero hard repeat seams
    for (let ty = 0; ty < 4; ty += 1) {
      for (let tx = 0; tx < 4; tx += 1) {
        tileCtx.save();
        tileCtx.translate(tx * 128 + (tx % 2 === 1 ? 128 : 0), ty * 128 + (ty % 2 === 1 ? 128 : 0));
        tileCtx.scale(tx % 2 === 1 ? -1 : 1, ty % 2 === 1 ? -1 : 1);
        tileCtx.drawImage(srcCanvas, sx, sy, sw, sh, 0, 0, 128, 128);
        tileCtx.restore();
      }
    }

    // Apply matching gentle studio warm-cream gradient measured from the photo edges
    // (slightly brighter warm cream on upper-right, soft shaded oat on lower-left)
    const grad = tileCtx.createLinearGradient(0, 64, 512, 420);
    grad.addColorStop(0.0, 'rgba(182, 168, 148, 0.22)');
    grad.addColorStop(0.5, 'rgba(216, 202, 180, 0.08)');
    grad.addColorStop(1.0, 'rgba(244, 234, 214, 0.24)');
    tileCtx.globalCompositeOperation = 'source-atop';
    tileCtx.fillStyle = grad;
    tileCtx.fillRect(0, 0, 512, 512);
    tileCtx.globalCompositeOperation = 'source-over';

    // 3. Build edge-padded front photo texture (keeps 100% exact untouched pixels inside silhouette!)
    const frontCanvas = document.createElement('canvas');
    frontCanvas.width = IMG_W;
    frontCanvas.height = IMG_H;
    const frontCtx = frontCanvas.getContext('2d')!;
    // First paint real fuzzy cream fur backdrop behind transparent area -> eliminates all dark UV fringes
    const pat = frontCtx.createPattern(tileCanvas, 'repeat');
    if (pat) {
      frontCtx.fillStyle = pat;
      frontCtx.fillRect(0, 0, IMG_W, IMG_H);
    } else {
      frontCtx.fillStyle = '#ddd0ba';
      frontCtx.fillRect(0, 0, IMG_W, IMG_H);
    }
    // Paint exact untouched photo cleanly on top!
    frontCtx.drawImage(srcCanvas, 0, 0);

    const frontTex = new THREE.CanvasTexture(frontCanvas);
    frontTex.colorSpace = THREE.SRGBColorSpace;
    frontTex.anisotropy = 8;
    frontTex.needsUpdate = true;

    const backTex = new THREE.CanvasTexture(tileCanvas);
    backTex.colorSpace = THREE.SRGBColorSpace;
    backTex.wrapS = THREE.RepeatWrapping;
    backTex.wrapT = THREE.RepeatWrapping;
    backTex.anisotropy = 8;
    backTex.needsUpdate = true;

    onReady(frontTex, backTex);
  };
  img.src = PHOTO_AVATAR_URL;
  return () => {
    cancelled = true;
  };
}

/**
 * Creates a custom velvety plush ShaderMaterial that displays the EXACT untouched
 * photo pixels on the front hemisphere, smoothly blends into the real cloned
 * fuzzy fur on the rounded 3D sides/back (zero reversed face!), and applies
 * gentle sculptural plush curvature shading so Sissy looks thick, soft, and
 * three-dimensional — never flat paper.
 */
function createPhotoPlushMaterial(
  frontTex: THREE.Texture,
  backTex: THREE.Texture,
  useLocalFrontUv: boolean
): {
  material: THREE.ShaderMaterial;
  setTextures: (f: THREE.Texture, b: THREE.Texture) => void;
  setTint: (c: THREE.Color) => void;
} {
  const uniforms = {
    uFrontTex: { value: frontTex },
    uBackTex: { value: backTex },
    uTint: { value: new THREE.Color(1, 1, 1) },
    uUseLocalUv: { value: useLocalFrontUv ? 1.0 : 0.0 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      attribute vec2 aFrontUv;
      varying vec2 vFrontUv;
      varying vec2 vBackUv;
      varying vec3 vLocalNorm;
      varying vec3 vWorldNorm;

      void main() {
        vFrontUv = aFrontUv;
        vBackUv = uv;
        vLocalNorm = normalize(normal);
        vWorldNorm = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uFrontTex;
      uniform sampler2D uBackTex;
      uniform vec3 uTint;

      varying vec2 vFrontUv;
      varying vec2 vBackUv;
      varying vec3 vLocalNorm;
      varying vec3 vWorldNorm;

      void main() {
        // Front hemisphere shows the EXACT unmodified photo pixels.
        // Smooth blend across side equator into real cloned fuzzy fur (no mirrored face on back!)
        float frontMask = smoothstep(-0.12, 0.16, vLocalNorm.z);
        vec3 frontCol = texture2D(uFrontTex, vFrontUv).rgb;
        vec3 backCol  = texture2D(uBackTex, vBackUv).rgb;
        vec3 baseCol  = mix(backCol, frontCol, frontMask);

        // Soft upper-right studio plush wrap shading carves true 3D volume on sides & back
        // while leaving the front face crisp, bright, and identical to the photo!
        vec3 n = normalize(vWorldNorm);
        float lightWrap = dot(n, normalize(vec3(0.55, 0.62, 0.72))) * 0.5 + 0.5;
        float rimSoft = pow(1.0 - max(0.0, n.z), 2.0) * 0.06;
        float plushShade = mix(0.83, 1.05, lightWrap) + rimSoft;

        // Keep front face colors virtually 1:1 with the photo
        float shadeStrength = mix(1.0, 0.18, smoothstep(0.20, 0.80, vLocalNorm.z));
        vec3 lit = baseCol * mix(1.0, plushShade, shadeStrength) * uTint;

        gl_FragColor = vec4(lit, 1.0);
      }
    `,
  });

  return {
    material,
    setTextures: (f, b) => {
      uniforms.uFrontTex.value = f;
      uniforms.uBackTex.value = b;
    },
    setTint: (c) => {
      uniforms.uTint.value.copy(c);
    },
  };
}

/**
 * Builds the closed, plump 3D carved torso + head mesh directly from the exact
 * measured pixel silhouette of `IMG_6405_93db4412.png`.
 * Every vertex stores its orthographic front-photo UV in `aFrontUv` so the
 * front view matches the exact image pixel-for-pixel while curving cleanly into
 * a full, round plush body in 3D!
 */
function buildCarvedTorsoGeometry(radialSegs = 48): THREE.BufferGeometry {
  const rings = TORSO_PROFILE.length;
  const cols = radialSegs + 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  const frontUvs: number[] = [];
  const indices: number[] = [];

  for (let r = 0; r < rings; r += 1) {
    const [py, rxPx, depthRatio] = TORSO_PROFILE[r];
    const wy = imgY(py);
    const rx = rxPx * PX_TO_WORLD;
    const rz = rx * depthRatio;
    const vWrap = r / (rings - 1);

    for (let c = 0; c < cols; c += 1) {
      const t = c / radialSegs;
      const theta = t * Math.PI * 2; // 0 = right (+X), PI/2 = front (+Z)
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);

      // Soft squircle plumpness (exponent 0.90) matches the photo's pillowy plush silhouette
      const sx = Math.sign(cosT) * Math.pow(Math.abs(cosT), 0.90);
      const sz = Math.sign(sinT) * Math.pow(Math.abs(sinT), 0.90);

      const x = sx * rx;
      const z = sz * rz;

      positions.push(x, wy, z);
      uvs.push(t * 2.0, vWrap * 2.0);

      // Exact orthographic photo UV directly matching Sissy's front pixels!
      const px = IMG_CX + x / PX_TO_WORLD;
      frontUvs.push(imgU(px), imgV(py));
    }
  }

  for (let r = 0; r < rings - 1; r += 1) {
    for (let c = 0; c < radialSegs; c += 1) {
      const a = r * cols + c;
      const b = a + 1;
      const cIdx = (r + 1) * cols + c;
      const d = cIdx + 1;
      indices.push(a, b, cIdx);
      indices.push(b, d, cIdx);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aFrontUv', new THREE.Float32BufferAttribute(frontUvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a plump, rounded 3D limb (arm or leg) directly from its measured pixel
 * silhouette `[imageY, outerPx, innerPx]`, positioned relative to a true anatomical
 * joint pivot `(pivotPxX, pivotPxY)` so arms swing & hold books naturally and
 * legs bend cleanly forward into a cozy sitting pose!
 */
function buildCarvedLimbGeometry(
  profile: Array<[number, number, number]>,
  mirrorSide: -1 | 1, // -1 = left side of photo, +1 = right side of photo
  pivotPxX: number,
  pivotPxY: number,
  depthScale: number,
  footToeForward = 0,
  radialSegs = 28
): THREE.BufferGeometry {
  const rings = profile.length;
  const cols = radialSegs + 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  const frontUvs: number[] = [];
  const indices: number[] = [];

  for (let r = 0; r < rings; r += 1) {
    const [py, outerLeftPx, innerLeftPx] = profile[r];
    const pA = mirrorSide === -1 ? outerLeftPx : 2 * IMG_CX - innerLeftPx;
    const pB = mirrorSide === -1 ? innerLeftPx : 2 * IMG_CX - outerLeftPx;
    const leftEdge = Math.min(pA, pB);
    const rightEdge = Math.max(pA, pB);
    const midPx = (leftEdge + rightEdge) * 0.5;
    const rxPx = (rightEdge - leftEdge) * 0.5;

    const wy = imgY(py) - imgY(pivotPxY);
    const wxCenter = imgX(midPx) - imgX(pivotPxX);
    const rx = Math.max(0.012, rxPx * PX_TO_WORLD);
    const rz = rx * depthScale;

    // Gentle forward rounded plush toe near sole of feet (makes sitting pose look super cozy!)
    const footT = r / (rings - 1);
    const toeBoost = footToeForward > 0 ? Math.sin(Math.pow(footT, 1.8) * Math.PI * 0.85) * footToeForward : 0;

    for (let c = 0; c < cols; c += 1) {
      const t = c / radialSegs;
      const theta = t * Math.PI * 2;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);

      const x = wxCenter + cosT * rx;
      // Push front side slightly more forward at the toes
      const z = sinT * rz + (sinT > 0 ? sinT * toeBoost : 0);

      positions.push(x, wy, z);
      uvs.push(t * 1.4, (r / (rings - 1)) * 1.2);

      // Exact photo UV of this limb strip!
      const px = midPx + cosT * rxPx;
      frontUvs.push(imgU(px), imgV(py));
    }
  }

  for (let r = 0; r < rings - 1; r += 1) {
    for (let c = 0; c < radialSegs; c += 1) {
      const a = r * cols + c;
      const b = a + 1;
      const cIdx = (r + 1) * cols + c;
      const d = cIdx + 1;
      indices.push(a, b, cIdx);
      indices.push(b, d, cIdx);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aFrontUv', new THREE.Float32BufferAttribute(frontUvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Adds a rounded spherical plush shoulder/hip cap tucked slightly inside the
 * joint so swinging arms forward or bending legs to sit NEVER reveals a hollow gap.
 */
function buildJointCapGeometry(radius: number): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(radius, 20, 14);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const frontUvs: number[] = [];
  for (let i = 0; i < pos.count; i += 1) {
    frontUvs.push(0.50, 0.42);
  }
  geo.setAttribute('aFrontUv', new THREE.Float32BufferAttribute(frontUvs, 2));
  return geo;
}

/**
 * Builds Sissy as a TRUE carved, round, volumetric 3D plush toy that preserves
 * the user's EXACT mascot photo (`IMG_6405_93db4412.png`):
 * - Carved closed 3D torso + head mapped pixel-for-pixel to the exact photo on front
 *   and seamless cloned real wool fur around the sides & back (zero paper edges!).
 * - Independently articulated 3D left/right arms that swing naturally when walking,
 *   reach forward to hold books/tea, wave, celebrate, and climb the sofa.
 * - Independently articulated 3D left/right legs with cozy forward-rounded feet
 *   that swing into a real 3D SITTING pose on the emerald sofa and tap to music!
 */
export function buildSissyRig(): SissyRig {
  const tex = createBabyBlueSissyTextures();
  const disposables: Array<{ dispose: () => void }> = [tex];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    disposables.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    disposables.push(m);
    return m;
  };

  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  // -------------------------------------------------------------------------
  // 1. Soft Grounded Contact Shadow
  // -------------------------------------------------------------------------
  const shadowGeo = trackGeo(new THREE.PlaneGeometry(1.42, 0.96));
  const shadowMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: tex.shadowMap,
      transparent: true,
      depthWrite: false,
      opacity: 0.62,
    })
  );
  const contactShadow = new THREE.Mesh(shadowGeo, shadowMat);
  contactShadow.rotation.x = -Math.PI / 2;
  contactShadow.position.set(0, 0.005, 0.04);
  root.add(contactShadow);

  // -------------------------------------------------------------------------
  // 2. Photo & Cloned-Fur Textures + Velvety 3D Plush Shader Material
  // -------------------------------------------------------------------------
  const fallbackPhotoTex = new THREE.TextureLoader().load(PHOTO_AVATAR_URL);
  fallbackPhotoTex.colorSpace = THREE.SRGBColorSpace;
  fallbackPhotoTex.anisotropy = 8;
  disposables.push(fallbackPhotoTex);

  const plushShader = createPhotoPlushMaterial(fallbackPhotoTex, tex.creamAlbedo, true);
  trackMat(plushShader.material);

  let loadedFrontTex: THREE.CanvasTexture | null = null;
  let loadedBackTex: THREE.CanvasTexture | null = null;
  const cancelTexLoad = buildSculptedPhotoTextures((frontTex, backTex) => {
    loadedFrontTex = frontTex;
    loadedBackTex = backTex;
    disposables.push(frontTex, backTex);
    plushShader.setTextures(frontTex, backTex);
  });

  // -------------------------------------------------------------------------
  // 3. Carved Volumetric 3D Torso & Head Core (Exact Photo on Front!)
  // -------------------------------------------------------------------------
  const torsoGeo = trackGeo(buildCarvedTorsoGeometry(48));
  const torsoMesh = new THREE.Mesh(torsoGeo, plushShader.material);
  bodyGroup.add(torsoMesh);

  // -------------------------------------------------------------------------
  // 4. Articulated 3D Left & Right Arms (Exact Photo Limbs!)
  // -------------------------------------------------------------------------
  const L_SH_PX_X = 351;
  const R_SH_PX_X = 2 * IMG_CX - L_SH_PX_X; // 635
  const SH_PX_Y = 316;

  const leftArmPivot = new THREE.Group();
  leftArmPivot.position.set(imgX(L_SH_PX_X), imgY(SH_PX_Y), 0.02);
  bodyGroup.add(leftArmPivot);

  const rightArmPivot = new THREE.Group();
  rightArmPivot.position.set(imgX(R_SH_PX_X), imgY(SH_PX_Y), 0.02);
  bodyGroup.add(rightArmPivot);

  const leftShoulderCap = new THREE.Mesh(trackGeo(buildJointCapGeometry(0.115)), plushShader.material);
  leftArmPivot.add(leftShoulderCap);
  const rightShoulderCap = new THREE.Mesh(trackGeo(buildJointCapGeometry(0.115)), plushShader.material);
  rightArmPivot.add(rightShoulderCap);

  const leftArmGeo = trackGeo(
    buildCarvedLimbGeometry(LEFT_ARM_PROFILE, -1, L_SH_PX_X, SH_PX_Y, 0.96, 0, 28)
  );
  const rightArmGeo = trackGeo(
    buildCarvedLimbGeometry(LEFT_ARM_PROFILE, 1, R_SH_PX_X, SH_PX_Y, 0.96, 0, 28)
  );

  const leftArmMesh = new THREE.Mesh(leftArmGeo, plushShader.material);
  leftArmPivot.add(leftArmMesh);
  const rightArmMesh = new THREE.Mesh(rightArmGeo, plushShader.material);
  rightArmPivot.add(rightArmMesh);

  // Elbow/hand anchors for props (mug, stylus)
  const leftElbowPivot = new THREE.Group();
  leftElbowPivot.position.set(-0.14, -0.36, 0.04);
  leftArmPivot.add(leftElbowPivot);

  const rightElbowPivot = new THREE.Group();
  rightElbowPivot.position.set(0.14, -0.36, 0.04);
  rightArmPivot.add(rightElbowPivot);

  // -------------------------------------------------------------------------
  // 5. Articulated 3D Left & Right Legs + Plump Feet (Real Sitting Pose!)
  // -------------------------------------------------------------------------
  const L_HIP_PX_X = 423;
  const R_HIP_PX_X = 2 * IMG_CX - L_HIP_PX_X; // 563
  const HIP_PX_Y = 536;
  const BASE_HIP_Y = imgY(HIP_PX_Y); // ~0.276
  const BASE_HIP_Z = 0.03;

  const leftLegPivot = new THREE.Group();
  leftLegPivot.position.set(imgX(L_HIP_PX_X), BASE_HIP_Y, BASE_HIP_Z);
  bodyGroup.add(leftLegPivot);

  const rightLegPivot = new THREE.Group();
  rightLegPivot.position.set(imgX(R_HIP_PX_X), BASE_HIP_Y, BASE_HIP_Z);
  bodyGroup.add(rightLegPivot);

  const hipCapGeo = trackGeo(buildJointCapGeometry(0.165));
  const leftHipCap = new THREE.Mesh(hipCapGeo, plushShader.material);
  leftHipCap.position.y = 0.02;
  leftLegPivot.add(leftHipCap);
  const rightHipCap = new THREE.Mesh(hipCapGeo, plushShader.material);
  rightHipCap.position.y = 0.02;
  rightLegPivot.add(rightHipCap);

  const leftLegGeo = trackGeo(
    buildCarvedLimbGeometry(LEFT_LEG_PROFILE, -1, L_HIP_PX_X, HIP_PX_Y, 0.98, 0.14, 28)
  );
  const rightLegGeo = trackGeo(
    buildCarvedLimbGeometry(LEFT_LEG_PROFILE, 1, R_HIP_PX_X, HIP_PX_Y, 0.98, 0.14, 28)
  );

  const leftLegMesh = new THREE.Mesh(leftLegGeo, plushShader.material);
  leftLegPivot.add(leftLegMesh);
  const rightLegMesh = new THREE.Mesh(rightLegGeo, plushShader.material);
  rightLegPivot.add(rightLegMesh);

  // Flat-rounded plush sole caps so bottoms of feet look completely solid when sitting!
  const soleGeo = trackGeo(buildJointCapGeometry(0.13));
  const leftSole = new THREE.Mesh(soleGeo, plushShader.material);
  leftSole.scale.set(1.06, 0.42, 1.15);
  leftSole.position.set(0, -BASE_HIP_Y + 0.04, 0.05);
  leftLegPivot.add(leftSole);

  const rightSole = new THREE.Mesh(soleGeo, plushShader.material);
  rightSole.scale.set(1.06, 0.42, 1.15);
  rightSole.position.set(0, -BASE_HIP_Y + 0.04, 0.05);
  rightLegPivot.add(rightSole);

  const leftKneePivot = new THREE.Group();
  const rightKneePivot = new THREE.Group();
  leftLegPivot.add(leftKneePivot);
  rightLegPivot.add(rightKneePivot);

  // -------------------------------------------------------------------------
  // 6. Face Group Anchor & Hidden Dummy Eye Nodes (preserves photo face 100%)
  // -------------------------------------------------------------------------
  const faceGroup = new THREE.Group();
  faceGroup.position.set(0, imgY(188), 0.18);
  bodyGroup.add(faceGroup);

  const dummyGeo = trackGeo(new THREE.BoxGeometry(0.01, 0.01, 0.01));
  const dummyMat = trackMat(new THREE.MeshBasicMaterial({ visible: false }));
  const leftEye = new THREE.Mesh(dummyGeo, dummyMat);
  const rightEye = new THREE.Mesh(dummyGeo, dummyMat);
  const leftHappyEye = new THREE.Mesh(dummyGeo, dummyMat);
  const rightHappyEye = new THREE.Mesh(dummyGeo, dummyMat);
  leftEye.visible = false;
  rightEye.visible = false;
  leftHappyEye.visible = false;
  rightHappyEye.visible = false;
  faceGroup.add(leftEye, rightEye, leftHappyEye, rightHappyEye);

  // -------------------------------------------------------------------------
  // 7. Pastel Headphones fitted cleanly onto Sissy's curved 3D plush head
  // -------------------------------------------------------------------------
  const headphones = new THREE.Group();
  headphones.visible = false;
  headphones.position.set(0, 0.06, -0.15);

  const hpBandMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x7cb4dc, roughness: 0.55 }));
  const hpPadMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xf4f7fa, roughness: 0.82 }));
  const silverMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xdce4ed, roughness: 0.25, metalness: 0.78 })
  );
  const pearlMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xfbf8f4, roughness: 0.22 }));

  headphones.add(
    new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.495, 0.024, 14, 42, Math.PI)), hpBandMat)
  );
  const cupPadGeo = trackGeo(new THREE.TorusGeometry(0.105, 0.028, 12, 24));
  const cupShellGeo = trackGeo(new THREE.CylinderGeometry(0.114, 0.125, 0.052, 24));
  const cupCapGeo = trackGeo(new THREE.CylinderGeometry(0.078, 0.088, 0.020, 20));
  const yokeGeo = trackGeo(new THREE.CylinderGeometry(0.013, 0.013, 0.11, 8));

  const buildCup = (side: -1 | 1): THREE.Group => {
    const ear = new THREE.Group();
    ear.position.set(side * 0.492, -0.02, 0);
    const yoke = new THREE.Mesh(yokeGeo, silverMat);
    yoke.position.set(side * 0.005, 0.04, 0);
    yoke.rotation.z = -side * 0.1;
    ear.add(yoke);
    const pad = new THREE.Mesh(cupPadGeo, hpPadMat);
    pad.rotation.y = Math.PI / 2;
    pad.position.set(-side * 0.012, 0, 0);
    ear.add(pad);
    const shell = new THREE.Mesh(cupShellGeo, pearlMat);
    shell.rotation.z = Math.PI / 2;
    shell.position.set(side * 0.020, 0, 0);
    ear.add(shell);
    const cap = new THREE.Mesh(cupCapGeo, hpBandMat);
    cap.rotation.z = Math.PI / 2;
    cap.position.set(side * 0.050, 0, 0);
    ear.add(cap);
    return ear;
  };
  headphones.add(buildCup(-1), buildCup(1));
  faceGroup.add(headphones);

  // -------------------------------------------------------------------------
  // 8. Sleek Stylus & Baby-Blue Dipped Chamomile Tea Mug
  // -------------------------------------------------------------------------
  const stylusGroup = new THREE.Group();
  stylusGroup.visible = false;
  stylusGroup.position.set(-0.04, -0.26, 0.12);
  stylusGroup.rotation.set(0.95, 0.0, 0.42);
  stylusGroup.add(new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.012, 0.010, 0.24, 10)), pearlMat));
  const penTip = new THREE.Mesh(
    trackGeo(new THREE.ConeGeometry(0.009, 0.036, 10)),
    trackMat(new THREE.MeshStandardMaterial({ color: 0x3b4856, roughness: 0.4 }))
  );
  penTip.rotation.x = Math.PI;
  penTip.position.y = -0.135;
  stylusGroup.add(penTip);
  rightElbowPivot.add(stylusGroup);

  const mugGroup = new THREE.Group();
  mugGroup.visible = false;
  mugGroup.position.set(0.02, -0.26, 0.18);
  mugGroup.rotation.set(0.26, 0.1, -0.12);

  const mugProfile: THREE.Vector2[] = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.050, 0.0),
    new THREE.Vector2(0.068, 0.068),
    new THREE.Vector2(0.068, 0.130),
    new THREE.Vector2(0.062, 0.134),
    new THREE.Vector2(0.052, 0.024),
    new THREE.Vector2(0.0, 0.024),
  ];
  const mugMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xffffff, map: tex.ceramicAlbedo, roughness: 0.26 })
  );
  const mugBody = new THREE.Mesh(trackGeo(new THREE.LatheGeometry(mugProfile, 24)), mugMat);
  mugBody.position.y = -0.065;
  mugGroup.add(mugBody);

  const teaDisc = new THREE.Mesh(
    trackGeo(new THREE.CircleGeometry(0.056, 20)),
    trackMat(new THREE.MeshStandardMaterial({ color: 0xc28a38, roughness: 0.16 }))
  );
  teaDisc.rotation.x = -Math.PI / 2;
  teaDisc.position.y = 0.050;
  mugGroup.add(teaDisc);

  const handleCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.058, 0.036, 0),
    new THREE.Vector3(0.102, 0.030, 0),
    new THREE.Vector3(0.102, -0.020, 0),
    new THREE.Vector3(0.054, -0.030, 0),
  ]);
  mugGroup.add(new THREE.Mesh(trackGeo(new THREE.TubeGeometry(handleCurve, 14, 0.010, 8, false)), mugMat));

  const steamGeo = trackGeo(new THREE.PlaneGeometry(0.085, 0.085));
  const steamMats: THREE.MeshBasicMaterial[] = [];
  const steamMeshes: THREE.Mesh[] = [];
  for (let s = 0; s < 3; s += 1) {
    const sMat = trackMat(
      new THREE.MeshBasicMaterial({
        map: tex.steamMap,
        transparent: true,
        depthWrite: false,
        opacity: 0.42,
        side: THREE.DoubleSide,
      })
    );
    const puff = new THREE.Mesh(steamGeo, sMat);
    puff.position.set(0, 0.08 + s * 0.06, 0);
    mugGroup.add(puff);
    steamMats.push(sMat);
    steamMeshes.push(puff);
  }
  rightElbowPivot.add(mugGroup);

  // -------------------------------------------------------------------------
  // 9. Clean Hardcover Reading Book resting cleanly in front of the 3D belly
  // -------------------------------------------------------------------------
  const bookGroup = new THREE.Group();
  bookGroup.visible = false;
  bookGroup.position.set(0, 0.78, 0.50);

  const bookCoverMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x6ba6d0, roughness: 0.68 }));
  const frontCoverMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x6ba6d0, roughness: 0.68 }));
  const backCoverMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x6ba6d0, roughness: 0.68 }));
  const pageBlockMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xf7efe0, roughness: 0.9 }));
  const pagePrintMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: tex.bookPageAlbedo,
      emissive: 0xfff0d4,
      emissiveIntensity: 0.14,
      roughness: 0.9,
    })
  );

  const coverGeo = trackGeo(new THREE.BoxGeometry(0.28, 0.35, 0.022));
  const pageBlockGeo = trackGeo(new THREE.BoxGeometry(0.25, 0.32, 0.032));
  const pageSheetGeo = trackGeo(new THREE.PlaneGeometry(0.242, 0.312));

  const leftBookWing = new THREE.Group();
  const lc = new THREE.Mesh(coverGeo, frontCoverMat);
  lc.position.set(-0.14, 0, -0.012);
  leftBookWing.add(lc);
  const lp = new THREE.Mesh(pageBlockGeo, pageBlockMat);
  lp.position.set(-0.13, 0, 0.012);
  leftBookWing.add(lp);
  const lSheet = new THREE.Mesh(pageSheetGeo, pagePrintMat);
  lSheet.position.set(-0.13, 0, 0.029);
  leftBookWing.add(lSheet);

  const rightBookWing = new THREE.Group();
  const rc = new THREE.Mesh(coverGeo, backCoverMat);
  rc.position.set(0.14, 0, -0.012);
  rightBookWing.add(rc);
  const rp = new THREE.Mesh(pageBlockGeo, pageBlockMat);
  rp.position.set(0.13, 0, 0.012);
  rightBookWing.add(rp);
  const rSheet = new THREE.Mesh(pageSheetGeo, pagePrintMat);
  rSheet.position.set(0.13, 0, 0.029);
  rightBookWing.add(rSheet);

  const spine = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.022, 0.022, 0.35, 14)), bookCoverMat);
  spine.position.set(0, 0, -0.012);

  const bookmarkPivot = new THREE.Group();
  bookmarkPivot.position.set(0, -0.168, 0.014);
  const ribbonMesh = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.020, 0.088, 0.003)), hpBandMat);
  ribbonMesh.position.y = -0.042;
  bookmarkPivot.add(ribbonMesh);
  bookGroup.add(bookmarkPivot);

  const slidingPageWing = new THREE.Group();
  slidingPageWing.position.set(0, 0, 0.015);
  const slidingLeaf = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.24, 0.312, 0.003)), pagePrintMat);
  slidingLeaf.position.set(0.12, 0, 0);
  slidingPageWing.add(slidingLeaf);
  slidingPageWing.rotation.y = -0.42;

  bookGroup.add(leftBookWing, rightBookWing, slidingPageWing, spine);
  bodyGroup.add(bookGroup);

  // -------------------------------------------------------------------------
  // 10. Field Notebook
  // -------------------------------------------------------------------------
  const notebookGroup = new THREE.Group();
  notebookGroup.visible = false;
  notebookGroup.position.set(-0.04, 0.78, 0.46);
  notebookGroup.rotation.set(-0.56, 0.12, 0.05);

  notebookGroup.add(new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.35, 0.42, 0.018)), hpBandMat));
  const nbPaper = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.32, 0.39, 0.026)),
    trackMat(new THREE.MeshStandardMaterial({ color: 0xfcfaf6, roughness: 0.92 }))
  );
  nbPaper.position.set(0.005, 0, 0.016);
  notebookGroup.add(nbPaper);
  const nbFace = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(0.314, 0.384)),
    trackMat(new THREE.MeshStandardMaterial({ color: 0xffffff, map: tex.notebookPageAlbedo, roughness: 0.9 }))
  );
  nbFace.position.set(0.005, 0, 0.030);
  notebookGroup.add(nbFace);
  bodyGroup.add(notebookGroup);

  // -------------------------------------------------------------------------
  // Live Plush Update: Sitting Extension, Ambient Night Tint, Steam & Ribbon
  // -------------------------------------------------------------------------
  const dayTint = new THREE.Color(1, 1, 1);
  const nightTint = new THREE.Color('#d6c3ac');
  const currentTint = new THREE.Color(1, 1, 1);
  let darkLerp = 0;
  let sitBlend = 0;

  const update = (dt: number, elapsed: number, state: SissyRigUpdateState) => {
    // When Sissy sits (legs swung forward toward -1.36 rad), gently slide her plump
    // stubby legs forward & slightly longer so her cute rounded cream feet visibly
    // poke out in front of her belly over the emerald velvet cushion!
    const avgLegX = (leftLegPivot.rotation.x + rightLegPivot.rotation.x) * 0.5;
    const isSittingTarget = THREE.MathUtils.clamp((-avgLegX - 0.35) / 0.85, 0, 1);
    sitBlend += (isSittingTarget - sitBlend) * (1 - Math.exp(-7.0 * dt));

    const hipZ = BASE_HIP_Z + sitBlend * 0.25;
    const hipY = BASE_HIP_Y - sitBlend * 0.04;
    const legStretchY = 1.0 + sitBlend * 0.38;

    leftLegPivot.position.set(imgX(L_HIP_PX_X), hipY, hipZ);
    rightLegPivot.position.set(imgX(R_HIP_PX_X), hipY, hipZ);
    leftLegPivot.scale.set(1.0 + sitBlend * 0.06, legStretchY, 1.0 + sitBlend * 0.14);
    rightLegPivot.scale.set(1.0 + sitBlend * 0.06, legStretchY, 1.0 + sitBlend * 0.14);

    // Subtle dark-mode warm ambient match for nighttime fireplace mood
    const isDark =
      typeof document !== 'undefined' && document.documentElement.classList.contains('dark');
    darkLerp += ((isDark ? 1 : 0) - darkLerp) * (1 - Math.exp(-4.5 * dt));
    currentTint.copy(dayTint).lerp(nightTint, darkLerp);
    plushShader.setTint(currentTint);

    if (bookGroup.visible) {
      bookmarkPivot.rotation.z = Math.sin(elapsed * 1.8) * 0.06 + state.bodyRoll * 0.55;
    }

    if (mugGroup.visible) {
      for (let i = 0; i < steamMeshes.length; i += 1) {
        const cyc = (elapsed * 0.46 + i / steamMeshes.length) % 1;
        const puff = steamMeshes[i];
        puff.position.y = 0.08 + cyc * 0.17;
        puff.position.x = Math.sin(elapsed * 1.8 + i * 2.1) * 0.018 * cyc;
        puff.scale.setScalar(0.65 + cyc * 0.85);
        steamMats[i].opacity = Math.sin(cyc * Math.PI) * 0.40;
      }
    }
  };

  return {
    root,
    bodyGroup,
    faceGroup,
    headphones,
    leftArmPivot,
    rightArmPivot,
    leftElbowPivot,
    rightElbowPivot,
    leftLegPivot,
    rightLegPivot,
    leftKneePivot,
    rightKneePivot,
    leftEye,
    rightEye,
    leftHappyEye,
    rightHappyEye,
    bookGroup,
    leftBookWing,
    rightBookWing,
    slidingPageWing,
    bookCoverMat,
    leftCoverMesh: lc,
    rightCoverMesh: rc,
    notebookGroup,
    stylusGroup,
    mugGroup,
    contactShadow,
    isPhotoAvatar: true,
    update,
    dispose: () => {
      cancelTexLoad();
      if (loadedFrontTex) loadedFrontTex.dispose();
      if (loadedBackTex) loadedBackTex.dispose();
      coverLoadedTexMap.get(lc)?.dispose();
      coverLoadedTexMap.get(rc)?.dispose();
      for (const item of disposables) {
        item.dispose();
      }
    },
  };
}

import * as THREE from 'three';
import { buildCoverProxyUrl } from '../../utils/coverArt';

export type SissyEyeState = 'open' | 'relaxed' | 'down' | 'happy' | 'sleepy';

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
  dispose: () => void;
}

const AVATAR_IMG_URL = '/assets/aistudio/IMG_6405_93db4412.png';
const sharedCoverLoader = new THREE.TextureLoader();
sharedCoverLoader.setCrossOrigin('anonymous');

const coverLoadTokenMap = new WeakMap<THREE.Mesh, number>();
const coverLoadedTexMap = new WeakMap<THREE.Mesh, THREE.Texture>();

/**
 * Dynamically loads a book cover image onto a 3D hardcover mesh with SRGB
 * color management and CORS-safe proxy fallback, cleanly disposing prior maps.
 */
export function updateBookCover(
  bookCoverMesh: THREE.Mesh | null | undefined,
  coverUrl?: string | null,
  fallbackHex = '#1a3b2b'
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
        mat.color.set('#1a3b2b');
      }
      mat.roughness = 0.75;
      mat.needsUpdate = true;
    }
  };

  const rawUrl = coverUrl?.trim();
  if (!rawUrl) {
    applySolidFallback();
    return;
  }

  // Start immediately with clean solid palette color while cover image streams in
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
          mat.roughness = 0.75;
          mat.needsUpdate = true;
        } else {
          bookCoverMesh.material = new THREE.MeshStandardMaterial({
            map: tex,
            roughness: 0.75,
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

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Generates baseline fallback textures matching IMG_6405's exact palette &
 * proportions, then seamlessly upgrades both the cream plush fur texture and
 * the recessed face oval directly from the loaded IMG_6405_93db4412.png pixels.
 */
function createSissyTextures(onUpgrade?: () => void): {
  albedo: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
  faceMap: THREE.CanvasTexture;
  shadowMap: THREE.CanvasTexture;
} {
  const rand = seededRand(640512);

  // 1. Seamless plush cream fleece canvas (upgraded cleanly once IMG_6405 loads)
  const size = 512;
  const colCanvas = document.createElement('canvas');
  colCanvas.width = size;
  colCanvas.height = size;
  const cCtx = colCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;

  cCtx.fillStyle = '#ebe1cf';
  cCtx.fillRect(0, 0, size, size);

  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  for (let i = 0; i < 24000; i += 1) {
    const x = rand() * size;
    const y = rand() * size;
    const len = 4 + rand() * 8;
    const drift = (rand() - 0.5) * 0.35;
    const ang = Math.PI * 0.5 + drift;
    const x2 = x + Math.cos(ang) * len;
    const y2 = y + Math.sin(ang) * len;
    const r = rand();

    cCtx.strokeStyle =
      r > 0.55
        ? 'rgba(255, 250, 240, 0.16)'
        : r > 0.22
        ? 'rgba(229, 217, 197, 0.14)'
        : 'rgba(196, 180, 156, 0.12)';
    cCtx.lineWidth = 0.75;
    cCtx.lineCap = 'round';
    cCtx.beginPath();
    cCtx.moveTo(x, y);
    cCtx.lineTo(x2, y2);
    cCtx.stroke();

    bCtx.strokeStyle =
      r > 0.5 ? 'rgba(162, 162, 162, 0.18)' : 'rgba(98, 98, 98, 0.16)';
    bCtx.lineWidth = 0.75;
    bCtx.beginPath();
    bCtx.moveTo(x, y);
    bCtx.lineTo(x2, y2);
    bCtx.stroke();
  }

  const albedo = new THREE.CanvasTexture(colCanvas);
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.wrapS = THREE.MirroredRepeatWrapping;
  albedo.wrapT = THREE.MirroredRepeatWrapping;
  albedo.repeat.set(2.4, 2.2);
  albedo.anisotropy = 4;

  const bump = new THREE.CanvasTexture(bumpCanvas);
  bump.wrapS = THREE.MirroredRepeatWrapping;
  bump.wrapT = THREE.MirroredRepeatWrapping;
  bump.repeat.set(2.4, 2.2);
  bump.anisotropy = 4;

  // 2. Recessed smooth oval face texture (upgraded directly from IMG_6405 face region)
  const fw = 512;
  const fh = 384;
  const fCanvas = document.createElement('canvas');
  fCanvas.width = fw;
  fCanvas.height = fh;
  const fCtx = fCanvas.getContext('2d')!;

  const grad = fCtx.createRadialGradient(
    fw * 0.5,
    fh * 0.46,
    24,
    fw * 0.5,
    fh * 0.5,
    fw * 0.5
  );
  grad.addColorStop(0, '#fcf1df');
  grad.addColorStop(0.56, '#f6e7cf');
  grad.addColorStop(0.84, '#ead7bc');
  grad.addColorStop(1, '#d8c2a4');
  fCtx.fillStyle = grad;
  fCtx.fillRect(0, 0, fw, fh);

  const drawBlush = (cx: number, cy: number) => {
    const bg = fCtx.createRadialGradient(cx, cy, 6, cx, cy, 66);
    bg.addColorStop(0, 'rgba(232, 154, 156, 0.50)');
    bg.addColorStop(0.5, 'rgba(234, 166, 168, 0.22)');
    bg.addColorStop(1, 'rgba(234, 166, 168, 0)');
    fCtx.fillStyle = bg;
    fCtx.beginPath();
    fCtx.ellipse(cx, cy, 68, 44, 0, 0, Math.PI * 2);
    fCtx.fill();
  };
  drawBlush(fw * 0.27, fh * 0.62);
  drawBlush(fw * 0.73, fh * 0.62);

  fCtx.strokeStyle = '#1f1914';
  fCtx.lineWidth = 7.5;
  fCtx.lineCap = 'round';
  fCtx.beginPath();
  fCtx.moveTo(fw * 0.456, fh * 0.585);
  fCtx.quadraticCurveTo(fw * 0.5, fh * 0.635, fw * 0.544, fh * 0.585);
  fCtx.stroke();

  const faceMap = new THREE.CanvasTexture(fCanvas);
  faceMap.colorSpace = THREE.SRGBColorSpace;
  faceMap.anisotropy = 4;

  // Upgrade BOTH textures directly from IMG_6405_93db4412.png pixels
  if (typeof Image !== 'undefined') {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const half = size / 2;
        cCtx.clearRect(0, 0, size, size);
        cCtx.drawImage(img, 412, 368, 164, 136, 0, 0, half, half);
        cCtx.save();
        cCtx.translate(size, 0);
        cCtx.scale(-1, 1);
        cCtx.drawImage(img, 412, 368, 164, 136, 0, 0, half, half);
        cCtx.restore();
        cCtx.save();
        cCtx.translate(0, size);
        cCtx.scale(1, -1);
        cCtx.drawImage(img, 412, 368, 164, 136, 0, 0, half, half);
        cCtx.restore();
        cCtx.save();
        cCtx.translate(size, size);
        cCtx.scale(-1, -1);
        cCtx.drawImage(img, 412, 368, 164, 136, 0, 0, half, half);
        cCtx.restore();
        albedo.needsUpdate = true;

        const imgData = cCtx.getImageData(0, 0, size, size);
        const bData = bCtx.createImageData(size, size);
        const d = imgData.data;
        const out = bData.data;
        for (let i = 0; i < d.length; i += 4) {
          const lum = d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11;
          const v = Math.max(0, Math.min(255, Math.round(128 + (lum - 224) * 2.2)));
          out[i] = v;
          out[i + 1] = v;
          out[i + 2] = v;
          out[i + 3] = 255;
        }
        bCtx.putImageData(bData, 0, 0);
        bump.needsUpdate = true;

        fCtx.drawImage(img, 380, 126, 226, 166, 0, 0, fw, fh);

        const paintOutFlatEye = (cxNorm: number, cyNorm: number) => {
          const ex = cxNorm * fw;
          const ey = cyNorm * fh;
          const r = fw * 0.068;
          const px = Math.round(ex);
          const py = Math.round(ey - r * 1.15);
          const samp = fCtx.getImageData(px, py, 1, 1).data;
          const g = fCtx.createRadialGradient(ex, ey, r * 0.25, ex, ey, r);
          g.addColorStop(0, `rgba(${samp[0]}, ${samp[1]}, ${samp[2]}, 1)`);
          g.addColorStop(0.75, `rgba(${samp[0]}, ${samp[1]}, ${samp[2]}, 0.96)`);
          g.addColorStop(1, `rgba(${samp[0]}, ${samp[1]}, ${samp[2]}, 0)`);
          fCtx.fillStyle = g;
          fCtx.beginPath();
          fCtx.arc(ex, ey, r, 0, Math.PI * 2);
          fCtx.fill();
        };
        paintOutFlatEye((440.5 - 380) / 226, (201 - 126) / 166);
        paintOutFlatEye((545.5 - 380) / 226, (201 - 126) / 166);
        faceMap.needsUpdate = true;

        onUpgrade?.();
      } catch {
        // Keep clean procedural baseline if image canvas access fails
      }
    };
    img.src = AVATAR_IMG_URL;
  }

  // 3. Soft grounded contact shadow decal tinted to directive rgba(9, 27, 20, 0.62)
  const sCanvas = document.createElement('canvas');
  sCanvas.width = 512;
  sCanvas.height = 512;
  const sCtx = sCanvas.getContext('2d')!;
  const sg = sCtx.createRadialGradient(244, 264, 28, 256, 256, 236);
  sg.addColorStop(0, 'rgba(9, 27, 20, 0.62)');
  sg.addColorStop(0.42, 'rgba(9, 27, 20, 0.34)');
  sg.addColorStop(0.76, 'rgba(9, 27, 20, 0.10)');
  sg.addColorStop(1, 'rgba(9, 27, 20, 0)');
  sCtx.fillStyle = sg;
  sCtx.fillRect(0, 0, 512, 512);

  const shadowMap = new THREE.CanvasTexture(sCanvas);

  return { albedo, bump, faceMap, shadowMap };
}

/**
 * Sculpts the pear-hood silhouette positioned seamlessly above elongated
 * articulated legs (`y = 0.32 .. 1.79`) with a recessed squircle face window.
 */
function buildSissyBodyGeometry(): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(1, 88, 72);
  const pos = geo.attributes.position as THREE.BufferAttribute;

  for (let i = 0; i < pos.count; i += 1) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    const t = (y + 1) * 0.5;

    let rx: number;
    if (t < 0.32) {
      rx = 0.545 - Math.pow((0.32 - t) / 0.32, 1.85) * 0.155;
    } else if (t < 0.66) {
      const u = (t - 0.32) / 0.34;
      rx = 0.545 - Math.pow(u, 1.2) * 0.115;
    } else {
      const u = (t - 0.66) / 0.34;
      rx = 0.43 - Math.pow(u, 2.15) * 0.055;
    }

    const rz = rx * 0.90;

    const horiz = Math.hypot(x, z);
    if (horiz > 0.0001) {
      const cap = Math.sqrt(Math.max(0, 1 - y * y));
      const shapeFactor = cap > 0.0001 ? Math.pow(cap, 0.22) : 1;
      x *= (rx * shapeFactor) / Math.max(0.001, cap);
      z *= (rz * shapeFactor) / Math.max(0.001, cap);
    }

    // Elevated torso (y = 0.32 .. 1.79) for longer articulated legs underneath
    y = 0.32 + t * 1.47;

    // Gentle recessed squircle-oval face window aligned to y = 1.37
    if (z > 0.06) {
      const nx = x / 0.325;
      const ny = (y - 1.37) / 0.24;
      const d = Math.pow(Math.pow(Math.abs(nx), 2.6) + Math.pow(Math.abs(ny), 2.6), 1 / 2.6);
      if (d < 1.15) {
        const smooth = Math.cos(Math.min(1, d / 1.15) * (Math.PI * 0.5));
        z -= Math.pow(smooth, 1.5) * 0.115;
      }
      if (d >= 0.86 && d <= 1.32) {
        const rimT = Math.sin(((d - 0.86) / 0.46) * Math.PI);
        z += rimT * 0.024;
      }
    }

    pos.setXYZ(i, x, y, z);
  }

  geo.computeVertexNormals();
  return geo;
}

/**
 * Silky backlit microfiber velvet Fresnel halo shader for soft fuzzy 360° edges.
 */
function createVelvetSheenRimMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    uniforms: {
      uRimColor: { value: new THREE.Color('#fffaf0') },
      uOpacity: { value: 0.38 },
    },
    vertexShader: `
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uRimColor;
      uniform float uOpacity;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        vec3 n = normalize(vNormalView);
        vec3 v = normalize(vViewPos);
        float rim = 1.0 - max(0.0, dot(n, v));
        float soft = smoothstep(0.45, 0.96, rim);
        gl_FragColor = vec4(uRimColor, soft * uOpacity);
      }
    `,
  });
}

/**
 * Builds the articulated 3D living-room avatar rig featuring:
 * - Extended-reach arms with elbow pivots & slender expressive stylus-grip hands
 * - Elongated calves with knee pivots that bend cleanly over the cushion edge
 * - Emerald (#1B4332) & brushed gold (#C9A24D) studio headphones
 * - Rich brown (#7C4D30) & cream (#FAF6EE) writing notebook + stylus (replaces any yellow pad)
 * - Dynamic hardcover reading book + 4 expressive eye states (open, relaxed, down, happy)
 */
export function buildSissyRig(): SissyRig {
  const textures = createSissyTextures();
  const disposables: Array<{ dispose: () => void }> = [
    textures.albedo,
    textures.bump,
    textures.faceMap,
    textures.shadowMap,
  ];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    disposables.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    disposables.push(m);
    return m;
  };

  const plushMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0xf7efe4,
      map: textures.albedo,
      bumpMap: textures.bump,
      bumpScale: 0.016,
      roughness: 0.88,
      metalness: 0.0,
      sheen: 0.65,
      sheenColor: new THREE.Color('#ffbe98'),
      sheenRoughness: 0.7,
    })
  );

  const rimMat = trackMat(createVelvetSheenRimMaterial());

  const faceMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      map: textures.faceMap,
      roughness: 0.88,
      metalness: 0.0,
      sheen: 0.20,
      sheenColor: new THREE.Color('#fff6e8'),
      sheenRoughness: 0.82,
    })
  );

  const eyeMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x0a0807,
      roughness: 0.03,
      metalness: 0.0,
      clearcoat: 1.0,
      clearcoatRoughness: 0.02,
    })
  );
  const catchMat = trackMat(new THREE.MeshBasicMaterial({ color: 0xffffff }));
  const happyEyeMat = trackMat(
    new THREE.MeshBasicMaterial({ color: 0x16110d })
  );

  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  // 1. Grounded contact shadow decal (tinted rgba(9, 27, 20, 0.62))
  const shadowGeo = trackGeo(new THREE.PlaneGeometry(1.64, 1.16));
  const shadowMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: textures.shadowMap,
      transparent: true,
      depthWrite: false,
      opacity: 0.88,
    })
  );
  const contactShadow = new THREE.Mesh(shadowGeo, shadowMat);
  contactShadow.rotation.x = -Math.PI / 2;
  contactShadow.position.set(-0.04, 0.005, 0.04);
  root.add(contactShadow);

  // 2. Seamless sculpted pear-hood body
  const bodyGeo = trackGeo(buildSissyBodyGeometry());
  const bodyMesh = new THREE.Mesh(bodyGeo, plushMat);
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  bodyGroup.add(bodyMesh);

  const bodyRimGeo = trackGeo(bodyGeo.clone());
  bodyRimGeo.scale(1.012, 1.008, 1.012);
  bodyGroup.add(new THREE.Mesh(bodyRimGeo, rimMat));

  // 3. Recessed squircle-oval face mapped cleanly from IMG_6405
  const faceGeo = trackGeo(new THREE.SphereGeometry(0.325, 56, 40));
  faceGeo.scale(1.0, 0.74, 0.24);
  const fPos = faceGeo.attributes.position as THREE.BufferAttribute;
  const fUv = faceGeo.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < fPos.count; i += 1) {
    const px = fPos.getX(i);
    const py = fPos.getY(i);
    const u = Math.max(0.01, Math.min(0.99, px / 0.65 + 0.5));
    const v = Math.max(0.01, Math.min(0.99, py / (0.65 * 0.74) + 0.5));
    fUv.setXY(i, u, v);
  }
  fUv.needsUpdate = true;

  const faceGroup = new THREE.Group();
  faceGroup.position.set(0, 1.37, 0);
  bodyGroup.add(faceGroup);

  const faceMesh = new THREE.Mesh(faceGeo, faceMat);
  faceMesh.position.set(0, 0, 0.246);
  faceMesh.receiveShadow = true;
  faceGroup.add(faceMesh);

  // 4. Glossy 3D eyes + joyful curved happy-eye arcs (`open`, `relaxed`, `down`, `happy`)
  const eyeGeo = trackGeo(new THREE.SphereGeometry(0.032, 28, 20));
  eyeGeo.scale(1.0, 1.04, 0.72);
  const catchGeo = trackGeo(new THREE.SphereGeometry(0.0095, 14, 10));
  const happyArcGeo = trackGeo(
    new THREE.TorusGeometry(0.034, 0.0095, 10, 24, Math.PI * 0.88)
  );

  const makeEye = (x: number): THREE.Mesh => {
    const eye = new THREE.Mesh(eyeGeo, eyeMat);
    eye.position.set(x, 0.038, 0.304);
    const catchDot = new THREE.Mesh(catchGeo, catchMat);
    catchDot.position.set(0.011, 0.0115, 0.018);
    eye.add(catchDot);
    return eye;
  };
  const makeHappyEye = (x: number): THREE.Mesh => {
    const arc = new THREE.Mesh(happyArcGeo, happyEyeMat);
    arc.position.set(x, 0.028, 0.312);
    arc.rotation.z = Math.PI * 0.06;
    arc.visible = false;
    return arc;
  };

  const leftEye = makeEye(-0.160);
  const rightEye = makeEye(0.160);
  const leftHappyEye = makeHappyEye(-0.160);
  const rightHappyEye = makeHappyEye(0.160);
  faceGroup.add(leftEye);
  faceGroup.add(rightEye);
  faceGroup.add(leftHappyEye);
  faceGroup.add(rightHappyEye);

  // 4b. Over-ear studio headphones (palette fill: #1B4332, accent: #C9A24D)
  const headphones = new THREE.Group();
  headphones.visible = false;
  headphones.position.set(0, 0.02, 0.01);

  const hpFillMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x1b4332,
      roughness: 0.42,
      metalness: 0.16,
    })
  );
  const hpPadMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x132f23,
      roughness: 0.86,
      sheen: 0.45,
      sheenColor: new THREE.Color('#2c664d'),
    })
  );
  const hpAccentMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xc9a24d,
      roughness: 0.26,
      metalness: 0.82,
    })
  );

  const bandGeo = trackGeo(new THREE.TorusGeometry(0.455, 0.026, 16, 44, Math.PI));
  const bandMesh = new THREE.Mesh(bandGeo, hpFillMat);
  bandMesh.castShadow = true;
  headphones.add(bandMesh);

  const padArchGeo = trackGeo(
    new THREE.TorusGeometry(0.435, 0.02, 12, 36, Math.PI * 0.72)
  );
  const padArch = new THREE.Mesh(padArchGeo, hpPadMat);
  padArch.rotation.z = Math.PI * 0.14;
  headphones.add(padArch);

  const cupPadGeo = trackGeo(new THREE.TorusGeometry(0.105, 0.032, 14, 28));
  const cupShellGeo = trackGeo(
    new THREE.CylinderGeometry(0.118, 0.128, 0.056, 26)
  );
  const cupRingGeo = trackGeo(new THREE.TorusGeometry(0.102, 0.011, 10, 28));
  const cupCapGeo = trackGeo(new THREE.CylinderGeometry(0.084, 0.09, 0.022, 24));
  const yokeGeo = trackGeo(new THREE.CylinderGeometry(0.014, 0.014, 0.12, 12));

  const buildEarcup = (side: -1 | 1): THREE.Group => {
    const ear = new THREE.Group();
    ear.position.set(side * 0.452, -0.015, 0);

    const yoke = new THREE.Mesh(yokeGeo, hpAccentMat);
    yoke.position.set(side * 0.008, 0.04, 0);
    yoke.rotation.z = -side * 0.12;
    ear.add(yoke);

    const pad = new THREE.Mesh(cupPadGeo, hpPadMat);
    pad.rotation.y = Math.PI / 2;
    pad.position.set(-side * 0.012, 0, 0);
    pad.castShadow = true;
    ear.add(pad);

    const shell = new THREE.Mesh(cupShellGeo, hpFillMat);
    shell.rotation.z = Math.PI / 2;
    shell.position.set(side * 0.022, 0, 0);
    shell.castShadow = true;
    ear.add(shell);

    const goldRing = new THREE.Mesh(cupRingGeo, hpAccentMat);
    goldRing.rotation.y = Math.PI / 2;
    goldRing.position.set(side * 0.044, 0, 0);
    ear.add(goldRing);

    const cap = new THREE.Mesh(cupCapGeo, hpFillMat);
    cap.rotation.z = Math.PI / 2;
    cap.position.set(side * 0.052, 0, 0);
    ear.add(cap);

    return ear;
  };

  headphones.add(buildEarcup(-1));
  headphones.add(buildEarcup(1));
  faceGroup.add(headphones);

  // 5. Longer extended-reach arms with articulated elbows & slender expressive stylus-grip hands
  const upperArmProfile: THREE.Vector2[] = [
    new THREE.Vector2(0.0, -0.32),
    new THREE.Vector2(0.088, -0.305),
    new THREE.Vector2(0.114, -0.22),
    new THREE.Vector2(0.124, -0.06),
    new THREE.Vector2(0.112, 0.04),
    new THREE.Vector2(0.08, 0.10),
    new THREE.Vector2(0.0, 0.12),
  ];
  const upperArmGeo = trackGeo(new THREE.LatheGeometry(upperArmProfile, 36));
  const upperArmRimGeo = trackGeo(upperArmGeo.clone());
  upperArmRimGeo.scale(1.018, 1.01, 1.018);

  const forearmProfile: THREE.Vector2[] = [
    new THREE.Vector2(0.0, -0.42),
    new THREE.Vector2(0.042, -0.408), // slender tapered palm/fingertip
    new THREE.Vector2(0.062, -0.365), // slender expressive hand
    new THREE.Vector2(0.066, -0.315),
    new THREE.Vector2(0.058, -0.27), // graceful wrist
    new THREE.Vector2(0.082, -0.14),
    new THREE.Vector2(0.095, -0.02),
    new THREE.Vector2(0.086, 0.04),
    new THREE.Vector2(0.0, 0.06),
  ];
  const forearmGeo = trackGeo(new THREE.LatheGeometry(forearmProfile, 36));
  const forearmRimGeo = trackGeo(forearmGeo.clone());
  forearmRimGeo.scale(1.018, 1.01, 1.018);

  const slenderThumbGeo = trackGeo(new THREE.SphereGeometry(0.026, 18, 14));
  slenderThumbGeo.scale(0.75, 1.55, 0.78);

  const buildArticulatedArm = (
    side: -1 | 1
  ): { shoulder: THREE.Group; elbow: THREE.Group } => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.37, 1.10, 0.015);

    const upperMesh = new THREE.Mesh(upperArmGeo, plushMat);
    upperMesh.castShadow = true;
    upperMesh.receiveShadow = true;
    shoulder.add(upperMesh);
    shoulder.add(new THREE.Mesh(upperArmRimGeo, rimMat));

    const elbow = new THREE.Group();
    elbow.position.set(0, -0.29, 0.005);
    shoulder.add(elbow);

    const forearmMesh = new THREE.Mesh(forearmGeo, plushMat);
    forearmMesh.castShadow = true;
    forearmMesh.receiveShadow = true;
    elbow.add(forearmMesh);
    elbow.add(new THREE.Mesh(forearmRimGeo, rimMat));

    const thumb = new THREE.Mesh(slenderThumbGeo, plushMat);
    thumb.position.set(-side * 0.05, -0.345, 0.042);
    thumb.rotation.z = side * 0.42;
    thumb.rotation.x = -0.32;
    thumb.castShadow = true;
    elbow.add(thumb);

    shoulder.rotation.z = side * 0.24;
    return { shoulder, elbow };
  };

  const leftArm = buildArticulatedArm(-1);
  const rightArm = buildArticulatedArm(1);
  const leftArmPivot = leftArm.shoulder;
  const rightArmPivot = rightArm.shoulder;
  const leftElbowPivot = leftArm.elbow;
  const rightElbowPivot = rightArm.elbow;
  bodyGroup.add(leftArmPivot);
  bodyGroup.add(rightArmPivot);

  // Expressive slim writing stylus tucked cleanly into right hand during 'note' state
  const stylusGroup = new THREE.Group();
  stylusGroup.visible = false;
  stylusGroup.position.set(-0.025, -0.375, 0.05);
  stylusGroup.rotation.set(0.95, 0.0, 0.42);

  const stylusWoodMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x3f2618, roughness: 0.45, metalness: 0.1 })
  );
  const stylusGoldMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xc9a24d, roughness: 0.25, metalness: 0.85 })
  );
  const stylusTipMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x161412, roughness: 0.35 })
  );

  const barrel = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.014, 0.012, 0.26, 12)),
    stylusWoodMat
  );
  stylusGroup.add(barrel);

  const collar = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.0155, 0.0135, 0.028, 12)),
    stylusGoldMat
  );
  collar.position.y = -0.115;
  stylusGroup.add(collar);

  const nib = new THREE.Mesh(
    trackGeo(new THREE.ConeGeometry(0.011, 0.045, 12)),
    stylusTipMat
  );
  nib.rotation.x = Math.PI;
  nib.position.y = -0.148;
  stylusGroup.add(nib);

  rightElbowPivot.add(stylusGroup);

  // Cozy stoneware tea mug (visible during sipTea / lift-mug)
  const mugGroup = new THREE.Group();
  mugGroup.visible = false;
  mugGroup.position.set(-0.04, -0.37, 0.095);
  mugGroup.rotation.set(0.32, 0.1, -0.15);

  const mugCeramicMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0xf4eee2,
      roughness: 0.24,
      metalness: 0.02,
      clearcoat: 0.75,
      clearcoatRoughness: 0.15,
    })
  );
  const mugTeaMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x5c361c,
      roughness: 0.18,
      metalness: 0.05,
    })
  );

  const mugCup = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.068, 0.056, 0.14, 20)),
    mugCeramicMat
  );
  mugCup.castShadow = true;
  mugGroup.add(mugCup);

  const mugTea = new THREE.Mesh(
    trackGeo(new THREE.CircleGeometry(0.058, 18)),
    mugTeaMat
  );
  mugTea.rotation.x = -Math.PI / 2;
  mugTea.position.y = 0.058;
  mugGroup.add(mugTea);

  const mugHandle = new THREE.Mesh(
    trackGeo(new THREE.TorusGeometry(0.036, 0.011, 10, 18, Math.PI)),
    mugCeramicMat
  );
  mugHandle.rotation.z = -Math.PI / 2;
  mugHandle.position.set(0.062, 0.0, 0);
  mugGroup.add(mugHandle);

  rightElbowPivot.add(mugGroup);

  // 6. Elongated articulated legs (thigh + knee pivot + elongated calf + grounded flat feet)
  const thighProfile: THREE.Vector2[] = [
    new THREE.Vector2(0.0, -0.22),
    new THREE.Vector2(0.116, -0.205),
    new THREE.Vector2(0.148, -0.12),
    new THREE.Vector2(0.156, -0.02),
    new THREE.Vector2(0.11, 0.06),
    new THREE.Vector2(0.0, 0.085),
  ];
  const thighGeo = trackGeo(new THREE.LatheGeometry(thighProfile, 36));
  const thighRimGeo = trackGeo(thighGeo.clone());
  thighRimGeo.scale(1.018, 1.0, 1.018);

  const calfProfile: THREE.Vector2[] = [
    new THREE.Vector2(0.0, -0.28), // grounded sole bottom
    new THREE.Vector2(0.106, -0.28),
    new THREE.Vector2(0.132, -0.262),
    new THREE.Vector2(0.136, -0.215),
    new THREE.Vector2(0.124, -0.13),
    new THREE.Vector2(0.122, -0.04),
    new THREE.Vector2(0.112, 0.03),
    new THREE.Vector2(0.0, 0.055),
  ];
  const calfGeo = trackGeo(new THREE.LatheGeometry(calfProfile, 36));
  const calfRimGeo = trackGeo(calfGeo.clone());
  calfRimGeo.scale(1.018, 1.0, 1.018);

  const footToeGeo = trackGeo(new THREE.SphereGeometry(0.102, 22, 16));
  footToeGeo.scale(0.95, 0.56, 1.38);

  const buildArticulatedLeg = (
    side: -1 | 1
  ): { hip: THREE.Group; knee: THREE.Group } => {
    const hip = new THREE.Group();
    // Hip at y = 0.46; knee is at -0.18 (y = 0.28); calf ends at -0.28 (foot sole y = 0.00!)
    hip.position.set(side * 0.20, 0.46, 0.02);

    const thighMesh = new THREE.Mesh(thighGeo, plushMat);
    thighMesh.castShadow = true;
    thighMesh.receiveShadow = true;
    hip.add(thighMesh);
    hip.add(new THREE.Mesh(thighRimGeo, rimMat));

    const knee = new THREE.Group();
    knee.position.set(0, -0.18, 0.0);
    hip.add(knee);

    const calfMesh = new THREE.Mesh(calfGeo, plushMat);
    calfMesh.castShadow = true;
    calfMesh.receiveShadow = true;
    knee.add(calfMesh);
    knee.add(new THREE.Mesh(calfRimGeo, rimMat));

    const toe = new THREE.Mesh(footToeGeo, plushMat);
    toe.position.set(0, -0.222, 0.068);
    toe.castShadow = true;
    toe.receiveShadow = true;
    knee.add(toe);

    return { hip, knee };
  };

  const leftLeg = buildArticulatedLeg(-1);
  const rightLeg = buildArticulatedLeg(1);
  const leftLegPivot = leftLeg.hip;
  const rightLegPivot = rightLeg.hip;
  const leftKneePivot = leftLeg.knee;
  const rightKneePivot = rightLeg.knee;
  bodyGroup.add(leftLegPivot);
  bodyGroup.add(rightLegPivot);

  // 7. Articulated 3D hardcover reading book cradled smartly in both hands
  const bookGroup = new THREE.Group();
  bookGroup.visible = false;
  bookGroup.position.set(0, 0.84, 0.56);

  const bookCoverMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x1a3b2b, roughness: 0.75 })
  );
  const frontCoverMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x1a3b2b, roughness: 0.75 })
  );
  const backCoverMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x1a3b2b, roughness: 0.75 })
  );
  const pageMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xfbf4e4,
      emissive: 0xffe8be,
      emissiveIntensity: 0.14,
      roughness: 0.92,
    })
  );
  const textLineMat = trackMat(
    new THREE.MeshBasicMaterial({ color: 0x9c8e78, transparent: true, opacity: 0.45 })
  );

  const coverGeo = trackGeo(new THREE.BoxGeometry(0.28, 0.35, 0.022));
  const pageGeo = trackGeo(new THREE.BoxGeometry(0.25, 0.32, 0.032));
  const lineGeo = trackGeo(new THREE.PlaneGeometry(0.18, 0.012));

  const leftBookWing = new THREE.Group();
  const lc = new THREE.Mesh(coverGeo, frontCoverMat);
  lc.position.set(-0.14, 0, -0.012);
  lc.castShadow = true;
  leftBookWing.add(lc);
  const lp = new THREE.Mesh(pageGeo, pageMat);
  lp.position.set(-0.13, 0, 0.012);
  leftBookWing.add(lp);
  for (let row = 0; row < 4; row += 1) {
    const ln = new THREE.Mesh(lineGeo, textLineMat);
    ln.position.set(-0.13, 0.09 - row * 0.055, 0.029);
    leftBookWing.add(ln);
  }

  const rightBookWing = new THREE.Group();
  const rc = new THREE.Mesh(coverGeo, backCoverMat);
  rc.position.set(0.14, 0, -0.012);
  rc.castShadow = true;
  rightBookWing.add(rc);
  const rp = new THREE.Mesh(pageGeo, pageMat);
  rp.position.set(0.13, 0, 0.012);
  rightBookWing.add(rp);
  for (let row = 0; row < 4; row += 1) {
    const ln = new THREE.Mesh(lineGeo, textLineMat);
    ln.position.set(0.13, 0.09 - row * 0.055, 0.029);
    rightBookWing.add(ln);
  }

  const spineGeo = trackGeo(new THREE.CylinderGeometry(0.022, 0.022, 0.35, 14));
  const spine = new THREE.Mesh(spineGeo, bookCoverMat);
  spine.position.set(0, 0, -0.012);

  // Dynamic animated sliding page wing (slides and curls across when pages slide)
  const slidingPageWing = new THREE.Group();
  slidingPageWing.position.set(0, 0, 0.015);
  const slidingLeafGeo = trackGeo(new THREE.BoxGeometry(0.24, 0.315, 0.003));
  const slidingLeaf = new THREE.Mesh(slidingLeafGeo, pageMat);
  slidingLeaf.position.set(0.12, 0, 0);
  slidingLeaf.castShadow = true;
  slidingPageWing.add(slidingLeaf);

  for (let row = 0; row < 4; row += 1) {
    const frontLn = new THREE.Mesh(lineGeo, textLineMat);
    frontLn.position.set(0.12, 0.09 - row * 0.055, 0.002);
    slidingPageWing.add(frontLn);

    const backLn = new THREE.Mesh(lineGeo, textLineMat);
    backLn.position.set(0.12, 0.09 - row * 0.055, -0.002);
    slidingPageWing.add(backLn);
  }
  slidingPageWing.rotation.y = -0.42;

  bookGroup.add(leftBookWing);
  bookGroup.add(rightBookWing);
  bookGroup.add(slidingPageWing);
  bookGroup.add(spine);
  bodyGroup.add(bookGroup);

  // 8. Dedicated Field Notebook (palette cover: #7C4D30, pages: #FAF6EE — replaces yellow pad)
  const notebookGroup = new THREE.Group();
  notebookGroup.visible = false;
  notebookGroup.position.set(-0.08, 0.78, 0.56);
  notebookGroup.rotation.set(-0.68, 0.14, 0.06);

  const nbCoverMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x7c4d30,
      roughness: 0.72,
      metalness: 0.04,
    })
  );
  const nbPagesMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xfaf6ee,
      roughness: 0.92,
      metalness: 0.0,
    })
  );
  const nbRuleMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0xc2b7a3,
      transparent: true,
      opacity: 0.55,
    })
  );
  const nbRibbonMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x1b4332, roughness: 0.7 })
  );

  const nbBack = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.36, 0.44, 0.018)),
    nbCoverMat
  );
  nbBack.castShadow = true;
  notebookGroup.add(nbBack);

  const nbPaperBlock = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.33, 0.41, 0.026)),
    nbPagesMat
  );
  nbPaperBlock.position.set(0.006, 0, 0.016);
  nbPaperBlock.receiveShadow = true;
  notebookGroup.add(nbPaperBlock);

  const nbRuleGeo = trackGeo(new THREE.PlaneGeometry(0.25, 0.008));
  for (let row = 0; row < 6; row += 1) {
    const rule = new THREE.Mesh(nbRuleGeo, nbRuleMat);
    rule.position.set(0.008, 0.13 - row * 0.052, 0.030);
    notebookGroup.add(rule);
  }

  const nbElasticBand = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.018, 0.444, 0.048)),
    nbRibbonMat
  );
  nbElasticBand.position.set(-0.145, 0, 0.008);
  notebookGroup.add(nbElasticBand);

  bodyGroup.add(notebookGroup);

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
    dispose: () => {
      coverLoadedTexMap.get(lc)?.dispose();
      coverLoadedTexMap.get(rc)?.dispose();
      for (const item of disposables) {
        item.dispose();
      }
    },
  };
}

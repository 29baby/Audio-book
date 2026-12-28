import * as THREE from 'three';

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export interface BabyBlueSissyTextures {
  poloAlbedo: THREE.CanvasTexture;
  poloBump: THREE.CanvasTexture;
  trouserAlbedo: THREE.CanvasTexture;
  trouserBump: THREE.CanvasTexture;
  shoeAlbedo: THREE.CanvasTexture;
  shoeBump: THREE.CanvasTexture;
  creamAlbedo: THREE.CanvasTexture;
  creamBump: THREE.CanvasTexture;
  faceAlbedo: THREE.CanvasTexture;
  bookPageAlbedo: THREE.CanvasTexture;
  notebookPageAlbedo: THREE.CanvasTexture;
  ceramicAlbedo: THREE.CanvasTexture;
  shadowMap: THREE.CanvasTexture;
  steamMap: THREE.CanvasTexture;
  dispose: () => void;
}

function makeColorTex(
  canvas: HTMLCanvasElement,
  repeatX = 1,
  repeatY = 1,
  wrap: THREE.Wrapping = THREE.RepeatWrapping
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = wrap;
  tex.wrapT = wrap;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 8;
  return tex;
}

function makeDataTex(
  canvas: HTMLCanvasElement,
  repeatX = 1,
  repeatY = 1,
  wrap: THREE.Wrapping = THREE.RepeatWrapping
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = wrap;
  tex.wrapT = wrap;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 8;
  return tex;
}

/**
 * Generates clean, tactile, zero-dependency procedural PBR textures for Sissy:
 * warm brown piqué knit polo shirt, baby-blue diagonal twill trousers,
 * sunshine-yellow stitched canvas shoes, soft espresso hair, peach-cream face,
 * crisp pages, and a thin grounded contact shadow.
 */
export function createBabyBlueSissyTextures(): BabyBlueSissyTextures {
  const rand = seededRand(405912);

  // -------------------------------------------------------------------------
  // 1. Warm Chestnut-Brown Piqué Knit Polo Cotton (Albedo + Bump)
  // -------------------------------------------------------------------------
  const pTexSize = 512;
  const pColCan = document.createElement('canvas');
  pColCan.width = pTexSize;
  pColCan.height = pTexSize;
  const pCtx = pColCan.getContext('2d')!;

  const pBumpCan = document.createElement('canvas');
  pBumpCan.width = pTexSize;
  pBumpCan.height = pTexSize;
  const pBCtx = pBumpCan.getContext('2d')!;

  pCtx.fillStyle = '#734a31';
  pCtx.fillRect(0, 0, pTexSize, pTexSize);
  pBCtx.fillStyle = '#7a7a7a';
  pBCtx.fillRect(0, 0, pTexSize, pTexSize);

  // Soft natural heather mottling
  for (let i = 0; i < 200; i += 1) {
    const x = rand() * pTexSize;
    const y = rand() * pTexSize;
    const r = 16 + rand() * 38;
    const g = pCtx.createRadialGradient(x, y, 0, x, y, r);
    const light = rand() > 0.48;
    g.addColorStop(0, light ? 'rgba(146, 98, 66, 0.14)' : 'rgba(84, 52, 34, 0.14)');
    g.addColorStop(1, 'rgba(115, 74, 49, 0)');
    pCtx.fillStyle = g;
    pCtx.beginPath();
    pCtx.arc(x, y, r, 0, Math.PI * 2);
    pCtx.fill();
  }

  // Honeycomb piqué polo knit dimples
  const cell = 8;
  for (let y = 0; y < pTexSize; y += cell) {
    const rowOff = (y / cell) % 2 === 0 ? 0 : cell * 0.5;
    for (let x = 0; x < pTexSize; x += cell) {
      const cx = (x + rowOff) % pTexSize;
      pCtx.fillStyle = 'rgba(68, 41, 26, 0.24)';
      pCtx.beginPath();
      pCtx.arc(cx, y + 2, 1.8, 0, Math.PI * 2);
      pCtx.fill();

      pCtx.fillStyle = 'rgba(164, 114, 80, 0.18)';
      pCtx.beginPath();
      pCtx.arc(cx + 2, y + 5, 1.9, 0, Math.PI * 2);
      pCtx.fill();

      pBCtx.fillStyle = 'rgba(62, 62, 62, 0.45)';
      pBCtx.beginPath();
      pBCtx.arc(cx, y + 2, 2.0, 0, Math.PI * 2);
      pBCtx.fill();

      pBCtx.fillStyle = 'rgba(196, 196, 196, 0.36)';
      pBCtx.beginPath();
      pBCtx.arc(cx + 2, y + 5, 2.1, 0, Math.PI * 2);
      pBCtx.fill();
    }
  }

  const poloAlbedo = makeColorTex(pColCan, 2.2, 2.2, THREE.RepeatWrapping);
  const poloBump = makeDataTex(pBumpCan, 2.2, 2.2, THREE.RepeatWrapping);

  // -------------------------------------------------------------------------
  // 2. Baby-Blue Diagonal Chino / Twill Trousers (Albedo + Bump)
  // -------------------------------------------------------------------------
  const tSize = 512;
  const tCol = document.createElement('canvas');
  tCol.width = tSize;
  tCol.height = tSize;
  const tc = tCol.getContext('2d')!;

  const tBump = document.createElement('canvas');
  tBump.width = tSize;
  tBump.height = tSize;
  const tb = tBump.getContext('2d')!;

  tc.fillStyle = '#a8d4f4';
  tc.fillRect(0, 0, tSize, tSize);
  tb.fillStyle = '#7e7e7e';
  tb.fillRect(0, 0, tSize, tSize);

  for (let i = 0; i < 220; i += 1) {
    const x = rand() * tSize;
    const y = rand() * tSize;
    const r = 18 + rand() * 44;
    const g = tc.createRadialGradient(x, y, 0, x, y, r);
    const light = rand() > 0.46;
    g.addColorStop(0, light ? 'rgba(222, 241, 255, 0.14)' : 'rgba(122, 174, 214, 0.12)');
    g.addColorStop(1, 'rgba(168, 212, 244, 0)');
    tc.fillStyle = g;
    tc.beginPath();
    tc.arc(x, y, r, 0, Math.PI * 2);
    tc.fill();
  }

  // Diagonal 45° chino twill ribbing
  tc.lineWidth = 2;
  tb.lineWidth = 2;
  for (let d = -tSize; d < tSize * 2; d += 6) {
    const bright = Math.abs(d) % 12 === 0;
    tc.strokeStyle = bright ? 'rgba(240, 250, 255, 0.16)' : 'rgba(104, 152, 194, 0.13)';
    tc.beginPath();
    tc.moveTo(d, 0);
    tc.lineTo(d + tSize, tSize);
    tc.stroke();

    tb.strokeStyle = bright ? 'rgba(182, 182, 182, 0.30)' : 'rgba(84, 84, 84, 0.28)';
    tb.beginPath();
    tb.moveTo(d, 0);
    tb.lineTo(d + tSize, tSize);
    tb.stroke();
  }

  const trouserAlbedo = makeColorTex(tCol, 2.0, 2.6, THREE.RepeatWrapping);
  const trouserBump = makeDataTex(tBump, 2.0, 2.6, THREE.RepeatWrapping);

  // -------------------------------------------------------------------------
  // 3. Cheerful Golden-Yellow Canvas Shoe Fabric (Albedo + Bump)
  // -------------------------------------------------------------------------
  const sSize = 256;
  const sCol = document.createElement('canvas');
  sCol.width = sSize;
  sCol.height = sSize;
  const sc = sCol.getContext('2d')!;

  const sBump = document.createElement('canvas');
  sBump.width = sSize;
  sBump.height = sSize;
  const sb = sBump.getContext('2d')!;

  sc.fillStyle = '#f2c52b';
  sc.fillRect(0, 0, sSize, sSize);
  sb.fillStyle = '#7e7e7e';
  sb.fillRect(0, 0, sSize, sSize);

  for (let y = 0; y < sSize; y += 4) {
    const alt = y % 8 === 0;
    sc.fillStyle = alt ? 'rgba(255, 240, 158, 0.18)' : 'rgba(202, 148, 12, 0.12)';
    sc.fillRect(0, y, sSize, 2);
    sb.fillStyle = alt ? 'rgba(176, 176, 176, 0.32)' : 'rgba(92, 92, 92, 0.30)';
    sb.fillRect(0, y, sSize, 2);
  }
  for (let x = 0; x < sSize; x += 4) {
    const alt = x % 8 === 0;
    sc.fillStyle = alt ? 'rgba(255, 242, 172, 0.14)' : 'rgba(196, 142, 12, 0.11)';
    sc.fillRect(x, 0, 2, sSize);
    sb.fillStyle = alt ? 'rgba(168, 168, 168, 0.24)' : 'rgba(96, 96, 96, 0.24)';
    sb.fillRect(x, 0, 2, sSize);
  }

  const shoeAlbedo = makeColorTex(sCol, 1.5, 1.5, THREE.RepeatWrapping);
  const shoeBump = makeDataTex(sBump, 1.5, 1.5, THREE.RepeatWrapping);

  // -------------------------------------------------------------------------
  // 4. Soft Oat-Cream Plush Fleece (Original Sissy Head & Mitten Hands)
  // -------------------------------------------------------------------------
  const crSize = 256;
  const crCol = document.createElement('canvas');
  crCol.width = crSize;
  crCol.height = crSize;
  const crc = crCol.getContext('2d')!;

  const crBump = document.createElement('canvas');
  crBump.width = crSize;
  crBump.height = crSize;
  const crb = crBump.getContext('2d')!;

  crc.fillStyle = '#efe6d8';
  crc.fillRect(0, 0, crSize, crSize);
  crb.fillStyle = '#7e7e7e';
  crb.fillRect(0, 0, crSize, crSize);

  for (let i = 0; i < 2400; i += 1) {
    const x = rand() * crSize;
    const y = rand() * crSize;
    const len = 3 + rand() * 7;
    const ang = rand() * Math.PI * 2;
    crc.strokeStyle = rand() > 0.45 ? 'rgba(255, 251, 245, 0.28)' : 'rgba(214, 198, 178, 0.22)';
    crc.lineWidth = 1.0;
    crc.beginPath();
    crc.moveTo(x, y);
    crc.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    crc.stroke();

    crb.strokeStyle = rand() > 0.5 ? 'rgba(190, 190, 190, 0.28)' : 'rgba(92, 92, 92, 0.26)';
    crb.lineWidth = 1.2;
    crb.beginPath();
    crb.moveTo(x, y);
    crb.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    crb.stroke();
  }

  const creamAlbedo = makeColorTex(crCol, 2.0, 2.0, THREE.RepeatWrapping);
  const creamBump = makeDataTex(crBump, 2.0, 2.0, THREE.RepeatWrapping);

  // -------------------------------------------------------------------------
  // 5. Sweet Warm Peach-Cream Face with Airbrushed Rosy Cheeks
  // -------------------------------------------------------------------------
  const fw = 512;
  const fh = 384;
  const fCanvas = document.createElement('canvas');
  fCanvas.width = fw;
  fCanvas.height = fh;
  const fc = fCanvas.getContext('2d')!;

  const fg = fc.createRadialGradient(fw * 0.5, fh * 0.46, 22, fw * 0.5, fh * 0.5, fw * 0.56);
  fg.addColorStop(0.0, '#fff5e9');
  fg.addColorStop(0.60, '#fae7d4');
  fg.addColorStop(0.88, '#f1d8be');
  fg.addColorStop(1.0, '#e3c6aa');
  fc.fillStyle = fg;
  fc.fillRect(0, 0, fw, fh);

  const drawBlush = (cx: number, cy: number) => {
    const bg = fc.createRadialGradient(cx, cy, 4, cx, cy, 62);
    bg.addColorStop(0.0, 'rgba(238, 148, 152, 0.44)');
    bg.addColorStop(0.55, 'rgba(240, 170, 172, 0.18)');
    bg.addColorStop(1.0, 'rgba(240, 170, 172, 0)');
    fc.fillStyle = bg;
    fc.beginPath();
    fc.ellipse(cx, cy, 68, 42, 0, 0, Math.PI * 2);
    fc.fill();
  };
  drawBlush(fw * 0.25, fh * 0.62);
  drawBlush(fw * 0.75, fh * 0.62);

  const faceAlbedo = makeColorTex(fCanvas, 1, 1, THREE.ClampToEdgeWrapping);

  // -------------------------------------------------------------------------
  // 6. Clean Editorial Cream Book Page Spread
  // -------------------------------------------------------------------------
  const pSize = 512;
  const pCol = document.createElement('canvas');
  pCol.width = pSize;
  pCol.height = pSize;
  const pc = pCol.getContext('2d')!;
  const pg = pc.createLinearGradient(0, 0, pSize, 0);
  pg.addColorStop(0.0, '#ede4d6');
  pg.addColorStop(0.12, '#fbf7f0');
  pg.addColorStop(0.90, '#fdfaf4');
  pg.addColorStop(1.0, '#efe6d8');
  pc.fillStyle = pg;
  pc.fillRect(0, 0, pSize, pSize);

  pc.strokeStyle = 'rgba(138, 96, 68, 0.48)';
  pc.lineWidth = 2.5;
  pc.beginPath();
  pc.moveTo(64, 62);
  pc.lineTo(pSize - 64, 62);
  pc.stroke();

  pc.fillStyle = 'rgba(66, 72, 82, 0.42)';
  for (let r = 0; r < 14; r += 1) {
    const y = 96 + r * 24;
    const w = r === 13 ? 196 : 384 - rand() * 34;
    pc.fillRect(64, y, w, 5.5);
  }
  const bookPageAlbedo = makeColorTex(pCol, 1, 1, THREE.ClampToEdgeWrapping);

  // -------------------------------------------------------------------------
  // 7. Minimalist Pastel-Ruled Field Notebook Page
  // -------------------------------------------------------------------------
  const nCol = document.createElement('canvas');
  nCol.width = pSize;
  nCol.height = pSize;
  const nc = nCol.getContext('2d')!;
  nc.fillStyle = '#fcfaf6';
  nc.fillRect(0, 0, pSize, pSize);
  for (let i = 0; i < 12; i += 1) {
    const y = 62 + i * 34;
    nc.strokeStyle = 'rgba(134, 180, 214, 0.34)';
    nc.lineWidth = 1.6;
    nc.beginPath();
    nc.moveTo(40, y);
    nc.lineTo(pSize - 40, y);
    nc.stroke();
    if (i < 5) {
      nc.strokeStyle = 'rgba(72, 92, 112, 0.48)';
      nc.lineWidth = 2.4;
      nc.lineCap = 'round';
      nc.beginPath();
      let wx = 56;
      const wEnd = i === 4 ? 260 : pSize - 80 - rand() * 60;
      nc.moveTo(wx, y - 8);
      while (wx < wEnd) {
        const seg = 14 + rand() * 18;
        nc.quadraticCurveTo(wx + seg * 0.4, y - 16 - rand() * 4, wx + seg, y - 7);
        wx += seg + 4;
      }
      nc.stroke();
    }
  }
  const notebookPageAlbedo = makeColorTex(nCol, 1, 1, THREE.ClampToEdgeWrapping);

  // -------------------------------------------------------------------------
  // 8. Baby-Blue & Cloud-Cream Dipped Ceramic Mug Glaze
  // -------------------------------------------------------------------------
  const mSize = 256;
  const mCol = document.createElement('canvas');
  mCol.width = mSize;
  mCol.height = mSize;
  const mc = mCol.getContext('2d')!;
  const mg = mc.createLinearGradient(0, 0, 0, mSize);
  mg.addColorStop(0.0, '#fbf8f3');
  mg.addColorStop(0.60, '#f5efe6');
  mg.addColorStop(0.64, '#a8d4f4');
  mg.addColorStop(1.0, '#88bce2');
  mc.fillStyle = mg;
  mc.fillRect(0, 0, mSize, mSize);
  const ceramicAlbedo = makeColorTex(mCol, 1, 1, THREE.RepeatWrapping);

  // -------------------------------------------------------------------------
  // 9. Thin, Soft Airy Grounded Contact Shadow Decal
  // -------------------------------------------------------------------------
  const shCol = document.createElement('canvas');
  shCol.width = 512;
  shCol.height = 512;
  const shc = shCol.getContext('2d')!;
  const shg = shc.createRadialGradient(256, 260, 18, 256, 256, 224);
  shg.addColorStop(0.0, 'rgba(32, 48, 66, 0.34)');
  shg.addColorStop(0.42, 'rgba(32, 48, 66, 0.16)');
  shg.addColorStop(0.76, 'rgba(32, 48, 66, 0.04)');
  shg.addColorStop(1.0, 'rgba(32, 48, 66, 0)');
  shc.fillStyle = shg;
  shc.fillRect(0, 0, 512, 512);
  const shadowMap = new THREE.CanvasTexture(shCol);

  // -------------------------------------------------------------------------
  // 10. Soft Rising Tea Steam Puff
  // -------------------------------------------------------------------------
  const stCol = document.createElement('canvas');
  stCol.width = 128;
  stCol.height = 128;
  const stc = stCol.getContext('2d')!;
  const stg = stc.createRadialGradient(64, 64, 4, 64, 64, 58);
  stg.addColorStop(0.0, 'rgba(255, 255, 255, 0.62)');
  stg.addColorStop(0.48, 'rgba(240, 248, 255, 0.24)');
  stg.addColorStop(1.0, 'rgba(240, 248, 255, 0)');
  stc.fillStyle = stg;
  stc.fillRect(0, 0, 128, 128);
  const steamMap = new THREE.CanvasTexture(stCol);

  const all = [
    poloAlbedo,
    poloBump,
    trouserAlbedo,
    trouserBump,
    shoeAlbedo,
    shoeBump,
    creamAlbedo,
    creamBump,
    faceAlbedo,
    bookPageAlbedo,
    notebookPageAlbedo,
    ceramicAlbedo,
    shadowMap,
    steamMap,
  ];

  return {
    poloAlbedo,
    poloBump,
    trouserAlbedo,
    trouserBump,
    shoeAlbedo,
    shoeBump,
    creamAlbedo,
    creamBump,
    faceAlbedo,
    bookPageAlbedo,
    notebookPageAlbedo,
    ceramicAlbedo,
    shadowMap,
    steamMap,
    dispose: () => {
      for (const t of all) t.dispose();
    },
  };
}

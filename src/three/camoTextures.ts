import * as THREE from 'three';

export const CAMO_TEXTURE_ASSET_URL = '/assets/aistudio/image_93806046.png';

export interface CamoTextureSet {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  dispose: () => void;
}

function seededRandom(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function drawHorizontalCamoBlob(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  rot: number,
  rand: () => number,
  width: number,
  height: number
) {
  const points = 14;
  const radii: number[] = [];
  for (let i = 0; i < points; i++) {
    radii.push(0.58 + rand() * 0.74);
  }

  const drawAtOffset = (ox: number, oy: number) => {
    ctx.beginPath();
    for (let i = 0; i <= points; i++) {
      const idx = i % points;
      const nextIdx = (i + 1) % points;
      const a0 = (idx / points) * Math.PI * 2 + rot;
      const a1 = (nextIdx / points) * Math.PI * 2 + rot;

      const x0 = cx + ox + Math.cos(a0) * rx * radii[idx];
      const y0 = cy + oy + Math.sin(a0) * ry * radii[idx];
      const x1 = cx + ox + Math.cos(a1) * rx * radii[nextIdx];
      const y1 = cy + oy + Math.sin(a1) * ry * radii[nextIdx];

      const mx = (x0 + x1) * 0.5;
      const my = (y0 + y1) * 0.5;
      if (i === 0) {
        ctx.moveTo(mx, my);
      } else {
        ctx.quadraticCurveTo(x0, y0, mx, my);
      }
    }
    ctx.closePath();
    ctx.fill();
  };

  for (const ox of [-width, 0, width]) {
    for (const oy of [-height, 0, height]) {
      drawAtOffset(ox, oy);
    }
  }
}

/**
 * Generates seamless Black/Charcoal/Grey Camouflage PBR textures powered by the
 * provided seamless camo asset (/assets/aistudio/image_93806046.png), with an
 * instant matching horizontal-blob fallback until the local PNG finishes decoding.
 */
export function createBlackCamoTextures(
  renderer: THREE.WebGLRenderer,
  repeatX = 2,
  repeatY = 1,
  seed = 9012
): CamoTextureSet {
  const size = 512;
  const rand = seededRandom(seed);

  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;

  // Immediate fallback matching the #080808 / #1f1f1f / #3e3e3e / #6b6b6b palette
  cCtx.fillStyle = '#0a0a0a';
  cCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#d4d4d4';
  rCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#686868';
  bCtx.fillRect(0, 0, size, size);

  const layers = [
    { count: 28, color: '#222222', rough: '#b0b0b0', bump: '#8a8a8a', minR: 34, maxR: 78 },
    { count: 24, color: '#424242', rough: '#8c8c8c', bump: '#a8a8a8', minR: 26, maxR: 62 },
    { count: 18, color: '#6b6b6b', rough: '#6e6e6e', bump: '#c8c8c8', minR: 18, maxR: 46 },
    { count: 22, color: '#080808', rough: '#e6e6e6', bump: '#525252', minR: 14, maxR: 38 },
  ];

  for (const layer of layers) {
    cCtx.fillStyle = layer.color;
    rCtx.fillStyle = layer.rough;
    bCtx.fillStyle = layer.bump;
    for (let i = 0; i < layer.count; i++) {
      const cx = rand() * size;
      const cy = rand() * size;
      const rx = layer.minR + rand() * (layer.maxR - layer.minR);
      const ry = rx * (0.28 + rand() * 0.25);
      const rot = (rand() - 0.5) * 0.45;
      const blobSeed = Math.floor(rand() * 100000);

      drawHorizontalCamoBlob(cCtx, cx, cy, rx, ry, rot, seededRandom(blobSeed), size, size);
      drawHorizontalCamoBlob(rCtx, cx, cy, rx, ry, rot, seededRandom(blobSeed), size, size);
      drawHorizontalCamoBlob(bCtx, cx, cy, rx, ry, rot, seededRandom(blobSeed), size, size);
    }
  }

  const maxAniso = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  const configureTex = (tex: THREE.CanvasTexture, isColor: boolean) => {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.anisotropy = maxAniso;
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.needsUpdate = true;
    return tex;
  };

  const map = configureTex(new THREE.CanvasTexture(colorCanvas), true);
  const roughnessMap = configureTex(new THREE.CanvasTexture(roughCanvas), false);
  const bumpMap = configureTex(new THREE.CanvasTexture(bumpCanvas), false);

  let disposed = false;
  const camoImg = new Image();
  camoImg.onload = () => {
    if (disposed) return;

    // Draw the exact seamless camo image into colorCanvas
    cCtx.clearRect(0, 0, size, size);
    cCtx.drawImage(camoImg, 0, 0, size, size);

    // Derive matching PBR roughness & bump maps directly from image luminance
    const srcData = cCtx.getImageData(0, 0, size, size);
    const roughData = rCtx.createImageData(size, size);
    const bumpData = bCtx.createImageData(size, size);

    const sp = srcData.data;
    const rp = roughData.data;
    const bp = bumpData.data;

    for (let i = 0; i < sp.length; i += 4) {
      const lum = sp[i] * 0.299 + sp[i + 1] * 0.587 + sp[i + 2] * 0.114;
      // Lighter grey patches slightly smoother, deep black pockets matte
      const roughVal = Math.max(95, Math.min(235, Math.round(230 - lum * 0.72)));
      // Lighter grey patches sit subtly proud in bump relief
      const bumpVal = Math.max(60, Math.min(220, Math.round(75 + lum * 0.85)));

      rp[i] = roughVal;
      rp[i + 1] = roughVal;
      rp[i + 2] = roughVal;
      rp[i + 3] = 255;

      bp[i] = bumpVal;
      bp[i + 1] = bumpVal;
      bp[i + 2] = bumpVal;
      bp[i + 3] = 255;
    }

    rCtx.putImageData(roughData, 0, 0);
    bCtx.putImageData(bumpData, 0, 0);

    map.needsUpdate = true;
    roughnessMap.needsUpdate = true;
    bumpMap.needsUpdate = true;
  };
  camoImg.src = CAMO_TEXTURE_ASSET_URL;

  return {
    map,
    roughnessMap,
    bumpMap,
    dispose: () => {
      disposed = true;
      map.dispose();
      roughnessMap.dispose();
      bumpMap.dispose();
    },
  };
}

export function createBoutiqueFloorTextures(
  renderer: THREE.WebGLRenderer,
  repeatX = 4,
  repeatY = 6
): CamoTextureSet {
  const size = 512;
  const rand = seededRandom(4242);

  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;

  cCtx.fillStyle = '#0d0d10';
  cCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#444444';
  rCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  for (let i = 0; i < 45; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 30 + rand() * 90;
    const grad = cCtx.createRadialGradient(x, y, 2, x, y, r);
    const shade = rand() > 0.5 ? 'rgba(36, 36, 44, 0.25)' : 'rgba(4, 4, 5, 0.28)';
    grad.addColorStop(0, shade);
    grad.addColorStop(1, 'rgba(13, 13, 16, 0)');
    cCtx.fillStyle = grad;
    cCtx.fillRect(0, 0, size, size);

    const rGrad = rCtx.createRadialGradient(x, y, 2, x, y, r);
    const rShade = rand() > 0.5 ? 'rgba(92, 92, 92, 0.24)' : 'rgba(30, 30, 30, 0.24)';
    rGrad.addColorStop(0, rShade);
    rGrad.addColorStop(1, 'rgba(68, 68, 68, 0)');
    rCtx.fillStyle = rGrad;
    rCtx.fillRect(0, 0, size, size);
  }

  cCtx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
  cCtx.lineWidth = 2;
  bCtx.strokeStyle = '#383838';
  bCtx.lineWidth = 2;
  for (const pos of [0, size / 2]) {
    cCtx.beginPath();
    cCtx.moveTo(pos, 0);
    cCtx.lineTo(pos, size);
    cCtx.moveTo(0, pos);
    cCtx.lineTo(size, pos);
    cCtx.stroke();

    bCtx.beginPath();
    bCtx.moveTo(pos, 0);
    bCtx.lineTo(pos, size);
    bCtx.moveTo(0, pos);
    bCtx.lineTo(size, pos);
    bCtx.stroke();
  }

  const maxAniso = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  const configureTex = (tex: THREE.CanvasTexture, isColor: boolean) => {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.anisotropy = maxAniso;
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.needsUpdate = true;
    return tex;
  };

  const map = configureTex(new THREE.CanvasTexture(colorCanvas), true);
  const roughnessMap = configureTex(new THREE.CanvasTexture(roughCanvas), false);
  const bumpMap = configureTex(new THREE.CanvasTexture(bumpCanvas), false);

  return {
    map,
    roughnessMap,
    bumpMap,
    dispose: () => {
      map.dispose();
      roughnessMap.dispose();
      bumpMap.dispose();
    },
  };
}

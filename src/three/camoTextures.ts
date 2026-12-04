import * as THREE from 'three';

export const CAMO_TEXTURE_ASSET_URL = '/assets/images/dark_industrial_concrete.webp';
export const INDUSTRIAL_CONCRETE_ASSET_URL = '/assets/images/dark_industrial_concrete.webp';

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

/**
 * Draws organic mineral weathering stains, aged micro-scratches, and concrete aggregate porosity.
 * Completely free of any camouflage or military patterns.
 */
function drawDistressedIndustrialGrain(
  cCtx: CanvasRenderingContext2D,
  rCtx: CanvasRenderingContext2D,
  bCtx: CanvasRenderingContext2D,
  size: number,
  seed: number
) {
  const rand = seededRandom(seed);

  // 1. Organic weathered cement clouds & subtle grey water/mineral stains
  for (let i = 0; i < 40; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const rad = 28 + rand() * 95;
    const isStain = rand() > 0.45;

    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        const cx = x + ox;
        const cy = y + oy;
        const g = cCtx.createRadialGradient(cx, cy, 2, cx, cy, rad);
        if (isStain) {
          // Subtle grey/charcoal weathering mark
          g.addColorStop(0, 'rgba(44, 46, 54, 0.24)');
          g.addColorStop(0.55, 'rgba(26, 27, 32, 0.16)');
          g.addColorStop(1, 'rgba(9, 10, 13, 0)');
        } else {
          // Deep shadow/soot imperfection
          g.addColorStop(0, 'rgba(4, 4, 6, 0.35)');
          g.addColorStop(0.6, 'rgba(8, 8, 10, 0.18)');
          g.addColorStop(1, 'rgba(9, 10, 13, 0)');
        }
        cCtx.fillStyle = g;
        cCtx.fillRect(0, 0, size, size);

        // Roughness variation
        const rg = rCtx.createRadialGradient(cx, cy, 2, cx, cy, rad);
        rg.addColorStop(0, isStain ? 'rgba(240, 240, 240, 0.25)' : 'rgba(170, 170, 170, 0.22)');
        rg.addColorStop(1, 'rgba(215, 215, 215, 0)');
        rCtx.fillStyle = rg;
        rCtx.fillRect(0, 0, size, size);
      }
    }
  }

  // 2. Micro-scratches, tool abrasions & fine hairline cracks
  for (let s = 0; s < 50; s++) {
    const startX = rand() * size;
    const startY = rand() * size;
    const len = 12 + rand() * 42;
    const angle = rand() * Math.PI * 2;
    const endX = startX + Math.cos(angle) * len;
    const endY = startY + Math.sin(angle) * len;

    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        // Highlight side of scratch
        cCtx.strokeStyle = 'rgba(145, 150, 165, 0.14)';
        cCtx.lineWidth = 0.8 + rand() * 0.7;
        cCtx.beginPath();
        cCtx.moveTo(startX + ox, startY + oy);
        cCtx.lineTo(endX + ox, endY + oy);
        cCtx.stroke();

        // Bump shadow side
        bCtx.strokeStyle = rand() > 0.5 ? 'rgba(30, 30, 30, 0.45)' : 'rgba(210, 210, 210, 0.35)';
        bCtx.lineWidth = 1.0;
        bCtx.beginPath();
        bCtx.moveTo(startX + ox, startY + oy);
        bCtx.lineTo(endX + ox, endY + oy);
        bCtx.stroke();
      }
    }
  }

  // 3. Aggregate pitting & concrete porosity specks
  for (let p = 0; p < 1400; p++) {
    const px = rand() * size;
    const py = rand() * size;
    const prad = 0.4 + rand() * 1.3;
    const isPore = rand() > 0.65;

    cCtx.fillStyle = isPore ? 'rgba(3, 3, 5, 0.65)' : 'rgba(55, 58, 68, 0.22)';
    cCtx.beginPath();
    cCtx.arc(px, py, prad, 0, Math.PI * 2);
    cCtx.fill();

    bCtx.fillStyle = isPore ? 'rgba(40, 40, 40, 0.7)' : 'rgba(175, 175, 175, 0.25)';
    bCtx.beginPath();
    bCtx.arc(px, py, prad, 0, Math.PI * 2);
    bCtx.fill();
  }
}

/**
 * Generates seamless Dark Dirty Black Industrial Concrete PBR textures with natural
 * imperfections, distressed charcoal weathering, subtle grey stains, and micro-scratches.
 * Replaces all legacy camouflage patterns across the showroom.
 */
export function createBlackCamoTextures(
  renderer: THREE.WebGLRenderer,
  repeatX = 2,
  repeatY = 1,
  seed = 9012,
  textureSize = 512
): CamoTextureSet {
  const size = textureSize;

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

  // Deep matte black base with subtle charcoal undertone
  cCtx.fillStyle = '#090a0d';
  cCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#d8d8d8';
  rCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#7a7a7a';
  bCtx.fillRect(0, 0, size, size);

  // Generate distressed industrial concrete grain, scratches, stains, and micro-pores
  drawDistressedIndustrialGrain(cCtx, rCtx, bCtx, size, seed);

  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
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
  const concreteImg = new Image();
  concreteImg.onload = () => {
    if (disposed) return;

    cCtx.clearRect(0, 0, size, size);
    cCtx.drawImage(concreteImg, 0, 0, size, size);

    const srcData = cCtx.getImageData(0, 0, size, size);
    const roughData = rCtx.createImageData(size, size);
    const bumpData = bCtx.createImageData(size, size);

    const sp = srcData.data;
    const rp = roughData.data;
    const bp = bumpData.data;

    for (let i = 0; i < sp.length; i += 4) {
      const lum = sp[i] * 0.299 + sp[i + 1] * 0.587 + sp[i + 2] * 0.114;
      const roughVal = Math.max(90, Math.min(245, Math.round(225 - lum * 0.55)));
      const bumpVal = Math.max(50, Math.min(230, Math.round(70 + lum * 0.95)));

      rp[i] = roughVal;
      rp[i + 1] = roughVal;
      rp[i + 2] = roughVal;
      rp[i + 3] = 255;

      bp[i] = bumpVal;
      bp[i + 1] = bumpVal;
      bp[i + 2] = bumpVal;
      bp[i + 3] = 255;
    }

    cCtx.putImageData(srcData, 0, 0);
    rCtx.putImageData(roughData, 0, 0);
    bCtx.putImageData(bumpData, 0, 0);

    map.needsUpdate = true;
    roughnessMap.needsUpdate = true;
    bumpMap.needsUpdate = true;
  };
  concreteImg.src = INDUSTRIAL_CONCRETE_ASSET_URL;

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

/**
 * Generates heavy knit / brushed cotton jersey fabric micro-weave maps for solid garments.
 */
export function createGarmentWeaveTextures(
  renderer: THREE.WebGLRenderer,
  repeatX = 6,
  repeatY = 8
): { bumpMap: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture; dispose: () => void } {
  const size = 256;
  const rand = seededRandom(31415);

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;

  const rImg = rCtx.createImageData(size, size);
  const bImg = bCtx.createImageData(size, size);
  const rp = rImg.data;
  const bp = bImg.data;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const rib = Math.sin(x * 0.9 + Math.sin(y * 0.45) * 0.6) * 0.5 + 0.5;
      const cross = Math.cos(y * 1.15) * 0.5 + 0.5;
      const fuzz = (rand() - 0.5) * 14;

      const roughVal = Math.max(155, Math.min(242, Math.round(205 - rib * 16 + fuzz * 0.5)));
      const bumpVal = Math.max(70, Math.min(205, Math.round(115 + rib * 32 + cross * 18 + fuzz)));

      rp[idx] = roughVal;
      rp[idx + 1] = roughVal;
      rp[idx + 2] = roughVal;
      rp[idx + 3] = 255;

      bp[idx] = bumpVal;
      bp[idx + 1] = bumpVal;
      bp[idx + 2] = bumpVal;
      bp[idx + 3] = 255;
    }
  }

  rCtx.putImageData(rImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);

  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const configure = (tex: THREE.CanvasTexture) => {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.anisotropy = maxAniso;
    tex.colorSpace = THREE.NoColorSpace;
    tex.needsUpdate = true;
    return tex;
  };

  const roughnessMap = configure(new THREE.CanvasTexture(roughCanvas));
  const bumpMap = configure(new THREE.CanvasTexture(bumpCanvas));

  return {
    roughnessMap,
    bumpMap,
    dispose: () => {
      roughnessMap.dispose();
      bumpMap.dispose();
    },
  };
}

/**
 * Generates honed architectural dark basalt / mineral terrazzo slab textures with
 * staggered expansion joints, subtle veining, and realistic matte-satin roughness modulation.
 */
export function createBoutiqueFloorTextures(
  renderer: THREE.WebGLRenderer,
  repeatX = 4,
  repeatY = 6,
  textureSize = 768
): CamoTextureSet {
  const size = textureSize;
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

  cCtx.fillStyle = '#0c0d11';
  cCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#4c4c4c';
  rCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#848484';
  bCtx.fillRect(0, 0, size, size);

  // Subtle per-slab tonal + polish variation (3x3 large format basalt tiles)
  const tileN = 3;
  const tileSize = size / tileN;
  for (let ty = 0; ty < tileN; ty++) {
    for (let tx = 0; tx < tileN; tx++) {
      const toneShift = Math.round((rand() - 0.5) * 6);
      const c = Math.max(8, 14 + toneShift);
      cCtx.fillStyle = `rgb(${c}, ${c + 1}, ${c + 4})`;
      cCtx.fillRect(tx * tileSize, ty * tileSize, tileSize, tileSize);

      const polish = Math.round(62 + rand() * 34);
      rCtx.fillStyle = `rgb(${polish}, ${polish}, ${polish})`;
      rCtx.fillRect(tx * tileSize, ty * tileSize, tileSize, tileSize);
    }
  }

  // Organic mineral clouds & subtle basalt veining
  for (let i = 0; i < 65; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 36 + rand() * 110;
    const shade = rand() > 0.45 ? 'rgba(34, 36, 44, 0.22)' : 'rgba(5, 5, 7, 0.26)';
    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        const grad = cCtx.createRadialGradient(x + ox, y + oy, 2, x + ox, y + oy, r);
        grad.addColorStop(0, shade);
        grad.addColorStop(1, 'rgba(13, 13, 16, 0)');
        cCtx.fillStyle = grad;
        cCtx.fillRect(0, 0, size, size);

        const rGrad = rCtx.createRadialGradient(x + ox, y + oy, 2, x + ox, y + oy, r);
        const rShade = rand() > 0.5 ? 'rgba(110, 110, 110, 0.18)' : 'rgba(40, 40, 40, 0.18)';
        rGrad.addColorStop(0, rShade);
        rGrad.addColorStop(1, 'rgba(72, 72, 72, 0)');
        rCtx.fillStyle = rGrad;
        rCtx.fillRect(0, 0, size, size);
      }
    }
  }

  // Fine mineral quartz & graphite terrazzo aggregate flecks
  for (let i = 0; i < 900; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const rad = 0.6 + rand() * 1.9;
    const bright = rand();
    cCtx.fillStyle =
      bright > 0.88
        ? 'rgba(130, 134, 146, 0.28)'
        : bright > 0.45
        ? 'rgba(38, 40, 48, 0.35)'
        : 'rgba(4, 4, 6, 0.4)';
    cCtx.beginPath();
    cCtx.arc(x, y, rad, 0, Math.PI * 2);
    cCtx.fill();

    if (bright > 0.72) {
      rCtx.fillStyle = 'rgba(38, 38, 38, 0.35)';
      rCtx.beginPath();
      rCtx.arc(x, y, rad, 0, Math.PI * 2);
      rCtx.fill();
    }
  }

  // Fine directional stone-honing micro-streaks for realistic grazing light sheen
  for (let i = 0; i < 420; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const len = 18 + rand() * 52;
    const vertical = rand() > 0.5;
    cCtx.strokeStyle = rand() > 0.5 ? 'rgba(55, 58, 68, 0.09)' : 'rgba(4, 4, 6, 0.14)';
    cCtx.lineWidth = 0.8 + rand() * 0.9;
    cCtx.beginPath();
    cCtx.moveTo(x, y);
    cCtx.lineTo(vertical ? x + (rand() - 0.5) * 4 : x + len, vertical ? y + len : y + (rand() - 0.5) * 4);
    cCtx.stroke();

    rCtx.strokeStyle = rand() > 0.5 ? 'rgba(44, 44, 44, 0.14)' : 'rgba(96, 96, 96, 0.12)';
    rCtx.lineWidth = 1;
    rCtx.beginPath();
    rCtx.moveTo(x, y);
    rCtx.lineTo(vertical ? x + (rand() - 0.5) * 4 : x + len, vertical ? y + len : y + (rand() - 0.5) * 4);
    rCtx.stroke();
  }

  // Chamfered architectural slab expansion joints
  cCtx.strokeStyle = 'rgba(0, 0, 0, 0.84)';
  cCtx.lineWidth = 3;
  rCtx.strokeStyle = '#c8c8c8';
  rCtx.lineWidth = 4;
  bCtx.strokeStyle = '#242424';
  bCtx.lineWidth = 4;

  for (let k = 0; k < tileN; k++) {
    const pos = Math.round(k * tileSize);
    for (const ctx of [cCtx, rCtx, bCtx]) {
      ctx.beginPath();
      ctx.moveTo(pos, 0);
      ctx.lineTo(pos, size);
      ctx.moveTo(0, pos);
      ctx.lineTo(size, pos);
      ctx.stroke();
    }
  }

  // Subtle chamfer edge highlight next to joints
  cCtx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
  cCtx.lineWidth = 1.5;
  for (let k = 0; k < tileN; k++) {
    const pos = Math.round(k * tileSize) + 2;
    cCtx.beginPath();
    cCtx.moveTo(pos, 0);
    cCtx.lineTo(pos, size);
    cCtx.moveTo(0, pos);
    cCtx.lineTo(size, pos);
    cCtx.stroke();
  }

  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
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

/**
 * Generates a soft radial alpha contact-shadow texture so furniture, racks,
 * plinths, and stations sit naturally grounded on the showroom floor.
 */
export function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createRadialGradient(size / 2, size / 2, size * 0.08, size / 2, size / 2, size * 0.5);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.76)');
  grad.addColorStop(0.5, 'rgba(0, 0, 0, 0.36)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Soft warm architectural floor light-spill pool placed under overhead tracks & stations.
 */
export function createFloorLightSpillTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size * 0.5);
  grad.addColorStop(0, 'rgba(255, 240, 218, 0.9)');
  grad.addColorStop(0.42, 'rgba(235, 224, 206, 0.35)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates poured architectural dark concrete PBR textures with formwork tie-rod
 * recesses, subtle seam reveals, aggregate grain, and matte-honed roughness modulation.
 */
export function createArchitecturalConcreteTextures(
  renderer: THREE.WebGLRenderer,
  repeatX = 3,
  repeatY = 2,
  seed = 8081,
  textureSize = 512
): CamoTextureSet {
  const size = textureSize;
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

  cCtx.fillStyle = '#141519';
  cCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#d4d4d4';
  rCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  // Mineral trowel tonal clouds
  for (let i = 0; i < 48; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 34 + rand() * 88;
    const bright = rand() > 0.5;
    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        const g = cCtx.createRadialGradient(x + ox, y + oy, 2, x + ox, y + oy, r);
        g.addColorStop(0, bright ? 'rgba(34, 36, 42, 0.24)' : 'rgba(8, 9, 12, 0.28)');
        g.addColorStop(1, 'rgba(20, 21, 25, 0)');
        cCtx.fillStyle = g;
        cCtx.fillRect(0, 0, size, size);

        const rg = rCtx.createRadialGradient(x + ox, y + oy, 2, x + ox, y + oy, r);
        rg.addColorStop(0, bright ? 'rgba(182, 182, 182, 0.22)' : 'rgba(228, 228, 228, 0.22)');
        rg.addColorStop(1, 'rgba(212, 212, 212, 0)');
        rCtx.fillStyle = rg;
        rCtx.fillRect(0, 0, size, size);
      }
    }
  }

  // Fine mineral pitting & aggregate speckle
  for (let i = 0; i < 1600; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const rad = 0.5 + rand() * 1.4;
    const pit = rand() > 0.72;
    cCtx.fillStyle = pit ? 'rgba(6, 7, 9, 0.55)' : 'rgba(42, 44, 52, 0.22)';
    cCtx.beginPath();
    cCtx.arc(x, y, rad, 0, Math.PI * 2);
    cCtx.fill();

    if (pit) {
      bCtx.fillStyle = 'rgba(48, 48, 48, 0.65)';
      bCtx.beginPath();
      bCtx.arc(x, y, rad, 0, Math.PI * 2);
      bCtx.fill();
    }
  }

  // Architectural formwork panel seams (2x2 slabs)
  cCtx.strokeStyle = 'rgba(4, 4, 6, 0.85)';
  cCtx.lineWidth = 2.5;
  bCtx.strokeStyle = '#323232';
  bCtx.lineWidth = 3;
  rCtx.strokeStyle = '#eeeeee';
  rCtx.lineWidth = 3;
  for (const pos of [0, size * 0.5]) {
    for (const ctx of [cCtx, bCtx, rCtx]) {
      ctx.beginPath();
      ctx.moveTo(pos, 0);
      ctx.lineTo(pos, size);
      ctx.moveTo(0, pos);
      ctx.lineTo(size, pos);
      ctx.stroke();
    }
  }

  // Formwork tie-rod cone holes (2 per panel)
  const tieCoords = [
    [size * 0.12, size * 0.25],
    [size * 0.38, size * 0.25],
    [size * 0.62, size * 0.25],
    [size * 0.88, size * 0.25],
    [size * 0.12, size * 0.75],
    [size * 0.38, size * 0.75],
    [size * 0.62, size * 0.75],
    [size * 0.88, size * 0.75],
  ];
  for (const [tx, ty] of tieCoords) {
    cCtx.fillStyle = 'rgba(5, 6, 8, 0.8)';
    cCtx.beginPath();
    cCtx.arc(tx, ty, 5.5, 0, Math.PI * 2);
    cCtx.fill();
    cCtx.strokeStyle = 'rgba(65, 68, 78, 0.28)';
    cCtx.lineWidth = 1.2;
    cCtx.stroke();

    bCtx.fillStyle = '#242424';
    bCtx.beginPath();
    bCtx.arc(tx, ty, 5.5, 0, Math.PI * 2);
    bCtx.fill();
  }

  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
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


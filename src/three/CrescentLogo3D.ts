import * as THREE from 'three';

export interface CrescentLogo3DResult {
  group: THREE.Group;
  dispose: () => void;
}

export interface CrescentLogo3DOptions {
  logoUrl: string;
  renderer: THREE.WebGLRenderer;
  targetWidth?: number;
  depth?: number;
  finish?: 'chrome' | 'obsidian-silver';
  texW?: number;
  gridW?: number;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load logo image: ${url}`));
    img.src = url;
  });
}

/**
 * Generates a metallic relief + volumetric side-extruded 3D mesh from the user's actual CRESCENT logo PNG.
 * Preserves the exact original calligraphy and proportions without replacing or distorting it.
 */
export async function buildCrescentLogo3D(
  options: CrescentLogo3DOptions
): Promise<CrescentLogo3DResult> {
  const {
    logoUrl,
    renderer,
    targetWidth = 3.6,
    depth = 0.22,
    finish = 'chrome',
    texW = 768,
    gridW = 160,
  } = options;

  const img = await loadImage(logoUrl);
  const naturalW = img.naturalWidth || 800;
  const naturalH = img.naturalHeight || 400;

  // Render high-res metallic surface map + alpha mask from actual logo image
  const texH = Math.max(192, Math.round((naturalH / naturalW) * texW));

  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = texW;
  colorCanvas.height = texH;
  const cCtx = colorCanvas.getContext('2d')!;

  const alphaCanvas = document.createElement('canvas');
  alphaCanvas.width = texW;
  alphaCanvas.height = texH;
  const aCtx = alphaCanvas.getContext('2d')!;

  cCtx.drawImage(img, 0, 0, texW, texH);
  const rawImgData = cCtx.getImageData(0, 0, texW, texH);
  const src = rawImgData.data;

  // Detect transparent vs opaque-background logo
  let transparentCount = 0;
  for (let i = 3; i < src.length; i += 16) {
    if (src[i] < 20) transparentCount++;
  }
  const hasTransparency = transparentCount > (src.length / 16) * 0.12;

  const alphaOut = aCtx.createImageData(texW, texH);
  const aData = alphaOut.data;
  const colorOut = cCtx.createImageData(texW, texH);
  const cData = colorOut.data;

  // Tight bounding box of opaque pixels so logo centers cleanly
  let minX = texW;
  let maxX = 0;
  let minY = texH;
  let maxY = 0;

  for (let y = 0; y < texH; y++) {
    for (let x = 0; x < texW; x++) {
      const idx = (y * texW + x) * 4;
      const r = src[idx];
      const g = src[idx + 1];
      const b = src[idx + 2];
      const a = src[idx + 3];
      const lum = (r * 0.299 + g * 0.587 + b * 0.114) / 255;

      let mask = 0;
      if (hasTransparency) {
        mask = a;
      } else {
        // Fallback if a white-background logo is uploaded: invert brightness to alpha
        mask = lum < 0.85 ? Math.min(255, Math.round((1 - lum) * 290)) : 0;
      }

      if (mask > 22) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }

      // Metallic brushed sheen preserving tonal shading of the logo strokes
      const tone = hasTransparency ? 206 + Math.round(lum * 45) : 232;
      const brushGrain = Math.round(Math.sin(y * 1.4) * 5 + Math.cos(x * 0.35) * 3);
      const highlight =
        finish === 'chrome'
          ? Math.min(255, Math.max(170, tone + 12 + brushGrain))
          : Math.min(230, Math.max(155, tone - 20 + brushGrain));
      cData[idx] = highlight;
      cData[idx + 1] = highlight;
      cData[idx + 2] = Math.min(255, highlight + 5);
      cData[idx + 3] = 255;

      aData[idx] = mask;
      aData[idx + 1] = mask;
      aData[idx + 2] = mask;
      aData[idx + 3] = 255;
    }
  }

  cCtx.putImageData(colorOut, 0, 0);
  aCtx.putImageData(alphaOut, 0, 0);

  if (maxX <= minX || maxY <= minY) {
    minX = 0;
    maxX = texW - 1;
    minY = 0;
    maxY = texH - 1;
  }

  const cropW = maxX - minX + 1;
  const cropH = maxY - minY + 1;
  const aspect = cropW / cropH;
  const worldW = targetWidth;
  const worldH = worldW / aspect;

  // Crop canvases tightly to logo bounds so pivot is dead-center
  const finalColorCanvas = document.createElement('canvas');
  finalColorCanvas.width = texW;
  finalColorCanvas.height = texH;
  finalColorCanvas
    .getContext('2d')!
    .drawImage(colorCanvas, minX, minY, cropW, cropH, 0, 0, texW, texH);

  const finalAlphaCanvas = document.createElement('canvas');
  finalAlphaCanvas.width = texW;
  finalAlphaCanvas.height = texH;
  finalAlphaCanvas
    .getContext('2d')!
    .drawImage(alphaCanvas, minX, minY, cropW, cropH, 0, 0, texW, texH);

  const maxAniso = Math.min(4, renderer.capabilities.getMaxAnisotropy());

  const colorMap = new THREE.CanvasTexture(finalColorCanvas);
  colorMap.colorSpace = THREE.SRGBColorSpace;
  colorMap.anisotropy = maxAniso;
  colorMap.needsUpdate = true;

  const alphaMap = new THREE.CanvasTexture(finalAlphaCanvas);
  alphaMap.colorSpace = THREE.NoColorSpace;
  alphaMap.anisotropy = maxAniso;
  alphaMap.needsUpdate = true;

  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [colorMap, alphaMap];

  const faceMaterial = new THREE.MeshPhysicalMaterial({
    color: finish === 'chrome' ? 0xf5f7fa : 0xd9dde4,
    map: colorMap,
    alphaMap,
    alphaTest: 0.28,
    metalness: 0.95,
    roughness: 0.14,
    anisotropy: 0.45,
    clearcoat: 0.78,
    clearcoatRoughness: 0.11,
    envMapIntensity: 1.55,
    side: THREE.FrontSide,
  });
  disposables.push(faceMaterial);

  const sideMaterial = new THREE.MeshPhysicalMaterial({
    color: finish === 'chrome' ? 0x8d939e : 0x555a64,
    metalness: 0.93,
    roughness: 0.22,
    clearcoat: 0.48,
    envMapIntensity: 1.3,
    side: THREE.DoubleSide,
  });
  disposables.push(sideMaterial);

  // Front & back metallic planes at +/- depth/2
  const frontGeo = new THREE.PlaneGeometry(worldW, worldH);
  disposables.push(frontGeo);

  const frontMesh = new THREE.Mesh(frontGeo, faceMaterial);
  frontMesh.position.z = depth * 0.5;
  frontMesh.castShadow = true;
  frontMesh.receiveShadow = true;
  group.add(frontMesh);

  const backMesh = new THREE.Mesh(frontGeo, faceMaterial);
  backMesh.position.z = -depth * 0.5;
  backMesh.rotation.y = Math.PI;
  backMesh.castShadow = true;
  backMesh.receiveShadow = true;
  group.add(backMesh);

  // Build volumetric side extrusion wall geometry directly along opaque alpha boundaries
  const gridH = Math.max(64, Math.round(gridW / aspect));
  const sampleCanvas = document.createElement('canvas');
  sampleCanvas.width = gridW;
  sampleCanvas.height = gridH;
  const sCtx = sampleCanvas.getContext('2d')!;
  sCtx.drawImage(finalAlphaCanvas, 0, 0, gridW, gridH);
  const gridPixels = sCtx.getImageData(0, 0, gridW, gridH).data;

  const isSolid = (gx: number, gy: number): boolean => {
    if (gx < 0 || gx >= gridW || gy < 0 || gy >= gridH) return false;
    return gridPixels[(gy * gridW + gx) * 4] > 72;
  };

  const positions: number[] = [];
  const normals: number[] = [];
  const cellW = worldW / gridW;
  const cellH = worldH / gridH;
  const halfD = depth * 0.5;

  const pushQuad = (
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    cx: number,
    cy: number,
    cz: number,
    dx: number,
    dy: number,
    dz: number,
    nx: number,
    ny: number,
    nz: number
  ) => {
    positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    positions.push(ax, ay, az, cx, cy, cz, dx, dy, dz);
    for (let k = 0; k < 6; k++) {
      normals.push(nx, ny, nz);
    }
  };

  for (let gy = 0; gy < gridH; gy++) {
    for (let gx = 0; gx < gridW; gx++) {
      if (!isSolid(gx, gy)) continue;

      const x0 = -worldW * 0.5 + gx * cellW;
      const x1 = x0 + cellW;
      const yTop = worldH * 0.5 - gy * cellH;
      const yBot = yTop - cellH;

      // Left edge
      if (!isSolid(gx - 1, gy)) {
        pushQuad(x0, yTop, -halfD, x0, yBot, -halfD, x0, yBot, halfD, x0, yTop, halfD, -1, 0, 0);
      }
      // Right edge
      if (!isSolid(gx + 1, gy)) {
        pushQuad(x1, yTop, halfD, x1, yBot, halfD, x1, yBot, -halfD, x1, yTop, -halfD, 1, 0, 0);
      }
      // Top edge
      if (!isSolid(gx, gy - 1)) {
        pushQuad(x0, yTop, -halfD, x0, yTop, halfD, x1, yTop, halfD, x1, yTop, -halfD, 0, 1, 0);
      }
      // Bottom edge
      if (!isSolid(gx, gy + 1)) {
        pushQuad(x0, yBot, halfD, x0, yBot, -halfD, x1, yBot, -halfD, x1, yBot, halfD, 0, -1, 0);
      }
    }
  }

  if (positions.length > 0) {
    const wallGeo = new THREE.BufferGeometry();
    wallGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    wallGeo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    disposables.push(wallGeo);

    const wallMesh = new THREE.Mesh(wallGeo, sideMaterial);
    wallMesh.castShadow = true;
    wallMesh.receiveShadow = true;
    group.add(wallMesh);
  }

  // Interior depth slices so grazing oblique views look solid throughout the extrusion
  const sliceCount = 4;
  for (let i = 1; i < sliceCount; i++) {
    const z = -halfD + (i / sliceCount) * depth;
    const slice = new THREE.Mesh(frontGeo, faceMaterial);
    slice.position.z = z;
    group.add(slice);
  }

  return {
    group,
    dispose: () => {
      for (const d of disposables) {
        d.dispose();
      }
    },
  };
}

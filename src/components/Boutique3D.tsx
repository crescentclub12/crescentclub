import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { ArrowRight } from 'lucide-react';
import {
  DEFAULT_BRAND_LOGO_URL,
  formatMoneyInRegion,
  getEffectivePrice,
  getEffectiveProductWithShowcase,
  normalizeProductCategory,
  resolveStorefrontProductImage,
} from '../lib/clubData.ts';
import { normalizeWebsiteEditorConfig } from '../config/websiteEditorSchema.ts';
import { useClub } from '../lib/authContext.tsx';
import { isReducedMotionPreferred } from '../lib/introSession.ts';
import {
  createArchitecturalConcreteTextures,
  createBlackCamoTextures,
  createBoutiqueFloorTextures,
  createContactShadowTexture,
  createFloorLightSpillTexture,
  createGarmentWeaveTextures,
} from '../three/camoTextures.ts';
import { buildCrescentLogo3D } from '../three/CrescentLogo3D.ts';
import { attachWebGLContextGuard, isSoftwareWebGL } from '../three/webglUtils.ts';
import type { ClubProduct } from '../types.ts';

const _camPos = new THREE.Vector3();
const _lookAtPos = new THREE.Vector3();

function createVolumetricBeamTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const vGrad = ctx.createLinearGradient(0, 0, 0, canvas.height);
    vGrad.addColorStop(0, 'rgba(255, 240, 218, 0.22)');
    vGrad.addColorStop(0.58, 'rgba(240, 228, 210, 0.06)');
    vGrad.addColorStop(1, 'rgba(240, 228, 210, 0)');
    ctx.fillStyle = vGrad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.globalCompositeOperation = 'destination-in';
    const hGrad = ctx.createLinearGradient(0, 0, canvas.width, 0);
    hGrad.addColorStop(0, 'rgba(0,0,0,0)');
    hGrad.addColorStop(0.5, 'rgba(0,0,0,1)');
    hGrad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = hGrad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createDustMoteTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 32;
  canvas.height = 32;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
    g.addColorStop(0, 'rgba(255, 244, 228, 0.9)');
    g.addColorStop(0.45, 'rgba(255, 244, 228, 0.3)');
    g.addColorStop(1, 'rgba(255, 244, 228, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 32, 32);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createFoldedGarmentGeometry(width = 0.42, depth = 0.34, height = 0.065): THREE.ExtrudeGeometry {
  const hw = width * 0.5;
  const hd = depth * 0.5;
  const r = 0.04;
  const shape = new THREE.Shape();
  shape.moveTo(-hw + r, -hd);
  shape.lineTo(hw - r, -hd);
  shape.quadraticCurveTo(hw, -hd, hw, -hd + r);
  shape.lineTo(hw, hd - r);
  shape.quadraticCurveTo(hw, hd, hw - r, hd);
  shape.lineTo(-hw + r, hd);
  shape.quadraticCurveTo(-hw, hd, -hw, hd - r);
  shape.lineTo(-hw, -hd + r);
  shape.quadraticCurveTo(-hw, -hd, -hw + r, -hd);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: height,
    bevelEnabled: true,
    bevelSegments: 3,
    steps: 1,
    bevelSize: 0.018,
    bevelThickness: 0.018,
  });
  geo.rotateX(-Math.PI / 2);
  geo.center();
  return geo;
}

function createTailoredTorsoGeometry(): THREE.ExtrudeGeometry {
  const s = new THREE.Shape();
  s.moveTo(-0.205, -0.34);
  s.quadraticCurveTo(0, -0.355, 0.205, -0.34);
  s.bezierCurveTo(0.225, -0.14, 0.235, 0.14, 0.252, 0.305);
  s.quadraticCurveTo(0.18, 0.345, 0.108, 0.36);
  s.quadraticCurveTo(0, 0.29, -0.108, 0.36);
  s.quadraticCurveTo(-0.18, 0.345, -0.252, 0.305);
  s.bezierCurveTo(-0.235, 0.14, -0.225, -0.14, -0.205, -0.34);

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.088,
    bevelEnabled: true,
    bevelSegments: 4,
    steps: 2,
    bevelSize: 0.025,
    bevelThickness: 0.03,
  });
  geo.center();
  return geo;
}

function createTailoredSleeveGeometry(): THREE.TubeGeometry {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.25, 0),
    new THREE.Vector3(0.02, 0.04, 0.012),
    new THREE.Vector3(0.036, -0.24, 0.008),
  ]);
  return new THREE.TubeGeometry(curve, 12, 0.056, 12, false);
}

function buildGarmentRack(
  rackMat: THREE.Material,
  darkSteelMat: THREE.Material,
  hangerMat: THREE.Material,
  garmentColors: number[],
  camoTex: THREE.CanvasTexture | null,
  weaveTextures: { bumpMap: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture },
  contactShadowMat: THREE.Material
): { group: THREE.Group; disposables: Array<{ dispose: () => void }> } {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];

  const railWidth = 2.95;
  const railHeight = 1.72;

  const shadowPlaneGeo = new THREE.PlaneGeometry(3.5, 1.35);
  disposables.push(shadowPlaneGeo);
  const shadowDecal = new THREE.Mesh(shadowPlaneGeo, contactShadowMat);
  shadowDecal.rotation.x = -Math.PI / 2;
  shadowDecal.position.set(0, 0.004, 0);
  group.add(shadowDecal);

  const plateGeo = new THREE.BoxGeometry(0.28, 0.028, 0.52);
  const collarGeo = new THREE.CylinderGeometry(0.038, 0.044, 0.06, 16);
  const legGeo = new THREE.CylinderGeometry(0.02, 0.023, railHeight, 16);
  const barGeo = new THREE.CylinderGeometry(0.019, 0.019, railWidth + 0.16, 16);
  const capGeo = new THREE.CylinderGeometry(0.03, 0.03, 0.026, 16);
  const lowerBarGeo = new THREE.BoxGeometry(railWidth, 0.022, 0.03);
  disposables.push(plateGeo, collarGeo, legGeo, barGeo, capGeo, lowerBarGeo);

  for (const side of [-1, 1]) {
    const x = side * (railWidth * 0.5);
    const plate = new THREE.Mesh(plateGeo, darkSteelMat);
    plate.position.set(x, 0.014, 0);
    plate.castShadow = true;
    plate.receiveShadow = true;
    group.add(plate);

    const collar = new THREE.Mesh(collarGeo, rackMat);
    collar.position.set(x, 0.055, 0);
    group.add(collar);

    const upright = new THREE.Mesh(legGeo, rackMat);
    upright.position.set(x, railHeight * 0.5 + 0.01, 0);
    upright.castShadow = true;
    group.add(upright);

    const cap = new THREE.Mesh(capGeo, rackMat);
    cap.rotation.z = Math.PI / 2;
    cap.position.set(x + side * 0.09, railHeight, 0);
    group.add(cap);
  }

  const topRail = new THREE.Mesh(barGeo, rackMat);
  topRail.rotation.z = Math.PI / 2;
  topRail.position.set(0, railHeight, 0);
  topRail.castShadow = true;
  group.add(topRail);

  const bottomBrace = new THREE.Mesh(lowerBarGeo, darkSteelMat);
  bottomBrace.position.set(0, 0.14, 0);
  group.add(bottomBrace);

  const hangerHookGeo = new THREE.TorusGeometry(0.026, 0.0055, 10, 18, Math.PI * 1.42);
  const hangerCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.21, -0.09, 0),
    new THREE.Vector3(-0.1, -0.05, 0),
    new THREE.Vector3(0, -0.038, 0),
    new THREE.Vector3(0.1, -0.05, 0),
    new THREE.Vector3(0.21, -0.09, 0),
  ]);
  const hangerShoulderGeo = new THREE.TubeGeometry(hangerCurve, 14, 0.008, 8, false);
  const torsoGeo = createTailoredTorsoGeometry();
  const sleeveGeo = createTailoredSleeveGeometry();
  const collarRingGeo = new THREE.TorusGeometry(0.092, 0.02, 10, 20);
  const hoodGeo = new THREE.CylinderGeometry(0.105, 0.14, 0.16, 18, 1, false);
  const hemGeo = new THREE.CylinderGeometry(0.21, 0.205, 0.065, 16, 1, false);
  hemGeo.scale(1, 1, 0.36);
  const cuffGeo = new THREE.CylinderGeometry(0.05, 0.046, 0.048, 14);
  const drawCordGeo = new THREE.CylinderGeometry(0.0038, 0.0038, 0.14, 8);
  disposables.push(
    hangerHookGeo,
    hangerShoulderGeo,
    torsoGeo,
    sleeveGeo,
    collarRingGeo,
    hoodGeo,
    hemGeo,
    cuffGeo,
    drawCordGeo
  );

  const count = garmentColors.length;
  for (let i = 0; i < count; i++) {
    const x = -((count - 1) * 0.5) * 0.5 + i * 0.5;
    const itemGroup = new THREE.Group();
    itemGroup.position.set(x, railHeight, 0);
    itemGroup.rotation.y = (i % 2 === 0 ? 1 : -1) * 0.075 + Math.PI * 0.5;

    const hook = new THREE.Mesh(hangerHookGeo, hangerMat);
    hook.position.set(0, 0.012, 0);
    itemGroup.add(hook);

    const shoulder = new THREE.Mesh(hangerShoulderGeo, hangerMat);
    itemGroup.add(shoulder);

    const isLightFleece = garmentColors[i] > 0x909090;
    const fabricMat = new THREE.MeshPhysicalMaterial({
      color: garmentColors[i],
      bumpMap: weaveTextures.bumpMap,
      bumpScale: 0.016,
      roughnessMap: weaveTextures.roughnessMap,
      roughness: isLightFleece ? 0.84 : 0.88,
      metalness: 0.02,
      sheen: 0.74,
      sheenRoughness: 0.68,
      sheenColor: new THREE.Color(isLightFleece ? 0xffffff : 0x525660),
    });
    const ribMat = new THREE.MeshPhysicalMaterial({
      color: garmentColors[i],
      bumpMap: weaveTextures.bumpMap,
      bumpScale: 0.022,
      roughness: 0.92,
      metalness: 0.02,
      sheen: 0.55,
      sheenRoughness: 0.75,
    });
    disposables.push(fabricMat, ribMat);

    const torso = new THREE.Mesh(torsoGeo, fabricMat);
    torso.position.set(0, -0.44, 0);
    torso.castShadow = true;
    torso.receiveShadow = true;
    itemGroup.add(torso);

    const collar = new THREE.Mesh(collarRingGeo, ribMat);
    collar.rotation.x = Math.PI * 0.45;
    collar.position.set(0, -0.1, 0.01);
    itemGroup.add(collar);

    const leftSleeve = new THREE.Mesh(sleeveGeo, fabricMat);
    leftSleeve.position.set(-0.242, -0.37, 0);
    leftSleeve.rotation.z = 0.15;
    leftSleeve.castShadow = true;
    itemGroup.add(leftSleeve);

    const rightSleeve = new THREE.Mesh(sleeveGeo, fabricMat);
    rightSleeve.scale.x = -1;
    rightSleeve.position.set(0.242, -0.37, 0);
    rightSleeve.rotation.z = -0.15;
    rightSleeve.castShadow = true;
    itemGroup.add(rightSleeve);

    const leftCuff = new THREE.Mesh(cuffGeo, ribMat);
    leftCuff.position.set(-0.28, -0.63, 0.008);
    leftCuff.rotation.z = 0.15;
    itemGroup.add(leftCuff);

    const rightCuff = new THREE.Mesh(cuffGeo, ribMat);
    rightCuff.position.set(0.28, -0.63, 0.008);
    rightCuff.rotation.z = -0.15;
    itemGroup.add(rightCuff);

    if (i % 2 === 0) {
      const hood = new THREE.Mesh(hoodGeo, fabricMat);
      hood.position.set(0, -0.06, -0.036);
      hood.rotation.x = 0.16;
      hood.castShadow = true;
      itemGroup.add(hood);

      for (const xCord of [-0.034, 0.034]) {
        const cord = new THREE.Mesh(drawCordGeo, ribMat);
        cord.position.set(xCord, -0.21, 0.072);
        cord.rotation.z = xCord < 0 ? 0.04 : -0.04;
        itemGroup.add(cord);
      }
    }

    const hem = new THREE.Mesh(hemGeo, ribMat);
    hem.position.set(0, -0.8, 0);
    itemGroup.add(hem);

    group.add(itemGroup);
  }

  return { group, disposables };
}

function buildWallShelfAlcove(
  sideSign: 1 | -1,
  zCenter: number,
  concreteMat: THREE.Material,
  camoMat: THREE.Material,
  steelMat: THREE.Material,
  chromeMat: THREE.Material,
  coveLightMat: THREE.Material,
  weaveTextures: { bumpMap: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture }
): { group: THREE.Group; disposables: Array<{ dispose: () => void }> } {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];

  // Facing inward toward x = 0
  group.position.set(sideSign * 5.92, 0, zCenter);
  group.rotation.y = sideSign < 0 ? Math.PI / 2 : -Math.PI / 2;

  const nicheBackGeo = new THREE.BoxGeometry(2.8, 3.65, 0.08);
  const frameTopBotGeo = new THREE.BoxGeometry(2.96, 0.09, 0.34);
  const frameSideGeo = new THREE.BoxGeometry(0.09, 3.75, 0.34);
  const shelfGeo = new THREE.BoxGeometry(2.68, 0.038, 0.44);
  const shelfLightGeo = new THREE.BoxGeometry(2.58, 0.012, 0.025);
  const foldedGeo = createFoldedGarmentGeometry(0.44, 0.32, 0.062);
  const capCrownGeo = new THREE.SphereGeometry(0.115, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.56);
  const capBrimGeo = new THREE.CylinderGeometry(0.125, 0.135, 0.014, 16, 1, false, -0.65, 1.3);
  const capStandGeo = new THREE.CylinderGeometry(0.016, 0.022, 0.16, 12);

  disposables.push(
    nicheBackGeo,
    frameTopBotGeo,
    frameSideGeo,
    shelfGeo,
    shelfLightGeo,
    foldedGeo,
    capCrownGeo,
    capBrimGeo,
    capStandGeo
  );

  // Recessed black camo wall inset
  const nicheBack = new THREE.Mesh(nicheBackGeo, camoMat);
  nicheBack.position.set(0, 2.25, 0.02);
  nicheBack.receiveShadow = true;
  group.add(nicheBack);

  // Architectural concrete & steel reveal surround
  for (const yFrame of [0.42, 4.08]) {
    const bar = new THREE.Mesh(frameTopBotGeo, concreteMat);
    bar.position.set(0, yFrame, 0.15);
    bar.castShadow = true;
    bar.receiveShadow = true;
    group.add(bar);
  }
  for (const xSide of [-1.44, 1.44]) {
    const pillar = new THREE.Mesh(frameSideGeo, steelMat);
    pillar.position.set(xSide, 2.25, 0.15);
    pillar.castShadow = true;
    group.add(pillar);
  }

  // Sculpted matte fabrics for folded shelves
  const palette = [0x14151a, 0x24262c, 0xd8d5cd, 0x0b0b0e];
  const stackMats = palette.map((hex) => {
    const mat = new THREE.MeshPhysicalMaterial({
      color: hex,
      bumpMap: weaveTextures.bumpMap,
      bumpScale: 0.018,
      roughness: 0.88,
      sheen: 0.72,
      sheenRoughness: 0.65,
    });
    disposables.push(mat);
    return mat;
  });

  const shelfHeights = [1.15, 2.02, 2.88];
  shelfHeights.forEach((sy, sIdx) => {
    const shelf = new THREE.Mesh(shelfGeo, steelMat);
    shelf.position.set(0, sy, 0.22);
    shelf.castShadow = true;
    shelf.receiveShadow = true;
    group.add(shelf);

    // Recessed under-shelf architectural LED bar
    const led = new THREE.Mesh(shelfLightGeo, coveLightMat);
    led.position.set(0, sy - 0.022, 0.08);
    group.add(led);

    // Folded heavyweight garment stacks
    for (const [colIdx, xItem] of [-0.78, 0.0, 0.78].entries()) {
      if (sIdx === 2 && colIdx === 1) {
        // Sculpted tactical headwear form on display stand
        const stand = new THREE.Mesh(capStandGeo, chromeMat);
        stand.position.set(xItem, sy + 0.1, 0.24);
        group.add(stand);

        const cap = new THREE.Mesh(capCrownGeo, stackMats[0]);
        cap.position.set(xItem, sy + 0.19, 0.24);
        cap.castShadow = true;
        group.add(cap);

        const brim = new THREE.Mesh(capBrimGeo, stackMats[1]);
        brim.position.set(xItem, sy + 0.19, 0.31);
        brim.rotation.x = 0.14;
        group.add(brim);
      } else {
        const layers = (sIdx + colIdx) % 2 === 0 ? 3 : 2;
        for (let l = 0; l < layers; l++) {
          const piece = new THREE.Mesh(foldedGeo, stackMats[(sIdx + colIdx + l) % stackMats.length]);
          piece.position.set(xItem, sy + 0.056 + l * 0.072, 0.24);
          piece.rotation.y = (l - 1) * 0.04;
          piece.scale.set(1 - l * 0.04, 1, 1 - l * 0.04);
          piece.castShadow = true;
          piece.receiveShadow = true;
          group.add(piece);
        }
      }
    }
  });

  return { group, disposables };
}

function createFallbackProductArtworkTexture(
  product: ClubProduct,
  maxAnisotropy: number
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 640;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(256, 250, 30, 256, 280, 340);
    grad.addColorStop(0, '#1C1D24');
    grad.addColorStop(0.6, '#0D0E13');
    grad.addColorStop(1, '#060609');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.fillStyle = 'rgba(255,255,255,0.1)';
    ctx.beginPath();
    ctx.arc(256, 260, 82, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#0B0B10';
    ctx.beginPath();
    ctx.arc(284, 246, 70, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#888892';
    ctx.font = '600 17px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(
      normalizeProductCategory(product.category, product.title),
      canvas.width / 2,
      430
    );

    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 22px sans-serif';
    ctx.fillText(product.title.slice(0, 24), canvas.width / 2, 470);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

function createProductPlaqueTexture(
  product: ClubProduct,
  priceText: string,
  maxAnisotropy: number
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 148;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#09090D';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.lineWidth = 2;
    ctx.strokeRect(4, 4, canvas.width - 8, canvas.height - 8);

    ctx.fillStyle = '#8E8E99';
    ctx.font = '600 17px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(normalizeProductCategory(product.category, product.title), canvas.width / 2, 38);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = '600 26px sans-serif';
    const truncatedTitle =
      product.title.length > 26 ? `${product.title.slice(0, 25)}…` : product.title;
    ctx.fillText(truncatedTitle, canvas.width / 2, 82);

    ctx.fillStyle = '#D4D4DC';
    ctx.font = '500 22px sans-serif';
    ctx.fillText(priceText, canvas.width / 2, 120);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

function getShowroomStationPose(index: number): {
  x: number;
  y: number;
  z: number;
  rotY: number;
} {
  const curatedSlots: Array<{ x: number; y: number; z: number; rotY: number }> = [
    { x: -2.45, y: 0, z: 3.15, rotY: 0.44 },
    { x: 2.45, y: 0, z: 3.15, rotY: -0.44 },
    { x: -2.45, y: 0, z: 0.65, rotY: 0.36 },
    { x: 2.45, y: 0, z: 0.65, rotY: -0.36 },
    { x: -2.45, y: 0, z: -1.85, rotY: 0.3 },
    { x: 2.45, y: 0, z: -1.85, rotY: -0.3 },
    { x: -2.35, y: 0, z: -4.25, rotY: 0.22 },
    { x: 2.35, y: 0, z: -4.25, rotY: -0.22 },
  ];

  if (index < curatedSlots.length) {
    return curatedSlots[index];
  }

  const extraIdx = index - curatedSlots.length;
  const side = extraIdx % 2 === 0 ? -1 : 1;
  const row = Math.floor(extraIdx / 2);
  return {
    x: side * (1.55 + (row % 2) * 1.15),
    y: 0,
    z: -5.45 + Math.floor(row / 2) * 1.45,
    rotY: side * 0.2,
  };
}

interface Boutique3DProps {
  onEnterStore: () => void;
}

export function Boutique3D({ onEnterStore }: Boutique3DProps) {
  const { state, activeFooterRegion } = useClub();
  const b3d = normalizeWebsiteEditorConfig(state.settings.siteEditor).boutique3d;
  const stageCaptionsList =
    Array.isArray(b3d.stageCaptions) && b3d.stageCaptions.length > 0
      ? b3d.stageCaptions
      : ['CRESCENT CLUB', 'NOT MADE TO BLEND', 'FLAGSHIP SHOWROOM', 'ENTERING COLLECTION'];

  const mountRef = useRef<HTMLDivElement | null>(null);
  const onEnterStoreRef = useRef(onEnterStore);
  const exitStartedRef = useRef(false);
  const exitTimerRef = useRef<number | null>(null);

  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const stationsGroupRef = useRef<THREE.Group | null>(null);
  const stationDisposablesRef = useRef<Array<{ dispose: () => void }>>([]);
  const concreteMatRef = useRef<THREE.Material | null>(null);
  const steelMatRef = useRef<THREE.Material | null>(null);
  const chromeMatRef = useRef<THREE.Material | null>(null);
  const contactShadowMatRef = useRef<THREE.Material | null>(null);
  const floorSpillMatRef = useRef<THREE.Material | null>(null);
  const warmWashEmissiveMatRef = useRef<THREE.Material | null>(null);

  const [reducedMotion] = useState(
    () =>
      isReducedMotionPreferred() ||
      (typeof navigator !== 'undefined' &&
        Boolean((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData))
  );
  const [stageCaption, setStageCaption] = useState(stageCaptionsList[0] || 'CRESCENT CLUB');
  const [webglUnavailable, setWebglUnavailable] = useState(false);
  const [sceneEntered, setSceneEntered] = useState(false);
  const [transitioningOut, setTransitioningOut] = useState(false);

  const logoUrl = state.settings.brandLogoUrl || DEFAULT_BRAND_LOGO_URL;
  const currency = state.settings.currency || 'MAD';

  const activeProducts = useMemo(
    () =>
      state.products
        .filter((p) => p.active !== false)
        .map((p) => getEffectiveProductWithShowcase(p, state.settings.discountShowcase)),
    [state.products, state.settings.discountShowcase]
  );

  useEffect(() => {
    onEnterStoreRef.current = onEnterStore;
  }, [onEnterStore]);

  const beginExitToStore = useCallback((durationMs = 540) => {
    if (exitStartedRef.current) return;
    exitStartedRef.current = true;
    setTransitioningOut(true);
    exitTimerRef.current = window.setTimeout(() => {
      onEnterStoreRef.current();
    }, durationMs);
  }, []);

  useEffect(() => {
    const raf = window.requestAnimationFrame(() => setSceneEntered(true));
    return () => {
      window.cancelAnimationFrame(raf);
      if (exitTimerRef.current) {
        window.clearTimeout(exitTimerRef.current);
      }
    };
  }, []);

  // Reduced-motion mode: concise serene reveal without camera movement
  useEffect(() => {
    if (!reducedMotion) return;
    const t = window.setTimeout(() => {
      beginExitToStore(480);
    }, 1500);
    return () => window.clearTimeout(t);
  }, [reducedMotion, beginExitToStore]);

  // Camera-locked photorealistic luxury flagship boutique cinema
  useEffect(() => {
    if (reducedMotion) return;
    const container = mountRef.current;
    if (!container) return;

    let disposed = false;
    let frameId = 0;
    const disposables: Array<{ dispose: () => void }> = [];

    const isSoftwareGl = isSoftwareWebGL();
    const width = Math.max(320, container.clientWidth || window.innerWidth);
    const height = Math.max(320, container.clientHeight || window.innerHeight);
    const isMobileViewport =
      width < 768 || /iPhone|iPad|iPod|Android/i.test(navigator.userAgent || '');

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglUnavailable(true);
      return;
    }

    const ctxGuard = attachWebGLContextGuard(renderer, () => {
      if (disposed) return;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      setWebglUnavailable(true);
    });

    if (!ctxGuard.isContextAlive()) {
      ctxGuard.detach();
      renderer.dispose();
      setWebglUnavailable(true);
      return;
    }

    const defaultRatioCap = isMobileViewport ? 1.5 : 2;
    const configuredRatioCap = isMobileViewport
      ? b3d.mobilePixelRatioCap || defaultRatioCap
      : b3d.desktopPixelRatioCap || defaultRatioCap;

    renderer.setSize(width, height);
    renderer.setPixelRatio(
      isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, configuredRatioCap)
    );
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.pointerEvents = 'none';
    rendererRef.current = renderer;

    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x050508);
    scene.fog = new THREE.FogExp2(0x050508, 0.022);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    scene.environmentIntensity = 0.92;
    roomEnv.dispose();
    pmrem.dispose();
    disposables.push(envTarget);

    const aspect = width / height;
    const mobileFov = b3d.mobileFov || 54;
    const desktopFov = b3d.desktopFov || 44;
    const camera = new THREE.PerspectiveCamera(aspect < 0.85 ? mobileFov : desktopFov, aspect, 0.1, 65);

    // Procedural PBR Textures (zero external 404s, scaled for mobile VRAM)
    const wallTexRes = isMobileViewport || isSoftwareGl ? 256 : 512;
    const floorTexRes = isMobileViewport || isSoftwareGl ? 384 : 768;
    const wallConcrete = createArchitecturalConcreteTextures(renderer, 4, 2, 8111, wallTexRes);
    const facadeConcrete = createArchitecturalConcreteTextures(renderer, 3, 2, 8223, wallTexRes);
    const alcoveCamo = createBlackCamoTextures(renderer, 2, 2, 7731, wallTexRes);
    const plinthCamo = createBlackCamoTextures(renderer, 1.4, 0.8, 3319, wallTexRes);
    const floorTex = createBoutiqueFloorTextures(renderer, 5, 8, floorTexRes);
    const garmentWeave = createGarmentWeaveTextures(renderer, 6, 8);
    const contactShadowTex = createContactShadowTexture();
    const floorSpillTex = createFloorLightSpillTexture();
    const beamTex = createVolumetricBeamTexture();
    const dustTex = createDustMoteTexture();
    disposables.push(
      wallConcrete,
      facadeConcrete,
      alcoveCamo,
      plinthCamo,
      floorTex,
      garmentWeave,
      contactShadowTex,
      floorSpillTex,
      beamTex,
      dustTex
    );

    const wallTint = new THREE.Color(0xffffff).lerp(
      new THREE.Color(b3d.wallTintColor || '#101014'),
      b3d.wallTintColor && b3d.wallTintColor !== '#101014' ? 0.65 : 0
    );
    const floorTint = new THREE.Color(0xffffff).lerp(
      new THREE.Color(b3d.floorTintColor || '#0B0B0E'),
      b3d.floorTintColor && b3d.floorTintColor !== '#0B0B0E' ? 0.65 : 0
    );
    const alcoveTint = new THREE.Color(0xffffff).lerp(
      new THREE.Color(b3d.alcoveTintColor || '#181B18'),
      b3d.alcoveTintColor && b3d.alcoveTintColor !== '#181B18' ? 0.65 : 0
    );

    const concreteWallMat = new THREE.MeshStandardMaterial({
      color: wallTint,
      map: wallConcrete.map,
      roughnessMap: wallConcrete.roughnessMap,
      bumpMap: wallConcrete.bumpMap,
      bumpScale: 0.024,
      roughness: 0.86,
      metalness: 0.04,
    });
    const concreteFacadeMat = new THREE.MeshStandardMaterial({
      color: wallTint,
      map: facadeConcrete.map,
      roughnessMap: facadeConcrete.roughnessMap,
      bumpMap: facadeConcrete.bumpMap,
      bumpScale: 0.022,
      roughness: 0.84,
      metalness: 0.05,
    });
    const camoAlcoveMat = new THREE.MeshStandardMaterial({
      color: alcoveTint,
      map: alcoveCamo.map,
      roughnessMap: alcoveCamo.roughnessMap,
      bumpMap: alcoveCamo.bumpMap,
      bumpScale: 0.028,
      roughness: 0.88,
      metalness: 0.06,
    });
    const plinthConcreteMat = new THREE.MeshStandardMaterial({
      color: wallTint,
      map: facadeConcrete.map,
      roughnessMap: facadeConcrete.roughnessMap,
      bumpMap: facadeConcrete.bumpMap,
      bumpScale: 0.016,
      roughness: 0.72,
      metalness: 0.08,
    });
    const plinthCamoInsetMat = new THREE.MeshStandardMaterial({
      color: alcoveTint,
      map: plinthCamo.map,
      roughnessMap: plinthCamo.roughnessMap,
      bumpMap: plinthCamo.bumpMap,
      bumpScale: 0.02,
      roughness: 0.78,
      metalness: 0.08,
    });
    const floorMat = new THREE.MeshPhysicalMaterial({
      color: floorTint,
      map: floorTex.map,
      roughnessMap: floorTex.roughnessMap,
      bumpMap: floorTex.bumpMap,
      bumpScale: 0.014,
      roughness: 0.34,
      metalness: 0.14,
      clearcoat: 0.14,
      clearcoatRoughness: 0.42,
      envMapIntensity: 1.05,
    });
    const steelMat = new THREE.MeshPhysicalMaterial({
      color: 0x16171c,
      metalness: 0.88,
      roughness: 0.3,
      anisotropy: 0.65,
      clearcoat: 0.22,
      clearcoatRoughness: 0.3,
    });
    const darkAnodizedMat = new THREE.MeshPhysicalMaterial({
      color: 0x0b0c10,
      metalness: 0.78,
      roughness: 0.42,
    });
    const useGlassTransmission =
      !isSoftwareGl && !isMobileViewport && b3d.enableGlassTransmission !== false;
    const doorGlassMat = new THREE.MeshPhysicalMaterial({
      color: 0x14171e,
      metalness: useGlassTransmission ? 0.04 : 0.22,
      roughness: 0.07,
      transmission: useGlassTransmission ? 0.76 : 0,
      ior: 1.52,
      thickness: 0.08,
      transparent: true,
      opacity: useGlassTransmission ? 1.0 : 0.44,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      envMapIntensity: 1.4,
      depthWrite: false,
    });
    const vitrineGlassMat = new THREE.MeshPhysicalMaterial({
      color: 0xebf1f8,
      metalness: 0.02,
      roughness: 0.05,
      transmission: useGlassTransmission ? 0.88 : 0,
      ior: 1.5,
      thickness: 0.04,
      transparent: true,
      opacity: useGlassTransmission ? 1.0 : 0.24,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      depthWrite: false,
    });
    const chromeMat = new THREE.MeshPhysicalMaterial({
      color: 0xdde1e8,
      metalness: 0.96,
      roughness: 0.14,
      anisotropy: 0.85,
      clearcoat: 0.45,
      clearcoatRoughness: 0.1,
      envMapIntensity: 1.55,
    });
    const coveWarmMat = new THREE.MeshStandardMaterial({
      color: 0xfff3e2,
      emissive: 0xf7e4c4,
      emissiveIntensity: 1.35,
      roughness: 0.22,
    });
    const contactShadowMat = new THREE.MeshBasicMaterial({
      map: contactShadowTex,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const floorSpillMat = new THREE.MeshBasicMaterial({
      map: floorSpillTex,
      transparent: true,
      opacity: 0.16,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const volumetricMat = new THREE.MeshBasicMaterial({
      map: beamTex,
      transparent: true,
      opacity: 0.22,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const dustMat = new THREE.PointsMaterial({
      map: dustTex,
      color: 0xf5ebdc,
      size: 0.045,
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    disposables.push(
      concreteWallMat,
      concreteFacadeMat,
      camoAlcoveMat,
      plinthConcreteMat,
      plinthCamoInsetMat,
      floorMat,
      steelMat,
      darkAnodizedMat,
      doorGlassMat,
      vitrineGlassMat,
      chromeMat,
      coveWarmMat,
      contactShadowMat,
      floorSpillMat,
      volumetricMat,
      dustMat
    );

    concreteMatRef.current = plinthConcreteMat;
    steelMatRef.current = steelMat;
    chromeMatRef.current = chromeMat;
    contactShadowMatRef.current = contactShadowMat;
    floorSpillMatRef.current = floorSpillMat;
    warmWashEmissiveMatRef.current = coveWarmMat;

    // 1. Honed Basalt Floor + Promenade Stainless Inlays + Light Pools
    const floorGeo = new THREE.PlaneGeometry(14, 24);
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, 0, 2.5);
    floor.receiveShadow = true;
    scene.add(floor);
    disposables.push(floorGeo);

    const inlayRailGeo = new THREE.BoxGeometry(0.02, 0.004, 13.6);
    const spillPoolGeo = new THREE.PlaneGeometry(4.0, 4.0);
    disposables.push(inlayRailGeo, spillPoolGeo);
    for (const xInlay of [-1.45, 1.45]) {
      const inlay = new THREE.Mesh(inlayRailGeo, chromeMat);
      inlay.position.set(xInlay, 0.002, -0.4);
      inlay.receiveShadow = true;
      scene.add(inlay);
    }
    for (const zSpill of [-2.8, 0.35, 3.2, 7.8]) {
      const spill = new THREE.Mesh(spillPoolGeo, floorSpillMat);
      spill.rotation.x = -Math.PI / 2;
      spill.position.set(0, 0.003, zSpill);
      scene.add(spill);
    }

    // Acoustic Dark Baffle Ceiling
    const ceilingGeo = new THREE.PlaneGeometry(14, 24);
    const ceiling = new THREE.Mesh(ceilingGeo, darkAnodizedMat);
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.set(0, 5.2, 2.5);
    scene.add(ceiling);
    disposables.push(ceilingGeo);

    // 2. Poured Concrete Envelope Walls & Shadow-Gap Baseboard Reveals
    const backWallGeo = new THREE.PlaneGeometry(13, 5.4);
    const backWall = new THREE.Mesh(backWallGeo, concreteWallMat);
    backWall.position.set(0, 2.6, -7.5);
    backWall.receiveShadow = true;
    scene.add(backWall);
    disposables.push(backWallGeo);

    const sideWallGeo = new THREE.PlaneGeometry(22, 5.4);
    const leftWall = new THREE.Mesh(sideWallGeo, concreteWallMat);
    leftWall.rotation.y = Math.PI / 2;
    leftWall.position.set(-6.0, 2.6, 2.5);
    leftWall.receiveShadow = true;
    scene.add(leftWall);

    const rightWall = new THREE.Mesh(sideWallGeo, concreteWallMat);
    rightWall.rotation.y = -Math.PI / 2;
    rightWall.position.set(6.0, 2.6, 2.5);
    rightWall.receiveShadow = true;
    scene.add(rightWall);
    disposables.push(sideWallGeo);

    const backSkirtGeo = new THREE.BoxGeometry(12.2, 0.12, 0.07);
    const sideSkirtGeo = new THREE.BoxGeometry(0.07, 0.12, 20.5);
    disposables.push(backSkirtGeo, sideSkirtGeo);

    const backSkirt = new THREE.Mesh(backSkirtGeo, darkAnodizedMat);
    backSkirt.position.set(0, 0.06, -7.46);
    scene.add(backSkirt);

    for (const sideX of [-5.96, 5.96]) {
      const skirt = new THREE.Mesh(sideSkirtGeo, darkAnodizedMat);
      skirt.position.set(sideX, 0.06, 2.6);
      scene.add(skirt);
    }

    // 3. Smoked Glass & Poured Concrete Flagship Portal at z = 6.2
    const portalOuterGeo = new THREE.BoxGeometry(3.45, 5.2, 0.34);
    const portalHeaderGeo = new THREE.BoxGeometry(5.1, 1.9, 0.34);
    const sidelightGlassGeo = new THREE.BoxGeometry(0.68, 3.22, 0.042);
    const mullionVGeo = new THREE.BoxGeometry(0.05, 3.3, 0.38);
    const doorFramePostGeo = new THREE.BoxGeometry(0.14, 3.38, 0.44);
    const doorFrameLintelGeo = new THREE.BoxGeometry(5.18, 0.15, 0.46);
    const sillPlateGeo = new THREE.BoxGeometry(5.05, 0.012, 0.48);
    disposables.push(
      portalOuterGeo,
      portalHeaderGeo,
      sidelightGlassGeo,
      mullionVGeo,
      doorFramePostGeo,
      doorFrameLintelGeo,
      sillPlateGeo
    );

    const leftPortalWall = new THREE.Mesh(portalOuterGeo, concreteFacadeMat);
    leftPortalWall.position.set(-4.275, 2.6, 6.2);
    leftPortalWall.castShadow = true;
    leftPortalWall.receiveShadow = true;
    scene.add(leftPortalWall);

    const rightPortalWall = new THREE.Mesh(portalOuterGeo, concreteFacadeMat);
    rightPortalWall.position.set(4.275, 2.6, 6.2);
    rightPortalWall.castShadow = true;
    rightPortalWall.receiveShadow = true;
    scene.add(rightPortalWall);

    for (const xSide of [-2.14, 2.14]) {
      const sidelight = new THREE.Mesh(sidelightGlassGeo, doorGlassMat);
      sidelight.position.set(xSide, 1.66, 6.2);
      sidelight.renderOrder = 2;
      scene.add(sidelight);
    }
    for (const xMul of [-2.52, 2.52]) {
      const mullion = new THREE.Mesh(mullionVGeo, chromeMat);
      mullion.position.set(xMul, 1.66, 6.2);
      mullion.castShadow = true;
      scene.add(mullion);
    }

    const headerPortalWall = new THREE.Mesh(portalHeaderGeo, concreteFacadeMat);
    headerPortalWall.position.set(0, 4.25, 6.2);
    headerPortalWall.castShadow = true;
    headerPortalWall.receiveShadow = true;
    scene.add(headerPortalWall);

    for (const xOff of [-1.72, 1.72]) {
      const post = new THREE.Mesh(doorFramePostGeo, steelMat);
      post.position.set(xOff, 1.69, 6.2);
      post.castShadow = true;
      scene.add(post);
    }
    const lintel = new THREE.Mesh(doorFrameLintelGeo, steelMat);
    lintel.position.set(0, 3.33, 6.2);
    scene.add(lintel);

    const thresholdSill = new THREE.Mesh(sillPlateGeo, chromeMat);
    thresholdSill.position.set(0, 0.006, 6.2);
    thresholdSill.receiveShadow = true;
    scene.add(thresholdSill);

    // Smoked Glass Double Doors with Slim Stainless Hardware
    const doorLeafGeo = new THREE.BoxGeometry(1.62, 3.24, 0.04);
    const doorRailGeo = new THREE.BoxGeometry(1.64, 0.09, 0.08);
    const patchShoeGeo = new THREE.BoxGeometry(0.16, 0.11, 0.085);
    const doorHandleGeo = new THREE.CylinderGeometry(0.016, 0.016, 0.86, 16);
    const handleStandoffGeo = new THREE.CylinderGeometry(0.011, 0.011, 0.075, 12);
    disposables.push(doorLeafGeo, doorRailGeo, patchShoeGeo, doorHandleGeo, handleStandoffGeo);

    const buildDoorLeaf = (dir: 1 | -1) => {
      const pivot = new THREE.Group();
      pivot.position.set(dir < 0 ? -1.65 : 1.65, 0, 6.2);
      const centerX = dir < 0 ? 0.81 : -0.81;

      const leaf = new THREE.Mesh(doorLeafGeo, doorGlassMat);
      leaf.position.set(centerX, 1.62, 0);
      leaf.renderOrder = 2;
      pivot.add(leaf);

      const topRail = new THREE.Mesh(doorRailGeo, steelMat);
      topRail.position.set(centerX, 3.2, 0);
      pivot.add(topRail);

      const botRail = new THREE.Mesh(doorRailGeo, steelMat);
      botRail.position.set(centerX, 0.055, 0);
      pivot.add(botRail);

      for (const yPatch of [0.08, 3.17]) {
        const patch = new THREE.Mesh(patchShoeGeo, chromeMat);
        patch.position.set(dir < 0 ? 0.12 : -0.12, yPatch, 0);
        pivot.add(patch);
      }

      const handleX = dir < 0 ? 1.48 : -1.48;
      for (const zSide of [-0.05, 0.05]) {
        const bar = new THREE.Mesh(doorHandleGeo, chromeMat);
        bar.position.set(handleX, 1.32, zSide);
        pivot.add(bar);
      }
      for (const yMount of [1.0, 1.64]) {
        const standoff = new THREE.Mesh(handleStandoffGeo, chromeMat);
        standoff.rotation.x = Math.PI / 2;
        standoff.position.set(handleX, yMount, 0);
        pivot.add(standoff);
      }
      scene.add(pivot);
      return pivot;
    };

    const leftDoorPivot = buildDoorLeaf(-1);
    const rightDoorPivot = buildDoorLeaf(1);

    // 4. Concrete Architectural Pilasters, Recessed Overhead Light Coves & Track Spotlights
    const pilasterGeo = new THREE.BoxGeometry(0.28, 5.2, 0.38);
    const pilasterRevealGeo = new THREE.BoxGeometry(0.3, 5.2, 0.04);
    const beamGeo = new THREE.BoxGeometry(12.2, 0.24, 0.34);
    const diffuserHousingGeo = new THREE.BoxGeometry(9.6, 0.045, 0.1);
    const railStripGeo = new THREE.BoxGeometry(9.45, 0.018, 0.055);
    const trackBarGeo = new THREE.BoxGeometry(7.6, 0.028, 0.036);
    const trackHeadGeo = new THREE.CylinderGeometry(0.046, 0.056, 0.14, 14);
    const trackLensGeo = new THREE.CircleGeometry(0.04, 14);
    disposables.push(
      pilasterGeo,
      pilasterRevealGeo,
      beamGeo,
      diffuserHousingGeo,
      railStripGeo,
      trackBarGeo,
      trackHeadGeo,
      trackLensGeo
    );

    for (const zPos of [-5.4, -1.6, 2.2, 8.0]) {
      for (const xPos of [-5.86, 5.86]) {
        const pilaster = new THREE.Mesh(pilasterGeo, concreteWallMat);
        pilaster.position.set(xPos, 2.6, zPos);
        pilaster.castShadow = true;
        pilaster.receiveShadow = true;
        scene.add(pilaster);

        const trim = new THREE.Mesh(pilasterRevealGeo, steelMat);
        trim.position.set(xPos > 0 ? xPos - 0.145 : xPos + 0.145, 2.6, zPos);
        scene.add(trim);
      }

      const beam = new THREE.Mesh(beamGeo, steelMat);
      beam.position.set(0, 4.96, zPos);
      beam.castShadow = true;
      scene.add(beam);

      const housing = new THREE.Mesh(diffuserHousingGeo, darkAnodizedMat);
      housing.position.set(0, 4.83, zPos);
      scene.add(housing);

      const glowStrip = new THREE.Mesh(railStripGeo, coveWarmMat);
      glowStrip.position.set(0, 4.808, zPos);
      scene.add(glowStrip);
    }

    for (const zTrack of [-3.5, -0.35, 2.9]) {
      const trackBar = new THREE.Mesh(trackBarGeo, darkAnodizedMat);
      trackBar.position.set(0, 4.9, zTrack);
      scene.add(trackBar);

      for (const xCan of [-2.4, 0, 2.4]) {
        const canGroup = new THREE.Group();
        canGroup.position.set(xCan, 4.8, zTrack);
        canGroup.rotation.x = zTrack < 0 ? 0.34 : -0.34;
        canGroup.rotation.z = xCan < 0 ? -0.18 : xCan > 0 ? 0.18 : 0;

        const canBody = new THREE.Mesh(trackHeadGeo, darkAnodizedMat);
        canGroup.add(canBody);

        const lens = new THREE.Mesh(trackLensGeo, coveWarmMat);
        lens.rotation.x = Math.PI / 2;
        lens.position.y = -0.072;
        canGroup.add(lens);
        scene.add(canGroup);
      }
    }

    // Subtle Volumetric Overhead Cones
    const beamConeGeo = new THREE.CylinderGeometry(0.16, 1.5, 4.3, 24, 1, true);
    disposables.push(beamConeGeo);
    for (const zCone of [-2.8, 6.4]) {
      const cone = new THREE.Mesh(beamConeGeo, volumetricMat);
      cone.position.set(0, 2.85, zCone);
      cone.renderOrder = 4;
      scene.add(cone);
    }

    // Floating Atmospheric Dust Motes
    const dustCount = isMobileViewport ? 36 : 90;
    const dustPositions = new Float32Array(dustCount * 3);
    for (let i = 0; i < dustCount; i++) {
      dustPositions[i * 3] = (Math.random() - 0.5) * 9.5;
      dustPositions[i * 3 + 1] = 0.4 + Math.random() * 4.1;
      dustPositions[i * 3 + 2] = -6.5 + Math.random() * 14.5;
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPositions, 3));
    disposables.push(dustGeo);
    const dustPoints = new THREE.Points(dustGeo, dustMat);
    if (b3d.showDustMotes !== false) {
      scene.add(dustPoints);
    }

    // 5. Recessed Backlit Camo Wall Shelving Alcoves (Left & Right Gallery)
    for (const side of [-1, 1] as const) {
      const rearAlcove = buildWallShelfAlcove(
        side,
        -3.5,
        concreteWallMat,
        camoAlcoveMat,
        steelMat,
        chromeMat,
        coveWarmMat,
        garmentWeave
      );
      scene.add(rearAlcove.group);
      disposables.push(...rearAlcove.disposables);
    }

    // 6. Tailored Hanging Garment Racks (Framing the Main Promenade)
    const leftRack = buildGarmentRack(
      chromeMat,
      darkAnodizedMat,
      chromeMat,
      [0x121215, 0x222328, 0x0b0b0d, 0x2d2e33, 0x18191c],
      alcoveCamo.map,
      garmentWeave,
      contactShadowMat
    );
    leftRack.group.rotation.y = Math.PI / 2;
    leftRack.group.position.set(-4.5, 0, 0.3);
    if (b3d.showGarmentRacks !== false) scene.add(leftRack.group);
    disposables.push(...leftRack.disposables);

    const rightRack = buildGarmentRack(
      chromeMat,
      darkAnodizedMat,
      chromeMat,
      [0x1c1c20, 0x2a2b30, 0xd8d5cd, 0x111114, 0x24252a],
      alcoveCamo.map,
      garmentWeave,
      contactShadowMat
    );
    rightRack.group.rotation.y = -Math.PI / 2;
    rightRack.group.position.set(4.5, 0, 0.3);
    if (b3d.showGarmentRacks !== false) scene.add(rightRack.group);
    disposables.push(...rightRack.disposables);

    // 7. Monumental Back Wall Recessed Camo + Steel Showcase Behind Hero 3D Emblem
    const backingPanelGeo = new THREE.BoxGeometry(6.8, 3.05, 0.14);
    const backingCamoGeo = new THREE.BoxGeometry(6.54, 2.8, 0.04);
    const trimHGeo = new THREE.BoxGeometry(6.82, 0.022, 0.04);
    const trimVGeo = new THREE.BoxGeometry(0.022, 3.06, 0.04);
    disposables.push(backingPanelGeo, backingCamoGeo, trimHGeo, trimVGeo);

    const backingPanel = new THREE.Mesh(backingPanelGeo, darkAnodizedMat);
    backingPanel.position.set(0, 2.95, -7.42);
    backingPanel.receiveShadow = true;
    scene.add(backingPanel);

    const backingInner = new THREE.Mesh(backingCamoGeo, camoAlcoveMat);
    backingInner.position.set(0, 2.95, -7.33);
    backingInner.receiveShadow = true;
    scene.add(backingInner);

    for (const yOff of [-1.52, 1.52]) {
      const t = new THREE.Mesh(trimHGeo, coveWarmMat);
      t.position.set(0, 2.95 + yOff, -7.35);
      scene.add(t);
    }
    for (const xOff of [-3.4, 3.4]) {
      const t = new THREE.Mesh(trimVGeo, coveWarmMat);
      t.position.set(xOff, 2.95, -7.35);
      scene.add(t);
    }

    // 8. Centerpiece Monolith Island + Optical Glass Crest Vitrine + Soft Folded Stacks
    const plinthGroup = new THREE.Group();
    plinthGroup.position.set(0, 0, -2.85);
    const plinthShadowGeo = new THREE.PlaneGeometry(3.4, 1.9);
    const plinthStepGeo = new THREE.BoxGeometry(2.94, 0.05, 1.38);
    const basePlinthGeo = new THREE.BoxGeometry(2.78, 0.38, 1.24);
    const camoBeltGeo = new THREE.BoxGeometry(2.81, 0.14, 1.27);
    const topCapGeo = new THREE.BoxGeometry(2.84, 0.04, 1.3);
    const pedestalGeo = new THREE.CylinderGeometry(0.24, 0.27, 0.13, 24);
    const foldedIslandGeo = createFoldedGarmentGeometry(0.5, 0.44, 0.072);
    const vitrineCubeGeo = new THREE.BoxGeometry(0.7, 0.5, 0.58);
    const vitrinePostGeo = new THREE.CylinderGeometry(0.01, 0.01, 0.51, 12);
    const vitrineCapHGeo = new THREE.BoxGeometry(0.72, 0.016, 0.02);
    const vitrineCapSGeo = new THREE.BoxGeometry(0.02, 0.016, 0.6);
    disposables.push(
      plinthShadowGeo,
      plinthStepGeo,
      basePlinthGeo,
      camoBeltGeo,
      topCapGeo,
      pedestalGeo,
      foldedIslandGeo,
      vitrineCubeGeo,
      vitrinePostGeo,
      vitrineCapHGeo,
      vitrineCapSGeo
    );

    const plinthShadow = new THREE.Mesh(plinthShadowGeo, contactShadowMat);
    plinthShadow.rotation.x = -Math.PI / 2;
    plinthShadow.position.y = 0.004;
    plinthGroup.add(plinthShadow);

    const plinthStep = new THREE.Mesh(plinthStepGeo, darkAnodizedMat);
    plinthStep.position.y = 0.025;
    plinthStep.receiveShadow = true;
    plinthGroup.add(plinthStep);

    const basePlinth = new THREE.Mesh(basePlinthGeo, plinthConcreteMat);
    basePlinth.position.y = 0.24;
    basePlinth.castShadow = true;
    basePlinth.receiveShadow = true;
    plinthGroup.add(basePlinth);

    const camoBelt = new THREE.Mesh(camoBeltGeo, plinthCamoInsetMat);
    camoBelt.position.y = 0.24;
    plinthGroup.add(camoBelt);

    const topCap = new THREE.Mesh(topCapGeo, steelMat);
    topCap.position.y = 0.45;
    topCap.receiveShadow = true;
    plinthGroup.add(topCap);

    const islandDarkMat = new THREE.MeshPhysicalMaterial({
      color: 0x16171c,
      bumpMap: garmentWeave.bumpMap,
      bumpScale: 0.018,
      roughness: 0.88,
      sheen: 0.72,
      sheenRoughness: 0.66,
    });
    const islandStoneMat = new THREE.MeshPhysicalMaterial({
      color: 0xd6d3cb,
      bumpMap: garmentWeave.bumpMap,
      bumpScale: 0.018,
      roughness: 0.82,
      sheen: 0.75,
      sheenRoughness: 0.65,
    });
    disposables.push(islandDarkMat, islandStoneMat);

    for (const xSide of [-0.94, 0.94]) {
      const f1 = new THREE.Mesh(foldedIslandGeo, islandDarkMat);
      f1.position.set(xSide, 0.515, 0);
      f1.rotation.y = xSide < 0 ? 0.08 : -0.08;
      f1.castShadow = true;
      plinthGroup.add(f1);

      const f2 = new THREE.Mesh(foldedIslandGeo, xSide < 0 ? islandStoneMat : islandDarkMat);
      f2.position.set(xSide, 0.595, 0.01);
      f2.scale.set(0.92, 0.9, 0.92);
      f2.rotation.y = xSide < 0 ? -0.1 : 0.1;
      f2.castShadow = true;
      plinthGroup.add(f2);
    }

    const sculpturePedestal = new THREE.Mesh(pedestalGeo, chromeMat);
    sculpturePedestal.position.set(0, 0.535, 0);
    sculpturePedestal.castShadow = true;
    plinthGroup.add(sculpturePedestal);

    const vitrineGlass = new THREE.Mesh(vitrineCubeGeo, vitrineGlassMat);
    vitrineGlass.position.set(0, 0.75, 0);
    vitrineGlass.renderOrder = 3;
    plinthGroup.add(vitrineGlass);

    for (const px of [-0.35, 0.35]) {
      for (const pz of [-0.29, 0.29]) {
        const post = new THREE.Mesh(vitrinePostGeo, chromeMat);
        post.position.set(px, 0.75, pz);
        plinthGroup.add(post);
      }
    }
    for (const pz of [-0.29, 0.29]) {
      const topH = new THREE.Mesh(vitrineCapHGeo, chromeMat);
      topH.position.set(0, 1.0, pz);
      plinthGroup.add(topH);
    }
    for (const px of [-0.35, 0.35]) {
      const topS = new THREE.Mesh(vitrineCapSGeo, chromeMat);
      topS.position.set(px, 1.0, 0);
      plinthGroup.add(topS);
    }

    const toeKickFGeo = new THREE.BoxGeometry(2.74, 0.014, 0.014);
    const toeKickSGeo = new THREE.BoxGeometry(0.014, 0.014, 1.18);
    disposables.push(toeKickFGeo, toeKickSGeo);
    for (const zToe of [-0.61, 0.61]) {
      const rim = new THREE.Mesh(toeKickFGeo, coveWarmMat);
      rim.position.set(0, 0.048, zToe);
      plinthGroup.add(rim);
    }
    for (const xToe of [-1.39, 1.39]) {
      const rim = new THREE.Mesh(toeKickSGeo, coveWarmMat);
      rim.position.set(xToe, 0.048, 0);
      plinthGroup.add(rim);
    }
    if (b3d.showCenterPlinth !== false) {
      scene.add(plinthGroup);
    }

    // 9. Sculptural Obsidian & Wool Boucle Boutique Bench on Promenade
    const benchGroup = new THREE.Group();
    benchGroup.position.set(0, 0, 0.55);
    const benchShadowGeo = new THREE.PlaneGeometry(2.15, 1.1);
    const benchCushionGeo = new THREE.BoxGeometry(1.76, 0.14, 0.62);
    const benchPlinthGeo = new THREE.BoxGeometry(1.82, 0.032, 0.66);
    const benchLegGeo = new THREE.BoxGeometry(0.05, 0.27, 0.54);
    const benchCushionMat = new THREE.MeshPhysicalMaterial({
      color: 0x16171c,
      bumpMap: garmentWeave.bumpMap,
      bumpScale: 0.022,
      roughnessMap: garmentWeave.roughnessMap,
      roughness: 0.94,
      sheen: 0.88,
      sheenRoughness: 0.72,
      sheenColor: new THREE.Color(0x4b4e5a),
    });
    disposables.push(benchShadowGeo, benchCushionGeo, benchPlinthGeo, benchLegGeo, benchCushionMat);

    const benchShadow = new THREE.Mesh(benchShadowGeo, contactShadowMat);
    benchShadow.rotation.x = -Math.PI / 2;
    benchShadow.position.y = 0.004;
    benchGroup.add(benchShadow);

    for (const xLeg of [-0.72, 0.72]) {
      const leg = new THREE.Mesh(benchLegGeo, chromeMat);
      leg.position.set(xLeg, 0.135, 0);
      leg.castShadow = true;
      benchGroup.add(leg);
    }
    const benchBase = new THREE.Mesh(benchPlinthGeo, darkAnodizedMat);
    benchBase.position.y = 0.285;
    benchBase.castShadow = true;
    benchGroup.add(benchBase);

    const benchCushion = new THREE.Mesh(benchCushionGeo, benchCushionMat);
    benchCushion.position.y = 0.37;
    benchCushion.castShadow = true;
    benchCushion.receiveShadow = true;
    benchGroup.add(benchCushion);
    if (b3d.showBench !== false) {
      scene.add(benchGroup);
    }

    // Dynamic Gallery Totem Stations Group (synced live with real Admin activeProducts)
    const stationsGroup = new THREE.Group();
    scene.add(stationsGroup);
    stationsGroupRef.current = stationsGroup;

    // 10. Architectural Lighting Rig
    const warmHex = new THREE.Color(b3d.warmSpotColor || '#f5ebe0').getHex();
    const coolHex = new THREE.Color(b3d.coolRimColor || '#dce6f2').getHex();
    const ambientMul = Math.max(0.2, Math.min(2, b3d.ambientLightIntensity || 0.75)) / 0.75;
    const warmMul = Math.max(0.2, Math.min(3, b3d.warmSpotIntensity || 1.55)) / 1.55;

    const hemiLight = new THREE.HemisphereLight(coolHex, 0x1a1714, 0.34 * ambientMul);
    scene.add(hemiLight);

    const entranceSpot = new THREE.SpotLight(warmHex, 6 * warmMul, 18, Math.PI / 3.4, 0.58, 1.2);
    entranceSpot.position.set(0, 4.75, 9.2);
    entranceSpot.target.position.set(0, 3.9, 6.2);
    scene.add(entranceSpot);
    scene.add(entranceSpot.target);

    const shadowMapDim = isMobileViewport ? 512 : 1024;
    const logoSpot = new THREE.SpotLight(warmHex, 8 * warmMul, 22, Math.PI / 4, 0.48, 1.4);
    logoSpot.position.set(0, 4.75, -3.0);
    logoSpot.target.position.set(0, 2.9, -7.2);
    logoSpot.castShadow = false;
    scene.add(logoSpot);
    scene.add(logoSpot.target);

    const keyDir = new THREE.DirectionalLight(warmHex, 0.42 * warmMul);
    keyDir.position.set(2.5, 4.8, 3.5);
    keyDir.castShadow = !isSoftwareGl;
    keyDir.shadow.mapSize.set(shadowMapDim, shadowMapDim);
    keyDir.shadow.camera.near = 0.5;
    keyDir.shadow.camera.far = 20;
    keyDir.shadow.camera.left = -7;
    keyDir.shadow.camera.right = 7;
    keyDir.shadow.camera.top = 7;
    keyDir.shadow.camera.bottom = -7;
    keyDir.shadow.bias = -0.0005;
    keyDir.shadow.normalBias = 0.02;
    scene.add(keyDir);

    const leftAccent = new THREE.PointLight(coolHex, 2, 14, 1.3);
    leftAccent.position.set(-3.2, 3.6, 0.5);
    scene.add(leftAccent);

    const rightAccent = new THREE.PointLight(warmHex, 2 * warmMul, 14, 1.3);
    rightAccent.position.set(3.2, 3.6, 0.5);
    scene.add(rightAccent);

    if (!isSoftwareGl && !isMobileViewport) {
      RectAreaLightUniformsLib.init();
      const overheadSoftboxA = new THREE.RectAreaLight(warmHex, 2.0 * warmMul, 7.2, 0.45);
      overheadSoftboxA.position.set(0, 4.76, -1.2);
      overheadSoftboxA.lookAt(0, 0, -1.2);
      scene.add(overheadSoftboxA);

      const overheadSoftboxB = new THREE.RectAreaLight(coolHex, 1.6 * ambientMul, 7.2, 0.45);
      overheadSoftboxB.position.set(0, 4.76, 2.8);
      overheadSoftboxB.lookAt(0, 0, 2.8);
      scene.add(overheadSoftboxB);

      disposables.push(overheadSoftboxA, overheadSoftboxB);
    }

    // 11. Original 3D CRESCENT Logos Integrated Throughout Architecture
    let vitrineCrestGroup: THREE.Group | null = null;
    let entranceLogoGroup: THREE.Group | null = null;

    const lScale = Math.max(0.5, Math.min(1.6, b3d.logoScale || 1));
    const lightweightLogo = isMobileViewport || isSoftwareGl;
    const logoSliceCount = lightweightLogo ? 1 : 2;
    Promise.all([
      buildCrescentLogo3D({ logoUrl, renderer, targetWidth: 2.55 * lScale, depth: 0.14, finish: 'chrome', texW: lightweightLogo ? 320 : 512, gridW: lightweightLogo ? 76 : 112, sliceCount: logoSliceCount, lightweight: lightweightLogo }),
      buildCrescentLogo3D({ logoUrl, renderer, targetWidth: 4.9 * lScale, depth: 0.24, finish: 'chrome', texW: lightweightLogo ? 384 : 640, gridW: lightweightLogo ? 88 : 132, sliceCount: logoSliceCount, lightweight: lightweightLogo }),
      buildCrescentLogo3D({ logoUrl, renderer, targetWidth: 1.45 * lScale, depth: 0.08, finish: 'chrome', texW: lightweightLogo ? 256 : 512, gridW: lightweightLogo ? 64 : 96, sliceCount: logoSliceCount, lightweight: lightweightLogo }),
      buildCrescentLogo3D({ logoUrl, renderer, targetWidth: 0.5 * lScale, depth: 0.05, finish: 'chrome', texW: 256, gridW: 64, sliceCount: 1, lightweight: lightweightLogo }),
      buildCrescentLogo3D({ logoUrl, renderer, targetWidth: 2.0 * lScale, depth: 0.1, finish: 'obsidian-silver', texW: lightweightLogo ? 320 : 512, gridW: lightweightLogo ? 72 : 108, sliceCount: logoSliceCount, lightweight: lightweightLogo }),
    ])
      .then(([entranceLogo, mainWallLogo, plinthLogo, vitrineLogo, sideWallLogo]) => {
        if (disposed || !ctxGuard.isContextAlive()) {
          entranceLogo.dispose();
          mainWallLogo.dispose();
          plinthLogo.dispose();
          vitrineLogo.dispose();
          sideWallLogo.dispose();
          return;
        }
        entranceLogo.group.position.set(0, 4.2, 6.46);
        if (b3d.showEntranceLogo !== false) {
          scene.add(entranceLogo.group);
          entranceLogoGroup = entranceLogo.group;
        }
        disposables.push(entranceLogo);

        mainWallLogo.group.position.set(0, 2.98, -7.14);
        if (b3d.showMainWallLogo !== false) {
          scene.add(mainWallLogo.group);
        }
        disposables.push(mainWallLogo);

        plinthLogo.group.position.set(0, 0.24, -2.18);
        if (b3d.showPlinthLogo !== false && b3d.showCenterPlinth !== false) {
          scene.add(plinthLogo.group);
        }
        disposables.push(plinthLogo);

        vitrineLogo.group.position.set(0, 0.78, -2.85);
        if (b3d.showVitrineLogo !== false && b3d.showCenterPlinth !== false) {
          scene.add(vitrineLogo.group);
          vitrineCrestGroup = vitrineLogo.group;
        }
        disposables.push(vitrineLogo);

        if (b3d.showSideWallLogos !== false) {
          sideWallLogo.group.rotation.y = -Math.PI / 2;
          sideWallLogo.group.position.set(5.84, 3.05, 0.3);
          scene.add(sideWallLogo.group);

          const leftWallLogoGroup = sideWallLogo.group.clone();
          leftWallLogoGroup.rotation.y = Math.PI / 2;
          leftWallLogoGroup.position.set(-5.84, 3.05, 0.3);
          scene.add(leftWallLogoGroup);
        }
        disposables.push(sideWallLogo);

        if (!isSoftwareGl && ctxGuard.isContextAlive()) {
          renderer.compile(scene, camera);
        }
        if (!ctxGuard.isContextAlive()) {
          setWebglUnavailable(true);
        }
      })
      .catch(() => {
        // Architectural flagship renders cleanly even if an external custom logo has CORS issues
      });

    // 12. Automated Fashion-Commercial Camera Trajectory (Camera-Locked)
    const camZOff = Math.max(-2, Math.min(2, b3d.cameraZoomOffset || 0));
    const posCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 3.9, 9.6 + camZOff),       // Phase 1: Exterior 3D CRESCENT crest reveal
      new THREE.Vector3(0, 2.35, 8.2 + camZOff * 0.7),      // Phase 2: Lights cascade & smoked doors part
      new THREE.Vector3(0, 1.85, 5.15 + camZOff * 0.4),     // Phase 2: Crossing chrome sill threshold
      new THREE.Vector3(-0.95, 1.82, 2.35), // Phase 3: Sweep past concrete pilasters, racks & totes
      new THREE.Vector3(0.85, 1.78, 0.15),  // Phase 3: Glide past boucle bench, alcoves & product totems
      new THREE.Vector3(0, 2.1, -1.55 + camZOff * 0.3),     // Phase 4: Centerpiece crest vitrine & monolith finale
    ]);

    const lookCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 4.18, 6.42),     // Phase 1: Focus on entrance 3D CRESCENT crest
      new THREE.Vector3(0, 2.45, 5.5),      // Phase 2: Gaze opens through smoked glass doors
      new THREE.Vector3(0, 1.65, -0.6),     // Phase 3: Architectural vista down concrete corridor
      new THREE.Vector3(-1.3, 1.4, -1.5),   // Phase 3: Frame left shelving & garment display
      new THREE.Vector3(1.15, 1.45, -2.75), // Phase 3: Frame centerpiece island & right gallery
      new THREE.Vector3(0, 2.75, -7.1),     // Phase 4: Lock onto monumental rear 3D emblem
    ]);

    const onResize = () => {
      if (!container || disposed || !ctxGuard.isContextAlive()) return;
      const w = Math.max(320, container.clientWidth || window.innerWidth);
      const h = Math.max(320, container.clientHeight || window.innerHeight);
      const nextAspect = w / h;
      const mobileNow =
        w < 768 || /iPhone|iPad|iPod|Android/i.test(navigator.userAgent || '');
      camera.fov = nextAspect < 0.85 ? mobileFov : desktopFov;
      camera.aspect = nextAspect;
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(
        isSoftwareGl
          ? 1
          : Math.min(
              window.devicePixelRatio,
              mobileNow ? b3d.mobilePixelRatioCap || 1.5 : b3d.desktopPixelRatioCap || 2
            )
      );
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    window.visualViewport?.addEventListener('resize', onResize);

    const TOUR_DURATION = Math.max(4, Math.min(40, b3d.tourDurationSeconds || 7.8));
    const doorSpeedMul = Math.max(0.4, Math.min(2.5, b3d.doorOpenSpeed || 1));
    let elapsed = 0;
    let lastCaption = stageCaptionsList[0] || 'CRESCENT CLUB';
    let lastTimestamp = performance.now();
    let hiddenPaused = document.hidden;

    const smoothstep = (edge0: number, edge1: number, x: number) => {
      const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
      return t * t * (3 - 2 * t);
    };

    const scheduleNext = (cb: () => void) => {
      if (disposed || hiddenPaused || !ctxGuard.isContextAlive()) return;
      if (isSoftwareGl) {
        frameId = window.setTimeout(cb, 65);
      } else {
        frameId = window.requestAnimationFrame(cb);
      }
    };

    const onVisibilityChange = () => {
      hiddenPaused = document.hidden;
      if (!hiddenPaused && !disposed && !exitStartedRef.current) {
        lastTimestamp = performance.now();
        scheduleNext(tick);
      } else {
        window.cancelAnimationFrame(frameId);
        window.clearTimeout(frameId);
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    const tick = () => {
      if (disposed || hiddenPaused || !ctxGuard.isContextAlive()) return;
      const now = performance.now();
      const delta = Math.min((now - lastTimestamp) / 1000, 0.08);
      lastTimestamp = now;

      elapsed = Math.min(TOUR_DURATION, elapsed + delta);
      const rawT = elapsed / TOUR_DURATION;

      const entranceBloom = smoothstep(0.02, 0.22, rawT);
      const interiorWake = smoothstep(0.18, 0.45, rawT);
      const finaleCrescendo = smoothstep(0.84, 1.0, rawT);

      entranceSpot.intensity = (6 + entranceBloom * 36) * warmMul;
      hemiLight.intensity = (0.34 + interiorWake * 0.32) * ambientMul;
      keyDir.intensity = (0.42 + interiorWake * 1.18) * warmMul;
      logoSpot.intensity = (8 + interiorWake * 48 + finaleCrescendo * 16) * warmMul;
      leftAccent.intensity = 2 + interiorWake * 14;
      rightAccent.intensity = (2 + interiorWake * 14) * warmMul;

      const doorOpen = smoothstep(0.18, Math.max(0.24, 0.39 / doorSpeedMul), rawT);
      const openAngle = doorOpen * (Math.PI * 0.48);
      leftDoorPivot.rotation.y = -openAngle;
      rightDoorPivot.rotation.y = openAngle;

      if (entranceLogoGroup && rawT < 0.25) {
        entranceLogoGroup.rotation.y = Math.sin(elapsed * 0.7) * 0.08;
      }
      if (vitrineCrestGroup) {
        vitrineCrestGroup.rotation.y = elapsed * 0.58;
        vitrineCrestGroup.position.y = 0.78 + Math.sin(elapsed * 1.6) * 0.014;
      }

      // Gentle ambient drift for architectural dust motes
      dustPoints.rotation.y = elapsed * 0.015;

      const camT = smoothstep(0.04, 0.96, rawT);
      posCurve.getPoint(camT, _camPos);
      lookCurve.getPoint(camT, _lookAtPos);

      const dampAlpha = 1 - Math.exp(-7.2 * Math.max(0.016, delta));
      camera.position.lerp(_camPos, dampAlpha);
      camera.lookAt(_lookAtPos);

      let nextCaption = stageCaptionsList[0] || 'CRESCENT CLUB';
      if (rawT >= 0.2 && rawT < 0.4) {
        nextCaption = stageCaptionsList[1] || 'NOT MADE TO BLEND';
      } else if (rawT >= 0.4 && rawT < 0.72) {
        nextCaption = stageCaptionsList[2] || 'FLAGSHIP SHOWROOM';
      } else if (rawT >= 0.72) {
        nextCaption = stageCaptionsList[3] || 'ENTERING COLLECTION';
      }
      if (nextCaption !== lastCaption) {
        lastCaption = nextCaption;
        setStageCaption(nextCaption);
      }

      renderer.render(scene, camera);
      if (!ctxGuard.isContextAlive()) return;

      if (rawT >= 0.96 && !exitStartedRef.current) {
        beginExitToStore(560);
      }

      if (!exitStartedRef.current) {
        scheduleNext(tick);
      }
    };

    posCurve.getPoint(0, camera.position);
    lookCurve.getPoint(0, _lookAtPos);
    camera.lookAt(_lookAtPos);
    tick();

    return () => {
      disposed = true;
      window.cancelAnimationFrame(frameId);
      window.clearTimeout(frameId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
      window.visualViewport?.removeEventListener('resize', onResize);
      ctxGuard.detach();
      for (const d of stationDisposablesRef.current) {
        d.dispose();
      }
      stationDisposablesRef.current = [];
      for (const d of disposables) {
        d.dispose();
      }
      renderer.dispose();
      rendererRef.current = null;
      stationsGroupRef.current = null;
      concreteMatRef.current = null;
      steelMatRef.current = null;
      chromeMatRef.current = null;
      contactShadowMatRef.current = null;
      floorSpillMatRef.current = null;
      warmWashEmissiveMatRef.current = null;
      if (container) container.innerHTML = '';
    };
  }, [logoUrl, reducedMotion, beginExitToStore]);

  // Sync live Admin activeProducts into sleek minimalist architectural concrete & glass gallery totems
  useEffect(() => {
    const stationsGroup = stationsGroupRef.current;
    const renderer = rendererRef.current;
    const concreteMat = concreteMatRef.current;
    const steelMat = steelMatRef.current;
    const chromeMat = chromeMatRef.current;
    const contactShadowMat = contactShadowMatRef.current;
    const floorSpillMat = floorSpillMatRef.current;
    const warmWashMat = warmWashEmissiveMatRef.current;
    if (
      !stationsGroup ||
      !renderer ||
      !concreteMat ||
      !steelMat ||
      !chromeMat ||
      !contactShadowMat ||
      !warmWashMat
    ) {
      return;
    }

    let cancelled = false;

    while (stationsGroup.children.length > 0) {
      stationsGroup.remove(stationsGroup.children[0]);
    }
    for (const d of stationDisposablesRef.current) {
      d.dispose();
    }
    stationDisposablesRef.current = [];

    if (activeProducts.length === 0) return;

    const localDisposables: Array<{ dispose: () => void }> = [];
    const maxAnisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
    const texLoader = new THREE.TextureLoader();
    texLoader.setCrossOrigin('anonymous');

    // Monolithic Cast-Concrete Pedestal + Frameless Tempered Display Blade + Recessed Floor Glow
    const shadowPadGeo = new THREE.PlaneGeometry(1.48, 1.05);
    const stationSpillGeo = new THREE.PlaneGeometry(2.05, 1.85);
    const baseKickGeo = new THREE.BoxGeometry(0.96, 0.04, 0.62);
    const pedestalBodyGeo = new THREE.BoxGeometry(1.04, 0.56, 0.68);
    const collarGeo = new THREE.BoxGeometry(1.08, 0.025, 0.72);
    const spineRailGeo = new THREE.BoxGeometry(0.028, 1.24, 0.032);
    const panelBackingGeo = new THREE.BoxGeometry(0.92, 1.16, 0.024);
    const artPlaneGeo = new THREE.PlaneGeometry(0.88, 1.1);
    const topLightStripGeo = new THREE.BoxGeometry(0.86, 0.012, 0.016);
    const plaqueGeo = new THREE.PlaneGeometry(0.88, 0.21);
    localDisposables.push(
      shadowPadGeo,
      stationSpillGeo,
      baseKickGeo,
      pedestalBodyGeo,
      collarGeo,
      spineRailGeo,
      panelBackingGeo,
      artPlaneGeo,
      topLightStripGeo,
      plaqueGeo
    );

    activeProducts.slice(0, 10).forEach((product, idx) => {
      const pose = getShowroomStationPose(idx);
      const station = new THREE.Group();
      station.position.set(pose.x, pose.y, pose.z);
      station.rotation.y = pose.rotY;

      const shadowPad = new THREE.Mesh(shadowPadGeo, contactShadowMat);
      shadowPad.rotation.x = -Math.PI / 2;
      shadowPad.position.y = 0.004;
      station.add(shadowPad);

      if (floorSpillMat) {
        const spillPool = new THREE.Mesh(stationSpillGeo, floorSpillMat);
        spillPool.rotation.x = -Math.PI / 2;
        spillPool.position.set(0, 0.003, 0.16);
        station.add(spillPool);
      }

      // Recessed shadow base + monolithic poured concrete pedestal
      const kick = new THREE.Mesh(baseKickGeo, steelMat);
      kick.position.y = 0.02;
      station.add(kick);

      const pedestal = new THREE.Mesh(pedestalBodyGeo, concreteMat);
      pedestal.position.y = 0.32;
      pedestal.castShadow = true;
      pedestal.receiveShadow = true;
      station.add(pedestal);

      const collar = new THREE.Mesh(collarGeo, steelMat);
      collar.position.y = 0.612;
      collar.receiveShadow = true;
      station.add(collar);

      // Slim vertical stainless uprights + floating frameless display blade
      for (const xRail of [-0.47, 0.47]) {
        const rail = new THREE.Mesh(spineRailGeo, chromeMat);
        rail.position.set(xRail, 1.24, -0.02);
        rail.castShadow = true;
        station.add(rail);
      }

      const panelBack = new THREE.Mesh(panelBackingGeo, steelMat);
      panelBack.position.set(0, 1.24, -0.02);
      panelBack.castShadow = true;
      station.add(panelBack);

      const topCove = new THREE.Mesh(topLightStripGeo, warmWashMat);
      topCove.position.set(0, 1.83, 0.005);
      station.add(topCove);

      const fallbackTex = createFallbackProductArtworkTexture(product, maxAnisotropy);
      localDisposables.push(fallbackTex);

      const artMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: fallbackTex,
        roughness: 0.32,
        metalness: 0.04,
      });
      localDisposables.push(artMat);

      const artMesh = new THREE.Mesh(artPlaneGeo, artMat);
      artMesh.position.set(0, 1.24, -0.005);
      station.add(artMesh);

      const preferredUrl = resolveStorefrontProductImage(product.imageUrl);
      const applyTexture = (loadedTex: THREE.Texture) => {
        if (cancelled) {
          loadedTex.dispose();
          return;
        }
        loadedTex.colorSpace = THREE.SRGBColorSpace;
        loadedTex.anisotropy = maxAnisotropy;
        loadedTex.needsUpdate = true;
        artMat.map = loadedTex;
        artMat.needsUpdate = true;
        localDisposables.push(loadedTex);
      };

      if (preferredUrl) {
        texLoader.load(
          preferredUrl,
          applyTexture,
          undefined,
          () => {
            if (product.imageUrl && product.imageUrl !== preferredUrl) {
              texLoader.load(product.imageUrl, applyTexture, undefined, () => {});
            }
          }
        );
      }

      // Integrated flush nameplate inlaid onto front fascia of concrete plinth
      const priceText = formatMoneyInRegion(
        getEffectivePrice(product),
        currency,
        activeFooterRegion
      );
      const plaqueTex = createProductPlaqueTexture(product, priceText, maxAnisotropy);
      const plaqueMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: plaqueTex,
        roughness: 0.32,
        metalness: 0.14,
      });
      localDisposables.push(plaqueTex, plaqueMat);

      const plaqueMesh = new THREE.Mesh(plaqueGeo, plaqueMat);
      plaqueMesh.position.set(0, 0.36, 0.345);
      station.add(plaqueMesh);

      stationsGroup.add(station);
    });

    stationDisposablesRef.current = localDisposables;

    return () => {
      cancelled = true;
    };
  }, [activeProducts, activeFooterRegion, currency]);

  const exitVeil = (
    <div
      aria-hidden="true"
      className={`pointer-events-none fixed inset-0 z-50 bg-[#050508] flex items-center justify-center transition-opacity duration-500 ease-in-out ${
        !sceneEntered || transitioningOut ? 'opacity-100' : 'opacity-0'
      }`}
    >
      {transitioningOut && (
        <div className="text-center space-y-3 px-6">
          <img
            src={logoUrl}
            alt={state.settings.brandName || 'CRESCENT CLUB®'}
            className="h-10 w-auto mx-auto object-contain brightness-0 invert opacity-90"
          />
          <p className="text-[10px] uppercase tracking-[0.3em] text-[#A3A3AF]">
            ENTERING COLLECTION
          </p>
        </div>
      )}
    </div>
  );

  // Reduced-motion or WebGL-unavailable luxury entrance
  if (reducedMotion || webglUnavailable) {
    return (
      <div className="relative min-h-[100dvh] w-full crescent-industrial-pattern crescent-camo-pattern text-white flex flex-col justify-between p-6 sm:p-10">
        <div className="flex items-center justify-between">
          <img
            src={logoUrl}
            alt={state.settings.brandName || 'CRESCENT CLUB®'}
            width={160}
            height={36}
            decoding="async"
            className="h-9 w-auto object-contain brightness-0 invert"
          />
          <button
            type="button"
            onClick={() => beginExitToStore(280)}
            className="inline-flex items-center gap-2 border border-white/25 bg-black/70 hover:border-white hover:bg-white hover:text-black px-4 py-2 text-[10px] font-semibold uppercase tracking-[0.2em] text-white transition-colors cursor-pointer"
          >
            <span>{b3d.skipButtonText || 'Skip Intro'}</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="my-auto mx-auto text-center space-y-5 max-w-lg py-12">
          <img
            src={logoUrl}
            alt={state.settings.brandName || 'CRESCENT CLUB®'}
            width={360}
            height={96}
            fetchPriority="high"
            decoding="sync"
            className="h-20 sm:h-24 w-auto mx-auto object-contain brightness-0 invert"
          />
          <p className="text-[11px] uppercase tracking-[0.34em] text-[#B5B5C0]">
            {state.settings.brandTagline || 'NOT MADE TO BLEND.'}
          </p>
          <div className="pt-2">
            <button
              type="button"
              onClick={() => beginExitToStore(280)}
              className="inline-flex items-center gap-2.5 bg-white text-black hover:bg-[#E5E5E5] px-7 py-3 text-[11px] font-semibold uppercase tracking-[0.22em] transition-colors cursor-pointer"
            >
              <span>ENTER STORE</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div />
        {exitVeil}
      </div>
    );
  }

  return (
    <div className="relative w-full h-[100dvh] overflow-hidden bg-[#050508] text-white select-none">
      {/* Camera-Locked Architectural WebGL Showroom */}
      <div ref={mountRef} className="pointer-events-none absolute inset-0 w-full h-full" />

      {/* Minimal Top Luxury Crest */}
      <header className="pointer-events-none absolute top-0 inset-x-0 z-10 flex items-center justify-center px-6 py-6">
        <img
          src={logoUrl}
          alt={state.settings.brandName || 'CRESCENT CLUB®'}
          width={180}
          height={40}
          decoding="async"
          className="h-8 sm:h-10 w-auto object-contain brightness-0 invert opacity-90"
        />
      </header>

      {/* Subtle Bottom Commercial Caption & Skip Intro Button */}
      <div className="pointer-events-none absolute bottom-6 sm:bottom-8 inset-x-0 z-10 flex flex-col items-center gap-3 px-6">
        <p className="text-[10px] uppercase tracking-[0.34em] text-white/75 text-center">
          {stageCaption}
        </p>
        <button
          type="button"
          onClick={() => beginExitToStore(320)}
          className="pointer-events-auto inline-flex items-center gap-2 border border-white/25 bg-[#07070B]/88 hover:border-white hover:bg-white hover:text-black px-5 py-2 text-[10px] font-semibold uppercase tracking-[0.24em] text-white transition-colors cursor-pointer"
        >
          <span>{b3d.skipButtonText || 'Skip Intro'}</span>
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
      </div>

      {exitVeil}
    </div>
  );
}

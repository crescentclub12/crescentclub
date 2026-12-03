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
import { useClub } from '../lib/authContext.tsx';
import { isReducedMotionPreferred } from '../lib/introSession.ts';
import {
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
    vGrad.addColorStop(0, 'rgba(255, 242, 222, 0.24)');
    vGrad.addColorStop(0.55, 'rgba(244, 232, 212, 0.08)');
    vGrad.addColorStop(1, 'rgba(244, 232, 212, 0)');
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
    depth: 0.09,
    bevelEnabled: true,
    bevelSegments: 4,
    steps: 2,
    bevelSize: 0.026,
    bevelThickness: 0.032,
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
  return new THREE.TubeGeometry(curve, 12, 0.058, 12, false);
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

  const railWidth = 3.15;
  const railHeight = 1.76;

  const shadowPlaneGeo = new THREE.PlaneGeometry(3.8, 1.45);
  disposables.push(shadowPlaneGeo);
  const shadowDecal = new THREE.Mesh(shadowPlaneGeo, contactShadowMat);
  shadowDecal.rotation.x = -Math.PI / 2;
  shadowDecal.position.set(0, 0.004, 0);
  group.add(shadowDecal);

  const plateGeo = new THREE.BoxGeometry(0.32, 0.032, 0.56);
  const collarGeo = new THREE.CylinderGeometry(0.044, 0.05, 0.07, 16);
  const legGeo = new THREE.CylinderGeometry(0.023, 0.026, railHeight, 16);
  const barGeo = new THREE.CylinderGeometry(0.021, 0.021, railWidth + 0.2, 16);
  const capGeo = new THREE.CylinderGeometry(0.034, 0.034, 0.03, 16);
  const lowerBarGeo = new THREE.BoxGeometry(railWidth, 0.026, 0.034);
  const footGeo = new THREE.CylinderGeometry(0.02, 0.022, 0.016, 12);
  disposables.push(plateGeo, collarGeo, legGeo, barGeo, capGeo, lowerBarGeo, footGeo);

  for (const side of [-1, 1]) {
    const x = side * (railWidth * 0.5);
    const plate = new THREE.Mesh(plateGeo, darkSteelMat);
    plate.position.set(x, 0.03, 0);
    plate.castShadow = true;
    plate.receiveShadow = true;
    group.add(plate);

    for (const zFoot of [-0.22, 0.22]) {
      const foot = new THREE.Mesh(footGeo, rackMat);
      foot.position.set(x, 0.008, zFoot);
      group.add(foot);
    }

    const collar = new THREE.Mesh(collarGeo, rackMat);
    collar.position.set(x, 0.068, 0);
    collar.castShadow = true;
    group.add(collar);

    const upright = new THREE.Mesh(legGeo, rackMat);
    upright.position.set(x, railHeight * 0.5 + 0.02, 0);
    upright.castShadow = true;
    group.add(upright);

    const cap = new THREE.Mesh(capGeo, rackMat);
    cap.rotation.z = Math.PI / 2;
    cap.position.set(x + side * 0.11, railHeight, 0);
    group.add(cap);
  }

  const topRail = new THREE.Mesh(barGeo, rackMat);
  topRail.rotation.z = Math.PI / 2;
  topRail.position.set(0, railHeight, 0);
  topRail.castShadow = true;
  group.add(topRail);

  const bottomBrace = new THREE.Mesh(lowerBarGeo, darkSteelMat);
  bottomBrace.position.set(0, 0.16, 0);
  bottomBrace.castShadow = true;
  group.add(bottomBrace);

  const hangerHookGeo = new THREE.TorusGeometry(0.028, 0.006, 10, 18, Math.PI * 1.42);
  const hangerCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.22, -0.095, 0),
    new THREE.Vector3(-0.11, -0.055, 0),
    new THREE.Vector3(0, -0.042, 0),
    new THREE.Vector3(0.11, -0.055, 0),
    new THREE.Vector3(0.22, -0.095, 0),
  ]);
  const hangerShoulderGeo = new THREE.TubeGeometry(hangerCurve, 14, 0.009, 8, false);
  const torsoGeo = createTailoredTorsoGeometry();
  const sleeveGeo = createTailoredSleeveGeometry();
  const collarRingGeo = new THREE.TorusGeometry(0.096, 0.022, 10, 20);
  const hoodGeo = new THREE.CylinderGeometry(0.11, 0.145, 0.165, 18, 1, false);
  const hemGeo = new THREE.CylinderGeometry(0.215, 0.21, 0.068, 16, 1, false);
  hemGeo.scale(1, 1, 0.36);
  const cuffGeo = new THREE.CylinderGeometry(0.052, 0.048, 0.052, 14);
  const drawCordGeo = new THREE.CylinderGeometry(0.004, 0.004, 0.15, 8);
  const agletGeo = new THREE.CylinderGeometry(0.0055, 0.0055, 0.02, 8);
  disposables.push(
    hangerHookGeo,
    hangerShoulderGeo,
    torsoGeo,
    sleeveGeo,
    collarRingGeo,
    hoodGeo,
    hemGeo,
    cuffGeo,
    drawCordGeo,
    agletGeo
  );

  const count = garmentColors.length;
  for (let i = 0; i < count; i++) {
    const x = -((count - 1) * 0.52) * 0.5 + i * 0.52;
    const itemGroup = new THREE.Group();
    itemGroup.position.set(x, railHeight, 0);
    itemGroup.rotation.y = (i % 2 === 0 ? 1 : -1) * 0.07 + Math.PI * 0.5;

    const hook = new THREE.Mesh(hangerHookGeo, hangerMat);
    hook.position.set(0, 0.012, 0);
    itemGroup.add(hook);

    const shoulder = new THREE.Mesh(hangerShoulderGeo, hangerMat);
    itemGroup.add(shoulder);

    const isCamo = i === 1 && camoTex !== null;
    const isLightFleece = garmentColors[i] > 0x909090;
    const fabricMat = new THREE.MeshPhysicalMaterial({
      color: garmentColors[i],
      map: isCamo ? camoTex : null,
      bumpMap: weaveTextures.bumpMap,
      bumpScale: isCamo ? 0.012 : 0.016,
      roughnessMap: weaveTextures.roughnessMap,
      roughness: isLightFleece ? 0.84 : 0.88,
      metalness: 0.02,
      sheen: 0.72,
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
    leftSleeve.position.set(-0.245, -0.37, 0);
    leftSleeve.rotation.z = 0.14;
    leftSleeve.castShadow = true;
    itemGroup.add(leftSleeve);

    const rightSleeve = new THREE.Mesh(sleeveGeo, fabricMat);
    rightSleeve.scale.x = -1;
    rightSleeve.position.set(0.245, -0.37, 0);
    rightSleeve.rotation.z = -0.14;
    rightSleeve.castShadow = true;
    itemGroup.add(rightSleeve);

    const leftCuff = new THREE.Mesh(cuffGeo, ribMat);
    leftCuff.position.set(-0.285, -0.635, 0.008);
    leftCuff.rotation.z = 0.14;
    itemGroup.add(leftCuff);

    const rightCuff = new THREE.Mesh(cuffGeo, ribMat);
    rightCuff.position.set(0.285, -0.635, 0.008);
    rightCuff.rotation.z = -0.14;
    itemGroup.add(rightCuff);

    if (i % 2 === 0) {
      const hood = new THREE.Mesh(hoodGeo, fabricMat);
      hood.position.set(0, -0.06, -0.036);
      hood.rotation.x = 0.16;
      hood.castShadow = true;
      itemGroup.add(hood);

      for (const xCord of [-0.036, 0.036]) {
        const cord = new THREE.Mesh(drawCordGeo, ribMat);
        cord.position.set(xCord, -0.21, 0.072);
        cord.rotation.z = xCord < 0 ? 0.04 : -0.04;
        itemGroup.add(cord);

        const aglet = new THREE.Mesh(agletGeo, hangerMat);
        aglet.position.set(xCord * 1.06, -0.292, 0.072);
        itemGroup.add(aglet);
      }
    }

    const hem = new THREE.Mesh(hemGeo, ribMat);
    hem.position.set(0, -0.805, 0);
    itemGroup.add(hem);

    group.add(itemGroup);
  }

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
    const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
    grad.addColorStop(0, '#111116');
    grad.addColorStop(1, '#060609');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.strokeStyle = 'rgba(255,255,255,0.14)';
    ctx.lineWidth = 2;
    ctx.strokeRect(20, 20, canvas.width - 40, canvas.height - 40);

    ctx.fillStyle = 'rgba(255,255,255,0.1)';
    ctx.beginPath();
    ctx.arc(256, 260, 86, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#09090D';
    ctx.beginPath();
    ctx.arc(286, 245, 74, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#888892';
    ctx.font = '600 18px sans-serif';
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
  canvas.height = 176;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#08080C';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.strokeStyle = '#2B2B35';
    ctx.lineWidth = 3;
    ctx.strokeRect(6, 6, canvas.width - 12, canvas.height - 12);

    ctx.fillStyle = product.stock <= 0 ? '#9CA3AF' : '#A8A8B3';
    ctx.font = '600 18px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(normalizeProductCategory(product.category, product.title), canvas.width / 2, 42);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 26px sans-serif';
    const truncatedTitle =
      product.title.length > 26 ? `${product.title.slice(0, 25)}…` : product.title;
    ctx.fillText(truncatedTitle, canvas.width / 2, 92);

    ctx.fillStyle = '#D4D4DC';
    ctx.font = '600 24px sans-serif';
    ctx.fillText(priceText, canvas.width / 2, 138);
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
    { x: -2.35, y: 0, z: 2.8, rotY: 0.52 },
    { x: 2.35, y: 0, z: 2.8, rotY: -0.52 },
    { x: -2.35, y: 0, z: 0.75, rotY: 0.44 },
    { x: 2.35, y: 0, z: 0.75, rotY: -0.44 },
    { x: -2.35, y: 0, z: -1.35, rotY: 0.36 },
    { x: 2.35, y: 0, z: -1.35, rotY: -0.36 },
    { x: -2.35, y: 0, z: -3.35, rotY: 0.28 },
    { x: 2.35, y: 0, z: -3.35, rotY: -0.28 },
    { x: -2.05, y: 0, z: -5.15, rotY: 0.16 },
    { x: 2.05, y: 0, z: -5.15, rotY: -0.16 },
  ];

  if (index < curatedSlots.length) {
    return curatedSlots[index];
  }

  const extraIdx = index - curatedSlots.length;
  const side = extraIdx % 2 === 0 ? -1 : 1;
  const row = Math.floor(extraIdx / 2);
  return {
    x: side * (1.25 + (row % 3) * 1.45),
    y: 0,
    z: -5.85 + Math.floor(row / 3) * 1.7,
    rotY: side * 0.22,
  };
}

interface Boutique3DProps {
  onEnterStore: () => void;
}

export function Boutique3D({ onEnterStore }: Boutique3DProps) {
  const { state, activeFooterRegion } = useClub();

  const mountRef = useRef<HTMLDivElement | null>(null);
  const onEnterStoreRef = useRef(onEnterStore);
  const exitStartedRef = useRef(false);
  const exitTimerRef = useRef<number | null>(null);

  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const stationsGroupRef = useRef<THREE.Group | null>(null);
  const stationDisposablesRef = useRef<Array<{ dispose: () => void }>>([]);
  const plinthMatRef = useRef<THREE.Material | null>(null);
  const steelMatRef = useRef<THREE.Material | null>(null);
  const chromeMatRef = useRef<THREE.Material | null>(null);
  const contactShadowMatRef = useRef<THREE.Material | null>(null);
  const floorSpillMatRef = useRef<THREE.Material | null>(null);
  const warmWashEmissiveMatRef = useRef<THREE.Material | null>(null);

  const [reducedMotion] = useState(() => isReducedMotionPreferred());
  const [stageCaption, setStageCaption] = useState('CRESCENT CLUB');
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

  const beginExitToStore = useCallback((durationMs = 520) => {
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

  // Reduced-motion mode: concise atmospheric brand reveal without camera flight
  useEffect(() => {
    if (!reducedMotion) return;
    const t = window.setTimeout(() => {
      beginExitToStore(480);
    }, 1450);
    return () => window.clearTimeout(t);
  }, [reducedMotion, beginExitToStore]);

  // Automated 5-stage luxury boutique cinema (zero manual camera controls)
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

    renderer.setSize(width, height);
    renderer.setPixelRatio(
      isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, isMobileViewport ? 1.5 : 2)
    );
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.18;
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
    scene.fog = new THREE.FogExp2(0x050508, 0.024);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    scene.environmentIntensity = 0.88;
    roomEnv.dispose();
    pmrem.dispose();
    disposables.push(envTarget);

    const aspect = width / height;
    const camera = new THREE.PerspectiveCamera(aspect < 0.85 ? 56 : 46, aspect, 0.1, 65);

    const wallCamo = createBlackCamoTextures(renderer, 3.2, 1.4, 7731);
    const facadeCamo = createBlackCamoTextures(renderer, 2.4, 1.3, 5511);
    const pillarCamo = createBlackCamoTextures(renderer, 1, 2, 3319);
    const floorTex = createBoutiqueFloorTextures(renderer, 5, 8);
    const garmentWeave = createGarmentWeaveTextures(renderer, 6, 8);
    const contactShadowTex = createContactShadowTexture();
    const floorSpillTex = createFloorLightSpillTexture();
    const beamTex = createVolumetricBeamTexture();
    disposables.push(
      wallCamo,
      facadeCamo,
      pillarCamo,
      floorTex,
      garmentWeave,
      contactShadowTex,
      floorSpillTex,
      beamTex
    );

    const camoWallMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: wallCamo.map,
      roughnessMap: wallCamo.roughnessMap,
      bumpMap: wallCamo.bumpMap,
      bumpScale: 0.032,
      roughness: 0.88,
      metalness: 0.06,
    });
    const facadeCamoMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: facadeCamo.map,
      roughnessMap: facadeCamo.roughnessMap,
      bumpMap: facadeCamo.bumpMap,
      bumpScale: 0.028,
      roughness: 0.82,
      metalness: 0.1,
    });
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: floorTex.map,
      roughnessMap: floorTex.roughnessMap,
      bumpMap: floorTex.bumpMap,
      bumpScale: 0.018,
      roughness: 0.36,
      metalness: 0.18,
      envMapIntensity: 0.95,
    });
    const steelMat = new THREE.MeshPhysicalMaterial({
      color: 0x15161b,
      metalness: 0.88,
      roughness: 0.32,
      clearcoat: 0.18,
      clearcoatRoughness: 0.32,
    });
    const darkAnodizedMat = new THREE.MeshPhysicalMaterial({
      color: 0x0b0c10,
      metalness: 0.78,
      roughness: 0.44,
    });
    const doorGlassMat = new THREE.MeshPhysicalMaterial({
      color: 0x161920,
      metalness: isSoftwareGl ? 0.25 : 0.04,
      roughness: 0.08,
      transmission: isSoftwareGl ? 0 : 0.74,
      ior: 1.52,
      thickness: 0.08,
      transparent: true,
      opacity: isSoftwareGl ? 0.46 : 1.0,
      clearcoat: 0.95,
      clearcoatRoughness: 0.06,
      envMapIntensity: 1.35,
      depthWrite: false,
    });
    const vitrineGlassMat = new THREE.MeshPhysicalMaterial({
      color: 0xeaf0f8,
      metalness: 0.02,
      roughness: 0.05,
      transmission: isSoftwareGl ? 0 : 0.88,
      ior: 1.5,
      thickness: 0.04,
      transparent: true,
      opacity: isSoftwareGl ? 0.26 : 1.0,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      depthWrite: false,
    });
    const chromeMat = new THREE.MeshPhysicalMaterial({
      color: 0xdce0e8,
      metalness: 0.96,
      roughness: 0.14,
      anisotropy: 0.75,
      clearcoat: 0.45,
      clearcoatRoughness: 0.12,
      envMapIntensity: 1.5,
    });
    const plinthCamoMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: pillarCamo.map,
      roughnessMap: pillarCamo.roughnessMap,
      bumpMap: pillarCamo.bumpMap,
      bumpScale: 0.02,
      roughness: 0.62,
      metalness: 0.12,
    });
    const stripEmissiveMat = new THREE.MeshStandardMaterial({
      color: 0xf6efe4,
      emissive: 0xf7ecd8,
      emissiveIntensity: 1.45,
      roughness: 0.25,
    });
    const galleryBarLightMat = new THREE.MeshStandardMaterial({
      color: 0xfff4e4,
      emissive: 0xffe8c7,
      emissiveIntensity: 1.35,
      roughness: 0.2,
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
      opacity: 0.28,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    disposables.push(
      camoWallMat,
      facadeCamoMat,
      floorMat,
      steelMat,
      darkAnodizedMat,
      doorGlassMat,
      vitrineGlassMat,
      chromeMat,
      plinthCamoMat,
      stripEmissiveMat,
      galleryBarLightMat,
      contactShadowMat,
      floorSpillMat,
      volumetricMat
    );

    plinthMatRef.current = plinthCamoMat;
    steelMatRef.current = steelMat;
    chromeMatRef.current = chromeMat;
    contactShadowMatRef.current = contactShadowMat;
    floorSpillMatRef.current = floorSpillMat;
    warmWashEmissiveMatRef.current = galleryBarLightMat;

    // Floor, Promenade Chrome Inlays & Light Pools
    const floorGeo = new THREE.PlaneGeometry(14, 24);
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, 0, 2.5);
    floor.receiveShadow = true;
    scene.add(floor);
    disposables.push(floorGeo);

    const inlayRailGeo = new THREE.BoxGeometry(0.022, 0.004, 13.6);
    const spillPoolGeo = new THREE.PlaneGeometry(3.8, 3.8);
    disposables.push(inlayRailGeo, spillPoolGeo);
    for (const xInlay of [-1.42, 1.42]) {
      const inlay = new THREE.Mesh(inlayRailGeo, chromeMat);
      inlay.position.set(xInlay, 0.002, -0.4);
      inlay.receiveShadow = true;
      scene.add(inlay);
    }
    for (const zSpill of [-2.6, 0.2, 3.1, 7.6]) {
      const spill = new THREE.Mesh(spillPoolGeo, floorSpillMat);
      spill.rotation.x = -Math.PI / 2;
      spill.position.set(0, 0.003, zSpill);
      scene.add(spill);
    }

    const ceilingGeo = new THREE.PlaneGeometry(14, 24);
    const ceiling = new THREE.Mesh(ceilingGeo, darkAnodizedMat);
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.set(0, 5.2, 2.5);
    scene.add(ceiling);
    disposables.push(ceilingGeo);

    // Architectural Camo Relief Walls & Baseboard Reveals
    const backWallGeo = new THREE.PlaneGeometry(13, 5.4);
    const backWall = new THREE.Mesh(backWallGeo, camoWallMat);
    backWall.position.set(0, 2.6, -7.5);
    backWall.receiveShadow = true;
    scene.add(backWall);
    disposables.push(backWallGeo);

    const sideWallGeo = new THREE.PlaneGeometry(22, 5.4);
    const leftWall = new THREE.Mesh(sideWallGeo, camoWallMat);
    leftWall.rotation.y = Math.PI / 2;
    leftWall.position.set(-6.0, 2.6, 2.5);
    leftWall.receiveShadow = true;
    scene.add(leftWall);

    const rightWall = new THREE.Mesh(sideWallGeo, camoWallMat);
    rightWall.rotation.y = -Math.PI / 2;
    rightWall.position.set(6.0, 2.6, 2.5);
    rightWall.receiveShadow = true;
    scene.add(rightWall);
    disposables.push(sideWallGeo);

    const backSkirtGeo = new THREE.BoxGeometry(12.2, 0.14, 0.08);
    const sideSkirtGeo = new THREE.BoxGeometry(0.08, 0.14, 20.5);
    const wallRibGeo = new THREE.BoxGeometry(0.07, 4.95, 0.09);
    disposables.push(backSkirtGeo, sideSkirtGeo, wallRibGeo);

    const backSkirt = new THREE.Mesh(backSkirtGeo, darkAnodizedMat);
    backSkirt.position.set(0, 0.07, -7.46);
    scene.add(backSkirt);

    for (const sideX of [-5.96, 5.96]) {
      const skirt = new THREE.Mesh(sideSkirtGeo, darkAnodizedMat);
      skirt.position.set(sideX, 0.07, 2.6);
      scene.add(skirt);
    }

    for (const zBay of [-6.3, -3.5, -2.9, 3.8, 4.4]) {
      for (const sideX of [-5.95, 5.95]) {
        const rib = new THREE.Mesh(wallRibGeo, darkAnodizedMat);
        rib.position.set(sideX, 2.62, zBay);
        rib.castShadow = true;
        scene.add(rib);
      }
    }

    // Entrance Partition Wall + Smoked Architectural Sidelights + Brushed Chrome Threshold Sill
    const portalOuterGeo = new THREE.BoxGeometry(3.45, 5.2, 0.34);
    const portalHeaderGeo = new THREE.BoxGeometry(5.1, 1.9, 0.34);
    const sidelightGlassGeo = new THREE.BoxGeometry(0.68, 3.22, 0.045);
    const mullionVGeo = new THREE.BoxGeometry(0.055, 3.3, 0.38);
    const doorFramePostGeo = new THREE.BoxGeometry(0.15, 3.38, 0.44);
    const doorFrameLintelGeo = new THREE.BoxGeometry(5.18, 0.16, 0.46);
    const sillPlateGeo = new THREE.BoxGeometry(5.05, 0.014, 0.48);
    disposables.push(
      portalOuterGeo,
      portalHeaderGeo,
      sidelightGlassGeo,
      mullionVGeo,
      doorFramePostGeo,
      doorFrameLintelGeo,
      sillPlateGeo
    );

    const leftPortalWall = new THREE.Mesh(portalOuterGeo, facadeCamoMat);
    leftPortalWall.position.set(-4.275, 2.6, 6.2);
    leftPortalWall.castShadow = true;
    leftPortalWall.receiveShadow = true;
    scene.add(leftPortalWall);

    const rightPortalWall = new THREE.Mesh(portalOuterGeo, facadeCamoMat);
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

    const headerPortalWall = new THREE.Mesh(portalHeaderGeo, facadeCamoMat);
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
    thresholdSill.position.set(0, 0.007, 6.2);
    thresholdSill.receiveShadow = true;
    scene.add(thresholdSill);

    // Animated Smoked-Glass Flagship Entrance Doors
    const doorLeafGeo = new THREE.BoxGeometry(1.62, 3.24, 0.045);
    const doorRailGeo = new THREE.BoxGeometry(1.64, 0.11, 0.085);
    const patchShoeGeo = new THREE.BoxGeometry(0.18, 0.13, 0.095);
    const doorHandleGeo = new THREE.CylinderGeometry(0.018, 0.018, 0.84, 16);
    const handleStandoffGeo = new THREE.CylinderGeometry(0.012, 0.012, 0.08, 12);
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
      topRail.position.set(centerX, 3.19, 0);
      pivot.add(topRail);

      const botRail = new THREE.Mesh(doorRailGeo, steelMat);
      botRail.position.set(centerX, 0.065, 0);
      pivot.add(botRail);

      for (const yPatch of [0.09, 3.16]) {
        const patch = new THREE.Mesh(patchShoeGeo, chromeMat);
        patch.position.set(dir < 0 ? 0.12 : -0.12, yPatch, 0);
        pivot.add(patch);
      }

      const handleX = dir < 0 ? 1.48 : -1.48;
      for (const zSide of [-0.055, 0.055]) {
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

    // Flanged Steel H-Columns, Coffered Overhead Trusses, Warm Cove Channels & Track Spotlights
    const colWebGeo = new THREE.BoxGeometry(0.14, 5.2, 0.28);
    const colFlangeGeo = new THREE.BoxGeometry(0.32, 5.2, 0.06);
    const colBaseGeo = new THREE.BoxGeometry(0.42, 0.06, 0.44);
    const beamGeo = new THREE.BoxGeometry(12.2, 0.26, 0.3);
    const diffuserHousingGeo = new THREE.BoxGeometry(9.66, 0.06, 0.12);
    const railStripGeo = new THREE.BoxGeometry(9.5, 0.024, 0.065);
    const trackBarGeo = new THREE.BoxGeometry(7.8, 0.035, 0.045);
    const trackHeadGeo = new THREE.CylinderGeometry(0.052, 0.064, 0.16, 14);
    const trackLensGeo = new THREE.CircleGeometry(0.046, 14);
    disposables.push(
      colWebGeo,
      colFlangeGeo,
      colBaseGeo,
      beamGeo,
      diffuserHousingGeo,
      railStripGeo,
      trackBarGeo,
      trackHeadGeo,
      trackLensGeo
    );

    for (const zPos of [-5.2, -1.2, 2.8, 8.2]) {
      for (const xPos of [-5.84, 5.84]) {
        const colGroup = new THREE.Group();
        colGroup.position.set(xPos, 0, zPos);

        const basePl = new THREE.Mesh(colBaseGeo, darkAnodizedMat);
        basePl.position.y = 0.03;
        colGroup.add(basePl);

        const web = new THREE.Mesh(colWebGeo, steelMat);
        web.position.y = 2.6;
        web.castShadow = true;
        colGroup.add(web);

        for (const zF of [-0.14, 0.14]) {
          const flange = new THREE.Mesh(colFlangeGeo, steelMat);
          flange.position.set(0, 2.6, zF);
          flange.castShadow = true;
          flange.receiveShadow = true;
          colGroup.add(flange);
        }
        scene.add(colGroup);
      }

      const beam = new THREE.Mesh(beamGeo, steelMat);
      beam.position.set(0, 4.95, zPos);
      beam.castShadow = true;
      scene.add(beam);

      const housing = new THREE.Mesh(diffuserHousingGeo, darkAnodizedMat);
      housing.position.set(0, 4.82, zPos);
      scene.add(housing);

      const glowStrip = new THREE.Mesh(railStripGeo, stripEmissiveMat);
      glowStrip.position.set(0, 4.795, zPos);
      scene.add(glowStrip);
    }

    for (const zTrack of [-3.4, -0.4, 2.6]) {
      const trackBar = new THREE.Mesh(trackBarGeo, darkAnodizedMat);
      trackBar.position.set(0, 4.88, zTrack);
      scene.add(trackBar);

      for (const xCan of [-2.4, 0, 2.4]) {
        const canGroup = new THREE.Group();
        canGroup.position.set(xCan, 4.78, zTrack);
        canGroup.rotation.x = zTrack < 0 ? 0.35 : -0.35;
        canGroup.rotation.z = xCan < 0 ? -0.18 : xCan > 0 ? 0.18 : 0;

        const canBody = new THREE.Mesh(trackHeadGeo, darkAnodizedMat);
        canGroup.add(canBody);

        const lens = new THREE.Mesh(trackLensGeo, galleryBarLightMat);
        lens.rotation.x = Math.PI / 2;
        lens.position.y = -0.082;
        canGroup.add(lens);
        scene.add(canGroup);
      }
    }

    // Subtle Volumetric Architectural Light Cones over Centerpiece & Entrance
    const beamConeGeo = new THREE.CylinderGeometry(0.18, 1.45, 4.2, 24, 1, true);
    disposables.push(beamConeGeo);
    for (const zCone of [-2.6, 6.4]) {
      const cone = new THREE.Mesh(beamConeGeo, volumetricMat);
      cone.position.set(0, 2.85, zCone);
      cone.renderOrder = 4;
      scene.add(cone);
    }

    // Recessed Monumental Feature Wall Panel Behind Rear 3D Logo
    const backingPanelGeo = new THREE.BoxGeometry(6.95, 3.1, 0.16);
    const backingMatteGeo = new THREE.BoxGeometry(6.72, 2.86, 0.04);
    const trimHGeo = new THREE.BoxGeometry(6.98, 0.028, 0.04);
    const trimVGeo = new THREE.BoxGeometry(0.028, 3.12, 0.04);
    disposables.push(backingPanelGeo, backingMatteGeo, trimHGeo, trimVGeo);

    const backingPanel = new THREE.Mesh(backingPanelGeo, darkAnodizedMat);
    backingPanel.position.set(0, 2.95, -7.42);
    backingPanel.receiveShadow = true;
    scene.add(backingPanel);

    const backingInner = new THREE.Mesh(backingMatteGeo, steelMat);
    backingInner.position.set(0, 2.95, -7.33);
    backingInner.receiveShadow = true;
    scene.add(backingInner);

    for (const yOff of [-1.54, 1.54]) {
      const t = new THREE.Mesh(trimHGeo, stripEmissiveMat);
      t.position.set(0, 2.95 + yOff, -7.36);
      scene.add(t);
    }
    for (const xOff of [-3.48, 3.48]) {
      const t = new THREE.Mesh(trimVGeo, stripEmissiveMat);
      t.position.set(xOff, 2.95, -7.36);
      scene.add(t);
    }

    // Honed Basalt Centerpiece Display Plinth + Framed Glass Vitrine (No primitive boxes or wireframe lines)
    const plinthGroup = new THREE.Group();
    plinthGroup.position.set(0, 0, -2.6);
    const plinthShadowGeo = new THREE.PlaneGeometry(3.45, 1.9);
    const plinthStepGeo = new THREE.BoxGeometry(2.96, 0.055, 1.4);
    const basePlinthGeo = new THREE.BoxGeometry(2.8, 0.4, 1.25);
    const topCapGeo = new THREE.BoxGeometry(2.86, 0.045, 1.31);
    const sculpturePedestalGeo = new THREE.CylinderGeometry(0.24, 0.27, 0.14, 24);
    const drapedRollGeo = new THREE.CylinderGeometry(0.11, 0.125, 0.56, 20);
    const vitrineCubeGeo = new THREE.BoxGeometry(0.68, 0.48, 0.56);
    const vitrinePostGeo = new THREE.CylinderGeometry(0.011, 0.011, 0.49, 12);
    const vitrineCapHGeo = new THREE.BoxGeometry(0.7, 0.018, 0.022);
    const vitrineCapSGeo = new THREE.BoxGeometry(0.022, 0.018, 0.58);
    disposables.push(
      plinthShadowGeo,
      plinthStepGeo,
      basePlinthGeo,
      topCapGeo,
      sculpturePedestalGeo,
      drapedRollGeo,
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
    plinthStep.position.y = 0.028;
    plinthStep.receiveShadow = true;
    plinthGroup.add(plinthStep);

    const basePlinth = new THREE.Mesh(basePlinthGeo, plinthCamoMat);
    basePlinth.position.y = 0.255;
    basePlinth.castShadow = true;
    basePlinth.receiveShadow = true;
    plinthGroup.add(basePlinth);

    const topCap = new THREE.Mesh(topCapGeo, steelMat);
    topCap.position.y = 0.478;
    topCap.receiveShadow = true;
    plinthGroup.add(topCap);

    // Fluted/cylindrical draped textile rolls flanking central vitrine
    const textileRollMat = new THREE.MeshPhysicalMaterial({
      color: 0x18191f,
      bumpMap: garmentWeave.bumpMap,
      bumpScale: 0.018,
      roughness: 0.88,
      sheen: 0.72,
      sheenRoughness: 0.68,
    });
    const ivoryRollMat = new THREE.MeshPhysicalMaterial({
      color: 0xd5d2cb,
      bumpMap: garmentWeave.bumpMap,
      bumpScale: 0.018,
      roughness: 0.82,
      sheen: 0.75,
      sheenRoughness: 0.65,
    });
    disposables.push(textileRollMat, ivoryRollMat);

    for (const xSide of [-0.92, 0.92]) {
      const rLower = new THREE.Mesh(drapedRollGeo, textileRollMat);
      rLower.rotation.z = Math.PI / 2;
      rLower.rotation.y = xSide < 0 ? 0.14 : -0.14;
      rLower.position.set(xSide, 0.6, 0);
      rLower.castShadow = true;
      plinthGroup.add(rLower);

      const rUpper = new THREE.Mesh(drapedRollGeo, xSide < 0 ? textileRollMat : ivoryRollMat);
      rUpper.rotation.z = Math.PI / 2;
      rUpper.rotation.y = xSide < 0 ? -0.18 : 0.18;
      rUpper.scale.set(0.84, 0.88, 0.84);
      rUpper.position.set(xSide, 0.75, 0.02);
      rUpper.castShadow = true;
      plinthGroup.add(rUpper);
    }

    const sculpturePedestal = new THREE.Mesh(sculpturePedestalGeo, chromeMat);
    sculpturePedestal.position.set(0, 0.56, 0);
    sculpturePedestal.castShadow = true;
    plinthGroup.add(sculpturePedestal);

    const vitrineGlass = new THREE.Mesh(vitrineCubeGeo, vitrineGlassMat);
    vitrineGlass.position.set(0, 0.74, 0);
    vitrineGlass.renderOrder = 3;
    plinthGroup.add(vitrineGlass);

    for (const px of [-0.34, 0.34]) {
      for (const pz of [-0.28, 0.28]) {
        const post = new THREE.Mesh(vitrinePostGeo, chromeMat);
        post.position.set(px, 0.74, pz);
        plinthGroup.add(post);
      }
    }
    for (const pz of [-0.28, 0.28]) {
      const topH = new THREE.Mesh(vitrineCapHGeo, chromeMat);
      topH.position.set(0, 0.985, pz);
      plinthGroup.add(topH);
    }
    for (const px of [-0.34, 0.34]) {
      const topS = new THREE.Mesh(vitrineCapSGeo, chromeMat);
      topS.position.set(px, 0.985, 0);
      plinthGroup.add(topS);
    }

    const toeKickFGeo = new THREE.BoxGeometry(2.74, 0.016, 0.016);
    const toeKickSGeo = new THREE.BoxGeometry(0.016, 0.016, 1.18);
    disposables.push(toeKickFGeo, toeKickSGeo);
    for (const zToe of [-0.61, 0.61]) {
      const rim = new THREE.Mesh(toeKickFGeo, galleryBarLightMat);
      rim.position.set(0, 0.052, zToe);
      plinthGroup.add(rim);
    }
    for (const xToe of [-1.39, 1.39]) {
      const rim = new THREE.Mesh(toeKickSGeo, galleryBarLightMat);
      rim.position.set(xToe, 0.052, 0);
      plinthGroup.add(rim);
    }
    scene.add(plinthGroup);

    // Sculptural Obsidian & Wool Boucle Boutique Bench on Promenade
    const benchGroup = new THREE.Group();
    benchGroup.position.set(0, 0, 0.28);
    const benchShadowGeo = new THREE.PlaneGeometry(2.15, 1.1);
    const benchCushionGeo = new THREE.BoxGeometry(1.78, 0.14, 0.64);
    const benchPlinthGeo = new THREE.BoxGeometry(1.84, 0.036, 0.68);
    const benchLegGeo = new THREE.BoxGeometry(0.055, 0.28, 0.56);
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
      leg.position.set(xLeg, 0.14, 0);
      leg.castShadow = true;
      benchGroup.add(leg);
    }
    const benchBase = new THREE.Mesh(benchPlinthGeo, darkAnodizedMat);
    benchBase.position.y = 0.295;
    benchBase.castShadow = true;
    benchGroup.add(benchBase);

    const benchCushion = new THREE.Mesh(benchCushionGeo, benchCushionMat);
    benchCushion.position.y = 0.382;
    benchCushion.castShadow = true;
    benchCushion.receiveShadow = true;
    benchGroup.add(benchCushion);
    scene.add(benchGroup);

    // Tailored Garment Racks
    const leftRack = buildGarmentRack(
      chromeMat,
      darkAnodizedMat,
      chromeMat,
      [0x121215, 0x222328, 0x0b0b0d, 0x2d2e33, 0x18191c],
      wallCamo.map,
      garmentWeave,
      contactShadowMat
    );
    leftRack.group.rotation.y = Math.PI / 2;
    leftRack.group.position.set(-4.35, 0, -0.8);
    scene.add(leftRack.group);
    disposables.push(...leftRack.disposables);

    const rightRack = buildGarmentRack(
      chromeMat,
      darkAnodizedMat,
      chromeMat,
      [0x1c1c20, 0x2a2b30, 0xd8d5cd, 0x111114, 0x24252a],
      wallCamo.map,
      garmentWeave,
      contactShadowMat
    );
    rightRack.group.rotation.y = -Math.PI / 2;
    rightRack.group.position.set(4.35, 0, -0.8);
    scene.add(rightRack.group);
    disposables.push(...rightRack.disposables);

    const stationsGroup = new THREE.Group();
    scene.add(stationsGroup);
    stationsGroupRef.current = stationsGroup;

    // Warm/Cool Architectural Lighting Rig
    const hemiLight = new THREE.HemisphereLight(0xd2dcff, 0x1a1714, 0.36);
    scene.add(hemiLight);

    const entranceSpot = new THREE.SpotLight(0xfff1dc, 6, 18, Math.PI / 3.4, 0.58, 1.2);
    entranceSpot.position.set(0, 4.75, 9.2);
    entranceSpot.target.position.set(0, 3.8, 6.2);
    scene.add(entranceSpot);
    scene.add(entranceSpot.target);

    const shadowMapDim = isMobileViewport ? 512 : 1024;
    const logoSpot = new THREE.SpotLight(0xfff1dc, 8, 22, Math.PI / 4, 0.48, 1.4);
    logoSpot.position.set(0, 4.75, -3.0);
    logoSpot.target.position.set(0, 2.9, -7.2);
    logoSpot.castShadow = !isSoftwareGl;
    logoSpot.shadow.mapSize.set(shadowMapDim, shadowMapDim);
    logoSpot.shadow.bias = -0.0005;
    logoSpot.shadow.normalBias = 0.02;
    scene.add(logoSpot);
    scene.add(logoSpot.target);

    const keyDir = new THREE.DirectionalLight(0xffe9cf, 0.45);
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

    const leftAccent = new THREE.PointLight(0xcdd9ff, 2, 14, 1.3);
    leftAccent.position.set(-3.1, 3.6, 0.5);
    scene.add(leftAccent);

    const rightAccent = new THREE.PointLight(0xffe6cc, 2, 14, 1.3);
    rightAccent.position.set(3.1, 3.6, 0.5);
    scene.add(rightAccent);

    if (!isSoftwareGl && !isMobileViewport) {
      RectAreaLightUniformsLib.init();
      const overheadSoftboxA = new THREE.RectAreaLight(0xfff4e6, 2.0, 7.2, 0.45);
      overheadSoftboxA.position.set(0, 4.76, -1.2);
      overheadSoftboxA.lookAt(0, 0, -1.2);
      scene.add(overheadSoftboxA);

      const overheadSoftboxB = new THREE.RectAreaLight(0xeef2ff, 1.6, 7.2, 0.45);
      overheadSoftboxB.position.set(0, 4.76, 2.8);
      overheadSoftboxB.lookAt(0, 0, 2.8);
      scene.add(overheadSoftboxB);

      disposables.push(overheadSoftboxA, overheadSoftboxB);
    }

    let vitrineCrestGroup: THREE.Group | null = null;

    Promise.all([
      buildCrescentLogo3D({ logoUrl, renderer, targetWidth: 2.55, depth: 0.14, finish: 'chrome', texW: 512, gridW: 112 }),
      buildCrescentLogo3D({ logoUrl, renderer, targetWidth: 4.9, depth: 0.24, finish: 'chrome', texW: 640, gridW: 132 }),
      buildCrescentLogo3D({ logoUrl, renderer, targetWidth: 1.45, depth: 0.08, finish: 'chrome', texW: 512, gridW: 96 }),
      buildCrescentLogo3D({ logoUrl, renderer, targetWidth: 0.48, depth: 0.05, finish: 'chrome', texW: 384, gridW: 72 }),
      buildCrescentLogo3D({ logoUrl, renderer, targetWidth: 2.1, depth: 0.1, finish: 'obsidian-silver', texW: 512, gridW: 108 }),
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
        entranceLogo.group.position.set(0, 4.18, 6.46);
        scene.add(entranceLogo.group);
        disposables.push(entranceLogo);

        mainWallLogo.group.position.set(0, 2.98, -7.14);
        scene.add(mainWallLogo.group);
        disposables.push(mainWallLogo);

        plinthLogo.group.position.set(0, 0.23, -1.92);
        scene.add(plinthLogo.group);
        disposables.push(plinthLogo);

        vitrineLogo.group.position.set(0, 0.77, -2.6);
        scene.add(vitrineLogo.group);
        vitrineCrestGroup = vitrineLogo.group;
        disposables.push(vitrineLogo);

        sideWallLogo.group.rotation.y = -Math.PI / 2;
        sideWallLogo.group.position.set(5.84, 2.95, 1.2);
        scene.add(sideWallLogo.group);
        disposables.push(sideWallLogo);

        const leftWallLogoGroup = sideWallLogo.group.clone();
        leftWallLogoGroup.rotation.y = Math.PI / 2;
        leftWallLogoGroup.position.set(-5.84, 2.95, 1.2);
        scene.add(leftWallLogoGroup);

        if (!isSoftwareGl && ctxGuard.isContextAlive()) {
          renderer.compile(scene, camera);
        }
        if (!ctxGuard.isContextAlive()) {
          setWebglUnavailable(true);
        }
      })
      .catch(() => {
        // Architectural room still renders smoothly if an external custom logo fails CORS
      });

    // 5-Stage Architectural Cinema Camera Curve (Strictly automated; ends inside collection atrium -> crossfade to /store)
    const posCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 3.8, 9.6),      // Stage 1: Exterior sculpted CRESCENT logo reveal
      new THREE.Vector3(0, 2.35, 8.2),     // Stage 2: Doors wake & part smoothly
      new THREE.Vector3(0, 1.85, 5.2),     // Stage 3: Crossing chrome threshold
      new THREE.Vector3(-0.9, 1.82, 2.3),  // Stage 4: Sweeping past tailored garments & vitrine
      new THREE.Vector3(0.75, 1.78, 0.2),  // Stage 4: Passing centerpiece plinth & product easels
      new THREE.Vector3(0, 2.15, -1.35),   // Stage 5: Slow architectural push toward emblem
    ]);

    const lookCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 4.15, 6.4),     // Stage 1: Look up at entrance logo
      new THREE.Vector3(0, 2.4, 5.6),      // Stage 2: Gaze opens through smoked glass
      new THREE.Vector3(0, 1.65, -0.5),    // Stage 3: Look down promenade
      new THREE.Vector3(-1.35, 1.35, -1.5),// Stage 4: Admire left gallery & racks
      new THREE.Vector3(1.15, 1.45, -2.5), // Stage 4: Admire centerpiece vitrine & right gallery
      new THREE.Vector3(0, 2.75, -7.1),    // Stage 5: Lock onto monolithic rear emblem
    ]);

    const onResize = () => {
      if (!container || disposed || !ctxGuard.isContextAlive()) return;
      const w = Math.max(320, container.clientWidth || window.innerWidth);
      const h = Math.max(320, container.clientHeight || window.innerHeight);
      const nextAspect = w / h;
      const mobileNow =
        w < 768 || /iPhone|iPad|iPod|Android/i.test(navigator.userAgent || '');
      camera.fov = nextAspect < 0.85 ? 56 : 46;
      camera.aspect = nextAspect;
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(
        isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, mobileNow ? 1.5 : 2)
      );
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    window.visualViewport?.addEventListener('resize', onResize);

    const TOUR_DURATION = 7.6;
    let elapsed = 0;
    let lastCaption = 'CRESCENT CLUB';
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

      // Stage lighting choreography
      const entranceBloom = smoothstep(0.03, 0.22, rawT);
      const interiorWake = smoothstep(0.18, 0.45, rawT);
      const finaleCrescendo = smoothstep(0.84, 1.0, rawT);

      entranceSpot.intensity = 6 + entranceBloom * 36;
      hemiLight.intensity = 0.36 + interiorWake * 0.3;
      keyDir.intensity = 0.45 + interiorWake * 1.15;
      logoSpot.intensity = 8 + interiorWake * 48 + finaleCrescendo * 16;
      leftAccent.intensity = 2 + interiorWake * 14;
      rightAccent.intensity = 2 + interiorWake * 14;

      // Doors glide smoothly during Stage 2
      const doorOpen = smoothstep(0.18, 0.38, rawT);
      const openAngle = doorOpen * (Math.PI * 0.48);
      leftDoorPivot.rotation.y = -openAngle;
      rightDoorPivot.rotation.y = openAngle;

      // Gentle ambient motion on centerpiece vitrine crest
      if (vitrineCrestGroup) {
        vitrineCrestGroup.rotation.y = elapsed * 0.55;
        vitrineCrestGroup.position.y = 0.77 + Math.sin(elapsed * 1.6) * 0.015;
      }

      const camT = smoothstep(0.04, 0.96, rawT);
      posCurve.getPoint(camT, _camPos);
      lookCurve.getPoint(camT, _lookAtPos);

      const dampAlpha = 1 - Math.exp(-7.5 * Math.max(0.016, delta));
      camera.position.lerp(_camPos, dampAlpha);
      camera.lookAt(_lookAtPos);

      // Subtle architectural stage caption (no percentages or telemetry)
      let nextCaption = 'CRESCENT CLUB';
      if (rawT >= 0.18 && rawT < 0.38) {
        nextCaption = 'NOT MADE TO BLEND';
      } else if (rawT >= 0.38 && rawT < 0.68) {
        nextCaption = 'FLAGSHIP SHOWROOM';
      } else if (rawT >= 0.68) {
        nextCaption = 'ENTERING COLLECTION';
      }
      if (nextCaption !== lastCaption) {
        lastCaption = nextCaption;
        setStageCaption(nextCaption);
      }

      renderer.render(scene, camera);
      if (!ctxGuard.isContextAlive()) return;

      if (rawT >= 0.96 && !exitStartedRef.current) {
        beginExitToStore(540);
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
      contactShadowMatRef.current = null;
      floorSpillMatRef.current = null;
      warmWashEmissiveMatRef.current = null;
      if (container) container.innerHTML = '';
    };
  }, [logoUrl, reducedMotion, beginExitToStore]);

  // Populate museum-lit architectural garment showcase stations inside the 3D flagship
  useEffect(() => {
    const stationsGroup = stationsGroupRef.current;
    const renderer = rendererRef.current;
    const plinthMat = plinthMatRef.current;
    const steelMat = steelMatRef.current;
    const chromeMat = chromeMatRef.current;
    const contactShadowMat = contactShadowMatRef.current;
    const floorSpillMat = floorSpillMatRef.current;
    const warmWashMat = warmWashEmissiveMatRef.current;
    if (
      !stationsGroup ||
      !renderer ||
      !plinthMat ||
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

    const shadowPadGeo = new THREE.PlaneGeometry(1.52, 1.15);
    const stationSpillGeo = new THREE.PlaneGeometry(2.1, 1.85);
    const stepGeo = new THREE.BoxGeometry(1.16, 0.05, 0.8);
    const baseGeo = new THREE.BoxGeometry(1.06, 0.51, 0.72);
    const capGeo = new THREE.BoxGeometry(1.1, 0.04, 0.76);
    const postGeo = new THREE.CylinderGeometry(0.017, 0.019, 1.38, 12);
    const finialGeo = new THREE.CylinderGeometry(0.024, 0.024, 0.03, 12);
    const crossBarGeo = new THREE.BoxGeometry(0.92, 0.025, 0.025);
    const frameBackGeo = new THREE.BoxGeometry(1.0, 1.24, 0.055);
    const frameRimHGeo = new THREE.BoxGeometry(1.02, 0.035, 0.075);
    const frameRimVGeo = new THREE.BoxGeometry(0.035, 1.24, 0.075);
    const hoodArmGeo = new THREE.BoxGeometry(0.02, 0.02, 0.18);
    const hoodLampGeo = new THREE.BoxGeometry(0.56, 0.032, 0.06);
    const hoodDiffuserGeo = new THREE.BoxGeometry(0.52, 0.012, 0.035);
    const artPlaneGeo = new THREE.PlaneGeometry(0.9, 1.12);
    const plaqueGeo = new THREE.PlaneGeometry(0.92, 0.25);
    const plaqueBackGeo = new THREE.BoxGeometry(0.96, 0.28, 0.028);
    const plaqueStandGeo = new THREE.BoxGeometry(0.18, 0.11, 0.035);
    localDisposables.push(
      shadowPadGeo,
      stationSpillGeo,
      stepGeo,
      baseGeo,
      capGeo,
      postGeo,
      finialGeo,
      crossBarGeo,
      frameBackGeo,
      frameRimHGeo,
      frameRimVGeo,
      hoodArmGeo,
      hoodLampGeo,
      hoodDiffuserGeo,
      artPlaneGeo,
      plaqueGeo,
      plaqueBackGeo,
      plaqueStandGeo
    );

    activeProducts.slice(0, 12).forEach((product, idx) => {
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
        spillPool.position.set(0, 0.003, 0.18);
        station.add(spillPool);
      }

      const stepMesh = new THREE.Mesh(stepGeo, steelMat);
      stepMesh.position.y = 0.025;
      stepMesh.receiveShadow = true;
      station.add(stepMesh);

      const baseMesh = new THREE.Mesh(baseGeo, plinthMat);
      baseMesh.position.y = 0.305;
      baseMesh.castShadow = true;
      baseMesh.receiveShadow = true;
      station.add(baseMesh);

      const capMesh = new THREE.Mesh(capGeo, steelMat);
      capMesh.position.y = 0.58;
      capMesh.receiveShadow = true;
      station.add(capMesh);

      for (const xOff of [-0.47, 0.47]) {
        const post = new THREE.Mesh(postGeo, chromeMat);
        post.position.set(xOff, 1.29, -0.065);
        post.castShadow = true;
        station.add(post);

        const finial = new THREE.Mesh(finialGeo, chromeMat);
        finial.position.set(xOff, 1.99, -0.065);
        station.add(finial);
      }

      const rearBrace = new THREE.Mesh(crossBarGeo, steelMat);
      rearBrace.position.set(0, 1.88, -0.065);
      station.add(rearBrace);

      const frameBack = new THREE.Mesh(frameBackGeo, steelMat);
      frameBack.position.set(0, 1.3, -0.045);
      frameBack.castShadow = true;
      station.add(frameBack);

      for (const yRim of [0.68, 1.92]) {
        const rimH = new THREE.Mesh(frameRimHGeo, chromeMat);
        rimH.position.set(0, yRim, -0.032);
        station.add(rimH);
      }
      for (const xRim of [-0.49, 0.49]) {
        const rimV = new THREE.Mesh(frameRimVGeo, chromeMat);
        rimV.position.set(xRim, 1.3, -0.032);
        station.add(rimV);
      }

      for (const xArm of [-0.18, 0.18]) {
        const arm = new THREE.Mesh(hoodArmGeo, chromeMat);
        arm.position.set(xArm, 1.96, 0.04);
        station.add(arm);
      }
      const hoodLamp = new THREE.Mesh(hoodLampGeo, steelMat);
      hoodLamp.position.set(0, 1.96, 0.13);
      station.add(hoodLamp);
      const hoodDiffuser = new THREE.Mesh(hoodDiffuserGeo, warmWashMat);
      hoodDiffuser.position.set(0, 1.942, 0.13);
      station.add(hoodDiffuser);

      const fallbackTex = createFallbackProductArtworkTexture(product, maxAnisotropy);
      localDisposables.push(fallbackTex);

      const artMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: fallbackTex,
        roughness: 0.36,
        metalness: 0.04,
      });
      localDisposables.push(artMat);

      const artMesh = new THREE.Mesh(artPlaneGeo, artMat);
      artMesh.position.set(0, 1.3, -0.01);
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
        metalness: 0.12,
      });
      localDisposables.push(plaqueTex, plaqueMat);

      const plaqueStand = new THREE.Mesh(plaqueStandGeo, steelMat);
      plaqueStand.position.set(0, 0.62, 0.22);
      station.add(plaqueStand);

      const plaqueGroup = new THREE.Group();
      plaqueGroup.position.set(0, 0.65, 0.26);
      plaqueGroup.rotation.x = -0.45;
      const plaqueBack = new THREE.Mesh(plaqueBackGeo, chromeMat);
      plaqueGroup.add(plaqueBack);
      const plaqueFace = new THREE.Mesh(plaqueGeo, plaqueMat);
      plaqueFace.position.z = 0.016;
      plaqueGroup.add(plaqueFace);
      station.add(plaqueGroup);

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

  // Reduced-motion or WebGL-unavailable luxury entrance -> seamlessly enters storefront
  if (reducedMotion || webglUnavailable) {
    return (
      <div className="relative min-h-[100dvh] w-full crescent-camo-pattern text-white flex flex-col justify-between p-6 sm:p-10">
        <div className="flex items-center justify-between">
          <img
            src={logoUrl}
            alt={state.settings.brandName || 'CRESCENT CLUB®'}
            className="h-9 w-auto object-contain brightness-0 invert"
          />
          <button
            type="button"
            onClick={() => beginExitToStore(280)}
            className="inline-flex items-center gap-2 border border-white/25 bg-black/70 hover:border-white hover:bg-white hover:text-black px-4 py-2 text-[10px] font-semibold uppercase tracking-[0.2em] text-white transition-colors cursor-pointer"
          >
            <span>Skip Intro</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="my-auto mx-auto text-center space-y-5 max-w-lg py-12">
          <img
            src={logoUrl}
            alt={state.settings.brandName || 'CRESCENT CLUB®'}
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
      {/* Camera-Locked Architectural WebGL Cinema */}
      <div ref={mountRef} className="pointer-events-none absolute inset-0 w-full h-full" />

      {/* Minimal Top Luxury Emblem */}
      <header className="pointer-events-none absolute top-0 inset-x-0 z-10 flex items-center justify-center px-6 py-6">
        <img
          src={logoUrl}
          alt={state.settings.brandName || 'CRESCENT CLUB®'}
          className="h-8 sm:h-10 w-auto object-contain brightness-0 invert opacity-90"
        />
      </header>

      {/* Subtle Bottom Narrative & Skip Intro Control */}
      <div className="pointer-events-none absolute bottom-6 sm:bottom-8 inset-x-0 z-10 flex flex-col items-center gap-3 px-6">
        <p className="text-[10px] uppercase tracking-[0.34em] text-white/75 text-center">
          {stageCaption}
        </p>
        <button
          type="button"
          onClick={() => beginExitToStore(340)}
          className="pointer-events-auto inline-flex items-center gap-2 border border-white/25 bg-[#07070B]/88 hover:border-white hover:bg-white hover:text-black px-5 py-2 text-[10px] font-semibold uppercase tracking-[0.24em] text-white transition-colors cursor-pointer"
        >
          <span>Skip Intro</span>
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
      </div>

      {exitVeil}
    </div>
  );
}

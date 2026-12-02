import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Minus,
  Plus,
  RotateCcw,
  ShoppingBag,
  Trash2,
  X,
} from 'lucide-react';
import {
  DEFAULT_BRAND_LOGO_URL,
  formatMoneyInRegion,
  getEffectivePrice,
  getEffectiveProductWithShowcase,
  normalizeProductCategory,
} from '../lib/clubData.ts';
import { useClub } from '../lib/authContext.tsx';
import { createBlackCamoTextures, createBoutiqueFloorTextures } from '../three/camoTextures.ts';
import { buildCrescentLogo3D } from '../three/CrescentLogo3D.ts';
import { attachWebGLContextGuard, isSoftwareWebGL } from '../three/webglUtils.ts';
import type { ClubProduct, SizeOption } from '../types.ts';
import { CheckoutModal, type CheckoutEntry } from './CheckoutModal.tsx';

const _camPos = new THREE.Vector3();
const _lookAtPos = new THREE.Vector3();
const _pointerNdc = new THREE.Vector2();

function buildGarmentRack(
  rackMat: THREE.Material,
  hangerMat: THREE.Material,
  garmentColors: number[],
  camoTex: THREE.CanvasTexture | null
): { group: THREE.Group; disposables: Array<{ dispose: () => void }> } {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];

  const railWidth = 3.1;
  const railHeight = 1.72;

  const plateGeo = new THREE.BoxGeometry(0.28, 0.04, 0.54);
  const legGeo = new THREE.CylinderGeometry(0.026, 0.028, railHeight, 12);
  const barGeo = new THREE.CylinderGeometry(0.022, 0.022, railWidth + 0.16, 12);
  const capGeo = new THREE.CylinderGeometry(0.036, 0.036, 0.04, 12);
  const lowerBarGeo = new THREE.BoxGeometry(railWidth, 0.03, 0.04);
  disposables.push(plateGeo, legGeo, barGeo, capGeo, lowerBarGeo);

  for (const side of [-1, 1]) {
    const x = side * (railWidth * 0.5);
    const plate = new THREE.Mesh(plateGeo, rackMat);
    plate.position.set(x, 0.02, 0);
    plate.castShadow = true;
    plate.receiveShadow = true;
    group.add(plate);

    const upright = new THREE.Mesh(legGeo, rackMat);
    upright.position.set(x, railHeight * 0.5, 0);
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

  const bottomBrace = new THREE.Mesh(lowerBarGeo, rackMat);
  bottomBrace.position.set(0, 0.14, 0);
  bottomBrace.castShadow = true;
  group.add(bottomBrace);

  const hangerHookGeo = new THREE.TorusGeometry(0.03, 0.007, 8, 16, Math.PI * 1.4);
  const hangerShoulderGeo = new THREE.CylinderGeometry(0.009, 0.009, 0.42, 8);
  const torsoGeo = new THREE.BoxGeometry(0.46, 0.72, 0.12);
  const sleeveGeo = new THREE.BoxGeometry(0.13, 0.58, 0.09);
  const hoodGeo = new THREE.CylinderGeometry(0.11, 0.14, 0.18, 12);
  const hemGeo = new THREE.BoxGeometry(0.47, 0.06, 0.125);
  disposables.push(hangerHookGeo, hangerShoulderGeo, torsoGeo, sleeveGeo, hoodGeo, hemGeo);

  const count = garmentColors.length;
  for (let i = 0; i < count; i++) {
    const x = -((count - 1) * 0.52) * 0.5 + i * 0.52;
    const itemGroup = new THREE.Group();
    itemGroup.position.set(x, railHeight, 0);
    itemGroup.rotation.y = (i % 2 === 0 ? 1 : -1) * 0.06 + Math.PI * 0.5;

    const hook = new THREE.Mesh(hangerHookGeo, hangerMat);
    hook.position.set(0, 0.015, 0);
    itemGroup.add(hook);

    const shoulder = new THREE.Mesh(hangerShoulderGeo, hangerMat);
    shoulder.rotation.z = Math.PI / 2;
    shoulder.position.set(0, -0.05, 0);
    itemGroup.add(shoulder);

    const isCamo = i === 1 && camoTex !== null;
    const fabricMat = new THREE.MeshStandardMaterial({
      color: garmentColors[i],
      map: isCamo ? camoTex : null,
      roughness: 0.86,
      metalness: 0.04,
    });
    disposables.push(fabricMat);

    const torso = new THREE.Mesh(torsoGeo, fabricMat);
    torso.position.set(0, -0.44, 0);
    torso.castShadow = true;
    torso.receiveShadow = true;
    itemGroup.add(torso);

    const leftSleeve = new THREE.Mesh(sleeveGeo, fabricMat);
    leftSleeve.position.set(-0.27, -0.37, 0);
    leftSleeve.rotation.z = 0.09;
    leftSleeve.castShadow = true;
    itemGroup.add(leftSleeve);

    const rightSleeve = new THREE.Mesh(sleeveGeo, fabricMat);
    rightSleeve.position.set(0.27, -0.37, 0);
    rightSleeve.rotation.z = -0.09;
    rightSleeve.castShadow = true;
    itemGroup.add(rightSleeve);

    if (i % 2 === 0) {
      const hood = new THREE.Mesh(hoodGeo, fabricMat);
      hood.position.set(0, -0.04, -0.03);
      hood.castShadow = true;
      itemGroup.add(hood);
    }

    const hem = new THREE.Mesh(hemGeo, fabricMat);
    hem.position.set(0, -0.8, 0);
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
    grad.addColorStop(0, '#121218');
    grad.addColorStop(1, '#07070A');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.lineWidth = 3;
    ctx.strokeRect(20, 20, canvas.width - 40, canvas.height - 40);

    // Architectural crescent emblem silhouette
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.beginPath();
    ctx.arc(256, 260, 86, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#0B0B0F';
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
    const title = product.title.slice(0, 24);
    ctx.fillText(title, canvas.width / 2, 470);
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
    ctx.fillStyle = '#09090D';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.strokeStyle = '#343440';
    ctx.lineWidth = 4;
    ctx.strokeRect(6, 6, canvas.width - 12, canvas.height - 12);

    ctx.fillStyle = product.stock <= 0 ? '#F87171' : '#FBB03B';
    ctx.font = '700 20px sans-serif';
    ctx.textAlign = 'center';
    const subLine =
      product.stock <= 0
        ? 'SOLD OUT'
        : product.stock <= 3
        ? `LOW STOCK • ${product.stock} LEFT`
        : normalizeProductCategory(product.category, product.title);
    ctx.fillText(subLine, canvas.width / 2, 42);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 28px sans-serif';
    const truncatedTitle =
      product.title.length > 28 ? `${product.title.slice(0, 27)}…` : product.title;
    ctx.fillText(truncatedTitle, canvas.width / 2, 92);

    ctx.fillStyle = '#E4E4EC';
    ctx.font = '600 26px sans-serif';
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
    { x: -2.3, y: 0, z: 2.75, rotY: 0.56 },
    { x: 2.3, y: 0, z: 2.75, rotY: -0.56 },
    { x: -2.3, y: 0, z: 0.75, rotY: 0.48 },
    { x: 2.3, y: 0, z: 0.75, rotY: -0.48 },
    { x: -2.3, y: 0, z: -1.25, rotY: 0.42 },
    { x: 2.3, y: 0, z: -1.25, rotY: -0.42 },
    { x: -2.3, y: 0, z: -3.25, rotY: 0.34 },
    { x: 2.3, y: 0, z: -3.25, rotY: -0.34 },
    { x: -2.1, y: 0, z: -5.1, rotY: 0.2 },
    { x: 2.1, y: 0, z: -5.1, rotY: -0.2 },
    { x: -4.15, y: 0, z: -4.4, rotY: 0.48 },
    { x: 4.15, y: 0, z: -4.4, rotY: -0.48 },
    { x: -4.15, y: 0, z: 4.5, rotY: 0.62 },
    { x: 4.15, y: 0, z: 4.5, rotY: -0.62 },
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
    rotY: side * 0.25,
  };
}

interface Boutique3DProps {
  onEnterStore: () => void;
}

export function Boutique3D({ onEnterStore }: Boutique3DProps) {
  const {
    state,
    cartCount,
    activeFooterRegion,
    addToCart,
    updateCartQty,
    removeFromCart,
  } = useClub();

  const mountRef = useRef<HTMLDivElement | null>(null);
  const onEnterStoreRef = useRef(onEnterStore);
  const exitStartedRef = useRef(false);
  const exitTimerRef = useRef<number | null>(null);

  // Scene refs for live active-product syncing without rebuilding WebGL context
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const stationsGroupRef = useRef<THREE.Group | null>(null);
  const stationDisposablesRef = useRef<Array<{ dispose: () => void }>>([]);
  const clickableMeshesRef = useRef<THREE.Object3D[]>([]);
  const plinthMatRef = useRef<THREE.Material | null>(null);
  const steelMatRef = useRef<THREE.Material | null>(null);
  const chromeMatRef = useRef<THREE.Material | null>(null);
  const jumpToExploreRef = useRef<(() => void) | null>(null);
  const resetOrbitViewRef = useRef<(() => void) | null>(null);
  const productsMapRef = useRef<Map<string, ClubProduct>>(new Map());
  const modalOpenRef = useRef(false);

  const [sequenceProgress, setSequenceProgress] = useState(0);
  const [phaseLabel, setPhaseLabel] = useState('ENTERING CRESCENT BOUTIQUE');
  const [tourFinished, setTourFinished] = useState(false);
  const [loadingScene, setLoadingScene] = useState(true);
  const [webglUnavailable, setWebglUnavailable] = useState(false);
  const [sceneEntered, setSceneEntered] = useState(false);
  const [transitioningOut, setTransitioningOut] = useState(false);
  const [hoveredProductTitle, setHoveredProductTitle] = useState<string | null>(null);

  // Interactive product inspection & checkout inside 3D showroom
  const [selectedProduct, setSelectedProduct] = useState<ClubProduct | null>(null);
  const [selectedSize, setSelectedSize] = useState<SizeOption>('M');
  const [detailQty, setDetailQty] = useState(1);
  const [activeImageIdx, setActiveImageIdx] = useState(0);
  const [cartOpen, setCartOpen] = useState(false);
  const [checkoutEntries, setCheckoutEntries] = useState<CheckoutEntry[] | null>(null);
  const [checkoutClearCart, setCheckoutClearCart] = useState(false);
  const [bagNotice, setBagNotice] = useState('');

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
    const map = new Map<string, ClubProduct>();
    for (const p of activeProducts) {
      map.set(p.id, p);
    }
    productsMapRef.current = map;
  }, [activeProducts]);

  useEffect(() => {
    modalOpenRef.current = Boolean(selectedProduct || cartOpen || checkoutEntries);
  }, [selectedProduct, cartOpen, checkoutEntries]);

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

  const openProductDetail = useCallback((product: ClubProduct) => {
    setSelectedProduct(product);
    setSelectedSize(product.sizes[0] || 'M');
    setDetailQty(1);
    setActiveImageIdx(0);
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

  // Build static room + lighting + 3D logos + OrbitControls once
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let disposed = false;
    let frameId = 0;
    const disposables: Array<{ dispose: () => void }> = [];

    const isSoftwareGl = isSoftwareWebGL();
    const width = Math.max(320, container.clientWidth || window.innerWidth);
    const height = Math.max(320, container.clientHeight || window.innerHeight);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglUnavailable(true);
      setLoadingScene(false);
      return;
    }

    const ctxGuard = attachWebGLContextGuard(renderer, () => {
      if (disposed) return;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      setWebglUnavailable(true);
      setLoadingScene(false);
    });

    if (!ctxGuard.isContextAlive()) {
      ctxGuard.detach();
      renderer.dispose();
      setWebglUnavailable(true);
      setLoadingScene(false);
      return;
    }

    renderer.setSize(width, height);
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.18;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    rendererRef.current = renderer;

    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x060609);
    scene.fog = new THREE.FogExp2(0x060609, 0.032);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    roomEnv.dispose();
    pmrem.dispose();
    disposables.push(envTarget);

    const camera = new THREE.PerspectiveCamera(48, width / height, 0.1, 65);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enabled = false;
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.enablePan = true;
    controls.minDistance = 1.6;
    controls.maxDistance = 9.2;
    controls.minPolarAngle = 0.28;
    controls.maxPolarAngle = Math.PI * 0.485;
    controls.target.set(0, 1.45, -1.3);

    // Textures
    const wallCamo = createBlackCamoTextures(renderer, 3.2, 1.4, 7731);
    const facadeCamo = createBlackCamoTextures(renderer, 2.4, 1.3, 5511);
    const pillarCamo = createBlackCamoTextures(renderer, 1, 2, 3319);
    const floorTex = createBoutiqueFloorTextures(renderer, 5, 8);
    disposables.push(wallCamo, facadeCamo, pillarCamo, floorTex);

    const camoWallMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: wallCamo.map,
      roughnessMap: wallCamo.roughnessMap,
      bumpMap: wallCamo.bumpMap,
      bumpScale: 0.03,
      roughness: 0.85,
      metalness: 0.08,
    });
    const facadeCamoMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: facadeCamo.map,
      roughnessMap: facadeCamo.roughnessMap,
      bumpMap: facadeCamo.bumpMap,
      bumpScale: 0.025,
      roughness: 0.8,
      metalness: 0.12,
    });
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: floorTex.map,
      roughnessMap: floorTex.roughnessMap,
      bumpMap: floorTex.bumpMap,
      bumpScale: 0.015,
      roughness: 0.34,
      metalness: 0.2,
    });
    const steelMat = new THREE.MeshPhysicalMaterial({
      color: 0x16171c,
      metalness: 0.9,
      roughness: 0.26,
      clearcoat: 0.2,
    });
    const doorGlassMat = new THREE.MeshPhysicalMaterial({
      color: 0x111216,
      metalness: 0.3,
      roughness: 0.12,
      transparent: true,
      opacity: 0.62,
      clearcoat: 0.9,
    });
    const chromeMat = new THREE.MeshPhysicalMaterial({
      color: 0xdce0e8,
      metalness: 0.96,
      roughness: 0.14,
      clearcoat: 0.45,
      clearcoatRoughness: 0.12,
      envMapIntensity: 1.5,
    });
    const plinthCamoMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: pillarCamo.map,
      roughnessMap: pillarCamo.roughnessMap,
      roughness: 0.62,
      metalness: 0.14,
    });
    const stripEmissiveMat = new THREE.MeshBasicMaterial({ color: 0xf6f0e6 });
    disposables.push(
      camoWallMat,
      facadeCamoMat,
      floorMat,
      steelMat,
      doorGlassMat,
      chromeMat,
      plinthCamoMat,
      stripEmissiveMat
    );

    plinthMatRef.current = plinthCamoMat;
    steelMatRef.current = steelMat;
    chromeMatRef.current = chromeMat;

    // Floor & Ceiling
    const floorGeo = new THREE.PlaneGeometry(14, 24);
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, 0, 2.5);
    floor.receiveShadow = true;
    scene.add(floor);
    disposables.push(floorGeo);

    const ceilingGeo = new THREE.PlaneGeometry(14, 24);
    const ceiling = new THREE.Mesh(ceilingGeo, steelMat);
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.set(0, 5.2, 2.5);
    scene.add(ceiling);
    disposables.push(ceilingGeo);

    // Walls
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

    // Entrance Partition Wall at z = 6.2
    const portalSideGeo = new THREE.BoxGeometry(4.3, 5.2, 0.32);
    const portalHeaderGeo = new THREE.BoxGeometry(3.4, 1.9, 0.32);
    const doorFramePostGeo = new THREE.BoxGeometry(0.14, 3.35, 0.42);
    const doorFrameLintelGeo = new THREE.BoxGeometry(3.62, 0.16, 0.44);
    disposables.push(portalSideGeo, portalHeaderGeo, doorFramePostGeo, doorFrameLintelGeo);

    const leftPortalWall = new THREE.Mesh(portalSideGeo, facadeCamoMat);
    leftPortalWall.position.set(-3.85, 2.6, 6.2);
    leftPortalWall.castShadow = true;
    leftPortalWall.receiveShadow = true;
    scene.add(leftPortalWall);

    const rightPortalWall = new THREE.Mesh(portalSideGeo, facadeCamoMat);
    rightPortalWall.position.set(3.85, 2.6, 6.2);
    rightPortalWall.castShadow = true;
    rightPortalWall.receiveShadow = true;
    scene.add(rightPortalWall);

    const headerPortalWall = new THREE.Mesh(portalHeaderGeo, facadeCamoMat);
    headerPortalWall.position.set(0, 4.25, 6.2);
    headerPortalWall.castShadow = true;
    headerPortalWall.receiveShadow = true;
    scene.add(headerPortalWall);

    for (const xOff of [-1.72, 1.72]) {
      const post = new THREE.Mesh(doorFramePostGeo, steelMat);
      post.position.set(xOff, 1.67, 6.2);
      scene.add(post);
    }
    const lintel = new THREE.Mesh(doorFrameLintelGeo, steelMat);
    lintel.position.set(0, 3.32, 6.2);
    scene.add(lintel);

    // Animated Double Entrance Doors
    const doorLeafGeo = new THREE.BoxGeometry(1.62, 3.24, 0.08);
    const doorRailGeo = new THREE.BoxGeometry(1.64, 0.12, 0.11);
    const doorHandleGeo = new THREE.CylinderGeometry(0.02, 0.02, 0.72, 12);
    disposables.push(doorLeafGeo, doorRailGeo, doorHandleGeo);

    const leftDoorPivot = new THREE.Group();
    leftDoorPivot.position.set(-1.65, 0, 6.2);
    const leftLeaf = new THREE.Mesh(doorLeafGeo, doorGlassMat);
    leftLeaf.position.set(0.81, 1.62, 0);
    leftDoorPivot.add(leftLeaf);
    const leftTopRail = new THREE.Mesh(doorRailGeo, steelMat);
    leftTopRail.position.set(0.81, 3.18, 0);
    leftDoorPivot.add(leftTopRail);
    const leftBotRail = new THREE.Mesh(doorRailGeo, steelMat);
    leftBotRail.position.set(0.81, 0.06, 0);
    leftDoorPivot.add(leftBotRail);
    const leftHandle = new THREE.Mesh(doorHandleGeo, chromeMat);
    leftHandle.position.set(1.48, 1.35, 0.07);
    leftDoorPivot.add(leftHandle);
    scene.add(leftDoorPivot);

    const rightDoorPivot = new THREE.Group();
    rightDoorPivot.position.set(1.65, 0, 6.2);
    const rightLeaf = new THREE.Mesh(doorLeafGeo, doorGlassMat);
    rightLeaf.position.set(-0.81, 1.62, 0);
    rightDoorPivot.add(rightLeaf);
    const rightTopRail = new THREE.Mesh(doorRailGeo, steelMat);
    rightTopRail.position.set(-0.81, 3.18, 0);
    rightDoorPivot.add(rightTopRail);
    const rightBotRail = new THREE.Mesh(doorRailGeo, steelMat);
    rightBotRail.position.set(-0.81, 0.06, 0);
    rightDoorPivot.add(rightBotRail);
    const rightHandle = new THREE.Mesh(doorHandleGeo, chromeMat);
    rightHandle.position.set(-1.48, 1.35, 0.07);
    rightDoorPivot.add(rightHandle);
    scene.add(rightDoorPivot);

    // Industrial Columns & Overhead Trusses
    const columnGeo = new THREE.BoxGeometry(0.32, 5.2, 0.36);
    const beamGeo = new THREE.BoxGeometry(12.2, 0.24, 0.28);
    const railStripGeo = new THREE.BoxGeometry(9.6, 0.035, 0.045);
    disposables.push(columnGeo, beamGeo, railStripGeo);

    for (const zPos of [-5.2, -1.2, 2.8, 8.2]) {
      for (const xPos of [-5.84, 5.84]) {
        const col = new THREE.Mesh(columnGeo, steelMat);
        col.position.set(xPos, 2.6, zPos);
        col.castShadow = true;
        col.receiveShadow = true;
        scene.add(col);
      }
      const beam = new THREE.Mesh(beamGeo, steelMat);
      beam.position.set(0, 4.95, zPos);
      scene.add(beam);

      const glowStrip = new THREE.Mesh(railStripGeo, stripEmissiveMat);
      glowStrip.position.set(0, 4.81, zPos);
      scene.add(glowStrip);
    }

    // Recessed Feature Panel Behind Main 3D Wall Logo
    const backingPanelGeo = new THREE.BoxGeometry(6.8, 3.0, 0.14);
    const backingPanel = new THREE.Mesh(backingPanelGeo, steelMat);
    backingPanel.position.set(0, 2.95, -7.42);
    backingPanel.receiveShadow = true;
    scene.add(backingPanel);
    disposables.push(backingPanelGeo);

    const trimHGeo = new THREE.BoxGeometry(6.86, 0.03, 0.04);
    const trimVGeo = new THREE.BoxGeometry(0.03, 3.04, 0.04);
    disposables.push(trimHGeo, trimVGeo);
    for (const yOff of [-1.5, 1.5]) {
      const t = new THREE.Mesh(trimHGeo, stripEmissiveMat);
      t.position.set(0, 2.95 + yOff, -7.38);
      scene.add(t);
    }
    for (const xOff of [-3.4, 3.4]) {
      const t = new THREE.Mesh(trimVGeo, stripEmissiveMat);
      t.position.set(xOff, 2.95, -7.38);
      scene.add(t);
    }

    // Centerpiece Display Plinth
    const plinthGroup = new THREE.Group();
    plinthGroup.position.set(0, 0, -2.6);
    const basePlinthGeo = new THREE.BoxGeometry(2.8, 0.44, 1.25);
    const topGlassGeo = new THREE.BoxGeometry(2.84, 0.05, 1.29);
    const stackGeo1 = new THREE.BoxGeometry(0.56, 0.12, 0.62);
    const stackGeo2 = new THREE.BoxGeometry(0.52, 0.1, 0.58);
    const boxCaseGeo = new THREE.BoxGeometry(0.46, 0.18, 0.46);
    disposables.push(basePlinthGeo, topGlassGeo, stackGeo1, stackGeo2, boxCaseGeo);

    const basePlinth = new THREE.Mesh(basePlinthGeo, plinthCamoMat);
    basePlinth.position.y = 0.22;
    basePlinth.castShadow = true;
    basePlinth.receiveShadow = true;
    plinthGroup.add(basePlinth);

    const topCap = new THREE.Mesh(topGlassGeo, steelMat);
    topCap.position.y = 0.465;
    topCap.receiveShadow = true;
    plinthGroup.add(topCap);

    const foldedMat1 = new THREE.MeshStandardMaterial({ color: 0x161618, roughness: 0.88 });
    const foldedMat2 = new THREE.MeshStandardMaterial({ color: 0x26272c, roughness: 0.84 });
    const foldedMat3 = new THREE.MeshStandardMaterial({ color: 0xd6d4ce, roughness: 0.8 });
    disposables.push(foldedMat1, foldedMat2, foldedMat3);

    for (const xOff of [-0.85, 0.85]) {
      const s1 = new THREE.Mesh(stackGeo1, foldedMat1);
      s1.position.set(xOff, 0.55, 0);
      s1.castShadow = true;
      plinthGroup.add(s1);

      const s2 = new THREE.Mesh(stackGeo2, xOff < 0 ? foldedMat2 : foldedMat3);
      s2.position.set(xOff, 0.66, 0.01);
      s2.rotation.y = 0.08;
      s2.castShadow = true;
      plinthGroup.add(s2);
    }

    const centerDisplayBox = new THREE.Mesh(boxCaseGeo, chromeMat);
    centerDisplayBox.position.set(0, 0.58, 0);
    centerDisplayBox.castShadow = true;
    plinthGroup.add(centerDisplayBox);
    scene.add(plinthGroup);

    // Garment Racks
    const leftRack = buildGarmentRack(
      chromeMat,
      chromeMat,
      [0x121215, 0x222328, 0x0b0b0d, 0x2d2e33, 0x18191c],
      wallCamo.map
    );
    leftRack.group.rotation.y = Math.PI / 2;
    leftRack.group.position.set(-4.35, 0, -0.8);
    scene.add(leftRack.group);
    disposables.push(...leftRack.disposables);

    const rightRack = buildGarmentRack(
      chromeMat,
      chromeMat,
      [0x1c1c20, 0x2a2b30, 0xd8d5cd, 0x111114, 0x24252a],
      wallCamo.map
    );
    rightRack.group.rotation.y = -Math.PI / 2;
    rightRack.group.position.set(4.35, 0, -0.8);
    scene.add(rightRack.group);
    disposables.push(...rightRack.disposables);

    // Dynamic Product Display Stations Group
    const stationsGroup = new THREE.Group();
    scene.add(stationsGroup);
    stationsGroupRef.current = stationsGroup;

    // Lighting Rig
    const hemiLight = new THREE.HemisphereLight(0xd4deff, 0x18181f, 0.5);
    scene.add(hemiLight);

    const entranceSpot = new THREE.SpotLight(0xfff1dc, 12, 18, Math.PI / 3.4, 0.55, 1.2);
    entranceSpot.position.set(0, 4.75, 9.2);
    entranceSpot.target.position.set(0, 3.6, 6.2);
    scene.add(entranceSpot);
    scene.add(entranceSpot.target);

    const logoSpot = new THREE.SpotLight(0xfff1dc, 10, 22, Math.PI / 4, 0.48, 1.4);
    logoSpot.position.set(0, 4.75, -3.0);
    logoSpot.target.position.set(0, 2.9, -7.2);
    logoSpot.castShadow = !isSoftwareGl;
    logoSpot.shadow.mapSize.set(1024, 1024);
    logoSpot.shadow.bias = -0.0005;
    scene.add(logoSpot);
    scene.add(logoSpot.target);

    const keyDir = new THREE.DirectionalLight(0xffe9cf, 0.65);
    keyDir.position.set(2.5, 4.8, 3.5);
    keyDir.castShadow = !isSoftwareGl;
    keyDir.shadow.mapSize.set(1024, 1024);
    keyDir.shadow.camera.near = 0.5;
    keyDir.shadow.camera.far = 20;
    keyDir.shadow.camera.left = -7;
    keyDir.shadow.camera.right = 7;
    keyDir.shadow.camera.top = 7;
    keyDir.shadow.camera.bottom = -7;
    keyDir.shadow.bias = -0.0005;
    scene.add(keyDir);

    const leftAccent = new THREE.PointLight(0xcdd9ff, 3, 14, 1.3);
    leftAccent.position.set(-3.1, 3.6, 0.5);
    scene.add(leftAccent);

    const rightAccent = new THREE.PointLight(0xffe6cc, 3, 14, 1.3);
    rightAccent.position.set(3.1, 3.6, 0.5);
    scene.add(rightAccent);

    // 3D Architectural CRESCENT Logos
    Promise.all([
      buildCrescentLogo3D({ logoUrl, renderer, targetWidth: 2.55, depth: 0.14, finish: 'chrome', texW: 512, gridW: 112 }),
      buildCrescentLogo3D({ logoUrl, renderer, targetWidth: 4.9, depth: 0.24, finish: 'chrome', texW: 640, gridW: 132 }),
      buildCrescentLogo3D({ logoUrl, renderer, targetWidth: 1.45, depth: 0.08, finish: 'chrome', texW: 512, gridW: 96 }),
      buildCrescentLogo3D({ logoUrl, renderer, targetWidth: 2.1, depth: 0.1, finish: 'obsidian-silver', texW: 512, gridW: 108 }),
    ])
      .then(([entranceLogo, mainWallLogo, plinthLogo, sideWallLogo]) => {
        if (disposed || !ctxGuard.isContextAlive()) {
          entranceLogo.dispose();
          mainWallLogo.dispose();
          plinthLogo.dispose();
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
          setLoadingScene(false);
          return;
        }
        setLoadingScene(false);
      })
      .catch(() => {
        if (!disposed) setLoadingScene(false);
      });

    // Camera entry trajectory into interactive showroom vantage
    const posCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 1.95, 11.2),
      new THREE.Vector3(0, 1.9, 8.0),
      new THREE.Vector3(0, 1.88, 4.9),
      new THREE.Vector3(-0.7, 1.95, 2.9),
      new THREE.Vector3(0.4, 1.92, 2.2),
      new THREE.Vector3(0, 1.88, 3.6),
    ]);

    const lookCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 3.1, 6.2),
      new THREE.Vector3(0, 2.45, 1.5),
      new THREE.Vector3(0, 1.8, -2.5),
      new THREE.Vector3(-1.6, 1.5, -1.0),
      new THREE.Vector3(1.6, 1.5, -1.4),
      new THREE.Vector3(0, 1.45, -1.3),
    ]);

    // Raycasting for Product Inspection (click vs orbit drag < 6px threshold)
    const raycaster = new THREE.Raycaster();
    let downX = 0;
    let downY = 0;
    let lastHoverCheck = 0;

    const updatePointerNdc = (clientX: number, clientY: number) => {
      const rect = renderer.domElement.getBoundingClientRect();
      _pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      _pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    };

    const onPointerDown = (e: PointerEvent) => {
      downX = e.clientX;
      downY = e.clientY;
    };

    const onPointerUp = (e: PointerEvent) => {
      if (modalOpenRef.current || clickableMeshesRef.current.length === 0) return;
      if (Math.hypot(e.clientX - downX, e.clientY - downY) >= 6) return;
      updatePointerNdc(e.clientX, e.clientY);
      raycaster.setFromCamera(_pointerNdc, camera);
      const hits = raycaster.intersectObjects(clickableMeshesRef.current, false);
      if (hits.length > 0) {
        const pid = String(hits[0].object.userData?.productId || '');
        const product = productsMapRef.current.get(pid);
        if (product) {
          openProductDetail(product);
        }
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (modalOpenRef.current || clickableMeshesRef.current.length === 0) return;
      const now = performance.now();
      if (now - lastHoverCheck < 50) return;
      lastHoverCheck = now;

      updatePointerNdc(e.clientX, e.clientY);
      raycaster.setFromCamera(_pointerNdc, camera);
      const hits = raycaster.intersectObjects(clickableMeshesRef.current, false);
      if (hits.length > 0) {
        const pid = String(hits[0].object.userData?.productId || '');
        const product = productsMapRef.current.get(pid);
        renderer.domElement.style.cursor = product ? 'pointer' : 'grab';
        setHoveredProductTitle(product ? product.title : null);
      } else {
        renderer.domElement.style.cursor = tourComplete ? 'grab' : 'default';
        setHoveredProductTitle(null);
      }
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('pointermove', onPointerMove, { passive: true });

    const onResize = () => {
      if (!container || disposed || !ctxGuard.isContextAlive()) return;
      const w = Math.max(320, container.clientWidth || window.innerWidth);
      const h = Math.max(320, container.clientHeight || window.innerHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', onResize);

    const TOUR_DURATION = 5.4;
    let elapsed = 0;
    let tourComplete = false;
    let lastReportedPct = -1;
    let lastPhase = '';
    const clock = new THREE.Clock();

    const activateInteractiveOrbit = () => {
      if (tourComplete) return;
      tourComplete = true;
      elapsed = TOUR_DURATION;
      leftDoorPivot.rotation.y = -(Math.PI * 0.48);
      rightDoorPivot.rotation.y = Math.PI * 0.48;
      entranceSpot.intensity = 42;
      hemiLight.intensity = 0.68;
      keyDir.intensity = 1.6;
      logoSpot.intensity = 58;
      leftAccent.intensity = 16;
      rightAccent.intensity = 16;

      camera.position.set(0, 1.88, 3.6);
      controls.target.set(0, 1.45, -1.3);
      controls.enabled = true;
      controls.update();
      renderer.domElement.style.cursor = 'grab';
      setSequenceProgress(100);
      setPhaseLabel('SHOWROOM ACTIVE • DRAG TO EXPLORE');
      setTourFinished(true);
    };

    jumpToExploreRef.current = activateInteractiveOrbit;
    resetOrbitViewRef.current = () => {
      camera.position.set(0, 1.88, 3.6);
      controls.target.set(0, 1.45, -1.3);
      controls.update();
    };

    function smoothstep(edge0: number, edge1: number, x: number) {
      const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
      return t * t * (3 - 2 * t);
    }

    function afterDraw(cb: () => void) {
      if (disposed || !ctxGuard.isContextAlive()) return;
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (!gl || typeof gl.fenceSync !== 'function') {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed || !ctxGuard.isContextAlive()) {
          if (sync && !gl.isContextLost()) gl.deleteSync(sync);
          return;
        }
        const st = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (st === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    const tick = () => {
      if (disposed || !ctxGuard.isContextAlive()) return;
      const delta = Math.min(clock.getDelta(), 0.08);

      if (!tourComplete) {
        elapsed = Math.min(TOUR_DURATION, elapsed + delta);
        const rawT = elapsed / TOUR_DURATION;

        const entranceGlow = smoothstep(0.02, 0.22, rawT);
        const interiorWake = smoothstep(0.16, 0.44, rawT);
        const controlledStabilize =
          rawT > 0.2 && rawT < 0.28
            ? 0.55 + 0.45 * Math.cos(((rawT - 0.2) / 0.08) * Math.PI * 2)
            : 1.0;

        entranceSpot.intensity = 14 + entranceGlow * 28 * controlledStabilize;
        hemiLight.intensity = 0.5 + interiorWake * 0.22;
        keyDir.intensity = 0.65 + interiorWake * 0.95;
        logoSpot.intensity = 10 + interiorWake * 48 * controlledStabilize;
        leftAccent.intensity = 3 + interiorWake * 13;
        rightAccent.intensity = 3 + interiorWake * 13;

        const doorOpen = smoothstep(0.16, 0.44, rawT);
        const openAngle = doorOpen * (Math.PI * 0.48);
        leftDoorPivot.rotation.y = -openAngle;
        rightDoorPivot.rotation.y = openAngle;

        const camT = smoothstep(0.04, 1.0, rawT);
        posCurve.getPoint(camT, _camPos);
        lookCurve.getPoint(camT, _lookAtPos);

        let nextPhase = 'ENTERING BOUTIQUE THRESHOLD';
        if (rawT >= 0.16 && rawT < 0.48) {
          nextPhase = 'ARCHITECTURAL LIGHTS ACTIVE • DOORS OPENING';
        } else if (rawT >= 0.48 && rawT < 0.96) {
          nextPhase = 'REVEALING CRESCENT COLLECTION';
        }
        if (nextPhase !== lastPhase) {
          lastPhase = nextPhase;
          setPhaseLabel(nextPhase);
        }

        const pct = Math.round(rawT * 100);
        if (pct !== lastReportedPct && (pct % 5 === 0 || pct === 100)) {
          lastReportedPct = pct;
          setSequenceProgress(pct);
        }

        camera.position.lerp(_camPos, 0.18);
        camera.lookAt(_lookAtPos);

        if (rawT >= 1) {
          activateInteractiveOrbit();
        }
      } else {
        controls.enabled = !modalOpenRef.current;
        controls.update();
        // Clamp camera & target cleanly inside showroom interior bounds
        controls.target.x = THREE.MathUtils.clamp(controls.target.x, -4.4, 4.4);
        controls.target.y = THREE.MathUtils.clamp(controls.target.y, 0.5, 3.0);
        controls.target.z = THREE.MathUtils.clamp(controls.target.z, -6.2, 4.8);
        camera.position.x = THREE.MathUtils.clamp(camera.position.x, -5.3, 5.3);
        camera.position.y = THREE.MathUtils.clamp(camera.position.y, 0.85, 4.35);
        camera.position.z = THREE.MathUtils.clamp(camera.position.z, -6.6, 5.35);
      }

      renderer.render(scene, camera);
      if (!ctxGuard.isContextAlive()) return;

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    posCurve.getPoint(0, camera.position);
    lookCurve.getPoint(0, _lookAtPos);
    camera.lookAt(_lookAtPos);
    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('resize', onResize);
      controls.dispose();
      ctxGuard.detach();
      for (const d of stationDisposablesRef.current) {
        d.dispose();
      }
      stationDisposablesRef.current = [];
      clickableMeshesRef.current = [];
      for (const d of disposables) {
        d.dispose();
      }
      renderer.dispose();
      rendererRef.current = null;
      stationsGroupRef.current = null;
      if (container) container.innerHTML = '';
    };
  }, [logoUrl, openProductDetail]);

  // Populate active product display stations whenever catalog / visibility updates
  useEffect(() => {
    const stationsGroup = stationsGroupRef.current;
    const renderer = rendererRef.current;
    const plinthMat = plinthMatRef.current;
    const steelMat = steelMatRef.current;
    const chromeMat = chromeMatRef.current;
    if (!stationsGroup || !renderer || !plinthMat || !steelMat || !chromeMat) return;

    let cancelled = false;

    // Clear previous product stations & dispose resources
    while (stationsGroup.children.length > 0) {
      stationsGroup.remove(stationsGroup.children[0]);
    }
    for (const d of stationDisposablesRef.current) {
      d.dispose();
    }
    stationDisposablesRef.current = [];
    clickableMeshesRef.current = [];

    if (activeProducts.length === 0) return;

    const localDisposables: Array<{ dispose: () => void }> = [];
    const maxAnisotropy = renderer.capabilities.getMaxAnisotropy();
    const texLoader = new THREE.TextureLoader();
    texLoader.setCrossOrigin('anonymous');

    // Shared geometries across all stations
    const baseGeo = new THREE.BoxGeometry(1.06, 0.56, 0.72);
    const capGeo = new THREE.BoxGeometry(1.1, 0.04, 0.76);
    const postGeo = new THREE.BoxGeometry(0.032, 1.34, 0.032);
    const frameBackGeo = new THREE.BoxGeometry(0.98, 1.22, 0.045);
    const artPlaneGeo = new THREE.PlaneGeometry(0.9, 1.12);
    const plaqueGeo = new THREE.PlaneGeometry(0.92, 0.25);
    const plaqueBackGeo = new THREE.BoxGeometry(0.96, 0.28, 0.025);
    const hitGeo = new THREE.BoxGeometry(1.14, 2.02, 0.84);
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });
    localDisposables.push(
      baseGeo,
      capGeo,
      postGeo,
      frameBackGeo,
      artPlaneGeo,
      plaqueGeo,
      plaqueBackGeo,
      hitGeo,
      hitMat
    );

    const newClickables: THREE.Object3D[] = [];

    activeProducts.forEach((product, idx) => {
      const pose = getShowroomStationPose(idx);
      const station = new THREE.Group();
      station.position.set(pose.x, pose.y, pose.z);
      station.rotation.y = pose.rotY;

      // 1. Plinth base + steel cap
      const baseMesh = new THREE.Mesh(baseGeo, plinthMat);
      baseMesh.position.y = 0.28;
      baseMesh.castShadow = true;
      baseMesh.receiveShadow = true;
      station.add(baseMesh);

      const capMesh = new THREE.Mesh(capGeo, steelMat);
      capMesh.position.y = 0.58;
      capMesh.receiveShadow = true;
      station.add(capMesh);

      // 2. Chrome vertical gallery struts + dark frame backboard
      for (const xOff of [-0.46, 0.46]) {
        const post = new THREE.Mesh(postGeo, chromeMat);
        post.position.set(xOff, 1.27, -0.06);
        post.castShadow = true;
        station.add(post);
      }

      const frameBack = new THREE.Mesh(frameBackGeo, steelMat);
      frameBack.position.set(0, 1.3, -0.04);
      frameBack.castShadow = true;
      station.add(frameBack);

      // 3. Artwork Plane with procedural fallback + async real TextureLoader
      const fallbackTex = createFallbackProductArtworkTexture(product, maxAnisotropy);
      localDisposables.push(fallbackTex);

      const artMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: fallbackTex,
        roughness: 0.42,
        metalness: 0.06,
      });
      localDisposables.push(artMat);

      const artMesh = new THREE.Mesh(artPlaneGeo, artMat);
      artMesh.position.set(0, 1.3, -0.012);
      station.add(artMesh);

      if (product.imageUrl) {
        texLoader.load(
          product.imageUrl,
          (loadedTex) => {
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
          },
          undefined,
          () => {
            // Keep procedural fallback texture seamlessly if external URL/CORS fails
          }
        );
      }

      // 4. Angled Title + Price Nameplate Plaque
      const priceText = formatMoneyInRegion(
        getEffectivePrice(product),
        currency,
        activeFooterRegion
      );
      const plaqueTex = createProductPlaqueTexture(product, priceText, maxAnisotropy);
      const plaqueMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: plaqueTex,
        roughness: 0.35,
        metalness: 0.1,
      });
      localDisposables.push(plaqueTex, plaqueMat);

      const plaqueGroup = new THREE.Group();
      plaqueGroup.position.set(0, 0.62, 0.25);
      plaqueGroup.rotation.x = -0.45;
      const plaqueBack = new THREE.Mesh(plaqueBackGeo, chromeMat);
      plaqueGroup.add(plaqueBack);
      const plaqueFace = new THREE.Mesh(plaqueGeo, plaqueMat);
      plaqueFace.position.z = 0.015;
      plaqueGroup.add(plaqueFace);
      station.add(plaqueGroup);

      // 5. Raycast selection proxy mesh
      const hitMesh = new THREE.Mesh(hitGeo, hitMat);
      hitMesh.position.set(0, 1.01, 0);
      hitMesh.userData.productId = product.id;
      station.add(hitMesh);
      newClickables.push(hitMesh);

      stationsGroup.add(station);
    });

    stationDisposablesRef.current = localDisposables;
    clickableMeshesRef.current = newClickables;

    return () => {
      cancelled = true;
    };
  }, [activeProducts, activeFooterRegion, currency]);

  const resolvedCartEntries = useMemo(() => {
    return state.cart
      .map((item) => {
        const raw = state.products.find((p) => p.id === item.productId);
        if (!raw) return null;
        return {
          product: getEffectiveProductWithShowcase(raw, state.settings.discountShowcase),
          size: item.size,
          quantity: item.quantity,
        };
      })
      .filter((entry): entry is CheckoutEntry => entry !== null);
  }, [state.cart, state.products, state.settings.discountShowcase]);

  const cartSubtotal = useMemo(
    () =>
      resolvedCartEntries.reduce(
        (sum, entry) => sum + getEffectivePrice(entry.product) * entry.quantity,
        0
      ),
    [resolvedCartEntries]
  );

  const selectedGallery = selectedProduct
    ? Array.from(
        new Set(
          [
            selectedProduct.imageUrl,
            ...(selectedProduct.backImageUrl ? [selectedProduct.backImageUrl] : []),
            ...(selectedProduct.gallery || []),
          ].filter(Boolean)
        )
      )
    : [];

  const handleAddToCart = () => {
    if (!selectedProduct || selectedProduct.stock <= 0) return;
    addToCart(selectedProduct.id, selectedSize, detailQty);
    setBagNotice(`${selectedProduct.title} added to bag`);
    window.setTimeout(() => setBagNotice(''), 2500);
    setSelectedProduct(null);
    setCartOpen(true);
  };

  const handleBuyNow = () => {
    if (!selectedProduct || selectedProduct.stock <= 0) return;
    setCheckoutEntries([
      {
        product: selectedProduct,
        size: selectedSize,
        quantity: detailQty,
      },
    ]);
    setCheckoutClearCart(false);
    setSelectedProduct(null);
  };

  const handleCheckoutCart = () => {
    if (resolvedCartEntries.length === 0) return;
    setCheckoutEntries(resolvedCartEntries);
    setCheckoutClearCart(true);
    setCartOpen(false);
  };

  const modalsAndVeil = (
    <>
      {/* In-Showroom Product Inspection Modal */}
      {selectedProduct && (
        <div
          className="fixed inset-0 z-30 flex items-center justify-center bg-black/82 p-3 sm:p-6 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label={selectedProduct.title}
        >
          <div className="relative w-full max-w-3xl bg-[#0B0B0E] border border-[#24242C] text-white my-auto grid grid-cols-1 md:grid-cols-2">
            <button
              type="button"
              onClick={() => setSelectedProduct(null)}
              aria-label="Close product inspection"
              className="absolute right-3.5 top-3.5 z-10 p-2 bg-black/80 border border-[#282832] text-[#A0A0AC] hover:text-white hover:border-white cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>

            <div className="bg-black border-b md:border-b-0 md:border-r border-[#1E1E24] p-4 flex flex-col justify-between space-y-3">
              <div className="relative aspect-[4/5] w-full bg-[#070709] overflow-hidden flex items-center justify-center">
                <img
                  src={selectedGallery[activeImageIdx % Math.max(1, selectedGallery.length)]}
                  alt={selectedProduct.title}
                  className="h-full w-full object-contain"
                />
                {selectedGallery.length > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        setActiveImageIdx(
                          (idx) => (idx - 1 + selectedGallery.length) % selectedGallery.length
                        )
                      }
                      aria-label="Previous image"
                      className="absolute left-2 top-1/2 -translate-y-1/2 bg-black/85 border border-[#2C2C36] p-1.5 text-white hover:border-white cursor-pointer"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setActiveImageIdx((idx) => (idx + 1) % selectedGallery.length)
                      }
                      aria-label="Next image"
                      className="absolute right-2 top-1/2 -translate-y-1/2 bg-black/85 border border-[#2C2C36] p-1.5 text-white hover:border-white cursor-pointer"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  </>
                )}
              </div>

              {selectedGallery.length > 1 && (
                <div className="flex gap-2 overflow-x-auto">
                  {selectedGallery.map((imgUrl, idx) => (
                    <button
                      key={`${imgUrl}-${idx}`}
                      type="button"
                      onClick={() => setActiveImageIdx(idx)}
                      className={`h-12 w-12 shrink-0 border bg-black p-0.5 cursor-pointer ${
                        idx === activeImageIdx ? 'border-white' : 'border-[#24242C] opacity-60'
                      }`}
                    >
                      <img src={imgUrl} alt="" className="h-full w-full object-contain" />
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="p-6 flex flex-col justify-between space-y-5">
              <div className="space-y-4">
                <div>
                  <p className="text-[10px] uppercase tracking-[0.22em] text-[#888892]">
                    {normalizeProductCategory(selectedProduct.category, selectedProduct.title)}
                  </p>
                  <h2 className="mt-1 font-editorial text-2xl text-white">
                    {selectedProduct.title}
                  </h2>
                  <div className="mt-2 flex items-center gap-3 tabular-nums">
                    {selectedProduct.onSale &&
                    selectedProduct.salePrice > 0 &&
                    selectedProduct.oldPrice > selectedProduct.salePrice ? (
                      <>
                        <span className="text-sm text-[#888892] line-through">
                          {formatMoneyInRegion(
                            selectedProduct.oldPrice,
                            currency,
                            activeFooterRegion
                          )}
                        </span>
                        <span className="text-base font-semibold text-white">
                          {formatMoneyInRegion(
                            getEffectivePrice(selectedProduct),
                            currency,
                            activeFooterRegion
                          )}
                        </span>
                      </>
                    ) : (
                      <span className="text-base font-semibold text-white">
                        {formatMoneyInRegion(
                          getEffectivePrice(selectedProduct),
                          currency,
                          activeFooterRegion
                        )}
                      </span>
                    )}
                    <span
                      className={`ml-auto px-2 py-0.5 text-[9px] uppercase tracking-[0.16em] border ${
                        selectedProduct.stock <= 0
                          ? 'border-red-500/40 text-red-400'
                          : selectedProduct.stock <= 3
                          ? 'border-[#FBB03B]/40 text-[#FBB03B]'
                          : 'border-emerald-500/40 text-emerald-400'
                      }`}
                    >
                      {selectedProduct.stock <= 0
                        ? 'SOLD OUT'
                        : selectedProduct.stock <= 3
                        ? `${selectedProduct.stock} LEFT`
                        : 'IN STOCK'}
                    </span>
                  </div>
                </div>

                {selectedProduct.description && (
                  <p className="text-xs text-[#B5B5C0] leading-relaxed">
                    {selectedProduct.description}
                  </p>
                )}

                <div className="space-y-2">
                  <label className="block text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                    SELECT SIZE
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {selectedProduct.sizes.map((sz) => (
                      <button
                        key={sz}
                        type="button"
                        onClick={() => setSelectedSize(sz)}
                        className={`px-3.5 py-1.5 text-xs uppercase border cursor-pointer ${
                          selectedSize === sz
                            ? 'bg-white text-black border-white font-semibold'
                            : 'bg-black text-[#A0A0AC] border-[#282832] hover:border-white'
                        }`}
                      >
                        {sz}
                      </button>
                    ))}
                  </div>
                </div>

                {selectedProduct.stock > 0 && (
                  <div className="flex items-center gap-3">
                    <span className="text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                      QUANTITY
                    </span>
                    <div className="inline-flex items-center border border-[#282832] bg-black">
                      <button
                        type="button"
                        onClick={() => setDetailQty((q) => Math.max(1, q - 1))}
                        aria-label="Decrease quantity"
                        className="p-2 text-[#A0A0AC] hover:text-white cursor-pointer"
                      >
                        <Minus className="h-3 w-3" />
                      </button>
                      <span className="px-3 text-xs tabular-nums">{detailQty}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setDetailQty((q) => Math.min(selectedProduct.stock, q + 1))
                        }
                        aria-label="Increase quantity"
                        className="p-2 text-[#A0A0AC] hover:text-white cursor-pointer"
                      >
                        <Plus className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div className="space-y-2.5 pt-2 border-t border-[#1E1E24]">
                <button
                  type="button"
                  disabled={selectedProduct.stock <= 0}
                  onClick={handleAddToCart}
                  className="w-full border border-white text-white hover:bg-white hover:text-black py-3 text-xs font-semibold uppercase tracking-[0.18em] transition-colors disabled:opacity-40 cursor-pointer"
                >
                  {selectedProduct.stock <= 0 ? 'SOLD OUT' : 'ADD TO CART'}
                </button>
                <button
                  type="button"
                  disabled={selectedProduct.stock <= 0}
                  onClick={handleBuyNow}
                  className="w-full bg-white text-black hover:bg-[#E5E5E5] py-3 text-xs font-bold uppercase tracking-[0.18em] transition-colors disabled:opacity-40 cursor-pointer"
                >
                  BUY NOW
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* In-Showroom Shopping Bag Drawer */}
      {cartOpen && (
        <div
          className="fixed inset-0 z-30 flex justify-end bg-black/78"
          role="dialog"
          aria-modal="true"
          aria-label="Shopping Bag"
        >
          <div className="w-full max-w-md h-full bg-[#09090C] border-l border-[#22222A] flex flex-col justify-between p-6">
            <div className="flex items-center justify-between border-b border-[#1E1E24] pb-4">
              <div className="flex items-center gap-2">
                <ShoppingBag className="h-4 w-4 text-white" />
                <span className="text-xs font-semibold uppercase tracking-[0.2em] text-white tabular-nums">
                  YOUR BAG ({cartCount})
                </span>
              </div>
              <button
                type="button"
                onClick={() => setCartOpen(false)}
                aria-label="Close shopping bag"
                className="p-1.5 text-[#888892] hover:text-white cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto py-4 space-y-3">
              {resolvedCartEntries.length === 0 ? (
                <div className="py-16 text-center space-y-3">
                  <p className="text-xs uppercase tracking-[0.18em] text-[#7E7E8A]">
                    YOUR BAG IS EMPTY
                  </p>
                  <p className="text-[11px] text-[#8E8E99]">
                    Click any displayed piece in the 3D showroom to inspect sizes and add to cart.
                  </p>
                </div>
              ) : (
                resolvedCartEntries.map((entry) => (
                  <div
                    key={`${entry.product.id}-${entry.size}`}
                    className="flex items-center gap-3 border border-[#1E1E24] bg-black p-3"
                  >
                    <img
                      src={entry.product.imageUrl}
                      alt={entry.product.title}
                      className="h-14 w-14 object-contain bg-[#09090C] border border-[#1E1E24] shrink-0"
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <p className="text-xs font-medium uppercase tracking-[0.1em] text-white truncate">
                        {entry.product.title}
                      </p>
                      <p className="text-[10px] uppercase tracking-[0.16em] text-[#888892]">
                        SIZE {entry.size} •{' '}
                        <span className="text-white tabular-nums">
                          {formatMoneyInRegion(
                            getEffectivePrice(entry.product),
                            currency,
                            activeFooterRegion
                          )}
                        </span>
                      </p>
                      <div className="flex items-center gap-2 pt-0.5">
                        <button
                          type="button"
                          onClick={() =>
                            updateCartQty(entry.product.id, entry.size, entry.quantity - 1)
                          }
                          aria-label="Decrease bag quantity"
                          className="border border-[#26262E] p-1 text-[#A0A0AC] hover:text-white cursor-pointer"
                        >
                          <Minus className="h-3 w-3" />
                        </button>
                        <span className="text-xs tabular-nums">{entry.quantity}</span>
                        <button
                          type="button"
                          onClick={() =>
                            updateCartQty(entry.product.id, entry.size, entry.quantity + 1)
                          }
                          aria-label="Increase bag quantity"
                          className="border border-[#26262E] p-1 text-[#A0A0AC] hover:text-white cursor-pointer"
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => removeFromCart(entry.product.id, entry.size)}
                      aria-label="Remove item"
                      className="p-1.5 text-[#7E7E8A] hover:text-red-400 cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))
              )}
            </div>

            {resolvedCartEntries.length > 0 && (
              <div className="border-t border-[#1E1E24] pt-4 space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="uppercase tracking-[0.18em] text-[#888892]">SUBTOTAL</span>
                  <span className="font-semibold text-white tabular-nums">
                    {formatMoneyInRegion(cartSubtotal, currency, activeFooterRegion)}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleCheckoutCart}
                  className="w-full bg-white text-black hover:bg-[#E5E5E5] py-3 text-xs font-bold uppercase tracking-[0.18em] cursor-pointer"
                >
                  PROCEED TO CHECKOUT
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Direct Checkout Modal inside 3D Showroom */}
      <CheckoutModal
        isOpen={Boolean(checkoutEntries)}
        entries={checkoutEntries || []}
        clearCartAfter={checkoutClearCart}
        onClose={() => setCheckoutEntries(null)}
      />

      {/* Smooth Entry / Exit Cinematic Veil */}
      <div
        aria-hidden="true"
        className={`pointer-events-none fixed inset-0 z-50 bg-[#060609] flex items-center justify-center transition-opacity duration-500 ease-in-out ${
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
    </>
  );

  if (webglUnavailable) {
    return (
      <div className="relative min-h-screen w-full crescent-camo-pattern text-white flex flex-col justify-between p-6">
        <div className="mx-auto w-full max-w-5xl flex items-center justify-between border-b border-[#22222A] pb-4">
          <div className="flex items-center gap-3">
            <img
              src={logoUrl}
              alt={state.settings.brandName || 'CRESCENT CLUB®'}
              className="h-9 w-auto object-contain brightness-0 invert"
            />
            <span className="text-[10px] uppercase tracking-[0.24em] text-[#888892]">
              BOUTIQUE ARCHIVE ({activeProducts.length} PIECES)
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setCartOpen(true)}
              className="inline-flex items-center gap-1.5 border border-[#282832] hover:border-white px-3 py-2 text-[10px] uppercase tracking-[0.18em] text-white cursor-pointer whitespace-nowrap shrink-0"
            >
              <ShoppingBag className="h-3.5 w-3.5" />
              <span className="tabular-nums">BAG ({cartCount})</span>
            </button>
            <button
              type="button"
              onClick={() => beginExitToStore(260)}
              className="inline-flex items-center gap-2 bg-white text-black hover:bg-[#E5E5E5] py-2 px-4 text-[10px] font-semibold uppercase tracking-[0.2em] cursor-pointer whitespace-nowrap shrink-0"
            >
              <span>ENTER STORE</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div className="mx-auto w-full max-w-5xl py-8">
          {activeProducts.length === 0 ? (
            <div className="max-w-md mx-auto bg-[#0B0B0E]/92 border border-[#24242A] p-8 text-center space-y-4">
              <p className="text-xs uppercase tracking-[0.2em] text-[#888892]">
                NO ACTIVE PRODUCTS IN SHOWROOM
              </p>
              <button
                type="button"
                onClick={() => beginExitToStore(260)}
                className="w-full inline-flex items-center justify-center gap-2 bg-white text-black hover:bg-[#E5E5E5] py-3 px-6 text-xs font-semibold uppercase tracking-[0.2em] cursor-pointer"
              >
                <span>ENTER STORE / ALL PIECES</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-5">
              {activeProducts.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => openProductDetail(p)}
                  className="bg-[#0B0B0E]/92 border border-[#22222A] hover:border-white p-3 text-left space-y-2.5 cursor-pointer transition-colors"
                >
                  <div className="aspect-[4/5] w-full bg-black overflow-hidden">
                    <img
                      src={p.imageUrl}
                      alt={p.title}
                      className="h-full w-full object-cover"
                    />
                  </div>
                  <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-white truncate">
                    {p.title}
                  </p>
                  <p className="text-xs text-[#D4D4DC] tabular-nums">
                    {formatMoneyInRegion(getEffectivePrice(p), currency, activeFooterRegion)}
                  </p>
                </button>
              ))}
            </div>
          )}
        </div>

        <div />
        {modalsAndVeil}
      </div>
    );
  }

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-[#060609] text-white select-none">
      {/* Isolated 3D WebGL Viewport */}
      <div ref={mountRef} className="absolute inset-0 w-full h-full" />

      {/* Top HUD (No backdrop-blur over WebGL) */}
      <div className="pointer-events-none absolute top-0 inset-x-0 z-10 flex flex-wrap items-center justify-between gap-3 px-4 sm:px-8 py-4">
        <div className="bg-[#09090C]/92 border border-[#222228] px-3.5 py-2">
          <p className="text-[10px] uppercase tracking-[0.24em] text-white font-semibold">
            {state.settings.brandName || 'CRESCENT CLUB®'}
          </p>
          <p className="text-[9px] uppercase tracking-[0.2em] text-[#888892] mt-0.5 tabular-nums">
            {loadingScene
              ? 'LOADING 3D BOUTIQUE...'
              : `3D SHOWROOM • ${activeProducts.length} ACTIVE ${
                  activeProducts.length === 1 ? 'PIECE' : 'PIECES'
                }`}
          </p>
        </div>

        <div className="pointer-events-auto flex flex-wrap items-center gap-2">
          {tourFinished && (
            <button
              type="button"
              onClick={() => resetOrbitViewRef.current?.()}
              className="inline-flex items-center gap-1.5 bg-[#09090C]/92 border border-[#2C2C34] hover:border-white px-3 py-2 text-[10px] uppercase tracking-[0.18em] text-[#D4D4DC] hover:text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <RotateCcw className="h-3 w-3" />
              <span className="hidden sm:inline">RESET VIEW</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setCartOpen(true)}
            className="inline-flex items-center gap-1.5 bg-[#09090C]/92 border border-[#2C2C34] hover:border-white px-3.5 py-2 text-[10px] uppercase tracking-[0.18em] text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <ShoppingBag className="h-3.5 w-3.5" />
            <span className="tabular-nums">BAG ({cartCount})</span>
          </button>
          <button
            type="button"
            onClick={() => beginExitToStore(320)}
            className="inline-flex items-center gap-1.5 bg-white text-black hover:bg-[#E5E5E5] px-3.5 py-2 text-[10px] font-semibold uppercase tracking-[0.18em] transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <span>ENTER STORE / ALL PIECES</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {bagNotice && (
        <div className="pointer-events-none fixed top-20 right-5 z-20 bg-[#0D0D12] border border-white px-4 py-2 text-[10px] uppercase tracking-[0.18em] text-white">
          {bagNotice}
        </div>
      )}

      {/* Compact Single Bottom Control Bar */}
      <div className="pointer-events-none absolute bottom-5 inset-x-0 z-10 flex flex-col items-center px-4">
        {!tourFinished ? (
          <div className="pointer-events-auto w-full max-w-lg bg-[#09090C]/94 border border-[#222228] px-5 py-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-3 text-[10px] uppercase tracking-[0.18em] text-[#A0A0AC]">
              <span className="truncate">{phaseLabel}</span>
              <span className="tabular-nums text-white shrink-0">{sequenceProgress}%</span>
            </div>
            <div className="h-[2px] w-full bg-[#1C1C22] overflow-hidden">
              <div
                className="h-full bg-white transition-all duration-150"
                style={{ width: `${sequenceProgress}%` }}
              />
            </div>
            <div className="flex items-center justify-between gap-2 pt-0.5">
              <button
                type="button"
                onClick={() => jumpToExploreRef.current?.()}
                className="text-[10px] uppercase tracking-[0.18em] text-[#FBB03B] hover:text-white cursor-pointer whitespace-nowrap"
              >
                EXPLORE 3D NOW
              </button>
              <button
                type="button"
                onClick={() => beginExitToStore(320)}
                className="text-[10px] uppercase tracking-[0.18em] text-[#888892] hover:text-white cursor-pointer whitespace-nowrap"
              >
                SKIP TO PRODUCTS →
              </button>
            </div>
          </div>
        ) : (
          <div className="pointer-events-auto w-full max-w-2xl bg-[#09090C]/94 border border-[#222228] px-4 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              {hoveredProductTitle ? (
                <p className="text-[10px] uppercase tracking-[0.18em] text-[#FBB03B] truncate">
                  {hoveredProductTitle} — CLICK TO INSPECT
                </p>
              ) : (
                <p className="text-[10px] uppercase tracking-[0.18em] text-[#A0A0AC]">
                  DRAG TO ORBIT • SCROLL TO ZOOM • CLICK ANY PIECE TO INSPECT
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => beginExitToStore(320)}
              className="text-[10px] font-semibold uppercase tracking-[0.18em] text-white hover:text-[#FBB03B] cursor-pointer whitespace-nowrap shrink-0"
            >
              SKIP TO PRODUCTS →
            </button>
          </div>
        )}
      </div>

      {modalsAndVeil}
    </div>
  );
}

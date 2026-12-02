import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { ArrowRight } from 'lucide-react';
import { DEFAULT_BRAND_LOGO_URL } from '../lib/clubData.ts';
import { useClub } from '../lib/authContext.tsx';
import { createBlackCamoTextures, createBoutiqueFloorTextures } from '../three/camoTextures.ts';
import { buildCrescentLogo3D } from '../three/CrescentLogo3D.ts';
import { attachWebGLContextGuard, isSoftwareWebGL } from '../three/webglUtils.ts';

const _camPos = new THREE.Vector3();
const _lookAtPos = new THREE.Vector3();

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

interface Boutique3DProps {
  onEnterStore: () => void;
}

export function Boutique3D({ onEnterStore }: Boutique3DProps) {
  const { state } = useClub();
  const mountRef = useRef<HTMLDivElement | null>(null);
  const onEnterStoreRef = useRef(onEnterStore);
  const exitStartedRef = useRef(false);
  const exitTimerRef = useRef<number | null>(null);

  const [sequenceProgress, setSequenceProgress] = useState(0);
  const [phaseLabel, setPhaseLabel] = useState('ENTERING CRESCENT BOUTIQUE');
  const [loadingScene, setLoadingScene] = useState(true);
  const [webglUnavailable, setWebglUnavailable] = useState(false);
  const [sceneEntered, setSceneEntered] = useState(false);
  const [transitioningOut, setTransitioningOut] = useState(false);

  const logoUrl = state.settings.brandLogoUrl || DEFAULT_BRAND_LOGO_URL;

  useEffect(() => {
    onEnterStoreRef.current = onEnterStore;
  }, [onEnterStore]);

  const beginExitToStore = useCallback((durationMs = 680) => {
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

    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x060609);
    scene.fog = new THREE.FogExp2(0x060609, 0.036);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    roomEnv.dispose();
    pmrem.dispose();
    disposables.push(envTarget);

    const camera = new THREE.PerspectiveCamera(46, width / height, 0.1, 65);

    // Crescent Moon Camouflage + Polished Concrete Floor Textures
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

    // Floor & Ceiling extending out to exterior entrance threshold (z from -8 to +13)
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

    // Main Rear & Side Interior Crescent-Camo Walls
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

    // Architectural Entrance Partition Wall at z = 6.2 with 3.4m wide central doorway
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

    // Animated Double Boutique Entrance Doors (hinged outward/inward smoothly)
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

    // Industrial Steel Columns & Overhead Trusses
    const columnGeo = new THREE.BoxGeometry(0.32, 5.2, 0.36);
    const beamGeo = new THREE.BoxGeometry(12.2, 0.24, 0.28);
    const railStripGeo = new THREE.BoxGeometry(9.6, 0.035, 0.045);
    disposables.push(columnGeo, beamGeo, railStripGeo);

    const ceilingStrips: THREE.Mesh[] = [];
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
      ceilingStrips.push(glowStrip);
    }

    // Recessed Obsidian Feature Panel Behind Main 3D Wall Logo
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

    // Centerpiece Crescent-Camo Display Platform + Folded Apparel Stack
    const plinthGroup = new THREE.Group();
    plinthGroup.position.set(0, 0, -2.6);
    const basePlinthGeo = new THREE.BoxGeometry(3.2, 0.44, 1.4);
    const topGlassGeo = new THREE.BoxGeometry(3.24, 0.05, 1.44);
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

    for (const xOff of [-0.95, 0.95]) {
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

    // Metallic Clothing Rails & Multi-Part Garment Displays
    const leftRack = buildGarmentRack(
      chromeMat,
      chromeMat,
      [0x121215, 0x222328, 0x0b0b0d, 0x2d2e33, 0x18191c],
      wallCamo.map
    );
    leftRack.group.rotation.y = Math.PI / 2;
    leftRack.group.position.set(-4.15, 0, -0.8);
    scene.add(leftRack.group);
    disposables.push(...leftRack.disposables);

    const rightRack = buildGarmentRack(
      chromeMat,
      chromeMat,
      [0x1c1c20, 0x2a2b30, 0xd8d5cd, 0x111114, 0x24252a],
      wallCamo.map
    );
    rightRack.group.rotation.y = -Math.PI / 2;
    rightRack.group.position.set(4.15, 0, -0.8);
    scene.add(rightRack.group);
    disposables.push(...rightRack.disposables);

    const sidePedestalGeo = new THREE.BoxGeometry(1.1, 0.68, 1.1);
    disposables.push(sidePedestalGeo);
    for (const xPos of [-4.15, 4.15]) {
      const ped = new THREE.Mesh(sidePedestalGeo, plinthCamoMat);
      ped.position.set(xPos, 0.34, 3.1);
      ped.castShadow = true;
      ped.receiveShadow = true;
      scene.add(ped);
    }

    // Controlled Staged Lighting Rig (starts visible dim twilight, ramps smoothly!)
    const hemiLight = new THREE.HemisphereLight(0xd4deff, 0x18181f, 0.42);
    scene.add(hemiLight);

    const entranceSpot = new THREE.SpotLight(0xfff1dc, 12, 18, Math.PI / 3.4, 0.55, 1.2);
    entranceSpot.position.set(0, 4.75, 9.2);
    entranceSpot.target.position.set(0, 3.6, 6.2);
    scene.add(entranceSpot);
    scene.add(entranceSpot.target);

    const logoSpot = new THREE.SpotLight(0xfff1dc, 8, 22, Math.PI / 4, 0.48, 1.4);
    logoSpot.position.set(0, 4.75, -3.0);
    logoSpot.target.position.set(0, 2.9, -7.2);
    logoSpot.castShadow = !isSoftwareGl;
    logoSpot.shadow.mapSize.set(1024, 1024);
    logoSpot.shadow.bias = -0.0005;
    scene.add(logoSpot);
    scene.add(logoSpot.target);

    const keyDir = new THREE.DirectionalLight(0xffe9cf, 0.45);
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

    const leftAccent = new THREE.PointLight(0xcdd9ff, 2, 12, 1.4);
    leftAccent.position.set(-3.4, 3.4, -0.5);
    scene.add(leftAccent);

    const rightAccent = new THREE.PointLight(0xffe6cc, 2, 12, 1.4);
    rightAccent.position.set(3.4, 3.4, -0.5);
    scene.add(rightAccent);

    // Mount physical 3D CRESCENT Logos on Entrance Lintel, Main Wall, Left Wall, Right Wall, and Plinth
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
        // Entrance facade header 3D logo
        entranceLogo.group.position.set(0, 4.18, 6.46);
        scene.add(entranceLogo.group);
        disposables.push(entranceLogo);

        // Main rear architectural wall 3D logo above central display
        mainWallLogo.group.position.set(0, 2.98, -7.14);
        scene.add(mainWallLogo.group);
        disposables.push(mainWallLogo);

        // Central plinth logo
        plinthLogo.group.position.set(0, 0.23, -1.84);
        scene.add(plinthLogo.group);
        disposables.push(plinthLogo);

        // Left & right camouflage wall 3D signage (share GPU geometries/materials)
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

    // Smooth camera trajectory from boutique exterior entrance -> through open doors -> interior displays -> main wall logo
    const posCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 1.95, 11.4),
      new THREE.Vector3(0, 1.9, 8.2),
      new THREE.Vector3(0, 1.88, 4.8),
      new THREE.Vector3(-1.15, 2.0, 1.6),
      new THREE.Vector3(1.1, 1.92, -0.35),
      new THREE.Vector3(0, 2.02, 1.95),
    ]);

    const lookCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 3.1, 6.2),
      new THREE.Vector3(0, 2.55, 1.5),
      new THREE.Vector3(0, 2.3, -4.0),
      new THREE.Vector3(-2.4, 2.0, -1.8),
      new THREE.Vector3(2.2, 1.95, -2.2),
      new THREE.Vector3(0, 2.5, -7.2),
    ]);

    let pointerX = 0;
    let pointerY = 0;
    const onPointerMove = (e: PointerEvent) => {
      pointerX = (e.clientX / window.innerWidth - 0.5) * 2;
      pointerY = (e.clientY / window.innerHeight - 0.5) * 2;
    };
    window.addEventListener('pointermove', onPointerMove, { passive: true });

    const onResize = () => {
      if (!container || disposed || !ctxGuard.isContextAlive()) return;
      const w = Math.max(320, container.clientWidth || window.innerWidth);
      const h = Math.max(320, container.clientHeight || window.innerHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', onResize);

    const TOUR_DURATION = 6.8;
    let elapsed = 0;
    let finishedNotified = false;
    let lastReportedPct = -1;
    let lastPhase = '';
    const clock = new THREE.Clock();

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
      elapsed = Math.min(TOUR_DURATION, elapsed + delta);
      const rawT = elapsed / TOUR_DURATION;

      // 1. Controlled cinematic architectural lighting ramp + single gentle stabilization dip (no harsh strobe)
      const entranceGlow = smoothstep(0.02, 0.22, rawT);
      const interiorWake = smoothstep(0.16, 0.44, rawT);
      const controlledStabilize =
        rawT > 0.2 && rawT < 0.28
          ? 0.55 + 0.45 * Math.cos(((rawT - 0.2) / 0.08) * Math.PI * 2)
          : 1.0;

      entranceSpot.intensity = 14 + entranceGlow * 28 * controlledStabilize;
      hemiLight.intensity = 0.42 + interiorWake * 0.24;
      keyDir.intensity = 0.45 + interiorWake * 1.1;
      logoSpot.intensity = 10 + interiorWake * 48 * controlledStabilize;
      leftAccent.intensity = 2 + interiorWake * 13;
      rightAccent.intensity = 2 + interiorWake * 13;

      // 2. Boutique double entrance doors smoothly swing open (t = 0.16 to 0.42)
      const doorOpen = smoothstep(0.16, 0.42, rawT);
      const openAngle = doorOpen * (Math.PI * 0.48);
      leftDoorPivot.rotation.y = -openAngle;
      rightDoorPivot.rotation.y = openAngle;

      // 3. Camera path eases cleanly after entrance reveal
      const camT = smoothstep(0.04, 1.0, rawT);
      posCurve.getPoint(camT, _camPos);
      lookCurve.getPoint(camT, _lookAtPos);

      let nextPhase = 'ENTERING BOUTIQUE THRESHOLD';
      if (rawT >= 0.16 && rawT < 0.44) {
        nextPhase = 'ARCHITECTURAL LIGHTS ACTIVE • DOORS OPENING';
      } else if (rawT >= 0.44 && rawT < 0.84) {
        nextPhase = 'REVEALING CRESCENT ARCHIVE & GARMENT RAILS';
      } else if (rawT >= 0.84) {
        nextPhase = 'ENTERING COLLECTION...';
      }
      if (nextPhase !== lastPhase) {
        lastPhase = nextPhase;
        setPhaseLabel(nextPhase);
      }

      // Gentle forward glide during final beat into the product collection
      if (rawT >= 0.86) {
        const endGlide = smoothstep(0.86, 1.0, rawT);
        _camPos.z -= endGlide * 0.65;
      }

      if (rawT >= 1) {
        _camPos.x += pointerX * 0.18;
        _camPos.y += -pointerY * 0.08;
        if (!finishedNotified) {
          finishedNotified = true;
          beginExitToStore(680);
        }
      }

      const pct = Math.round(rawT * 100);
      if (pct !== lastReportedPct && (pct % 4 === 0 || pct === 100)) {
        lastReportedPct = pct;
        setSequenceProgress(pct);
      }

      camera.position.lerp(_camPos, 0.16);
      camera.lookAt(_lookAtPos);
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
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('resize', onResize);
      ctxGuard.detach();
      for (const d of disposables) {
        d.dispose();
      }
      renderer.dispose();
      if (container) container.innerHTML = '';
    };
  }, [beginExitToStore, logoUrl]);

  // Automatic smooth fallback transition if WebGL is unavailable
  useEffect(() => {
    if (!webglUnavailable) return;
    const timer = window.setTimeout(() => {
      beginExitToStore(550);
    }, 1100);
    return () => window.clearTimeout(timer);
  }, [beginExitToStore, webglUnavailable]);

  if (webglUnavailable) {
    return (
      <div className="relative min-h-screen w-full crescent-camo-pattern text-white flex flex-col items-center justify-center p-6">
        <div className="max-w-md w-full bg-[#0B0B0E]/92 border border-[#24242A] p-8 text-center space-y-6">
          <img
            src={logoUrl}
            alt={state.settings.brandName || 'CRESCENT CLUB®'}
            className="h-16 w-auto mx-auto object-contain brightness-0 invert"
          />
          <div className="space-y-2">
            <p className="text-[10px] uppercase tracking-[0.26em] text-[#888892]">
              CRESCENT ARCHIVE BOUTIQUE
            </p>
            <h1 className="text-sm uppercase tracking-[0.22em] font-semibold">
              {state.settings.brandTagline || 'NOT MADE TO BLEND.'}
            </h1>
            <p className="text-xs text-[#9E9EAA]">
              Entering the collection...
            </p>
          </div>
          <button
            type="button"
            onClick={() => beginExitToStore(300)}
            className="w-full inline-flex items-center justify-center gap-2 bg-white text-black hover:bg-[#E5E5E5] py-3 px-6 text-xs font-semibold uppercase tracking-[0.24em] cursor-pointer"
          >
            <span>CONTINUE NOW</span>
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>

        <div
          aria-hidden="true"
          className={`pointer-events-none fixed inset-0 z-50 bg-[#060609] transition-opacity duration-500 ${
            transitioningOut ? 'opacity-100' : 'opacity-0'
          }`}
        />
      </div>
    );
  }

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-[#060609] text-white select-none">
      {/* Isolated 3D WebGL Viewport */}
      <div ref={mountRef} className="absolute inset-0 w-full h-full" />

      {/* Minimal Top HUD */}
      <div className="pointer-events-none absolute top-0 inset-x-0 z-10 flex items-center justify-between px-5 sm:px-8 py-5">
        <div className="bg-[#09090C]/90 border border-[#222228] px-3.5 py-2">
          <p className="text-[10px] uppercase tracking-[0.26em] text-white font-semibold">
            {state.settings.brandName || 'CRESCENT CLUB®'}
          </p>
          <p className="text-[9px] uppercase tracking-[0.22em] text-[#888892] mt-0.5">
            {loadingScene ? 'LOADING 3D BOUTIQUE...' : 'PRIVATE BOUTIQUE EXPERIENCE'}
          </p>
        </div>

        <div className="pointer-events-auto flex items-center gap-2">
          <button
            type="button"
            onClick={() => beginExitToStore(320)}
            className="bg-[#09090C]/90 border border-[#2C2C34] hover:border-white px-3.5 py-2 text-[10px] uppercase tracking-[0.2em] text-[#D4D4DC] hover:text-white transition-colors cursor-pointer"
          >
            SKIP TO PRODUCTS →
          </button>
        </div>
      </div>

      {/* Bottom Dock: Seamless Auto-Transition Progress (No Second Click Needed) */}
      <div className="pointer-events-none absolute bottom-6 inset-x-0 z-10 flex flex-col items-center px-4">
        <div className="w-full max-w-md bg-[#09090C]/92 border border-[#222228] px-6 py-4 text-center space-y-2.5">
          <div className="flex items-center justify-between text-[10px] uppercase tracking-[0.2em] text-[#888892]">
            <span>{phaseLabel}</span>
            <span className="tabular-nums text-white">{sequenceProgress}%</span>
          </div>
          <div className="h-[2px] w-full bg-[#1C1C22] overflow-hidden">
            <div
              className="h-full bg-white transition-all duration-150"
              style={{ width: `${sequenceProgress}%` }}
            />
          </div>
        </div>
      </div>

      {/* Smooth Entry / Exit Cinematic Veil */}
      <div
        aria-hidden="true"
        className={`pointer-events-none fixed inset-0 z-50 bg-[#060609] flex items-center justify-center transition-opacity duration-700 ease-in-out ${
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
    </div>
  );
}

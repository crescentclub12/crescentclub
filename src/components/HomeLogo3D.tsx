import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { DEFAULT_BRAND_LOGO_URL } from '../lib/clubData.ts';
import { isReducedMotionPreferred } from '../lib/introSession.ts';
import { useClub } from '../lib/authContext.tsx';
import { useRouter } from '../lib/router.tsx';
import { createContactShadowTexture } from '../three/camoTextures.ts';
import { buildCrescentLogo3D } from '../three/CrescentLogo3D.ts';
import {
  attachWebGLContextGuard,
  detectSoftwareWebGLFromRenderer,
} from '../three/webglUtils.ts';

interface HomeLogo3DProps {
  className?: string;
  enableSecretTap?: boolean;
}

function isDataSaverActive(): boolean {
  if (typeof navigator === 'undefined') return false;
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  return Boolean(conn?.saveData);
}

export function HomeLogo3D({ className = '', enableSecretTap = true }: HomeLogo3DProps) {
  const { state } = useClub();
  const { navigate } = useRouter();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [fallbackVisible, setFallbackVisible] = useState(false);
  const tapTimestampsRef = useRef<number[]>([]);

  const animateRef = useRef(state.settings.animate3DHomeLogo !== false);
  const speedRef = useRef(state.settings.homeLogoRotationSpeed || 'normal');
  animateRef.current = state.settings.animate3DHomeLogo !== false;
  speedRef.current = state.settings.homeLogoRotationSpeed || 'normal';

  const logoUrl = state.settings.brandLogoUrl || DEFAULT_BRAND_LOGO_URL;
  const show3D = state.settings.show3DHomeLogo !== false;
  const useLightweightFallback = !show3D;

  const handleSecretTap = () => {
    if (!enableSecretTap) return;
    const now = Date.now();
    const recent = tapTimestampsRef.current.filter((t) => now - t <= 2400);
    recent.push(now);
    tapTimestampsRef.current = recent;
    if (recent.length >= 5) {
      tapTimestampsRef.current = [];
      navigate('/admin');
    }
  };

  useEffect(() => {
    if (useLightweightFallback) {
      return;
    }

    const container = containerRef.current;
    if (!container) return;

    let disposed = false;
    let frameId = 0;
    let cleanupScene: (() => void) | null = null;

    const startScene = () => {
      if (disposed || !container) return;

      const width = Math.max(260, container.clientWidth || 440);
      const height = Math.max(180, container.clientHeight || 240);
      const isMobileViewport =
        width < 768 || /iPhone|iPad|iPod|Android/i.test(navigator.userAgent || '');

      let renderer: THREE.WebGLRenderer;
      try {
        renderer = new THREE.WebGLRenderer({
          antialias: true,
          alpha: true,
          powerPreference: 'high-performance',
        });
      } catch {
        setFallbackVisible(true);
        return;
      }

      const isSoftwareGl = detectSoftwareWebGLFromRenderer(renderer);

      const ctxGuard = attachWebGLContextGuard(renderer, () => {
        if (disposed) return;
        cancelAnimationFrame(frameId);
        setFallbackVisible(true);
      });

      if (!ctxGuard.isContextAlive()) {
        ctxGuard.detach();
        renderer.dispose();
        setFallbackVisible(true);
        return;
      }

      const useShadows = !isSoftwareGl && !isMobileViewport;
      renderer.setSize(width, height);
      renderer.setPixelRatio(
        isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, isMobileViewport ? 1.5 : 2)
      );
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.25;
      renderer.shadowMap.enabled = useShadows;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      renderer.domElement.style.display = 'block';

      container.innerHTML = '';
      container.appendChild(renderer.domElement);

      const scene = new THREE.Scene();

      let envTarget: THREE.WebGLRenderTarget | null = null;
      if (!isSoftwareGl && !isMobileViewport) {
        const pmrem = new THREE.PMREMGenerator(renderer);
        const roomEnv = new RoomEnvironment();
        envTarget = pmrem.fromScene(roomEnv, 0.04);
        scene.environment = envTarget.texture;
        roomEnv.dispose();
        pmrem.dispose();
      }

      const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 40);
      camera.position.set(0, 0.25, 5.4);
      camera.lookAt(0, 0, 0);

      const ambientLight = new THREE.AmbientLight(0xffffff, isSoftwareGl ? 1.8 : 1.5);
      scene.add(ambientLight);

      const hemi = new THREE.HemisphereLight(0xffffff, 0xb8bcc8, isSoftwareGl ? 1.4 : 1.2);
      scene.add(hemi);

      const keyLight = new THREE.DirectionalLight(0xffffff, 2.4);
      keyLight.position.set(3.0, 3.8, 4.5);
      keyLight.castShadow = useShadows;
      if (useShadows) {
        keyLight.shadow.mapSize.set(512, 512);
        keyLight.shadow.camera.near = 0.5;
        keyLight.shadow.camera.far = 16;
        keyLight.shadow.camera.left = -3;
        keyLight.shadow.camera.right = 3;
        keyLight.shadow.camera.top = 3;
        keyLight.shadow.camera.bottom = -3;
        keyLight.shadow.bias = -0.0005;
        keyLight.shadow.normalBias = 0.02;
      }
      scene.add(keyLight);

      // Symmetrical Back Key Light so the back retains brilliant white color when rotated 180°
      const backKeyLight = new THREE.DirectionalLight(0xffffff, 2.4);
      backKeyLight.position.set(-3.0, 3.8, -4.5);
      scene.add(backKeyLight);

      // Left Edge Light for side profile when rotated 90°
      const leftLight = new THREE.DirectionalLight(0xffffff, 2.0);
      leftLight.position.set(-4.5, 1.2, 0);
      scene.add(leftLight);

      // Right Edge Light for side profile when rotated 270°
      const rightLight = new THREE.DirectionalLight(0xffffff, 2.0);
      rightLight.position.set(4.5, 1.2, 0);
      scene.add(rightLight);

      // Top Fill Light for consistent top-bevel gleam
      const topFillLight = new THREE.DirectionalLight(0xffffff, 1.4);
      topFillLight.position.set(0, 5.0, 0);
      scene.add(topFillLight);

      const shadowGeo = new THREE.PlaneGeometry(5.5, 2.6);
      const contactShadowTex = useShadows ? null : createContactShadowTexture();
      const shadowMat = useShadows
        ? new THREE.ShadowMaterial({ opacity: 0.45 })
        : new THREE.MeshBasicMaterial({
            map: contactShadowTex,
            transparent: true,
            opacity: 0.5,
            depthWrite: false,
          });
      const shadowPlane = new THREE.Mesh(shadowGeo, shadowMat);
      shadowPlane.rotation.x = -Math.PI / 2;
      shadowPlane.position.y = -1.08;
      shadowPlane.receiveShadow = useShadows;
      scene.add(shadowPlane);

      const pivotGroup = new THREE.Group();
      pivotGroup.position.set(0, 0, 0);
      pivotGroup.rotation.set(0, 0, 0);
      scene.add(pivotGroup);

      const clock = new THREE.Clock();
      let logoResult: { group: THREE.Group; dispose: () => void } | null = null;

      let lastW = width;
      let lastH = height;
      const handleResize = () => {
        if (!container || disposed || !ctxGuard.isContextAlive()) return;
        const w = Math.max(260, container.clientWidth || 440);
        const h = Math.max(180, container.clientHeight || 240);
        if (w === lastW && h === lastH) return;
        lastW = w;
        lastH = h;
        const mobileNow =
          w < 768 || /iPhone|iPad|iPod|Android/i.test(navigator.userAgent || '');
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setPixelRatio(
          isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, mobileNow ? 1.5 : 2)
        );
        renderer.setSize(w, h);
      };
      window.addEventListener('resize', handleResize);
      window.addEventListener('orientationchange', handleResize);
      const resizeObserver =
        typeof ResizeObserver !== 'undefined' ? new ResizeObserver(handleResize) : null;
      resizeObserver?.observe(container);

      const FULL_TURN = Math.PI * 2;
      let isPageHidden = typeof document !== 'undefined' && document.hidden;
      let isIntersecting = true;

      const tick = () => {
        if (disposed || !ctxGuard.isContextAlive() || isPageHidden) return;
        frameId = requestAnimationFrame(tick);
        if (!logoResult) return;
        const delta = Math.min(clock.getDelta(), 0.1);
        const rate =
          speedRef.current === 'slow' ? 0.35 : speedRef.current === 'editorial' ? 0.85 : 0.58;
        pivotGroup.rotation.y = (pivotGroup.rotation.y + delta * rate) % FULL_TURN;
        if (isIntersecting) {
          renderer.render(scene, camera);
        }
      };

      const handleVisibilityChange = () => {
        isPageHidden = document.hidden;
        if (disposed || !ctxGuard.isContextAlive()) return;
        if (isPageHidden) {
          cancelAnimationFrame(frameId);
        } else {
          clock.getDelta();
          cancelAnimationFrame(frameId);
          frameId = requestAnimationFrame(tick);
        }
      };
      document.addEventListener('visibilitychange', handleVisibilityChange);

      let intersectionObserver: IntersectionObserver | null = null;
      if (typeof IntersectionObserver !== 'undefined' && container) {
        intersectionObserver = new IntersectionObserver(
          (entries) => {
            const entry = entries[0];
            if (entry) {
              isIntersecting = entry.isIntersecting;
            }
          },
          { rootMargin: '200px 0px 200px 0px' }
        );
        intersectionObserver.observe(container);
      }

      buildCrescentLogo3D({
        logoUrl,
        renderer,
        targetWidth: 3.35,
        depth: 0.22,
        finish: 'chrome',
        texW: isSoftwareGl ? 384 : 1024,
        gridW: isSoftwareGl ? 64 : 224,
        sliceCount: isSoftwareGl ? 1 : 3,
        lightweight: isSoftwareGl,
        shaderFast: isSoftwareGl,
      })
        .then((res) => {
          if (disposed || !ctxGuard.isContextAlive()) {
            res.dispose();
            return;
          }
          logoResult = res;
          pivotGroup.rotation.set(0, 0, 0);
          pivotGroup.add(res.group);
          if (!isSoftwareGl && !isMobileViewport && ctxGuard.isContextAlive()) {
            renderer.compile(scene, camera);
          }
          if (!ctxGuard.isContextAlive()) {
            setFallbackVisible(true);
            return;
          }
          clock.getDelta();
          renderer.render(scene, camera);
          setFallbackVisible(false);
          if (!isPageHidden) {
            cancelAnimationFrame(frameId);
            frameId = requestAnimationFrame(tick);
          }
        })
        .catch(() => {
          if (!disposed) {
            setFallbackVisible(true);
          }
        });

      cleanupScene = () => {
        cancelAnimationFrame(frameId);
        document.removeEventListener('visibilitychange', handleVisibilityChange);
        window.removeEventListener('resize', handleResize);
        window.removeEventListener('orientationchange', handleResize);
        resizeObserver?.disconnect();
        intersectionObserver?.disconnect();
        ctxGuard.detach();
        if (logoResult) logoResult.dispose();
        shadowGeo.dispose();
        shadowMat.dispose();
        contactShadowTex?.dispose();
        envTarget?.dispose();
        renderer.dispose();
        if (container) container.innerHTML = '';
      };
    };

    startScene();

    return () => {
      disposed = true;
      cleanupScene?.();
    };
  }, [logoUrl, useLightweightFallback]);

  const cursorClass = enableSecretTap ? 'cursor-pointer' : 'cursor-default';

  if (useLightweightFallback) {
    return (
      <div
        onClick={handleSecretTap}
        role="img"
        aria-label={state.settings.brandName || 'CRESCENT CLUB®'}
        className={`relative w-full max-w-[460px] h-[200px] sm:h-[245px] mx-auto flex items-center justify-center ${cursorClass} select-none ${className}`}
      >
        <img
          src={logoUrl}
          alt={state.settings.brandName || 'CRESCENT CLUB®'}
          width={440}
          height={240}
          fetchPriority="high"
          decoding="sync"
          className="h-24 sm:h-28 w-auto object-contain brightness-0 invert"
        />
      </div>
    );
  }

  return (
    <div
      onClick={handleSecretTap}
      role="img"
      aria-label={state.settings.brandName || 'CRESCENT CLUB®'}
      className={`relative w-full max-w-[460px] h-[200px] sm:h-[245px] mx-auto ${cursorClass} select-none ${className}`}
    >
      <div ref={containerRef} className="w-full h-full" />
      {fallbackVisible && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <img
            src={logoUrl}
            alt={state.settings.brandName || 'CRESCENT CLUB®'}
            width={440}
            height={240}
            fetchPriority="high"
            decoding="sync"
            className="h-24 sm:h-28 w-auto object-contain brightness-0 invert"
          />
        </div>
      )}
    </div>
  );
}

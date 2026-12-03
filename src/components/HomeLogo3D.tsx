import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { DEFAULT_BRAND_LOGO_URL } from '../lib/clubData.ts';
import { isReducedMotionPreferred } from '../lib/introSession.ts';
import { useClub } from '../lib/authContext.tsx';
import { useRouter } from '../lib/router.tsx';
import { buildCrescentLogo3D } from '../three/CrescentLogo3D.ts';
import { attachWebGLContextGuard, isSoftwareWebGL } from '../three/webglUtils.ts';

interface HomeLogo3DProps {
  className?: string;
}

export function HomeLogo3D({ className = '' }: HomeLogo3DProps) {
  const { state } = useClub();
  const { navigate } = useRouter();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [fallbackVisible, setFallbackVisible] = useState(false);
  const [loading3D, setLoading3D] = useState(true);
  const tapTimestampsRef = useRef<number[]>([]);

  const animateRef = useRef(state.settings.animate3DHomeLogo !== false);
  const speedRef = useRef(state.settings.homeLogoRotationSpeed || 'normal');
  animateRef.current = state.settings.animate3DHomeLogo !== false;
  speedRef.current = state.settings.homeLogoRotationSpeed || 'normal';

  const logoUrl = state.settings.brandLogoUrl || DEFAULT_BRAND_LOGO_URL;
  const show3D = state.settings.show3DHomeLogo !== false;

  const handleSecretTap = () => {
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
    if (!show3D) {
      setLoading3D(false);
      return;
    }

    const container = containerRef.current;
    if (!container) return;

    let disposed = false;
    let frameId = 0;
    let logoResult: { group: THREE.Group; dispose: () => void } | null = null;
    setLoading3D(true);

    const isSoftwareGl = isSoftwareWebGL();
    const width = Math.max(260, container.clientWidth || 440);
    const height = Math.max(180, container.clientHeight || 240);
    const isMobileViewport =
      width < 768 || /iPhone|iPad|iPod|Android/i.test(navigator.userAgent || '');

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        alpha: true,
        powerPreference: 'high-performance',
      });
    } catch {
      setFallbackVisible(true);
      setLoading3D(false);
      return;
    }

    const ctxGuard = attachWebGLContextGuard(renderer, () => {
      if (disposed) return;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      setFallbackVisible(true);
      setLoading3D(false);
    });

    if (!ctxGuard.isContextAlive()) {
      ctxGuard.detach();
      renderer.dispose();
      setFallbackVisible(true);
      setLoading3D(false);
      return;
    }

    renderer.setSize(width, height);
    renderer.setPixelRatio(
      isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, isMobileViewport ? 1.5 : 2)
    );
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.25;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';

    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();

    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    roomEnv.dispose();
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 40);
    camera.position.set(0, 0.25, 5.4);
    camera.lookAt(0, 0, 0);

    const hemi = new THREE.HemisphereLight(0xdce6ff, 0x16161c, 0.8);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff4e6, 2.8);
    keyLight.position.set(3.2, 4.5, 4.2);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 0.5;
    keyLight.shadow.camera.far = 16;
    keyLight.shadow.camera.left = -3;
    keyLight.shadow.camera.right = 3;
    keyLight.shadow.camera.top = 3;
    keyLight.shadow.camera.bottom = -3;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xbcd0ff, 1.9);
    rimLight.position.set(-4.0, 2.0, -3.5);
    scene.add(rimLight);

    const shadowGeo = new THREE.PlaneGeometry(7, 7);
    const shadowMat = new THREE.ShadowMaterial({ opacity: 0.45 });
    const shadowPlane = new THREE.Mesh(shadowGeo, shadowMat);
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = -1.08;
    shadowPlane.receiveShadow = true;
    scene.add(shadowPlane);

    const pivotGroup = new THREE.Group();
    pivotGroup.position.set(0, 0, 0);
    pivotGroup.rotation.set(0, 0, 0);
    scene.add(pivotGroup);

    const clock = new THREE.Clock();

    buildCrescentLogo3D({
      logoUrl,
      renderer,
      targetWidth: 3.35,
      depth: 0.22,
      finish: 'chrome',
    })
      .then((res) => {
        if (disposed || !ctxGuard.isContextAlive()) {
          res.dispose();
          return;
        }
        logoResult = res;
        pivotGroup.rotation.set(0, 0, 0);
        pivotGroup.add(res.group);
        if (!isSoftwareGl && ctxGuard.isContextAlive()) {
          renderer.compile(scene, camera);
        }
        if (!ctxGuard.isContextAlive()) {
          setFallbackVisible(true);
          setLoading3D(false);
          return;
        }
        clock.getDelta();
        renderer.render(scene, camera);
        setFallbackVisible(false);
        setLoading3D(false);
      })
      .catch(() => {
        if (!disposed) {
          setFallbackVisible(true);
          setLoading3D(false);
        }
      });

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

    const FULL_TURN = Math.PI * 2;
    const reducedMotion = isReducedMotionPreferred();
    let isPageHidden = typeof document !== 'undefined' && document.hidden;

    const tick = () => {
      if (disposed || !ctxGuard.isContextAlive() || isPageHidden) return;
      const delta = Math.min(clock.getDelta(), 0.1);
      if (animateRef.current && !reducedMotion && logoResult) {
        const rate =
          speedRef.current === 'slow' ? 0.3 : speedRef.current === 'editorial' ? 0.85 : 0.56;
        pivotGroup.rotation.y = (pivotGroup.rotation.y + delta * rate) % FULL_TURN;
      }
      renderer.render(scene, camera);
      if (!ctxGuard.isContextAlive()) return;
      if (reducedMotion) return;
      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    const handleVisibilityChange = () => {
      isPageHidden = document.hidden;
      if (disposed || !ctxGuard.isContextAlive()) return;
      if (isPageHidden) {
        cancelAnimationFrame(frameId);
        clearTimeout(frameId);
      } else {
        clock.getDelta();
        tick();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('orientationchange', handleResize);
      resizeObserver?.disconnect();
      ctxGuard.detach();
      if (logoResult) logoResult.dispose();
      shadowGeo.dispose();
      shadowMat.dispose();
      envTarget.dispose();
      renderer.dispose();
      if (container) container.innerHTML = '';
    };
  }, [logoUrl, show3D]);

  if (!show3D) {
    return (
      <div
        onClick={handleSecretTap}
        role="img"
        aria-label={state.settings.brandName || 'CRESCENT CLUB®'}
        className={`relative w-full max-w-[420px] py-8 mx-auto flex items-center justify-center cursor-pointer select-none ${className}`}
      >
        <img
          src={logoUrl}
          alt={state.settings.brandName || 'CRESCENT CLUB®'}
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
      className={`relative w-full max-w-[460px] h-[200px] sm:h-[245px] mx-auto cursor-pointer select-none ${className}`}
    >
      <div ref={containerRef} className="w-full h-full" />
      {(fallbackVisible || loading3D) && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <img
            src={logoUrl}
            alt={state.settings.brandName || 'CRESCENT CLUB®'}
            className={`h-20 sm:h-24 w-auto object-contain brightness-0 invert ${
              loading3D && !fallbackVisible ? 'opacity-30' : 'opacity-100'
            }`}
          />
        </div>
      )}
    </div>
  );
}

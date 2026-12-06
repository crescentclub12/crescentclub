import React, { useEffect, useRef, useState } from 'react';
import type * as THREE from 'three';
import { resolveBrandLogoUrl } from '../lib/clubData.ts';
import { useClub } from '../lib/authContext.tsx';
import { useRouter } from '../lib/router.tsx';
import { computeResponsiveLogoFraming, type LogoBounds } from '../three/logoFraming.ts';
import { attachWebGLContextGuard, isSoftwareWebGL } from '../three/webglUtils.ts';

interface HomeLogo3DProps {
  className?: string;
  /** Overrides the default size classes of the wrapper. */
  sizeClass?: string;
  /** Small header variant: no ground shadow, lower minimum canvas size. */
  compact?: boolean;
  /** Logo width in 3D world units. */
  targetWidth?: number;
  /** Tapping 5 times opens /admin. */
  enableSecretTap?: boolean;
}

export function HomeLogo3D({
  className = '',
  sizeClass,
  compact = false,
  targetWidth = 3.35,
  enableSecretTap = true,
}: HomeLogo3DProps) {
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

  const logoUrl = resolveBrandLogoUrl(state.settings.brandLogoUrl);
  const show3D = state.settings.show3DHomeLogo !== false;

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
    if (!show3D) {
      setLoading3D(false);
      return;
    }

    const container = containerRef.current;
    if (!container) return;

    let disposed = false;
    let bootRafId = 0;
    let frameId = 0;
    let resizeRafId = 0;
    let orientationTimerId = 0;
    let cleanupScene: (() => void) | null = null;
    setLoading3D(true);

    const initScene = async () => {
      try {
        const [THREE, { RoomEnvironment }, { buildCrescentLogo3D }] = await Promise.all([
          import('three'),
          import('three/addons/environments/RoomEnvironment.js'),
          import('../three/CrescentLogo3D.ts'),
        ]);
        if (disposed || !containerRef.current) return;

        const isSoftwareGl = isSoftwareWebGL();

        const getContainerSize = () => {
          const rect = container.getBoundingClientRect();
          const rawW = Math.round(rect.width || container.clientWidth || 0);
          const rawH = Math.round(rect.height || container.clientHeight || 0);
          return {
            w: Math.max(1, rawW || (compact ? 210 : 320)),
            h: Math.max(1, rawH || (compact ? 76 : 180)),
          };
        };

        const getViewportSize = () => {
          const vv = window.visualViewport;
          return {
            vw: Math.round(vv?.width || window.innerWidth || document.documentElement.clientWidth || 375),
            vh: Math.round(vv?.height || window.innerHeight || document.documentElement.clientHeight || 667),
          };
        };

        const initialSize = getContainerSize();

        let renderer: THREE.WebGLRenderer;
        try {
          renderer = new THREE.WebGLRenderer({
            antialias: !isSoftwareGl,
            alpha: true,
            powerPreference: 'high-performance',
          });
        } catch {
          if (!disposed) {
            setFallbackVisible(true);
            setLoading3D(false);
          }
          return;
        }

        let logoResult: { group: THREE.Group; bounds: LogoBounds; dispose: () => void } | null = null;

        const ctxGuard = attachWebGLContextGuard(renderer, () => {
          if (disposed) return;
          cancelAnimationFrame(frameId);
          cancelAnimationFrame(resizeRafId);
          clearTimeout(frameId);
          clearTimeout(orientationTimerId);
          setFallbackVisible(true);
          setLoading3D(false);
        });

        if (!ctxGuard.isContextAlive()) {
          ctxGuard.detach();
          renderer.dispose();
          if (!disposed) {
            setFallbackVisible(true);
            setLoading3D(false);
          }
          return;
        }

        renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
        renderer.setSize(initialSize.w, initialSize.h, false);
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.25;
        renderer.shadowMap.enabled = !isSoftwareGl && !compact;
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

        const camera = new THREE.PerspectiveCamera(34, initialSize.w / initialSize.h, 0.1, 40);
        camera.position.set(0, 0.25, 5.4);
        camera.lookAt(0, 0, 0);

        const hemi = new THREE.HemisphereLight(0xdce6ff, 0x16161c, 0.8);
        scene.add(hemi);

        const keyLight = new THREE.DirectionalLight(0xfff4e6, 2.8);
        keyLight.position.set(3.2, 4.5, 4.2);
        keyLight.castShadow = !isSoftwareGl && !compact;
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
        if (!compact) scene.add(shadowPlane);

        const pivotGroup = new THREE.Group();
        scene.add(pivotGroup);

        let activeBounds: LogoBounds = {
          width: targetWidth,
          height: targetWidth / 2.35,
          depth: compact ? 0.16 : 0.22,
        };
        let lastW = 0;
        let lastH = 0;
        let lastDpr = 0;

        const applyResponsiveFraming = (forceUpdate = false) => {
          if (!container || disposed || !ctxGuard.isContextAlive()) return;
          const { w, h } = getContainerSize();
          const { vw, vh } = getViewportSize();
          const dpr = isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2);

          if (forceUpdate || w !== lastW || h !== lastH || dpr !== lastDpr) {
            lastW = w;
            lastH = h;
            lastDpr = dpr;
            renderer.setPixelRatio(dpr);
            renderer.setSize(w, h, false);
          }

          const framing = computeResponsiveLogoFraming({
            containerWidth: w,
            containerHeight: h,
            viewportWidth: vw,
            viewportHeight: vh,
            bounds: activeBounds,
            fovDeg: 34,
            compact,
          });

          camera.aspect = framing.aspect;
          camera.near = framing.near;
          camera.far = framing.far;
          camera.position.set(0, framing.cameraY, framing.cameraDistance);
          camera.lookAt(0, 0, 0);
          camera.updateProjectionMatrix();

          pivotGroup.scale.setScalar(framing.logoScale);
          shadowPlane.position.y = framing.shadowY;
        };

        applyResponsiveFraming(true);

        const scheduleFramingUpdate = () => {
          if (disposed || resizeRafId) return;
          resizeRafId = requestAnimationFrame(() => {
            resizeRafId = 0;
            applyResponsiveFraming(false);
          });
        };

        const handleOrientationChange = () => {
          scheduleFramingUpdate();
          clearTimeout(orientationTimerId);
          orientationTimerId = window.setTimeout(() => {
            applyResponsiveFraming(true);
          }, 120);
        };

        let resizeObserver: ResizeObserver | null = null;
        if (typeof ResizeObserver !== 'undefined') {
          resizeObserver = new ResizeObserver(() => {
            scheduleFramingUpdate();
          });
          resizeObserver.observe(container);
        }

        window.addEventListener('resize', scheduleFramingUpdate);
        window.addEventListener('orientationchange', handleOrientationChange);
        window.visualViewport?.addEventListener('resize', scheduleFramingUpdate);

        const mobileTexW = initialSize.w < 500 ? 896 : 1280;
        const mobileGridW = initialSize.w < 500 ? 240 : 340;

        buildCrescentLogo3D({
          logoUrl,
          renderer,
          targetWidth,
          depth: compact ? 0.16 : 0.22,
          finish: 'chrome',
          texW: compact ? 768 : mobileTexW,
          gridW: compact ? 200 : mobileGridW,
        })
          .then((res) => {
            if (disposed || !ctxGuard.isContextAlive()) {
              res.dispose();
              return;
            }
            logoResult = res;
            activeBounds = res.bounds;
            pivotGroup.add(res.group);
            applyResponsiveFraming(true);
            if (!isSoftwareGl && ctxGuard.isContextAlive()) {
              renderer.compile(scene, camera);
            }
            if (!ctxGuard.isContextAlive()) {
              setFallbackVisible(true);
              setLoading3D(false);
              return;
            }
            setFallbackVisible(false);
            setLoading3D(false);
          })
          .catch(() => {
            if (!disposed) {
              setFallbackVisible(true);
              setLoading3D(false);
            }
          });

        const clock = new THREE.Clock();

        const handleVisibilityChange = () => {
          if (!document.hidden) {
            clock.getDelta();
            scheduleFramingUpdate();
          }
        };
        document.addEventListener('visibilitychange', handleVisibilityChange);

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
          const delta = Math.min(clock.getDelta(), 0.1);
          if (animateRef.current) {
            const rate =
              speedRef.current === 'slow' ? 0.3 : speedRef.current === 'editorial' ? 0.85 : 0.56;
            pivotGroup.rotation.y += delta * rate;
          }
          renderer.render(scene, camera);
          if (!ctxGuard.isContextAlive()) return;
          if (isSoftwareGl) {
            afterDraw(tick);
          } else {
            frameId = requestAnimationFrame(tick);
          }
        };
        tick();

        cleanupScene = () => {
          cancelAnimationFrame(frameId);
          cancelAnimationFrame(resizeRafId);
          clearTimeout(frameId);
          clearTimeout(orientationTimerId);
          resizeObserver?.disconnect();
          window.removeEventListener('resize', scheduleFramingUpdate);
          window.removeEventListener('orientationchange', handleOrientationChange);
          window.visualViewport?.removeEventListener('resize', scheduleFramingUpdate);
          document.removeEventListener('visibilitychange', handleVisibilityChange);
          ctxGuard.detach();
          if (logoResult) logoResult.dispose();
          shadowGeo.dispose();
          shadowMat.dispose();
          envTarget.dispose();
          renderer.dispose();
          if (container) container.innerHTML = '';
        };
      } catch {
        if (!disposed) {
          setFallbackVisible(true);
          setLoading3D(false);
        }
      }
    };

    // Defer chunk load and WebGL initialization one frame so initial paint and video mount settle first.
    bootRafId = requestAnimationFrame(() => {
      if (!disposed) {
        void initScene();
      }
    });

    return () => {
      disposed = true;
      cancelAnimationFrame(bootRafId);
      cleanupScene?.();
    };
  }, [logoUrl, show3D, compact, targetWidth]);

  if (!show3D) {
    return (
      <div
        onClick={handleSecretTap}
        role="img"
        aria-label={state.settings.brandName || 'CRESCENT CLUB®'}
        className={`relative ${
          sizeClass ?? 'w-full max-w-[420px] py-8'
        } mx-auto flex items-center justify-center cursor-pointer select-none ${className}`}
      >
        <img
          src={logoUrl}
          alt={state.settings.brandName || 'CRESCENT CLUB®'}
          width={858}
          height={382}
          decoding="async"
          fetchPriority="high"
          className="h-20 sm:h-28 max-w-[85%] max-h-[80%] w-auto object-contain brightness-0 invert"
        />
      </div>
    );
  }

  return (
    <div
      onClick={handleSecretTap}
      role="img"
      aria-label={state.settings.brandName || 'CRESCENT CLUB®'}
      className={`relative ${
        sizeClass ?? 'w-full max-w-[460px] h-[200px] sm:h-[245px]'
      } mx-auto cursor-pointer select-none ${className}`}
    >
      <div ref={containerRef} className="w-full h-full" />
      {(fallbackVisible || loading3D) && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <img
            src={logoUrl}
            alt={state.settings.brandName || 'CRESCENT CLUB®'}
            width={858}
            height={382}
            decoding="async"
            fetchPriority="high"
            className={`h-20 sm:h-24 max-w-[85%] max-h-[75%] w-auto object-contain brightness-0 invert ${
              loading3D && !fallbackVisible ? 'opacity-30' : 'opacity-100'
            }`}
          />
        </div>
      )}
    </div>
  );
}

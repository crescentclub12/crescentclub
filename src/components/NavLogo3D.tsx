import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { DEFAULT_BRAND_LOGO_URL } from '../lib/clubData.ts';
import { useClub } from '../lib/authContext.tsx';
import { buildCrescentLogo3D } from '../three/CrescentLogo3D.ts';
import {
  attachWebGLContextGuard,
  detectSoftwareWebGLFromRenderer,
} from '../three/webglUtils.ts';

interface NavLogo3DProps {
  className?: string;
  onReload?: () => void;
}

export function NavLogo3D({ className = '', onReload }: NavLogo3DProps) {
  const { state } = useClub();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [fallbackVisible, setFallbackVisible] = useState(false);

  const logoUrl = state.settings.brandLogoUrl || DEFAULT_BRAND_LOGO_URL;
  const show3D = state.settings.show3DHomeLogo !== false;
  const clickableReload = state.settings.siteEditor?.branding?.navLogoClickableReload !== false;
  const useLightweightFallback = !show3D;

  const handleClick = (e: React.MouseEvent) => {
    e.preventDefault();
    if (!clickableReload) return;
    if (onReload) {
      onReload();
    } else {
      window.location.reload();
    }
  };

  useEffect(() => {
    if (useLightweightFallback) return;

    const container = containerRef.current;
    if (!container) return;

    let disposed = false;
    let frameId = 0;
    let cleanupScene: (() => void) | null = null;

    const startScene = () => {
      if (disposed || !container) return;

      const width = Math.max(90, container.clientWidth || 140);
      const height = Math.max(32, container.clientHeight || 40);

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

      renderer.setSize(width, height);
      renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.2;
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      renderer.domElement.style.display = 'block';

      container.innerHTML = '';
      container.appendChild(renderer.domElement);

      const scene = new THREE.Scene();

      const ambientLight = new THREE.AmbientLight(0xffffff, 1.6);
      scene.add(ambientLight);

      const hemi = new THREE.HemisphereLight(0xffffff, 0xb8bcc8, 1.2);
      scene.add(hemi);

      const keyLight = new THREE.DirectionalLight(0xffffff, 2.4);
      keyLight.position.set(2.5, 3.0, 4.0);
      scene.add(keyLight);

      const backKeyLight = new THREE.DirectionalLight(0xffffff, 2.2);
      backKeyLight.position.set(-2.5, 3.0, -4.0);
      scene.add(backKeyLight);

      const pivotGroup = new THREE.Group();
      pivotGroup.position.set(0, 0, 0);
      scene.add(pivotGroup);

      const camera = new THREE.PerspectiveCamera(32, width / height, 0.1, 20);
      camera.position.set(0, 0, 5.1);
      camera.lookAt(0, 0, 0);

      const clock = new THREE.Clock();
      let logoResult: { group: THREE.Group; dispose: () => void } | null = null;

      const FULL_TURN = Math.PI * 2;
      let isPageHidden = typeof document !== 'undefined' && document.hidden;
      let isIntersecting = true;

      const tick = () => {
        if (disposed || !ctxGuard.isContextAlive() || isPageHidden) return;
        frameId = requestAnimationFrame(tick);
        if (!logoResult) return;
        const delta = Math.min(clock.getDelta(), 0.1);
        pivotGroup.rotation.y = (pivotGroup.rotation.y + delta * 0.55) % FULL_TURN;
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
          { rootMargin: '100px 0px 100px 0px' }
        );
        intersectionObserver.observe(container);
      }

      buildCrescentLogo3D({
        logoUrl,
        renderer,
        targetWidth: 2.8,
        depth: 0.18,
        finish: 'chrome',
        texW: isSoftwareGl ? 256 : 512,
        gridW: isSoftwareGl ? 48 : 96,
        sliceCount: 1,
        lightweight: true,
        shaderFast: true,
      })
        .then((res) => {
          if (disposed || !ctxGuard.isContextAlive()) {
            res.dispose();
            return;
          }
          logoResult = res;
          pivotGroup.rotation.set(0, 0, 0);
          pivotGroup.add(res.group);
          clock.getDelta();
          renderer.render(scene, camera);
          setFallbackVisible(false);
          if (!isPageHidden) {
            cancelAnimationFrame(frameId);
            frameId = requestAnimationFrame(tick);
          }
        })
        .catch(() => {
          if (!disposed) setFallbackVisible(true);
        });

      cleanupScene = () => {
        cancelAnimationFrame(frameId);
        document.removeEventListener('visibilitychange', handleVisibilityChange);
        intersectionObserver?.disconnect();
        ctxGuard.detach();
        if (logoResult) logoResult.dispose();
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

  if (useLightweightFallback || fallbackVisible) {
    return (
      <button
        type="button"
        onClick={handleClick}
        aria-label="Reload products page"
        className={`inline-flex items-center justify-center select-none focus:outline-none cursor-pointer ${className}`}
      >
        <img
          src={logoUrl}
          alt={state.settings.brandName || 'CRESCENT CLUB®'}
          width={140}
          height={36}
          className="h-9 sm:h-10 w-auto object-contain brightness-0 invert"
        />
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      aria-label="Reload products page"
      className={`relative inline-flex items-center justify-center w-[120px] sm:w-[140px] h-9 sm:h-10 select-none focus:outline-none cursor-pointer overflow-visible ${className}`}
    >
      <div ref={containerRef} className="w-full h-full" />
    </button>
  );
}

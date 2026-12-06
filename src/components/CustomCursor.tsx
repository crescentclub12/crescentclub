import React, { useEffect, useRef, useState } from 'react';
import { useRouter } from '../lib/router.tsx';

const INTERACTIVE = 'a, button, [role="button"], [role="tab"], input, select, textarea, label, summary';

function supportsFinePointerCursor(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return (
    window.matchMedia('(hover: hover) and (pointer: fine)').matches &&
    !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * Site-wide custom cursor: the Crescent script logo follows the mouse and
 * grows with a red glow over clickable elements. Disabled on touch devices,
 * for reduced-motion users and on admin/owner pages.
 */
export function CustomCursor() {
  const { path } = useRouter();
  const elRef = useRef<HTMLImageElement | null>(null);
  const [pointerEligible, setPointerEligible] = useState<boolean>(() => supportsFinePointerCursor());
  const routeDisabled = path.startsWith('/admin') || path.startsWith('/owner');
  const active = !routeDisabled && pointerEligible;

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const fineMq = window.matchMedia('(hover: hover) and (pointer: fine)');
    const reduceMq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setPointerEligible(fineMq.matches && !reduceMq.matches);
    sync();
    fineMq.addEventListener?.('change', sync);
    reduceMq.addEventListener?.('change', sync);
    return () => {
      fineMq.removeEventListener?.('change', sync);
      reduceMq.removeEventListener?.('change', sync);
    };
  }, []);

  useEffect(() => {
    if (!active) return;
    const el = elRef.current;
    if (!el) return;

    document.documentElement.classList.add('has-custom-cursor');
    let x = -100, y = -100, hovering = false, pressed = false, visible = false;

    const apply = () => {
      const scale = pressed ? 0.85 : hovering ? 1.3 : 1;
      el.style.opacity = visible ? '1' : '0';
      // the centre of the script logo is the click point
      el.style.transform = `translate3d(${x}px,${y}px,0) translate(-50%,-50%) scale(${scale})`;
      el.style.filter = hovering
        ? 'drop-shadow(0 0 6px rgba(176,18,32,0.95)) drop-shadow(0 0 14px rgba(176,18,32,0.6))'
        : 'drop-shadow(0 0 4px rgba(255,255,255,0.35))';
    };
    const onMove = (e: MouseEvent) => {
      x = e.clientX; y = e.clientY; visible = true;
      hovering = Boolean((e.target as Element | null)?.closest?.(INTERACTIVE));
      apply();
    };
    const onDown = () => { pressed = true; apply(); };
    const onUp = () => { pressed = false; apply(); };
    const onLeave = () => { visible = false; apply(); };

    window.addEventListener('mousemove', onMove, { passive: true });
    window.addEventListener('mousedown', onDown);
    window.addEventListener('mouseup', onUp);
    document.documentElement.addEventListener('mouseleave', onLeave);
    return () => {
      document.documentElement.classList.remove('has-custom-cursor');
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('mouseup', onUp);
      document.documentElement.removeEventListener('mouseleave', onLeave);
    };
  }, [active]);

  if (!active) return null;
  return (
    <img
      ref={elRef}
      src="/assets/cursor-crescent.png"
      alt=""
      aria-hidden="true"
      width={72}
      height={32}
      decoding="async"
      draggable={false}
      className="no-print pointer-events-none fixed left-0 top-0 z-[9999] h-auto w-[72px] opacity-0"
      style={{ transformOrigin: '50% 50%', transition: 'opacity .15s, filter .2s' }}
    />
  );
}

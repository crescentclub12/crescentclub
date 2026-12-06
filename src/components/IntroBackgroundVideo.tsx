import React, { useEffect, useRef, useState } from 'react';

interface IntroBackgroundVideoProps {
  src: string;
  poster?: string;
  paused?: boolean;
}

/**
 * Full-bleed ambient intro video tuned for cross-device mobile autoplay:
 * - Forces DOM `muted`, `defaultMuted`, and `playsInline` properties before calling `.play()`
 * - Fades in only once decoded frame pixels are ready (prevents black decoder flashes over background image)
 * - Unlocks blocked autoplay on first user gesture (Low Power Mode / in-app WebViews)
 * - Pauses when tab is hidden or transitioning away, and resumes cleanly on `visibilitychange` / `pageshow`
 * - Recovers seamlessly if iOS Safari stalls near loop wrap or exits early
 */
export function IntroBackgroundVideo({
  src,
  poster,
  paused = false,
}: IntroBackgroundVideoProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(() =>
    typeof window !== 'undefined'
      ? Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches)
      : false
  );

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    setReducedMotion(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  useEffect(() => {
    setReady(false);
    setFailed(false);
  }, [src]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || reducedMotion || failed) return;

    // iOS Safari and Android WebViews check DOM properties in addition to HTML attributes
    video.muted = true;
    video.defaultMuted = true;
    video.playsInline = true;
    video.setAttribute('muted', '');
    video.setAttribute('playsinline', '');
    video.setAttribute('webkit-playsinline', 'true');

    let disposed = false;
    let unlockBound = false;

    const detachUnlock = () => {
      if (!unlockBound) return;
      unlockBound = false;
      window.removeEventListener('pointerdown', handleUserUnlock);
      window.removeEventListener('touchstart', handleUserUnlock);
      window.removeEventListener('click', handleUserUnlock);
    };

    const handleUserUnlock = () => {
      detachUnlock();
      void attemptPlay();
    };

    const attachUnlock = () => {
      if (unlockBound || disposed) return;
      unlockBound = true;
      window.addEventListener('pointerdown', handleUserUnlock, { passive: true, once: true });
      window.addEventListener('touchstart', handleUserUnlock, { passive: true, once: true });
      window.addEventListener('click', handleUserUnlock, { passive: true, once: true });
    };

    const attemptPlay = async () => {
      if (disposed || paused || document.hidden || failed) return;
      try {
        video.muted = true;
        video.defaultMuted = true;
        const playPromise = video.play();
        if (playPromise && typeof playPromise.then === 'function') {
          await playPromise;
        }
        if (!disposed) {
          detachUnlock();
        }
      } catch {
        // Low Power Mode or strict in-app browser blocked unprompted autoplay; unlock on first tap
        if (!disposed) {
          attachUnlock();
        }
      }
    };

    if (paused) {
      video.pause();
      return () => {
        disposed = true;
        detachUnlock();
      };
    }

    const markReady = () => {
      if (!disposed && video.readyState >= 2) {
        setReady(true);
      }
    };

    const handleCanPlay = () => {
      markReady();
      if (video.paused && !document.hidden && !paused) {
        void attemptPlay();
      }
    };

    const handlePlaying = () => {
      if (!disposed) {
        setReady(true);
        detachUnlock();
      }
    };

    const handleEnded = () => {
      if (disposed || document.hidden || paused) return;
      // Fallback loop guard in case mobile hardware decoder stops at EOF
      try {
        video.currentTime = 0;
        void attemptPlay();
      } catch {
        // Ignore seek errors
      }
    };

    const handleStalled = () => {
      if (disposed || document.hidden || paused) return;
      if (video.paused && video.readyState >= 2) {
        void attemptPlay();
      }
    };

    const handleError = () => {
      if (!disposed) {
        setFailed(true);
        setReady(false);
        detachUnlock();
      }
    };

    const handleVisibilityOrPageShow = () => {
      if (disposed) return;
      if (document.hidden) {
        video.pause();
        return;
      }
      if (!paused) {
        void attemptPlay();
      }
    };

    video.addEventListener('loadeddata', markReady);
    video.addEventListener('canplay', handleCanPlay);
    video.addEventListener('playing', handlePlaying);
    video.addEventListener('ended', handleEnded);
    video.addEventListener('stalled', handleStalled);
    video.addEventListener('error', handleError);
    document.addEventListener('visibilitychange', handleVisibilityOrPageShow);
    window.addEventListener('pageshow', handleVisibilityOrPageShow);

    if (video.readyState >= 2) {
      setReady(true);
    }
    void attemptPlay();

    return () => {
      disposed = true;
      detachUnlock();
      video.pause();
      video.removeEventListener('loadeddata', markReady);
      video.removeEventListener('canplay', handleCanPlay);
      video.removeEventListener('playing', handlePlaying);
      video.removeEventListener('ended', handleEnded);
      video.removeEventListener('stalled', handleStalled);
      video.removeEventListener('error', handleError);
      document.removeEventListener('visibilitychange', handleVisibilityOrPageShow);
      window.removeEventListener('pageshow', handleVisibilityOrPageShow);
    };
  }, [src, paused, reducedMotion, failed]);

  if (reducedMotion || failed) {
    return null;
  }

  return (
    <video
      ref={videoRef}
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 h-full w-full object-cover transition-opacity duration-500 ${
        ready ? 'opacity-90' : 'opacity-0'
      }`}
      src={src}
      poster={poster}
      autoPlay
      muted
      loop
      playsInline
      disableRemotePlayback
      preload="auto"
    />
  );
}

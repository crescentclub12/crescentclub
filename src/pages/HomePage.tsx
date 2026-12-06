import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Lock, Mail, Phone, X } from 'lucide-react';
import { AnnouncementMarquee } from '../components/AnnouncementMarquee.tsx';
import { InternationalPhoneInput } from '../components/InternationalPhoneInput.tsx';
import { computeCountdown } from '../lib/clubData.ts';
import { ScheduledPromoBanner } from '../components/ScheduledPromoBanner.tsx';
import { normalizeWebsiteEditorConfig, sanitizeSafeUrl } from '../config/websiteEditorSchema.ts';
import { editorText } from '../lib/editorText.ts';
import { useClub } from '../lib/authContext.tsx';
import { useRouter } from '../lib/router.tsx';
import { HomeLogo3D } from '../components/HomeLogo3D.tsx';

function pad2(value: number) {
  return String(Math.max(0, value)).padStart(2, '0');
}

const HomeCountdown = memo(function HomeCountdown({
  targetIso,
  timezone,
  title,
}: {
  targetIso?: string;
  timezone?: string;
  title: string;
}) {
  const [countdown, setCountdown] = useState(() =>
    computeCountdown(targetIso || '', timezone || '')
  );

  useEffect(() => {
    setCountdown(computeCountdown(targetIso || '', timezone || ''));
    const interval = window.setInterval(() => {
      setCountdown(computeCountdown(targetIso || '', timezone || ''));
    }, 1000);
    return () => window.clearInterval(interval);
  }, [targetIso, timezone]);

  const countdownLabel = `${pad2(countdown.days)}D ${pad2(countdown.hours)}H ${pad2(
    countdown.minutes
  )}M ${pad2(countdown.seconds)}S`;

  return (
    <p
      aria-label="Next drop countdown"
      className="font-mono-tabular text-[10px] uppercase tracking-[0.26em] text-[#6E6E78] tabular-nums text-center"
    >
      {countdown.expired ? 'DROP WINDOW OPEN' : `${title.toUpperCase()} · ${countdownLabel}`}
    </p>
  );
});

export function HomePage() {
  const {
    state,
    adminStatus,
    ownerStatus,
    authInitialized,
    canAccessStore,
    unlockWithCode,
    registerSubscriber,
  } = useClub();
  const { navigate } = useRouter();
  const { settings } = state;
  const homepage = useMemo(
    () => normalizeWebsiteEditorConfig(settings.siteEditor).homepage,
    [settings.siteEditor]
  );
  const homeBg = sanitizeSafeUrl(homepage.desktopBackgroundUrl) || '/assets/crescent-store-bg.jpg';
  const enterLabel = editorText(homepage.enterStoreButtonText, 'homepage', 'enterStoreButtonText', 'ENTER');
  const countdownTitle = editorText(homepage.countdownLabel, 'homepage', 'countdownLabel', 'NEXT DROP');
  const gatePlaceholder = editorText(homepage.gateInputPlaceholder, 'homepage', 'gateInputPlaceholder', 'ENTER ACCESS PASSWORD');
  const gateSubmit = editorText(homepage.gateSubmitLabel, 'homepage', 'gateSubmitLabel', 'ENTER');

  const [regMode, setRegMode] = useState<'email' | 'phone'>('email');
  const [emailInput, setEmailInput] = useState('');
  const [countryCode, setCountryCode] = useState('MA');
  const [nationalPhone, setNationalPhone] = useState('');
  const [regStatus, setRegStatus] = useState<{
    type: 'idle' | 'loading' | 'success' | 'error';
    message: string;
  }>({ type: 'idle', message: '' });

  const [accessCodeInput, setAccessCodeInput] = useState('');
  const [codeError, setCodeError] = useState('');
  const [verifyingCode, setVerifyingCode] = useState(false);
  const [enteringTarget, setEnteringTarget] = useState<string | null>(null);
  const enterTimerRef = useRef<number | null>(null);
  const [gateOpen, setGateOpen] = useState(false);
  const [requestOpen, setRequestOpen] = useState(false);

  const bgVideoRef = useRef<HTMLVideoElement | null>(null);
  const playPendingRef = useRef(false);
  const [videoError, setVideoError] = useState(false);

  useEffect(() => {
    return () => {
      if (enterTimerRef.current) {
        window.clearTimeout(enterTimerRef.current);
      }
    };
  }, []);

  // Enforce muted + playsinline HTML attributes synchronously on DOM mount so iOS/Android
  // evaluate autoplay eligibility before the browser checks unmuted media rules.
  const bindVideoRef = useCallback((el: HTMLVideoElement | null) => {
    bgVideoRef.current = el;
    if (!el) return;
    el.muted = true;
    el.defaultMuted = true;
    el.volume = 0;
    el.playsInline = true;
    el.loop = true;
    el.autoplay = true;
    el.setAttribute('muted', '');
    el.setAttribute('playsinline', '');
    el.setAttribute('webkit-playsinline', 'true');
    el.setAttribute('autoplay', '');
  }, []);

  const attemptVideoPlayback = useCallback(async () => {
    const video = bgVideoRef.current;
    if (!video || playPendingRef.current || document.hidden || video.error) return false;
    video.muted = true;
    video.defaultMuted = true;
    video.volume = 0;
    video.playsInline = true;
    video.loop = true;
    video.setAttribute('muted', '');
    video.setAttribute('playsinline', '');
    video.setAttribute('webkit-playsinline', 'true');

    if (!video.paused && !video.ended) {
      return true;
    }

    playPendingRef.current = true;
    try {
      const playPromise = video.play();
      if (playPromise && typeof playPromise.then === 'function') {
        await playPromise;
      }
      return true;
    } catch {
      return false;
    } finally {
      playPendingRef.current = false;
    }
  }, []);

  useEffect(() => {
    const video = bgVideoRef.current;
    if (!video || videoError) return;

    let disposed = false;
    let orientationTimerId = 0;
    let gestureArmed = false;

    const detachGestureUnlock = () => {
      if (!gestureArmed) return;
      gestureArmed = false;
      window.removeEventListener('touchstart', handleFirstGesture, true);
      window.removeEventListener('pointerdown', handleFirstGesture, true);
      window.removeEventListener('keydown', handleFirstGesture, true);
    };

    const handleFirstGesture = () => {
      if (disposed || document.hidden) return;
      void tryPlay(false);
    };

    const armGestureUnlock = () => {
      if (disposed || gestureArmed) return;
      gestureArmed = true;
      window.addEventListener('touchstart', handleFirstGesture, { passive: true, capture: true });
      window.addEventListener('pointerdown', handleFirstGesture, { passive: true, capture: true });
      window.addEventListener('keydown', handleFirstGesture, { passive: true, capture: true });
    };

    const tryPlay = async (allowGestureArm = true) => {
      if (disposed || document.hidden || video.error) return;
      const started = await attemptVideoPlayback();
      if (disposed) return;
      if (started) {
        detachGestureUnlock();
      } else if (allowGestureArm) {
        armGestureUnlock();
      }
    };

    const handlePlaying = () => {
      if (!disposed) {
        setVideoError(false);
        detachGestureUnlock();
      }
    };

    const handleReady = () => {
      if (!disposed && video.paused && !document.hidden) {
        void tryPlay();
      }
    };

    const handleEnded = () => {
      if (disposed || document.hidden) return;
      try {
        video.currentTime = 0;
      } catch {
        // Ignore seek errors while stream settles
      }
      void tryPlay();
    };

    const handleError = () => {
      if (!disposed) {
        detachGestureUnlock();
        setVideoError(true);
      }
    };

    const handleVisibilityChange = () => {
      if (disposed) return;
      if (document.hidden) {
        if (!video.paused) video.pause();
      } else {
        void tryPlay();
      }
    };

    const handleResumeEvent = () => {
      if (!disposed && !document.hidden && video.paused) {
        void tryPlay();
      }
    };

    const handleOrientationChange = () => {
      if (disposed || document.hidden) return;
      window.clearTimeout(orientationTimerId);
      orientationTimerId = window.setTimeout(() => {
        if (!disposed && !document.hidden && video.paused) {
          void tryPlay();
        }
      }, 120);
    };

    video.addEventListener('playing', handlePlaying);
    video.addEventListener('loadedmetadata', handleReady);
    video.addEventListener('loadeddata', handleReady);
    video.addEventListener('canplay', handleReady);
    video.addEventListener('ended', handleEnded);
    video.addEventListener('error', handleError);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pageshow', handleResumeEvent);
    window.addEventListener('focus', handleResumeEvent);
    window.addEventListener('orientationchange', handleOrientationChange);

    void tryPlay();

    return () => {
      disposed = true;
      window.clearTimeout(orientationTimerId);
      detachGestureUnlock();
      video.pause();
      video.removeEventListener('playing', handlePlaying);
      video.removeEventListener('loadedmetadata', handleReady);
      video.removeEventListener('loadeddata', handleReady);
      video.removeEventListener('canplay', handleReady);
      video.removeEventListener('ended', handleEnded);
      video.removeEventListener('error', handleError);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pageshow', handleResumeEvent);
      window.removeEventListener('focus', handleResumeEvent);
      window.removeEventListener('orientationchange', handleOrientationChange);
    };
  }, [attemptVideoPlayback, videoError]);

  const smoothNavigate = (target: string) => {
    if (enteringTarget) return;
    setEnteringTarget(target);
    enterTimerRef.current = window.setTimeout(() => {
      navigate(target);
    }, 260);
  };

  const handleEarlyAccessSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (regStatus.type === 'loading') return;
    setRegStatus({ type: 'loading', message: 'Submitting request...' });
    const res = await registerSubscriber({
      mode: regMode,
      email: emailInput,
      countryCode,
      nationalPhone,
    });
    if (!res.ok) {
      setRegStatus({ type: 'error', message: res.error || 'Could not register.' });
      return;
    }
    if (regMode === 'email') setEmailInput('');
    else setNationalPhone('');

    setRegStatus({
      type: 'success',
      message:
        res.emailNote ||
        'Request received. Once approved, your Early Access password will be delivered at the scheduled drop time.',
    });
  };

  const handleCodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (verifyingCode || enteringTarget) return;
    setCodeError('');
    setVerifyingCode(true);
    try {
      const res = await unlockWithCode(accessCodeInput);
      if (!res.ok) {
        setCodeError(res.error || 'Invalid Early Access password.');
        return;
      }
      if (
        settings.storeOpen === false &&
        !adminStatus.authenticated &&
        !ownerStatus.authenticated
      ) {
        smoothNavigate('/closed');
        return;
      }
      smoothNavigate('/store');
    } finally {
      setVerifyingCode(false);
    }
  };

  const isStoreClosedForPublic =
    settings.storeOpen === false && !adminStatus.authenticated && !ownerStatus.authenticated;

  const handleEnter = () => {
    if (!authInitialized || enteringTarget) return;
    if (isStoreClosedForPublic) {
      smoothNavigate('/closed');
      return;
    }
    if (canAccessStore) {
      smoothNavigate('/store');
      return;
    }
    setGateOpen(true);
  };

  return (
    <div className="relative min-h-[100svh] overflow-hidden bg-[#030304] text-white flex flex-col">
      {/* Full-bleed background (chains + smoke) — scales to any screen */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-cover bg-center"
        style={{ backgroundImage: `url('${homeBg}')` }}
      />
      {!videoError && (
        <video
          ref={bindVideoRef}
          aria-hidden="true"
          width={702}
          height={396}
          className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-90"
          src="/assets/intro-bg.mp4"
          poster={homeBg}
          autoPlay
          muted
          loop
          playsInline
          preload="auto"
          disablePictureInPicture
          disableRemotePlayback
        />
      )}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-black/30" />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_50%,rgba(0,0,0,0)_40%,rgba(0,0,0,0.6)_100%)]"
      />
      <div className="relative z-10">
        <AnnouncementMarquee spacerWhenHidden transparent />
        <ScheduledPromoBanner placement="homepage_banner" />
      </div>

      {/* Full-screen chrome intro: logo artwork + centered ENTER */}
      <main className="relative z-10 flex-1 flex flex-col items-center justify-center px-4 py-4 sm:py-6 gap-4 sm:gap-8">
        <h1 className="sr-only">{settings.brandName || 'CRESCENT CLUB®'}</h1>

        <HomeLogo3D
          enableSecretTap={false}
          targetWidth={4.4}
          sizeClass="w-[min(94vw,900px)] h-[min(44svh,58vw,400px)] min-h-[140px]"
        />

        <div className="flex flex-col items-center gap-4 sm:gap-5">
          <button
            type="button"
            onClick={handleEnter}
            disabled={!authInitialized || Boolean(enteringTarget)}
            className="group relative inline-flex items-center gap-4 border border-white/70 bg-black/45 backdrop-blur-sm px-10 sm:px-14 py-3.5 font-mono-tabular text-[11px] sm:text-xs font-semibold uppercase tracking-[0.5em] text-white transition-all duration-300 hover:bg-white hover:text-black hover:tracking-[0.6em] disabled:opacity-60 cursor-pointer"
          >
            <span aria-hidden="true" className="text-[10px] opacity-70">✦</span>
            <span className="-mr-[0.5em]">
              {!authInitialized ? '...' : enteringTarget ? 'ENTERING' : enterLabel.toUpperCase()}
            </span>
            <span aria-hidden="true" className="text-[10px] opacity-70">✦</span>
          </button>

          {homepage.showTagline !== false && (
            <p className="font-mono-tabular text-[10px] uppercase tracking-[0.34em] text-[#8A8A94] text-center">
              {settings.brandTagline || 'NOT MADE TO BLEND.'}
            </p>
          )}

          {settings.showCountdown && (
            <HomeCountdown
              targetIso={settings.countdownTargetIso}
              timezone={settings.countdownTimezone}
              title={countdownTitle}
            />
          )}
        </div>

        {/* Access gate (only when the store is locked) */}
        {gateOpen && (
          <div
            className="absolute inset-0 z-20 flex items-center justify-center bg-black/70 backdrop-blur-sm px-5"
            role="dialog"
            aria-modal="true"
            aria-label="Early access"
          >
            <div className="relative w-full max-w-sm border border-[#2A2A32] bg-[#08080B]/95 p-6 space-y-5">
              <button
                type="button"
                aria-label="Close"
                onClick={() => {
                  setGateOpen(false);
                  setRequestOpen(false);
                }}
                className="absolute right-3 top-3 p-1.5 text-[#888892] hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>

              <form onSubmit={handleCodeSubmit} className="space-y-3">
                <div className="flex items-center justify-center gap-1.5 font-mono-tabular text-[10px] uppercase tracking-[0.22em] text-[#B0B0BA]">
                  <Lock className="h-3 w-3" />
                  <span>Early access password</span>
                </div>
                <input
                  type="password"
                  autoFocus
                  disabled={verifyingCode || Boolean(enteringTarget)}
                  value={accessCodeInput}
                  onChange={(e) => {
                    setAccessCodeInput(e.target.value);
                    if (codeError) setCodeError('');
                  }}
                  placeholder={gatePlaceholder.toUpperCase()}
                  className="w-full bg-[#060608] border border-[#26262C] px-3.5 py-3 text-xs text-white tracking-[0.18em] uppercase placeholder:text-[#666670] placeholder:tracking-[0.14em] focus:border-white focus:outline-none transition-colors disabled:opacity-60"
                />
                <button
                  type="submit"
                  disabled={verifyingCode || Boolean(enteringTarget)}
                  className="w-full bg-white text-black hover:bg-[#E5E5E5] py-3 font-mono-tabular text-[11px] font-semibold uppercase tracking-[0.3em] transition-colors disabled:opacity-60 cursor-pointer"
                >
                  {enteringTarget ? 'ENTERING...' : verifyingCode ? 'VERIFYING...' : gateSubmit.toUpperCase()}
                </button>
                {codeError && <p className="text-xs text-red-400 tracking-wide">{codeError}</p>}
              </form>

              {settings.showEarlyAccessForm && (
                <div className="border-t border-[#1E1E24] pt-4 space-y-3">
                  <button
                    type="button"
                    onClick={() => setRequestOpen((v) => !v)}
                    className="w-full font-mono-tabular text-[10px] uppercase tracking-[0.24em] text-[#9A9AA6] hover:text-white transition-colors cursor-pointer"
                  >
                    {requestOpen ? 'Hide request form' : 'No password? Request early access'}
                  </button>

                  {requestOpen && (
                    <div className="space-y-3">
                      <div className="grid grid-cols-2 gap-1.5 bg-[#050507] border border-[#1E1E24] p-1">
                        {(
                          [
                            ['email', 'EMAIL', Mail],
                            ['phone', 'INTL PHONE', Phone],
                          ] as const
                        ).map(([mode, label, Icon]) => (
                          <button
                            key={mode}
                            type="button"
                            onClick={() => {
                              setRegMode(mode);
                              setRegStatus({ type: 'idle', message: '' });
                            }}
                            className={`flex items-center justify-center gap-1.5 py-2 text-[10px] uppercase tracking-[0.18em] transition-colors cursor-pointer ${
                              regMode === mode
                                ? 'bg-white text-black font-semibold'
                                : 'text-[#888892] hover:text-white'
                            }`}
                          >
                            <Icon className="h-3 w-3" />
                            <span>{label}</span>
                          </button>
                        ))}
                      </div>

                      <form onSubmit={handleEarlyAccessSubmit} className="space-y-2.5">
                        {regMode === 'email' ? (
                          <input
                            type="email"
                            value={emailInput}
                            onChange={(e) => setEmailInput(e.target.value)}
                            placeholder="name@example.com"
                            aria-label="Email address"
                            className="w-full bg-[#060608] border border-[#26262C] px-3.5 py-3 text-xs text-white placeholder:text-[#666670] focus:border-white focus:outline-none transition-colors"
                          />
                        ) : (
                          <InternationalPhoneInput
                            countryCode={countryCode}
                            nationalPhone={nationalPhone}
                            onCountryChange={setCountryCode}
                            onPhoneChange={setNationalPhone}
                          />
                        )}
                        <button
                          type="submit"
                          disabled={regStatus.type === 'loading'}
                          className="w-full border border-white/70 hover:bg-white hover:text-black py-3 font-mono-tabular text-[11px] font-semibold uppercase tracking-[0.24em] transition-colors disabled:opacity-50 cursor-pointer"
                        >
                          {regStatus.type === 'loading' ? 'SUBMITTING...' : 'REQUEST PASSWORD'}
                        </button>
                      </form>

                      {regStatus.type !== 'idle' && (
                        <div
                          className={`flex items-start gap-2 text-xs leading-relaxed ${
                            regStatus.type === 'error' ? 'text-red-400' : 'text-[#D4D4DC]'
                          }`}
                        >
                          {regStatus.type === 'success' && (
                            <Check className="h-4 w-4 shrink-0 text-white mt-0.5" />
                          )}
                          <span>{regStatus.message}</span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </main>

      <footer className="relative z-10 bg-transparent py-4 px-6 text-center">
        <p className="font-mono-tabular text-[10px] uppercase tracking-[0.24em] text-[#6E6E78]">
          © {new Date().getFullYear()} {settings.brandName || 'CRESCENT CLUB®'} —{' '}
          {settings.brandTagline || 'NOT MADE TO BLEND.'}
        </p>
      </footer>

      {/* Smooth Transition Overlay */}
      <div
        aria-hidden="true"
        className={`pointer-events-none fixed inset-0 z-50 bg-[#030304] transition-opacity duration-300 ${
          enteringTarget ? 'opacity-100' : 'opacity-0'
        }`}
      />
    </div>
  );
}

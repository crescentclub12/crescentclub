import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { ArrowRight, Check, Lock, Mail, Phone } from 'lucide-react';
import { AnnouncementMarquee } from '../components/AnnouncementMarquee.tsx';
import { CrescentBackdrop } from '../components/CrescentBackdrop.tsx';
import { InternationalPhoneInput } from '../components/InternationalPhoneInput.tsx';
import { StoreFooterExtras } from '../components/StoreFooterExtras.tsx';
import { computeCountdown } from '../lib/clubData.ts';
import { markBoutiqueIntroCompleted } from '../lib/introSession.ts';
import { useClub } from '../lib/authContext.tsx';
import { useRouter } from '../lib/router.tsx';

const HomeLogo3D = lazy(() =>
  import('../components/HomeLogo3D.tsx').then((m) => ({ default: m.HomeLogo3D }))
);

function pad2(value: number) {
  return String(Math.max(0, value)).padStart(2, '0');
}

export function HomePage() {
  const {
    state,
    adminStatus,
    ownerStatus,
    authInitialized,
    clubStateLoaded,
    canAccessStore,
    unlockWithCode,
    registerSubscriber,
  } = useClub();
  const { navigate } = useRouter();
  const { settings } = state;

  const [countdown, setCountdown] = useState(() =>
    computeCountdown(settings.countdownTargetIso, settings.countdownTimezone)
  );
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

  useEffect(() => {
    return () => {
      if (enterTimerRef.current) {
        window.clearTimeout(enterTimerRef.current);
      }
    };
  }, []);

  const ready = authInitialized && clubStateLoaded;

  const smoothNavigate = (target: string, skipIntro = false) => {
    if (enteringTarget) return;
    if (skipIntro) {
      markBoutiqueIntroCompleted();
    }
    setEnteringTarget(target);
    enterTimerRef.current = window.setTimeout(() => {
      navigate(target);
    }, 260);
  };

  useEffect(() => {
    setCountdown(computeCountdown(settings.countdownTargetIso, settings.countdownTimezone));
    if (!settings.showCountdown) return;
    const interval = window.setInterval(() => {
      setCountdown(computeCountdown(settings.countdownTargetIso, settings.countdownTimezone));
    }, 1000);
    return () => window.clearInterval(interval);
  }, [settings.countdownTargetIso, settings.countdownTimezone, settings.showCountdown]);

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
      const shouldPlayIntro = settings.showBoutiqueIntro !== false;
      smoothNavigate(shouldPlayIntro ? '/boutique' : '/store');
    } finally {
      setVerifyingCode(false);
    }
  };

  const isStoreClosedForPublic =
    settings.storeOpen === false && !adminStatus.authenticated && !ownerStatus.authenticated;

  return (
    <CrescentBackdrop>
      <AnnouncementMarquee spacerWhenHidden />

      <main className="flex-1 flex flex-col items-center justify-start px-5 pt-8 sm:pt-14 pb-12">
        <div className="w-full max-w-md flex flex-col items-center text-center space-y-7">
          {/* 3D CRESCENT Logo + Brand Identity */}
          <div className="w-full space-y-2 flex flex-col items-center">
            <Suspense
              fallback={
                <div
                  aria-hidden="true"
                  className="w-full max-w-[460px] h-[200px] sm:h-[245px] mx-auto"
                />
              }
            >
              <HomeLogo3D />
            </Suspense>
            <div className="space-y-1.5">
              <h1 className="text-xs sm:text-sm font-semibold uppercase tracking-[0.34em] text-white">
                {settings.brandName || 'CRESCENT CLUB®'}
              </h1>
              <p className="text-[11px] uppercase tracking-[0.26em] text-[#A3A3AF]">
                {settings.brandTagline || 'NOT MADE TO BLEND.'}
              </p>
            </div>
          </div>

          {/* Optional Scheduled Drop Countdown (only after backend load, when explicitly enabled by Admin & active) */}
          {ready && settings.showCountdown === true && !countdown.expired && (
            <section
              aria-label="Drop countdown"
              className="w-full bg-[#09090C]/88 border border-[#222228] p-5"
            >
              <p className="text-[10px] uppercase tracking-[0.26em] text-[#888892] mb-3.5">
                NEXT DROP COUNTDOWN
              </p>
              <div className="grid grid-cols-4 gap-2 sm:gap-3">
                {[
                  { label: 'DAYS', value: pad2(countdown.days) },
                  { label: 'HRS', value: pad2(countdown.hours) },
                  { label: 'MIN', value: pad2(countdown.minutes) },
                  { label: 'SEC', value: pad2(countdown.seconds) },
                ].map((unit) => (
                  <div
                    key={unit.label}
                    className="bg-[#050507]/90 border border-[#1E1E24] py-3 px-2 flex flex-col items-center"
                  >
                    <span className="font-mono-tabular text-2xl sm:text-3xl font-medium tracking-tight text-white">
                      {unit.value}
                    </span>
                    <span className="mt-1 text-[9px] uppercase tracking-[0.22em] text-[#888892]">
                      {unit.label}
                    </span>
                  </div>
                ))}
              </div>
              <p className="mt-3 text-[10px] uppercase tracking-[0.2em] text-[#666670]">
                {settings.countdownTimezone || 'Morocco/Casablanca'}
              </p>
            </section>
          )}

          {/* Single Unified Early Access Request System (reserved slot during hydration prevents CLS) */}
          {!ready && settings.showEarlyAccessForm && !canAccessStore && !isStoreClosedForPublic && (
            <section
              aria-hidden="true"
              className="w-full min-h-[268px] bg-[#09090C]/90 border border-[#222228] p-5 sm:p-6 flex flex-col justify-center items-center"
            >
              <p className="text-[10px] uppercase tracking-[0.24em] text-[#666670]">
                LOADING DROP ACCESS...
              </p>
            </section>
          )}

          {ready && settings.showEarlyAccessForm && !canAccessStore && !isStoreClosedForPublic && (
            <section
              aria-label="Early access registration"
              className="w-full min-h-[268px] bg-[#09090C]/90 border border-[#222228] p-5 sm:p-6 space-y-4 text-left"
            >
              <div className="space-y-1 text-center">
                <h2 className="text-[11px] font-semibold uppercase tracking-[0.22em] text-white">
                  REQUEST EARLY ACCESS
                </h2>
                <p className="text-xs text-[#9A9AA6]">
                  Register with your email or international phone number for private drop access.
                </p>
              </div>

              {/* Email vs International Phone Toggle */}
              <div className="grid grid-cols-2 gap-1.5 bg-[#050507] border border-[#1E1E24] p-1">
                <button
                  type="button"
                  onClick={() => {
                    setRegMode('email');
                    setRegStatus({ type: 'idle', message: '' });
                  }}
                  className={`flex items-center justify-center gap-1.5 py-2 text-[10px] uppercase tracking-[0.18em] transition-colors cursor-pointer ${
                    regMode === 'email'
                      ? 'bg-white text-black font-semibold'
                      : 'text-[#888892] hover:text-white'
                  }`}
                >
                  <Mail className="h-3 w-3" />
                  <span>EMAIL</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRegMode('phone');
                    setRegStatus({ type: 'idle', message: '' });
                  }}
                  className={`flex items-center justify-center gap-1.5 py-2 text-[10px] uppercase tracking-[0.18em] transition-colors cursor-pointer ${
                    regMode === 'phone'
                      ? 'bg-white text-black font-semibold'
                      : 'text-[#888892] hover:text-white'
                  }`}
                >
                  <Phone className="h-3 w-3" />
                  <span>INTL PHONE</span>
                </button>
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
                  className="w-full bg-white text-black hover:bg-[#E5E5E5] py-3 px-4 text-[11px] font-semibold uppercase tracking-[0.2em] transition-colors disabled:opacity-50 cursor-pointer"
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
            </section>
          )}

          {/* Store Closed Notice OR Early Access Password Gate OR Direct Entry */}
          <section className="w-full min-h-[108px] flex flex-col justify-center space-y-3 bg-[#09090C]/90 border border-[#222228] p-5">
            {!ready ? (
              <div className="py-3 text-center">
                <p className="text-[10px] uppercase tracking-[0.24em] text-[#888892]">
                  VERIFYING ACCESS...
                </p>
              </div>
            ) : isStoreClosedForPublic ? (
              <div className="space-y-3">
                <p className="text-[10px] uppercase tracking-[0.24em] text-[#FBB03B]">
                  STORE CURRENTLY CLOSED
                </p>
                <p className="text-xs text-[#A3A3AF] leading-relaxed">
                  {settings.closedMessage}
                </p>
                <button
                  type="button"
                  onClick={() => navigate('/closed')}
                  className="w-full border border-[#2C2C34] hover:border-white py-3 text-[11px] uppercase tracking-[0.2em] text-white transition-colors cursor-pointer"
                >
                  VIEW STORE STATUS
                </button>
              </div>
            ) : canAccessStore ? (
              <div className="space-y-2.5">
                <button
                  type="button"
                  disabled={Boolean(enteringTarget)}
                  onClick={() =>
                    smoothNavigate(settings.showBoutiqueIntro !== false ? '/boutique' : '/store')
                  }
                  className="w-full inline-flex items-center justify-center gap-2.5 bg-white text-black hover:bg-[#E5E5E5] py-3.5 px-6 text-xs font-semibold uppercase tracking-[0.24em] transition-colors disabled:opacity-60 cursor-pointer"
                >
                  <span>
                    {enteringTarget
                      ? 'ENTERING...'
                      : settings.showBoutiqueIntro !== false
                      ? 'ENTER BOUTIQUE'
                      : 'ENTER STORE'}
                  </span>
                  <ArrowRight className="h-4 w-4" />
                </button>
                {settings.showBoutiqueIntro !== false && (
                  <button
                    type="button"
                    disabled={Boolean(enteringTarget)}
                    onClick={() => smoothNavigate('/store', true)}
                    className="w-full inline-flex items-center justify-center gap-2 border border-[#26262C] bg-black/60 hover:border-white text-[#A3A3AF] hover:text-white py-2.5 px-4 text-[10px] uppercase tracking-[0.22em] transition-colors disabled:opacity-60 cursor-pointer"
                  >
                    <span>SKIP INTRO</span>
                    <ArrowRight className="h-3 w-3" />
                  </button>
                )}
              </div>
            ) : (
              <form onSubmit={handleCodeSubmit} className="space-y-2.5">
                <div className="flex items-center justify-center gap-1.5 text-[10px] uppercase tracking-[0.22em] text-[#9A9AA6]">
                  <Lock className="h-3 w-3" />
                  <span>HAVE AN EARLY ACCESS PASSWORD?</span>
                </div>
                <div className="flex gap-2">
                  <input
                    type="password"
                    disabled={verifyingCode || Boolean(enteringTarget)}
                    value={accessCodeInput}
                    onChange={(e) => {
                      setAccessCodeInput(e.target.value);
                      if (codeError) setCodeError('');
                    }}
                    placeholder="ENTER ACCESS PASSWORD"
                    className="flex-1 bg-[#060608] border border-[#26262C] px-3.5 py-3 text-xs text-white tracking-[0.18em] uppercase placeholder:text-[#666670] placeholder:tracking-[0.14em] focus:border-white focus:outline-none transition-colors disabled:opacity-60"
                  />
                  <button
                    type="submit"
                    disabled={verifyingCode || Boolean(enteringTarget)}
                    className="bg-white text-black hover:bg-[#E5E5E5] px-5 py-3 text-[11px] font-semibold uppercase tracking-[0.2em] transition-colors disabled:opacity-60 cursor-pointer"
                  >
                    {enteringTarget ? 'ENTERING...' : verifyingCode ? 'VERIFYING...' : 'ENTER'}
                  </button>
                </div>
                {codeError && (
                  <p className="text-xs text-red-400 tracking-wide">{codeError}</p>
                )}
              </form>
            )}
          </section>
        </div>
      </main>

      {/* Clean Minimal Footer — zero Admin/Owner/Login links */}
      <footer className="border-t border-[#1E1E24] bg-[#070709]/85 py-5 px-6 text-center">
        <p className="text-[10px] uppercase tracking-[0.24em] text-[#7A7A86]">
          © {new Date().getFullYear()} {settings.brandName || 'CRESCENT CLUB®'} —{' '}
          {settings.brandTagline || 'NOT MADE TO BLEND.'}
        </p>
        <StoreFooterExtras />
      </footer>

      {/* Smooth Transition Overlay */}
      <div
        aria-hidden="true"
        className={`pointer-events-none fixed inset-0 z-50 bg-[#060609] transition-opacity duration-300 ${
          enteringTarget ? 'opacity-100' : 'opacity-0'
        }`}
      />
    </CrescentBackdrop>
  );
}

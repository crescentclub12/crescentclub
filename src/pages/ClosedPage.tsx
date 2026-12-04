import React, { useEffect, useState } from 'react';
import { ArrowLeft, Lock } from 'lucide-react';
import { BrandLogo } from '../components/BrandLogo.tsx';
import { CrescentBackdrop } from '../components/CrescentBackdrop.tsx';
import { computeCountdown } from '../lib/clubData.ts';
import { useClub } from '../lib/authContext.tsx';
import { useRouter } from '../lib/router.tsx';

function pad2(v: number) {
  return String(Math.max(0, v)).padStart(2, '0');
}

export function ClosedPage() {
  const { state, adminStatus, ownerStatus, authInitialized, clubStateLoaded } = useClub();
  const { navigate } = useRouter();
  const { settings } = state;

  const [countdown, setCountdown] = useState(() =>
    computeCountdown(settings.countdownTargetIso, settings.countdownTimezone)
  );

  useEffect(() => {
    setCountdown(computeCountdown(settings.countdownTargetIso, settings.countdownTimezone));
  }, [settings.countdownTargetIso, settings.countdownTimezone]);

  useEffect(() => {
    if (!authInitialized || !clubStateLoaded) return;
    if (
      settings.storeOpen !== false ||
      adminStatus.authenticated ||
      ownerStatus.authenticated
    ) {
      navigate('/store', { replace: true });
    }
  }, [
    adminStatus.authenticated,
    authInitialized,
    clubStateLoaded,
    navigate,
    ownerStatus.authenticated,
    settings.storeOpen,
  ]);

  useEffect(() => {
    if (!settings.showCountdown) return;
    const t = window.setInterval(() => {
      setCountdown(computeCountdown(settings.countdownTargetIso, settings.countdownTimezone));
    }, 1000);
    return () => window.clearInterval(t);
  }, [settings.countdownTargetIso, settings.countdownTimezone, settings.showCountdown]);

  return (
    <CrescentBackdrop>
      <main className="flex-1 flex items-center justify-center px-5 py-12">
        <div className="w-full max-w-md bg-[#09090C]/92 border border-[#24242A] p-8 text-center space-y-6">
          <div className="flex justify-center">
            <BrandLogo heightClass="h-12" enableSecretAdminTap />
          </div>

          <div className="space-y-2">
            <div className="inline-flex items-center gap-1.5 text-[10px] uppercase tracking-[0.24em] text-[#C26B6E]">
              <Lock className="h-3.5 w-3.5" />
              <span>STORE CLOSED</span>
            </div>
            <h1 className="text-sm font-semibold uppercase tracking-[0.26em]">
              {settings.brandName || 'CRESCENT CLUB®'}
            </h1>
            <p className="text-xs text-[#A3A3AF] leading-relaxed">
              {settings.closedMessage}
            </p>
          </div>

          {settings.showCountdown === true && !countdown.expired && (
            <div className="grid grid-cols-4 gap-2 pt-2">
              {[
                { label: 'DAYS', value: pad2(countdown.days) },
                { label: 'HRS', value: pad2(countdown.hours) },
                { label: 'MIN', value: pad2(countdown.minutes) },
                { label: 'SEC', value: pad2(countdown.seconds) },
              ].map((u) => (
                <div key={u.label} className="bg-[#050507] border border-[#1E1E24] py-3">
                  <span className="font-mono-tabular text-xl text-white">{u.value}</span>
                  <p className="text-[9px] uppercase tracking-[0.18em] text-[#888892] mt-1">
                    {u.label}
                  </p>
                </div>
              ))}
            </div>
          )}

          <button
            type="button"
            onClick={() => navigate('/?gate=1')}
            className="w-full inline-flex items-center justify-center gap-2 bg-white text-black hover:bg-[#E5E5E5] py-3 px-5 text-[11px] font-semibold uppercase tracking-[0.2em] cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>REQUEST EARLY ACCESS</span>
          </button>
        </div>
      </main>
    </CrescentBackdrop>
  );
}

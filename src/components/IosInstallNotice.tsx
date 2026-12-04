import React, { useMemo, useState } from 'react';
import { Share, Smartphone, X } from 'lucide-react';

export function IosInstallNotice({
  role,
  compact = false,
}: {
  role: 'admin' | 'owner';
  compact?: boolean;
}) {
  const [dismissed, setDismissed] = useState(false);

  const isStandalone = useMemo(() => {
    if (typeof window === 'undefined') return true;
    const nav = window.navigator as Navigator & { standalone?: boolean };
    return (
      window.matchMedia('(display-mode: standalone)').matches || nav.standalone === true
    );
  }, []);

  if (isStandalone || dismissed) return null;

  const isAdmin = role === 'admin';
  const appName = isAdmin ? 'CRESCENT ADMIN' : 'CRESCENT OWNER';
  const routePath = isAdmin ? '/admin' : '/owner';
  const accentText = isAdmin ? 'text-[#D8E0F0]' : 'text-[#C26B6E]';
  const borderColor = isAdmin ? 'border-[#2B303E]' : 'border-[#3B2123]';

  return (
    <div
      className={`border ${borderColor} bg-[#0B0B10]/95 px-3.5 py-3 text-left space-y-1.5 ${
        compact ? 'text-[10px]' : 'text-[11px]'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Smartphone className={`h-3.5 w-3.5 shrink-0 ${accentText}`} />
          <p className={`text-[10px] font-semibold uppercase tracking-[0.18em] ${accentText}`}>
            INSTALL {appName} ON IPHONE
          </p>
        </div>
        <button
          type="button"
          onClick={() => setDismissed(true)}
          aria-label="Dismiss iPhone install notice"
          className="text-[#6B6B76] hover:text-white cursor-pointer p-0.5"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      <p className="text-[#9E9EA8] leading-relaxed">
        In iPhone Safari on{' '}
        <span className="font-mono text-white">{routePath}</span>, tap{' '}
        <span className="inline-flex items-center gap-0.5 text-white font-medium">
          <Share className="h-3 w-3 inline" /> Share
        </span>{' '}
        → <span className="text-white font-medium">Add to Home Screen</span>. It installs{' '}
        <span className="text-white">{appName}</span> as its own standalone app opening{' '}
        <span className="font-mono text-white">{routePath}</span> directly.
      </p>
    </div>
  );
}

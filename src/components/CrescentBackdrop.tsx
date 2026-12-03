import React from 'react';
import { useClub } from '../lib/authContext.tsx';

export function CrescentBackdrop({
  children,
  className = '',
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const { state } = useClub();
  const enabled = state.settings.showCamoBackground !== false;
  const intensity = Math.max(0.25, Math.min(1, state.settings.camoIntensity ?? 0.9));

  return (
    <div className={`relative min-h-screen bg-[#070709] text-white ${className}`}>
      {enabled && (
        <>
          <div
            aria-hidden="true"
            className="no-print pointer-events-none fixed inset-0 z-0 crescent-industrial-pattern crescent-camo-pattern"
            style={{ opacity: intensity * 0.78 }}
          />
          <div
            aria-hidden="true"
            className="no-print pointer-events-none fixed inset-0 z-0"
            style={{
              background:
                'radial-gradient(circle at 50% 30%, rgba(6,6,8,0.2) 0%, rgba(3,3,5,0.74) 100%)',
            }}
          />
        </>
      )}
      <div className="relative z-10 min-h-screen flex flex-col">{children}</div>
    </div>
  );
}

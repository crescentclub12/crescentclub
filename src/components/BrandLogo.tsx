import React, { useRef, useState } from 'react';
import { DEFAULT_BRAND_LOGO_URL } from '../lib/clubData.ts';
import { useRouter } from '../lib/router.tsx';
import { useClub } from '../lib/authContext.tsx';

interface BrandLogoProps {
  className?: string;
  heightClass?: string;
  enableSecretAdminTap?: boolean;
  onSingleClick?: () => void;
}

export function BrandLogo({
  className = '',
  heightClass = 'h-8 sm:h-10',
  enableSecretAdminTap = true,
  onSingleClick,
}: BrandLogoProps) {
  const { state } = useClub();
  const { navigate } = useRouter();
  const [imgError, setImgError] = useState(false);
  const clickTimestampsRef = useRef<number[]>([]);

  const logoUrl = state.settings.brandLogoUrl || DEFAULT_BRAND_LOGO_URL;
  const isDefaultCalligraphy = logoUrl === DEFAULT_BRAND_LOGO_URL;

  const handleTap = () => {
    if (enableSecretAdminTap) {
      const now = Date.now();
      const recent = clickTimestampsRef.current.filter((t) => now - t <= 2400);
      recent.push(now);
      clickTimestampsRef.current = recent;

      if (recent.length >= 5) {
        clickTimestampsRef.current = [];
        navigate('/admin');
        return;
      }
    }
    if (onSingleClick) {
      onSingleClick();
    }
  };

  return (
    <button
      type="button"
      onClick={handleTap}
      aria-label={state.settings.brandName || 'CRESCENT CLUB®'}
      className={`inline-flex items-center justify-center select-none focus:outline-none cursor-pointer ${className}`}
    >
      {!imgError && logoUrl ? (
        <img
          src={logoUrl}
          alt={state.settings.brandName || 'CRESCENT CLUB®'}
          width={180}
          height={40}
          decoding="async"
          onError={() => setImgError(true)}
          draggable={false}
          className={`${heightClass} w-auto object-contain transition-opacity duration-200 ${
            isDefaultCalligraphy ? 'brightness-0 invert' : ''
          }`}
        />
      ) : (
        <span className="text-sm sm:text-base font-semibold uppercase tracking-[0.28em] text-white whitespace-nowrap">
          {state.settings.brandName || 'CRESCENT CLUB®'}
        </span>
      )}
    </button>
  );
}

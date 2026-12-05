import React from 'react';
import {
  normalizeWebsiteEditorConfig,
  sanitizeSafeUrl,
} from '../config/websiteEditorSchema.ts';
import { useClub } from '../lib/authContext.tsx';

export function CrescentBackdrop({
  children,
  className = '',
  isHomepage = false,
  respectTheme = false,
}: {
  children: React.ReactNode;
  className?: string;
  isHomepage?: boolean;
  respectTheme?: boolean;
}) {
  const { state } = useClub();
  const editor = normalizeWebsiteEditorConfig(state.settings.siteEditor);
  const { design, homepage } = editor;

  const enabled =
    respectTheme && design.backgroundMode === 'solid'
      ? false
      : state.settings.showCamoBackground !== false;
  const intensity = Math.max(0.25, Math.min(1, state.settings.camoIntensity ?? 0.9));

  const homeDesktopBg = isHomepage ? sanitizeSafeUrl(homepage.desktopBackgroundUrl) : '';
  const homeMobileBg = isHomepage
    ? sanitizeSafeUrl(homepage.mobileBackgroundUrl) || homeDesktopBg
    : '';
  const designDesktopBg =
    respectTheme && design.backgroundMode === 'custom_image'
      ? sanitizeSafeUrl(design.desktopTextureUrl)
      : '';
  const designMobileBg =
    respectTheme && design.backgroundMode === 'custom_image'
      ? sanitizeSafeUrl(design.mobileTextureUrl) || designDesktopBg
      : '';

  const customDesktopImg = homeDesktopBg || designDesktopBg;
  const customMobileImg = homeMobileBg || designMobileBg;
  const overlayOpacity = isHomepage
    ? Math.max(0, Math.min(0.95, homepage.backgroundOverlayOpacity ?? 0.74))
    : 0.74;

  const bgColor = respectTheme ? design.backgroundColor || '#070709' : '#070709';
  const textColor = respectTheme ? design.textColor || '#ffffff' : '#ffffff';

  return (
    <div
      className={`relative min-h-screen ${className}`}
      style={{ backgroundColor: bgColor, color: textColor }}
    >
      {customDesktopImg ? (
        <>
          <picture
            aria-hidden="true"
            className="no-print pointer-events-none fixed inset-0 z-0"
            style={{ opacity: enabled ? intensity * 0.85 : 0.85 }}
          >
            {customMobileImg && <source media="(max-width: 639px)" srcSet={customMobileImg} />}
            <img src={customDesktopImg} alt="" className="h-full w-full object-cover" />
          </picture>
          <div
            aria-hidden="true"
            className="no-print pointer-events-none fixed inset-0 z-0"
            style={{
              background: `radial-gradient(circle at 50% 30%, rgba(6,6,8,${(
                overlayOpacity * 0.35
              ).toFixed(2)}) 0%, rgba(3,3,5,${overlayOpacity.toFixed(2)}) 100%)`,
            }}
          />
        </>
      ) : enabled ? (
        <>
          <div
            aria-hidden="true"
            className="no-print pointer-events-none fixed inset-0 z-0 bg-cover bg-center"
            style={{
              backgroundImage: "url('/assets/crescent-store-bg.jpg')",
              opacity: Math.min(1, 0.35 + intensity * 0.65),
            }}
          />
          <div
            aria-hidden="true"
            className="no-print pointer-events-none fixed inset-0 z-0"
            style={{
              background:
                'radial-gradient(ellipse at 50% 45%, rgba(0,0,0,0) 40%, rgba(0,0,0,0.5) 100%)',
            }}
          />
        </>
      ) : null}
      <div className="relative z-10 min-h-screen flex flex-col">{children}</div>
    </div>
  );
}


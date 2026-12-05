import React from 'react';
import {
  normalizeWebsiteEditorConfig,
  type DesignAppearanceConfig,
} from '../config/websiteEditorSchema.ts';
import type { StoreSettings } from '../types.ts';

function resolveFontStack(choice: DesignAppearanceConfig['bodyFont']): string {
  switch (choice) {
    case 'Playfair Display':
      return "'Playfair Display', Georgia, serif";
    case 'System Mono':
      return "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace";
    case 'Helvetica Neue':
      return "'Helvetica Neue', Helvetica, Arial, sans-serif";
    case 'DM Sans':
    default:
      return "'DM Sans', 'Helvetica Neue', Helvetica, Arial, sans-serif";
  }
}

export function buildPublicThemeStyle(
  settings?: Partial<StoreSettings> | null,
  viewportOverride?: 'desktop' | 'mobile'
): React.CSSProperties {
  const editor = normalizeWebsiteEditorConfig(settings?.siteEditor);
  const { design, storefront } = editor;

  const style: Record<string, string> = {
    '--cc-primary': design.primaryColor,
    '--cc-secondary': design.secondaryColor,
    '--cc-accent': design.accentColor,
    '--cc-bg': design.backgroundColor,
    '--cc-surface': design.surfaceColor,
    '--cc-border': design.borderColor,
    '--cc-text': design.textColor,
    '--cc-muted': design.mutedTextColor,
    '--cc-btn-radius': design.buttonRadius,
    '--cc-font-sans': resolveFontStack(design.bodyFont),
    '--cc-font-serif': resolveFontStack(design.headingFont),
    '--cc-font-size-desktop': `${design.desktopBaseFontSizePx}px`,
    '--cc-font-size-mobile': `${design.mobileBaseFontSizePx}px`,
    '--cc-heading-weight': design.headingWeight,
    '--cc-card-bg': storefront.cardBackgroundColor,
    '--cc-card-border': storefront.cardBorderColor,
    '--cc-grid-cols-desktop': String(design.desktopGridColumns),
    '--cc-grid-cols-mobile': String(design.mobileGridColumns),
    '--cc-grid-gap-desktop': `${design.desktopGridGapPx}px`,
    '--cc-grid-gap-mobile': `${design.mobileGridGapPx}px`,
    backgroundColor: design.backgroundColor,
    color: design.textColor,
    fontFamily: resolveFontStack(design.bodyFont),
  };

  if (viewportOverride === 'mobile') {
    style.fontSize = `${design.mobileBaseFontSizePx}px`;
    style['--cc-grid-cols-active'] = String(design.mobileGridColumns);
    style['--cc-grid-gap-active'] = `${design.mobileGridGapPx}px`;
  } else if (viewportOverride === 'desktop') {
    style.fontSize = `${design.desktopBaseFontSizePx}px`;
    style['--cc-grid-cols-active'] = String(design.desktopGridColumns);
    style['--cc-grid-gap-active'] = `${design.desktopGridGapPx}px`;
  }

  return style as React.CSSProperties;
}

export function ThemeStyleBridge({
  settings,
  viewportOverride,
  children,
}: {
  settings?: Partial<StoreSettings> | null;
  viewportOverride?: 'desktop' | 'mobile';
  children: React.ReactNode;
}) {
  const editor = normalizeWebsiteEditorConfig(settings?.siteEditor);
  const { design } = editor;

  return (
    <div
      data-crescent-public-theme="true"
      data-animations={design.animationsEnabled ? 'on' : 'off'}
      data-button-style={design.buttonStyle}
      data-letter-spacing={design.letterSpacingScale}
      className="crescent-public-theme-root min-h-screen flex flex-col"
      style={buildPublicThemeStyle(settings, viewportOverride)}
    >
      {children}
    </div>
  );
}

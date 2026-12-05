import React, { useEffect, useRef, useState } from 'react';
import { ChevronUp, Globe } from 'lucide-react';
import {
  STOREFRONT_CONFIG,
  type PaymentMethodIconId,
} from '../config/storefrontConfig.ts';
import {
  normalizeOwnerSocialLinks,
  sanitizeOwnerSocialUrl,
} from '../config/ownerControlsSchema.ts';
import {
  normalizeWebsiteEditorConfig,
  sanitizeSafeUrl,
} from '../config/websiteEditorSchema.ts';
import { useClub } from '../lib/authContext.tsx';

function PaymentBadgeIcon({ id, label }: { id: PaymentMethodIconId; label: string }) {
  switch (id) {
    case 'nardopay':
      return (
        <span
          title={label}
          className="inline-flex h-7 items-center justify-center border border-white/30 bg-black px-3 text-[9px] font-semibold uppercase tracking-[0.18em] text-white"
        >
          NARDOPAY
        </span>
      );
    case 'whatsapp':
    default:
      return (
        <span
          title={label}
          className="inline-flex h-7 items-center justify-center border border-white/30 bg-black px-3 text-[9px] font-medium uppercase tracking-[0.16em] text-[#D4D4DC]"
        >
          ORDER VIA WHATSAPP
        </span>
      );
  }
}

export function StoreFooterExtras({
  transparent = false,
  center,
}: { transparent?: boolean; center?: React.ReactNode } = {}) {
  const { state, selectedRegionCode, setSelectedRegionCode } = useClub();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent) {
        if (e.key === 'Escape') setOpen(false);
        return;
      }
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);

  const footerConfig = state.settings.footerConfig || STOREFRONT_CONFIG.footer;

  const regions =
    Array.isArray(footerConfig.regions) && footerConfig.regions.length > 0
      ? footerConfig.regions
      : STOREFRONT_CONFIG.footer.regions;

  const activeMethods = (
    Array.isArray(footerConfig.paymentMethods)
      ? footerConfig.paymentMethods
      : STOREFRONT_CONFIG.footer.paymentMethods
  ).filter((m) => m.enabled);

  const nav = normalizeWebsiteEditorConfig(state.settings.siteEditor).navigation;
  const showRegion = footerConfig.showRegionSelector && regions.length > 0;
  const showPayments = footerConfig.showPaymentIcons && activeMethods.length > 0;

  const ownerSocials = normalizeOwnerSocialLinks(state.settings.ownerSocialLinks)
    .map((item) => ({
      id: `owner-${item.platform}`,
      label: item.label,
      safeUrl: sanitizeOwnerSocialUrl(item.url, item.platform),
      enabled: item.enabled,
    }))
    .filter((item) => item.enabled && item.label.trim() && item.safeUrl);

  const editorSocials = (nav.socialLinks || [])
    .map((item) => ({
      id: item.id,
      label: item.label,
      safeUrl: sanitizeSafeUrl(item.url),
      visible: item.visible,
    }))
    .filter((item) => item.visible && item.label.trim() && item.safeUrl);

  const visibleSocials = ownerSocials.length > 0 ? ownerSocials : editorSocials;

  const hasCustomFooterMeta = Boolean(
    nav.footerAboutText.trim() ||
      nav.footerContactEmail.trim() ||
      nav.footerContactPhone.trim() ||
      nav.footerLocation.trim() ||
      visibleSocials.length > 0
  );

  if (!showRegion && !showPayments && !center && !hasCustomFooterMeta) {
    return null;
  }

  const currentCode = regions.some((r) => r.code === selectedRegionCode)
    ? selectedRegionCode
    : regions[0]?.code || 'MA';

  const current = regions.find((r) => r.code === currentCode) || regions[0];

  return (
    <div
      className={`pt-2 mt-8 sm:mt-10 mx-auto max-w-6xl flex flex-col ${
        transparent ? '' : 'border-t border-[#18181E]'
      }`}
    >
      {hasCustomFooterMeta && (
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 text-[10px] uppercase tracking-[0.18em] text-[#888892]">
          <div className="text-center sm:text-left space-y-1">
            {nav.footerAboutText.trim() && (
              <p className="text-[#A3A3AF] normal-case tracking-wide max-w-md">
                {nav.footerAboutText.trim()}
              </p>
            )}
            <div className="flex flex-wrap items-center justify-center sm:justify-start gap-x-4 gap-y-1">
              {nav.footerLocation.trim() && <span>{nav.footerLocation.trim()}</span>}
              {nav.footerContactEmail.trim() && (
                <a
                  href={`mailto:${nav.footerContactEmail.trim()}`}
                  className="hover:text-white transition-colors"
                >
                  {nav.footerContactEmail.trim()}
                </a>
              )}
              {nav.footerContactPhone.trim() && <span>{nav.footerContactPhone.trim()}</span>}
            </div>
          </div>

          {visibleSocials.length > 0 && (
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              {visibleSocials.map((soc) => (
                <a
                  key={soc.id}
                  href={soc.safeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="border border-[#24242C] hover:border-white px-2.5 py-1 text-[9px] text-[#D4D4DC] hover:text-white transition-colors"
                >
                  {soc.label}
                </a>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 items-center justify-items-center gap-5 sm:gap-4">
      {showRegion && current ? (
        <div ref={wrapRef} className="relative sm:justify-self-start">
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-haspopup="listbox"
            aria-expanded={open}
            aria-label="Country/region and currency"
            className="inline-flex items-center gap-2 bg-black border border-white/30 hover:border-white px-3 py-2 text-[10px] uppercase tracking-[0.18em] text-white cursor-pointer"
          >
            <Globe className="h-3.5 w-3.5 text-[#B01220]" aria-hidden="true" />
            <span>
              {current.flag ? `${current.flag} ` : ''}
              {current.label} ({current.currency})
            </span>
            <ChevronUp className={`h-3 w-3 transition-transform ${open ? '' : 'rotate-180'}`} aria-hidden="true" />
          </button>
          {open && (
            <ul
              role="listbox"
              className="absolute bottom-full left-0 mb-2 min-w-full w-max max-w-[85vw] bg-black border border-white/30 z-40"
            >
              {regions.map((region) => {
                const active = region.code === currentCode;
                return (
                  <li key={region.code} role="option" aria-selected={active}>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedRegionCode(region.code);
                        setOpen(false);
                      }}
                      className={`w-full text-left px-3 py-2.5 text-[10px] uppercase tracking-[0.18em] text-[#B01220] hover:bg-[#B01220] hover:text-white transition-colors cursor-pointer ${
                        active ? 'font-bold' : ''
                      }`}
                    >
                      {region.flag ? `${region.flag} ` : ''}
                      {region.label} ({region.currency})
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : (
        <div />
      )}

      {showPayments ? (
        <div
          aria-label="Accepted payment methods"
          className="flex flex-wrap items-center justify-center gap-1.5 sm:justify-self-end"
        >
          {activeMethods.map((method) => (
            <PaymentBadgeIcon key={method.id} id={method.id} label={method.label} />
          ))}
        </div>
      ) : (
        <div />
      )}
      </div>

      {center && <div className="mt-12 sm:mt-14 w-full text-center space-y-1.5">{center}</div>}
    </div>
  );
}

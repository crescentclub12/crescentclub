import React from 'react';
import { Globe } from 'lucide-react';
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
          className="inline-flex h-7 items-center justify-center border border-[#24242C] bg-[#0B0B0F] px-3 text-[9px] font-semibold uppercase tracking-[0.18em] text-white"
        >
          NARDOPAY
        </span>
      );
    case 'whatsapp':
    default:
      return (
        <span
          title={label}
          className="inline-flex h-7 items-center justify-center border border-[#24242C] bg-[#0B0B0F] px-3 text-[9px] font-medium uppercase tracking-[0.16em] text-[#D4D4DC]"
        >
          ORDER VIA WHATSAPP
        </span>
      );
  }
}

export function StoreFooterExtras() {
  const { state, selectedRegionCode, setSelectedRegionCode } = useClub();
  const footerConfig = state.settings.footerConfig || STOREFRONT_CONFIG.footer;
  const nav = normalizeWebsiteEditorConfig(state.settings.siteEditor).navigation;

  const regions =
    Array.isArray(footerConfig.regions) && footerConfig.regions.length > 0
      ? footerConfig.regions
      : STOREFRONT_CONFIG.footer.regions;

  const activeMethods = (
    Array.isArray(footerConfig.paymentMethods)
      ? footerConfig.paymentMethods
      : STOREFRONT_CONFIG.footer.paymentMethods
  ).filter((m) => m.enabled);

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

  if (!showRegion && !showPayments && !hasCustomFooterMeta) {
    return null;
  }

  const currentCode = regions.some((r) => r.code === selectedRegionCode)
    ? selectedRegionCode
    : regions[0]?.code || 'MA';

  return (
    <div className="pt-4 mt-4 border-t border-[#18181E] mx-auto max-w-6xl space-y-4">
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

      {(showRegion || showPayments) && (
        <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
          {showRegion ? (
            <div className="flex items-center gap-2">
              <Globe className="h-3.5 w-3.5 text-[#7A7A86]" aria-hidden="true" />
              <label htmlFor="footer-region-select" className="sr-only">
                Country or region
              </label>
              <select
                id="footer-region-select"
                value={currentCode}
                onChange={(e) => setSelectedRegionCode(e.target.value)}
                aria-label="Country/region"
                className="bg-[#060608] border border-[#26262C] hover:border-[#3A3A44] px-3 py-1.5 text-[10px] uppercase tracking-[0.18em] text-[#D4D4DC] focus:border-white focus:outline-none cursor-pointer"
              >
                {regions.map((region) => (
                  <option key={region.code} value={region.code}>
                    {region.flag ? `${region.flag} ` : ''}
                    {region.label} ({region.currency})
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div />
          )}

          {showPayments && (
            <div
              aria-label="Accepted payment methods"
              className="flex flex-wrap items-center justify-center gap-1.5"
            >
              {activeMethods.map((method) => (
                <PaymentBadgeIcon key={method.id} id={method.id} label={method.label} />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}


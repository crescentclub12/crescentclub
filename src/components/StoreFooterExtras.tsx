import React from 'react';
import { Globe } from 'lucide-react';
import {
  STOREFRONT_CONFIG,
  type PaymentMethodIconId,
} from '../config/storefrontConfig.ts';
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

  if (!showRegion && !showPayments) {
    return null;
  }

  const currentCode = regions.some((r) => r.code === selectedRegionCode)
    ? selectedRegionCode
    : regions[0]?.code || 'MA';

  return (
    <div className="pt-4 mt-4 border-t border-[#18181E] mx-auto max-w-6xl flex flex-col sm:flex-row items-center justify-between gap-4">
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
  );
}

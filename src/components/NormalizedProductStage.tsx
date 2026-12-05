import React, { useMemo, useState } from 'react';
import { normalizeWebsiteEditorConfig } from '../config/websiteEditorSchema.ts';
import { useClub } from '../lib/authContext.tsx';
import type { ClubProduct } from '../types.ts';

const TALL_GARMENT_PATTERN =
  /\b(pant|pants|trouser|trousers|cargo|denim|jeans|sweatpant|sweatpants|jogger|joggers|shorts)\b/i;

export function resolveProductImageScale(
  product: Pick<ClubProduct, 'imageScale' | 'mysteryConfig'>,
  defaultScaleFallback = 1
): number {
  const raw =
    typeof product.imageScale === 'number' && Number.isFinite(product.imageScale)
      ? product.imageScale
      : typeof product.mysteryConfig?.imageScale === 'number' &&
        Number.isFinite(product.mysteryConfig.imageScale)
      ? product.mysteryConfig.imageScale
      : defaultScaleFallback;
  return Math.max(0.65, Math.min(1.25, raw));
}

export function estimateInitialAspectRatio(
  product: Pick<ClubProduct, 'category' | 'title'>
): number {
  const cat = (product.category || '').trim().toUpperCase();
  if (cat === 'LOWER FORM' || TALL_GARMENT_PATTERN.test(product.title || '')) {
    return 0.66;
  }
  return 1.05;
}

export function computeNormalizedStagePct(
  naturalAspectRatio: number,
  manualScale = 1
): number {
  const safeRatio =
    Number.isFinite(naturalAspectRatio) && naturalAspectRatio > 0
      ? Math.max(0.35, Math.min(2.2, naturalAspectRatio))
      : 1;
  const safeManual =
    Number.isFinite(manualScale) && manualScale > 0
      ? Math.max(0.65, Math.min(1.25, manualScale))
      : 1;

  let autoPct: number;
  if (safeRatio < 0.85) {
    // Tall/narrow cutouts (pants, trousers) fill 100% height of 4:5 stages unless normalized
    autoPct = Math.max(70, Math.min(84, 58 + safeRatio * 28));
  } else if (safeRatio < 1.0) {
    autoPct = 85;
  } else {
    autoPct = Math.min(95, 88 + Math.min(0.4, safeRatio - 1.0) * 16);
  }

  return Number(Math.max(54, Math.min(100, autoPct * safeManual)).toFixed(1));
}

interface NormalizedProductStageProps {
  product: ClubProduct;
  displayImg: string;
  displayBackImg?: string;
  isAboveFold?: boolean;
}

export function NormalizedProductStage({
  product,
  displayImg,
  displayBackImg = '',
  isAboveFold = false,
}: NormalizedProductStageProps) {
  const { state } = useClub();
  const storefront = normalizeWebsiteEditorConfig(state.settings.siteEditor).storefront;
  const [measuredRatio, setMeasuredRatio] = useState<number | null>(null);

  const effectiveRatio = useMemo(
    () => measuredRatio ?? estimateInitialAspectRatio(product),
    [measuredRatio, product]
  );

  const manualScale = resolveProductImageScale(product, storefront.defaultImageScale);
  const stagePct = computeNormalizedStagePct(effectiveRatio, manualScale);
  const stagePadding = Math.max(8, Math.min(40, storefront.cardStagePaddingPx ?? 20));

  return (
    <div
      className="relative aspect-[4/5] w-full flex items-center justify-center overflow-hidden"
      style={{ padding: `${stagePadding}px` }}
    >
      {/* Soft floor light pool + grounded shadow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-4 sm:inset-x-6 bottom-2 h-11 sm:h-14 rounded-[100%] bg-[radial-gradient(ellipse_at_center,rgba(255,255,255,0.17)_0%,rgba(255,255,255,0.04)_48%,transparent_75%)] blur-[2px] transition-opacity duration-500 group-hover:opacity-100 opacity-85"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-8 bottom-3 h-5 rounded-[100%] bg-[radial-gradient(ellipse_at_center,rgba(0,0,0,0.92)_0%,transparent_75%)]"
      />

      {product.isMystery ? (
        <div
          className="relative z-10 w-full h-full flex flex-col items-center justify-center bg-black border border-white/15 rounded-sm shadow-2xl"
          style={{
            backgroundColor: product.mysteryConfig?.mysteryBgColor || '#000000',
          }}
        >
          <span
            className="text-[64px] sm:text-[80px] font-extrabold drop-shadow-[0_0_24px_rgba(239,68,68,0.5)] select-none"
            style={{
              color: product.mysteryConfig?.questionMarkColor || '#ef4444',
            }}
          >
            ?
          </span>
          <span className="absolute bottom-3 text-[9px] uppercase tracking-[0.32em] text-[#A3A3AF] font-semibold">
            MYSTERY PIECE
          </span>
        </div>
      ) : (
        <div
          className="relative z-10 flex items-center justify-center transition-transform duration-500 ease-out [@media(hover:hover)]:group-hover:scale-[1.04]"
          style={{
            width: `${stagePct}%`,
            height: `${stagePct}%`,
          }}
        >
          <img
            src={displayImg}
            alt={product.title}
            width={400}
            height={500}
            loading={isAboveFold ? 'eager' : 'lazy'}
            fetchPriority={isAboveFold ? 'high' : 'auto'}
            decoding="async"
            onLoad={(e) => {
              const nw = e.currentTarget.naturalWidth;
              const nh = e.currentTarget.naturalHeight;
              if (nw > 0 && nh > 0) {
                setMeasuredRatio(nw / nh);
              }
            }}
            onError={(e) => {
              if (e.currentTarget.src !== product.imageUrl && product.imageUrl) {
                e.currentTarget.src = product.imageUrl;
              }
            }}
            className={`max-h-full max-w-full w-auto h-auto object-contain drop-shadow-[0_18px_28px_rgba(0,0,0,0.82)] transition-opacity duration-300 ease-out ${
              displayBackImg ? '[@media(hover:hover)]:group-hover:opacity-0' : ''
            }`}
          />
          {displayBackImg && (
            <img
              src={displayBackImg}
              alt={`${product.title} back view`}
              width={400}
              height={500}
              loading="lazy"
              decoding="async"
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 m-auto max-h-full max-w-full w-auto h-auto object-contain drop-shadow-[0_18px_28px_rgba(0,0,0,0.82)] opacity-0 transition-opacity duration-300 ease-out [@media(hover:hover)]:group-hover:opacity-100"
            />
          )}
        </div>
      )}
    </div>
  );
}

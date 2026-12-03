import React, { useMemo } from 'react';
import { STOREFRONT_CONFIG } from '../config/storefrontConfig.ts';
import { useClub } from '../lib/authContext.tsx';
import {
  formatMoneyInRegion,
  resolveDiscountShowcaseItem,
  resolveStorefrontProductImage,
} from '../lib/clubData.ts';
import type { ClubProduct } from '../types.ts';

interface DiscountShowcaseSectionProps {
  onSelectProduct: (product: ClubProduct) => void;
  onQuickAddProduct: (product: ClubProduct) => void;
}

export function DiscountShowcaseSection({
  onSelectProduct,
  onQuickAddProduct,
}: DiscountShowcaseSectionProps) {
  const { state, activeFooterRegion } = useClub();
  const { settings, products } = state;

  const showcase = settings.discountShowcase || STOREFRONT_CONFIG.discountShowcase;
  const baseCurrency = settings.currency || 'MAD';

  const resolvedEntries = useMemo(() => {
    if (!showcase.enabled || !Array.isArray(showcase.items)) return [];

    return showcase.items
      .map((item) => {
        const product = products.find((p) => p.id === item.productId && p.active !== false);
        if (!product) return null;
        const pricing = resolveDiscountShowcaseItem(
          product,
          item,
          showcase.defaultBadgeLabel || 'SALE'
        );
        const productWithShowcasePrice: ClubProduct =
          pricing.salePrice > 0 && pricing.salePrice < pricing.originalPrice
            ? {
                ...product,
                onSale: true,
                oldPrice: pricing.originalPrice,
                salePrice: pricing.salePrice,
              }
            : product;
        return {
          product: productWithShowcasePrice,
          pricing,
        };
      })
      .filter(
        (
          entry
        ): entry is {
          product: ClubProduct;
          pricing: ReturnType<typeof resolveDiscountShowcaseItem>;
        } => entry !== null
      );
  }, [products, showcase]);

  if (!showcase.enabled || resolvedEntries.length === 0) {
    return null;
  }

  return (
    <section
      aria-label={showcase.title || 'Selected Discount Pieces'}
      className="mb-14 sm:mb-20 pb-12 sm:pb-16 border-b border-white/10"
    >
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 mb-8 sm:mb-10">
        <div>
          <p className="text-[10px] uppercase tracking-[0.28em] text-[#A3A3AF]">
            {showcase.subtitle || 'SELECTED PIECES WITH LIMITED DROP PRICING'}
          </p>
          <h2 className="mt-1.5 text-sm sm:text-base font-semibold uppercase tracking-[0.24em] text-white">
            {showcase.title || 'ARCHIVE REDUCTIONS'}
          </h2>
        </div>
        <span className="text-[10px] uppercase tracking-[0.22em] text-[#888892] tabular-nums">
          {resolvedEntries.length} {resolvedEntries.length === 1 ? 'OFFER' : 'OFFERS'}
        </span>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-12 sm:gap-x-10 sm:gap-y-16">
        {resolvedEntries.map(({ product, pricing }) => {
          const hasSavings =
            pricing.salePrice > 0 && pricing.originalPrice > pricing.salePrice;
          const displayImg = resolveStorefrontProductImage(product.imageUrl);
          const displayBackImg = product.backImageUrl
            ? resolveStorefrontProductImage(product.backImageUrl)
            : '';

          return (
            <article
              key={product.id}
              onClick={() => onSelectProduct(product)}
              className="group cursor-pointer flex flex-col items-center text-center"
            >
              {/* Frameless Studio Stage over Camo */}
              <div className="relative aspect-[4/5] w-full flex items-end justify-center px-2 pt-3 pb-6 overflow-visible">
                {/* Soft radial light pool & grounded floor shadow */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-4 sm:inset-x-6 bottom-2 h-11 sm:h-14 rounded-[100%] bg-[radial-gradient(ellipse_at_center,rgba(255,255,255,0.17)_0%,rgba(255,255,255,0.04)_48%,transparent_75%)] blur-[2px] transition-opacity duration-500 group-hover:opacity-100 opacity-85"
                />
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-8 bottom-3 h-5 rounded-[100%] bg-[radial-gradient(ellipse_at_center,rgba(0,0,0,0.92)_0%,transparent_75%)]"
                />

                {product.isMystery ? (
                  <div className="relative z-10 w-full h-[88%] flex flex-col items-center justify-center bg-black border border-white/15 rounded-sm shadow-2xl">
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
                  <>
                    <img
                      src={displayImg}
                      alt={product.title}
                      width={400}
                      height={500}
                      loading="lazy"
                      decoding="async"
                      onError={(e) => {
                        if (e.currentTarget.src !== product.imageUrl && product.imageUrl) {
                          e.currentTarget.src = product.imageUrl;
                        }
                      }}
                      className={`relative z-10 max-h-full w-full object-contain drop-shadow-[0_18px_28px_rgba(0,0,0,0.82)] transition-all duration-500 ease-out group-hover:scale-[1.04] ${
                        displayBackImg ? 'group-hover:opacity-0' : ''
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
                        className="pointer-events-none absolute inset-x-2 top-3 bottom-6 z-10 m-auto max-h-[calc(100%-2.25rem)] w-[calc(100%-1rem)] object-contain drop-shadow-[0_18px_28px_rgba(0,0,0,0.82)] opacity-0 transition-all duration-500 ease-out group-hover:opacity-100 group-hover:scale-[1.04]"
                      />
                    )}
                  </>
                )}
              </div>

              {/* Centered Editorial Meta & Add To Cart Button */}
              <div className="w-full flex flex-col items-center space-y-2 pt-1">
                <h3 className="text-[11px] sm:text-xs font-medium uppercase tracking-[0.2em] text-white/95 leading-snug line-clamp-2 max-w-[240px]">
                  {product.title}
                </h3>

                <div className="flex flex-wrap items-center justify-center gap-x-2 text-xs tracking-[0.12em] tabular-nums">
                  {hasSavings ? (
                    <>
                      <span className="text-[#888892] line-through text-[11px]">
                        {formatMoneyInRegion(
                          pricing.originalPrice,
                          baseCurrency,
                          activeFooterRegion
                        )}
                      </span>
                      <span className="text-white font-semibold">
                        {formatMoneyInRegion(
                          pricing.salePrice,
                          baseCurrency,
                          activeFooterRegion
                        )}
                      </span>
                    </>
                  ) : (
                    <span className="text-[#D4D4DC] font-medium">
                      {formatMoneyInRegion(
                        pricing.salePrice,
                        baseCurrency,
                        activeFooterRegion
                      )}
                    </span>
                  )}
                </div>

                <div className="pt-1.5 w-full flex justify-center">
                  <button
                    type="button"
                    disabled={product.stock <= 0}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (product.stock <= 0) return;
                      onQuickAddProduct(product);
                    }}
                    className={`w-full max-w-[168px] border py-2 px-3 text-[10px] font-semibold uppercase tracking-[0.22em] transition-colors ${
                      product.stock <= 0
                        ? 'border-white/10 text-[#666670] cursor-not-allowed'
                        : 'border-white/30 bg-black/55 text-white hover:border-white hover:bg-white hover:text-black cursor-pointer'
                    }`}
                  >
                    {product.stock <= 0 ? 'SOLD OUT' : 'ADD TO CART'}
                  </button>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}

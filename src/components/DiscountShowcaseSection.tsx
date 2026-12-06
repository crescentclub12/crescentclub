import React, { useMemo } from 'react';
import { STOREFRONT_CONFIG } from '../config/storefrontConfig.ts';
import { useClub } from '../lib/authContext.tsx';
import {
  formatMoneyInRegion,
  resolveDiscountShowcaseItem,
} from '../lib/clubData.ts';
import type { ClubProduct } from '../types.ts';

interface DiscountShowcaseSectionProps {
  onSelectProduct: (product: ClubProduct) => void;
}

export function DiscountShowcaseSection({
  onSelectProduct,
}: DiscountShowcaseSectionProps) {
  const { state, activeFooterRegion } = useClub();
  const { settings, products } = state;

  const showcase = settings.discountShowcase || STOREFRONT_CONFIG.discountShowcase;
  const baseCurrency = settings.currency || 'MAD';

  const resolvedEntries = useMemo(() => {
    if (!showcase.enabled || !Array.isArray(showcase.items)) return [];

    return showcase.items
      .map((item) => {
        const product = products.find((p) => p.id === item.productId);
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
      className="mb-10 sm:mb-12"
    >
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 mb-5 sm:mb-6">
        <div>
          <p className="text-[10px] uppercase tracking-[0.26em] text-[#B01220]">
            {showcase.subtitle || 'SELECTED PIECES WITH LIMITED DROP PRICING'}
          </p>
          <h2 className="mt-1 text-sm sm:text-base font-semibold uppercase tracking-[0.22em] text-white">
            {showcase.title || 'ARCHIVE REDUCTIONS'}
          </h2>
        </div>
        <span className="text-[10px] uppercase tracking-[0.2em] text-[#888892] tabular-nums">
          {resolvedEntries.length} {resolvedEntries.length === 1 ? 'OFFER' : 'OFFERS'}
        </span>
      </div>

      <div className="columns-2 sm:columns-3 gap-4 sm:gap-8 [column-fill:_balance]">
        {resolvedEntries.map(({ product, pricing }) => {
          const hasSavings =
            pricing.salePrice > 0 && pricing.originalPrice > pricing.salePrice;

          return (
            <article
              key={product.id}
              onClick={() => onSelectProduct(product)}
              className="break-inside-avoid mb-8 sm:mb-12 group cursor-pointer flex flex-col"
            >
              <div className="relative w-full overflow-hidden">
                {product.isMystery ? (
                  <div
                    className="w-full aspect-square flex items-center justify-center text-[80px] font-extrabold select-none border border-white/15"
                    style={{
                      backgroundColor: product.mysteryConfig?.mysteryBgColor || '#000000',
                      color: product.mysteryConfig?.questionMarkColor || '#ef4444',
                    }}
                  >
                    ?
                  </div>
                ) : (
                  <img
                    src={product.imageUrl}
                    alt={product.title}
                    loading="lazy"
                    className="w-full h-auto object-cover transition-transform duration-500 group-hover:scale-[1.02]"
                  />
                )}

                <div className="absolute inset-x-0 bottom-0 bg-black/80 backdrop-blur-md p-3 sm:p-4 opacity-0 group-hover:opacity-100 transition-opacity duration-300 flex flex-col space-y-1 text-center">
                  <h3 className="text-[11px] sm:text-xs font-semibold uppercase tracking-[0.14em] text-white truncate">
                    {product.title}
                  </h3>
                  <div className="flex items-center justify-center gap-2 text-xs tabular-nums">
                    {hasSavings ? (
                      <>
                        <span className="text-[#888892] line-through text-[10px]">
                          {formatMoneyInRegion(
                            pricing.originalPrice,
                            baseCurrency,
                            activeFooterRegion
                          )}
                        </span>
                        <span className="text-[#B01220] font-medium text-xs">
                          {formatMoneyInRegion(
                            pricing.salePrice,
                            baseCurrency,
                            activeFooterRegion
                          )}
                        </span>
                      </>
                    ) : (
                      <span className="text-[#B01220] text-xs font-medium">
                        {formatMoneyInRegion(
                          pricing.salePrice,
                          baseCurrency,
                          activeFooterRegion
                        )}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="pt-3 space-y-1 px-0.5">
                <h3 className="text-[11px] sm:text-xs font-medium uppercase tracking-[0.14em] text-white leading-snug">
                  {product.title}
                </h3>

                <div className="flex flex-wrap items-center gap-x-2 text-xs tabular-nums">
                  {hasSavings ? (
                    <>
                      <span className="text-[#888892] line-through text-[11px]">
                        {formatMoneyInRegion(
                          pricing.originalPrice,
                          baseCurrency,
                          activeFooterRegion
                        )}
                      </span>
                      <span className="text-[#B01220] font-medium">
                        {formatMoneyInRegion(
                          pricing.salePrice,
                          baseCurrency,
                          activeFooterRegion
                        )}
                      </span>
                    </>
                  ) : (
                    <span className="text-[#B01220]">
                      {formatMoneyInRegion(
                        pricing.salePrice,
                        baseCurrency,
                        activeFooterRegion
                      )}
                    </span>
                  )}
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}

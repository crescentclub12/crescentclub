import React, { useState } from 'react';
import { Plus, RotateCcw, Trash2 } from 'lucide-react';
import {
  STOREFRONT_CONFIG,
  type DiscountShowcaseConfig,
  type FooterFeatureConfig,
  type FooterRegionOption,
} from '../config/storefrontConfig.ts';
import type { ClubProduct, StoreSettings } from '../types.ts';

interface StorefrontFeatureSettingsPanelProps {
  draftSettings: StoreSettings;
  setDraftSettings: React.Dispatch<React.SetStateAction<StoreSettings>>;
  products: ClubProduct[];
}

export function StorefrontFeatureSettingsPanel({
  draftSettings,
  setDraftSettings,
  products,
}: StorefrontFeatureSettingsPanelProps) {
  const [newRegionCode, setNewRegionCode] = useState('');
  const [newRegionLabel, setNewRegionLabel] = useState('');
  const [newRegionFlag, setNewRegionFlag] = useState('');
  const [newRegionCurrency, setNewRegionCurrency] = useState('');
  const [newRegionRate, setNewRegionRate] = useState('1');

  const marqueeEnabled =
    draftSettings.announcementEnabled ?? STOREFRONT_CONFIG.announcementMarquee.enabled;
  const marqueeSpeed =
    draftSettings.announcementSpeedSeconds ??
    STOREFRONT_CONFIG.announcementMarquee.speedSeconds;

  const showcase: DiscountShowcaseConfig =
    draftSettings.discountShowcase || STOREFRONT_CONFIG.discountShowcase;
  const footerCfg: FooterFeatureConfig =
    draftSettings.footerConfig || STOREFRONT_CONFIG.footer;

  const updateShowcase = (patch: Partial<DiscountShowcaseConfig>) => {
    setDraftSettings((prev) => ({
      ...prev,
      discountShowcase: {
        ...(prev.discountShowcase || STOREFRONT_CONFIG.discountShowcase),
        ...patch,
      },
    }));
  };

  const updateFooterCfg = (patch: Partial<FooterFeatureConfig>) => {
    setDraftSettings((prev) => ({
      ...prev,
      footerConfig: {
        ...(prev.footerConfig || STOREFRONT_CONFIG.footer),
        ...patch,
      },
    }));
  };

  const toggleProductInShowcase = (product: ClubProduct) => {
    const exists = showcase.items.some((i) => i.productId === product.id);
    if (exists) {
      updateShowcase({
        items: showcase.items.filter((i) => i.productId !== product.id),
      });
    } else {
      const defaultSale =
        product.onSale && product.salePrice > 0 && product.salePrice < product.price
          ? product.salePrice
          : Math.max(1, Math.round(product.price * 0.85));
      const pct =
        product.price > defaultSale
          ? Math.round(((product.price - defaultSale) / product.price) * 100)
          : 15;
      updateShowcase({
        items: [
          ...showcase.items,
          {
            productId: product.id,
            discountLabel: `-${pct}%`,
            discountPercent: pct,
            customSalePrice: defaultSale,
          },
        ],
      });
    }
  };

  const updateShowcaseItem = (
    productId: string,
    patch: {
      discountLabel?: string;
      discountPercent?: number;
      customSalePrice?: number;
    }
  ) => {
    updateShowcase({
      items: showcase.items.map((item) =>
        item.productId === productId ? { ...item, ...patch } : item
      ),
    });
  };

  const handleAddRegion = () => {
    const code = newRegionCode.trim().toUpperCase();
    const label = newRegionLabel.trim();
    const currency = newRegionCurrency.trim().toUpperCase();
    const rate = Number(newRegionRate);
    if (!code || !label || !currency || !Number.isFinite(rate) || rate <= 0) return;

    const existing = footerCfg.regions.filter((r) => r.code !== code);
    const nextRegion: FooterRegionOption = {
      code,
      label,
      flag: newRegionFlag.trim(),
      currency,
      exchangeRateFromBase: rate,
    };
    updateFooterCfg({ regions: [...existing, nextRegion] });
    setNewRegionCode('');
    setNewRegionLabel('');
    setNewRegionFlag('');
    setNewRegionCurrency('');
    setNewRegionRate('1');
  };

  const handleResetToConfigFile = () => {
    setDraftSettings((prev) => ({
      ...prev,
      announcementEnabled: STOREFRONT_CONFIG.announcementMarquee.enabled,
      announcementText: STOREFRONT_CONFIG.announcementMarquee.text,
      announcementSpeedSeconds: STOREFRONT_CONFIG.announcementMarquee.speedSeconds,
      discountShowcase: structuredClone(STOREFRONT_CONFIG.discountShowcase),
      footerConfig: structuredClone(STOREFRONT_CONFIG.footer),
    }));
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#1E1E24] pt-6">
        <div>
          <h2 className="font-editorial text-2xl text-white">
            Storefront Enhancements (Marquee, Discount Showcase & Footer)
          </h2>
          <p className="text-[11px] text-[#8E8E99] mt-0.5">
            Synced with <code className="text-[#D4D4DC]">src/config/storefrontConfig.ts</code>. Click SAVE CHANGES below to publish edits.
          </p>
        </div>
        <button
          type="button"
          onClick={handleResetToConfigFile}
          className="inline-flex items-center gap-1.5 border border-[#282832] hover:border-white px-3 py-2 text-[10px] uppercase tracking-[0.16em] text-[#A0A0AC] hover:text-white cursor-pointer"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span>LOAD CONFIG FILE DEFAULTS</span>
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* 1. Top Scrolling Announcement Marquee */}
        <section className="bg-[#09090C]/92 border border-[#22222A] p-6 space-y-4">
          <h3 className="font-editorial text-xl text-white">
            1. Top Announcement Marquee
          </h3>

          <label className="flex items-center justify-between gap-4 py-2 border-b border-[#1D1D24] cursor-pointer">
            <div>
              <p className="text-xs font-medium uppercase tracking-[0.14em]">
                Show Top Scrolling Announcement Bar
              </p>
              <p className="text-[11px] text-[#8E8E99] mt-0.5">
                Displays a continuous horizontal scrolling banner across / and /store.
              </p>
            </div>
            <input
              type="checkbox"
              checked={marqueeEnabled}
              onChange={(e) =>
                setDraftSettings((prev) => ({
                  ...prev,
                  announcementEnabled: e.target.checked,
                }))
              }
              className="h-4 w-4 accent-white shrink-0"
            />
          </label>

          <div className="space-y-1.5">
            <label className="block text-[10px] uppercase tracking-[0.2em] text-[#888892]">
              MARQUEE ANNOUNCEMENT TEXT
            </label>
            <input
              type="text"
              value={draftSettings.announcementText}
              onChange={(e) =>
                setDraftSettings((prev) => ({
                  ...prev,
                  announcementText: e.target.value,
                }))
              }
              placeholder="FREE SHIPPING ON ORDERS OVER 400 DH"
              className="w-full bg-black border border-[#26262E] px-3.5 py-2.5 text-xs text-white focus:border-white focus:outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex justify-between text-[10px] uppercase tracking-[0.2em] text-[#888892]">
              <span>SCROLL LOOP DURATION (SPEED)</span>
              <span className="text-white tabular-nums">{marqueeSpeed}s</span>
            </div>
            <input
              type="range"
              min={6}
              max={60}
              step={1}
              value={marqueeSpeed}
              onChange={(e) =>
                setDraftSettings((prev) => ({
                  ...prev,
                  announcementSpeedSeconds: Number(e.target.value),
                }))
              }
              className="w-full accent-white cursor-pointer"
            />
            <div className="flex justify-between text-[9px] uppercase tracking-[0.16em] text-[#666670]">
              <span>Faster (6s)</span>
              <span>Default (22s)</span>
              <span>Slower (60s)</span>
            </div>
          </div>
        </section>

        {/* 3. Footer Country/Region & Accepted Payment Icons */}
        <section className="bg-[#09090C]/92 border border-[#22222A] p-6 space-y-4">
          <h3 className="font-editorial text-xl text-white">
            3. Footer Region Selector & Payment Icons
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 border-b border-[#1D1D24] pb-3">
            <label className="flex items-center justify-between gap-2 cursor-pointer border border-[#1E1E24] bg-black px-3 py-2.5">
              <span className="text-[10px] uppercase tracking-[0.16em] text-white">
                SHOW REGION DROPDOWN
              </span>
              <input
                type="checkbox"
                checked={footerCfg.showRegionSelector}
                onChange={(e) =>
                  updateFooterCfg({ showRegionSelector: e.target.checked })
                }
                className="h-4 w-4 accent-white"
              />
            </label>
            <label className="flex items-center justify-between gap-2 cursor-pointer border border-[#1E1E24] bg-black px-3 py-2.5">
              <span className="text-[10px] uppercase tracking-[0.16em] text-white">
                SHOW PAYMENT ICONS
              </span>
              <input
                type="checkbox"
                checked={footerCfg.showPaymentIcons}
                onChange={(e) =>
                  updateFooterCfg({ showPaymentIcons: e.target.checked })
                }
                className="h-4 w-4 accent-white"
              />
            </label>
          </div>

          <div className="space-y-2">
            <p className="text-[10px] uppercase tracking-[0.2em] text-[#888892]">
              TOGGLE ACCEPTED PAYMENT ICONS
            </p>
            <div className="flex flex-wrap gap-2">
              {footerCfg.paymentMethods.map((method) => (
                <label
                  key={method.id}
                  className="inline-flex items-center gap-2 border border-[#22222A] bg-black px-2.5 py-1.5 text-[10px] uppercase tracking-[0.14em] text-[#D4D4DC] cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={method.enabled}
                    onChange={(e) =>
                      updateFooterCfg({
                        paymentMethods: footerCfg.paymentMethods.map((m) =>
                          m.id === method.id ? { ...m, enabled: e.target.checked } : m
                        ),
                      })
                    }
                    className="accent-white"
                  />
                  <span>{method.label}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="space-y-2 pt-2 border-t border-[#1D1D24]">
            <p className="text-[10px] uppercase tracking-[0.2em] text-[#888892]">
              FOOTER COUNTRIES / CURRENCIES ({footerCfg.regions.length})
            </p>
            <div className="max-h-40 overflow-y-auto space-y-1.5 pr-1">
              {footerCfg.regions.map((region) => (
                <div
                  key={region.code}
                  className="flex items-center justify-between gap-2 bg-black border border-[#1E1E24] px-3 py-1.5 text-[11px]"
                >
                  <span className="text-white truncate">
                    {region.flag} {region.label} ({region.code}) — {region.currency} ×{' '}
                    {region.exchangeRateFromBase}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      updateFooterCfg({
                        regions: footerCfg.regions.filter((r) => r.code !== region.code),
                      })
                    }
                    aria-label={`Remove ${region.label}`}
                    className="text-[#888892] hover:text-red-400 p-1 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-5 gap-1.5 pt-1">
              <input
                type="text"
                placeholder="FR"
                value={newRegionCode}
                onChange={(e) => setNewRegionCode(e.target.value)}
                className="bg-black border border-[#26262E] px-2 py-1.5 text-[11px] text-white uppercase focus:border-white focus:outline-none"
              />
              <input
                type="text"
                placeholder="🇫🇷"
                value={newRegionFlag}
                onChange={(e) => setNewRegionFlag(e.target.value)}
                className="bg-black border border-[#26262E] px-2 py-1.5 text-[11px] text-white focus:border-white focus:outline-none"
              />
              <input
                type="text"
                placeholder="France"
                value={newRegionLabel}
                onChange={(e) => setNewRegionLabel(e.target.value)}
                className="bg-black border border-[#26262E] px-2 py-1.5 text-[11px] text-white focus:border-white focus:outline-none col-span-2"
              />
              <input
                type="text"
                placeholder="EUR"
                value={newRegionCurrency}
                onChange={(e) => setNewRegionCurrency(e.target.value)}
                className="bg-black border border-[#26262E] px-2 py-1.5 text-[11px] text-white uppercase focus:border-white focus:outline-none"
              />
            </div>
            <div className="flex items-center gap-2">
              <input
                type="number"
                step="0.001"
                min="0.001"
                placeholder="Rate vs base (e.g. 0.092)"
                value={newRegionRate}
                onChange={(e) => setNewRegionRate(e.target.value)}
                className="flex-1 bg-black border border-[#26262E] px-2.5 py-1.5 text-[11px] text-white tabular-nums focus:border-white focus:outline-none"
              />
              <button
                type="button"
                onClick={handleAddRegion}
                className="inline-flex items-center gap-1 border border-[#282832] hover:border-white px-3 py-1.5 text-[10px] uppercase tracking-[0.16em] text-white cursor-pointer"
              >
                <Plus className="h-3 w-3" />
                <span>ADD REGION</span>
              </button>
            </div>
          </div>
        </section>
      </div>

      {/* 2. Selectable Discount Products Showcase */}
      <section className="bg-[#09090C]/92 border border-[#22222A] p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#1D1D24] pb-4">
          <div>
            <h3 className="font-editorial text-xl text-white">
              2. Selectable Discount Products Section
            </h3>
            <p className="text-[11px] text-[#8E8E99] mt-0.5">
              Choose which specific catalog products appear in the discount showcase and edit their discount label, percentage, or sale price without altering unrelated products.
            </p>
          </div>
          <label className="inline-flex items-center gap-2 border border-[#22222A] bg-black px-3.5 py-2 cursor-pointer">
            <input
              type="checkbox"
              checked={showcase.enabled}
              onChange={(e) => updateShowcase({ enabled: e.target.checked })}
              className="h-4 w-4 accent-white"
            />
            <span className="text-[10px] uppercase tracking-[0.18em] text-white">
              SHOW ON STOREFRONT
            </span>
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="space-y-1.5">
            <label className="block text-[10px] uppercase tracking-[0.2em] text-[#888892]">
              SECTION TITLE
            </label>
            <input
              type="text"
              value={showcase.title}
              onChange={(e) => updateShowcase({ title: e.target.value })}
              className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white focus:border-white focus:outline-none"
            />
          </div>
          <div className="space-y-1.5">
            <label className="block text-[10px] uppercase tracking-[0.2em] text-[#888892]">
              SECTION SUBTITLE
            </label>
            <input
              type="text"
              value={showcase.subtitle}
              onChange={(e) => updateShowcase({ subtitle: e.target.value })}
              className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white focus:border-white focus:outline-none"
            />
          </div>
          <div className="space-y-1.5">
            <label className="block text-[10px] uppercase tracking-[0.2em] text-[#888892]">
              FALLBACK BADGE LABEL
            </label>
            <input
              type="text"
              value={showcase.defaultBadgeLabel}
              onChange={(e) => updateShowcase({ defaultBadgeLabel: e.target.value })}
              className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white focus:border-white focus:outline-none"
            />
          </div>
        </div>

        <div className="space-y-2">
          <p className="text-[10px] uppercase tracking-[0.2em] text-[#888892]">
            CATALOG PRODUCTS ({showcase.items.length} SELECTED)
          </p>
          <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
            {products.map((product) => {
              const selectedItem = showcase.items.find(
                (i) => i.productId === product.id
              );
              const isSelected = Boolean(selectedItem);

              return (
                <div
                  key={product.id}
                  className={`border p-3 transition-colors ${
                    isSelected
                      ? 'border-[#3A3A46] bg-black'
                      : 'border-[#1A1A22] bg-[#060608]/70'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <label className="flex items-center gap-3 cursor-pointer flex-1 min-w-[200px]">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleProductInShowcase(product)}
                        className="h-4 w-4 accent-white shrink-0"
                      />
                      <img
                        src={product.imageUrl}
                        alt={product.title}
                        className="h-10 w-10 object-contain bg-black border border-[#22222A] p-0.5 shrink-0"
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-medium uppercase tracking-[0.12em] text-white truncate">
                          {product.title}
                        </p>
                        <p className="text-[10px] text-[#888892] tabular-nums">
                          Base price: {product.price} {draftSettings.currency || 'MAD'}
                        </p>
                      </div>
                    </label>

                    {isSelected && selectedItem && (
                      <div className="grid grid-cols-3 gap-2 w-full sm:w-auto sm:min-w-[360px]">
                        <div>
                          <label className="block text-[9px] uppercase tracking-[0.16em] text-[#888892] mb-1">
                            LABEL
                          </label>
                          <input
                            type="text"
                            placeholder="-20%"
                            value={selectedItem.discountLabel || ''}
                            onChange={(e) =>
                              updateShowcaseItem(product.id, {
                                discountLabel: e.target.value,
                              })
                            }
                            className="w-full bg-[#09090C] border border-[#26262E] px-2 py-1.5 text-[11px] text-white focus:border-white focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-[9px] uppercase tracking-[0.16em] text-[#888892] mb-1">
                            DISCOUNT %
                          </label>
                          <input
                            type="number"
                            min={0}
                            max={95}
                            value={selectedItem.discountPercent ?? ''}
                            onChange={(e) => {
                              const pct = e.target.value === '' ? undefined : Number(e.target.value);
                              const computedPrice =
                                pct && pct > 0 && pct < 100
                                  ? Math.max(1, Math.round(product.price * (1 - pct / 100)))
                                  : undefined;
                              updateShowcaseItem(product.id, {
                                discountPercent: pct,
                                customSalePrice: computedPrice,
                                discountLabel: pct ? `-${pct}%` : selectedItem.discountLabel,
                              });
                            }}
                            className="w-full bg-[#09090C] border border-[#26262E] px-2 py-1.5 text-[11px] text-white tabular-nums focus:border-white focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-[9px] uppercase tracking-[0.16em] text-[#888892] mb-1">
                            SALE PRICE
                          </label>
                          <input
                            type="number"
                            min={1}
                            value={selectedItem.customSalePrice ?? ''}
                            onChange={(e) => {
                              const sale = e.target.value === '' ? undefined : Number(e.target.value);
                              const pct =
                                sale && product.price > sale
                                  ? Math.round(((product.price - sale) / product.price) * 100)
                                  : undefined;
                              updateShowcaseItem(product.id, {
                                customSalePrice: sale,
                                discountPercent: pct,
                                discountLabel: pct ? `-${pct}%` : selectedItem.discountLabel,
                              });
                            }}
                            className="w-full bg-[#09090C] border border-[#26262E] px-2 py-1.5 text-[11px] text-white tabular-nums focus:border-white focus:outline-none"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>
    </div>
  );
}

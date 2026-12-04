import React, { useMemo, useState } from 'react';
import {
  Eye,
  Monitor,
  Smartphone,
  Sparkles,
  X,
} from 'lucide-react';
import { normalizeWebsiteEditorConfig } from '../config/websiteEditorSchema.ts';
import { ClubPreviewOverrideProvider, useClub } from '../lib/authContext.tsx';
import {
  getEffectivePrice,
  getEffectiveProductWithShowcase,
  resolveStorefrontProductImage,
} from '../lib/clubData.ts';
import { PreviewRouterOverrideProvider } from '../lib/router.tsx';
import { HomePage } from '../pages/HomePage.tsx';
import { StorePage } from '../pages/StorePage.tsx';
import type { StoreSettings } from '../types.ts';
import { AnnouncementMarquee } from './AnnouncementMarquee.tsx';
import { DiscountShowcaseSection } from './DiscountShowcaseSection.tsx';
import { NormalizedProductStage } from './NormalizedProductStage.tsx';
import { ScheduledPromoBanner } from './ScheduledPromoBanner.tsx';
import { ThemeStyleBridge } from './ThemeStyleBridge.tsx';

export type PreviewTargetTab =
  | 'homepage'
  | 'storefront'
  | 'banner_promo'
  | 'product_card'
  | 'boutique3d'
  | 'seo_head';

interface WebsiteLivePreviewProps {
  open: boolean;
  draftSettings: StoreSettings;
  publishedSettings: StoreSettings;
  initialTarget?: PreviewTargetTab;
  onClose: () => void;
}

export function WebsiteLivePreview({
  open,
  draftSettings,
  publishedSettings,
  initialTarget = 'homepage',
  onClose,
}: WebsiteLivePreviewProps) {
  const { state } = useClub();
  const [target, setTarget] = useState<PreviewTargetTab>(initialTarget);
  const [viewport, setViewport] = useState<'desktop' | 'mobile'>('desktop');
  const [sourceMode, setSourceMode] = useState<'draft' | 'published'>('draft');
  const [previewProductIdx, setPreviewProductIdx] = useState(0);

  const activeSettings = sourceMode === 'draft' ? draftSettings : publishedSettings;
  const editor = useMemo(
    () => normalizeWebsiteEditorConfig(activeSettings.siteEditor),
    [activeSettings.siteEditor]
  );

  const sampleProduct = useMemo(() => {
    const raw = state.products[previewProductIdx] || state.products[0];
    if (!raw) return null;
    return getEffectiveProductWithShowcase(raw, activeSettings.discountShowcase);
  }, [activeSettings.discountShowcase, previewProductIdx, state.products]);

  if (!open) return null;

  const handlePreviewNavigate = (to: string) => {
    if (to.startsWith('/store')) setTarget('storefront');
    else if (to.startsWith('/boutique')) setTarget('boutique3d');
    else setTarget('homepage');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-black/95 text-white"
      role="dialog"
      aria-modal="true"
      aria-label="Live Website Preview"
    >
      {/* Top Preview Controls Bar */}
      <div className="border-b border-[#222228] bg-[#08080B] px-4 py-3 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 mr-2">
            <Eye className="h-4 w-4 text-[#C26B6E]" />
            <span className="text-[11px] font-semibold uppercase tracking-[0.2em]">
              LIVE PREVIEW
            </span>
          </div>

          {(
            [
              { id: 'homepage', label: 'HOMEPAGE' },
              { id: 'storefront', label: 'STOREFRONT (/store)' },
              { id: 'banner_promo', label: 'BANNER & PROMOS' },
              { id: 'product_card', label: 'PRODUCT CARD' },
              { id: 'boutique3d', label: '3D BOUTIQUE' },
              { id: 'seo_head', label: 'SEO / GOOGLE' },
            ] as Array<{ id: PreviewTargetTab; label: string }>
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTarget(t.id)}
              className={`px-2.5 py-1.5 text-[10px] uppercase tracking-[0.16em] border cursor-pointer ${
                target === t.id
                  ? 'bg-white text-black border-white font-semibold'
                  : 'bg-black text-[#8E8E99] border-[#24242A] hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Compare Draft vs Published Live */}
          <div className="inline-flex border border-[#24242A] bg-black p-0.5">
            <button
              type="button"
              onClick={() => setSourceMode('draft')}
              className={`px-2.5 py-1 text-[10px] uppercase tracking-[0.16em] cursor-pointer ${
                sourceMode === 'draft'
                  ? 'bg-[#C26B6E] text-white font-semibold'
                  : 'text-[#888892] hover:text-white'
              }`}
            >
              DRAFT
            </button>
            <button
              type="button"
              onClick={() => setSourceMode('published')}
              className={`px-2.5 py-1 text-[10px] uppercase tracking-[0.16em] cursor-pointer ${
                sourceMode === 'published'
                  ? 'bg-white text-black font-semibold'
                  : 'text-[#888892] hover:text-white'
              }`}
            >
              PUBLISHED LIVE
            </button>
          </div>

          {/* Viewport Switcher */}
          <div className="inline-flex border border-[#24242A] bg-black p-0.5">
            <button
              type="button"
              onClick={() => setViewport('desktop')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-[10px] uppercase tracking-[0.16em] cursor-pointer ${
                viewport === 'desktop'
                  ? 'bg-white text-black font-semibold'
                  : 'text-[#888892] hover:text-white'
              }`}
            >
              <Monitor className="h-3 w-3" />
              <span>DESKTOP</span>
            </button>
            <button
              type="button"
              onClick={() => setViewport('mobile')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-[10px] uppercase tracking-[0.16em] cursor-pointer ${
                viewport === 'mobile'
                  ? 'bg-white text-black font-semibold'
                  : 'text-[#888892] hover:text-white'
              }`}
            >
              <Smartphone className="h-3 w-3" />
              <span>MOBILE (390PX)</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close live preview"
            className="inline-flex items-center gap-1.5 border border-[#2E2E38] bg-black hover:border-white px-3 py-1.5 text-[10px] uppercase tracking-[0.18em] text-white cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
            <span>CLOSE</span>
          </button>
        </div>
      </div>

      {/* Preview Canvas Frame */}
      <div className="flex-1 overflow-auto bg-[#030305] p-3 sm:p-6 flex justify-center">
        <div
          className={`border border-[#26262E] bg-[#070709] shadow-2xl overflow-y-auto overflow-x-hidden transition-all duration-300 ${
            viewport === 'mobile'
              ? 'w-[390px] max-w-full rounded-xl'
              : 'w-full max-w-[1280px]'
          }`}
          style={{
            minHeight: '640px',
            maxHeight: '100%',
            // Keep fixed overlays inside HomePage/StorePage cleanly contained in preview transform context
            transform: 'translateZ(0)',
          }}
        >
          <PreviewRouterOverrideProvider
            previewPath={
              target === 'storefront'
                ? '/store'
                : target === 'boutique3d'
                ? '/boutique'
                : '/'
            }
            onPreviewNavigate={handlePreviewNavigate}
          >
            <ClubPreviewOverrideProvider
              overrideSettings={activeSettings}
              previewCanAccessStore={target === 'storefront'}
            >
              <ThemeStyleBridge settings={activeSettings} viewportOverride={viewport}>
                {target === 'homepage' && <HomePage />}

                {target === 'storefront' && <StorePage />}

                {target === 'banner_promo' && (
                  <div className="space-y-6 p-6">
                    <div className="border border-[#22222A] p-4 space-y-2">
                      <p className="text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                        TOP ANNOUNCEMENT MARQUEE PREVIEW
                      </p>
                      <AnnouncementMarquee />
                    </div>
                    <div className="border border-[#22222A] p-4 space-y-2">
                      <p className="text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                        HOMEPAGE PROMO / SCHEDULED BANNER
                      </p>
                      <ScheduledPromoBanner placement="homepage_banner" />
                    </div>
                    <div className="border border-[#22222A] p-4 space-y-2">
                      <p className="text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                        STOREFRONT ARCHIVE REDUCTIONS SHOWCASE
                      </p>
                      <DiscountShowcaseSection
                        onSelectProduct={() => {}}
                        onQuickAddProduct={() => {}}
                      />
                    </div>
                  </div>
                )}

                {target === 'product_card' && sampleProduct && (
                  <div className="p-8 flex flex-col items-center space-y-6">
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      <label className="text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                        SAMPLE PIECE:
                      </label>
                      <select
                        value={previewProductIdx}
                        onChange={(e) => setPreviewProductIdx(Number(e.target.value))}
                        className="bg-black border border-[#2C2C34] px-3 py-1.5 text-xs text-white"
                      >
                        {state.products.map((p, idx) => (
                          <option key={p.id} value={idx}>
                            {p.title}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div
                      className="w-72 group border p-4 flex flex-col items-center"
                      style={{
                        backgroundColor: editor.storefront.cardBackgroundColor,
                        borderColor: editor.storefront.cardBorderColor,
                        textAlign: editor.storefront.cardTextAlign,
                      }}
                    >
                      <NormalizedProductStage
                        product={sampleProduct}
                        displayImg={resolveStorefrontProductImage(sampleProduct.imageUrl)}
                        displayBackImg={
                          sampleProduct.backImageUrl
                            ? resolveStorefrontProductImage(sampleProduct.backImageUrl)
                            : ''
                        }
                        isAboveFold
                      />
                      <div className="w-full space-y-2 pt-2">
                        <h3 className="text-xs font-medium uppercase tracking-[0.2em] text-white">
                          {sampleProduct.title}
                        </h3>
                        <p className="text-xs text-[#D4D4DC] tabular-nums">
                          {getEffectivePrice(sampleProduct)} {activeSettings.currency || 'MAD'}
                        </p>
                        <button
                          type="button"
                          className="w-full max-w-[168px] border border-white/30 bg-black/55 text-white py-2 px-3 text-[10px] font-semibold uppercase tracking-[0.22em]"
                          style={{ borderRadius: editor.design.buttonRadius }}
                        >
                          {sampleProduct.stock <= 0
                            ? editor.storefront.soldOutButtonText
                            : editor.storefront.addToCartButtonText}
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {target === 'boutique3d' && (
                  <div className="p-6 sm:p-10 space-y-6">
                    <div
                      className="border border-[#24242C] p-6 space-y-5 relative overflow-hidden"
                      style={{
                        background: `radial-gradient(circle at 50% 35%, ${editor.boutique3d.warmSpotColor}22 0%, ${editor.boutique3d.wallTintColor} 58%, ${editor.boutique3d.floorTintColor} 100%)`,
                      }}
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <Sparkles className="h-4 w-4 text-[#C26B6E]" />
                          <p className="text-xs uppercase tracking-[0.24em] text-white font-semibold">
                            3D BOUTIQUE SCENE CONFIGURATION PREVIEW
                          </p>
                        </div>
                        <span className="border border-white/25 bg-black/60 px-3 py-1 text-[10px] uppercase tracking-[0.2em]">
                          {editor.boutique3d.skipButtonText}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                        <div className="border border-white/10 bg-black/65 p-4 space-y-2">
                          <p className="text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                            ARCHITECTURAL PALETTE
                          </p>
                          <div className="flex items-center gap-2">
                            <span
                              className="h-5 w-5 border border-white/30"
                              style={{ backgroundColor: editor.boutique3d.wallTintColor }}
                            />
                            <span>Wall {editor.boutique3d.wallTintColor}</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <span
                              className="h-5 w-5 border border-white/30"
                              style={{ backgroundColor: editor.boutique3d.floorTintColor }}
                            />
                            <span>Floor {editor.boutique3d.floorTintColor}</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <span
                              className="h-5 w-5 border border-white/30"
                              style={{ backgroundColor: editor.boutique3d.alcoveTintColor }}
                            />
                            <span>Alcove {editor.boutique3d.alcoveTintColor}</span>
                          </div>
                        </div>

                        <div className="border border-white/10 bg-black/65 p-4 space-y-1.5">
                          <p className="text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                            CAMERA & PERFORMANCE
                          </p>
                          <p>Tour Duration: {editor.boutique3d.tourDurationSeconds}s</p>
                          <p>Door Speed: {editor.boutique3d.doorOpenSpeed}×</p>
                          <p>
                            FOV: {viewport === 'mobile' ? editor.boutique3d.mobileFov : editor.boutique3d.desktopFov}°
                          </p>
                          <p>Zoom Offset: {editor.boutique3d.cameraZoomOffset}</p>
                          <p>
                            Pixel Ratio Cap:{' '}
                            {viewport === 'mobile'
                              ? editor.boutique3d.mobilePixelRatioCap
                              : editor.boutique3d.desktopPixelRatioCap}
                          </p>
                        </div>

                        <div className="border border-white/10 bg-black/65 p-4 space-y-1.5">
                          <p className="text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                            VISIBLE 3D ELEMENTS
                          </p>
                          <p>Entrance Logo: {editor.boutique3d.showEntranceLogo ? 'ON' : 'OFF'}</p>
                          <p>Main Wall Logo: {editor.boutique3d.showMainWallLogo ? 'ON' : 'OFF'}</p>
                          <p>Center Plinth: {editor.boutique3d.showCenterPlinth ? 'ON' : 'OFF'}</p>
                          <p>Garment Racks: {editor.boutique3d.showGarmentRacks ? 'ON' : 'OFF'}</p>
                          <p>Glass Transmission: {editor.boutique3d.enableGlassTransmission ? 'ON' : 'OFF'}</p>
                        </div>
                      </div>

                      <div className="border border-white/10 bg-black/70 p-4 space-y-2">
                        <p className="text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                          STAGE TOUR CAPTIONS
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {editor.boutique3d.stageCaptions.map((cap, i) => (
                            <span
                              key={`${cap}-${i}`}
                              className="border border-white/20 px-2.5 py-1 text-[10px] uppercase tracking-[0.18em]"
                            >
                              {i + 1}. {cap}
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {target === 'seo_head' && (
                  <div className="p-6 sm:p-10 space-y-6">
                    <div className="border border-[#24242C] bg-[#0B0B0F] p-6 space-y-3 max-w-2xl mx-auto">
                      <p className="text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                        SEARCH ENGINE RESULT PREVIEW
                      </p>
                      <p className="text-xs text-emerald-400 font-mono">
                        {editor.seo.canonicalUrl || editor.seo.sitemapBaseUrl || 'https://crescent-club.pages.dev/'}
                      </p>
                      <h3 className="text-lg font-medium text-sky-400">
                        {editor.seo.metaTitle || activeSettings.brandName}
                      </h3>
                      <p className="text-xs text-[#A3A3AF] leading-relaxed">
                        {editor.seo.metaDescription}
                      </p>
                      <p className="text-[10px] uppercase tracking-[0.16em] text-[#7A7A86]">
                        ROBOTS: {editor.seo.robotsIndex ? 'INDEX' : 'NOINDEX'},{' '}
                        {editor.seo.robotsFollow ? 'FOLLOW' : 'NOFOLLOW'}
                      </p>
                    </div>

                    <div className="border border-[#24242C] bg-[#0B0B0F] p-6 space-y-3 max-w-2xl mx-auto">
                      <p className="text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                        SOCIAL SHARE (OPEN GRAPH) CARD PREVIEW
                      </p>
                      {(editor.seo.ogImageUrl || editor.branding.socialShareImageUrl) && (
                        <img
                          src={editor.seo.ogImageUrl || editor.branding.socialShareImageUrl}
                          alt="Social preview"
                          className="w-full h-48 object-cover border border-[#222228]"
                        />
                      )}
                      <p className="text-sm font-semibold text-white">
                        {editor.seo.ogTitle || editor.seo.metaTitle}
                      </p>
                      <p className="text-xs text-[#A3A3AF]">
                        {editor.seo.ogDescription || editor.seo.metaDescription}
                      </p>
                    </div>
                  </div>
                )}
              </ThemeStyleBridge>
            </ClubPreviewOverrideProvider>
          </PreviewRouterOverrideProvider>
        </div>
      </div>
    </div>
  );
}

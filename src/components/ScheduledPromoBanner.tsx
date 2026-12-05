import React from 'react';
import { ArrowRight } from 'lucide-react';
import {
  getActiveScheduledAnnouncement,
  normalizeWebsiteEditorConfig,
  sanitizeSafeUrl,
} from '../config/websiteEditorSchema.ts';
import { useClub } from '../lib/authContext.tsx';
import { useRouter } from '../lib/router.tsx';

export function ScheduledPromoBanner({
  placement,
  onCategorySelect,
}: {
  placement: 'homepage_banner' | 'store_banner';
  onCategorySelect?: (category: string) => void;
}) {
  const { state } = useClub();
  const { navigate } = useRouter();
  const editor = normalizeWebsiteEditorConfig(state.settings.siteEditor);

  const scheduled = getActiveScheduledAnnouncement(editor, placement);
  const homepagePromo =
    placement === 'homepage_banner' && editor.homepage.promoBanner.enabled
      ? editor.homepage.promoBanner
      : null;

  if (!scheduled && !homepagePromo) {
    return null;
  }

  const title = scheduled ? scheduled.title : homepagePromo?.title || '';
  const message = scheduled ? scheduled.message : homepagePromo?.subtitle || '';
  const ctaText = scheduled ? scheduled.ctaText : homepagePromo?.ctaText || '';
  const ctaUrl = sanitizeSafeUrl(scheduled ? scheduled.ctaUrl : homepagePromo?.ctaUrl || '');
  const bg = scheduled
    ? scheduled.backgroundColor || '#0C0C10'
    : homepagePromo?.backgroundColor || '#0C0C10';
  const fg = scheduled ? scheduled.textColor || '#FFFFFF' : homepagePromo?.textColor || '#FFFFFF';
  const bannerImg = homepagePromo?.imageUrl ? sanitizeSafeUrl(homepagePromo.imageUrl) : '';
  const bannerMobileImg = homepagePromo?.mobileImageUrl
    ? sanitizeSafeUrl(homepagePromo.mobileImageUrl)
    : bannerImg;

  const handleCta = () => {
    if (!ctaUrl) return;
    if (ctaUrl.startsWith('category:') && onCategorySelect) {
      onCategorySelect(ctaUrl.slice('category:'.length));
      return;
    }
    if (ctaUrl.startsWith('/')) {
      navigate(ctaUrl);
      return;
    }
    window.location.assign(ctaUrl);
  };

  return (
    <section
      aria-label="Promotional announcement"
      className="w-full border border-[#24242C] p-4 sm:p-5 text-center space-y-2.5 overflow-hidden relative"
      style={{ backgroundColor: bg, color: fg }}
    >
      {bannerImg && (
        <picture className="pointer-events-none absolute inset-0 opacity-25">
          {bannerMobileImg && <source media="(max-width: 639px)" srcSet={bannerMobileImg} />}
          <img
            src={bannerImg}
            alt=""
            loading="lazy"
            decoding="async"
            className="h-full w-full object-cover"
          />
        </picture>
      )}
      <div className="relative z-10 space-y-2">
        {title && (
          <p className="text-[11px] font-semibold uppercase tracking-[0.24em]">{title}</p>
        )}
        {message && (
          <p className="text-xs opacity-90 leading-relaxed max-w-xl mx-auto">{message}</p>
        )}
        {ctaText && ctaUrl && (
          <div className="pt-1">
            <button
              type="button"
              onClick={handleCta}
              className="inline-flex items-center gap-1.5 border border-current px-4 py-1.5 text-[10px] font-semibold uppercase tracking-[0.2em] hover:opacity-80 transition-opacity cursor-pointer"
            >
              <span>{ctaText}</span>
              <ArrowRight className="h-3 w-3" />
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

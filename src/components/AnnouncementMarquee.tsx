import React, { useMemo } from 'react';
import { STOREFRONT_CONFIG } from '../config/storefrontConfig.ts';
import {
  getActiveScheduledAnnouncement,
  normalizeWebsiteEditorConfig,
} from '../config/websiteEditorSchema.ts';
import { useClub } from '../lib/authContext.tsx';

export function AnnouncementMarquee({
  spacerWhenHidden = false,
  transparent = false,
}: {
  spacerWhenHidden?: boolean;
  /** Blend into the page background (no bar color / border). */
  transparent?: boolean;
}) {
  const { state } = useClub();
  const { settings } = state;
  const scheduledMarquee = useMemo(() => {
    const editor = normalizeWebsiteEditorConfig(settings.siteEditor);
    return getActiveScheduledAnnouncement(editor, 'marquee');
  }, [settings.siteEditor]);

  const enabled =
    Boolean(scheduledMarquee) ||
    (settings.announcementEnabled ?? STOREFRONT_CONFIG.announcementMarquee.enabled);
  const text = (
    scheduledMarquee
      ? `${scheduledMarquee.title ? `${scheduledMarquee.title} — ` : ''}${scheduledMarquee.message}`
      : settings.announcementText ?? ''
  ).trim();
  const separator = STOREFRONT_CONFIG.announcementMarquee.separator || '•';
  const rawSpeed =
    settings.announcementSpeedSeconds ??
    STOREFRONT_CONFIG.announcementMarquee.speedSeconds;
  const speedSeconds = Math.min(90, Math.max(5, Number(rawSpeed) || 22));

  if (!enabled || !text) {
    return spacerWhenHidden ? <div className="h-2" /> : null;
  }

  const repeatCount = 6;
  const segments = Array.from({ length: repeatCount }, (_, idx) => idx);

  return (
    <div
      role="region"
      aria-label="Store announcement"
      className={`w-full py-2.5 ${transparent ? 'bg-transparent border-b border-transparent' : 'border-b border-[#26262C] bg-[#0A0A0C]'} overflow-hidden font-mono-tabular text-[10px] sm:text-[11px] font-semibold uppercase tracking-[0.2em] text-[#E8E8EE] marquee-pause-on-hover select-none`}
      style={
        scheduledMarquee
          ? {
              backgroundColor: scheduledMarquee.backgroundColor || undefined,
              color: scheduledMarquee.textColor || undefined,
            }
          : undefined
      }
    >
      <div
        className="animate-crescent-marquee"
        style={{ '--marquee-duration': `${speedSeconds}s` } as React.CSSProperties}
      >
        {[0, 1].map((trackIdx) => (
          <div
            key={trackIdx}
            aria-hidden={trackIdx === 1}
            className="flex shrink-0 items-center"
          >
            {segments.map((segIdx) => (
              <span key={segIdx} className="inline-flex items-center whitespace-nowrap">
                <span className="px-6">{text}</span>
                <span className="text-[#9A9AA6]">{separator}</span>
              </span>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

import React from 'react';
import { STOREFRONT_CONFIG } from '../config/storefrontConfig.ts';
import {
  getActiveScheduledAnnouncement,
  normalizeWebsiteEditorConfig,
} from '../config/websiteEditorSchema.ts';
import { useClub } from '../lib/authContext.tsx';

export function AnnouncementMarquee({
  spacerWhenHidden = false,
}: {
  spacerWhenHidden?: boolean;
}) {
  const { state } = useClub();
  const { settings } = state;
  const editor = normalizeWebsiteEditorConfig(settings.siteEditor);
  const scheduledMarquee = getActiveScheduledAnnouncement(editor, 'marquee');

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
    return spacerWhenHidden ? <div className="min-h-[34px] w-full" aria-hidden="true" /> : null;
  }

  const repeatCount = 6;
  const segments = Array.from({ length: repeatCount }, (_, idx) => idx);

  return (
    <div
      role="region"
      aria-label="Store announcement"
      className="w-full border-b border-[#222228] bg-[#08080A]/92 py-2 overflow-hidden text-[10px] sm:text-[11px] uppercase tracking-[0.22em] text-[#D4D4DC] marquee-pause-on-hover select-none"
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
                <span className="text-[#666672]">{separator}</span>
              </span>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

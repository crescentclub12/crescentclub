import {
  collectSettingsImageUrls,
  computeSettingsDiffSummary,
  sanitizeSafeUrl,
} from '../src/config/websiteEditorSchema.ts';
import type {
  AssetUsageRef,
  StoreSettings,
  WebsiteEditorVersion,
} from '../src/types.ts';

export function isValidAssetFilename(filename: string): boolean {
  if (!filename || filename.includes('..') || filename.includes('/') || filename.includes('\\')) {
    return false;
  }
  return /^[a-zA-Z0-9._-]+\.(png|jpg|jpeg|webp)$/i.test(filename);
}

function matchesAssetUrl(url: unknown, targetUrl: string, filename: string): boolean {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  return (
    trimmed === targetUrl ||
    trimmed.endsWith(`/api/uploads/${filename}`) ||
    trimmed === filename
  );
}

export function findAssetUsageRefs(
  filename: string,
  products: Array<Record<string, unknown>>,
  publishedSettings: Partial<StoreSettings> | null | undefined,
  draftSettings: Partial<StoreSettings> | null | undefined
): AssetUsageRef[] {
  const refs: AssetUsageRef[] = [];
  const targetUrl = `/api/uploads/${filename}`;

  for (const prod of products || []) {
    const title = String(prod.title || prod.id || 'Product');
    const id = String(prod.id || '');
    const gallery = Array.isArray(prod.gallery) ? prod.gallery : [];
    const matched =
      matchesAssetUrl(prod.imageUrl, targetUrl, filename) ||
      matchesAssetUrl(prod.backImageUrl, targetUrl, filename) ||
      gallery.some((g) => matchesAssetUrl(g, targetUrl, filename));

    if (matched) {
      refs.push({
        kind: 'product',
        label: `Product: ${title}`,
        targetId: id,
      });
    }
  }

  for (const url of collectSettingsImageUrls(publishedSettings)) {
    if (matchesAssetUrl(url, targetUrl, filename)) {
      refs.push({
        kind: 'published_setting',
        label: 'Live Website Settings',
      });
      break;
    }
  }

  for (const url of collectSettingsImageUrls(draftSettings)) {
    if (matchesAssetUrl(url, targetUrl, filename)) {
      refs.push({
        kind: 'draft_setting',
        label: 'Unpublished Website Draft',
      });
      break;
    }
  }

  return refs;
}

export function buildPublishedVersionRecord(params: {
  previousLive: Partial<StoreSettings> | null | undefined;
  nextLive: StoreSettings;
  existingVersions: WebsiteEditorVersion[];
  publishedBy: string;
  note?: string;
}): WebsiteEditorVersion {
  const prevMax = params.existingVersions.reduce(
    (max, v) => (v.versionNumber > max ? v.versionNumber : max),
    0
  );
  const versionNumber = prevMax + 1;
  const summary = computeSettingsDiffSummary(params.previousLive || {}, params.nextLive);

  return {
    id: `ver-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    versionNumber,
    publishedAt: new Date().toISOString(),
    publishedBy: params.publishedBy,
    note: (params.note || '').trim() || `Published v${versionNumber}`,
    summary: summary.length > 0 ? summary : ['Published current configuration'],
    snapshot: params.nextLive,
  };
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function buildDynamicSitemapXml(
  originFallback: string,
  settings?: Partial<StoreSettings> | null
): string {
  const seo = settings?.siteEditor?.seo;
  const rawBase = sanitizeSafeUrl(seo?.sitemapBaseUrl || '') || originFallback;
  const base = rawBase.replace(/\/+$/, '');
  const nowDate = new Date().toISOString().split('T')[0];

  const urls =
    seo?.robotsIndex === false
      ? []
      : [
          { loc: `${base}/`, changefreq: 'daily', priority: '1.0' },
          { loc: `${base}/store`, changefreq: 'daily', priority: '0.9' },
          { loc: `${base}/boutique`, changefreq: 'weekly', priority: '0.8' },
        ];

  const entries = urls
    .map(
      (u) =>
        `  <url>\n    <loc>${escapeXml(u.loc)}</loc>\n    <lastmod>${nowDate}</lastmod>\n    <changefreq>${u.changefreq}</changefreq>\n    <priority>${u.priority}</priority>\n  </url>`
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries}\n</urlset>\n`;
}

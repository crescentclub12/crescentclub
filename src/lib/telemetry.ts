export interface ApiFailureRecord {
  id: string;
  url: string;
  status: number;
  message: string;
  at: string;
}

export interface JsErrorRecord {
  id: string;
  message: string;
  source?: string;
  at: string;
}

export interface ImageAuditItem {
  src: string;
  alt: string;
  loaded: boolean;
  naturalWidth: number;
  naturalHeight: number;
}

export interface LayoutAuditResult {
  viewportWidth: number;
  viewportHeight: number;
  scrollWidth: number;
  hasHorizontalOverflow: boolean;
  smallTapTargetCount: number;
  isMobileViewport: boolean;
}

export interface TelemetrySnapshot {
  collectedAt: string;
  online: boolean;
  navigation: {
    ttfbMs: number | null;
    domContentLoadedMs: number | null;
    loadCompleteMs: number | null;
    firstContentfulPaintMs: number | null;
  };
  sceneLoadTimesMs: {
    homeLogo: number | null;
    boutique: number | null;
  };
  jsErrors: JsErrorRecord[];
  apiFailures: ApiFailureRecord[];
  device: {
    hardwareConcurrency: number | null;
    deviceMemoryGb: number | null;
    reducedMotionPreferred: boolean;
  };
}

let initialized = false;
const jsErrors: JsErrorRecord[] = [];
const apiFailures: ApiFailureRecord[] = [];
const sceneLoadTimesMs: { homeLogo: number | null; boutique: number | null } = {
  homeLogo: null,
  boutique: null,
};

export function initTelemetryListeners(): void {
  if (typeof window === 'undefined' || initialized) return;
  initialized = true;

  window.addEventListener('error', (event) => {
    const message = event.message || 'Uncaught script error';
    jsErrors.unshift({
      id: `err-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      message,
      source: event.filename ? `${event.filename}:${event.lineno}` : undefined,
      at: new Date().toISOString(),
    });
    if (jsErrors.length > 30) jsErrors.length = 30;
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const message =
      reason instanceof Error
        ? reason.message
        : typeof reason === 'string'
        ? reason
        : 'Unhandled promise rejection';
    jsErrors.unshift({
      id: `rej-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      message,
      at: new Date().toISOString(),
    });
    if (jsErrors.length > 30) jsErrors.length = 30;
  });
}

export function recordSceneLoadTime(scene: 'homeLogo' | 'boutique', durationMs: number): void {
  if (!Number.isFinite(durationMs) || durationMs < 0) return;
  sceneLoadTimesMs[scene] = Math.round(durationMs);
}

export function recordApiFailure(entry: { url: string; status: number; message: string }): void {
  apiFailures.unshift({
    id: `api-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    url: entry.url,
    status: entry.status,
    message: entry.message,
    at: new Date().toISOString(),
  });
  if (apiFailures.length > 40) apiFailures.length = 40;
}

export function clearTelemetryLogs(): void {
  jsErrors.length = 0;
  apiFailures.length = 0;
}

export function runImageAudit(): {
  total: number;
  loaded: number;
  broken: ImageAuditItem[];
} {
  if (typeof document === 'undefined') {
    return { total: 0, loaded: 0, broken: [] };
  }
  const imgs = Array.from(document.querySelectorAll('img'));
  const items: ImageAuditItem[] = imgs.map((img) => ({
    src: img.getAttribute('src') || '(empty)',
    alt: img.getAttribute('alt') || '',
    loaded: img.complete && img.naturalWidth > 0,
    naturalWidth: img.naturalWidth,
    naturalHeight: img.naturalHeight,
  }));
  const broken = items.filter((i) => !i.loaded);
  return {
    total: items.length,
    loaded: items.length - broken.length,
    broken,
  };
}

export function runLayoutAudit(): LayoutAuditResult {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return {
      viewportWidth: 0,
      viewportHeight: 0,
      scrollWidth: 0,
      hasHorizontalOverflow: false,
      smallTapTargetCount: 0,
      isMobileViewport: false,
    };
  }

  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const scrollWidth = document.documentElement.scrollWidth;
  const hasHorizontalOverflow = scrollWidth > viewportWidth + 2;

  let smallTapTargetCount = 0;
  const interactive = Array.from(document.querySelectorAll('button, a'));
  for (const el of interactive) {
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) continue;
    if (rect.height < 28) {
      smallTapTargetCount += 1;
    }
  }

  return {
    viewportWidth,
    viewportHeight,
    scrollWidth,
    hasHorizontalOverflow,
    smallTapTargetCount,
    isMobileViewport: viewportWidth < 768,
  };
}

export function getTelemetrySnapshot(): TelemetrySnapshot {
  let ttfbMs: number | null = null;
  let domContentLoadedMs: number | null = null;
  let loadCompleteMs: number | null = null;
  let firstContentfulPaintMs: number | null = null;

  if (typeof performance !== 'undefined') {
    const navEntries = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
    if (navEntries && navEntries.length > 0) {
      const nav = navEntries[0];
      if (nav.responseStart > 0) ttfbMs = Math.round(nav.responseStart);
      if (nav.domContentLoadedEventEnd > 0) {
        domContentLoadedMs = Math.round(nav.domContentLoadedEventEnd);
      }
      if (nav.loadEventEnd > 0) {
        loadCompleteMs = Math.round(nav.loadEventEnd);
      }
    }
    const paintEntries = performance.getEntriesByType('paint');
    const fcp = paintEntries.find((p) => p.name === 'first-contentful-paint');
    if (fcp) {
      firstContentfulPaintMs = Math.round(fcp.startTime);
    }
  }

  const navAny = typeof navigator !== 'undefined' ? (navigator as unknown as {
    hardwareConcurrency?: number;
    deviceMemory?: number;
  }) : {};

  const reducedMotionPreferred =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  return {
    collectedAt: new Date().toISOString(),
    online: typeof navigator !== 'undefined' ? navigator.onLine : true,
    navigation: {
      ttfbMs,
      domContentLoadedMs,
      loadCompleteMs,
      firstContentfulPaintMs,
    },
    sceneLoadTimesMs: { ...sceneLoadTimesMs },
    jsErrors: [...jsErrors],
    apiFailures: [...apiFailures],
    device: {
      hardwareConcurrency:
        typeof navAny.hardwareConcurrency === 'number' ? navAny.hardwareConcurrency : null,
      deviceMemoryGb: typeof navAny.deviceMemory === 'number' ? navAny.deviceMemory : null,
      reducedMotionPreferred,
    },
  };
}

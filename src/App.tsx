import React, { Suspense, lazy, useEffect } from 'react';
import { ThemeStyleBridge } from './components/ThemeStyleBridge.tsx';
import {
  normalizeWebsiteEditorConfig,
  sanitizeSafeUrl,
} from './config/websiteEditorSchema.ts';
import { ClubProvider, useClub } from './lib/authContext.tsx';
import { RouterProvider, useRouter } from './lib/router.tsx';
import { HomePage } from './pages/HomePage.tsx';

const AdminDashboardPage = lazy(() =>
  import('./pages/AdminDashboardPage.tsx').then((m) => ({ default: m.AdminDashboardPage }))
);
const OwnerAppPage = lazy(() =>
  import('./pages/OwnerAppPage.tsx').then((m) => ({ default: m.OwnerAppPage }))
);
const BoutiquePage = lazy(() =>
  import('./pages/BoutiquePage.tsx').then((m) => ({ default: m.BoutiquePage }))
);
const StorePage = lazy(() =>
  import('./pages/StorePage.tsx').then((m) => ({ default: m.StorePage }))
);
const ClosedPage = lazy(() =>
  import('./pages/ClosedPage.tsx').then((m) => ({ default: m.ClosedPage }))
);

function RouteLoadingShell() {
  return (
    <div className="min-h-screen bg-[#060608] text-white flex items-center justify-center">
      <span className="text-[10px] uppercase tracking-[0.28em] text-[#888892]">
        CRESCENT CLUB®
      </span>
    </div>
  );
}

function upsertMeta(attr: 'name' | 'property', key: string, content: string) {
  if (typeof document === 'undefined') return;
  let el = document.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  if (!content) {
    if (el) el.removeAttribute('content');
    return;
  }
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  if (el.getAttribute('content') !== content) {
    el.setAttribute('content', content);
  }
}

function AppRoutes() {
  const { path } = useRouter();
  const { state } = useClub();

  useEffect(() => {
    const brand = state.settings.brandName || 'CRESCENT CLUB®';
    const tagline = state.settings.brandTagline || 'NOT MADE TO BLEND.';
    const editor = normalizeWebsiteEditorConfig(state.settings.siteEditor);
    const { branding, seo } = editor;
    const isAdminRoute = path === '/admin' || path === '/admin/login' || path === '/admin/setup';
    const isOwnerRoute = path === '/owner' || path === '/owner/login' || path === '/owner/setup';

    const formatPattern = (pageName: string) =>
      (branding.storePageTitlePattern || '{brand} | {page}')
        .replace(/\{brand\}/g, brand)
        .replace(/\{page\}/g, pageName)
        .replace(/\{tagline\}/g, tagline);

    if (isAdminRoute) {
      document.title =
        path === '/admin/login' ? 'CRESCENT ADMIN | Sign In' : 'CRESCENT ADMIN | Operations Console';
    } else if (isOwnerRoute) {
      document.title =
        path === '/owner/login' ? 'CRESCENT OWNER | Sign In' : 'CRESCENT OWNER | Command App';
    } else if (path === '/closed') {
      document.title = formatPattern('Store Closed');
    } else if (path === '/boutique') {
      document.title = formatPattern('3D Boutique');
    } else if (path === '/store') {
      document.title = branding.storeBrowserTitle?.trim() || formatPattern('Streetwear Store');
    } else {
      document.title = seo.metaTitle?.trim() || `${brand} | ${tagline}`;
    }

    const customFavicon = sanitizeSafeUrl(branding.faviconUrl);
    const customApple = sanitizeSafeUrl(branding.appleTouchIconUrl);

    const manifestHref = isAdminRoute
      ? '/manifest-admin.json'
      : isOwnerRoute
      ? '/manifest-owner.json'
      : '/manifest.json';
    const appleIconHref = isAdminRoute
      ? '/apple-touch-icon-admin.png'
      : isOwnerRoute
      ? '/apple-touch-icon-owner.png'
      : customApple || '/apple-touch-icon.png';
    const faviconHref = isAdminRoute
      ? '/pwa-admin-192x192.png'
      : isOwnerRoute
      ? '/pwa-owner-192x192.png'
      : customFavicon || '/pwa-192x192.png';
    const appTitle = isAdminRoute
      ? 'CRESCENT ADMIN'
      : isOwnerRoute
      ? 'CRESCENT OWNER'
      : brand.slice(0, 24) || 'CRESCENT';

    const manifestEl = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    if (manifestEl && manifestEl.getAttribute('href') !== manifestHref) {
      manifestEl.setAttribute('href', manifestHref);
    }
    const appleTouchEl = document.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]');
    if (appleTouchEl && appleTouchEl.getAttribute('href') !== appleIconHref) {
      appleTouchEl.setAttribute('href', appleIconHref);
    }
    const iconEl = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (iconEl && iconEl.getAttribute('href') !== faviconHref) {
      iconEl.setAttribute('href', faviconHref);
    }
    const appleTitleMeta = document.querySelector<HTMLMetaElement>(
      'meta[name="apple-mobile-web-app-title"]'
    );
    if (appleTitleMeta && appleTitleMeta.getAttribute('content') !== appTitle) {
      appleTitleMeta.setAttribute('content', appTitle);
    }

    if (!isAdminRoute && !isOwnerRoute) {
      const desc = (seo.metaDescription || branding.brandDescription || '').trim();
      const ogTitle = (seo.ogTitle || document.title).trim();
      const ogDesc = (seo.ogDescription || desc).trim();
      const ogImage = sanitizeSafeUrl(seo.ogImageUrl || branding.socialShareImageUrl);
      const canonical = sanitizeSafeUrl(seo.canonicalUrl);
      const robots = `${seo.robotsIndex ? 'index' : 'noindex'},${seo.robotsFollow ? 'follow' : 'nofollow'}`;

      upsertMeta('name', 'description', desc);
      upsertMeta('name', 'keywords', seo.keywords?.trim() || '');
      upsertMeta('name', 'robots', robots);
      upsertMeta('property', 'og:title', ogTitle);
      upsertMeta('property', 'og:description', ogDesc);
      if (ogImage) {
        upsertMeta('property', 'og:image', ogImage);
      }

      if (canonical) {
        let canonicalEl = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
        if (!canonicalEl) {
          canonicalEl = document.createElement('link');
          canonicalEl.setAttribute('rel', 'canonical');
          document.head.appendChild(canonicalEl);
        }
        canonicalEl.setAttribute('href', canonical);
      }
    }
  }, [path, state.settings.brandName, state.settings.brandTagline, state.settings.siteEditor]);

  if (path === '/admin' || path === '/admin/login' || path === '/admin/setup') {
    return (
      <Suspense fallback={<RouteLoadingShell />}>
        <AdminDashboardPage
          initialMode={path === '/admin/login' ? 'login' : path === '/admin/setup' ? 'claim' : undefined}
        />
      </Suspense>
    );
  }
  if (path === '/owner' || path === '/owner/login' || path === '/owner/setup') {
    return (
      <Suspense fallback={<RouteLoadingShell />}>
        <OwnerAppPage
          initialMode={path === '/owner/login' ? 'login' : path === '/owner/setup' ? 'claim' : undefined}
        />
      </Suspense>
    );
  }
  if (path === '/closed') {
    return (
      <ThemeStyleBridge settings={state.settings}>
        <Suspense fallback={<RouteLoadingShell />}>
          <ClosedPage />
        </Suspense>
      </ThemeStyleBridge>
    );
  }
  if (path === '/boutique') {
    return (
      <ThemeStyleBridge settings={state.settings}>
        <Suspense fallback={<RouteLoadingShell />}>
          <BoutiquePage />
        </Suspense>
      </ThemeStyleBridge>
    );
  }
  if (path === '/store') {
    return (
      <ThemeStyleBridge settings={state.settings}>
        <Suspense fallback={<RouteLoadingShell />}>
          <StorePage />
        </Suspense>
      </ThemeStyleBridge>
    );
  }
  return (
    <ThemeStyleBridge settings={state.settings}>
      <HomePage />
    </ThemeStyleBridge>
  );
}

export default function App() {
  return (
    <RouterProvider>
      <ClubProvider>
        <AppRoutes />
      </ClubProvider>
    </RouterProvider>
  );
}

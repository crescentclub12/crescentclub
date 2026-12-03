import React, { Suspense, lazy, useEffect } from 'react';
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

function AppRoutes() {
  const { path } = useRouter();
  const { state } = useClub();

  useEffect(() => {
    const brand = state.settings.brandName || 'CRESCENT CLUB®';
    const tagline = state.settings.brandTagline || 'NOT MADE TO BLEND.';
    const isAdminRoute = path === '/admin' || path === '/admin/login' || path === '/admin/setup';
    const isOwnerRoute = path === '/owner' || path === '/owner/login' || path === '/owner/setup';

    if (isAdminRoute) {
      document.title =
        path === '/admin/login' ? 'CRESCENT ADMIN | Sign In' : 'CRESCENT ADMIN | Operations Console';
    } else if (isOwnerRoute) {
      document.title =
        path === '/owner/login' ? 'CRESCENT OWNER | Sign In' : 'CRESCENT OWNER | Command App';
    } else if (path === '/closed') {
      document.title = `${brand} | Store Closed`;
    } else if (path === '/boutique') {
      document.title = `${brand} | 3D Boutique`;
    } else if (path === '/store') {
      document.title = `${brand} | Streetwear Store`;
    } else {
      document.title = `${brand} | ${tagline}`;
    }

    const manifestHref = isAdminRoute
      ? '/manifest-admin.json'
      : isOwnerRoute
      ? '/manifest-owner.json'
      : '/manifest.json';
    const appleIconHref = isAdminRoute
      ? '/apple-touch-icon-admin.png'
      : isOwnerRoute
      ? '/apple-touch-icon-owner.png'
      : '/apple-touch-icon.png';
    const faviconHref = isAdminRoute
      ? '/pwa-admin-192x192.png'
      : isOwnerRoute
      ? '/pwa-owner-192x192.png'
      : '/pwa-192x192.png';
    const appTitle = isAdminRoute
      ? 'CRESCENT ADMIN'
      : isOwnerRoute
      ? 'CRESCENT OWNER'
      : 'CRESCENT';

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
  }, [path, state.settings.brandName, state.settings.brandTagline]);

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
      <Suspense fallback={<RouteLoadingShell />}>
        <ClosedPage />
      </Suspense>
    );
  }
  if (path === '/boutique') {
    return (
      <Suspense fallback={<RouteLoadingShell />}>
        <BoutiquePage />
      </Suspense>
    );
  }
  if (path === '/store') {
    return (
      <Suspense fallback={<RouteLoadingShell />}>
        <StorePage />
      </Suspense>
    );
  }
  return <HomePage />;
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

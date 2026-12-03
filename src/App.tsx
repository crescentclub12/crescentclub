import React, { useEffect } from 'react';
import { SpeedInsights } from '@vercel/speed-insights/react';
import { ClubProvider, useClub } from './lib/authContext.tsx';
import { RouterProvider, useRouter } from './lib/router.tsx';
import { AdminDashboardPage } from './pages/AdminDashboardPage.tsx';
import { BoutiquePage } from './pages/BoutiquePage.tsx';
import { ClosedPage } from './pages/ClosedPage.tsx';
import { HomePage } from './pages/HomePage.tsx';
import { OwnerAppPage } from './pages/OwnerAppPage.tsx';
import { StorePage } from './pages/StorePage.tsx';

function AppRoutes() {
  const { path } = useRouter();
  const { state } = useClub();

  useEffect(() => {
    const brand = state.settings.brandName || 'CRESCENT CLUB®';
    const tagline = state.settings.brandTagline || 'NOT MADE TO BLEND.';
    const isAdminRoute = path === '/admin' || path === '/admin/login' || path === '/admin/setup';
    const isOwnerRoute = path === '/owner' || path === '/owner/login' || path === '/owner/setup';

    if (isAdminRoute) {
      document.title = path === '/admin/login' ? 'CRESCENT ADMIN | Sign In' : 'CRESCENT ADMIN | Operations Console';
    } else if (isOwnerRoute) {
      document.title = path === '/owner/login' ? 'CRESCENT OWNER | Sign In' : 'CRESCENT OWNER | Command App';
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
    const appleTitleMeta = document.querySelector<HTMLMetaElement>('meta[name="apple-mobile-web-app-title"]');
    if (appleTitleMeta && appleTitleMeta.getAttribute('content') !== appTitle) {
      appleTitleMeta.setAttribute('content', appTitle);
    }
  }, [path, state.settings.brandName, state.settings.brandTagline]);

  if (path === '/admin' || path === '/admin/login' || path === '/admin/setup') {
    return (
      <AdminDashboardPage
        initialMode={path === '/admin/login' ? 'login' : path === '/admin/setup' ? 'claim' : undefined}
      />
    );
  }
  if (path === '/owner' || path === '/owner/login' || path === '/owner/setup') {
    return (
      <OwnerAppPage
        initialMode={path === '/owner/login' ? 'login' : path === '/owner/setup' ? 'claim' : undefined}
      />
    );
  }
  if (path === '/closed') {
    return <ClosedPage />;
  }
  if (path === '/boutique') {
    return <BoutiquePage />;
  }
  if (path === '/store') {
    return <StorePage />;
  }
  return <HomePage />;
}

export default function App() {
  return (
    <RouterProvider>
      <ClubProvider>
        <AppRoutes />
        <SpeedInsights />
      </ClubProvider>
    </RouterProvider>
  );
}

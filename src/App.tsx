import React, { useEffect } from 'react';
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
    if (path === '/admin' || path === '/admin/login' || path === '/admin/setup') {
      document.title = path === '/admin/login' ? `${brand} | Admin Sign In` : `${brand} | Admin Console`;
    } else if (path === '/owner' || path === '/owner/login' || path === '/owner/setup') {
      document.title = path === '/owner/login' ? `${brand} | Owner Sign In` : `${brand} | Owner App`;
    } else if (path === '/closed') {
      document.title = `${brand} | Store Closed`;
    } else if (path === '/boutique') {
      document.title = `${brand} | 3D Boutique`;
    } else if (path === '/store') {
      document.title = `${brand} | Streetwear Store`;
    } else {
      document.title = `${brand} | ${tagline}`;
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
      </ClubProvider>
    </RouterProvider>
  );
}

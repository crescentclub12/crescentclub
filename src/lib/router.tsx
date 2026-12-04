import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';

interface RouterContextValue {
  path: string;
  search: string;
  navigate: (to: string, options?: { replace?: boolean }) => void;
}

const RouterContext = createContext<RouterContextValue>({
  path: '/',
  search: '',
  navigate: () => {},
});

const PreviewRouterOverrideContext = createContext<RouterContextValue | null>(null);

export function PreviewRouterOverrideProvider({
  previewPath,
  onPreviewNavigate,
  children,
}: {
  previewPath: string;
  onPreviewNavigate: (to: string) => void;
  children: React.ReactNode;
}) {
  const value: RouterContextValue = {
    path: previewPath,
    search: '',
    navigate: (to) => onPreviewNavigate(to),
  };
  return (
    <PreviewRouterOverrideContext.Provider value={value}>
      {children}
    </PreviewRouterOverrideContext.Provider>
  );
}

function normalizePath(raw: string): string {
  if (!raw) return '/';
  const [pathname] = raw.split('?');
  if (pathname.length > 1 && pathname.endsWith('/')) {
    return pathname.slice(0, -1);
  }
  return pathname || '/';
}

function extractSearch(raw: string): string {
  if (!raw) return '';
  const idx = raw.indexOf('?');
  return idx >= 0 ? raw.slice(idx) : '';
}

export function RouterProvider({ children }: { children: React.ReactNode }) {
  const [path, setPath] = useState<string>(() => normalizePath(window.location.pathname));
  const [search, setSearch] = useState<string>(() => window.location.search || '');

  useEffect(() => {
    const handlePopState = () => {
      setPath(normalizePath(window.location.pathname));
      setSearch(window.location.search || '');
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const navigate = useCallback((to: string, options?: { replace?: boolean }) => {
    const next = normalizePath(to);
    const nextSearch = extractSearch(to);
    if (options?.replace) {
      window.history.replaceState({}, '', to);
    } else {
      window.history.pushState({}, '', to);
    }
    setPath(next);
    setSearch(nextSearch);
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, []);

  return (
    <RouterContext.Provider value={{ path, search, navigate }}>
      {children}
    </RouterContext.Provider>
  );
}

export function useRouter() {
  const previewCtx = useContext(PreviewRouterOverrideContext);
  const mainCtx = useContext(RouterContext);
  return previewCtx || mainCtx;
}

export function Link({
  to,
  children,
  className,
  onClick,
}: {
  to: string;
  children: React.ReactNode;
  className?: string;
  onClick?: (e: React.MouseEvent<HTMLAnchorElement>) => void;
}) {
  const { navigate } = useRouter();
  return (
    <a
      href={to}
      className={className}
      onClick={(e) => {
        if (onClick) onClick(e);
        if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        navigate(to);
      }}
    >
      {children}
    </a>
  );
}

/// <reference lib="webworker" />
import { cleanupOutdatedCaches, precacheAndRoute } from 'workbox-precaching';

declare let self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<{ url: string; revision: string | null }>;
};

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST || []);

const ADMIN_PREFIX = '/admin';
const OWNER_PREFIX = '/' + 'owner';
const ROLE_SHELL_CACHE = 'crescent-role-shells-v1';

function resolveRoleShellUrl(pathname: string): string {
  const clean = (pathname || '/').toLowerCase();
  if (clean === ADMIN_PREFIX || clean.startsWith(`${ADMIN_PREFIX}/`)) {
    return '/admin.html';
  }
  if (clean === OWNER_PREFIX || clean.startsWith(`${OWNER_PREFIX}/`)) {
    return `${OWNER_PREFIX}.html`;
  }
  return '/index.html';
}

function resolveRoleIcon(targetPath: string): string {
  const clean = (targetPath || '/').toLowerCase();
  if (clean.startsWith(ADMIN_PREFIX)) return '/pwa-admin-192x192.png';
  if (clean.startsWith(OWNER_PREFIX)) return '/pwa-owner-192x192.png';
  return '/pwa-192x192.png';
}

self.addEventListener('install', () => {
  void self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  if (event.request.mode !== 'navigate') return;
  const reqUrl = new URL(event.request.url);
  if (reqUrl.origin !== self.location.origin) return;
  if (reqUrl.pathname.startsWith('/api/')) return;

  const shellUrl = resolveRoleShellUrl(reqUrl.pathname);

  event.respondWith(
    (async () => {
      try {
        const networkRes = await fetch(event.request);
        if (networkRes && networkRes.ok) {
          const cache = await caches.open(ROLE_SHELL_CACHE);
          void cache.put(shellUrl, networkRes.clone()).catch(() => {});
        }
        return networkRes;
      } catch {
        const shellCache = await caches.open(ROLE_SHELL_CACHE);
        const cachedShell = await shellCache.match(shellUrl);
        if (cachedShell) return cachedShell;
        const precachedShell = await caches.match(shellUrl, { ignoreSearch: true });
        if (precachedShell) return precachedShell;
        if (shellUrl === '/index.html') {
          const fallback = await caches.match('/index.html', { ignoreSearch: true });
          if (fallback) return fallback;
        }
        return new Response('Offline', { status: 503, statusText: 'Offline' });
      }
    })()
  );
});

interface PushMessageData {
  title?: string;
  body?: string;
  url?: string;
  tag?: string;
  badgeCount?: number;
  notificationId?: string;
  orderNumber?: string;
  type?: string;
}

self.addEventListener('push', (event) => {
  let payload: PushMessageData = {
    title: 'CRESCENT CLUB®',
    body: 'New store activity requires your attention.',
    url: '/',
  };

  if (event.data) {
    try {
      const parsed = event.data.json() as PushMessageData;
      if (parsed && typeof parsed === 'object') {
        payload = { ...payload, ...parsed };
      }
    } catch {
      const text = event.data.text();
      if (text) payload.body = text;
    }
  }

  const title = String(payload.title || 'CRESCENT CLUB®').slice(0, 120);
  const body = String(payload.body || 'New store activity.').slice(0, 260);
  const targetUrl = String(payload.url || '/');
  const tag = payload.tag || payload.notificationId || `crescent-${Date.now()}`;
  const roleIcon = resolveRoleIcon(targetUrl);

  const badgeTask = (async () => {
    try {
      const nav = self.navigator as Navigator & {
        setAppBadge?: (count?: number) => Promise<void>;
      };
      if (typeof nav.setAppBadge === 'function' && typeof payload.badgeCount === 'number') {
        if (payload.badgeCount > 0) {
          await nav.setAppBadge(payload.badgeCount);
        }
      }
    } catch {
      // Badge API optional across browsers
    }
  })();

  const notifyTask = self.registration.showNotification(title, {
    body,
    icon: roleIcon,
    badge: roleIcon,
    tag,
    data: {
      url: targetUrl,
      notificationId: payload.notificationId || '',
      orderNumber: payload.orderNumber || '',
    },
  });

  event.waitUntil(Promise.all([notifyTask, badgeTask]));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = (event.notification.data || {}) as { url?: string };
  const targetUrl = typeof data.url === 'string' && data.url ? data.url : '/';

  event.waitUntil(
    (async () => {
      const allClients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });

      const resolvedUrl = new URL(targetUrl, self.location.origin);
      const targetShell = resolveRoleShellUrl(resolvedUrl.pathname);

      for (const client of allClients) {
        try {
          if (!client.url.startsWith(self.location.origin)) continue;
          const clientUrl = new URL(client.url);
          if (resolveRoleShellUrl(clientUrl.pathname) !== targetShell) continue;
          if ('focus' in client) {
            await client.focus();
            if ('navigate' in client && typeof client.navigate === 'function') {
              await client.navigate(resolvedUrl.href);
            }
            return;
          }
        } catch {
          // continue checking other windows
        }
      }

      if (self.clients.openWindow) {
        await self.clients.openWindow(resolvedUrl.href);
      }
    })()
  );
});

self.addEventListener('message', (event) => {
  const msg = event.data as { type?: string; count?: number; unreadCount?: number } | undefined;
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'BADGE_SYNC') {
    const nav = self.navigator as Navigator & {
      setAppBadge?: (count?: number) => Promise<void>;
      clearAppBadge?: () => Promise<void>;
    };
    const count = Number(msg.count ?? msg.unreadCount ?? 0);
    if (count > 0 && typeof nav.setAppBadge === 'function') {
      void nav.setAppBadge(count).catch(() => {});
    } else if (count <= 0 && typeof nav.clearAppBadge === 'function') {
      void nav.clearAppBadge().catch(() => {});
    }
  }
});

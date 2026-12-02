/// <reference lib="webworker" />
import { cleanupOutdatedCaches, precacheAndRoute } from 'workbox-precaching';

declare let self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<{ url: string; revision: string | null }>;
};

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST || []);

self.addEventListener('install', () => {
  void self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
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
    url: '/owner?tab=orders',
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
  const targetUrl = String(payload.url || '/owner');
  const tag = payload.tag || payload.notificationId || `crescent-${Date.now()}`;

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
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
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
  const targetUrl = typeof data.url === 'string' && data.url ? data.url : '/owner';

  event.waitUntil(
    (async () => {
      const allClients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });

      const resolvedTarget = new URL(targetUrl, self.location.origin).href;

      for (const client of allClients) {
        try {
          if (client.url.startsWith(self.location.origin) && 'focus' in client) {
            await client.focus();
            if ('navigate' in client && typeof client.navigate === 'function') {
              await client.navigate(resolvedTarget);
            }
            return;
          }
        } catch {
          // continue checking other windows
        }
      }

      if (self.clients.openWindow) {
        await self.clients.openWindow(resolvedTarget);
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

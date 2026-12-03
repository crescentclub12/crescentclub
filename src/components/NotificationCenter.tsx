import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bell,
  BellOff,
  Check,
  CheckCheck,
  ChevronRight,
  RefreshCw,
  Send,
  Smartphone,
  Trash2,
  X,
} from 'lucide-react';
import type { NotificationCategory, OwnerNotification, PushSubscriptionInfo } from '../types.ts';
import {
  deletePushSubscription,
  fetchPushSubscriptions,
  fetchVapidPublicKey,
  sendTestPushNotification,
  subscribeWebPush,
  unsubscribeWebPush,
} from '../lib/api.ts';
import { useClub } from '../lib/authContext.tsx';

interface NotificationCenterProps {
  role: 'owner' | 'admin';
  onSelectNotification?: (notification: OwnerNotification) => void;
  buttonClassName?: string;
}

const CATEGORY_TABS: Array<{ id: NotificationCategory; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'orders', label: 'Orders' },
  { id: 'early_access', label: 'Early Access' },
  { id: 'payments', label: 'Payments' },
  { id: 'email_errors', label: 'Email Errors' },
  { id: 'cancellations', label: 'Cancellations' },
];

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function arrayBufferToBase64Url(buf: ArrayBuffer | null): string {
  if (!buf) return '';
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return window.btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function detectPlatformState() {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return { isIOS: false, isStandalone: false, supportsPush: false };
  }
  const ua = navigator.userAgent || '';
  const isIOS =
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const nav = navigator as Navigator & { standalone?: boolean };
  const isStandalone =
    window.matchMedia?.('(display-mode: standalone)').matches || nav.standalone === true;
  const supportsPush =
    'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  return { isIOS, isStandalone, supportsPush };
}

function describeUserAgent(ua?: string): string {
  if (!ua) return 'Registered Device';
  if (/iPhone|iPad|iPod/.test(ua)) return 'iPhone / iOS Web App';
  if (/Android/.test(ua)) return 'Android Browser / PWA';
  if (/Macintosh|Mac OS/.test(ua)) return 'macOS Desktop';
  if (/Windows/.test(ua)) return 'Windows Desktop';
  return 'Web Browser';
}

export function NotificationCenter({
  role,
  onSelectNotification,
  buttonClassName = '',
}: NotificationCenterProps) {
  const {
    notifications,
    unreadNotificationsCount,
    notificationsLoading,
    refreshNotifications,
    markNotificationRead,
    markAllNotificationsRead,
    removeNotification,
  } = useClub();

  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<NotificationCategory>('all');
  const [showIosGuide, setShowIosGuide] = useState(false);
  const [pushExpanded, setPushExpanded] = useState(false);

  const [vapidConfigured, setVapidConfigured] = useState(false);
  const [vapidPublicKey, setVapidPublicKey] = useState('');
  const [subscriptions, setSubscriptions] = useState<PushSubscriptionInfo[]>([]);
  const [currentEndpoint, setCurrentEndpoint] = useState<string>('');
  const [permissionState, setPermissionState] = useState<string>(() =>
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'
  );
  const [pushBusy, setPushBusy] = useState(false);
  const [pushFeedback, setPushFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const platform = useMemo(() => detectPlatformState(), []);

  const loadPushState = useCallback(async () => {
    const [keyRes, subsRes] = await Promise.all([
      fetchVapidPublicKey(),
      fetchPushSubscriptions(role),
    ]);
    if (keyRes.ok) {
      setVapidConfigured(Boolean(keyRes.data.configured && keyRes.data.publicKey));
      setVapidPublicKey(keyRes.data.publicKey || '');
    }
    if (subsRes.ok && Array.isArray(subsRes.data.subscriptions)) {
      setSubscriptions(subsRes.data.subscriptions);
    }
    if (typeof Notification !== 'undefined') {
      setPermissionState(Notification.permission);
    }
    if ('serviceWorker' in navigator) {
      try {
        const reg = await navigator.serviceWorker.getRegistration();
        const existing = await reg?.pushManager?.getSubscription();
        setCurrentEndpoint(existing?.endpoint || '');
      } catch {
        setCurrentEndpoint('');
      }
    }
  }, [role]);

  useEffect(() => {
    if (open) {
      void refreshNotifications(category === 'all' ? undefined : category);
      void loadPushState();
    }
  }, [category, loadPushState, open, refreshNotifications]);

  const filteredNotifications = useMemo(() => {
    if (category === 'all') return notifications;
    return notifications.filter((n) => n.category === category);
  }, [category, notifications]);

  const handleEnablePush = async () => {
    setPushFeedback(null);
    if (platform.isIOS && !platform.isStandalone) {
      setShowIosGuide(true);
      setPushFeedback({
        ok: false,
        text: 'On iPhone/iPad, first tap Share -> Add to Home Screen, then open CRESCENT CLUB® from your Home Screen to enable lock-screen Push alerts.',
      });
      return;
    }
    if (!platform.supportsPush) {
      setPushFeedback({
        ok: false,
        text: 'This browser does not support Web Push notifications.',
      });
      return;
    }
    if (!vapidConfigured || !vapidPublicKey) {
      setPushFeedback({
        ok: false,
        text: 'VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY must be set in server secrets before subscribing.',
      });
      return;
    }

    setPushBusy(true);
    try {
      const perm = await Notification.requestPermission();
      setPermissionState(perm);
      if (perm !== 'granted') {
        setPushFeedback({
          ok: false,
          text:
            perm === 'denied'
              ? 'Notification permission was blocked in browser settings.'
              : 'Notification permission was dismissed.',
        });
        return;
      }

      let reg = await navigator.serviceWorker.getRegistration();
      if (!reg) {
        reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
      }
      const readyReg = await navigator.serviceWorker.ready;
      const appServerKey = urlBase64ToUint8Array(vapidPublicKey);

      let sub = await readyReg.pushManager.getSubscription();
      if (!sub) {
        sub = await readyReg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: appServerKey.buffer as ArrayBuffer,
        });
      }

      const p256dh = arrayBufferToBase64Url(sub.getKey('p256dh'));
      const auth = arrayBufferToBase64Url(sub.getKey('auth'));
      if (!p256dh || !auth) {
        setPushFeedback({
          ok: false,
          text: 'Browser subscription did not provide valid encryption keys.',
        });
        return;
      }

      const saveRes = await subscribeWebPush(
        {
          endpoint: sub.endpoint,
          keys: { p256dh, auth },
          userAgent: navigator.userAgent,
        },
        role
      );
      if (!saveRes.ok) {
        setPushFeedback({
          ok: false,
          text: saveRes.data.error || 'Could not save push subscription on server.',
        });
        return;
      }

      setCurrentEndpoint(sub.endpoint);
      await loadPushState();
      setPushFeedback({
        ok: true,
        text: `Push alerts enabled for ${role.toUpperCase()} on this device.`,
      });
    } catch (err) {
      setPushFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to enable Web Push alerts.',
      });
    } finally {
      setPushBusy(false);
    }
  };

  const handleDisableThisDevice = async () => {
    setPushBusy(true);
    setPushFeedback(null);
    try {
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        const sub = await reg?.pushManager?.getSubscription();
        if (sub) {
          await unsubscribeWebPush({ endpoint: sub.endpoint }, role);
          await sub.unsubscribe().catch(() => {});
        }
      } else if (currentEndpoint) {
        await unsubscribeWebPush({ endpoint: currentEndpoint }, role);
      }
      setCurrentEndpoint('');
      await loadPushState();
      setPushFeedback({ ok: true, text: 'Push alerts disabled on this device.' });
    } catch (err) {
      setPushFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to unsubscribe device.',
      });
    } finally {
      setPushBusy(false);
    }
  };

  const handleSendTestPush = async () => {
    setPushBusy(true);
    setPushFeedback(null);
    try {
      const res = await sendTestPushNotification(undefined, role);
      if (!res.ok) {
        setPushFeedback({
          ok: false,
          text:
            res.data.error ||
            res.data.errors?.[0] ||
            'Could not deliver test Web Push notification.',
        });
      } else {
        const sent = Number(res.data.sentCount) || 0;
        const removed = Number(res.data.removedCount) || 0;
        setPushFeedback({
          ok: sent > 0,
          text:
            sent > 0
              ? `Real Web Push sent to ${sent} device(s)${
                  removed > 0 ? ` (${removed} stale pruned)` : ''
                }.`
              : 'No active subscribed devices found for your role.',
        });
      }
      await loadPushState();
    } finally {
      setPushBusy(false);
    }
  };

  const handleRemoveSubscription = async (id: string) => {
    setPushBusy(true);
    try {
      await deletePushSubscription(id, role);
      await loadPushState();
    } finally {
      setPushBusy(false);
    }
  };

  const isDeviceSubscribed = Boolean(
    currentEndpoint && subscriptions.some((s) => s.endpoint === currentEndpoint && s.enabled)
  );

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`Open notifications (${unreadNotificationsCount} unread)`}
        className={`relative inline-flex items-center gap-2 border border-[#24242A] hover:border-white bg-[#0C0C0F] px-3 py-1.5 text-[10px] uppercase tracking-[0.16em] text-white cursor-pointer whitespace-nowrap shrink-0 transition-colors ${buttonClassName}`}
      >
        <Bell className="h-3.5 w-3.5 text-[#FBB03B]" />
        <span className="hidden sm:inline">ALERTS</span>
        {unreadNotificationsCount > 0 && (
          <span className="min-w-[18px] h-[18px] px-1 inline-flex items-center justify-center bg-[#FBB03B] text-black text-[10px] font-bold tabular-nums leading-none">
            {unreadNotificationsCount > 99 ? '99+' : unreadNotificationsCount}
          </span>
        )}
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/75">
          <div
            className="flex-1"
            onClick={() => setOpen(false)}
            aria-hidden="true"
          />

          <aside
            className="w-full max-w-md bg-[#09090B] border-l border-[#24242A] text-white flex flex-col h-full shadow-2xl"
            aria-label="Notification Center"
          >
            {/* Header */}
            <div className="px-5 py-4 border-b border-[#1E1E24] bg-[#060608] flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <Bell className="h-4 w-4 text-[#FBB03B] shrink-0" />
                  <h2 className="text-xs font-bold uppercase tracking-[0.2em]">
                    NOTIFICATION CENTER
                  </h2>
                  <span className="border border-[#26262E] px-1.5 py-0.5 text-[10px] text-[#B4B4C0] tabular-nums">
                    {unreadNotificationsCount} UNREAD
                  </span>
                </div>
                <p className="text-[10px] uppercase tracking-[0.14em] text-[#7A7A86] mt-1">
                  {role === 'owner' ? 'OWNER REAL-TIME FEED' : 'ADMIN OPERATIONS FEED'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close Notification Center"
                className="p-1.5 text-[#888892] hover:text-white cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Action Controls */}
            <div className="px-5 py-2.5 border-b border-[#1A1A20] bg-[#0B0B0F] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void markAllNotificationsRead()}
                  disabled={unreadNotificationsCount === 0}
                  className="inline-flex items-center gap-1.5 border border-[#24242A] hover:border-white px-2.5 py-1 text-[10px] uppercase tracking-[0.14em] text-[#D4D4DC] hover:text-white disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <CheckCheck className="h-3 w-3" />
                  <span>MARK ALL READ</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void refreshNotifications(category === 'all' ? undefined : category)
                  }
                  className="inline-flex items-center gap-1.5 border border-[#24242A] hover:border-white px-2.5 py-1 text-[10px] uppercase tracking-[0.14em] text-[#D4D4DC] hover:text-white cursor-pointer whitespace-nowrap shrink-0"
                >
                  <RefreshCw className={`h-3 w-3 ${notificationsLoading ? 'animate-spin' : ''}`} />
                  <span>SYNC</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => setPushExpanded((v) => !v)}
                className="inline-flex items-center gap-1.5 border border-[#2E2E36] hover:border-[#FBB03B] px-2.5 py-1 text-[10px] uppercase tracking-[0.14em] text-[#FBB03B] cursor-pointer whitespace-nowrap shrink-0"
              >
                <Smartphone className="h-3 w-3" />
                <span>{isDeviceSubscribed ? 'PUSH ON' : 'DEVICE PUSH'}</span>
              </button>
            </div>

            {/* Device & iPhone Web Push Drawer Section */}
            {(pushExpanded || (platform.isIOS && !platform.isStandalone && !isDeviceSubscribed)) && (
              <div className="px-5 py-3.5 border-b border-[#1E1E24] bg-[#0D0D12] space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-white">
                      IPHONE &amp; DEVICE PUSH ALERTS
                    </p>
                    <p className="text-[11px] text-[#9A9AA6] mt-0.5">
                      Permission: <span className="text-white uppercase">{permissionState}</span> •
                      VAPID:{' '}
                      <span className={vapidConfigured ? 'text-emerald-400' : 'text-[#FBB03B]'}>
                        {vapidConfigured ? 'READY' : 'NEEDS KEYS'}
                      </span>{' '}
                      • Devices:{' '}
                      <span className="text-white tabular-nums">{subscriptions.length}</span>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowIosGuide((v) => !v)}
                    className="border border-[#2A2A32] hover:border-white px-2 py-1 text-[10px] uppercase tracking-[0.12em] text-[#D4D4DC] cursor-pointer whitespace-nowrap shrink-0"
                  >
                    {showIosGuide ? 'HIDE GUIDE' : 'IPHONE GUIDE'}
                  </button>
                </div>

                {showIosGuide && (
                  <div className="border border-[#2B2518] bg-[#13100A] p-3 space-y-1.5 text-[11px] text-[#E6DFC9]">
                    <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#FBB03B]">
                      IPHONE HOME SCREEN SETUP (IOS 16.4+)
                    </p>
                    <ol className="list-decimal list-inside space-y-1 text-[11px] text-[#D4D4DC]">
                      <li>
                        Open{' '}
                        <span className="text-white font-mono">
                          crescentclub.store/{role === 'admin' ? 'admin' : 'owner'}
                        </span>{' '}
                        in Safari on your iPhone.
                      </li>
                      <li>
                        Tap the Safari <span className="text-white">Share</span> icon and select{' '}
                        <span className="text-white">Add to Home Screen</span>.
                      </li>
                      <li>
                        Launch{' '}
                        <span className="text-white">
                          {role === 'admin' ? 'CRESCENT ADMIN' : 'CRESCENT OWNER'}
                        </span>{' '}
                        directly from the Home Screen app icon.
                      </li>
                      <li>
                        Open Alerts and tap{' '}
                        <span className="text-white">ENABLE PUSH ALERTS</span> to allow lock-screen notifications.
                      </li>
                    </ol>
                  </div>
                )}

                <div className="flex flex-wrap gap-2">
                  {!isDeviceSubscribed ? (
                    <button
                      type="button"
                      disabled={pushBusy}
                      onClick={() => void handleEnablePush()}
                      className="inline-flex items-center gap-1.5 bg-[#FBB03B] text-black hover:bg-[#f6be61] px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.16em] cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      <Bell className="h-3.5 w-3.5" />
                      <span>{pushBusy ? 'ENABLING...' : 'ENABLE PUSH ALERTS'}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={pushBusy}
                      onClick={() => void handleDisableThisDevice()}
                      className="inline-flex items-center gap-1.5 border border-[#2E2E36] hover:border-red-400 px-3 py-1.5 text-[10px] uppercase tracking-[0.14em] text-[#D4D4DC] hover:text-red-300 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      <BellOff className="h-3.5 w-3.5" />
                      <span>DISABLE ON DEVICE</span>
                    </button>
                  )}

                  {subscriptions.length > 0 && (
                    <button
                      type="button"
                      disabled={pushBusy}
                      onClick={() => void handleSendTestPush()}
                      className="inline-flex items-center gap-1.5 border border-[#2E2E36] hover:border-white px-3 py-1.5 text-[10px] uppercase tracking-[0.14em] text-white cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      <Send className="h-3.5 w-3.5" />
                      <span>SEND TEST PUSH</span>
                    </button>
                  )}
                </div>

                {pushFeedback && (
                  <p
                    className={`text-[11px] border px-2.5 py-2 ${
                      pushFeedback.ok
                        ? 'border-emerald-700/60 bg-emerald-950/30 text-emerald-300'
                        : 'border-amber-700/60 bg-amber-950/30 text-amber-200'
                    }`}
                  >
                    {pushFeedback.text}
                  </p>
                )}

                {subscriptions.length > 0 && (
                  <div className="space-y-1.5 pt-1">
                    <p className="text-[10px] uppercase tracking-[0.16em] text-[#7A7A86]">
                      REGISTERED DEVICES
                    </p>
                    <div className="divide-y divide-[#1B1B22] border border-[#1E1E24] max-h-32 overflow-y-auto">
                      {subscriptions.map((sub) => (
                        <div
                          key={sub.id}
                          className="px-2.5 py-2 flex items-center justify-between gap-2 text-[11px]"
                        >
                          <div className="min-w-0">
                            <p className="text-white truncate">
                              {describeUserAgent(sub.userAgent)} ({sub.role.toUpperCase()})
                            </p>
                            <p className="text-[10px] text-[#7A7A86] truncate tabular-nums">
                              {sub.lastSentAt
                                ? `Last push ${new Date(sub.lastSentAt).toLocaleString()}`
                                : `Subscribed ${new Date(sub.createdAt).toLocaleDateString()}`}
                              {sub.lastError ? ` • ${sub.lastError}` : ''}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleRemoveSubscription(sub.id)}
                            aria-label="Remove device subscription"
                            className="p-1 text-[#7A7A86] hover:text-red-400 cursor-pointer shrink-0"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Category Filters */}
            <div className="px-5 py-2.5 border-b border-[#1E1E24] bg-[#08080A] flex gap-1.5 overflow-x-auto">
              {CATEGORY_TABS.map((tab) => {
                const active = category === tab.id;
                const count =
                  tab.id === 'all'
                    ? notifications.filter((n) => !n.read).length
                    : notifications.filter((n) => n.category === tab.id && !n.read).length;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setCategory(tab.id)}
                    className={`px-2.5 py-1.5 border text-[10px] uppercase tracking-[0.14em] whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      active
                        ? 'border-[#FBB03B] bg-[#FBB03B]/15 text-[#FBB03B] font-semibold'
                        : 'border-[#202028] text-[#9A9AA6] hover:text-white hover:border-[#3A3A46]'
                    }`}
                  >
                    <span>{tab.label}</span>
                    {count > 0 && <span className="ml-1.5 tabular-nums">({count})</span>}
                  </button>
                );
              })}
            </div>

            {/* Notification Stream */}
            <div className="flex-1 overflow-y-auto divide-y divide-[#18181F]">
              {filteredNotifications.length === 0 ? (
                <div className="p-10 text-center space-y-2">
                  <Bell className="h-6 w-6 text-[#3E3E48] mx-auto" />
                  <p className="text-xs uppercase tracking-[0.18em] text-[#888892]">
                    NO NOTIFICATIONS IN THIS VIEW
                  </p>
                  <p className="text-[11px] text-[#666672]">
                    Orders, Early Access requests, payment updates, and email errors appear here automatically.
                  </p>
                </div>
              ) : (
                filteredNotifications.map((item) => (
                  <div
                    key={item.id}
                    className={`p-4 transition-colors ${
                      item.read ? 'bg-[#09090B]' : 'bg-[#101016]'
                    } hover:bg-[#13131A]`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => {
                          if (!item.read) {
                            void markNotificationRead(item.id, true);
                          }
                          onSelectNotification?.(item);
                          setOpen(false);
                        }}
                        className="min-w-0 flex-1 text-left cursor-pointer group"
                      >
                        <div className="flex items-center gap-2">
                          {!item.read && (
                            <span
                              className="h-2 w-2 bg-[#FBB03B] shrink-0"
                              aria-label="Unread"
                            />
                          )}
                          <span className="text-[10px] uppercase tracking-[0.16em] text-[#888892] tabular-nums">
                            {(item.category || 'orders').replace('_', ' ')} •{' '}
                            {new Date(item.createdAt).toLocaleString()}
                          </span>
                        </div>
                        <p className="text-xs font-semibold text-white mt-1 group-hover:text-[#FBB03B] transition-colors flex items-center gap-1">
                          <span className="truncate">{item.title}</span>
                          <ChevronRight className="h-3.5 w-3.5 opacity-60 shrink-0" />
                        </p>
                        <p className="text-[11px] text-[#A2A2AE] mt-1 leading-relaxed">
                          {item.description}
                        </p>
                      </button>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => void markNotificationRead(item.id, !item.read)}
                          title={item.read ? 'Mark as unread' : 'Mark as read'}
                          aria-label={item.read ? 'Mark as unread' : 'Mark as read'}
                          className={`p-1.5 border cursor-pointer ${
                            item.read
                              ? 'border-[#22222A] text-[#666672] hover:text-white'
                              : 'border-[#2E2E36] text-[#FBB03B] hover:border-[#FBB03B]'
                          }`}
                        >
                          <Check className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void removeNotification(item.id)}
                          title="Delete notification"
                          aria-label="Delete notification"
                          className="p-1.5 border border-[#22222A] text-[#7A7A86] hover:text-red-400 hover:border-red-500/40 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </aside>
        </div>
      )}
    </>
  );
}

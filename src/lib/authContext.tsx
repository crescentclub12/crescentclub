import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type {
  CartItem,
  ClubOrder,
  ClubProduct,
  ClubState,
  EarlyAccessDeliverySchedule,
  EarlyAccessPassword,
  EarlyAccessSubscriber,
  IntegrationsConfig,
  NotificationCategory,
  OrderFulfillmentStatus,
  OrderHistoryEntry,
  OwnerNotification,
  OwnerNotificationPreferences,
  OwnerPreOrderSettings,
  OwnerSocialLinkEntry,
  ProductPreOrderConfig,
  SizeOption,
  StoreSettings,
} from '../types.ts';
import {
  apiCancelOrder,
  apiConfirmOrder,
  apiDeleteProduct,
  apiDeleteSubscriber,
  apiFetchOrderHistory,
  apiFetchOrders,
  apiFetchSubscribers,
  apiPlaceOrder,
  apiRegisterSubscriber,
  apiRejectPayment,
  apiSaveIntegrationsConfig,
  apiSaveOwnerSettings,
  apiSaveProducts,
  apiSaveSettings,
  apiSubmitTransferReference,
  apiUpdateOrderFulfillment,
  apiUpdateOrderStatus,
  apiUpdateOwnerProductPreOrder,
  apiUpdateSubscriberStatus,
  apiUpsertSingleProduct,
  apiVerifyManualPayment,
  claimAdminCredentials as apiClaimAdminCredentials,
  claimOwnerCredentials as apiClaimOwnerCredentials,
  deleteOwnerNotification,
  emitEarlyAccessApprovedEvent,
  emitEarlyAccessSignupEvent,
  emitLowStockEvent,
  emitRealOrderEvent,
  emitStoreStatusEvent,
  fetchAdminStatus,
  fetchEarlyAccessStatus,
  fetchOwnerNotifications,
  fetchOwnerStatus,
  fetchPublicClubState,
  lockEarlyAccessSession,
  loginAdmin as apiLoginAdmin,
  loginOwner as apiLoginOwner,
  logoutAdmin as apiLogoutAdmin,
  logoutOwner as apiLogoutOwner,
  markAllOwnerNotificationsRead,
  sendResendEmail,
  setAdminToken,
  setEarlyAccessToken,
  setNotificationRead,
  setOwnerToken,
  subscribeOwnerEventStream,
  syncAccessPasswordsToServer,
  syncClubStateToBackend,
  verifyEarlyAccessCode,
  verifyNardoPayment,
  type AdminStatusResponse,
  type OwnerStatusResponse,
} from './api.ts';
import {
  STOREFRONT_CONFIG,
  type FooterRegionOption,
} from '../config/storefrontConfig.ts';
import { normalizeWebsiteEditorConfig } from '../config/websiteEditorSchema.ts';
import {
  normalizeOwnerNotificationPrefs,
  normalizeOwnerPreOrderSettings,
  normalizeOwnerSocialLinks,
  normalizeProductPreOrderConfig,
} from '../config/ownerControlsSchema.ts';
import {
  INITIAL_PRODUCTS,
  createDefaultClubState,
  generateSecurePasscode,
  getEffectivePrice,
  getEffectiveProductWithShowcase,
  getProductPurchaseInfo,
  normalizeProductCategory,
  renderResendTemplateHtml,
} from './clubData.ts';
import { getCountryByCode, validateInternationalPhone } from './countries.ts';
import { useRouter } from './router.tsx';
import {
  attachAudioUnlockListeners,
  loadOwnerPrefs,
  playPresetSound,
  saveOwnerPrefs,
} from './soundEngine.ts';

const CART_STORAGE_KEY = 'crescent_club_cart_v1';
const LEGACY_STORAGE_KEY = 'crescent_club_state_v1';
const UNLOCK_SESSION_KEY = 'crescent_club_unlocked_v1';
const TEST_MODE_SESSION_KEY = 'crescent_club_test_mode_v1';
const CUSTOMER_ORDERS_KEY = 'crescent_customer_order_ids_v1';
const REGION_STORAGE_KEY = 'crescent_club_region_v1';

function migrateOrders(rawOrders: unknown): ClubOrder[] {
  if (!Array.isArray(rawOrders)) return [];
  return rawOrders.map((o: Partial<ClubOrder>) => ({
    id: o.id || `ord-${Date.now()}`,
    orderNumber: o.orderNumber || 'CC-000000',
    customerName: o.customerName || '',
    customerEmail: o.customerEmail || '',
    phone: o.phone || '',
    country: o.country || 'Morocco',
    countryCode: o.countryCode || 'MA',
    dialCode: o.dialCode || '+212',
    city: o.city || '',
    stateRegion: o.stateRegion || '',
    postalCode: o.postalCode || '',
    address: o.address || '',
    items: Array.isArray(o.items) ? o.items : [],
    subtotal: Number(o.subtotal) || 0,
    shippingFee: Number(o.shippingFee) || 0,
    discountAmount: Number(o.discountAmount) || 0,
    total: Number(o.total) || 0,
    currency: o.currency || 'MAD',
    paymentMethod: o.paymentMethod === 'nardo_pay' ? 'nardo_pay' : 'whatsapp',
    paymentStatus:
      (o.paymentStatus as string) === 'cod_unpaid'
        ? 'whatsapp_order'
        : o.paymentStatus ||
          (o.status === 'paid'
            ? 'verified_paid'
            : o.paymentMethod === 'whatsapp'
            ? 'whatsapp_order'
            : 'pending_verification'),
    paymentVerifiedAt: o.paymentVerifiedAt,
    paymentReference: o.paymentReference,
    transferReference: o.transferReference,
    paymentRejectionReason: o.paymentRejectionReason,
    paymentRejectedAt: o.paymentRejectedAt,
    customerReceiptStatus: o.customerReceiptStatus || 'not_sent',
    customerReceiptError: o.customerReceiptError,
    ownerReceiptStatus: o.ownerReceiptStatus || 'not_sent',
    ownerReceiptError: o.ownerReceiptError,
    status: o.status || 'pending',
    fulfillmentStatus: o.fulfillmentStatus || (o.status as ClubOrder['fulfillmentStatus']) || 'pending',
    isPreOrder: Boolean(o.isPreOrder),
    expectedShippingDate: o.expectedShippingDate,
    preorderCapacityState: o.preorderCapacityState,
    inventoryDeducted: Boolean(o.inventoryDeducted),
    inventoryRestored: Boolean(o.inventoryRestored),
    cancelledAt: o.cancelledAt,
    cancelledBy: o.cancelledBy,
    cancellationReason: o.cancellationReason,
    updatedAt: o.updatedAt,
    createdAt: o.createdAt || new Date().toISOString(),
  }));
}

function migrateSubscribers(rawSubs: unknown): EarlyAccessSubscriber[] {
  if (!Array.isArray(rawSubs)) return [];
  return rawSubs.map((s: Partial<EarlyAccessSubscriber>) => ({
    id: s.id || `sub-${Date.now()}`,
    contact: s.contact || '',
    type: s.type === 'phone' ? 'phone' : 'email',
    countryCode: s.countryCode,
    countryName: s.countryName,
    dialCode: s.dialCode,
    status: s.status || 'pending',
    createdAt: s.createdAt || new Date().toISOString(),
    codeSent: Boolean(s.codeSent),
    sentCode: s.sentCode,
    lastSentAt: s.lastSentAt,
    emailStatus: s.emailStatus || (s.codeSent ? 'sent' : 'not_sent'),
    resendMessage: s.resendMessage,
  }));
}

function mergeStoreSettings(
  fallback: StoreSettings,
  incoming?: Partial<StoreSettings> | null
): StoreSettings {
  const raw = incoming || {};
  return {
    ...fallback,
    ...raw,
    ownerSocialLinks: normalizeOwnerSocialLinks(raw.ownerSocialLinks || fallback.ownerSocialLinks),
    ownerNotificationPrefs: normalizeOwnerNotificationPrefs(
      raw.ownerNotificationPrefs || fallback.ownerNotificationPrefs
    ),
    ownerPreOrderSettings: normalizeOwnerPreOrderSettings(
      raw.ownerPreOrderSettings || fallback.ownerPreOrderSettings
    ),
    announcementText: raw.announcementText ?? fallback.announcementText,
    announcementEnabled:
      raw.announcementEnabled ?? STOREFRONT_CONFIG.announcementMarquee.enabled,
    announcementSpeedSeconds:
      raw.announcementSpeedSeconds ?? STOREFRONT_CONFIG.announcementMarquee.speedSeconds,
    discountShowcase: raw.discountShowcase
      ? {
          ...STOREFRONT_CONFIG.discountShowcase,
          ...raw.discountShowcase,
          items: Array.isArray(raw.discountShowcase.items)
            ? raw.discountShowcase.items
            : structuredClone(STOREFRONT_CONFIG.discountShowcase.items),
        }
      : structuredClone(STOREFRONT_CONFIG.discountShowcase),
    footerConfig: raw.footerConfig
      ? {
          ...STOREFRONT_CONFIG.footer,
          ...raw.footerConfig,
          regions: Array.isArray(raw.footerConfig.regions)
            ? raw.footerConfig.regions
            : structuredClone(STOREFRONT_CONFIG.footer.regions),
          paymentMethods: (() => {
            const saved = Array.isArray(raw.footerConfig?.paymentMethods)
              ? raw.footerConfig.paymentMethods
              : [];
            const savedNardo = saved.find((m) => m.id === 'nardopay');
            const savedWa = saved.find((m) => (m.id as string) === 'whatsapp');
            return [
              {
                id: 'nardopay' as const,
                label: 'NardoPay',
                enabled: savedNardo ? Boolean(savedNardo.enabled) : true,
              },
              {
                id: 'whatsapp' as const,
                label: 'Order via WhatsApp',
                enabled: savedWa ? Boolean(savedWa.enabled) : true,
              },
            ];
          })(),
        }
      : structuredClone(STOREFRONT_CONFIG.footer),
    siteEditor: normalizeWebsiteEditorConfig(raw.siteEditor || fallback.siteEditor),
    // Worldwide Free Shipping enforced uniformly
    shippingFee: 0,
    shippingRatesByCountry: {},
    freeShippingEnabled: true,
    freeShippingThreshold: 0,
  };
}

function loadClubState(): ClubState {
  const fallback = createDefaultClubState();
  let cart: CartItem[] = [];
  try {
    window.localStorage.removeItem(LEGACY_STORAGE_KEY);
    const rawCart = window.localStorage.getItem(CART_STORAGE_KEY);
    if (rawCart) {
      const parsedCart = JSON.parse(rawCart);
      if (Array.isArray(parsedCart)) {
        cart = parsedCart.filter(
          (item): item is CartItem =>
            Boolean(item && typeof item.productId === 'string' && typeof item.size === 'string')
        );
      }
    }
  } catch {
    // ignore storage read issues
  }

  return {
    ...fallback,
    products: [],
    cart,
  };
}

interface ClubContextValue {
  state: ClubState;
  adminStatus: AdminStatusResponse & { loading: boolean };
  ownerStatus: OwnerStatusResponse & { loading: boolean };
  earlyAccessUnlocked: boolean;
  earlyAccessLoading: boolean;
  clubStateLoaded: boolean;
  authInitialized: boolean;
  canAccessStore: boolean;
  cartCount: number;
  activePasscode: string;
  testMode: boolean;
  setTestMode: (enabled: boolean) => void;
  selectedRegionCode: string;
  setSelectedRegionCode: (code: string) => void;
  activeFooterRegion: FooterRegionOption;
  customerOrderIds: string[];
  refreshAdminStatus: () => Promise<void>;
  refreshOwnerStatus: () => Promise<void>;
  refreshEarlyAccessStatus: () => Promise<void>;
  claimAdmin: (
    email: string,
    password: string,
    confirmPassword: string
  ) => Promise<{ ok: boolean; error?: string }>;
  loginAdmin: (email: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  logoutAdmin: () => Promise<void>;
  claimOwner: (
    email: string,
    password: string,
    confirmPassword: string
  ) => Promise<{ ok: boolean; error?: string }>;
  loginOwner: (email: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  logoutOwner: () => Promise<void>;
  unlockWithCode: (code: string) => Promise<{ ok: boolean; error?: string }>;
  lockVisitorAccess: () => void;
  updateSettings: (patch: Partial<StoreSettings>) => Promise<{ ok: boolean; error?: string }>;
  updateOwnerSettings: (patch: {
    storeOpen?: boolean;
    closedMessage?: string;
    ownerEmail?: string;
    supportEmail?: string;
    ownerSocialLinks?: OwnerSocialLinkEntry[];
    ownerNotificationPrefs?: OwnerNotificationPreferences;
    ownerPreOrderSettings?: OwnerPreOrderSettings;
  }) => Promise<{ ok: boolean; error?: string }>;
  updateIntegrations: (patch: Partial<IntegrationsConfig>) => Promise<{ ok: boolean; error?: string }>;
  createAccessPassword: (options?: {
    customCode?: string;
    label?: string;
    expiresAt?: string;
  }) => Promise<{ ok: boolean; password?: EarlyAccessPassword; error?: string }>;
  toggleAccessPassword: (id: string) => Promise<{ ok: boolean; error?: string }>;
  regenerateAccessPassword: (id: string) => Promise<EarlyAccessPassword | null>;
  updateAccessPassword: (id: string, patch: Partial<EarlyAccessPassword>) => Promise<{ ok: boolean; error?: string }>;
  deleteAccessPassword: (id: string) => Promise<{ ok: boolean; error?: string }>;
  upsertProduct: (product: ClubProduct) => Promise<{ ok: boolean; error?: string }>;
  deleteProduct: (id: string) => Promise<{ ok: boolean; error?: string }>;
  addToCart: (productId: string, size: SizeOption, quantity?: number) => void;
  updateCartQty: (productId: string, size: SizeOption, quantity: number) => void;
  removeFromCart: (productId: string, size: SizeOption) => void;
  clearCart: () => void;
  registerSubscriber: (payload: {
    mode: 'email' | 'phone';
    email?: string;
    countryCode?: string;
    nationalPhone?: string;
  }) => Promise<{
    ok: boolean;
    error?: string;
    subscriber?: EarlyAccessSubscriber;
    emailSent?: boolean;
    emailNote?: string;
  }>;
  setSubscriberStatus: (
    id: string,
    status: EarlyAccessSubscriber['status'],
    preferredCode?: string
  ) => Promise<{
    ok: boolean;
    emailSent?: boolean;
    alreadySent?: boolean;
    message?: string;
    error?: string;
  }>;
  deleteSubscriber: (id: string) => Promise<{ ok: boolean; error?: string }>;
  sendCodeToSubscriber: (
    subscriberId: string,
    overrideCode?: string
  ) => Promise<{ sent: boolean; message: string }>;
  sendCodeToAllEmailSubscribers: (overrideCode?: string) => Promise<{
    total: number;
    sentCount: number;
    skippedAlreadySent?: number;
    lastNote: string;
  }>;
  syncScheduleResults: (schedules: EarlyAccessDeliverySchedule[]) => void;
  placeOrder: (payload: {
    customerName: string;
    customerEmail: string;
    phone: string;
    country: string;
    countryCode: string;
    dialCode: string;
    city: string;
    stateRegion: string;
    postalCode: string;
    address: string;
    items: Array<{ product: ClubProduct; size: SizeOption; quantity: number }>;
    paymentMethod: 'nardo_pay' | 'whatsapp';
    clearCartAfter?: boolean;
  }) => Promise<ClubOrder>;
  verifyOrderPayment: (
    orderId: string,
    opts?: { transactionRef?: string; signature?: string }
  ) => Promise<{
    verified: boolean;
    error?: string;
    customerReceiptSent?: boolean;
    ownerReceiptSent?: boolean;
  }>;
  resendCustomerReceipt: (orderId: string) => Promise<{ sent: boolean; message: string }>;
  resendOwnerReceipt: (orderId: string) => Promise<{ sent: boolean; message: string }>;
  updateOrderStatus: (
    orderId: string,
    status: ClubOrder['status'],
    reason?: string
  ) => Promise<{ ok: boolean; error?: string }>;
  confirmOrder: (
    orderId: string
  ) => Promise<{ ok: boolean; order?: ClubOrder | null; error?: string }>;
  cancelOrder: (
    orderId: string,
    reason?: string
  ) => Promise<{
    ok: boolean;
    order?: ClubOrder | null;
    inventoryRestoredNow?: boolean;
    error?: string;
  }>;
  verifyManualPayment: (
    orderId: string,
    opts?: { transferReference?: string; note?: string }
  ) => Promise<{ ok: boolean; order?: ClubOrder | null; alreadyVerified?: boolean; error?: string }>;
  rejectOrderPayment: (
    orderId: string,
    reason?: string
  ) => Promise<{ ok: boolean; order?: ClubOrder | null; capacityReleased?: boolean; error?: string }>;
  updateOrderFulfillment: (
    orderId: string,
    fulfillmentStatus: OrderFulfillmentStatus
  ) => Promise<{ ok: boolean; order?: ClubOrder | null; error?: string }>;
  submitTransferReference: (
    orderNumber: string,
    transferReference: string,
    phone?: string
  ) => Promise<{ ok: boolean; order?: ClubOrder | null; error?: string }>;
  updateOwnerProductPreOrder: (
    productId: string,
    preOrder: ProductPreOrderConfig
  ) => Promise<{ ok: boolean; product?: ClubProduct | null; error?: string }>;
  fetchOrderHistory: (
    orderId: string
  ) => Promise<{ ok: boolean; history: OrderHistoryEntry[]; error?: string }>;
  notifications: OwnerNotification[];
  unreadNotificationsCount: number;
  notificationsLoading: boolean;
  refreshNotifications: (category?: NotificationCategory) => Promise<void>;
  markNotificationRead: (id: string, read?: boolean) => Promise<void>;
  markAllNotificationsRead: () => Promise<void>;
  removeNotification: (id: string) => Promise<void>;
  refreshOrdersAndStaffData: () => Promise<void>;
  refreshClubState: () => Promise<void>;
  resetDemoCatalog: () => Promise<{ ok: boolean; error?: string }>;
  syncAllToD1: () => Promise<{ ok: boolean; message?: string }>;
}

const ClubContext = createContext<ClubContextValue | null>(null);
const ClubPreviewOverrideContext = createContext<{
  overrideSettings: StoreSettings;
  previewCanAccessStore?: boolean;
} | null>(null);

export function ClubPreviewOverrideProvider({
  overrideSettings,
  previewCanAccessStore,
  children,
}: {
  overrideSettings: StoreSettings;
  previewCanAccessStore?: boolean;
  children: React.ReactNode;
}) {
  return (
    <ClubPreviewOverrideContext.Provider value={{ overrideSettings, previewCanAccessStore }}>
      {children}
    </ClubPreviewOverrideContext.Provider>
  );
}

export function ClubProvider({ children }: { children: React.ReactNode }) {
  const { path } = useRouter();
  const routeStaffRole: 'owner' | 'admin' | null =
    path === '/owner' || path === '/owner/login' || path === '/owner/setup'
      ? 'owner'
      : path === '/admin' || path === '/admin/login' || path === '/admin/setup'
      ? 'admin'
      : null;
  const staffRoleParam: 'owner' | 'admin' | 'auto' = routeStaffRole ?? 'auto';

  const [state, setState] = useState<ClubState>(() => loadClubState());
  const [earlyAccessUnlocked, setEarlyAccessUnlocked] = useState<boolean>(false);
  const [earlyAccessLoading, setEarlyAccessLoading] = useState<boolean>(true);
  const [clubStateLoaded, setClubStateLoaded] = useState<boolean>(false);
  const [testMode, setTestModeState] = useState<boolean>(() => {
    try {
      return window.sessionStorage.getItem(TEST_MODE_SESSION_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [customerOrderIds, setCustomerOrderIds] = useState<string[]>(() => {
    try {
      const raw = window.localStorage.getItem(CUSTOMER_ORDERS_KEY);
      const parsed = raw ? (JSON.parse(raw) as unknown) : [];
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  });
  const lastOrderGuardRef = React.useRef<{ sig: string; at: number; order: ClubOrder } | null>(null);
  const adminSeqRef = React.useRef(0);
  const ownerSeqRef = React.useRef(0);
  const earlyAccessSeqRef = React.useRef(0);
  const adminAuthLockRef = React.useRef(false);
  const ownerAuthLockRef = React.useRef(false);
  const earlyAccessLockRef = React.useRef(false);
  const approvingSubscribersRef = React.useRef<Set<string>>(new Set());
  const sendingSubscribersRef = React.useRef<Set<string>>(new Set());
  const seenNotificationIdsRef = React.useRef<Set<string>>(new Set());
  const notificationsInitializedRef = React.useRef<boolean>(false);

  const [selectedRegionCode, setSelectedRegionCodeState] = useState<string>(() => {
    try {
      return (
        window.localStorage.getItem(REGION_STORAGE_KEY) ||
        STOREFRONT_CONFIG.footer.defaultRegionCode
      );
    } catch {
      return STOREFRONT_CONFIG.footer.defaultRegionCode;
    }
  });

  const setSelectedRegionCode = useCallback((code: string) => {
    setSelectedRegionCodeState(code);
    try {
      window.localStorage.setItem(REGION_STORAGE_KEY, code);
    } catch {
      // ignore
    }
  }, []);

  const setTestMode = useCallback((enabled: boolean) => {
    setTestModeState(enabled);
    try {
      if (enabled) {
        window.sessionStorage.setItem(TEST_MODE_SESSION_KEY, '1');
      } else {
        window.sessionStorage.removeItem(TEST_MODE_SESSION_KEY);
      }
    } catch {
      // ignore
    }
  }, []);
  const [adminStatus, setAdminStatus] = useState<AdminStatusResponse & { loading: boolean }>({
    hasPassword: false,
    hasEmail: false,
    adminEmailHint: '',
    usingEnvPassword: false,
    authenticated: false,
    authenticatedEmail: '',
    loading: true,
  });
  const [ownerStatus, setOwnerStatus] = useState<OwnerStatusResponse & { loading: boolean }>({
    hasCredentials: false,
    usingEnvPassword: false,
    authenticated: false,
    authenticatedEmail: '',
    loading: true,
  });
  const [notifications, setNotifications] = useState<OwnerNotification[]>([]);
  const [unreadNotificationsCount, setUnreadNotificationsCount] = useState<number>(0);
  const [notificationsLoading, setNotificationsLoading] = useState<boolean>(false);

  const syncDeviceBadge = useCallback((count: number) => {
    try {
      const nav = navigator as Navigator & {
        setAppBadge?: (c?: number) => Promise<void>;
        clearAppBadge?: () => Promise<void>;
      };
      if (count > 0) {
        void nav.setAppBadge?.(count).catch(() => {});
      } else {
        void nav.clearAppBadge?.().catch(() => {});
      }
      if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
        navigator.serviceWorker.controller.postMessage({
          type: 'BADGE_SYNC',
          unreadCount: count,
        });
      }
    } catch {
      // ignore unsupported badge environments
    }
  }, []);

  const activeStaffAuthenticated =
    routeStaffRole === 'owner'
      ? ownerStatus.authenticated
      : routeStaffRole === 'admin'
      ? adminStatus.authenticated
      : false;

  const notificationPrefsRef = React.useRef<OwnerNotificationPreferences>(
    normalizeOwnerNotificationPrefs(
      state.settings.ownerNotificationPrefs || loadOwnerPrefs()
    )
  );
  useEffect(() => {
    notificationPrefsRef.current = normalizeOwnerNotificationPrefs(
      state.settings.ownerNotificationPrefs || loadOwnerPrefs()
    );
  }, [state.settings.ownerNotificationPrefs]);

  const maybePlaySoundForNotification = useCallback((notif: OwnerNotification) => {
    const prefs = notificationPrefsRef.current;
    if (!prefs || prefs.soundEnabled === false || prefs.volume <= 0 || notif.read) return;

    const t = notif.type;
    let allowed = prefs.otherSoundsEnabled;
    if (t === 'preorder_new' || t === 'preorder_shipped') {
      allowed = prefs.preOrderSoundEnabled !== false && prefs.alerts?.preOrder !== false;
    } else if (t === 'order_new' || t === 'order_confirmed') {
      allowed = prefs.newOrderSoundEnabled && prefs.alerts?.newOrder !== false;
    } else if (
      t === 'payment_submitted' ||
      t === 'payment_verified' ||
      t === 'payment_rejected' ||
      t === 'payment_failed'
    ) {
      allowed = prefs.paymentSoundEnabled !== false && prefs.alerts?.payment !== false;
    } else if (t === 'early_access_request' || t === 'early_access_approved') {
      allowed =
        prefs.customerActivitySoundEnabled !== false && prefs.alerts?.earlyAccess !== false;
    } else if (
      t === 'low_stock' ||
      t === 'email_failed' ||
      t === 'early_access_email_failed' ||
      t === 'order_cancelled' ||
      t === 'system_error'
    ) {
      allowed = prefs.importantAlertsSoundEnabled !== false;
    }
    if (!allowed) return;
    void playPresetSound(prefs.selectedSoundId || 'obsidian_chime', prefs.volume, notif.id);
  }, []);

  const refreshNotifications = useCallback(
    async (category?: NotificationCategory) => {
      if (!activeStaffAuthenticated || !routeStaffRole) return;
      setNotificationsLoading(true);
      try {
        const res = await fetchOwnerNotifications(category, routeStaffRole);
        if (res.ok && Array.isArray(res.data.notifications)) {
          const list = res.data.notifications;
          if (!notificationsInitializedRef.current) {
            for (const n of list) seenNotificationIdsRef.current.add(n.id);
            notificationsInitializedRef.current = true;
          } else {
            const newlyArrived = list.filter((n) => !seenNotificationIdsRef.current.has(n.id));
            for (const n of list) seenNotificationIdsRef.current.add(n.id);
            const firstUnread = newlyArrived.find((n) => !n.read);
            if (firstUnread) {
              maybePlaySoundForNotification(firstUnread);
            }
          }
          setNotifications(list);
          const count = Number(res.data.unreadCount) || 0;
          setUnreadNotificationsCount(count);
          syncDeviceBadge(count);
        }
      } finally {
        setNotificationsLoading(false);
      }
    },
    [activeStaffAuthenticated, maybePlaySoundForNotification, routeStaffRole, syncDeviceBadge]
  );

  const markNotificationRead = useCallback(
    async (id: string, read = true) => {
      const res = await setNotificationRead(id, read, staffRoleParam);
      if (res.ok && Array.isArray(res.data.notifications)) {
        setNotifications(res.data.notifications);
        const count = Number(res.data.unreadCount) || 0;
        setUnreadNotificationsCount(count);
        syncDeviceBadge(count);
      } else {
        setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read } : n)));
      }
    },
    [staffRoleParam, syncDeviceBadge]
  );

  const markAllNotificationsRead = useCallback(async () => {
    const res = await markAllOwnerNotificationsRead(staffRoleParam);
    if (res.ok && Array.isArray(res.data.notifications)) {
      setNotifications(res.data.notifications);
      setUnreadNotificationsCount(0);
      syncDeviceBadge(0);
    } else {
      setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
      setUnreadNotificationsCount(0);
      syncDeviceBadge(0);
    }
  }, [staffRoleParam, syncDeviceBadge]);

  const removeNotification = useCallback(
    async (id: string) => {
      const res = await deleteOwnerNotification(id, staffRoleParam);
      if (res.ok && Array.isArray(res.data.notifications)) {
        setNotifications(res.data.notifications);
        const count = Number(res.data.unreadCount) || 0;
        setUnreadNotificationsCount(count);
        syncDeviceBadge(count);
      } else {
        setNotifications((prev) => prev.filter((n) => n.id !== id));
      }
    },
    [staffRoleParam, syncDeviceBadge]
  );

  useEffect(() => {
    try {
      window.localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(state.cart));
    } catch {
      // ignore quota errors
    }
  }, [state.cart]);

  const refreshClubBackendState = useCallback(async () => {
    try {
      const res = await fetchPublicClubState(staffRoleParam);
      if (!res.ok || !res.data.ok) return;
      const fallback = createDefaultClubState();
      setState((prev) => {
        const nextSettings = res.data.settings
          ? mergeStoreSettings(fallback.settings, res.data.settings)
          : prev.settings;
        const nextIntegrations = res.data.integrations
          ? { ...fallback.integrations, ...res.data.integrations }
          : prev.integrations;

        let nextProducts = prev.products;
        if (!res.data.productsRedacted) {
          if (res.data.initialized) {
            nextProducts = (res.data.products || []).map((p) => ({
              ...p,
              category: normalizeProductCategory(p.category, p.title),
            }));
          } else if (Array.isArray(res.data.products) && res.data.products.length > 0) {
            nextProducts = res.data.products.map((p) => ({
              ...p,
              category: normalizeProductCategory(p.category, p.title),
            }));
          } else {
            nextProducts = INITIAL_PRODUCTS;
          }
        }

        const nextPasswords =
          Array.isArray(res.data.accessPasswords) && res.data.accessPasswords.length > 0
            ? res.data.accessPasswords
            : prev.accessPasswords;

        return {
          ...prev,
          settings: nextSettings,
          integrations: nextIntegrations,
          products: nextProducts,
          accessPasswords: nextPasswords,
        };
      });
    } catch {
      // Retain existing state on transient network error
    } finally {
      setClubStateLoaded(true);
    }
  }, [staffRoleParam]);

  const refreshStaffBackendData = useCallback(async () => {
    if (!activeStaffAuthenticated || !routeStaffRole) return;
    try {
      const [ordersRes, subsRes] = await Promise.allSettled([
        apiFetchOrders(routeStaffRole),
        apiFetchSubscribers(routeStaffRole),
      ]);
      setState((prev) => ({
        ...prev,
        orders:
          ordersRes.status === 'fulfilled' &&
          ordersRes.value.ok &&
          Array.isArray(ordersRes.value.data.orders)
            ? migrateOrders(ordersRes.value.data.orders)
            : prev.orders,
        subscribers:
          subsRes.status === 'fulfilled' &&
          subsRes.value.ok &&
          Array.isArray(subsRes.value.data.subscribers)
            ? migrateSubscribers(subsRes.value.data.subscribers)
            : prev.subscribers,
      }));
    } catch {
      // ignore transient errors
    }
  }, [activeStaffAuthenticated, routeStaffRole]);

  const refreshAdminStatus = useCallback(async () => {
    const seq = ++adminSeqRef.current;
    const res = await fetchAdminStatus();
    if (seq !== adminSeqRef.current) return;
    if (res.ok) {
      setAdminStatus({ ...res.data, loading: false });
      if (!res.data.authenticated) {
        setAdminToken(null);
      }
    } else {
      setAdminStatus((prev) => ({ ...prev, loading: false }));
    }
  }, []);

  const refreshOwnerStatus = useCallback(async () => {
    const seq = ++ownerSeqRef.current;
    const res = await fetchOwnerStatus();
    if (seq !== ownerSeqRef.current) return;
    if (res.ok) {
      setOwnerStatus({ ...res.data, loading: false });
      if (!res.data.authenticated) {
        setOwnerToken(null);
      }
    } else {
      setOwnerStatus((prev) => ({ ...prev, loading: false }));
    }
  }, []);

  const refreshEarlyAccessStatus = useCallback(async () => {
    const seq = ++earlyAccessSeqRef.current;
    const res = await fetchEarlyAccessStatus();
    if (seq !== earlyAccessSeqRef.current) return;
    if (res.ok) {
      const unlocked = Boolean(res.data.unlocked);
      setEarlyAccessUnlocked(unlocked);
      try {
        if (unlocked) {
          window.sessionStorage.setItem(UNLOCK_SESSION_KEY, '1');
        } else {
          window.sessionStorage.removeItem(UNLOCK_SESSION_KEY);
          setEarlyAccessToken(null);
        }
      } catch {
        // ignore
      }
    } else {
      try {
        setEarlyAccessUnlocked(window.sessionStorage.getItem(UNLOCK_SESSION_KEY) === '1');
      } catch {
        setEarlyAccessUnlocked(false);
      }
    }
    setEarlyAccessLoading(false);
  }, []);

  const syncAllToD1 = useCallback(async () => {
    try {
      const res = await syncClubStateToBackend(state);
      if (res.ok && res.data.ok) {
        await refreshClubBackendState();
        return { ok: true, message: res.data.message || 'Synchronized state to Cloudflare D1.' };
      }
      return { ok: false, message: res.data?.error || 'Failed to sync to Cloudflare D1.' };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : 'Network error connecting to D1.',
      };
    }
  }, [refreshClubBackendState, state]);

  useEffect(() => {
    void Promise.allSettled([
      refreshEarlyAccessStatus(),
      refreshAdminStatus(),
      refreshOwnerStatus(),
      refreshClubBackendState(),
    ]);
  }, [refreshAdminStatus, refreshClubBackendState, refreshEarlyAccessStatus, refreshOwnerStatus]);

  useEffect(() => {
    if (!activeStaffAuthenticated || !routeStaffRole) {
      notificationsInitializedRef.current = false;
      seenNotificationIdsRef.current.clear();
      setNotifications([]);
      setUnreadNotificationsCount(0);
      syncDeviceBadge(0);
      return;
    }

    attachAudioUnlockListeners();
    void refreshClubBackendState();
    void refreshStaffBackendData();
    void refreshNotifications();

    const stream = subscribeOwnerEventStream({
      roleToken: routeStaffRole,
      onStatusChange: () => {},
      onNotification: (notif) => {
        if (!seenNotificationIdsRef.current.has(notif.id)) {
          seenNotificationIdsRef.current.add(notif.id);
          maybePlaySoundForNotification(notif);
        }
        void refreshNotifications();
        void refreshStaffBackendData();
      },
      onSync: () => {
        void refreshNotifications();
      },
    });

    const interval = window.setInterval(() => {
      void refreshNotifications();
      void refreshStaffBackendData();
    }, 12_000);

    const handleFocus = () => {
      if (document.visibilityState === 'visible') {
        void refreshNotifications();
        void refreshStaffBackendData();
      }
    };
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleFocus);

    return () => {
      stream.close();
      window.clearInterval(interval);
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleFocus);
    };
  }, [
    activeStaffAuthenticated,
    maybePlaySoundForNotification,
    refreshClubBackendState,
    refreshNotifications,
    refreshStaffBackendData,
    routeStaffRole,
    syncDeviceBadge,
  ]);

  const claimAdmin = useCallback(
    async (email: string, password: string, confirmPassword: string) => {
      if (adminAuthLockRef.current) {
        return { ok: false, error: 'Authentication already in progress.' };
      }
      adminAuthLockRef.current = true;
      try {
        const res = await apiClaimAdminCredentials(email, password, confirmPassword);
        if (!res.ok) {
          const isConflict =
            res.status === 409 ||
            res.data?.error?.toLowerCase().includes('already') ||
            res.data?.error?.toLowerCase().includes('managed');
          if (isConflict && password) {
            const loginRes = await apiLoginAdmin(email, password);
            if (loginRes.ok) {
              adminSeqRef.current += 1;
              const resolvedEmail = loginRes.data.email || email.trim().toLowerCase();
              setAdminStatus((prev) => ({
                ...prev,
                hasPassword: true,
                hasEmail: true,
                adminEmailHint: resolvedEmail,
                authenticated: true,
                authenticatedEmail: resolvedEmail,
                loading: false,
              }));
              void refreshClubBackendState();
              void refreshStaffBackendData();
              return { ok: true };
            }
          }
          return {
            ok: false,
            error: res.data.error || 'Could not configure Admin account.',
          };
        }
        adminSeqRef.current += 1;
        const resolvedEmail = res.data.email || email.trim().toLowerCase();
        setAdminStatus((prev) => ({
          ...prev,
          hasPassword: true,
          hasEmail: true,
          adminEmailHint: resolvedEmail,
          authenticated: true,
          authenticatedEmail: resolvedEmail,
          loading: false,
        }));
        void refreshClubBackendState();
        void refreshStaffBackendData();
        return { ok: true };
      } finally {
        adminAuthLockRef.current = false;
      }
    },
    [refreshClubBackendState, refreshStaffBackendData]
  );

  const loginAdmin = useCallback(
    async (email: string, password: string) => {
      if (adminAuthLockRef.current) {
        return { ok: false, error: 'Sign in already in progress.' };
      }
      adminAuthLockRef.current = true;
      try {
        const res = await apiLoginAdmin(email, password);
        if (!res.ok) {
          return { ok: false, error: res.data.error || 'Authentication failed.' };
        }
        adminSeqRef.current += 1;
        const resolvedEmail = res.data.email || email.trim().toLowerCase();
        setAdminStatus((prev) => ({
          ...prev,
          hasPassword: true,
          hasEmail: true,
          adminEmailHint: resolvedEmail,
          authenticated: true,
          authenticatedEmail: resolvedEmail,
          loading: false,
        }));
        void refreshClubBackendState();
        void refreshStaffBackendData();
        return { ok: true };
      } finally {
        adminAuthLockRef.current = false;
      }
    },
    [refreshClubBackendState, refreshStaffBackendData]
  );

  const logoutAdmin = useCallback(async () => {
    adminSeqRef.current += 1;
    setAdminToken(null);
    setAdminStatus((prev) => ({
      ...prev,
      authenticated: false,
      authenticatedEmail: '',
      loading: false,
    }));
    await apiLogoutAdmin();
    await refreshAdminStatus();
    await refreshClubBackendState();
  }, [refreshAdminStatus, refreshClubBackendState]);

  const claimOwner = useCallback(
    async (email: string, password: string, confirmPassword: string) => {
      if (ownerAuthLockRef.current) {
        return { ok: false, error: 'Authentication already in progress.' };
      }
      ownerAuthLockRef.current = true;
      try {
        const res = await apiClaimOwnerCredentials(email, password, confirmPassword);
        if (!res.ok) {
          const isConflict =
            res.status === 409 ||
            res.data?.error?.toLowerCase().includes('already') ||
            res.data?.error?.toLowerCase().includes('managed');
          if (isConflict && password) {
            const loginRes = await apiLoginOwner(email, password);
            if (loginRes.ok) {
              ownerSeqRef.current += 1;
              const resolvedEmail = loginRes.data.email || email.trim().toLowerCase();
              setOwnerStatus((prev) => ({
                ...prev,
                hasCredentials: true,
                authenticated: true,
                authenticatedEmail: resolvedEmail,
                loading: false,
              }));
              return { ok: true };
            }
          }
          return {
            ok: false,
            error: res.data.error || 'Could not configure Owner account.',
          };
        }
        ownerSeqRef.current += 1;
        const resolvedEmail = res.data.email || email.trim().toLowerCase();
        setOwnerStatus((prev) => ({
          ...prev,
          hasCredentials: true,
          authenticated: true,
          authenticatedEmail: resolvedEmail,
          loading: false,
        }));
        return { ok: true };
      } finally {
        ownerAuthLockRef.current = false;
      }
    },
    []
  );

  const loginOwner = useCallback(
    async (email: string, password: string) => {
      if (ownerAuthLockRef.current) {
        return { ok: false, error: 'Sign in already in progress.' };
      }
      ownerAuthLockRef.current = true;
      try {
        const res = await apiLoginOwner(email, password);
        if (!res.ok) {
          return { ok: false, error: res.data.error || 'Authentication failed.' };
        }
        ownerSeqRef.current += 1;
        const resolvedEmail = res.data.email || email.trim().toLowerCase();
        setOwnerStatus((prev) => ({
          ...prev,
          hasCredentials: true,
          authenticated: true,
          authenticatedEmail: resolvedEmail,
          loading: false,
        }));
        return { ok: true };
      } finally {
        ownerAuthLockRef.current = false;
      }
    },
    []
  );

  const logoutOwner = useCallback(async () => {
    ownerSeqRef.current += 1;
    setOwnerToken(null);
    setOwnerStatus((prev) => ({
      ...prev,
      authenticated: false,
      authenticatedEmail: '',
      loading: false,
    }));
    await apiLogoutOwner();
    await refreshOwnerStatus();
  }, [refreshOwnerStatus]);

  const activePasscode =
    state.accessPasswords.find(
      (p) => p.active && (!p.expiresAt || Date.parse(p.expiresAt) > Date.now())
    )?.code ||
    state.settings.earlyAccessCode ||
    '';

  const unlockWithCode = useCallback(
    async (code: string): Promise<{ ok: boolean; error?: string }> => {
      const cleaned = code.trim();
      if (!cleaned) {
        return { ok: false, error: 'Enter your Early Access password.' };
      }
      if (earlyAccessLockRef.current) {
        return { ok: false, error: 'Verification already in progress.' };
      }
      earlyAccessLockRef.current = true;
      try {
        const res = await verifyEarlyAccessCode(cleaned);
        if (!res.ok || !res.data?.ok) {
          return {
            ok: false,
            error:
              res.data?.error ||
              (res.status === 0
                ? 'Could not reach server to verify password. Please try again.'
                : 'Invalid Early Access password.'),
          };
        }

        earlyAccessSeqRef.current += 1;
        const confirmedCode = (res.data.code || cleaned).toUpperCase();
        setState((prev) => ({
          ...prev,
          accessPasswords: prev.accessPasswords.map((p) =>
            p.code.trim().toUpperCase() === confirmedCode
              ? { ...p, usageCount: p.usageCount + 1 }
              : p
          ),
        }));
        setEarlyAccessUnlocked(true);
        setEarlyAccessLoading(false);
        try {
          window.sessionStorage.setItem(UNLOCK_SESSION_KEY, '1');
        } catch {
          // ignore
        }
        await refreshClubBackendState();
        return { ok: true };
      } finally {
        earlyAccessLockRef.current = false;
      }
    },
    [refreshClubBackendState]
  );

  const lockVisitorAccess = useCallback(() => {
    earlyAccessSeqRef.current += 1;
    setEarlyAccessUnlocked(false);
    setEarlyAccessToken(null);
    try {
      window.sessionStorage.removeItem(UNLOCK_SESSION_KEY);
    } catch {
      // ignore
    }
    void lockEarlyAccessSession();
    void refreshClubBackendState();
  }, [refreshClubBackendState]);

  const updateSettings = useCallback(
    async (patch: Partial<StoreSettings>): Promise<{ ok: boolean; error?: string }> => {
      const {
        storeOpen: _ignoreStoreOpen,
        closedMessage: _ignoreClosedMessage,
        ownerEmail: _ignoreOwnerEmail,
        supportEmail: _ignoreSupportEmail,
        ownerSocialLinks: _ignoreOwnerSocials,
        ownerNotificationPrefs: _ignoreOwnerPrefs,
        ownerPreOrderSettings: _ignoreOwnerPreOrders,
        ...adminPatch
      } = patch;

      const nextSettings: StoreSettings = {
        ...state.settings,
        ...adminPatch,
        storeOpen: state.settings.storeOpen,
        closedMessage: state.settings.closedMessage,
        ownerEmail: state.settings.ownerEmail,
        supportEmail: state.settings.supportEmail,
        ownerSocialLinks: state.settings.ownerSocialLinks,
        ownerNotificationPrefs: state.settings.ownerNotificationPrefs,
        ownerPreOrderSettings: state.settings.ownerPreOrderSettings,
        shippingFee: 0,
        shippingRatesByCountry: {},
        freeShippingEnabled: true,
        freeShippingThreshold: 0,
      };

      const res = await apiSaveSettings(nextSettings);
      if (!res.ok) {
        return { ok: false, error: res.data?.error || 'Could not save store settings to server.' };
      }

      const fallback = createDefaultClubState();
      setState((prev) => ({
        ...prev,
        settings: res.data?.settings
          ? mergeStoreSettings(fallback.settings, res.data.settings)
          : nextSettings,
      }));

      return { ok: true };
    },
    [state.settings]
  );

  const updateOwnerSettings = useCallback(
    async (patch: {
      storeOpen?: boolean;
      closedMessage?: string;
      ownerEmail?: string;
      supportEmail?: string;
      ownerSocialLinks?: OwnerSocialLinkEntry[];
      ownerNotificationPrefs?: OwnerNotificationPreferences;
      ownerPreOrderSettings?: OwnerPreOrderSettings;
    }): Promise<{ ok: boolean; error?: string }> => {
      const storeOpenChanging =
        typeof patch.storeOpen === 'boolean' &&
        patch.storeOpen !== (state.settings.storeOpen !== false);

      if (patch.ownerNotificationPrefs) {
        saveOwnerPrefs(normalizeOwnerNotificationPrefs(patch.ownerNotificationPrefs));
      }

      const res = await apiSaveOwnerSettings(patch);
      if (!res.ok) {
        return {
          ok: false,
          error: res.data?.error || 'Could not save Owner settings to server.',
        };
      }

      const fallback = createDefaultClubState();
      setState((prev) => ({
        ...prev,
        settings: res.data?.settings
          ? mergeStoreSettings(fallback.settings, res.data.settings)
          : {
              ...prev.settings,
              ...(typeof patch.storeOpen === 'boolean' ? { storeOpen: patch.storeOpen } : {}),
              ...(typeof patch.closedMessage === 'string'
                ? { closedMessage: patch.closedMessage }
                : {}),
              ...(typeof patch.ownerEmail === 'string' ? { ownerEmail: patch.ownerEmail } : {}),
              ...(typeof patch.supportEmail === 'string'
                ? { supportEmail: patch.supportEmail }
                : {}),
              ...(Array.isArray(patch.ownerSocialLinks)
                ? { ownerSocialLinks: normalizeOwnerSocialLinks(patch.ownerSocialLinks) }
                : {}),
              ...(patch.ownerNotificationPrefs
                ? {
                    ownerNotificationPrefs: normalizeOwnerNotificationPrefs(
                      patch.ownerNotificationPrefs
                    ),
                  }
                : {}),
              ...(patch.ownerPreOrderSettings
                ? {
                    ownerPreOrderSettings: normalizeOwnerPreOrderSettings(
                      patch.ownerPreOrderSettings
                    ),
                  }
                : {}),
            },
      }));

      if (storeOpenChanging && typeof patch.storeOpen === 'boolean') {
        void emitStoreStatusEvent(patch.storeOpen, 'Owner App', 'owner');
      }

      return { ok: true };
    },
    [state.settings.storeOpen]
  );

  const updateIntegrations = useCallback(
    async (patch: Partial<IntegrationsConfig>): Promise<{ ok: boolean; error?: string }> => {
      const nextIntegrations: IntegrationsConfig = {
        ...state.integrations,
        ...patch,
      };
      const res = await apiSaveIntegrationsConfig(nextIntegrations);
      if (!res.ok) {
        return { ok: false, error: res.data?.error || 'Could not save integrations to server.' };
      }
      setState((prev) => ({
        ...prev,
        integrations: nextIntegrations,
      }));
      return { ok: true };
    },
    [state.integrations]
  );

  const createAccessPassword = useCallback(
    async (options?: { customCode?: string; label?: string; expiresAt?: string }) => {
      const code = (options?.customCode?.trim() || generateSecurePasscode()).toUpperCase();
      if (code.length < 4) {
        return { ok: false, error: 'Passcode must be at least 4 characters.' };
      }
      if (state.accessPasswords.some((p) => p.code.toUpperCase() === code)) {
        return { ok: false, error: 'That passcode already exists.' };
      }
      const record: EarlyAccessPassword = {
        id: `pw-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        code,
        label: options?.label?.trim() || 'Private Drop Pass',
        active: true,
        expiresAt: options?.expiresAt || undefined,
        createdAt: new Date().toISOString(),
        usageCount: 0,
      };
      const next = [record, ...state.accessPasswords];
      const res = await syncAccessPasswordsToServer(next);
      if (!res.ok) {
        return { ok: false, error: res.data?.error || 'Could not save passcode to server.' };
      }
      setState((prev) => ({
        ...prev,
        accessPasswords: next,
        settings: { ...prev.settings, earlyAccessCode: record.code },
      }));
      return { ok: true, password: record };
    },
    [state.accessPasswords]
  );

  const toggleAccessPassword = useCallback(
    async (id: string): Promise<{ ok: boolean; error?: string }> => {
      const next = state.accessPasswords.map((p) =>
        p.id === id ? { ...p, active: !p.active } : p
      );
      const res = await syncAccessPasswordsToServer(next);
      if (!res.ok) {
        return { ok: false, error: res.data?.error || 'Could not update passcode.' };
      }
      setState((prev) => ({ ...prev, accessPasswords: next }));
      return { ok: true };
    },
    [state.accessPasswords]
  );

  const regenerateAccessPassword = useCallback(
    async (id: string): Promise<EarlyAccessPassword | null> => {
      const freshCode = generateSecurePasscode();
      let updated: EarlyAccessPassword | null = null;
      const next = state.accessPasswords.map((p) => {
        if (p.id !== id) return p;
        updated = { ...p, code: freshCode, active: true };
        return updated;
      });
      const res = await syncAccessPasswordsToServer(next);
      if (!res.ok) {
        return null;
      }
      setState((prev) => ({
        ...prev,
        accessPasswords: next,
        settings: { ...prev.settings, earlyAccessCode: freshCode },
      }));
      return updated;
    },
    [state.accessPasswords]
  );

  const updateAccessPassword = useCallback(
    async (id: string, patch: Partial<EarlyAccessPassword>): Promise<{ ok: boolean; error?: string }> => {
      const next = state.accessPasswords.map((p) =>
        p.id === id ? { ...p, ...patch } : p
      );
      const res = await syncAccessPasswordsToServer(next);
      if (!res.ok) {
        return { ok: false, error: res.data?.error || 'Could not update passcode.' };
      }
      setState((prev) => ({ ...prev, accessPasswords: next }));
      return { ok: true };
    },
    [state.accessPasswords]
  );

  const deleteAccessPassword = useCallback(
    async (id: string): Promise<{ ok: boolean; error?: string }> => {
      const next = state.accessPasswords.filter((p) => p.id !== id);
      const res = await syncAccessPasswordsToServer(next);
      if (!res.ok) {
        return { ok: false, error: res.data?.error || 'Could not delete passcode.' };
      }
      setState((prev) => ({ ...prev, accessPasswords: next }));
      return { ok: true };
    },
    [state.accessPasswords]
  );

  const upsertProduct = useCallback(
    async (product: ClubProduct): Promise<{ ok: boolean; error?: string }> => {
      const normalized: ClubProduct = {
        ...product,
        active: product.active !== false,
      };
      const res = await apiUpsertSingleProduct(normalized);
      if (!res.ok) {
        return { ok: false, error: res.data?.error || 'Could not save product to database.' };
      }
      setState((prev) => {
        const exists = prev.products.some((p) => p.id === normalized.id);
        const nextProducts = exists
          ? prev.products.map((p) => (p.id === normalized.id ? normalized : p))
          : [normalized, ...prev.products];
        return { ...prev, products: nextProducts };
      });
      await refreshClubBackendState();
      if (normalized.stock <= 3) {
        void emitLowStockEvent(
          {
            productId: normalized.id,
            title: normalized.title,
            stock: normalized.stock,
          },
          'admin'
        );
      }
      return { ok: true };
    },
    [refreshClubBackendState]
  );

  const deleteProduct = useCallback(
    async (id: string): Promise<{ ok: boolean; error?: string }> => {
      const res = await apiDeleteProduct(id);
      if (!res.ok && res.status !== 404) {
        return {
          ok: false,
          error: res.data?.error || 'Failed to delete product from database.',
        };
      }
      setState((prev) => ({
        ...prev,
        products: prev.products.filter((p) => p.id !== id),
        cart: prev.cart.filter((item) => item.productId !== id),
      }));
      await refreshClubBackendState();
      return { ok: true };
    },
    [refreshClubBackendState]
  );

  const addToCart = useCallback((productId: string, size: SizeOption, quantity = 1) => {
    const qtyToAdd = Math.max(1, Math.floor(quantity));
    setState((prev) => {
      const product = prev.products.find((p) => p.id === productId);
      const otherSizesQty = prev.cart
        .filter((c) => c.productId === productId && c.size !== size)
        .reduce((sum, c) => sum + c.quantity, 0);
      const existing = prev.cart.find((c) => c.productId === productId && c.size === size);
      if (product) {
        const purchaseInfo = getProductPurchaseInfo(product, prev.settings);
        if (!purchaseInfo.canPurchase || purchaseInfo.maxQty <= 0) return prev;
        const maxForLine = Math.max(0, purchaseInfo.maxQty - otherSizesQty);
        if (maxForLine <= 0) return prev;
        const targetQty = Math.min(maxForLine, (existing?.quantity || 0) + qtyToAdd);
        if (existing && targetQty === existing.quantity) return prev;
        const nextCart: CartItem[] = existing
          ? prev.cart.map((c) =>
              c.productId === productId && c.size === size ? { ...c, quantity: targetQty } : c
            )
          : [...prev.cart, { productId, size, quantity: targetQty }];
        return { ...prev, cart: nextCart };
      }

      const nextCart: CartItem[] = existing
        ? prev.cart.map((c) =>
            c.productId === productId && c.size === size
              ? { ...c, quantity: c.quantity + qtyToAdd }
              : c
          )
        : [...prev.cart, { productId, size, quantity: qtyToAdd }];
      return { ...prev, cart: nextCart };
    });
  }, []);

  const updateCartQty = useCallback((productId: string, size: SizeOption, quantity: number) => {
    setState((prev) => {
      if (quantity <= 0) {
        return {
          ...prev,
          cart: prev.cart.filter((c) => !(c.productId === productId && c.size === size)),
        };
      }
      const product = prev.products.find((p) => p.id === productId);
      const existing = prev.cart.find((c) => c.productId === productId && c.size === size);
      let nextQty = Math.floor(quantity);
      if (product) {
        const purchaseInfo = getProductPurchaseInfo(product, prev.settings);
        const otherSizesQty = prev.cart
          .filter((c) => c.productId === productId && c.size !== size)
          .reduce((sum, c) => sum + c.quantity, 0);
        const maxForLine = Math.max(0, purchaseInfo.maxQty - otherSizesQty);
        if (maxForLine <= 0) {
          // Only allow decrementing toward 0; never auto-delete on accidental increment when stock/capacity drops to 0.
          if (existing && nextQty > existing.quantity) return prev;
          nextQty = Math.min(existing?.quantity || 1, nextQty);
        } else {
          nextQty = Math.min(maxForLine, nextQty);
        }
      }
      return {
        ...prev,
        cart: prev.cart.map((c) =>
          c.productId === productId && c.size === size ? { ...c, quantity: nextQty } : c
        ),
      };
    });
  }, []);

  const removeFromCart = useCallback((productId: string, size: SizeOption) => {
    setState((prev) => ({
      ...prev,
      cart: prev.cart.filter((c) => !(c.productId === productId && c.size === size)),
    }));
  }, []);

  const clearCart = useCallback(() => {
    setState((prev) => ({ ...prev, cart: [] }));
  }, []);

  const dispatchResendForContact = useCallback(
    async (email: string, codeOverride?: string) => {
      const code = codeOverride || activePasscode;
      const html = renderResendTemplateHtml(
        state.integrations.resendTemplate,
        code,
        state.settings.brandName,
        state.settings.brandTagline
      );
      const text = (state.integrations.resendTemplate || '').replace(/\{\{\s*code\s*\}\}/gi, code);
      const res = await sendResendEmail(
        {
          to: email,
          from: state.integrations.resendFromEmail,
          subject: state.integrations.resendSubject,
          html,
          text,
          purpose: 'early_access',
        },
        staffRoleParam
      );

      if (res.ok && res.data.sent) {
        return {
          sent: true,
          code,
          message: `Sent via Resend (${res.data.id || 'OK'})`,
        };
      }
      return {
        sent: false,
        code,
        message:
          res.data.reason ||
          res.data.error ||
          'Resend email delivery failed (check Resend API Key).',
      };
    },
    [
      activePasscode,
      staffRoleParam,
      state.integrations.resendFromEmail,
      state.integrations.resendSubject,
      state.integrations.resendTemplate,
      state.settings.brandName,
      state.settings.brandTagline,
    ]
  );

  const registerSubscriber = useCallback(
    async (payload: {
      mode: 'email' | 'phone';
      email?: string;
      countryCode?: string;
      nationalPhone?: string;
    }) => {
      if (payload.mode === 'email') {
        const email = (payload.email || '').trim();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          return { ok: false, error: 'Please enter a valid email address.' };
        }
        const existing = state.subscribers.find(
          (s) => s.contact.toLowerCase() === email.toLowerCase()
        );
        if (existing) {
          return {
            ok: true,
            subscriber: existing,
            emailSent: false,
            emailNote:
              existing.status === 'approved'
                ? 'Your Early Access request is approved and queued for the scheduled drop delivery.'
                : 'Your Early Access request is already logged and awaiting approval & scheduled release.',
          };
        }

        const subscriber: EarlyAccessSubscriber = {
          id: `sub-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          contact: email,
          type: 'email',
          status: 'pending',
          createdAt: new Date().toISOString(),
          codeSent: false,
          emailStatus: 'not_sent',
          resendMessage: 'Pending admin approval & scheduled drop delivery.',
        };

        setState((prev) => {
          if (
            prev.subscribers.some(
              (s) => s.contact.toLowerCase() === subscriber.contact.toLowerCase()
            )
          ) {
            return prev;
          }
          return { ...prev, subscribers: [subscriber, ...prev.subscribers] };
        });

        void emitEarlyAccessSignupEvent({
          subscriberId: subscriber.id,
          contact: subscriber.contact,
          type: 'email',
        });

        void apiRegisterSubscriber({
          id: subscriber.id,
          contact: subscriber.contact,
          type: 'email',
        });

        return {
          ok: true,
          subscriber,
          emailSent: false,
          emailNote:
            'Request received. Once approved, your passcode will be delivered at the scheduled drop release time.',
        };
      }

      const country = getCountryByCode(payload.countryCode || 'MA');
      const phoneCheck = validateInternationalPhone(country, payload.nationalPhone || '');
      if (!phoneCheck.valid) {
        return { ok: false, error: phoneCheck.error || 'Invalid international phone number.' };
      }

      const existing = state.subscribers.find((s) => s.contact === phoneCheck.e164);
      const subscriber: EarlyAccessSubscriber = existing ?? {
        id: `sub-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        contact: phoneCheck.e164,
        type: 'phone',
        countryCode: country.code,
        countryName: country.name,
        dialCode: country.dialCode,
        status: 'pending',
        createdAt: new Date().toISOString(),
        codeSent: false,
        emailStatus: 'not_sent',
        resendMessage: 'SMS provider not configured — manual WhatsApp/SMS outreach queued.',
      };

      setState((prev) => {
        if (prev.subscribers.some((s) => s.id === subscriber.id)) return prev;
        return { ...prev, subscribers: [subscriber, ...prev.subscribers] };
      });

      void apiRegisterSubscriber({
        id: subscriber.id,
        contact: subscriber.contact,
        type: 'phone',
        countryCode: subscriber.countryCode,
        countryName: subscriber.countryName,
        dialCode: subscriber.dialCode,
      });

      if (!existing) {
        void emitEarlyAccessSignupEvent({
          subscriberId: subscriber.id,
          contact: subscriber.contact,
          type: 'phone',
          countryName: country.name,
        });
      }

      return {
        ok: true,
        subscriber,
        emailSent: false,
        emailNote: `Request saved for ${country.flag} ${phoneCheck.e164}. SMS delivery requires a connected SMS provider.`,
      };
    },
    [state.subscribers]
  );

  const sendCodeToSubscriber = useCallback(
    async (
      subscriberId: string,
      overrideCode?: string
    ): Promise<{ sent: boolean; code?: string; message: string }> => {
      const sub = state.subscribers.find((s) => s.id === subscriberId);
      if (!sub) return { sent: false, message: 'Subscriber not found.' };
      if (sub.type !== 'email') {
        return {
          sent: false,
          message: 'SMS provider not configured. Copy passcode and message via WhatsApp manually.',
        };
      }
      if (sendingSubscribersRef.current.has(subscriberId)) {
        return { sent: false, message: 'Email dispatch already in progress for this request.' };
      }
      sendingSubscribersRef.current.add(subscriberId);
      try {
        let codeToSend = (overrideCode || activePasscode || sub.sentCode || '').trim();
        if (!codeToSend) {
          const generated = await createAccessPassword({ label: 'Auto Early Access Pass' });
          if (generated.ok && generated.password) {
            codeToSend = generated.password.code;
          }
        }
        if (!codeToSend) {
          const errMsg = 'No active Early Access passcode is available to send.';
          await apiUpdateSubscriberStatus(
            subscriberId,
            {
              codeSent: sub.codeSent,
              emailStatus: 'failed',
              resendMessage: errMsg,
            },
            staffRoleParam
          );
          setState((prev) => ({
            ...prev,
            subscribers: prev.subscribers.map((s) =>
              s.id === subscriberId ? { ...s, emailStatus: 'failed', resendMessage: errMsg } : s
            ),
          }));
          return { sent: false, message: errMsg };
        }

        const result = await dispatchResendForContact(sub.contact, codeToSend);
        const nextStatus: EarlyAccessSubscriber['status'] =
          result.sent && sub.status === 'pending' ? 'approved' : sub.status;
        const nextEmailStatus: EarlyAccessSubscriber['emailStatus'] = result.sent
          ? 'sent'
          : 'failed';
        await apiUpdateSubscriberStatus(
          subscriberId,
          {
            status: nextStatus,
            codeSent: result.sent || sub.codeSent,
            sentCode: result.sent ? result.code : sub.sentCode,
            emailStatus: nextEmailStatus,
            resendMessage: result.message,
          },
          staffRoleParam
        );
        setState((prev) => ({
          ...prev,
          subscribers: prev.subscribers.map((s) =>
            s.id === subscriberId
              ? {
                  ...s,
                  status: nextStatus,
                  codeSent: result.sent || s.codeSent,
                  sentCode: result.sent ? result.code : s.sentCode,
                  lastSentAt: result.sent ? new Date().toISOString() : s.lastSentAt,
                  emailStatus: nextEmailStatus,
                  resendMessage: result.message,
                }
              : s
          ),
        }));
        return result;
      } finally {
        sendingSubscribersRef.current.delete(subscriberId);
      }
    },
    [activePasscode, createAccessPassword, dispatchResendForContact, staffRoleParam, state.subscribers]
  );

  const setSubscriberStatus = useCallback(
    async (
      id: string,
      status: EarlyAccessSubscriber['status'],
      preferredCode?: string
    ): Promise<{
      ok: boolean;
      emailSent?: boolean;
      alreadySent?: boolean;
      message?: string;
      error?: string;
    }> => {
      if (approvingSubscribersRef.current.has(id)) {
        return { ok: false, error: 'Request update already in progress.' };
      }
      approvingSubscribersRef.current.add(id);
      try {
        const target = state.subscribers.find((s) => s.id === id);
        const res = await apiUpdateSubscriberStatus(id, { status }, staffRoleParam);
        if (!res.ok) {
          return { ok: false, error: res.data?.error || 'Could not update subscriber status.' };
        }
        setState((prev) => ({
          ...prev,
          subscribers: prev.subscribers.map((s) => (s.id === id ? { ...s, status } : s)),
        }));
        if (target && status === 'approved' && target.status !== 'approved') {
          void emitEarlyAccessApprovedEvent(
            {
              subscriberId: target.id,
              contact: target.contact,
            },
            staffRoleParam
          );
        }

        if (status !== 'approved') {
          return {
            ok: true,
            message: `Request marked as ${status}.`,
          };
        }

        if (!target || target.type !== 'email') {
          return {
            ok: true,
            emailSent: false,
            message: 'Phone request approved (manual WhatsApp/SMS outreach).',
          };
        }

        // Prevent duplicate automated emails when already delivered
        if (target.codeSent && target.emailStatus === 'sent') {
          return {
            ok: true,
            emailSent: false,
            alreadySent: true,
            message: `Approved (${target.contact}). Passcode email was already sent earlier.`,
          };
        }

        const mailResult = await sendCodeToSubscriber(id, preferredCode);
        if (mailResult.sent) {
          return {
            ok: true,
            emailSent: true,
            message: mailResult.code
              ? `Approved & passcode (${mailResult.code}) emailed to ${target.contact}.`
              : `Approved & passcode emailed to ${target.contact}.`,
          };
        }
        return {
          ok: true,
          emailSent: false,
          message: `Approved, but email delivery failed: ${mailResult.message}`,
        };
      } finally {
        approvingSubscribersRef.current.delete(id);
      }
    },
    [sendCodeToSubscriber, staffRoleParam, state.subscribers]
  );

  const deleteSubscriber = useCallback(
    async (id: string): Promise<{ ok: boolean; error?: string }> => {
      const res = await apiDeleteSubscriber(id, staffRoleParam);
      if (!res.ok) {
        return { ok: false, error: res.data?.error || 'Could not remove subscriber.' };
      }
      setState((prev) => ({
        ...prev,
        subscribers: prev.subscribers.filter((s) => s.id !== id),
      }));
      return { ok: true };
    },
    [staffRoleParam]
  );

  const sendCodeToAllEmailSubscribers = useCallback(
    async (overrideCode?: string) => {
      const approvedEmailSubs = state.subscribers.filter(
        (s) => s.type === 'email' && s.status === 'approved'
      );
      const pendingOrFailedSubs = approvedEmailSubs.filter(
        (s) => !(s.codeSent && s.emailStatus === 'sent')
      );
      const skippedAlreadySent = approvedEmailSubs.length - pendingOrFailedSubs.length;
      let sentCount = 0;
      let lastNote =
        pendingOrFailedSubs.length === 0
          ? skippedAlreadySent > 0
            ? `All ${skippedAlreadySent} approved email subscriber(s) already received a passcode.`
            : 'No approved email subscribers available.'
          : '';
      for (const sub of pendingOrFailedSubs) {
        const result = await sendCodeToSubscriber(sub.id, overrideCode);
        if (result.sent) sentCount += 1;
        lastNote = result.message;
      }
      return {
        total: approvedEmailSubs.length,
        sentCount,
        skippedAlreadySent,
        lastNote,
      };
    },
    [sendCodeToSubscriber, state.subscribers]
  );

  const syncScheduleResults = useCallback((schedules: EarlyAccessDeliverySchedule[]) => {
    if (!Array.isArray(schedules) || schedules.length === 0) return;

    const latestBySubId = new Map<
      string,
      {
        status: 'sent' | 'failed';
        sentAt: string;
        code: string;
        message: string;
      }
    >();

    for (const sched of schedules) {
      for (const rec of sched.recipients || []) {
        if (rec.status !== 'sent' && rec.status !== 'failed') continue;
        const sentAt = rec.sentAt || sched.lastRunAt || sched.updatedAt;
        const existing = latestBySubId.get(rec.subscriberId);
        if (!existing || Date.parse(sentAt) >= Date.parse(existing.sentAt)) {
          latestBySubId.set(rec.subscriberId, {
            status: rec.status,
            sentAt,
            code: sched.passcode,
            message:
              rec.status === 'sent'
                ? `Scheduled delivery sent (${sched.launchName}) • ${rec.messageId || 'Resend OK'}`
                : `Scheduled delivery failed (${sched.launchName}): ${rec.error || 'Delivery error'}`,
          });
        }
      }
    }

    if (latestBySubId.size === 0) return;

    setState((prev) => {
      let changed = false;
      const nextSubs = prev.subscribers.map((sub) => {
        const update = latestBySubId.get(sub.id);
        if (!update) return sub;
        if (sub.lastSentAt && Date.parse(sub.lastSentAt) > Date.parse(update.sentAt)) {
          return sub;
        }
        const nextEmailStatus: EarlyAccessSubscriber['emailStatus'] =
          update.status === 'sent' ? 'sent' : 'failed';
        const nextCodeSent = update.status === 'sent' ? true : sub.codeSent;
        const nextSentCode = update.status === 'sent' ? update.code : sub.sentCode;
        if (
          sub.emailStatus === nextEmailStatus &&
          sub.codeSent === nextCodeSent &&
          sub.lastSentAt === update.sentAt &&
          sub.resendMessage === update.message
        ) {
          return sub;
        }
        changed = true;
        return {
          ...sub,
          codeSent: nextCodeSent,
          sentCode: nextSentCode,
          lastSentAt: update.sentAt,
          emailStatus: nextEmailStatus,
          resendMessage: update.message,
        };
      });
      if (!changed) return prev;
      return { ...prev, subscribers: nextSubs };
    });
  }, []);

  const placeOrder = useCallback(
    async (payload: {
      customerName: string;
      customerEmail: string;
      phone: string;
      country: string;
      countryCode: string;
      dialCode: string;
      city: string;
      stateRegion: string;
      postalCode: string;
      address: string;
      items: Array<{ product: ClubProduct; size: SizeOption; quantity: number }>;
      paymentMethod: 'nardo_pay' | 'whatsapp';
      clearCartAfter?: boolean;
    }): Promise<ClubOrder> => {
      const itemsSig = payload.items
        .map((i) => `${i.product.id}:${i.size}:${i.quantity}`)
        .join('|');
      const sig = `${payload.customerEmail.trim().toLowerCase()}::${payload.paymentMethod}::${itemsSig}`;
      const now = Date.now();
      if (
        lastOrderGuardRef.current &&
        lastOrderGuardRef.current.sig === sig &&
        now - lastOrderGuardRef.current.at < 4000
      ) {
        return lastOrderGuardRef.current.order;
      }

      const normalizedItems = payload.items.map((entry) => ({
        ...entry,
        product: getEffectiveProductWithShowcase(
          entry.product,
          state.settings.discountShowcase
        ),
      }));

      const hasPreOrderItem = normalizedItems.some((entry) =>
        Boolean(entry.product.preOrder?.enabled)
      );
      const expectedShippingDate =
        normalizedItems.find((entry) => entry.product.preOrder?.expectedShippingDate)
          ?.product.preOrder?.expectedShippingDate || undefined;

      const subtotal = normalizedItems.reduce(
        (sum, entry) => sum + getEffectivePrice(entry.product) * entry.quantity,
        0
      );
      const shippingFee = 0; // Worldwide Free Shipping
      const discountAmount = 0;
      const total = subtotal;

      const draftOrder: ClubOrder = {
        id: `ord-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        orderNumber: `CC-${Math.floor(100000 + Math.random() * 900000)}`,
        customerName: payload.customerName.trim(),
        customerEmail: payload.customerEmail.trim(),
        phone: payload.phone.trim(),
        country: payload.country.trim(),
        countryCode: payload.countryCode,
        dialCode: payload.dialCode,
        city: payload.city.trim(),
        stateRegion: payload.stateRegion.trim(),
        postalCode: payload.postalCode.trim(),
        address: payload.address.trim(),
        items: normalizedItems.map((entry) => ({
          productId: entry.product.id,
          title: entry.product.title,
          imageUrl: entry.product.imageUrl,
          size: entry.size,
          quantity: entry.quantity,
          unitPrice: getEffectivePrice(entry.product),
          isPreOrder: Boolean(entry.product.preOrder?.enabled),
          expectedShippingDate: entry.product.preOrder?.enabled
            ? entry.product.preOrder.expectedShippingDate || undefined
            : undefined,
        })),
        subtotal,
        shippingFee,
        discountAmount,
        total,
        currency: state.settings.currency || 'MAD',
        paymentMethod: payload.paymentMethod,
        paymentStatus:
          payload.paymentMethod === 'nardo_pay'
            ? 'pending_verification'
            : hasPreOrderItem
            ? 'awaiting_bank_transfer'
            : 'whatsapp_order',
        customerReceiptStatus: 'not_sent',
        ownerReceiptStatus: 'not_sent',
        status: 'pending',
        fulfillmentStatus: 'pending',
        isPreOrder: hasPreOrderItem,
        expectedShippingDate,
        preorderCapacityState: hasPreOrderItem ? 'reserved' : 'none',
        createdAt: new Date().toISOString(),
      };

      const apiRes = await apiPlaceOrder(draftOrder);
      if (!apiRes.ok) {
        throw new Error(
          apiRes.data?.error || 'Could not place order. Please review your bag and try again.'
        );
      }

      const order: ClubOrder = apiRes.data?.order
        ? { ...draftOrder, ...apiRes.data.order }
        : draftOrder;

      lastOrderGuardRef.current = { sig, at: now, order };

      setCustomerOrderIds((prev) => {
        const next = [order.id, ...prev.filter((id) => id !== order.id)].slice(0, 25);
        try {
          window.localStorage.setItem(CUSTOMER_ORDERS_KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });

      // Keep product shelf stock unchanged while payment is pending verification;
      // refreshClubBackendState pulls updated pre-order reservedCount immediately.
      setState((prev) => ({
        ...prev,
        orders: [order, ...prev.orders.filter((o) => o.id !== order.id)],
        cart: payload.clearCartAfter ? [] : prev.cart,
      }));
      void refreshClubBackendState();

      void emitRealOrderEvent({
        orderId: order.id,
        orderNumber: order.orderNumber,
        customerName: order.customerName,
        total: order.total,
        currency: order.currency,
        country: order.country,
        paymentMethod: order.paymentMethod,
      });

      return order;
    },
    [refreshClubBackendState, state.settings.currency, state.settings.discountShowcase]
  );

  const sendOrderReceiptEmails = useCallback(
    async (order: ClubOrder, target: 'customer' | 'owner' | 'both') => {
      let customerSent = false;
      let ownerSent = false;
      let custStatus: ClubOrder['customerReceiptStatus'] = order.customerReceiptStatus;
      let custErr = order.customerReceiptError;
      let ownStatus: ClubOrder['ownerReceiptStatus'] = order.ownerReceiptStatus;
      let ownErr = order.ownerReceiptError;

      if (target === 'customer' || target === 'both') {
        if (!order.customerEmail) {
          custStatus = 'failed';
          custErr = 'Customer email missing on order.';
        } else {
          const { renderCustomerReceiptEmailHtml } = await import('./receiptBuilder.ts');
          const html = renderCustomerReceiptEmailHtml(order, state.settings);
          const res = await sendResendEmail(
            {
              to: order.customerEmail,
              from: state.integrations.resendFromEmail,
              subject: `${state.settings.brandName || 'CRESCENT CLUB®'} — Order Receipt ${order.orderNumber}`,
              html,
              orderId: order.id,
              orderNumber: order.orderNumber,
              receiptTarget: 'customer',
              purpose: 'order_receipt',
            },
            staffRoleParam
          );
          if (res.ok && res.data.sent) {
            custStatus = 'sent';
            custErr = undefined;
            customerSent = true;
          } else {
            custStatus = 'failed';
            custErr = res.data.reason || res.data.error || 'Customer receipt email failed.';
          }
        }
      }

      if (target === 'owner' || target === 'both') {
        const ownerEmail = (state.settings.ownerEmail || '').trim();
        if (!ownerEmail) {
          ownStatus = 'failed';
          ownErr = 'Owner notification email not configured in Store Settings.';
        } else {
          const { renderOwnerReceiptEmailHtml } = await import('./receiptBuilder.ts');
          const html = renderOwnerReceiptEmailHtml(order, state.settings);
          const res = await sendResendEmail(
            {
              to: ownerEmail,
              from: state.integrations.resendFromEmail,
              subject: `[NEW ORDER] ${order.orderNumber} — ${order.customerName} (${order.country})`,
              html,
              orderId: order.id,
              orderNumber: order.orderNumber,
              receiptTarget: 'owner',
              purpose: 'order_receipt',
            },
            staffRoleParam
          );
          if (res.ok && res.data.sent) {
            ownStatus = 'sent';
            ownErr = undefined;
            ownerSent = true;
          } else {
            ownStatus = 'failed';
            ownErr = res.data.reason || res.data.error || 'Owner receipt copy failed.';
          }
        }
      }

      setState((prev) => ({
        ...prev,
        orders: prev.orders.map((o) =>
          o.id === order.id
            ? {
                ...o,
                customerReceiptStatus: custStatus,
                customerReceiptError: custErr,
                ownerReceiptStatus: ownStatus,
                ownerReceiptError: ownErr,
              }
            : o
        ),
      }));

      return { customerSent, ownerSent, custErr, ownErr };
    },
    [staffRoleParam, state.integrations.resendFromEmail, state.settings]
  );

  const verifyOrderPayment = useCallback(
    async (
      orderId: string,
      opts?: { transactionRef?: string; signature?: string }
    ) => {
      const order = state.orders.find((o) => o.id === orderId);
      if (!order) return { verified: false, error: 'Order not found.' };

      const verifyRes = await verifyNardoPayment(
        {
          orderNumber: order.orderNumber,
          amount: order.total,
          currency: order.currency,
          transactionRef: opts?.transactionRef,
          signature: opts?.signature,
        },
        staffRoleParam
      );

      if (!verifyRes.ok || !verifyRes.data.verified) {
        return {
          verified: false,
          error:
            verifyRes.data.error ||
            'Payment could not be verified. Sign in as Admin/Owner or supply a signed NardoPay callback.',
        };
      }

      const verifiedOrder: ClubOrder = {
        ...order,
        paymentStatus: 'verified_paid',
        paymentVerifiedAt: verifyRes.data.verifiedAt || new Date().toISOString(),
        paymentReference: verifyRes.data.reference || order.orderNumber,
        status: order.status === 'pending' ? 'paid' : order.status,
      };

      setState((prev) => ({
        ...prev,
        orders: prev.orders.map((o) => (o.id === orderId ? verifiedOrder : o)),
      }));

      // Refresh authoritative stock & order state after atomic server deduction
      await Promise.allSettled([refreshClubBackendState(), refreshStaffBackendData()]);

      const mailRes = await sendOrderReceiptEmails(verifiedOrder, 'both');
      return {
        verified: true,
        customerReceiptSent: mailRes.customerSent,
        ownerReceiptSent: mailRes.ownerSent,
      };
    },
    [refreshClubBackendState, refreshStaffBackendData, sendOrderReceiptEmails, staffRoleParam, state.orders]
  );

  const resendCustomerReceipt = useCallback(
    async (orderId: string) => {
      const order = state.orders.find((o) => o.id === orderId);
      if (!order) return { sent: false, message: 'Order not found.' };
      if (order.paymentMethod === 'nardo_pay' && order.paymentStatus !== 'verified_paid') {
        return {
          sent: false,
          message: 'Verify NardoPay payment first before sending a confirmed paid customer receipt.',
        };
      }
      const res = await sendOrderReceiptEmails(order, 'customer');
      return {
        sent: res.customerSent,
        message: res.customerSent
          ? `Customer receipt sent to ${order.customerEmail}.`
          : res.custErr || 'Could not send customer receipt.',
      };
    },
    [sendOrderReceiptEmails, state.orders]
  );

  const resendOwnerReceipt = useCallback(
    async (orderId: string) => {
      const order = state.orders.find((o) => o.id === orderId);
      if (!order) return { sent: false, message: 'Order not found.' };
      const res = await sendOrderReceiptEmails(order, 'owner');
      return {
        sent: res.ownerSent,
        message: res.ownerSent
          ? `Owner fulfillment copy sent to ${state.settings.ownerEmail}.`
          : res.ownErr || 'Could not send owner receipt copy.',
      };
    },
    [sendOrderReceiptEmails, state.orders, state.settings.ownerEmail]
  );

  const updateOrderStatus = useCallback(
    async (
      orderId: string,
      status: ClubOrder['status'],
      reason?: string
    ): Promise<{ ok: boolean; error?: string }> => {
      const res = await apiUpdateOrderStatus(orderId, status, reason, staffRoleParam);
      if (!res.ok) {
        return { ok: false, error: res.data?.error || 'Could not update order status.' };
      }
      setState((prev) => ({
        ...prev,
        orders: prev.orders.map((o) =>
          o.id === orderId
            ? res.data?.order
              ? { ...o, ...res.data.order }
              : { ...o, status }
            : o
        ),
      }));
      await Promise.allSettled([
        refreshClubBackendState(),
        refreshStaffBackendData(),
        refreshNotifications(),
      ]);
      return { ok: true };
    },
    [refreshClubBackendState, refreshNotifications, refreshStaffBackendData, staffRoleParam]
  );

  const confirmOrder = useCallback(
    async (
      orderId: string
    ): Promise<{ ok: boolean; order?: ClubOrder | null; error?: string }> => {
      const res = await apiConfirmOrder(orderId, staffRoleParam);
      if (!res.ok) {
        return { ok: false, error: res.data?.error || 'Could not confirm order.' };
      }
      if (res.data?.order) {
        setState((prev) => ({
          ...prev,
          orders: prev.orders.map((o) =>
            o.id === orderId ? { ...o, ...res.data.order! } : o
          ),
        }));
      }
      await Promise.allSettled([refreshStaffBackendData(), refreshNotifications()]);
      return { ok: true, order: res.data?.order || null };
    },
    [refreshNotifications, refreshStaffBackendData, staffRoleParam]
  );

  const cancelOrder = useCallback(
    async (
      orderId: string,
      reason?: string
    ): Promise<{
      ok: boolean;
      order?: ClubOrder | null;
      inventoryRestoredNow?: boolean;
      error?: string;
    }> => {
      const res = await apiCancelOrder(orderId, reason, staffRoleParam);
      if (!res.ok) {
        return { ok: false, error: res.data?.error || 'Could not cancel order.' };
      }
      if (res.data?.order) {
        setState((prev) => ({
          ...prev,
          orders: prev.orders.map((o) =>
            o.id === orderId ? { ...o, ...res.data.order! } : o
          ),
        }));
      }
      await Promise.allSettled([
        refreshClubBackendState(),
        refreshStaffBackendData(),
        refreshNotifications(),
      ]);
      return {
        ok: true,
        order: res.data?.order || null,
        inventoryRestoredNow: Boolean(res.data?.inventoryRestoredNow),
      };
    },
    [refreshClubBackendState, refreshNotifications, refreshStaffBackendData, staffRoleParam]
  );

  const verifyManualPayment = useCallback(
    async (
      orderId: string,
      opts?: { transferReference?: string; note?: string }
    ): Promise<{
      ok: boolean;
      order?: ClubOrder | null;
      alreadyVerified?: boolean;
      error?: string;
    }> => {
      const res = await apiVerifyManualPayment(orderId, opts, staffRoleParam);
      if (!res.ok) {
        return { ok: false, error: res.data?.error || 'Could not verify bank transfer payment.' };
      }
      if (res.data?.order) {
        setState((prev) => ({
          ...prev,
          orders: prev.orders.map((o) =>
            o.id === orderId || o.id === res.data.order?.id ? { ...o, ...res.data.order! } : o
          ),
        }));
      }
      await Promise.allSettled([
        refreshClubBackendState(),
        refreshStaffBackendData(),
        refreshNotifications(),
      ]);
      return {
        ok: true,
        order: res.data?.order || null,
        alreadyVerified: Boolean(res.data?.alreadyVerified),
      };
    },
    [refreshClubBackendState, refreshNotifications, refreshStaffBackendData, staffRoleParam]
  );

  const rejectOrderPayment = useCallback(
    async (
      orderId: string,
      reason?: string
    ): Promise<{
      ok: boolean;
      order?: ClubOrder | null;
      capacityReleased?: boolean;
      error?: string;
    }> => {
      const res = await apiRejectPayment(orderId, reason, staffRoleParam);
      if (!res.ok) {
        return { ok: false, error: res.data?.error || 'Could not reject payment.' };
      }
      if (res.data?.order) {
        setState((prev) => ({
          ...prev,
          orders: prev.orders.map((o) =>
            o.id === orderId || o.id === res.data.order?.id ? { ...o, ...res.data.order! } : o
          ),
        }));
      }
      await Promise.allSettled([
        refreshClubBackendState(),
        refreshStaffBackendData(),
        refreshNotifications(),
      ]);
      return {
        ok: true,
        order: res.data?.order || null,
        capacityReleased: Boolean(res.data?.capacityReleased),
      };
    },
    [refreshClubBackendState, refreshNotifications, refreshStaffBackendData, staffRoleParam]
  );

  const updateOrderFulfillment = useCallback(
    async (
      orderId: string,
      fulfillmentStatus: OrderFulfillmentStatus
    ): Promise<{ ok: boolean; order?: ClubOrder | null; error?: string }> => {
      const res = await apiUpdateOrderFulfillment(orderId, fulfillmentStatus, staffRoleParam);
      if (!res.ok) {
        return { ok: false, error: res.data?.error || 'Could not update fulfillment status.' };
      }
      if (res.data?.order) {
        setState((prev) => ({
          ...prev,
          orders: prev.orders.map((o) =>
            o.id === orderId || o.id === res.data.order?.id ? { ...o, ...res.data.order! } : o
          ),
        }));
      }
      await Promise.allSettled([
        refreshClubBackendState(),
        refreshStaffBackendData(),
        refreshNotifications(),
      ]);
      return { ok: true, order: res.data?.order || null };
    },
    [refreshClubBackendState, refreshNotifications, refreshStaffBackendData, staffRoleParam]
  );

  const submitTransferReference = useCallback(
    async (
      orderNumber: string,
      transferReference: string,
      phone?: string
    ): Promise<{ ok: boolean; order?: ClubOrder | null; error?: string }> => {
      const res = await apiSubmitTransferReference(orderNumber, transferReference, phone);
      if (!res.ok) {
        return { ok: false, error: res.data?.error || 'Could not submit transfer reference.' };
      }
      if (res.data?.order) {
        setState((prev) => ({
          ...prev,
          orders: prev.orders.map((o) =>
            o.orderNumber === orderNumber || o.id === res.data.order?.id
              ? { ...o, ...res.data.order! }
              : o
          ),
        }));
      }
      return { ok: true, order: res.data?.order || null };
    },
    []
  );

  const updateOwnerProductPreOrder = useCallback(
    async (
      productId: string,
      preOrder: ProductPreOrderConfig
    ): Promise<{ ok: boolean; product?: ClubProduct | null; error?: string }> => {
      const normalized = normalizeProductPreOrderConfig(preOrder);
      const res = await apiUpdateOwnerProductPreOrder(productId, normalized);
      if (!res.ok) {
        return {
          ok: false,
          error: res.data?.error || 'Could not update product pre-order configuration.',
        };
      }
      if (res.data?.product) {
        setState((prev) => ({
          ...prev,
          products: prev.products.map((p) => (p.id === productId ? res.data.product! : p)),
        }));
      }
      await refreshClubBackendState();
      return { ok: true, product: res.data?.product || null };
    },
    [refreshClubBackendState]
  );

  const fetchOrderHistory = useCallback(
    async (
      orderId: string
    ): Promise<{ ok: boolean; history: OrderHistoryEntry[]; error?: string }> => {
      const res = await apiFetchOrderHistory(orderId, staffRoleParam);
      if (!res.ok) {
        return {
          ok: false,
          history: [],
          error: res.data?.error || 'Could not load order audit history.',
        };
      }
      return {
        ok: true,
        history: Array.isArray(res.data?.history) ? res.data.history : [],
      };
    },
    [staffRoleParam]
  );

  const resetDemoCatalog = useCallback(async (): Promise<{ ok: boolean; error?: string }> => {
    const fresh = createDefaultClubState();
    const res = await apiSaveProducts(fresh.products);
    if (!res.ok) {
      return { ok: false, error: res.data?.error || 'Could not restore catalog on server.' };
    }
    setState((prev) => ({
      ...prev,
      products: fresh.products,
    }));
    await refreshClubBackendState();
    return { ok: true };
  }, [refreshClubBackendState]);

  const authInitialized =
    !adminStatus.loading && !ownerStatus.loading && !earlyAccessLoading;

  const canAccessStore =
    state.settings.storeOpen !== false &&
    (!state.settings.lockStorefront ||
      earlyAccessUnlocked ||
      adminStatus.authenticated ||
      ownerStatus.authenticated);

  const cartCount = state.cart.reduce((sum, item) => sum + item.quantity, 0);

  const footerRegions =
    state.settings.footerConfig?.regions && state.settings.footerConfig.regions.length > 0
      ? state.settings.footerConfig.regions
      : STOREFRONT_CONFIG.footer.regions;

  const activeFooterRegion =
    footerRegions.find((r) => r.code === selectedRegionCode) ||
    footerRegions.find(
      (r) =>
        r.code ===
        (state.settings.footerConfig?.defaultRegionCode ||
          STOREFRONT_CONFIG.footer.defaultRegionCode)
    ) ||
    footerRegions[0];

  return (
    <ClubContext.Provider
      value={{
        state,
        adminStatus,
        ownerStatus,
        earlyAccessUnlocked,
        earlyAccessLoading,
        clubStateLoaded,
        authInitialized,
        canAccessStore,
        cartCount,
        activePasscode,
        testMode,
        setTestMode,
        selectedRegionCode,
        setSelectedRegionCode,
        activeFooterRegion,
        customerOrderIds,
        refreshAdminStatus,
        refreshOwnerStatus,
        refreshEarlyAccessStatus,
        claimAdmin,
        loginAdmin,
        logoutAdmin,
        claimOwner,
        loginOwner,
        logoutOwner,
        unlockWithCode,
        lockVisitorAccess,
        updateSettings,
        updateOwnerSettings,
        updateIntegrations,
        createAccessPassword,
        toggleAccessPassword,
        regenerateAccessPassword,
        updateAccessPassword,
        deleteAccessPassword,
        upsertProduct,
        deleteProduct,
        addToCart,
        updateCartQty,
        removeFromCart,
        clearCart,
        registerSubscriber,
        setSubscriberStatus,
        deleteSubscriber,
        sendCodeToSubscriber,
        sendCodeToAllEmailSubscribers,
        syncScheduleResults,
        placeOrder,
        verifyOrderPayment,
        resendCustomerReceipt,
        resendOwnerReceipt,
        updateOrderStatus,
        confirmOrder,
        cancelOrder,
        verifyManualPayment,
        rejectOrderPayment,
        updateOrderFulfillment,
        submitTransferReference,
        updateOwnerProductPreOrder,
        fetchOrderHistory,
        notifications,
        unreadNotificationsCount,
        notificationsLoading,
        refreshNotifications,
        markNotificationRead,
        markAllNotificationsRead,
        removeNotification,
        refreshOrdersAndStaffData: refreshStaffBackendData,
        refreshClubState: refreshClubBackendState,
        resetDemoCatalog,
        syncAllToD1,
      }}
    >
      {children}
    </ClubContext.Provider>
  );
}

export function useClub() {
  const ctx = useContext(ClubContext);
  if (!ctx) throw new Error('useClub must be used inside ClubProvider');
  const preview = useContext(ClubPreviewOverrideContext);
  if (!preview) return ctx;

  const fallback = createDefaultClubState();
  const mergedSettings = mergeStoreSettings(fallback.settings, preview.overrideSettings);
  return {
    ...ctx,
    canAccessStore:
      typeof preview.previewCanAccessStore === 'boolean'
        ? preview.previewCanAccessStore
        : ctx.canAccessStore,
    state: {
      ...ctx.state,
      settings: mergedSettings,
    },
  };
}

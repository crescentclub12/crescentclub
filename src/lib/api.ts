import { recordApiFailure } from './telemetry.ts';
import type {
  AssetLibraryItem,
  AssetUsageRef,
  ClubOrder,
  ClubProduct,
  EarlyAccessDeliverySchedule,
  EarlyAccessPassword,
  EarlyAccessSubscriber,
  IntegrationsConfig,
  NotificationCategory,
  OrderFulfillmentStatus,
  OrderHistoryEntry,
  OwnerNotification,
  OwnerNotificationType,
  ProductPreOrderConfig,
  PushSubscriptionInfo,
  SchedulerStateResponse,
  StoreSettings,
  TestOrderRecord,
  WebsiteEditorVersion,
} from '../types.ts';

let memoryAdminToken: string | null = null;
let memoryOwnerToken: string | null = null;
let memoryEarlyAccessToken: string | null = null;

export function setAdminToken(token: string | null) {
  memoryAdminToken = token;
}

export function getAdminToken(): string | null {
  return memoryAdminToken;
}

export function setOwnerToken(token: string | null) {
  memoryOwnerToken = token;
}

export function getOwnerToken(): string | null {
  return memoryOwnerToken;
}

export function setEarlyAccessToken(token: string | null) {
  memoryEarlyAccessToken = token;
}

export function getEarlyAccessToken(): string | null {
  return memoryEarlyAccessToken;
}

const API_BASE = (import.meta.env?.VITE_API_URL || '').replace(/\/$/, '');

async function apiFetch<T>(
  url: string,
  options: RequestInit = {},
  roleToken: 'admin' | 'owner' | 'early_access' | 'auto' = 'auto'
): Promise<{ ok: boolean; status: number; data: T }> {
  const fullUrl = url.startsWith('/') && API_BASE ? `${API_BASE}${url}` : url;
  const headers: Record<string, string> = {
    'X-Requested-With': 'crescent-client',
    ...(options.headers as Record<string, string> | undefined),
  };

  if (options.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  if (roleToken === 'owner' || roleToken === 'admin') {
    headers['X-Crescent-Role'] = roleToken;
  }

  const chosenToken =
    roleToken === 'owner'
      ? memoryOwnerToken
      : roleToken === 'admin'
      ? memoryAdminToken
      : roleToken === 'early_access'
      ? memoryEarlyAccessToken || memoryAdminToken || memoryOwnerToken
      : memoryAdminToken || memoryOwnerToken;

  if (chosenToken && !headers['Authorization']) {
    headers['Authorization'] = `Bearer ${chosenToken}`;
  }

  try {
    const res = await fetch(fullUrl, {
      ...options,
      headers,
      credentials: 'include',
    });

    let data: T;
    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      data = (await res.json().catch(() => ({}))) as T;
    } else {
      const text = await res.text().catch(() => '');
      if (!res.ok) {
        let errorMsg = `Server returned HTTP ${res.status}`;
        if (res.status === 404) {
          errorMsg = 'API route not found (HTTP 404). Cloudflare Pages Functions edge routing may need deployment.';
        } else if (res.status === 502 || res.status === 503 || res.status === 504) {
          errorMsg = `Server unreachable (HTTP ${res.status}).`;
        } else if (text && text.length < 200) {
          errorMsg = text;
        }
        data = { error: errorMsg } as unknown as T;
      } else {
        data = ({} as unknown) as T;
      }
    }

    if (!res.ok && res.status >= 400) {
      const errMsg = (data as { error?: string })?.error || `HTTP ${res.status}`;
      recordApiFailure({ url: fullUrl, status: res.status, message: errMsg });
    }
    return { ok: res.ok, status: res.status, data };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Network error';
    recordApiFailure({ url: fullUrl, status: 0, message });
    return {
      ok: false,
      status: 0,
      data: { error: message } as unknown as T,
    };
  }
}

export interface AdminStatusResponse {
  hasPassword: boolean;
  hasEmail: boolean;
  adminEmailHint: string;
  usingEnvPassword: boolean;
  authenticated: boolean;
  authenticatedEmail: string;
}

export interface OwnerStatusResponse {
  hasCredentials: boolean;
  usingEnvPassword: boolean;
  authenticated: boolean;
  authenticatedEmail: string;
}

export interface AdminIntegrationsStatusResponse {
  hasResendKey: boolean;
  resendMasked: string;
  resendFromEnv?: boolean;
  hasNardoKey: boolean;
  nardoMasked: string;
  nardoFromEnv?: boolean;
  hasNardoCheckoutUrlEnv?: boolean;
  nardoCheckoutUrlEnv?: string;
  hasD1?: boolean;
  hasR2?: boolean;
  hasSessionSecret?: boolean;
  hasAdminPassword?: boolean;
  hasOwnerPassword?: boolean;
  hasCronSecret?: boolean;
  hasVapidKeys?: boolean;
  vapidPublicKey?: string;
  smsProviderConfigured?: boolean;
  error?: string;
}

export interface ResendSendResponse {
  sent: boolean;
  id?: string;
  reason?: string;
  error?: string;
}

export interface NardoCheckoutResponse {
  configured: boolean;
  mode?: 'api_payment_link' | 'direct_url';
  linkId?: string;
  linkCode?: string;
  redirectUrl: string;
  error?: string;
}

export interface NardoVerifyResponse {
  verified: boolean;
  awaitingWebhook?: boolean;
  verificationMode?: string;
  method?: string;
  reference?: string;
  verifiedAt?: string;
  inventoryDeductedNow?: boolean;
  alreadyVerified?: boolean;
  error?: string;
}

export async function fetchAdminStatus() {
  return apiFetch<AdminStatusResponse>('/api/club/admin/status', {}, 'admin');
}

export async function claimAdminCredentials(
  email: string,
  password: string,
  confirmPassword: string
) {
  const res = await apiFetch<{ ok?: boolean; token?: string; email?: string; error?: string }>(
    '/api/club/admin/claim',
    {
      method: 'POST',
      body: JSON.stringify({ email, password, confirmPassword }),
    },
    'admin'
  );
  if (res.ok && res.data.token) {
    setAdminToken(res.data.token);
  }
  return res;
}

export async function loginAdmin(email: string, password: string) {
  const res = await apiFetch<{
    ok?: boolean;
    token?: string;
    email?: string;
    error?: string;
    needsClaim?: boolean;
  }>(
    '/api/club/admin/login',
    {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    },
    'admin'
  );
  if (res.ok && res.data.token) {
    setAdminToken(res.data.token);
  }
  return res;
}

export async function logoutAdmin() {
  const res = await apiFetch<{ ok?: boolean }>('/api/club/admin/logout', { method: 'POST' }, 'admin');
  setAdminToken(null);
  return res;
}

export async function updateAdminCredentials(
  email: string,
  newPassword: string,
  confirmPassword: string
) {
  return apiFetch<{ ok?: boolean; email?: string; error?: string }>(
    '/api/club/admin/password',
    {
      method: 'PUT',
      body: JSON.stringify({ email, newPassword, confirmPassword }),
    },
    'admin'
  );
}

export async function fetchOwnerStatus() {
  return apiFetch<OwnerStatusResponse>('/api/club/owner/status', {}, 'owner');
}

export async function claimOwnerCredentials(
  email: string,
  password: string,
  confirmPassword: string
) {
  const res = await apiFetch<{ ok?: boolean; token?: string; email?: string; error?: string }>(
    '/api/club/owner/claim',
    {
      method: 'POST',
      body: JSON.stringify({ email, password, confirmPassword }),
    },
    'owner'
  );
  if (res.ok && res.data.token) {
    setOwnerToken(res.data.token);
  }
  return res;
}

export async function loginOwner(email: string, password: string) {
  const res = await apiFetch<{
    ok?: boolean;
    token?: string;
    email?: string;
    error?: string;
    needsClaim?: boolean;
  }>(
    '/api/club/owner/login',
    {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    },
    'owner'
  );
  if (res.ok && res.data.token) {
    setOwnerToken(res.data.token);
  }
  return res;
}

export async function logoutOwner() {
  const res = await apiFetch<{ ok?: boolean }>('/api/club/owner/logout', { method: 'POST' }, 'owner');
  setOwnerToken(null);
  return res;
}

export interface OwnerSettingsPayload {
  storeOpen?: boolean;
  closedMessage?: string;
  ownerEmail?: string;
  supportEmail?: string;
  ownerSocialLinks?: import('../types.ts').OwnerSocialLinkEntry[];
  ownerNotificationPrefs?: import('../types.ts').OwnerNotificationPreferences;
  ownerPreOrderSettings?: import('../types.ts').OwnerPreOrderSettings;
}

export async function apiFetchOwnerSettings() {
  return apiFetch<{
    ok?: boolean;
    ownerSettings?: OwnerSettingsPayload;
    settings?: StoreSettings | null;
    error?: string;
  }>('/api/club/owner/settings', { method: 'GET' }, 'owner');
}

export async function apiSaveOwnerSettings(ownerSettings: OwnerSettingsPayload) {
  return apiFetch<{
    ok?: boolean;
    ownerSettings?: OwnerSettingsPayload;
    settings?: StoreSettings;
    error?: string;
  }>(
    '/api/club/owner/settings',
    {
      method: 'PUT',
      body: JSON.stringify({ ownerSettings }),
    },
    'owner'
  );
}

export interface EarlyAccessStatusResponse {
  unlocked: boolean;
  role?: string;
}

export async function fetchEarlyAccessStatus() {
  return apiFetch<EarlyAccessStatusResponse>(
    '/api/club/early-access/status',
    {},
    'early_access'
  );
}

export async function verifyEarlyAccessCode(code: string) {
  const res = await apiFetch<{ ok?: boolean; token?: string; code?: string; error?: string }>(
    '/api/club/early-access/verify',
    {
      method: 'POST',
      body: JSON.stringify({ code }),
    },
    'early_access'
  );
  if (res.ok && res.data.token) {
    setEarlyAccessToken(res.data.token);
  }
  return res;
}

export async function lockEarlyAccessSession() {
  const res = await apiFetch<{ ok?: boolean }>(
    '/api/club/early-access/lock',
    { method: 'POST' },
    'early_access'
  );
  setEarlyAccessToken(null);
  return res;
}

export async function syncAccessPasswordsToServer(
  passcodes: Array<{
    id: string;
    code: string;
    label: string;
    active: boolean;
    expiresAt?: string;
    createdAt: string;
    usageCount: number;
  }>
) {
  return apiFetch<{ ok?: boolean; count?: number; error?: string }>(
    '/api/club/admin/access-passwords',
    {
      method: 'PUT',
      body: JSON.stringify({ passcodes }),
    },
    'admin'
  );
}

export async function fetchAdminIntegrations() {
  return apiFetch<AdminIntegrationsStatusResponse>('/api/club/admin/integrations', {}, 'admin');
}

export async function saveAdminIntegrations(payload: {
  resendApiKey?: string;
  nardoMerchantKey?: string;
  clearResendKey?: boolean;
  clearNardoKey?: boolean;
  integrations?: IntegrationsConfig;
}) {
  return apiFetch<AdminIntegrationsStatusResponse & { ok?: boolean }>(
    '/api/club/admin/integrations',
    {
      method: 'PUT',
      body: JSON.stringify(payload),
    },
    'admin'
  );
}

export function uploadAdminImage(
  dataUrl: string,
  prefix = 'club',
  onProgress?: (percent: number) => void
): Promise<{ ok: boolean; status: number; data: { url?: string; error?: string; provider?: string } }> {
  const url = '/api/club/admin/upload';
  const fullUrl = API_BASE ? `${API_BASE}${url}` : url;
  const chosenToken = memoryAdminToken;

  if (typeof XMLHttpRequest === 'undefined') {
    return apiFetch<{ url?: string; error?: string; provider?: string }>(
      url,
      {
        method: 'POST',
        body: JSON.stringify({ dataUrl, prefix }),
      },
      'admin'
    );
  }

  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', fullUrl, true);
    xhr.withCredentials = true;
    xhr.setRequestHeader('Content-Type', 'application/json');
    xhr.setRequestHeader('X-Requested-With', 'crescent-client');
    xhr.setRequestHeader('X-Crescent-Role', 'admin');
    if (chosenToken) {
      xhr.setRequestHeader('Authorization', `Bearer ${chosenToken}`);
    }

    onProgress?.(5);

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        const pct = Math.min(95, Math.max(10, Math.round((event.loaded / event.total) * 95)));
        onProgress?.(pct);
      }
    };

    xhr.onload = () => {
      onProgress?.(100);
      let parsed: { url?: string; error?: string; provider?: string } = {};
      try {
        parsed = xhr.responseText ? (JSON.parse(xhr.responseText) as typeof parsed) : {};
      } catch {
        parsed = { error: `Unexpected upload response (HTTP ${xhr.status})` };
      }
      const ok = xhr.status >= 200 && xhr.status < 300;
      if (!ok) {
        recordApiFailure({
          url: fullUrl,
          status: xhr.status,
          message: parsed.error || `HTTP ${xhr.status}`,
        });
      }
      resolve({ ok, status: xhr.status, data: parsed });
    };

    xhr.onerror = () => {
      const message = 'Network error during image upload.';
      recordApiFailure({ url: fullUrl, status: 0, message });
      resolve({ ok: false, status: 0, data: { error: message } });
    };

    xhr.send(JSON.stringify({ dataUrl, prefix }));
  });
}

export async function sendResendEmail(
  payload: {
    to: string;
    from: string;
    subject: string;
    html: string;
    text?: string;
    isTest?: boolean;
    orderId?: string;
    orderNumber?: string;
    receiptTarget?: 'customer' | 'owner';
    purpose?: 'order_receipt' | 'early_access' | 'general';
  },
  roleToken: 'owner' | 'admin' | 'auto' = 'auto'
) {
  return apiFetch<ResendSendResponse>(
    '/api/club/resend/send',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    roleToken
  );
}

export async function buildNardoCheckout(payload: {
  checkoutUrl: string;
  orderNumber: string;
  amount: number;
  currency: string;
  customerName: string;
  customerEmail: string;
  phone: string;
  country: string;
  city: string;
  itemsSummary?: string;
}) {
  return apiFetch<NardoCheckoutResponse>('/api/club/nardo/checkout', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function verifyNardoPayment(
  payload: {
    orderNumber: string;
    amount?: number;
    currency?: string;
    transactionRef?: string;
    signature?: string;
  },
  roleToken: 'owner' | 'admin' | 'auto' = 'auto'
) {
  return apiFetch<NardoVerifyResponse>(
    '/api/club/nardo/verify',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    roleToken
  );
}

export interface ScheduleMutationResponse extends SchedulerStateResponse {
  ok?: boolean;
  schedule?: EarlyAccessDeliverySchedule;
  error?: string;
}

export interface UpsertSchedulePayload {
  launchName: string;
  passcode: string;
  scheduledDate: string;
  scheduledTime: string;
  timezone: string;
  enabled: boolean;
  targetMode: 'all_approved' | 'selected';
  recipients: Array<{ subscriberId: string; email: string }>;
  emailSubject: string;
  emailMessage: string;
  fromEmail: string;
  brandName: string;
  brandTagline: string;
  sendImmediately?: boolean;
  resetDeliveryResults?: boolean;
}

export async function fetchAdminSchedules() {
  return apiFetch<SchedulerStateResponse & { error?: string }>(
    '/api/club/admin/schedules',
    {},
    'admin'
  );
}

export async function updateSchedulerGlobalEnabled(globalEnabled: boolean) {
  return apiFetch<ScheduleMutationResponse>(
    '/api/club/admin/schedules/settings',
    {
      method: 'PUT',
      body: JSON.stringify({ globalEnabled }),
    },
    'admin'
  );
}

export async function createAdminSchedule(payload: UpsertSchedulePayload) {
  return apiFetch<ScheduleMutationResponse>(
    '/api/club/admin/schedules',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    'admin'
  );
}

export async function updateAdminSchedule(
  id: string,
  payload: Partial<UpsertSchedulePayload>
) {
  return apiFetch<ScheduleMutationResponse>(
    `/api/club/admin/schedules/${encodeURIComponent(id)}`,
    {
      method: 'PUT',
      body: JSON.stringify(payload),
    },
    'admin'
  );
}

export async function cancelAdminSchedule(id: string) {
  return apiFetch<ScheduleMutationResponse>(
    `/api/club/admin/schedules/${encodeURIComponent(id)}/cancel`,
    { method: 'POST' },
    'admin'
  );
}

export async function sendAdminScheduleNow(id: string) {
  return apiFetch<ScheduleMutationResponse>(
    `/api/club/admin/schedules/${encodeURIComponent(id)}/send-now`,
    { method: 'POST' },
    'admin'
  );
}

export async function retryAdminScheduleFailed(id: string) {
  return apiFetch<ScheduleMutationResponse>(
    `/api/club/admin/schedules/${encodeURIComponent(id)}/retry-failed`,
    { method: 'POST' },
    'admin'
  );
}

export async function resendAdminScheduleSelected(id: string, subscriberIds: string[]) {
  return apiFetch<ScheduleMutationResponse>(
    `/api/club/admin/schedules/${encodeURIComponent(id)}/resend`,
    {
      method: 'POST',
      body: JSON.stringify({ subscriberIds }),
    },
    'admin'
  );
}

export async function deleteAdminSchedule(id: string) {
  return apiFetch<ScheduleMutationResponse>(
    `/api/club/admin/schedules/${encodeURIComponent(id)}`,
    { method: 'DELETE' },
    'admin'
  );
}

export async function triggerAdminSchedulerTick() {
  return apiFetch<ScheduleMutationResponse & { processedCount?: number }>(
    '/api/club/scheduler/tick',
    { method: 'POST' },
    'admin'
  );
}

// =========================================================================
// REAL-TIME NOTIFICATIONS, EVENTS & TEST ORDERS API
// =========================================================================

export interface NotificationsListResponse {
  notifications: OwnerNotification[];
  unreadCount: number;
  connectedClients?: number;
  error?: string;
}

export async function fetchOwnerNotifications(
  category?: NotificationCategory,
  roleToken: 'owner' | 'admin' | 'auto' = 'auto'
) {
  const qs =
    category && category !== 'all' ? `?category=${encodeURIComponent(category)}` : '';
  return apiFetch<NotificationsListResponse>(`/api/club/notifications${qs}`, {}, roleToken);
}

export async function setNotificationRead(
  id: string,
  read = true,
  roleToken: 'owner' | 'admin' | 'auto' = 'auto'
) {
  return apiFetch<NotificationsListResponse & { ok?: boolean }>(
    `/api/club/notifications/${encodeURIComponent(id)}/read`,
    {
      method: 'POST',
      body: JSON.stringify({ read }),
    },
    roleToken
  );
}

export async function markAllOwnerNotificationsRead(
  roleToken: 'owner' | 'admin' | 'auto' = 'auto'
) {
  return apiFetch<NotificationsListResponse & { ok?: boolean }>(
    '/api/club/notifications/read-all',
    { method: 'POST' },
    roleToken
  );
}

export async function deleteOwnerNotification(
  id: string,
  roleToken: 'owner' | 'admin' | 'auto' = 'auto'
) {
  return apiFetch<NotificationsListResponse & { ok?: boolean; deletedId?: string }>(
    `/api/club/notifications/${encodeURIComponent(id)}`,
    { method: 'DELETE' },
    roleToken
  );
}

export async function clearAllTestNotifications(
  roleToken: 'owner' | 'admin' | 'auto' = 'auto'
) {
  return apiFetch<NotificationsListResponse & { ok?: boolean }>(
    '/api/club/notifications/clear-tests',
    { method: 'DELETE' },
    roleToken
  );
}

// =========================================================================
// REAL WEB PUSH (VAPID) SUBSCRIPTIONS API
// =========================================================================

export async function fetchVapidPublicKey() {
  return apiFetch<{ configured: boolean; publicKey: string; error?: string }>(
    '/api/club/push/vapid-public-key',
    { method: 'GET' }
  );
}

export async function fetchPushSubscriptions(roleToken: 'owner' | 'admin' | 'auto' = 'auto') {
  return apiFetch<{ subscriptions: PushSubscriptionInfo[]; error?: string }>(
    '/api/club/push/subscriptions',
    { method: 'GET' },
    roleToken
  );
}

export async function subscribeWebPush(
  payload: {
    endpoint: string;
    keys: { p256dh: string; auth: string };
    userAgent?: string;
  },
  roleToken: 'owner' | 'admin' | 'auto' = 'auto'
) {
  return apiFetch<{ ok?: boolean; subscription?: PushSubscriptionInfo; error?: string }>(
    '/api/club/push/subscribe',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    roleToken
  );
}

export async function unsubscribeWebPush(
  payload: { endpoint?: string; id?: string },
  roleToken: 'owner' | 'admin' | 'auto' = 'auto'
) {
  return apiFetch<{ ok?: boolean; error?: string }>(
    '/api/club/push/unsubscribe',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    roleToken
  );
}

export async function deletePushSubscription(
  id: string,
  roleToken: 'owner' | 'admin' | 'auto' = 'auto'
) {
  return apiFetch<{ ok?: boolean; deletedId?: string; error?: string }>(
    `/api/club/push/subscriptions/${encodeURIComponent(id)}`,
    { method: 'DELETE' },
    roleToken
  );
}

export async function sendTestPushNotification(
  payload?: {
    subscriptionId?: string;
    title?: string;
    body?: string;
  },
  roleToken: 'owner' | 'admin' | 'auto' = 'auto'
) {
  return apiFetch<{
    ok?: boolean;
    sentCount?: number;
    failedCount?: number;
    removedCount?: number;
    errors?: string[];
    error?: string;
  }>(
    '/api/club/push/test',
    {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    },
    roleToken
  );
}

export async function emitRealOrderEvent(payload: {
  orderId: string;
  orderNumber: string;
  customerName: string;
  total: number;
  currency: string;
  country: string;
  paymentMethod: 'nardo_pay' | 'whatsapp';
}) {
  return apiFetch<{ ok?: boolean; emitted?: boolean }>('/api/club/events/order', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function emitEarlyAccessSignupEvent(payload: {
  subscriberId: string;
  contact: string;
  type: 'email' | 'phone';
  countryName?: string;
}) {
  return apiFetch<{ ok?: boolean }>('/api/club/events/early-access', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function emitEarlyAccessApprovedEvent(
  payload: {
    subscriberId: string;
    contact: string;
  },
  roleToken: 'owner' | 'admin' | 'auto' = 'auto'
) {
  return apiFetch<{ ok?: boolean }>(
    '/api/club/events/early-access-approved',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    roleToken
  );
}

export async function emitStoreStatusEvent(
  storeOpen: boolean,
  actor: string,
  roleToken: 'owner' | 'admin' | 'auto' = 'owner'
) {
  return apiFetch<{ ok?: boolean }>(
    '/api/club/events/store-status',
    {
      method: 'POST',
      body: JSON.stringify({ storeOpen, actor }),
    },
    roleToken
  );
}

export async function emitLowStockEvent(
  payload: {
    productId: string;
    title: string;
    stock: number;
  },
  roleToken: 'owner' | 'admin' | 'auto' = 'admin'
) {
  return apiFetch<{ ok?: boolean }>(
    '/api/club/events/low-stock',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    roleToken
  );
}

export async function emitAdminTestNotification(payload: {
  type: OwnerNotificationType;
  title: string;
  description: string;
  orderId?: string;
  orderNumber?: string;
  customerLabel?: string;
  testOrderSnapshot?: ClubOrder;
}) {
  return apiFetch<{ ok?: boolean; notification?: OwnerNotification; error?: string }>(
    '/api/club/admin/test/emit',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    'admin'
  );
}

export async function fetchTestOrders() {
  return apiFetch<{ testOrders: TestOrderRecord[]; error?: string }>(
    '/api/club/admin/test-orders',
    {},
    'admin'
  );
}

export async function createTestOrder(payload: {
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
  items: ClubOrder['items'];
  subtotal: number;
  shippingFee: number;
  currency: string;
  paymentMethod: 'nardo_pay' | 'whatsapp';
}) {
  return apiFetch<{
    ok?: boolean;
    testOrder?: TestOrderRecord;
    testOrders?: TestOrderRecord[];
    error?: string;
  }>(
    '/api/club/admin/test-orders',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    'admin'
  );
}

export async function updateTestOrder(id: string, patch: Partial<TestOrderRecord>) {
  return apiFetch<{
    ok?: boolean;
    testOrder?: TestOrderRecord;
    testOrders?: TestOrderRecord[];
    error?: string;
  }>(
    `/api/club/admin/test-orders/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(patch),
    },
    'admin'
  );
}

export async function deleteTestOrder(id: string) {
  return apiFetch<{ ok?: boolean; testOrders?: TestOrderRecord[]; error?: string }>(
    `/api/club/admin/test-orders/${encodeURIComponent(id)}`,
    { method: 'DELETE' },
    'admin'
  );
}

export async function fetchClubHealth() {
  return apiFetch<{
    ok: boolean;
    serverTime: string;
    resendConfigured: boolean;
    nardoConfigured: boolean;
    sseClients: number;
  }>('/api/club/health');
}

export function subscribeOwnerEventStream(callbacks: {
  roleToken?: 'admin' | 'owner' | 'auto';
  onStatusChange: (status: 'connecting' | 'connected' | 'reconnecting' | 'disconnected') => void;
  onNotification: (notification: OwnerNotification) => void;
  onSync?: () => void;
}) {
  let closed = false;
  let retryDelay = 1500;
  let controller: AbortController | null = null;
  let retryTimer: number | null = null;

  const connect = async () => {
    if (closed) return;
    callbacks.onStatusChange('connecting');
    controller = new AbortController();

    const chosenToken =
      callbacks.roleToken === 'owner'
        ? memoryOwnerToken
        : callbacks.roleToken === 'admin'
        ? memoryAdminToken
        : memoryOwnerToken || memoryAdminToken;

    const headers: Record<string, string> = {
      Accept: 'text/event-stream',
    };
    if (callbacks.roleToken === 'owner' || callbacks.roleToken === 'admin') {
      headers['X-Crescent-Role'] = callbacks.roleToken;
    }
    if (chosenToken) {
      headers['Authorization'] = `Bearer ${chosenToken}`;
    }

    try {
      const streamUrl = API_BASE ? `${API_BASE}/api/club/events/stream` : '/api/club/events/stream';
      const response = await fetch(streamUrl, {
        headers,
        credentials: 'include',
        signal: controller.signal,
      });

      if (!response.ok || !response.body) {
        throw new Error(`Stream status ${response.status}`);
      }

      callbacks.onStatusChange('connected');
      retryDelay = 1500;

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (!closed) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const blocks = buffer.split('\n\n');
        buffer = blocks.pop() || '';

        for (const block of blocks) {
          const lines = block.split('\n');
          let eventName = 'message';
          const dataLines: string[] = [];
          for (const line of lines) {
            if (line.startsWith('event:')) {
              eventName = line.slice(6).trim();
            } else if (line.startsWith('data:')) {
              dataLines.push(line.slice(5).trim());
            }
          }
          if (dataLines.length === 0) continue;
          const rawJson = dataLines.join('\n');
          if (eventName === 'notification:new') {
            try {
              const notif = JSON.parse(rawJson) as OwnerNotification;
              callbacks.onNotification(notif);
            } catch {
              // ignore malformed payload
            }
          } else if (eventName === 'notification:sync' || eventName === 'connected') {
            callbacks.onSync?.();
          }
        }
      }

      if (!closed) {
        callbacks.onStatusChange('reconnecting');
        retryTimer = window.setTimeout(connect, retryDelay);
        retryDelay = Math.min(12_000, retryDelay * 1.5);
      }
    } catch {
      if (closed) {
        callbacks.onStatusChange('disconnected');
        return;
      }
      callbacks.onStatusChange('reconnecting');
      retryTimer = window.setTimeout(connect, retryDelay);
      retryDelay = Math.min(12_000, retryDelay * 1.5);
    }
  };

  void connect();

  return {
    reconnectNow: () => {
      if (retryTimer) window.clearTimeout(retryTimer);
      controller?.abort();
      if (!closed) void connect();
    },
    close: () => {
      closed = true;
      if (retryTimer) window.clearTimeout(retryTimer);
      controller?.abort();
      callbacks.onStatusChange('disconnected');
    },
  };
}

// =========================================================================
// CLOUDFLARE D1 CENTRAL DATABASE INTEGRATION CLIENT
// =========================================================================

export interface PublicClubStateResponse {
  ok: boolean;
  source?: 'cloudflare_d1' | 'edge_stateless' | 'server_json' | 'server_json_empty';
  hasD1?: boolean;
  initialized?: boolean;
  locked?: boolean;
  storeOpen?: boolean;
  productsRedacted?: boolean;
  settings?: StoreSettings | null;
  integrations?: IntegrationsConfig | null;
  products?: ClubProduct[];
  accessPasswords?: EarlyAccessPassword[];
  error?: string;
}

export async function fetchPublicClubState(
  roleToken: 'admin' | 'owner' | 'early_access' | 'auto' = 'auto'
): Promise<{
  ok: boolean;
  data: PublicClubStateResponse;
}> {
  return apiFetch<PublicClubStateResponse>('/api/club/state', { method: 'GET' }, roleToken);
}

export async function syncClubStateToBackend(state: {
  settings?: StoreSettings;
  integrations?: IntegrationsConfig;
  products?: ClubProduct[];
  accessPasswords?: EarlyAccessPassword[];
  subscribers?: EarlyAccessSubscriber[];
  orders?: ClubOrder[];
}): Promise<{ ok: boolean; data: { ok: boolean; message?: string; syncedProductsCount?: number; error?: string } }> {
  return apiFetch(
    '/api/club/admin/sync-state',
    {
      method: 'POST',
      body: JSON.stringify(state),
    },
    'admin'
  );
}

export async function apiSaveSettings(settings: StoreSettings): Promise<{
  ok: boolean;
  data: { ok?: boolean; settings?: StoreSettings; error?: string };
}> {
  return apiFetch(
    '/api/club/admin/settings',
    {
      method: 'PUT',
      body: JSON.stringify({ settings }),
    },
    'admin'
  );
}

export async function apiSaveIntegrationsConfig(integrations: IntegrationsConfig): Promise<{
  ok: boolean;
  data: { ok?: boolean; error?: string };
}> {
  return apiFetch(
    '/api/club/admin/integrations',
    {
      method: 'PUT',
      body: JSON.stringify({ integrations }),
    },
    'admin'
  );
}

export async function apiSaveProducts(products: ClubProduct[]): Promise<{
  ok: boolean;
  data: { ok: boolean; savedCount?: number; error?: string };
}> {
  return apiFetch(
    '/api/club/admin/products',
    {
      method: 'PUT',
      body: JSON.stringify({ products }),
    },
    'admin'
  );
}

export async function apiUpsertSingleProduct(product: ClubProduct): Promise<{
  ok: boolean;
  data: { ok: boolean; savedCount?: number; error?: string };
}> {
  return apiFetch(
    '/api/club/admin/products',
    {
      method: 'POST',
      body: JSON.stringify({ product }),
    },
    'admin'
  );
}

export async function apiDeleteProduct(id: string): Promise<{
  ok: boolean;
  status: number;
  data: { ok: boolean; deletedId?: string; error?: string };
}> {
  return apiFetch(
    `/api/club/admin/products/${encodeURIComponent(id)}`,
    {
      method: 'DELETE',
    },
    'admin'
  );
}

export async function apiPlaceOrder(order: ClubOrder): Promise<{
  ok: boolean;
  status: number;
  data: { ok: boolean; id?: string; orderNumber?: string; order?: ClubOrder | null; error?: string };
}> {
  return apiFetch('/api/club/orders', {
    method: 'POST',
    body: JSON.stringify(order),
  }, 'auto');
}

export async function apiFetchOrders(
  roleToken: 'owner' | 'admin' | 'auto' = 'auto'
): Promise<{
  ok: boolean;
  data: { orders?: ClubOrder[]; error?: string };
}> {
  return apiFetch('/api/club/admin/orders', { method: 'GET' }, roleToken);
}

export async function apiUpdateOrderStatus(
  id: string,
  status: ClubOrder['status'],
  reason?: string,
  roleToken: 'owner' | 'admin' | 'auto' = 'auto'
): Promise<{
  ok: boolean;
  data: { ok?: boolean; order?: ClubOrder | null; inventoryRestoredNow?: boolean; error?: string };
}> {
  return apiFetch(
    `/api/club/admin/orders/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ status, ...(reason ? { reason } : {}) }),
    },
    roleToken
  );
}

export async function apiConfirmOrder(
  id: string,
  roleToken: 'owner' | 'admin' | 'auto' = 'auto'
): Promise<{
  ok: boolean;
  data: { ok?: boolean; order?: ClubOrder | null; error?: string };
}> {
  return apiFetch(
    `/api/club/admin/orders/${encodeURIComponent(id)}/confirm`,
    {
      method: 'POST',
    },
    roleToken
  );
}

export async function apiCancelOrder(
  id: string,
  reason?: string,
  roleToken: 'owner' | 'admin' | 'auto' = 'auto'
): Promise<{
  ok: boolean;
  data: {
    ok?: boolean;
    order?: ClubOrder | null;
    inventoryRestoredNow?: boolean;
    alreadyCancelled?: boolean;
    error?: string;
  };
}> {
  return apiFetch(
    `/api/club/admin/orders/${encodeURIComponent(id)}/cancel`,
    {
      method: 'POST',
      body: JSON.stringify({ reason: reason || '' }),
    },
    roleToken
  );
}

export async function apiFetchOrderHistory(
  id: string,
  roleToken: 'owner' | 'admin' | 'auto' = 'auto'
): Promise<{
  ok: boolean;
  data: { history?: OrderHistoryEntry[]; error?: string };
}> {
  return apiFetch(
    `/api/club/admin/orders/${encodeURIComponent(id)}/history`,
    {
      method: 'GET',
    },
    roleToken
  );
}

export async function apiVerifyManualPayment(
  id: string,
  opts?: { transferReference?: string; note?: string },
  roleToken: 'owner' | 'admin' | 'auto' = 'auto'
): Promise<{
  ok: boolean;
  data: { ok?: boolean; order?: ClubOrder | null; alreadyVerified?: boolean; error?: string };
}> {
  return apiFetch(
    `/api/club/admin/orders/${encodeURIComponent(id)}/verify-manual-payment`,
    {
      method: 'POST',
      body: JSON.stringify(opts || {}),
    },
    roleToken
  );
}

export async function apiRejectPayment(
  id: string,
  reason?: string,
  roleToken: 'owner' | 'admin' | 'auto' = 'auto'
): Promise<{
  ok: boolean;
  data: { ok?: boolean; order?: ClubOrder | null; capacityReleased?: boolean; error?: string };
}> {
  return apiFetch(
    `/api/club/admin/orders/${encodeURIComponent(id)}/reject-payment`,
    {
      method: 'POST',
      body: JSON.stringify({ reason: reason || 'Bank transfer could not be verified.' }),
    },
    roleToken
  );
}

export async function apiSubmitTransferReference(
  orderNumber: string,
  transferReference: string,
  phone?: string
): Promise<{
  ok: boolean;
  data: { ok?: boolean; order?: ClubOrder | null; error?: string };
}> {
  return apiFetch(
    `/api/club/orders/${encodeURIComponent(orderNumber)}/transfer-reference`,
    {
      method: 'POST',
      body: JSON.stringify({ transferReference, phone }),
    },
    'auto'
  );
}

export async function apiUpdateOrderFulfillment(
  id: string,
  fulfillmentStatus: OrderFulfillmentStatus,
  roleToken: 'owner' | 'admin' | 'auto' = 'auto'
): Promise<{
  ok: boolean;
  data: { ok?: boolean; order?: ClubOrder | null; error?: string };
}> {
  return apiFetch(
    `/api/club/admin/orders/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ fulfillmentStatus }),
    },
    roleToken
  );
}

export async function apiUpdateOwnerProductPreOrder(
  id: string,
  preOrder: ProductPreOrderConfig
): Promise<{
  ok: boolean;
  data: { ok?: boolean; product?: ClubProduct | null; error?: string };
}> {
  return apiFetch(
    `/api/club/owner/products/${encodeURIComponent(id)}/preorder`,
    {
      method: 'PUT',
      body: JSON.stringify({ preOrder }),
    },
    'owner'
  );
}

export async function apiRegisterSubscriber(subscriber: {
  id?: string;
  contact: string;
  type?: 'email' | 'phone';
  countryCode?: string;
  countryName?: string;
  dialCode?: string;
}): Promise<{ ok: boolean; data: { ok: boolean; error?: string } }> {
  return apiFetch('/api/club/early-access/register', {
    method: 'POST',
    body: JSON.stringify(subscriber),
  }, 'auto');
}

export async function apiFetchSubscribers(
  roleToken: 'owner' | 'admin' | 'auto' = 'auto'
): Promise<{
  ok: boolean;
  data: { subscribers?: EarlyAccessSubscriber[]; error?: string };
}> {
  return apiFetch('/api/club/admin/subscribers', { method: 'GET' }, roleToken);
}

export async function apiUpdateSubscriberStatus(
  id: string,
  patch: Partial<Pick<EarlyAccessSubscriber, 'status' | 'codeSent' | 'sentCode' | 'emailStatus' | 'resendMessage'>>,
  roleToken: 'owner' | 'admin' | 'auto' = 'auto'
): Promise<{ ok: boolean; data: { ok?: boolean; id?: string; error?: string } }> {
  return apiFetch(
    `/api/club/admin/subscribers/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(patch),
    },
    roleToken
  );
}

export async function apiDeleteSubscriber(
  id: string,
  roleToken: 'owner' | 'admin' | 'auto' = 'auto'
): Promise<{
  ok: boolean;
  data: { ok?: boolean; deletedId?: string; error?: string };
}> {
  return apiFetch(
    `/api/club/admin/subscribers/${encodeURIComponent(id)}`,
    {
      method: 'DELETE',
    },
    roleToken
  );
}

// =========================================================================
// WEBSITE EDITOR (DRAFT / PUBLISH / VERSION HISTORY) & R2 ASSET LIBRARY API
// =========================================================================

export interface WebsiteEditorStateResponse {
  ok?: boolean;
  publishedSettings?: Partial<StoreSettings> | null;
  draftSettings?: Partial<StoreSettings> | null;
  hasDraft?: boolean;
  updatedAt?: string | null;
  updatedBy?: string | null;
  versions?: WebsiteEditorVersion[];
  error?: string;
}

export async function fetchWebsiteEditorState() {
  return apiFetch<WebsiteEditorStateResponse>(
    '/api/club/admin/website-editor',
    { method: 'GET' },
    'admin'
  );
}

export async function saveWebsiteEditorDraft(settings: Partial<StoreSettings>) {
  return apiFetch<{
    ok?: boolean;
    draftSettings?: Partial<StoreSettings>;
    updatedAt?: string;
    updatedBy?: string;
    error?: string;
  }>(
    '/api/club/admin/website-editor/draft',
    {
      method: 'PUT',
      body: JSON.stringify({ settings }),
    },
    'admin'
  );
}

export async function discardWebsiteEditorDraft() {
  return apiFetch<{ ok?: boolean; discarded?: boolean; error?: string }>(
    '/api/club/admin/website-editor/draft',
    { method: 'DELETE' },
    'admin'
  );
}

export async function publishWebsiteEditorChanges(
  settings: Partial<StoreSettings>,
  note?: string
) {
  return apiFetch<{
    ok?: boolean;
    settings?: StoreSettings;
    version?: WebsiteEditorVersion;
    versions?: WebsiteEditorVersion[];
    error?: string;
  }>(
    '/api/club/admin/website-editor/publish',
    {
      method: 'POST',
      body: JSON.stringify({ settings, note }),
    },
    'admin'
  );
}

export async function restoreWebsiteEditorVersion(
  versionId: string,
  mode: 'publish' | 'draft' = 'publish'
) {
  return apiFetch<{
    ok?: boolean;
    mode?: 'publish' | 'draft';
    settings?: StoreSettings;
    draftSettings?: Partial<StoreSettings>;
    version?: WebsiteEditorVersion;
    versions?: WebsiteEditorVersion[];
    restoredFromVersion?: number;
    error?: string;
  }>(
    `/api/club/admin/website-editor/restore/${encodeURIComponent(versionId)}`,
    {
      method: 'POST',
      body: JSON.stringify({ mode }),
    },
    'admin'
  );
}

export async function fetchAdminAssets() {
  return apiFetch<{
    ok?: boolean;
    provider?: 'r2' | 'local' | 'none';
    assets?: AssetLibraryItem[];
    error?: string;
  }>('/api/club/admin/assets', { method: 'GET' }, 'admin');
}

export async function deleteAdminAsset(filename: string, force = false) {
  const qs = force ? '?force=true' : '';
  return apiFetch<{
    ok?: boolean;
    deletedFilename?: string;
    inUse?: boolean;
    usageRefs?: AssetUsageRef[];
    forced?: boolean;
    error?: string;
  }>(
    `/api/club/admin/assets/${encodeURIComponent(filename)}${qs}`,
    { method: 'DELETE' },
    'admin'
  );
}

// ---------------- Customer accounts ----------------
export interface CustomerProfile {
  email: string;
  name: string;
}
type CustomerResponse = { ok?: boolean; customer?: CustomerProfile | null; error?: string };

export async function apiCustomerMe() {
  return apiFetch<CustomerResponse>('/api/club/customer/me', { method: 'GET' }, 'early_access');
}
export async function apiCustomerLogin(email: string, password: string) {
  return apiFetch<CustomerResponse>(
    '/api/club/customer/login',
    { method: 'POST', body: JSON.stringify({ email, password }) },
    'early_access'
  );
}
export async function apiCustomerSignup(email: string, password: string, name: string) {
  return apiFetch<CustomerResponse>(
    '/api/club/customer/signup',
    { method: 'POST', body: JSON.stringify({ email, password, name }) },
    'early_access'
  );
}
export async function apiCustomerLogout() {
  return apiFetch<CustomerResponse>('/api/club/customer/logout', { method: 'POST' }, 'early_access');
}

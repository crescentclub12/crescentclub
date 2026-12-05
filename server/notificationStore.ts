import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type express from 'express';
import type {
  ClubOrder,
  NotificationCategory,
  OrderHistoryEntry,
  OwnerNotification,
  OwnerNotificationType,
  OwnerSectionTarget,
  PushSubscriptionInfo,
  TestOrderRecord,
} from '../src/types.ts';
import { sendWebPushNotification } from './webPush.ts';

const DATA_DIR = path.resolve(process.env.CLUB_DATA_DIR || path.join(process.cwd(), '.data'));
const NOTIFICATIONS_FILE = path.join(DATA_DIR, 'owner-notifications.json');
const TEST_ORDERS_FILE = path.join(DATA_DIR, 'test-orders.json');
const ORDER_HISTORY_FILE = path.join(DATA_DIR, 'order-history.json');
const PUSH_SUBSCRIPTIONS_FILE = path.join(DATA_DIR, 'push-subscriptions.json');

export interface StoredNotification extends OwnerNotification {
  readByOwner?: boolean;
  readByAdmin?: boolean;
}

export interface StoredPushSubscription extends PushSubscriptionInfo {
  p256dh: string;
  auth: string;
}

interface NotificationsStoreData {
  notifications: StoredNotification[];
  dedupeKeys: string[];
}

const sseClients = new Set<express.Response>();

function ensureDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function atomicWrite(file: string, data: unknown) {
  ensureDir();
  const tmp = `${file}.${process.pid}.${Date.now()}.${crypto.randomBytes(2).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

export function loadNotificationsStore(): NotificationsStoreData {
  ensureDir();
  if (!fs.existsSync(NOTIFICATIONS_FILE)) {
    const empty: NotificationsStoreData = { notifications: [], dedupeKeys: [] };
    atomicWrite(NOTIFICATIONS_FILE, empty);
    return empty;
  }
  try {
    const raw = fs.readFileSync(NOTIFICATIONS_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<NotificationsStoreData>;
    return {
      notifications: Array.isArray(parsed.notifications) ? parsed.notifications : [],
      dedupeKeys: Array.isArray(parsed.dedupeKeys) ? parsed.dedupeKeys : [],
    };
  } catch {
    return { notifications: [], dedupeKeys: [] };
  }
}

export function saveNotificationsStore(data: NotificationsStoreData) {
  atomicWrite(NOTIFICATIONS_FILE, {
    notifications: data.notifications.slice(0, 250),
    dedupeKeys: data.dedupeKeys.slice(-400),
  });
}

export function registerSseClient(res: express.Response) {
  sseClients.add(res);
}

export function unregisterSseClient(res: express.Response) {
  sseClients.delete(res);
}

export function getSseClientCount(): number {
  return sseClients.size;
}

export function broadcastSseEvent(eventName: string, payload: unknown) {
  const frame = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(frame);
    } catch {
      sseClients.delete(client);
    }
  }
}

export interface EmitNotificationInput {
  type: OwnerNotificationType;
  category?: NotificationCategory | string;
  title: string;
  description: string;
  isTest?: boolean;
  targetRole?: 'both' | 'owner' | 'admin';
  orderId?: string;
  orderNumber?: string;
  subscriberId?: string;
  customerLabel?: string;
  targetSection?: OwnerSectionTarget;
  dedupeKey?: string;
  metadata?: Record<string, unknown>;
  testOrderSnapshot?: ClubOrder;
}

export function resolveNotificationCategory(
  type: OwnerNotificationType | string,
  explicit?: string
): NotificationCategory {
  if (
    explicit === 'orders' ||
    explicit === 'early_access' ||
    explicit === 'payments' ||
    explicit === 'email_errors' ||
    explicit === 'cancellations'
  ) {
    return explicit;
  }
  switch (type) {
    case 'order_cancelled':
      return 'cancellations';
    case 'payment_verified':
    case 'payment_failed':
    case 'payment_submitted':
    case 'payment_rejected':
      return 'payments';
    case 'email_failed':
    case 'early_access_email_failed':
      return 'email_errors';
    case 'early_access_request':
    case 'early_access_approved':
    case 'early_access_email_sent':
    case 'schedule_completed':
      return 'early_access';
    case 'preorder_new':
    case 'order_new':
    case 'order_confirmed':
    case 'order_email_sent':
    case 'low_stock':
    case 'store_status':
    case 'system_error':
    default:
      return 'orders';
  }
}

function defaultTargetSection(type: OwnerNotificationType): OwnerSectionTarget {
  switch (type) {
    case 'preorder_new':
      return 'preorders';
    case 'order_new':
    case 'order_confirmed':
    case 'order_cancelled':
    case 'order_email_sent':
    case 'payment_verified':
    case 'payment_failed':
    case 'payment_submitted':
    case 'payment_rejected':
      return 'orders';
    case 'early_access_request':
    case 'early_access_approved':
    case 'early_access_email_sent':
    case 'early_access_email_failed':
    case 'schedule_completed':
      return 'early_access';
    case 'low_stock':
      return 'products';
    case 'email_failed':
    case 'store_status':
    case 'system_error':
    default:
      return 'overview';
  }
}

function mapNotificationForRole(
  n: StoredNotification,
  role: 'owner' | 'admin'
): OwnerNotification {
  const read =
    role === 'owner'
      ? n.readByOwner !== undefined
        ? Boolean(n.readByOwner)
        : Boolean(n.read)
      : n.readByAdmin !== undefined
      ? Boolean(n.readByAdmin)
      : Boolean(n.read);
  return {
    id: n.id,
    type: n.type,
    category: resolveNotificationCategory(n.type, n.category),
    title: n.title,
    description: n.description,
    createdAt: n.createdAt,
    read,
    isTest: Boolean(n.isTest),
    targetRole: n.targetRole || 'both',
    orderId: n.orderId,
    orderNumber: n.orderNumber,
    subscriberId: n.subscriberId,
    customerLabel: n.customerLabel,
    targetSection: n.targetSection,
    metadata: n.metadata,
    testOrderSnapshot: n.testOrderSnapshot,
  };
}

export function listNotificationsForRole(
  role: 'owner' | 'admin',
  category?: string | null
): OwnerNotification[] {
  const store = loadNotificationsStore();
  const scoped = store.notifications
    .filter((n) => !n.targetRole || n.targetRole === 'both' || n.targetRole === role)
    .map((n) => mapNotificationForRole(n, role));
  if (!category || category === 'all') {
    return scoped;
  }
  return scoped.filter((n) => n.category === category);
}

// =========================================================================
// WEB PUSH SUBSCRIPTIONS STORAGE (.data/push-subscriptions.json)
// =========================================================================
export function loadPushSubscriptions(): StoredPushSubscription[] {
  ensureDir();
  if (!fs.existsSync(PUSH_SUBSCRIPTIONS_FILE)) {
    atomicWrite(PUSH_SUBSCRIPTIONS_FILE, []);
    return [];
  }
  try {
    const raw = fs.readFileSync(PUSH_SUBSCRIPTIONS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as StoredPushSubscription[]) : [];
  } catch {
    return [];
  }
}

export function savePushSubscriptions(subs: StoredPushSubscription[]) {
  atomicWrite(PUSH_SUBSCRIPTIONS_FILE, subs.slice(0, 100));
}

export function listPushSubscriptionsForStaff(role: 'owner' | 'admin'): PushSubscriptionInfo[] {
  return loadPushSubscriptions()
    .filter((s) => s.role === role)
    .map(({ p256dh: _p, auth: _a, ...rest }) => rest);
}

export function upsertPushSubscription(input: {
  role: 'owner' | 'admin';
  userEmail: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent?: string;
}): StoredPushSubscription {
  const now = new Date().toISOString();
  const subs = loadPushSubscriptions();
  const existingIdx = subs.findIndex((s) => s.endpoint === input.endpoint);
  if (existingIdx !== -1) {
    subs[existingIdx] = {
      ...subs[existingIdx],
      role: input.role,
      userEmail: input.userEmail,
      p256dh: input.p256dh,
      auth: input.auth,
      userAgent: input.userAgent,
      enabled: true,
      lastError: undefined,
      updatedAt: now,
    };
    savePushSubscriptions(subs);
    return subs[existingIdx];
  }
  const created: StoredPushSubscription = {
    id: `push-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    role: input.role,
    userEmail: input.userEmail,
    endpoint: input.endpoint,
    p256dh: input.p256dh,
    auth: input.auth,
    userAgent: input.userAgent,
    enabled: true,
    createdAt: now,
    updatedAt: now,
  };
  savePushSubscriptions([created, ...subs]);
  return created;
}

export function removePushSubscriptionByEndpoint(endpoint: string) {
  const next = loadPushSubscriptions().filter((s) => s.endpoint !== endpoint);
  savePushSubscriptions(next);
}

export function removePushSubscriptionById(id: string, role?: 'owner' | 'admin') {
  const next = loadPushSubscriptions().filter((s) => {
    if (s.id !== id) return true;
    if (role && s.role !== role) return true;
    return false;
  });
  savePushSubscriptions(next);
}

export async function dispatchLocalWebPush(
  targetRole: 'both' | 'owner' | 'admin',
  payload: {
    title: string;
    body: string;
    url?: string;
    tag?: string;
    badgeCount?: number;
    notificationId?: string;
    orderNumber?: string;
    type?: string;
  },
  specificSubId?: string
): Promise<{ sentCount: number; failedCount: number; removedCount: number; errors: string[] }> {
  const publicKey = (process.env.VAPID_PUBLIC_KEY || '').trim();
  const privateKey = (process.env.VAPID_PRIVATE_KEY || '').trim();
  const subject = (process.env.VAPID_SUBJECT || 'mailto:crescentclub012@gmail.com').trim();
  if (!publicKey || !privateKey) {
    return {
      sentCount: 0,
      failedCount: 0,
      removedCount: 0,
      errors: ['VAPID keys not configured.'],
    };
  }

  let subs = loadPushSubscriptions().filter((s) => s.enabled);
  if (specificSubId) {
    subs = subs.filter((s) => s.id === specificSubId);
  } else if (targetRole !== 'both') {
    subs = subs.filter((s) => s.role === targetRole);
  }
  if (subs.length === 0) {
    return { sentCount: 0, failedCount: 0, removedCount: 0, errors: [] };
  }

  let sentCount = 0;
  let failedCount = 0;
  let removedCount = 0;
  const errors: string[] = [];
  const allSubs = loadPushSubscriptions();
  const now = new Date().toISOString();

  for (const sub of subs) {
    const res = await sendWebPushNotification(
      { endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth },
      payload,
      { publicKey, privateKey, subject }
    );
    const idx = allSubs.findIndex((item) => item.id === sub.id);
    if (res.ok) {
      sentCount += 1;
      if (idx !== -1) {
        allSubs[idx] = { ...allSubs[idx], lastSentAt: now, lastError: undefined, updatedAt: now };
      }
    } else if (res.expired) {
      removedCount += 1;
      if (idx !== -1) {
        allSubs.splice(idx, 1);
      }
    } else {
      failedCount += 1;
      if (res.error) errors.push(res.error);
      if (idx !== -1) {
        allSubs[idx] = { ...allSubs[idx], lastError: res.error || 'Push failed', updatedAt: now };
      }
    }
  }
  savePushSubscriptions(allSubs);
  return { sentCount, failedCount, removedCount, errors };
}

export function emitOwnerNotification(input: EmitNotificationInput): OwnerNotification | null {
  const store = loadNotificationsStore();

  if (input.dedupeKey && store.dedupeKeys.includes(input.dedupeKey)) {
    return null;
  }

  const isTest = Boolean(input.isTest);
  const rawTitle = input.title.trim();
  const title = isTest && !rawTitle.startsWith('[TEST]') ? `[TEST] ${rawTitle}` : rawTitle;
  const category = resolveNotificationCategory(input.type, input.category);
  const targetRole = input.targetRole || 'both';
  const targetSection = input.targetSection || defaultTargetSection(input.type);

  const notification: StoredNotification = {
    id: `notif-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    type: input.type,
    category,
    title,
    description: input.description.trim(),
    createdAt: new Date().toISOString(),
    read: false,
    readByOwner: false,
    readByAdmin: false,
    isTest,
    targetRole,
    orderId: input.orderId,
    orderNumber: input.orderNumber,
    subscriberId: input.subscriberId,
    customerLabel: input.customerLabel,
    targetSection,
    metadata: input.metadata,
    testOrderSnapshot: input.testOrderSnapshot,
  };

  store.notifications = [notification, ...store.notifications].slice(0, 250);
  if (input.dedupeKey) {
    store.dedupeKeys = [...store.dedupeKeys, input.dedupeKey].slice(-400);
  }
  saveNotificationsStore(store);

  broadcastSseEvent('notification:new', notification);

  if (!isTest) {
    const buildRolePushUrl = (r: 'owner' | 'admin') => {
      const baseRoute = r === 'owner' ? '/owner' : '/admin';
      return notification.orderNumber
        ? `${baseRoute}?tab=orders&order=${encodeURIComponent(notification.orderNumber)}`
        : `${baseRoute}?tab=${encodeURIComponent(targetSection)}`;
    };

    const dispatchForRole = (r: 'owner' | 'admin') => {
      const unreadCount = store.notifications.filter((n) =>
        r === 'owner' ? !n.readByOwner : !n.readByAdmin
      ).length;
      void dispatchLocalWebPush(r, {
        title,
        body: notification.description,
        url: buildRolePushUrl(r),
        tag: notification.orderNumber ? `cc-${notification.orderNumber}` : notification.type,
        badgeCount: unreadCount,
        notificationId: notification.id,
        orderNumber: notification.orderNumber,
        type: notification.type,
      }).catch(() => {});
    };

    if (targetRole === 'both') {
      dispatchForRole('owner');
      dispatchForRole('admin');
    } else {
      dispatchForRole(targetRole);
    }
  }

  return mapNotificationForRole(notification, 'owner');
}

export function markNotificationRead(
  id: string,
  read: boolean,
  role: 'owner' | 'admin' = 'owner'
): OwnerNotification[] {
  const store = loadNotificationsStore();
  store.notifications = store.notifications.map((n) => {
    if (n.id !== id) return n;
    if (role === 'owner') {
      return { ...n, read, readByOwner: read };
    }
    return { ...n, readByAdmin: read };
  });
  saveNotificationsStore(store);
  const mapped = listNotificationsForRole(role);
  broadcastSseEvent('notification:sync', {
    unreadCount: mapped.filter((n) => !n.read).length,
  });
  return mapped;
}

export function markAllNotificationsRead(role: 'owner' | 'admin' = 'owner'): OwnerNotification[] {
  const store = loadNotificationsStore();
  store.notifications = store.notifications.map((n) =>
    role === 'owner' ? { ...n, read: true, readByOwner: true } : { ...n, readByAdmin: true }
  );
  saveNotificationsStore(store);
  broadcastSseEvent('notification:sync', { unreadCount: 0 });
  return listNotificationsForRole(role);
}

export function deleteNotificationById(
  id: string,
  role: 'owner' | 'admin' = 'owner'
): OwnerNotification[] {
  const store = loadNotificationsStore();
  store.notifications = store.notifications.filter((n) => n.id !== id);
  saveNotificationsStore(store);
  const mapped = listNotificationsForRole(role);
  broadcastSseEvent('notification:sync', {
    unreadCount: mapped.filter((n) => !n.read).length,
  });
  return mapped;
}

export function clearTestNotifications(role: 'owner' | 'admin' = 'owner'): OwnerNotification[] {
  const store = loadNotificationsStore();
  store.notifications = store.notifications.filter((n) => !n.isTest);
  saveNotificationsStore(store);
  const mapped = listNotificationsForRole(role);
  broadcastSseEvent('notification:sync', {
    unreadCount: mapped.filter((n) => !n.read).length,
  });
  return mapped;
}

// =========================================================================
// ORDER AUDIT HISTORY (.data/order-history.json)
// =========================================================================
export function loadAllOrderHistory(): OrderHistoryEntry[] {
  ensureDir();
  if (!fs.existsSync(ORDER_HISTORY_FILE)) {
    atomicWrite(ORDER_HISTORY_FILE, []);
    return [];
  }
  try {
    const raw = fs.readFileSync(ORDER_HISTORY_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OrderHistoryEntry[]) : [];
  } catch {
    return [];
  }
}

export function appendOrderHistory(input: {
  orderId: string;
  orderNumber: string;
  eventType: string;
  actorRole: string;
  actorEmail?: string;
  details: string;
  metadata?: Record<string, unknown>;
}): OrderHistoryEntry {
  const entries = loadAllOrderHistory();
  const record: OrderHistoryEntry = {
    id: `hist-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    orderId: input.orderId,
    orderNumber: input.orderNumber,
    eventType: input.eventType,
    actorRole: input.actorRole,
    actorEmail: input.actorEmail,
    details: input.details,
    metadata: input.metadata,
    createdAt: new Date().toISOString(),
  };
  atomicWrite(ORDER_HISTORY_FILE, [record, ...entries].slice(0, 1000));
  return record;
}

export function getOrderHistory(orderIdOrNumber: string): OrderHistoryEntry[] {
  const key = orderIdOrNumber.trim();
  return loadAllOrderHistory().filter(
    (entry) => entry.orderId === key || entry.orderNumber === key
  );
}

// =========================================================================
// SEPARATE TEST ORDERS STORAGE (Never mixed with real customer orders)
// =========================================================================
export function loadTestOrders(): TestOrderRecord[] {
  ensureDir();
  if (!fs.existsSync(TEST_ORDERS_FILE)) {
    atomicWrite(TEST_ORDERS_FILE, []);
    return [];
  }
  try {
    const raw = fs.readFileSync(TEST_ORDERS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as TestOrderRecord[]) : [];
  } catch {
    return [];
  }
}

export function saveTestOrders(orders: TestOrderRecord[]) {
  atomicWrite(TEST_ORDERS_FILE, orders.slice(0, 100));
}

export function createTestOrderRecord(input: {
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
}): TestOrderRecord {
  const existing = loadTestOrders();
  const order: TestOrderRecord = {
    id: `test-ord-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    orderNumber: `TEST-CC-${Math.floor(100000 + Math.random() * 900000)}`,
    customerName: input.customerName.trim() || 'Test VIP Customer',
    customerEmail: input.customerEmail.trim(),
    phone: input.phone.trim() || '+212600000000',
    country: input.country.trim() || 'Morocco',
    countryCode: input.countryCode || 'MA',
    dialCode: input.dialCode || '+212',
    city: input.city.trim() || 'Casablanca',
    stateRegion: input.stateRegion.trim() || 'Casablanca-Settat',
    postalCode: input.postalCode.trim() || '20000',
    address: input.address.trim() || 'Test Boulevard 101 (TEST ORDER)',
    items: input.items,
    subtotal: Number(input.subtotal) || 0,
    shippingFee: Number(input.shippingFee) || 0,
    discountAmount: 0,
    total: (Number(input.subtotal) || 0) + (Number(input.shippingFee) || 0),
    currency: input.currency || 'MAD',
    paymentMethod: input.paymentMethod,
    paymentStatus: input.paymentMethod === 'nardo_pay' ? 'pending_verification' : 'whatsapp_order',
    customerReceiptStatus: 'not_sent',
    ownerReceiptStatus: 'not_sent',
    status: 'pending',
    createdAt: new Date().toISOString(),
    isTest: true,
  };
  saveTestOrders([order, ...existing]);
  return order;
}

export function updateTestOrderRecord(
  id: string,
  patch: Partial<TestOrderRecord>
): TestOrderRecord | null {
  const existing = loadTestOrders();
  const idx = existing.findIndex((o) => o.id === id);
  if (idx === -1) return null;
  const updated: TestOrderRecord = {
    ...existing[idx],
    ...patch,
    id: existing[idx].id,
    orderNumber: existing[idx].orderNumber,
    isTest: true,
  };
  existing[idx] = updated;
  saveTestOrders(existing);
  return updated;
}

export function deleteTestOrderRecord(id: string): TestOrderRecord[] {
  const next = loadTestOrders().filter((o) => o.id !== id);
  saveTestOrders(next);
  return next;
}

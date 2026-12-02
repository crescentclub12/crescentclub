import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type express from 'express';
import type {
  ClubOrder,
  OwnerNotification,
  OwnerNotificationType,
  OwnerSectionTarget,
  TestOrderRecord,
} from '../src/types.ts';

const DATA_DIR = path.resolve(process.env.CLUB_DATA_DIR || path.join(process.cwd(), '.data'));
const NOTIFICATIONS_FILE = path.join(DATA_DIR, 'owner-notifications.json');
const TEST_ORDERS_FILE = path.join(DATA_DIR, 'test-orders.json');

interface NotificationsStoreData {
  notifications: OwnerNotification[];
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
  title: string;
  description: string;
  isTest?: boolean;
  orderId?: string;
  orderNumber?: string;
  customerLabel?: string;
  targetSection?: OwnerSectionTarget;
  dedupeKey?: string;
  testOrderSnapshot?: ClubOrder;
}

function defaultTargetSection(type: OwnerNotificationType): OwnerSectionTarget {
  switch (type) {
    case 'order_new':
    case 'payment_verified':
    case 'payment_failed':
      return 'orders';
    case 'early_access_request':
    case 'early_access_approved':
      return 'early_access';
    case 'schedule_completed':
    case 'email_failed':
    case 'low_stock':
    case 'store_status':
    case 'system_error':
    default:
      return 'overview';
  }
}

export function emitOwnerNotification(input: EmitNotificationInput): OwnerNotification | null {
  const store = loadNotificationsStore();

  if (input.dedupeKey && store.dedupeKeys.includes(input.dedupeKey)) {
    return null;
  }

  const isTest = Boolean(input.isTest);
  const rawTitle = input.title.trim();
  const title = isTest && !rawTitle.startsWith('[TEST]') ? `[TEST] ${rawTitle}` : rawTitle;

  const notification: OwnerNotification = {
    id: `notif-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    type: input.type,
    title,
    description: input.description.trim(),
    createdAt: new Date().toISOString(),
    read: false,
    isTest,
    orderId: input.orderId,
    orderNumber: input.orderNumber,
    customerLabel: input.customerLabel,
    targetSection: input.targetSection || defaultTargetSection(input.type),
    testOrderSnapshot: input.testOrderSnapshot,
  };

  store.notifications = [notification, ...store.notifications].slice(0, 250);
  if (input.dedupeKey) {
    store.dedupeKeys = [...store.dedupeKeys, input.dedupeKey].slice(-400);
  }
  saveNotificationsStore(store);

  broadcastSseEvent('notification:new', notification);
  return notification;
}

export function markNotificationRead(id: string, read: boolean): OwnerNotification[] {
  const store = loadNotificationsStore();
  store.notifications = store.notifications.map((n) =>
    n.id === id ? { ...n, read } : n
  );
  saveNotificationsStore(store);
  broadcastSseEvent('notification:sync', { unreadCount: store.notifications.filter((n) => !n.read).length });
  return store.notifications;
}

export function markAllNotificationsRead(): OwnerNotification[] {
  const store = loadNotificationsStore();
  store.notifications = store.notifications.map((n) => ({ ...n, read: true }));
  saveNotificationsStore(store);
  broadcastSseEvent('notification:sync', { unreadCount: 0 });
  return store.notifications;
}

export function clearTestNotifications(): OwnerNotification[] {
  const store = loadNotificationsStore();
  store.notifications = store.notifications.filter((n) => !n.isTest);
  saveNotificationsStore(store);
  broadcastSseEvent('notification:sync', { unreadCount: store.notifications.filter((n) => !n.read).length });
  return store.notifications;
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

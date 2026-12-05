// Cloudflare Pages Functions Edge Handler for CRESCENT CLUB® API
// Provides Cloudflare D1 Database integration, Cloudflare R2 Object Storage for Images,
// strict fail-closed Edge authentication, Resend dispatch, NardoPay checkout & HMAC verification,
// authoritative server-side pricing/stock deduction, and Early Access D1 scheduling.

import {
  sendWebPushNotification,
  type WebPushPayload,
} from '../../server/webPush.ts';
import {
  buildDynamicSitemapXml,
  buildPublishedVersionRecord,
  findAssetUsageRefs,
  isValidAssetFilename,
} from '../../server/websiteEditorHelpers.ts';
import {
  getPreOrderAvailability,
  normalizeOwnerNotificationPrefs,
  normalizeOwnerPreOrderSettings,
  normalizeOwnerSocialLinks,
  normalizeProductPreOrderConfig,
} from '../../src/config/ownerControlsSchema.ts';
import type {
  AssetLibraryItem,
  StoreSettings,
  WebsiteEditorDraft,
  WebsiteEditorVersion,
} from '../../src/types.ts';

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results?: T[]; success: boolean; error?: string }>;
  run<T = Record<string, unknown>>(): Promise<{
    success: boolean;
    error?: string;
    meta?: { changes?: number };
  }>;
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch<T = Record<string, unknown>>(
    statements: D1PreparedStatement[]
  ): Promise<Array<{ results?: T[]; success: boolean }>>;
  exec(query: string): Promise<{ count: number; duration: number }>;
}

export interface R2ObjectBody {
  body: ReadableStream;
  arrayBuffer(): Promise<ArrayBuffer>;
  httpMetadata?: {
    contentType?: string;
    cacheControl?: string;
    contentDisposition?: string;
  };
  size: number;
  etag: string;
}

export interface R2Bucket {
  put(
    key: string,
    value: ReadableStream | ArrayBuffer | ArrayBufferView | string | Blob,
    options?: {
      httpMetadata?: {
        contentType?: string;
        cacheControl?: string;
        contentDisposition?: string;
      };
      customMetadata?: Record<string, string>;
    }
  ): Promise<unknown>;
  get(key: string): Promise<R2ObjectBody | null>;
  delete(key: string | string[]): Promise<void>;
  head(key: string): Promise<{ size: number; etag: string; httpMetadata?: { contentType?: string } } | null>;
  list?(options?: {
    prefix?: string;
    limit?: number;
    cursor?: string;
  }): Promise<{
    objects: Array<{
      key: string;
      size: number;
      uploaded?: Date;
      etag?: string;
      httpMetadata?: { contentType?: string };
    }>;
    truncated: boolean;
    cursor?: string;
  }>;
}

export interface Env {
  DB?: D1Database;
  IMAGES_BUCKET?: R2Bucket;

  ADMIN_EMAIL?: string;
  ADMIN_PASSWORD?: string;
  OWNER_EMAIL?: string;
  OWNER_PASSWORD?: string;
  SESSION_SECRET?: string;
  EARLY_ACCESS_CODE?: string;
  EARLY_ACCESS_CODES?: string;
  RESEND_API_KEY?: string;
  RESEND_FROM_EMAIL?: string;

  // NardoPay environment variables (supports both NARDO_PAY_* and NARDOPAY_*)
  NARDO_PAY_API_KEY?: string;
  NARDO_PAY_MERCHANT_KEY?: string;
  NARDO_PAY_SECRET_KEY?: string;
  NARDO_PAY_WEBHOOK_SECRET?: string;
  NARDO_PAY_CHECKOUT_URL?: string;
  NARDO_PAY_API_ENDPOINT?: string;
  NARDO_PAY_VERIFICATION_ENDPOINT?: string;
  NARDOPAY_API_KEY?: string;
  NARDOPAY_MERCHANT_KEY?: string;
  NARDOPAY_SECRET_KEY?: string;
  NARDOPAY_WEBHOOK_SECRET?: string;
  NARDOPAY_CHECKOUT_URL?: string;
  NARDOPAY_API_ENDPOINT?: string;
  NARDOPAY_VERIFICATION_ENDPOINT?: string;

  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;

  CRON_SECRET?: string;
  SITE_URL?: string;
  ALLOWED_ORIGINS?: string;
}

type EdgeRole = 'admin' | 'owner' | 'early_access' | 'customer';

const ADMIN_COOKIE = 'crescent_admin_token';
const CUSTOMER_COOKIE = 'crescent_customer_token';
const OWNER_COOKIE = 'crescent_owner_token';
const ACCESS_COOKIE = 'crescent_access_token';
const DEFAULT_NARDO_PAYMENT_LINK_API =
  'https://mczqwqsvumfsneoknlep.supabase.co/functions/v1/create-payment-link-api';

const initializedDbs = new WeakSet<D1Database>();

function getEdgeSecret(env: Env): string | null {
  const configured = (env.SESSION_SECRET || '').trim();
  return configured.length >= 32 ? configured : null;
}

function getEnvNardoKey(env: Env): string {
  return (
    env.NARDO_PAY_API_KEY ||
    env.NARDOPAY_API_KEY ||
    env.NARDO_PAY_MERCHANT_KEY ||
    env.NARDOPAY_MERCHANT_KEY ||
    env.NARDO_PAY_SECRET_KEY ||
    env.NARDOPAY_SECRET_KEY ||
    ''
  ).trim();
}

function getEnvNardoWebhookSecret(env: Env): string {
  return (
    (env.NARDO_PAY_WEBHOOK_SECRET || env.NARDOPAY_WEBHOOK_SECRET || '').trim() ||
    getEnvNardoKey(env)
  );
}

function getEnvNardoCheckoutUrl(env: Env): string {
  return (env.NARDO_PAY_CHECKOUT_URL || env.NARDOPAY_CHECKOUT_URL || '').trim();
}

function getEnvNardoApiEndpoint(env: Env): string {
  return (
    (env.NARDO_PAY_API_ENDPOINT || env.NARDOPAY_API_ENDPOINT || '').trim() ||
    DEFAULT_NARDO_PAYMENT_LINK_API
  );
}

function timingSafeEqualStr(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i++) {
    result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return result === 0;
}

function isValidEmail(email: unknown): email is string {
  return (
    typeof email === 'string' &&
    email.trim().length >= 5 &&
    email.trim().length <= 160 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
  );
}

function maskSecret(val: string): string {
  if (!val) return '';
  if (val.length <= 8) return '••••••••';
  return `${val.slice(0, 5)}••••${val.slice(-4)}`;
}

async function signHmac(data: string, secret: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(data));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function signToken(
  role: EdgeRole,
  email: string,
  secret: string,
  ttlMs = 1000 * 60 * 60 * 24
): Promise<string> {
  const now = Date.now();
  const payload = JSON.stringify({ role, email, iat: now, exp: now + ttlMs });
  const b64Payload = btoa(payload);
  const sig = await signHmac(b64Payload, secret);
  return `${b64Payload}.${sig}`;
}

async function verifyToken(
  token: string,
  allowedRoles: EdgeRole[],
  secret: string | null
): Promise<{ role: EdgeRole; email: string; iat: number; exp: number } | null> {
  if (!secret || !token) return null;
  try {
    const [b64Payload, sig] = token.split('.');
    if (!b64Payload || !sig) return null;
    const expectedSig = await signHmac(b64Payload, secret);
    if (!timingSafeEqualStr(sig, expectedSig)) return null;
    const payload = JSON.parse(atob(b64Payload)) as {
      role?: EdgeRole;
      email?: string;
      iat?: number;
      exp?: number;
    };
    if (
      !payload ||
      !payload.role ||
      !allowedRoles.includes(payload.role) ||
      typeof payload.exp !== 'number' ||
      Date.now() > payload.exp
    ) {
      return null;
    }
    return {
      role: payload.role,
      email: payload.email || '',
      iat: payload.iat || 0,
      exp: payload.exp,
    };
  } catch {
    return null;
  }
}

function getCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  const pairs = header.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const k = pair.slice(0, idx).trim();
    if (k === name) {
      const raw = pair.slice(idx + 1).trim();
      try {
        return decodeURIComponent(raw);
      } catch {
        return raw;
      }
    }
  }
  return null;
}

function getRequestedRoleHeader(request: Request): 'admin' | 'owner' | null {
  const raw = (request.headers.get('X-Crescent-Role') || '').trim().toLowerCase();
  if (raw === 'admin' || raw === 'owner') return raw;
  return null;
}

async function extractAuth(
  request: Request,
  allowedRoles: EdgeRole[],
  secret: string | null
): Promise<{ role: EdgeRole; email: string } | null> {
  if (!secret) return null;
  const requestedRole = getRequestedRoleHeader(request);
  const authHeader = request.headers.get('Authorization') || '';
  if (authHeader.startsWith('Bearer ')) {
    const verified = await verifyToken(authHeader.slice(7).trim(), allowedRoles, secret);
    if (verified) {
      if (requestedRole && (verified.role === 'admin' || verified.role === 'owner') && verified.role !== requestedRole) {
        return null;
      }
      return verified;
    }
  }
  const cookieHeader = request.headers.get('Cookie');
  const order: Array<{ role: EdgeRole; name: string }> = [
    { role: 'owner', name: OWNER_COOKIE },
    { role: 'admin', name: ADMIN_COOKIE },
    { role: 'early_access', name: ACCESS_COOKIE },
  ];
  if (requestedRole) {
    if (allowedRoles.includes(requestedRole)) {
      const targetCookie = requestedRole === 'owner' ? OWNER_COOKIE : ADMIN_COOKIE;
      const token = getCookie(cookieHeader, targetCookie);
      if (token) {
        const verified = await verifyToken(token, [requestedRole], secret);
        if (verified) return verified;
      }
    }
    if (allowedRoles.includes('early_access')) {
      const accessToken = getCookie(cookieHeader, ACCESS_COOKIE);
      if (accessToken) {
        const verified = await verifyToken(accessToken, ['early_access'], secret);
        if (verified) return verified;
      }
    }
    return null;
  }
  for (const entry of order) {
    if (!allowedRoles.includes(entry.role)) continue;
    const token = getCookie(cookieHeader, entry.name);
    if (token) {
      const verified = await verifyToken(token, [entry.role], secret);
      if (verified) return verified;
    }
  }
  return null;
}

async function authenticateRole(
  request: Request,
  allowedRoles: Array<'admin' | 'owner'>,
  secret: string | null
): Promise<{ auth: { role: 'admin' | 'owner'; email: string } } | { error: Response }> {
  if (!secret) {
    return {
      error: jsonResponse(request, { error: 'Authentication required.' }, 401),
    };
  }
  const requestedRole = getRequestedRoleHeader(request);
  const authHeader = request.headers.get('Authorization') || '';
  if (authHeader.startsWith('Bearer ')) {
    const verified = await verifyToken(authHeader.slice(7).trim(), ['admin', 'owner'], secret);
    if (verified) {
      const role = verified.role as 'admin' | 'owner';
      if (!allowedRoles.includes(role) || (requestedRole && requestedRole !== role)) {
        return {
          error: jsonResponse(
            request,
            { error: `Access denied. ${allowedRoles.join(' or ')} role required.` },
            403
          ),
        };
      }
      return { auth: { role, email: verified.email } };
    }
  }

  const cookieHeader = request.headers.get('Cookie');
  if (requestedRole) {
    const reqCookie = getCookie(cookieHeader, requestedRole === 'owner' ? OWNER_COOKIE : ADMIN_COOKIE);
    if (reqCookie) {
      const verified = await verifyToken(reqCookie, [requestedRole], secret);
      if (verified) {
        if (!allowedRoles.includes(requestedRole)) {
          return {
            error: jsonResponse(
              request,
              { error: `Access denied. ${allowedRoles.join(' or ')} role required.` },
              403
            ),
          };
        }
        return { auth: { role: requestedRole, email: verified.email } };
      }
    }
  } else {
    for (const role of allowedRoles) {
      const cookieVal = getCookie(cookieHeader, role === 'owner' ? OWNER_COOKIE : ADMIN_COOKIE);
      if (cookieVal) {
        const verified = await verifyToken(cookieVal, [role], secret);
        if (verified) {
          return { auth: { role, email: verified.email } };
        }
      }
    }
    const allStaff: Array<'admin' | 'owner'> = ['owner', 'admin'];
    for (const otherRole of allStaff) {
      if (allowedRoles.includes(otherRole)) continue;
      const cookieVal = getCookie(cookieHeader, otherRole === 'owner' ? OWNER_COOKIE : ADMIN_COOKIE);
      if (cookieVal) {
        const verified = await verifyToken(cookieVal, [otherRole], secret);
        if (verified) {
          return {
            error: jsonResponse(
              request,
              { error: `Access denied. ${allowedRoles.join(' or ')} role required.` },
              403
            ),
          };
        }
      }
    }
  }

  return {
    error: jsonResponse(request, { error: 'Authentication required.' }, 401),
  };
}

const OWNER_SETTING_KEYS = [
  'storeOpen',
  'closedMessage',
  'ownerEmail',
  'supportEmail',
  'ownerSocialLinks',
  'ownerNotificationPrefs',
  'ownerPreOrderSettings',
] as const;

function extractOwnerSettingsSlice(settings: Record<string, unknown> | null | undefined) {
  return {
    storeOpen: settings ? settings.storeOpen !== false : true,
    closedMessage: typeof settings?.closedMessage === 'string' ? settings.closedMessage : '',
    ownerEmail: typeof settings?.ownerEmail === 'string' ? settings.ownerEmail : '',
    supportEmail: typeof settings?.supportEmail === 'string' ? settings.supportEmail : '',
    ownerSocialLinks: normalizeOwnerSocialLinks(settings?.ownerSocialLinks),
    ownerNotificationPrefs: normalizeOwnerNotificationPrefs(settings?.ownerNotificationPrefs),
    ownerPreOrderSettings: normalizeOwnerPreOrderSettings(settings?.ownerPreOrderSettings),
  };
}

function stripOwnerSettingsKeys(settings: Record<string, unknown>): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...settings };
  for (const k of OWNER_SETTING_KEYS) {
    delete copy[k];
  }
  return copy;
}

function mergeAdminSettingsPreservingOwner(
  existingSettings: Record<string, unknown> | null | undefined,
  incomingAdminSettings: Record<string, unknown>
): Record<string, unknown> {
  const prev = existingSettings && typeof existingSettings === 'object' ? existingSettings : {};
  const sanitized = stripOwnerSettingsKeys(incomingAdminSettings);
  const merged: Record<string, unknown> = {
    ...prev,
    ...sanitized,
  };
  for (const k of OWNER_SETTING_KEYS) {
    if (prev[k] !== undefined) {
      merged[k] = prev[k];
    }
  }
  return merged;
}

const allowedOriginsByRequest = new WeakMap<Request, Set<string>>();

function parseAllowedOrigins(env: Env): Set<string> {
  const allowed = new Set<string>();
  const raw = [env.SITE_URL || '', env.ALLOWED_ORIGINS || ''].join(',');
  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    try {
      allowed.add(new URL(trimmed).origin);
    } catch {
      // Ignore malformed origin entries
    }
  }
  return allowed;
}

function buildSameOriginCorsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get('Origin');
  const url = new URL(request.url);
  const allowedOrigins = allowedOriginsByRequest.get(request);

  if (origin && (origin === url.origin || allowedOrigins?.has(origin))) {
    return {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Credentials': 'true',
      Vary: 'Origin',
    };
  }

  return { Vary: 'Origin' };
}

function jsonResponse(
  request: Request,
  data: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      ...buildSameOriginCorsHeaders(request),
      ...extraHeaders,
    },
  });
}

function isHttpsEdgeRequest(request: Request): boolean {
  const url = new URL(request.url);
  const proto = (request.headers.get('x-forwarded-proto') || '').toLowerCase();
  const origin = (request.headers.get('origin') || '').toLowerCase();
  return url.protocol === 'https:' || proto === 'https' || origin.startsWith('https://');
}

function createCookieHeader(request: Request, name: string, value: string, maxAgeDays = 1): string {
  const maxAge = maxAgeDays * 24 * 60 * 60;
  const isHttps = isHttpsEdgeRequest(request);
  if (isHttps) {
    return `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=None; Secure; Partitioned`;
  }
  return `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax`;
}

function clearCookieHeader(request: Request, name: string): string {
  const isHttps = isHttpsEdgeRequest(request);
  if (isHttps) {
    return `${name}=; Path=/; Max-Age=0; HttpOnly; SameSite=None; Secure; Partitioned`;
  }
  return `${name}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`;
}

function verifyMutationHeader(request: Request, path: string): Response | null {
  const method = request.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return null;
  if (path === '/api/club/nardo/webhook') return null;
  const hasBearer = Boolean((request.headers.get('Authorization') || '').startsWith('Bearer '));
  const hasCustom = request.headers.get('X-Requested-With') === 'crescent-client';
  const hasCron = Boolean(request.headers.get('X-Cron-Secret'));
  if (!hasBearer && !hasCustom && !hasCron) {
    return jsonResponse(request, { error: 'Missing required request verification header.' }, 403);
  }
  return null;
}

function forceCheckoutOnlyUrl(rawUrl: string): string {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Invalid NardoPay URL protocol.');
  }
  if (parsed.hostname.toLowerCase().includes('nardopay.com') && !parsed.searchParams.has('pay')) {
    parsed.searchParams.set('pay', '1');
  }
  return parsed.toString();
}

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

// =========================================================================
// D1 DATABASE SCHEMA INITIALIZER & SETTINGS HELPERS
// =========================================================================

// ---------- Customer accounts (PBKDF2 hashed passwords in D1) ----------
const PBKDF2_ITERATIONS = 100000; // Cloudflare Workers maximum

function bytesToB64(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}
function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
async function pbkdf2(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations }, key, 256);
  return new Uint8Array(bits);
}
async function hashCustomerPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await pbkdf2(password, salt, PBKDF2_ITERATIONS);
  return `pbkdf2$${PBKDF2_ITERATIONS}$${bytesToB64(salt)}$${bytesToB64(hash)}`;
}
async function verifyCustomerPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, iter, saltB64, hashB64] = stored.split('$');
  if (scheme !== 'pbkdf2' || !iter || !saltB64 || !hashB64) return false;
  const derived = await pbkdf2(password, b64ToBytes(saltB64), Number(iter));
  return timingSafeEqualStr(bytesToB64(derived), hashB64);
}
async function ensureCustomersTable(db: D1Database): Promise<void> {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS customers (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL DEFAULT '',
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL
      )`
    )
    .run();
}

async function ensureD1Tables(db: D1Database): Promise<void> {
  if (initializedDbs.has(db)) return;

  const createTables = [
    `CREATE TABLE IF NOT EXISTS club_settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,

    `CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      category TEXT NOT NULL,
      description TEXT NOT NULL,
      image_url TEXT NOT NULL,
      back_image_url TEXT,
      gallery_json TEXT NOT NULL DEFAULT '[]',
      price REAL NOT NULL,
      on_sale INTEGER NOT NULL DEFAULT 0,
      old_price REAL NOT NULL DEFAULT 0,
      sale_price REAL NOT NULL DEFAULT 0,
      sizes_json TEXT NOT NULL DEFAULT '["S","M","L","XL"]',
      stock INTEGER NOT NULL DEFAULT 0,
      featured INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      is_mystery INTEGER NOT NULL DEFAULT 0,
mystery_config_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL
    )`,

    `CREATE TABLE IF NOT EXISTS subscribers (
      id TEXT PRIMARY KEY,
      contact TEXT NOT NULL UNIQUE,
      type TEXT NOT NULL DEFAULT 'email',
      country_code TEXT,
      country_name TEXT,
      dial_code TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL,
      code_sent INTEGER NOT NULL DEFAULT 0,
      sent_code TEXT,
      last_sent_at TEXT,
      email_status TEXT NOT NULL DEFAULT 'not_sent',
      resend_message TEXT
    )`,

    `CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      order_number TEXT NOT NULL UNIQUE,
      customer_name TEXT NOT NULL,
      customer_email TEXT,
      phone TEXT NOT NULL,
      country TEXT NOT NULL DEFAULT 'Morocco',
      country_code TEXT NOT NULL DEFAULT 'MA',
      dial_code TEXT NOT NULL DEFAULT '+212',
      city TEXT NOT NULL,
      state_region TEXT,
      postal_code TEXT,
      address TEXT NOT NULL,
      items_json TEXT NOT NULL,
      subtotal REAL NOT NULL DEFAULT 0,
      shipping_fee REAL NOT NULL DEFAULT 0,
      discount_amount REAL NOT NULL DEFAULT 0,
      total REAL NOT NULL DEFAULT 0,
      currency TEXT NOT NULL DEFAULT 'MAD',
      payment_method TEXT NOT NULL DEFAULT 'nardo_pay',
      payment_status TEXT NOT NULL DEFAULT 'pending_verification',
      payment_verified_at TEXT,
      payment_reference TEXT,
      customer_receipt_status TEXT NOT NULL DEFAULT 'not_sent',
      customer_receipt_error TEXT,
      owner_receipt_status TEXT NOT NULL DEFAULT 'not_sent',
      owner_receipt_error TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      inventory_deducted INTEGER NOT NULL DEFAULT 0,
      inventory_restored INTEGER NOT NULL DEFAULT 0,
      cancelled_at TEXT,
      cancelled_by TEXT,
      cancellation_reason TEXT,
      updated_at TEXT,
      created_at TEXT NOT NULL
    )`,

    `CREATE TABLE IF NOT EXISTS access_passwords (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      label TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      expires_at TEXT,
      created_at TEXT NOT NULL,
      usage_count INTEGER NOT NULL DEFAULT 0
    )`,

    `CREATE TABLE IF NOT EXISTS delivery_schedules (
      id TEXT PRIMARY KEY,
      launch_name TEXT NOT NULL,
      passcode TEXT NOT NULL,
      scheduled_date TEXT NOT NULL,
      scheduled_time TEXT NOT NULL,
      timezone TEXT NOT NULL DEFAULT 'Africa/Casablanca',
      scheduled_at_iso TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      target_mode TEXT NOT NULL DEFAULT 'all_approved',
      selected_subscriber_ids_json TEXT NOT NULL DEFAULT '[]',
      email_subject TEXT NOT NULL,
      email_message TEXT NOT NULL,
      from_email TEXT NOT NULL,
      brand_name TEXT NOT NULL,
      brand_tagline TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'scheduled',
      selected_count INTEGER NOT NULL DEFAULT 0,
      sent_count INTEGER NOT NULL DEFAULT 0,
      failed_count INTEGER NOT NULL DEFAULT 0,
      recipients_json TEXT NOT NULL DEFAULT '[]',
      last_run_at TEXT,
      last_error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,

    `CREATE TABLE IF NOT EXISTS test_orders (
      id TEXT PRIMARY KEY,
      order_number TEXT NOT NULL UNIQUE,
      customer_name TEXT NOT NULL,
      customer_email TEXT NOT NULL,
      phone TEXT NOT NULL,
      items_json TEXT NOT NULL,
      total REAL NOT NULL DEFAULT 0,
      currency TEXT NOT NULL DEFAULT 'MAD',
      payment_method TEXT NOT NULL DEFAULT 'test',
      payment_status TEXT NOT NULL DEFAULT 'test_verified',
      notes TEXT,
      created_at TEXT NOT NULL
    )`,

    `CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      category TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      created_at TEXT NOT NULL,
      target_role TEXT NOT NULL DEFAULT 'both',
      is_read_owner INTEGER NOT NULL DEFAULT 0,
      is_read_admin INTEGER NOT NULL DEFAULT 0,
      is_test INTEGER NOT NULL DEFAULT 0,
      order_id TEXT,
      order_number TEXT,
      subscriber_id TEXT,
      customer_label TEXT,
      target_section TEXT NOT NULL DEFAULT 'overview',
      metadata_json TEXT,
      dedupe_key TEXT UNIQUE
    )`,

    `CREATE TABLE IF NOT EXISTS order_history (
      id TEXT PRIMARY KEY,
      order_id TEXT NOT NULL,
      order_number TEXT NOT NULL,
      event_type TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      actor_email TEXT,
      details TEXT NOT NULL,
      metadata_json TEXT,
      created_at TEXT NOT NULL
    )`,

    `CREATE TABLE IF NOT EXISTS push_subscriptions (
      id TEXT PRIMARY KEY,
      role TEXT NOT NULL,
      user_email TEXT NOT NULL,
      endpoint TEXT NOT NULL UNIQUE,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      user_agent TEXT,
      enabled INTEGER NOT NULL DEFAULT 1,
      last_error TEXT,
      last_sent_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,

    `CREATE INDEX IF NOT EXISTS idx_notifications_created ON notifications(created_at DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_order_history_order ON order_history(order_id, created_at DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_push_subscriptions_role ON push_subscriptions(role, enabled)`,
  ];

  // Create each table & index separately using prepared statements.
  for (const sql of createTables) {
    const result = await db.prepare(sql).run();

    if (!result.success) {
      throw new Error(
        `D1 table creation failed: ${result.error || 'Unknown database error'}`
      );
    }
  }

  // Inspect products table before applying additive columns
  const prodColsRes = await db
    .prepare('PRAGMA table_info(products)')
    .all<{ name: string }>();

  if (!prodColsRes.success) {
    throw new Error(
      `Could not inspect products table: ${prodColsRes.error || 'Unknown database error'}`
    );
  }

  const prodColNames = new Set(
    (prodColsRes.results || []).map((c) => c.name)
  );

  const additiveProductCols: Array<{ name: string; sql: string }> = [
    { name: 'active', sql: 'ALTER TABLE products ADD COLUMN active INTEGER NOT NULL DEFAULT 1' },
    { name: 'is_mystery', sql: 'ALTER TABLE products ADD COLUMN is_mystery INTEGER NOT NULL DEFAULT 0' },
    { name: 'mystery_config_json', sql: `ALTER TABLE products ADD COLUMN mystery_config_json TEXT NOT NULL DEFAULT '{}'` },
    { name: 'pre_order_enabled', sql: 'ALTER TABLE products ADD COLUMN pre_order_enabled INTEGER NOT NULL DEFAULT 0' },
    { name: 'pre_order_max', sql: 'ALTER TABLE products ADD COLUMN pre_order_max INTEGER NOT NULL DEFAULT 0' },
    { name: 'pre_order_reserved', sql: 'ALTER TABLE products ADD COLUMN pre_order_reserved INTEGER NOT NULL DEFAULT 0' },
    { name: 'pre_order_start_at', sql: 'ALTER TABLE products ADD COLUMN pre_order_start_at TEXT' },
    { name: 'pre_order_end_at', sql: 'ALTER TABLE products ADD COLUMN pre_order_end_at TEXT' },
    { name: 'pre_order_ship_date', sql: 'ALTER TABLE products ADD COLUMN pre_order_ship_date TEXT' },
    { name: 'pre_order_owner_locked', sql: 'ALTER TABLE products ADD COLUMN pre_order_owner_locked INTEGER NOT NULL DEFAULT 0' },
  ];

  for (const col of additiveProductCols) {
    if (!prodColNames.has(col.name)) {
      await db.prepare(col.sql).run();
    }
  }

  // Check existing orders columns before applying upgrades.
  const colsRes = await db
    .prepare('PRAGMA table_info(orders)')
    .all<{ name: string }>();

  if (!colsRes.success) {
    throw new Error(
      `Could not inspect orders table: ${colsRes.error || 'Unknown database error'}`
    );
  }

  const colNames = new Set(
    (colsRes.results || []).map((column) => column.name)
  );

  const additiveOrderCols: Array<{ name: string; sql: string }> = [
    { name: 'inventory_deducted', sql: 'ALTER TABLE orders ADD COLUMN inventory_deducted INTEGER NOT NULL DEFAULT 0' },
    { name: 'updated_at', sql: 'ALTER TABLE orders ADD COLUMN updated_at TEXT' },
    { name: 'cancelled_at', sql: 'ALTER TABLE orders ADD COLUMN cancelled_at TEXT' },
    { name: 'cancelled_by', sql: 'ALTER TABLE orders ADD COLUMN cancelled_by TEXT' },
    { name: 'cancellation_reason', sql: 'ALTER TABLE orders ADD COLUMN cancellation_reason TEXT' },
    { name: 'inventory_restored', sql: 'ALTER TABLE orders ADD COLUMN inventory_restored INTEGER NOT NULL DEFAULT 0' },
    { name: 'is_preorder', sql: 'ALTER TABLE orders ADD COLUMN is_preorder INTEGER NOT NULL DEFAULT 0' },
    { name: 'expected_shipping_date', sql: 'ALTER TABLE orders ADD COLUMN expected_shipping_date TEXT' },
    { name: 'fulfillment_status', sql: `ALTER TABLE orders ADD COLUMN fulfillment_status TEXT NOT NULL DEFAULT 'pending'` },
    { name: 'transfer_reference', sql: 'ALTER TABLE orders ADD COLUMN transfer_reference TEXT' },
    { name: 'payment_rejected_reason', sql: 'ALTER TABLE orders ADD COLUMN payment_rejected_reason TEXT' },
    { name: 'payment_rejected_at', sql: 'ALTER TABLE orders ADD COLUMN payment_rejected_at TEXT' },
    { name: 'preorder_capacity_state', sql: `ALTER TABLE orders ADD COLUMN preorder_capacity_state TEXT NOT NULL DEFAULT 'none'` },
  ];

  for (const col of additiveOrderCols) {
    if (!colNames.has(col.name)) {
      const result = await db.prepare(col.sql).run();
      if (!result.success) {
        throw new Error(
          `Could not add ${col.name}: ${result.error || 'Unknown database error'}`
        );
      }
    }
  }

  const testOrdColsRes = await db
    .prepare('PRAGMA table_info(test_orders)')
    .all<{ name: string }>();
  if (testOrdColsRes.success) {
    const testOrdColNames = new Set((testOrdColsRes.results || []).map((c) => c.name));
    if (!testOrdColNames.has('payload_json')) {
      await db.prepare('ALTER TABLE test_orders ADD COLUMN payload_json TEXT').run();
    }
  }

  initializedDbs.add(db);
}

async function getD1Setting<T>(db: D1Database, key: string, fallback: T): Promise<T> {
  const row = await db
    .prepare('SELECT value_json FROM club_settings WHERE key = ?')
    .bind(key)
    .first<{ value_json: string }>();
  if (!row?.value_json) return fallback;
  return safeJsonParse<T>(row.value_json, fallback);
}

async function setD1Setting(db: D1Database, key: string, value: unknown): Promise<void> {
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO club_settings (key, value_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
    )
    .bind(key, JSON.stringify(value), now)
    .run();
}

async function deleteD1Setting(db: D1Database, key: string): Promise<void> {
  await db.prepare('DELETE FROM club_settings WHERE key = ?').bind(key).run();
}

async function markD1CatalogInitialized(db: D1Database): Promise<void> {
  await setD1Setting(db, 'catalog_meta', {
    initialized: true,
    updatedAt: new Date().toISOString(),
  });
}

function d1RowToProduct(row: Record<string, unknown>) {
  const gallery = safeJsonParse<string[]>(row.gallery_json, []);
  const sizes = safeJsonParse<string[]>(row.sizes_json, ['S', 'M', 'L', 'XL']);
  const imageUrl = String(row.image_url || '') || gallery[0] || '';
  const parsedMysteryConfig = safeJsonParse<Record<string, unknown>>(
    row.mystery_config_json,
    {}
  );
  const storedScale =
    typeof parsedMysteryConfig.imageScale === 'number' &&
    Number.isFinite(parsedMysteryConfig.imageScale)
      ? parsedMysteryConfig.imageScale
      : undefined;

  return {
    id: String(row.id || ''),
    title: String(row.title || ''),
    category: String(row.category || 'SHELLS'),
    description: String(row.description || ''),
    imageUrl,
    backImageUrl: row.back_image_url ? String(row.back_image_url) : undefined,
    gallery: gallery.length > 0 ? gallery : imageUrl ? [imageUrl] : [],
    price: Number(row.price) || 0,
    onSale: Boolean(row.on_sale),
    oldPrice: Number(row.old_price) || 0,
    salePrice: Number(row.sale_price) || 0,
    sizes,
    stock: Number(row.stock) || 0,
    featured: Boolean(row.featured),
    isMystery: Number(row.is_mystery) === 1,
    imageScale: storedScale,
    mysteryConfig: parsedMysteryConfig,
    preOrder: {
      enabled: Boolean(row.pre_order_enabled),
      maxPreOrders: Math.max(0, Number(row.pre_order_max) || 0),
      reservedCount: Math.max(0, Number(row.pre_order_reserved) || 0),
      startDate: row.pre_order_start_at ? String(row.pre_order_start_at) : '',
      endDate: row.pre_order_end_at ? String(row.pre_order_end_at) : '',
      expectedShippingDate: row.pre_order_ship_date ? String(row.pre_order_ship_date) : '',
      ownerLocked: Boolean(row.pre_order_owner_locked),
    },
    active: row.active === undefined || row.active === null ? true : Boolean(row.active),
    createdAt: String(row.created_at || ''),
  };
}

function d1RowToOrder(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    orderNumber: String(r.order_number),
    customerName: String(r.customer_name),
    customerEmail: r.customer_email ? String(r.customer_email) : '',
    phone: String(r.phone),
    country: String(r.country),
    countryCode: String(r.country_code),
    dialCode: String(r.dial_code),
    city: String(r.city),
    stateRegion: r.state_region ? String(r.state_region) : '',
    postalCode: r.postal_code ? String(r.postal_code) : '',
    address: String(r.address),
    items: safeJsonParse<Array<Record<string, unknown>>>(r.items_json, []),
    subtotal: Number(r.subtotal) || 0,
    shippingFee: Number(r.shipping_fee) || 0,
    discountAmount: Number(r.discount_amount) || 0,
    total: Number(r.total) || 0,
    currency: String(r.currency || 'MAD'),
    paymentMethod: String(r.payment_method),
    paymentStatus: String(r.payment_status),
    paymentVerifiedAt: r.payment_verified_at ? String(r.payment_verified_at) : undefined,
    paymentReference: r.payment_reference ? String(r.payment_reference) : undefined,
    transferReference: r.transfer_reference ? String(r.transfer_reference) : undefined,
    paymentRejectionReason: r.payment_rejected_reason ? String(r.payment_rejected_reason) : undefined,
    paymentRejectedAt: r.payment_rejected_at ? String(r.payment_rejected_at) : undefined,
    customerReceiptStatus: String(r.customer_receipt_status || 'not_sent'),
    customerReceiptError: r.customer_receipt_error ? String(r.customer_receipt_error) : undefined,
    ownerReceiptStatus: String(r.owner_receipt_status || 'not_sent'),
    ownerReceiptError: r.owner_receipt_error ? String(r.owner_receipt_error) : undefined,
    status: String(r.status || 'pending'),
    fulfillmentStatus: r.fulfillment_status ? String(r.fulfillment_status) : 'pending',
    isPreOrder: Boolean(r.is_preorder),
    expectedShippingDate: r.expected_shipping_date ? String(r.expected_shipping_date) : undefined,
    preorderCapacityState: r.preorder_capacity_state ? String(r.preorder_capacity_state) : 'none',
    inventoryDeducted: Boolean(r.inventory_deducted),
    inventoryRestored: Boolean(r.inventory_restored),
    cancelledAt: r.cancelled_at ? String(r.cancelled_at) : undefined,
    cancelledBy: r.cancelled_by ? String(r.cancelled_by) : undefined,
    cancellationReason: r.cancellation_reason ? String(r.cancellation_reason) : undefined,
    updatedAt: r.updated_at ? String(r.updated_at) : undefined,
    createdAt: String(r.created_at),
  };
}

function d1RowToSchedule(r: Record<string, unknown>) {
  const recipients = safeJsonParse<Array<Record<string, unknown>>>(r.recipients_json, []);
  const selectedIds = safeJsonParse<string[]>(r.selected_subscriber_ids_json, []);
  return {
    id: String(r.id),
    launchName: String(r.launch_name),
    passcode: String(r.passcode),
    scheduledDate: String(r.scheduled_date),
    scheduledTime: String(r.scheduled_time),
    timezone: String(r.timezone),
    scheduledAtIso: String(r.scheduled_at_iso),
    enabled: Boolean(r.enabled),
    targetMode: String(r.target_mode || 'all_approved'),
    selectedSubscriberIds: selectedIds,
    emailSubject: String(r.email_subject),
    emailMessage: String(r.email_message),
    fromEmail: String(r.from_email),
    brandName: String(r.brand_name),
    brandTagline: String(r.brand_tagline),
    status: String(r.status || 'scheduled'),
    selectedCount: Number(r.selected_count) || 0,
    sentCount: Number(r.sent_count) || 0,
    failedCount: Number(r.failed_count) || 0,
    recipients,
    lastRunAt: r.last_run_at ? String(r.last_run_at) : undefined,
    lastError: r.last_error ? String(r.last_error) : undefined,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function computeUnitPrice(
  product: ReturnType<typeof d1RowToProduct>,
  settings: Record<string, unknown> | null
): number {
  if (product.onSale && product.salePrice > 0) {
    return Number(product.salePrice.toFixed(2));
  }
  const ds = (settings?.discountShowcase || null) as {
    enabled?: boolean;
    discountPercent?: number;
    appliedProductIds?: string[];
  } | null;
  if (ds?.enabled && Number(ds.discountPercent) > 0 && Number(ds.discountPercent) < 100) {
    const applied = Array.isArray(ds.appliedProductIds) ? ds.appliedProductIds : [];
    if (applied.length === 0 || applied.includes(product.id)) {
      return Number((product.price * (1 - Number(ds.discountPercent) / 100)).toFixed(2));
    }
  }
  return Number(product.price.toFixed(2));
}

function escapeHtml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderScheduleEmailHtml(
  template: string,
  code: string,
  brandName: string,
  tagline: string
): string {
  const bodyText = (template || 'Your Early Access Code is: {{code}}').replace(
    /\{\{\s*code\s*\}\}/gi,
    code
  );
  const paragraphs = bodyText
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map(
      (line) =>
        `<p style="margin:0 0 12px;color:#d4d4d4;font-size:14px;line-height:1.6;">${escapeHtml(line)}</p>`
    )
    .join('');

  return `
  <div style="background:#000000;color:#ffffff;padding:40px 24px;font-family:Helvetica,Arial,sans-serif;">
    <div style="max-width:520px;margin:0 auto;border:1px solid #1f1f1f;background:#0d0d0d;padding:32px;">
      <div style="font-size:16px;letter-spacing:0.22em;text-transform:uppercase;color:#ffffff;font-weight:700;margin-bottom:6px;">
        ${escapeHtml(brandName || 'CRESCENT CLUB®')}
      </div>
      <div style="font-size:11px;letter-spacing:0.18em;text-transform:uppercase;color:#888888;margin-bottom:28px;">
        ${escapeHtml(tagline || 'NOT MADE TO BLEND.')}
      </div>
      ${paragraphs}
      <div style="margin-top:24px;padding:18px;border:1px solid #2b2b2b;background:#000000;text-align:center;">
        <div style="font-size:10px;letter-spacing:0.2em;text-transform:uppercase;color:#888888;margin-bottom:8px;">
          EARLY ACCESS PASSCODE
        </div>
        <div style="font-size:22px;letter-spacing:0.28em;font-weight:700;color:#ffffff;">
          ${escapeHtml(code)}
        </div>
      </div>
    </div>
  </div>`;
}

function mapTimezoneAliasEdge(tz: string): string {
  const cleaned = (tz || '').trim();
  if (!cleaned || cleaned.toLowerCase() === 'morocco/casablanca') return 'Africa/Casablanca';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: cleaned }).format(new Date());
    return cleaned;
  } catch {
    return 'Africa/Casablanca';
  }
}

function getTzOffsetMsEdge(utcMs: number, timeZone: string): number {
  const probe = new Date(utcMs);
  const utcParts = new Date(probe.toLocaleString('en-US', { timeZone: 'UTC' }));
  const tzParts = new Date(probe.toLocaleString('en-US', { timeZone }));
  return utcParts.getTime() - tzParts.getTime();
}

function zonedDateTimeToIsoEdge(dateStr: string, timeStr: string, timezone: string): string {
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec((dateStr || '').trim());
  const tm = /^(\d{2}):(\d{2})$/.exec((timeStr || '').trim());
  if (!dm || !tm) throw new Error('Valid delivery date (YYYY-MM-DD) and time (HH:mm) are required.');
  const tz = mapTimezoneAliasEdge(timezone);
  const utcGuess = Date.UTC(Number(dm[1]), Number(dm[2]) - 1, Number(dm[3]), Number(tm[1]), Number(tm[2]), 0, 0);
  const o1 = getTzOffsetMsEdge(utcGuess, tz);
  const cand = utcGuess + o1;
  const o2 = getTzOffsetMsEdge(cand, tz);
  return new Date(o1 === o2 ? cand : utcGuess + o2).toISOString();
}

async function executeD1ScheduleDeliveries(
  db: D1Database,
  env: Env,
  scheduleId: string,
  mode: 'all_pending' | 'retry_failed' | 'resend_selected' | 'send_all',
  subscriberIds?: string[]
) {
  const row = await db
    .prepare('SELECT * FROM delivery_schedules WHERE id = ?')
    .bind(scheduleId)
    .first<Record<string, unknown>>();
  if (!row) throw new Error('Schedule not found.');

  const schedule = d1RowToSchedule(row);
  const selectedSet = new Set((subscriberIds || []).map((s) => s.trim()));
  const targets = new Set(
    schedule.recipients
      .filter((r) => {
        const st = String(r.status || 'pending');
        if (mode === 'send_all') return true;
        if (mode === 'all_pending') return st === 'pending';
        if (mode === 'retry_failed') return st === 'failed';
        if (mode === 'resend_selected') return selectedSet.has(String(r.subscriberId || ''));
        return false;
      })
      .map((r) => String(r.subscriberId || ''))
  );

  if (targets.size === 0) return schedule;

  const resendKey = (env.RESEND_API_KEY || '').trim();
  const sender =
    (env.RESEND_FROM_EMAIL || '').trim() ||
    schedule.fromEmail ||
    'CRESCENT CLUB® <onboarding@resend.dev>';
  const subject = schedule.emailSubject.replace(/\{\{\s*code\s*\}\}/gi, schedule.passcode);
  const plainText = schedule.emailMessage.replace(/\{\{\s*code\s*\}\}/gi, schedule.passcode);
  const html = renderScheduleEmailHtml(
    schedule.emailMessage,
    schedule.passcode,
    schedule.brandName,
    schedule.brandTagline
  );

  const nowRun = new Date().toISOString();
  await db
    .prepare('UPDATE delivery_schedules SET status = ?, last_run_at = ?, updated_at = ? WHERE id = ?')
    .bind('sending', nowRun, nowRun, scheduleId)
    .run();

  const updatedRecipients: Array<Record<string, unknown>> = [];
  for (const recipient of schedule.recipients) {
    const subId = String(recipient.subscriberId || '');
    const email = String(recipient.email || '');
    if (!targets.has(subId)) {
      updatedRecipients.push(recipient);
      continue;
    }
    if (!resendKey) {
      updatedRecipients.push({
        subscriberId: subId,
        email,
        status: 'failed',
        sentAt: new Date().toISOString(),
        error: 'RESEND_API_KEY is not configured in Cloudflare Secrets.',
      });
      continue;
    }
    try {
      const rRes = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: sender,
          to: [email],
          subject,
          html,
          text: plainText,
        }),
      });
      const rData = (await rRes.json().catch(() => ({}))) as { id?: string; message?: string };
      if (rRes.ok) {
        updatedRecipients.push({
          subscriberId: subId,
          email,
          status: 'sent',
          sentAt: new Date().toISOString(),
          messageId: rData.id || 'OK',
        });
      } else {
        updatedRecipients.push({
          subscriberId: subId,
          email,
          status: 'failed',
          sentAt: new Date().toISOString(),
          error: rData.message || `Resend returned ${rRes.status}`,
        });
      }
    } catch (err) {
      updatedRecipients.push({
        subscriberId: subId,
        email,
        status: 'failed',
        sentAt: new Date().toISOString(),
        error: err instanceof Error ? err.message : 'Resend request failed',
      });
    }
  }

  const sentCount = updatedRecipients.filter((r) => r.status === 'sent').length;
  const failedCount = updatedRecipients.filter((r) => r.status === 'failed').length;
  const pendingCount = updatedRecipients.filter((r) => r.status === 'pending').length;
  const finalStatus =
    failedCount > 0 || (pendingCount > 0 && sentCount > 0)
      ? 'partially_failed'
      : pendingCount > 0
      ? 'scheduled'
      : 'completed';
  const firstError = updatedRecipients.find((r) => r.status === 'failed')?.error;
  const finishedAt = new Date().toISOString();

  await db
    .prepare(
      `UPDATE delivery_schedules
       SET status = ?, selected_count = ?, sent_count = ?, failed_count = ?,
           recipients_json = ?, last_run_at = ?, last_error = ?, updated_at = ?
       WHERE id = ?`
    )
    .bind(
      finalStatus,
      updatedRecipients.length,
      sentCount,
      failedCount,
      JSON.stringify(updatedRecipients),
      finishedAt,
      firstError ? String(firstError) : null,
      finishedAt,
      scheduleId
    )
    .run();

  const updatedRow = await db
    .prepare('SELECT * FROM delivery_schedules WHERE id = ?')
    .bind(scheduleId)
    .first<Record<string, unknown>>();
  return updatedRow ? d1RowToSchedule(updatedRow) : schedule;
}

async function listD1SchedulerState(db: D1Database, env: Env) {
  const cfg = await getD1Setting<{ globalEnabled?: boolean }>(db, 'scheduler_settings', {
    globalEnabled: true,
  });
  const rows = await db
    .prepare('SELECT * FROM delivery_schedules ORDER BY scheduled_at_iso ASC')
    .all<Record<string, unknown>>();
  return {
    globalEnabled: cfg.globalEnabled !== false,
    resendConfigured: Boolean((env.RESEND_API_KEY || '').trim()),
    workerIntervalSeconds: 300,
    schedules: (rows.results || []).map(d1RowToSchedule),
  };
}

function mapNotificationCategory(type: string): string {
  switch (type) {
    case 'order_new':
    case 'order_confirmed':
      return 'orders';
    case 'early_access_request':
    case 'early_access_approved':
      return 'early_access';
    case 'payment_verified':
    case 'payment_failed':
      return 'payments';
    case 'email_failed':
    case 'early_access_email_failed':
      return 'email_errors';
    case 'order_cancelled':
      return 'cancellations';
    case 'order_email_sent':
    case 'early_access_email_sent':
      return 'orders';
    default:
      return 'orders';
  }
}

function defaultSectionForType(type: string): string {
  switch (type) {
    case 'order_new':
    case 'order_confirmed':
    case 'order_cancelled':
    case 'order_email_sent':
    case 'payment_verified':
    case 'payment_failed':
      return 'orders';
    case 'early_access_request':
    case 'early_access_approved':
    case 'early_access_email_sent':
    case 'early_access_email_failed':
      return 'early_access';
    case 'low_stock':
      return 'products';
    case 'email_failed':
      return 'orders';
    default:
      return 'overview';
  }
}

function d1RowToNotification(r: Record<string, unknown>, role: 'owner' | 'admin') {
  const isRead = role === 'owner' ? Boolean(r.is_read_owner) : Boolean(r.is_read_admin);
  return {
    id: String(r.id),
    type: String(r.type),
    category: String(r.category || mapNotificationCategory(String(r.type || ''))),
    title: String(r.title),
    description: String(r.description),
    createdAt: String(r.created_at),
    read: isRead,
    isTest: Boolean(r.is_test),
    targetRole: String(r.target_role || 'both'),
    orderId: r.order_id ? String(r.order_id) : undefined,
    orderNumber: r.order_number ? String(r.order_number) : undefined,
    subscriberId: r.subscriber_id ? String(r.subscriber_id) : undefined,
    customerLabel: r.customer_label ? String(r.customer_label) : undefined,
    targetSection: String(r.target_section || 'overview'),
    metadata: safeJsonParse<Record<string, unknown> | undefined>(r.metadata_json, undefined),
  };
}

async function listD1NotificationsForRole(
  db: D1Database,
  role: 'owner' | 'admin',
  category?: string | null
) {
  const rows = await db
    .prepare(
      `SELECT * FROM notifications
       WHERE target_role IN ('both', ?)
       ORDER BY created_at DESC
       LIMIT 150`
    )
    .bind(role)
    .all<Record<string, unknown>>();
  let mapped = (rows.results || []).map((r) => d1RowToNotification(r, role));
  if (category && category !== 'all') {
    mapped = mapped.filter((n) => n.category === category);
  }
  return mapped;
}

async function dispatchWebPushToStaff(
  db: D1Database,
  env: Env,
  targetRole: 'both' | 'owner' | 'admin',
  payload: WebPushPayload & { badgeCountByRole?: { owner: number; admin: number } },
  specificSubscriptionId?: string
): Promise<{ sentCount: number; failedCount: number; removedCount: number; errors: string[] }> {
  const publicKey = (env.VAPID_PUBLIC_KEY || '').trim();
  const privateKey = (env.VAPID_PRIVATE_KEY || '').trim();
  if (!publicKey || !privateKey) {
    return { sentCount: 0, failedCount: 0, removedCount: 0, errors: ['VAPID keys not configured.'] };
  }
  const subject = (env.VAPID_SUBJECT || 'mailto:crescentclub012@gmail.com').trim();

  const subsRes = specificSubscriptionId
    ? await db
        .prepare('SELECT * FROM push_subscriptions WHERE id = ? AND enabled = 1')
        .bind(specificSubscriptionId)
        .all<Record<string, unknown>>()
    : targetRole === 'both'
    ? await db
        .prepare('SELECT * FROM push_subscriptions WHERE enabled = 1')
        .all<Record<string, unknown>>()
    : await db
        .prepare('SELECT * FROM push_subscriptions WHERE enabled = 1 AND role = ?')
        .bind(targetRole)
        .all<Record<string, unknown>>();

  const rows = subsRes.results || [];
  let sentCount = 0;
  let failedCount = 0;
  let removedCount = 0;
  const errors: string[] = [];
  const now = new Date().toISOString();

  await Promise.allSettled(
    rows.map(async (sub) => {
      const subId = String(sub.id);
      const subRole = String(sub.role) === 'admin' ? 'admin' : 'owner';
      const baseUrl = payload.url || '/owner';
      const scopedUrl =
        subRole === 'admin'
          ? baseUrl.replace(/^\/owner\b/, '/admin')
          : baseUrl.replace(/^\/admin\b/, '/owner');
      const roleBadge =
        subRole === 'admin'
          ? payload.badgeCountByRole?.admin ?? payload.badgeCount
          : payload.badgeCountByRole?.owner ?? payload.badgeCount;
      const res = await sendWebPushNotification(
        {
          endpoint: String(sub.endpoint),
          p256dh: String(sub.p256dh),
          auth: String(sub.auth),
        },
        { ...payload, url: scopedUrl, badgeCount: roleBadge },
        { publicKey, privateKey, subject }
      );
      if (res.ok) {
        sentCount += 1;
        await db
          .prepare('UPDATE push_subscriptions SET last_sent_at = ?, last_error = NULL, updated_at = ? WHERE id = ?')
          .bind(now, now, subId)
          .run();
      } else {
        failedCount += 1;
        if (res.error) errors.push(res.error);
        if (res.expired) {
          removedCount += 1;
          await db
            .prepare('DELETE FROM push_subscriptions WHERE id = ?')
            .bind(subId)
            .run();
        } else {
          await db
            .prepare('UPDATE push_subscriptions SET last_error = ?, updated_at = ? WHERE id = ?')
            .bind(res.error || 'Push failed', now, subId)
            .run();
        }
      }
    })
  );

  return { sentCount, failedCount, removedCount, errors };
}

async function createD1Notification(
  db: D1Database,
  env: Env,
  input: {
    type: string;
    category?: string;
    title: string;
    description: string;
    targetRole?: 'both' | 'owner' | 'admin';
    isTest?: boolean;
    orderId?: string;
    orderNumber?: string;
    subscriberId?: string;
    customerLabel?: string;
    targetSection?: string;
    metadata?: Record<string, unknown>;
    dedupeKey?: string;
    pushUrl?: string;
  },
  waitUntil?: (promise: Promise<unknown>) => void
) {
  const id = `notif-${Date.now()}-${Math.floor(100 + Math.random() * 899)}`;
  const now = new Date().toISOString();
  const targetRole = input.targetRole || 'both';
  const category = input.category || mapNotificationCategory(input.type);
  const targetSection = input.targetSection || defaultSectionForType(input.type);

  const insertRes = await db
    .prepare(
      `INSERT INTO notifications (
        id, type, category, title, description, created_at, target_role,
        is_read_owner, is_read_admin, is_test, order_id, order_number,
        subscriber_id, customer_label, target_section, metadata_json, dedupe_key
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(dedupe_key) DO NOTHING`
    )
    .bind(
      id,
      input.type,
      category,
      input.title.trim(),
      input.description.trim(),
      now,
      targetRole,
      input.isTest ? 1 : 0,
      input.orderId || null,
      input.orderNumber || null,
      input.subscriberId || null,
      input.customerLabel || null,
      targetSection,
      input.metadata ? JSON.stringify(input.metadata) : null,
      input.dedupeKey || null
    )
    .run();

  if ((insertRes.meta?.changes || 0) === 0 && input.dedupeKey) {
    return null;
  }

  const defaultQuery =
    input.orderId || input.orderNumber
      ? `?tab=orders&order=${encodeURIComponent(input.orderNumber || input.orderId || '')}`
      : `?tab=${encodeURIComponent(targetSection)}`;
  const pushUrl = input.pushUrl || `/${targetRole === 'admin' ? 'admin' : 'owner'}${defaultQuery}`;

  const ownerUnreadRow = await db
    .prepare(
      "SELECT COUNT(*) as cnt FROM notifications WHERE is_read_owner = 0 AND (target_role = 'both' OR target_role = 'owner')"
    )
    .first<{ cnt: number }>();
  const adminUnreadRow = await db
    .prepare(
      "SELECT COUNT(*) as cnt FROM notifications WHERE is_read_admin = 0 AND (target_role = 'both' OR target_role = 'admin')"
    )
    .first<{ cnt: number }>();

  const ownerUnread = Number(ownerUnreadRow?.cnt || 1);
  const adminUnread = Number(adminUnreadRow?.cnt || 1);

  const pushPromise = dispatchWebPushToStaff(db, env, targetRole, {
    title: input.title,
    body: input.description,
    url: pushUrl,
    tag: input.dedupeKey || id,
    notificationId: id,
    orderNumber: input.orderNumber,
    type: input.type,
    badgeCount: targetRole === 'admin' ? adminUnread : ownerUnread,
    badgeCountByRole: { owner: ownerUnread, admin: adminUnread },
  }).catch(() => {});

  if (waitUntil) {
    waitUntil(pushPromise);
  } else {
    await pushPromise;
  }

  return d1RowToNotification(
    {
      id,
      type: input.type,
      category,
      title: input.title.trim(),
      description: input.description.trim(),
      created_at: now,
      target_role: targetRole,
      is_read_owner: 0,
      is_read_admin: 0,
      is_test: input.isTest ? 1 : 0,
      order_id: input.orderId || null,
      order_number: input.orderNumber || null,
      subscriber_id: input.subscriberId || null,
      customer_label: input.customerLabel || null,
      target_section: targetSection,
      metadata_json: input.metadata ? JSON.stringify(input.metadata) : null,
    },
    'admin'
  );
}

async function appendD1OrderHistory(
  db: D1Database,
  entry: {
    orderId: string;
    orderNumber: string;
    eventType: string;
    actorRole: string;
    actorEmail?: string;
    details: string;
    metadata?: Record<string, unknown>;
  }
) {
  const id = `oh-${Date.now()}-${Math.floor(100 + Math.random() * 899)}`;
  await db
    .prepare(
      `INSERT INTO order_history (
        id, order_id, order_number, event_type, actor_role, actor_email, details, metadata_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id,
      entry.orderId,
      entry.orderNumber,
      entry.eventType,
      entry.actorRole,
      entry.actorEmail || null,
      entry.details,
      entry.metadata ? JSON.stringify(entry.metadata) : null,
      new Date().toISOString()
    )
    .run();
}

async function releaseD1PreOrderCapacityOnce(
  db: D1Database,
  orderId: string,
  actor: { role: string; email?: string }
): Promise<boolean> {
  const now = new Date().toISOString();
  const claim = await db
    .prepare(
      `UPDATE orders
       SET preorder_capacity_state = 'released', updated_at = ?
       WHERE id = ? AND is_preorder = 1 AND preorder_capacity_state = 'reserved'`
    )
    .bind(now, orderId)
    .run();
  if ((claim.meta?.changes || 0) !== 1) return false;

  const row = await db
    .prepare('SELECT id, order_number, items_json FROM orders WHERE id = ?')
    .bind(orderId)
    .first<{ id: string; order_number: string; items_json: string }>();
  if (!row) return false;

  const items = safeJsonParse<
    Array<{ productId?: string; id?: string; quantity?: number; isPreOrder?: boolean }>
  >(row.items_json, []);
  for (const item of items) {
    if (item.isPreOrder === false) continue;
    const pid = String(item.productId || item.id || '').trim();
    const qty = Math.max(0, Math.floor(Number(item.quantity) || 0));
    if (pid && qty > 0) {
      await db
        .prepare(
          'UPDATE products SET pre_order_reserved = MAX(0, pre_order_reserved - ?), updated_at = ? WHERE id = ?'
        )
        .bind(qty, now, pid)
        .run();
    }
  }

  await appendD1OrderHistory(db, {
    orderId: row.id,
    orderNumber: row.order_number,
    eventType: 'preorder_capacity_released',
    actorRole: actor.role,
    actorEmail: actor.email,
    details: 'Released reserved pre-order slot(s) back to availability.',
  });
  return true;
}

async function cancelD1OrderAtomically(
  db: D1Database,
  env: Env,
  orderIdOrNumber: string,
  actor: { role: 'owner' | 'admin'; email: string },
  reason: string,
  waitUntil?: (promise: Promise<unknown>) => void
) {
  const existingRow = await db
    .prepare('SELECT * FROM orders WHERE id = ? OR order_number = ?')
    .bind(orderIdOrNumber, orderIdOrNumber)
    .first<Record<string, unknown>>();

  if (!existingRow) {
    return { found: false as const, inventoryRestoredNow: false, order: null };
  }

  const orderId = String(existingRow.id);
  const orderNumber = String(existingRow.order_number);
  if (String(existingRow.status) === 'cancelled') {
    return {
      found: true as const,
      alreadyCancelled: true,
      inventoryRestoredNow: false,
      order: d1RowToOrder(existingRow),
    };
  }

  const now = new Date().toISOString();
  const cleanReason = reason.trim() || `Cancelled by ${actor.role}`;

  await db
    .prepare(
      `UPDATE orders
       SET status = 'cancelled',
           fulfillment_status = 'cancelled',
           cancelled_at = ?,
           cancelled_by = ?,
           cancellation_reason = ?,
           updated_at = ?
       WHERE id = ?`
    )
    .bind(now, actor.email || actor.role, cleanReason, now, orderId)
    .run();

  await releaseD1PreOrderCapacityOnce(db, orderId, actor);

  // Atomically restore product stock exactly ONCE only if inventory_deducted = 1 AND inventory_restored = 0
  let inventoryRestoredNow = false;
  const restoreClaim = await db
    .prepare(
      `UPDATE orders
       SET inventory_restored = 1, updated_at = ?
       WHERE id = ? AND inventory_deducted = 1 AND inventory_restored = 0`
    )
    .bind(now, orderId)
    .run();

  if ((restoreClaim.meta?.changes || 0) === 1) {
    inventoryRestoredNow = true;
    const items = safeJsonParse<
      Array<{ productId?: string; id?: string; quantity?: number; isPreOrder?: boolean }>
    >(existingRow.items_json, []);
    for (const item of items) {
      if (item.isPreOrder) continue;
      const pid = String(item.productId || item.id || '').trim();
      const qty = Math.max(0, Math.floor(Number(item.quantity) || 0));
      if (pid && qty > 0) {
        await db
          .prepare('UPDATE products SET stock = stock + ?, updated_at = ? WHERE id = ?')
          .bind(qty, now, pid)
          .run();
      }
    }
    await appendD1OrderHistory(db, {
      orderId,
      orderNumber,
      eventType: 'inventory_restored',
      actorRole: actor.role,
      actorEmail: actor.email,
      details: `Restored stock automatically upon cancellation (${items.length} line item(s)).`,
    });
  }

  await appendD1OrderHistory(db, {
    orderId,
    orderNumber,
    eventType: 'order_cancelled',
    actorRole: actor.role,
    actorEmail: actor.email,
    details: cleanReason,
    metadata: {
      paymentStatusPreserved: String(existingRow.payment_status),
      inventoryRestoredNow,
    },
  });

  await createD1Notification(
    db,
    env,
    {
      type: 'order_cancelled',
      category: 'cancellations',
      title: `Order Cancelled — ${orderNumber}`,
      description: `${String(existingRow.customer_name || 'Customer')} • ${cleanReason}${
        inventoryRestoredNow ? ' • Stock restored.' : ''
      }`,
      orderId,
      orderNumber,
      customerLabel: String(existingRow.customer_name || ''),
      targetSection: Boolean(existingRow.is_preorder) ? 'preorders' : 'orders',
      dedupeKey: `order_cancelled:${orderNumber}:${now.slice(0, 16)}`,
    },
    waitUntil
  );

  const updatedRow = await db
    .prepare('SELECT * FROM orders WHERE id = ?')
    .bind(orderId)
    .first<Record<string, unknown>>();

  return {
    found: true as const,
    alreadyCancelled: false,
    inventoryRestoredNow,
    order: updatedRow ? d1RowToOrder(updatedRow) : null,
  };
}

export async function onRequest(context: {
  request: Request;
  env: Env;
  params: { path?: string[] };
  waitUntil?: (promise: Promise<unknown>) => void;
}): Promise<Response> {
  const { request, env, waitUntil } = context;
  allowedOriginsByRequest.set(request, parseAllowedOrigins(env));
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/$/, '') || '/';
  const method = request.method.toUpperCase();

  if (method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        ...buildSameOriginCorsHeaders(request),
        'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Requested-With, X-Cron-Secret, X-Crescent-Role',
      },
    });
  }

  if (env.DB) {
    try {
      await ensureD1Tables(env.DB);
    } catch (err) {
      return jsonResponse(
        request,
        { error: `Database initialization failed: ${err instanceof Error ? err.message : 'D1 error'}` },
        500
      );
    }
  }

  // =========================================================================
  // 0. PUBLIC IMAGE SERVING FROM CLOUDFLARE R2
  // =========================================================================
  if (path.startsWith('/api/uploads/') && method === 'GET') {
    const filename = path.replace('/api/uploads/', '').trim();
    if (!filename || filename.includes('..') || filename.includes('/') || filename.includes('\\')) {
      return new Response('Invalid image filename.', { status: 400 });
    }

    if (env.IMAGES_BUCKET) {
      try {
        const object = await env.IMAGES_BUCKET.get(filename);
        if (!object) {
          return new Response('Image not found in R2 storage.', { status: 404 });
        }
        let contentType = object.httpMetadata?.contentType || 'image/webp';
        if (filename.endsWith('.png')) contentType = 'image/png';
        else if (filename.endsWith('.jpg') || filename.endsWith('.jpeg')) contentType = 'image/jpeg';
        else if (filename.endsWith('.webp')) contentType = 'image/webp';

        return new Response(object.body, {
          status: 200,
          headers: {
            'Content-Type': contentType,
            'Cache-Control': 'public, max-age=31536000, immutable',
            ETag: object.etag,
            ...buildSameOriginCorsHeaders(request),
          },
        });
      } catch (err) {
        return new Response(
          `Failed to retrieve image from R2: ${err instanceof Error ? err.message : 'Unknown'}`,
          { status: 500 }
        );
      }
    }

    return new Response(
      'Cloudflare R2 bucket IMAGES_BUCKET is not bound in Pages project settings.',
      { status: 503 }
    );
  }

  const csrfFail = verifyMutationHeader(request, path);
  if (csrfFail) return csrfFail;

  const secret = getEdgeSecret(env);
  const envAdminEmail = (env.ADMIN_EMAIL || '').trim().toLowerCase();
  const envAdminPass = (env.ADMIN_PASSWORD || '').trim();
  const envOwnerEmail = (env.OWNER_EMAIL || '').trim().toLowerCase();
  const envOwnerPass = (env.OWNER_PASSWORD || '').trim();

  // =========================================================================
  // 1. PRODUCT IMAGE UPLOAD (CLOUDFLARE R2)
  // =========================================================================
  if (path === '/api/club/admin/upload' && method === 'POST') {
    if (!secret) {
      return jsonResponse(
        request,
        { error: 'SESSION_SECRET (>= 32 chars) must be configured in Cloudflare Pages Secrets.' },
        503
      );
    }
    const adminCheck = await authenticateRole(request, ['admin'], secret);
    if ('error' in adminCheck) return adminCheck.error;
    const staffAuth = adminCheck.auth;

    const body = (await request.json().catch(() => ({}))) as {
      dataUrl?: string;
      prefix?: string;
    };
    const dataUrl = typeof body.dataUrl === 'string' ? body.dataUrl.trim() : '';
    const prefix =
      (typeof body.prefix === 'string' ? body.prefix.trim() : 'product').replace(
        /[^a-zA-Z0-9_-]/g,
        ''
      ) || 'product';

    if (!dataUrl.startsWith('data:image/')) {
      return jsonResponse(request, { error: 'Invalid image payload. Must be a valid image Data URL.' }, 400);
    }

    const match = /^data:(image\/(png|jpeg|jpg|webp));base64,(.+)$/i.exec(dataUrl);
    if (!match) {
      return jsonResponse(
        request,
        { error: 'Unsupported image format. Allowed formats: PNG, JPG, JPEG, WebP.' },
        400
      );
    }

    const mime = match[1].toLowerCase();
    const rawExt = match[2].toLowerCase();
    const ext = rawExt === 'jpeg' ? 'jpg' : rawExt;
    const base64Data = match[3];

    let binaryData: Uint8Array;
    try {
      const binaryString = atob(base64Data);
      binaryData = new Uint8Array(binaryString.length);
      for (let i = 0; i < binaryString.length; i++) {
        binaryData[i] = binaryString.charCodeAt(i);
      }
    } catch {
      return jsonResponse(request, { error: 'Corrupted image base64 data.' }, 400);
    }

    const MAX_BYTES = 10 * 1024 * 1024;
    if (binaryData.length > MAX_BYTES) {
      return jsonResponse(request, { error: 'Image exceeds maximum allowable size (10 MB).' }, 400);
    }

    const uniqueId = Array.from(crypto.getRandomValues(new Uint8Array(6)))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    const filename = `${prefix}-${Date.now()}-${uniqueId}.${ext}`;

    if (env.IMAGES_BUCKET) {
      try {
        const uploadedAt = new Date().toISOString();
        await env.IMAGES_BUCKET.put(filename, binaryData, {
          httpMetadata: {
            contentType: mime,
            cacheControl: 'public, max-age=31536000, immutable',
          },
          customMetadata: {
            uploader: staffAuth.email,
            uploadedAt,
          },
        });
        if (env.DB) {
          try {
            const existingLibrary = await getD1Setting<AssetLibraryItem[]>(
              env.DB,
              'asset_library',
              []
            );
            const nextEntry: AssetLibraryItem = {
              key: filename,
              filename,
              url: `/api/uploads/${filename}`,
              size: binaryData.length,
              contentType: mime,
              uploadedAt,
              provider: 'r2',
              inUse: false,
              usageRefs: [],
            };
            const deduped = [
              nextEntry,
              ...(Array.isArray(existingLibrary)
                ? existingLibrary.filter((item) => item.filename !== filename)
                : []),
            ].slice(0, 250);
            await setD1Setting(env.DB, 'asset_library', deduped);
          } catch {
            // Non-fatal metadata index update
          }
        }
        return jsonResponse(request, {
          ok: true,
          url: `/api/uploads/${filename}`,
          filename,
          size: binaryData.length,
          mime,
          provider: 'cloudflare_r2',
        });
      } catch (err) {
        return jsonResponse(
          request,
          {
            error: `Failed to store image in Cloudflare R2: ${
              err instanceof Error ? err.message : 'Storage error'
            }`,
          },
          500
        );
      }
    }

    return jsonResponse(
      request,
      {
        error:
          'Cloudflare R2 bucket IMAGES_BUCKET is not bound in Pages project settings.',
        needsBinding: true,
      },
      503
    );
  }

  // =========================================================================
  // 2. CENTRAL STOREFRONT STATE & SETTINGS (CLOUDFLARE D1)
  // =========================================================================
  if (path === '/api/club/state' && method === 'GET') {
    if (!env.DB) {
      return jsonResponse(request, {
        ok: true,
        source: 'edge_stateless',
        hasD1: false,
        initialized: false,
        locked: true,
        storeOpen: false,
        productsRedacted: true,
        settings: null,
        integrations: null,
        products: [],
        accessPasswords: [],
      });
    }

    try {
      const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
      const accessAuth = staffAuth || (await extractAuth(request, ['early_access'], secret));

      const settings = await getD1Setting<Record<string, unknown> | null>(env.DB, 'general', null);
      const integrations = await getD1Setting<Record<string, unknown> | null>(
        env.DB,
        'integrations',
        null
      );
      const catalogMeta = await getD1Setting<{ initialized?: boolean } | null>(
        env.DB,
        'catalog_meta',
        null
      );

      const productRows = await env.DB.prepare(
        'SELECT * FROM products ORDER BY featured DESC, created_at DESC'
      ).all<Record<string, unknown>>();
      const allProducts = (productRows.results || []).map(d1RowToProduct);
      const visibleProducts = staffAuth
        ? allProducts
        : allProducts.filter((p) => p.active !== false);

      let accessPasswords: Array<Record<string, unknown>> = [];
      if (staffAuth) {
        const passwordRows = await env.DB.prepare(
          'SELECT id, code, label, active, expires_at, created_at, usage_count FROM access_passwords ORDER BY created_at DESC'
        ).all<Record<string, unknown>>();
        accessPasswords = (passwordRows.results || []).map((r) => ({
          id: String(r.id),
          code: String(r.code),
          label: String(r.label),
          active: Boolean(r.active),
          expiresAt: r.expires_at ? String(r.expires_at) : undefined,
          createdAt: String(r.created_at),
          usageCount: Number(r.usage_count) || 0,
        }));
      }

      const storeOpen = settings ? settings.storeOpen !== false : true;
      const lockStorefront = settings ? settings.lockStorefront !== false : true;
      const isGated = storeOpen === false || lockStorefront === true;
      const redactProducts = isGated && !accessAuth;

      const publicSettings = settings
        ? staffAuth
          ? settings
          : (() => {
              const copy = { ...settings };
              delete copy.ownerNotificationPrefs;
              return copy;
            })()
        : null;

      return jsonResponse(request, {
        ok: true,
        source: 'cloudflare_d1',
        hasD1: true,
        initialized: Boolean(catalogMeta?.initialized) || allProducts.length > 0 || settings !== null,
        locked: lockStorefront,
        storeOpen,
        productsRedacted: redactProducts,
        settings: publicSettings,
        integrations,
        products: redactProducts ? [] : visibleProducts,
        accessPasswords,
      });
    } catch (err) {
      return jsonResponse(
        request,
        {
          ok: false,
          hasD1: true,
          error: err instanceof Error ? err.message : 'D1 query failed',
        },
        500
      );
    }
  }

  if (path === '/api/club/admin/settings' && method === 'PUT') {
    const adminCheck = await authenticateRole(request, ['admin'], secret);
    if ('error' in adminCheck) return adminCheck.error;
    if (!env.DB) {
      return jsonResponse(request, { error: 'Cloudflare D1 binding DB is not bound.' }, 503);
    }
    const body = (await request.json().catch(() => ({}))) as {
      settings?: Record<string, unknown>;
    };
    const settingsObj = body.settings || (body as Record<string, unknown>);
    if (!settingsObj || typeof settingsObj !== 'object') {
      return jsonResponse(request, { error: 'Valid settings object is required.' }, 400);
    }
    const existingSettings = await getD1Setting<Record<string, unknown> | null>(env.DB, 'general', null);
    const mergedSettings = mergeAdminSettingsPreservingOwner(existingSettings, settingsObj);
    await setD1Setting(env.DB, 'general', mergedSettings);
    await markD1CatalogInitialized(env.DB);
    return jsonResponse(request, { ok: true, settings: mergedSettings });
  }

  // =========================================================================
  // 2B. WEBSITE EDITOR DRAFT / PUBLISH / VERSION HISTORY & R2 ASSET LIBRARY
  // =========================================================================
  if (path === '/api/club/sitemap.xml' && method === 'GET') {
    const reqOrigin = new URL(request.url).origin;
    const settings = env.DB
      ? await getD1Setting<Partial<StoreSettings> | null>(env.DB, 'general', null)
      : null;
    const xml = buildDynamicSitemapXml(reqOrigin, settings);
    return new Response(xml, {
      status: 200,
      headers: {
        'Content-Type': 'application/xml; charset=utf-8',
        'Cache-Control': 'public, max-age=300',
        ...buildSameOriginCorsHeaders(request),
      },
    });
  }

  if (path === '/api/club/admin/website-editor' && method === 'GET') {
    const adminCheck = await authenticateRole(request, ['admin'], secret);
    if ('error' in adminCheck) return adminCheck.error;
    if (!env.DB) {
      return jsonResponse(request, { error: 'Cloudflare D1 binding DB is not bound.' }, 503);
    }
    const publishedSettings = await getD1Setting<Partial<StoreSettings> | null>(
      env.DB,
      'general',
      null
    );
    const draftRecord = await getD1Setting<WebsiteEditorDraft | null>(
      env.DB,
      'website_editor_draft',
      null
    );
    const versions = await getD1Setting<WebsiteEditorVersion[]>(
      env.DB,
      'website_editor_versions',
      []
    );
    return jsonResponse(request, {
      ok: true,
      publishedSettings,
      draftSettings: draftRecord?.settings ?? null,
      hasDraft: Boolean(draftRecord?.settings),
      updatedAt: draftRecord?.updatedAt ?? null,
      updatedBy: draftRecord?.updatedBy ?? null,
      versions: Array.isArray(versions) ? versions : [],
    });
  }

  if (path === '/api/club/admin/website-editor/draft' && method === 'PUT') {
    const adminCheck = await authenticateRole(request, ['admin'], secret);
    if ('error' in adminCheck) return adminCheck.error;
    if (!env.DB) {
      return jsonResponse(request, { error: 'Cloudflare D1 binding DB is not bound.' }, 503);
    }
    const body = (await request.json().catch(() => ({}))) as {
      settings?: Record<string, unknown>;
    };
    const rawSettings = body.settings || (body as Record<string, unknown>);
    if (!rawSettings || typeof rawSettings !== 'object') {
      return jsonResponse(request, { error: 'Valid draft settings object is required.' }, 400);
    }
    const sanitizedDraft = stripOwnerSettingsKeys(rawSettings);
    const updatedAt = new Date().toISOString();
    const draftRecord: WebsiteEditorDraft = {
      settings: sanitizedDraft as Partial<StoreSettings>,
      updatedAt,
      updatedBy: adminCheck.auth.email,
    };
    await setD1Setting(env.DB, 'website_editor_draft', draftRecord);
    return jsonResponse(request, {
      ok: true,
      draftSettings: draftRecord.settings,
      updatedAt,
      updatedBy: draftRecord.updatedBy,
    });
  }

  if (path === '/api/club/admin/website-editor/draft' && method === 'DELETE') {
    const adminCheck = await authenticateRole(request, ['admin'], secret);
    if ('error' in adminCheck) return adminCheck.error;
    if (!env.DB) {
      return jsonResponse(request, { error: 'Cloudflare D1 binding DB is not bound.' }, 503);
    }
    await deleteD1Setting(env.DB, 'website_editor_draft');
    return jsonResponse(request, { ok: true, discarded: true });
  }

  if (path === '/api/club/admin/website-editor/publish' && method === 'POST') {
    const adminCheck = await authenticateRole(request, ['admin'], secret);
    if ('error' in adminCheck) return adminCheck.error;
    if (!env.DB) {
      return jsonResponse(request, { error: 'Cloudflare D1 binding DB is not bound.' }, 503);
    }
    const body = (await request.json().catch(() => ({}))) as {
      settings?: Record<string, unknown>;
      note?: string;
    };
    const draftRecord = await getD1Setting<WebsiteEditorDraft | null>(
      env.DB,
      'website_editor_draft',
      null
    );
    const candidateSettings =
      body.settings && typeof body.settings === 'object'
        ? body.settings
        : (draftRecord?.settings as Record<string, unknown> | undefined);
    if (!candidateSettings) {
      return jsonResponse(
        request,
        { error: 'No draft or settings payload found to publish.' },
        400
      );
    }
    const existingSettings = await getD1Setting<Record<string, unknown> | null>(
      env.DB,
      'general',
      null
    );
    const mergedSettings = mergeAdminSettingsPreservingOwner(
      existingSettings,
      candidateSettings
    ) as unknown as StoreSettings;

    const existingVersions = await getD1Setting<WebsiteEditorVersion[]>(
      env.DB,
      'website_editor_versions',
      []
    );
    const nextVersion = buildPublishedVersionRecord({
      previousLive: existingSettings as Partial<StoreSettings> | null,
      nextLive: mergedSettings,
      existingVersions: Array.isArray(existingVersions) ? existingVersions : [],
      publishedBy: adminCheck.auth.email,
      note: body.note,
    });
    const nextVersions = [
      nextVersion,
      ...(Array.isArray(existingVersions) ? existingVersions : []),
    ].slice(0, 25);

    await setD1Setting(env.DB, 'general', mergedSettings);
    await setD1Setting(env.DB, 'website_editor_versions', nextVersions);
    await deleteD1Setting(env.DB, 'website_editor_draft');
    await markD1CatalogInitialized(env.DB);

    return jsonResponse(request, {
      ok: true,
      settings: mergedSettings,
      version: nextVersion,
      versions: nextVersions,
    });
  }

  if (path.startsWith('/api/club/admin/website-editor/restore/') && method === 'POST') {
    const adminCheck = await authenticateRole(request, ['admin'], secret);
    if ('error' in adminCheck) return adminCheck.error;
    if (!env.DB) {
      return jsonResponse(request, { error: 'Cloudflare D1 binding DB is not bound.' }, 503);
    }
    const versionId = decodeURIComponent(
      path.slice('/api/club/admin/website-editor/restore/'.length)
    ).trim();
    const versions = await getD1Setting<WebsiteEditorVersion[]>(
      env.DB,
      'website_editor_versions',
      []
    );
    const target = (Array.isArray(versions) ? versions : []).find((v) => v.id === versionId);
    if (!target) {
      return jsonResponse(request, { error: 'Version snapshot not found.' }, 404);
    }
    const body = (await request.json().catch(() => ({}))) as {
      mode?: 'publish' | 'draft';
    };
    const restoreMode = body.mode === 'draft' ? 'draft' : 'publish';

    if (restoreMode === 'draft') {
      const sanitized = stripOwnerSettingsKeys(
        target.snapshot as unknown as Record<string, unknown>
      );
      const draftRecord: WebsiteEditorDraft = {
        settings: sanitized as Partial<StoreSettings>,
        updatedAt: new Date().toISOString(),
        updatedBy: adminCheck.auth.email,
      };
      await setD1Setting(env.DB, 'website_editor_draft', draftRecord);
      return jsonResponse(request, {
        ok: true,
        mode: 'draft',
        draftSettings: draftRecord.settings,
        restoredFromVersion: target.versionNumber,
      });
    }

    const existingSettings = await getD1Setting<Record<string, unknown> | null>(
      env.DB,
      'general',
      null
    );
    const mergedSettings = mergeAdminSettingsPreservingOwner(
      existingSettings,
      target.snapshot as unknown as Record<string, unknown>
    ) as unknown as StoreSettings;

    const restoredVersion = buildPublishedVersionRecord({
      previousLive: existingSettings as Partial<StoreSettings> | null,
      nextLive: mergedSettings,
      existingVersions: versions,
      publishedBy: adminCheck.auth.email,
      note: `Restored from v${target.versionNumber}`,
    });
    const nextVersions = [restoredVersion, ...versions].slice(0, 25);

    await setD1Setting(env.DB, 'general', mergedSettings);
    await setD1Setting(env.DB, 'website_editor_versions', nextVersions);
    await deleteD1Setting(env.DB, 'website_editor_draft');
    await markD1CatalogInitialized(env.DB);

    return jsonResponse(request, {
      ok: true,
      mode: 'publish',
      settings: mergedSettings,
      version: restoredVersion,
      versions: nextVersions,
    });
  }

  if (path === '/api/club/admin/assets' && method === 'GET') {
    const adminCheck = await authenticateRole(request, ['admin'], secret);
    if ('error' in adminCheck) return adminCheck.error;
    if (!env.DB) {
      return jsonResponse(request, { error: 'Cloudflare D1 binding DB is not bound.' }, 503);
    }

    const productRows = await env.DB.prepare('SELECT * FROM products').all<
      Record<string, unknown>
    >();
    const allProducts = (productRows.results || []).map(d1RowToProduct);
    const publishedSettings = await getD1Setting<Partial<StoreSettings> | null>(
      env.DB,
      'general',
      null
    );
    const draftRecord = await getD1Setting<WebsiteEditorDraft | null>(
      env.DB,
      'website_editor_draft',
      null
    );
    const indexedAssets = await getD1Setting<AssetLibraryItem[]>(
      env.DB,
      'asset_library',
      []
    );

    const byFilename = new Map<string, AssetLibraryItem>();
    for (const item of Array.isArray(indexedAssets) ? indexedAssets : []) {
      if (item?.filename) {
        byFilename.set(item.filename, item);
      }
    }

    if (env.IMAGES_BUCKET && typeof env.IMAGES_BUCKET.list === 'function') {
      try {
        const listed = await env.IMAGES_BUCKET.list({ limit: 250 });
        for (const obj of listed.objects || []) {
          const filename = obj.key;
          if (!isValidAssetFilename(filename)) continue;
          const prev = byFilename.get(filename);
          byFilename.set(filename, {
            key: obj.key,
            filename,
            url: `/api/uploads/${filename}`,
            size: obj.size ?? prev?.size ?? 0,
            contentType:
              obj.httpMetadata?.contentType ||
              prev?.contentType ||
              (filename.endsWith('.png')
                ? 'image/png'
                : filename.endsWith('.webp')
                ? 'image/webp'
                : 'image/jpeg'),
            uploadedAt: obj.uploaded
              ? obj.uploaded.toISOString()
              : prev?.uploadedAt || new Date().toISOString(),
            provider: 'r2',
            inUse: false,
            usageRefs: [],
          });
        }
      } catch {
        // Fallback to D1 asset_library index if list fails
      }
    }

    const assets: AssetLibraryItem[] = Array.from(byFilename.values())
      .map((item) => {
        const usageRefs = findAssetUsageRefs(
          item.filename,
          allProducts as unknown as Array<Record<string, unknown>>,
          publishedSettings,
          draftRecord?.settings
        );
        return {
          ...item,
          inUse: usageRefs.length > 0,
          usageRefs,
        };
      })
      .sort(
        (a, b) => Date.parse(b.uploadedAt || '') - Date.parse(a.uploadedAt || '')
      );

    return jsonResponse(request, {
      ok: true,
      provider: env.IMAGES_BUCKET ? 'r2' : 'none',
      assets,
    });
  }

  if (path.startsWith('/api/club/admin/assets/') && method === 'DELETE') {
    const adminCheck = await authenticateRole(request, ['admin'], secret);
    if ('error' in adminCheck) return adminCheck.error;
    if (!env.DB) {
      return jsonResponse(request, { error: 'Cloudflare D1 binding DB is not bound.' }, 503);
    }

    const filename = decodeURIComponent(
      path.slice('/api/club/admin/assets/'.length)
    ).trim();
    if (!isValidAssetFilename(filename)) {
      return jsonResponse(request, { error: 'Invalid asset filename.' }, 400);
    }

    const force = url.searchParams.get('force') === 'true';
    const productRows = await env.DB.prepare('SELECT * FROM products').all<
      Record<string, unknown>
    >();
    const allProducts = (productRows.results || []).map(d1RowToProduct);
    const publishedSettings = await getD1Setting<Partial<StoreSettings> | null>(
      env.DB,
      'general',
      null
    );
    const draftRecord = await getD1Setting<WebsiteEditorDraft | null>(
      env.DB,
      'website_editor_draft',
      null
    );

    const usageRefs = findAssetUsageRefs(
      filename,
      allProducts as unknown as Array<Record<string, unknown>>,
      publishedSettings,
      draftRecord?.settings
    );
    if (usageRefs.length > 0 && !force) {
      return jsonResponse(
        request,
        {
          ok: false,
          inUse: true,
          usageRefs,
          error:
            'Asset is currently referenced in active products or website settings. Confirm force deletion to remove it.',
        },
        409
      );
    }

    if (env.IMAGES_BUCKET) {
      await env.IMAGES_BUCKET.delete(filename);
    }
    const existingLibrary = await getD1Setting<AssetLibraryItem[]>(
      env.DB,
      'asset_library',
      []
    );
    const filteredLibrary = (Array.isArray(existingLibrary) ? existingLibrary : []).filter(
      (item) => item.filename !== filename
    );
    await setD1Setting(env.DB, 'asset_library', filteredLibrary);

    return jsonResponse(request, {
      ok: true,
      deletedFilename: filename,
      forced: force && usageRefs.length > 0,
    });
  }

  if (path === '/api/club/admin/sync-state' && method === 'POST') {
    const adminCheck = await authenticateRole(request, ['admin'], secret);
    if ('error' in adminCheck) return adminCheck.error;
    if (!env.DB) {
      return jsonResponse(
        request,
        { error: 'Cloudflare D1 database binding DB is not bound.' },
        503
      );
    }

    const body = (await request.json().catch(() => ({}))) as {
      settings?: Record<string, unknown>;
      integrations?: Record<string, unknown>;
      products?: Array<Record<string, unknown>>;
      accessPasswords?: Array<Record<string, unknown>>;
    };

    const now = new Date().toISOString();

    if (body.settings && typeof body.settings === 'object') {
      const existingSettings = await getD1Setting<Record<string, unknown> | null>(env.DB, 'general', null);
      const mergedSettings = mergeAdminSettingsPreservingOwner(existingSettings, body.settings);
      await setD1Setting(env.DB, 'general', mergedSettings);
    }
    if (body.integrations && typeof body.integrations === 'object') {
      await setD1Setting(env.DB, 'integrations', body.integrations);
    }

    const currentSettingsForSync = await getD1Setting<Record<string, unknown> | null>(
      env.DB,
      'general',
      null
    );
    const globalPreOrderLockedForSync = Boolean(
      normalizeOwnerPreOrderSettings(currentSettingsForSync?.ownerPreOrderSettings)
        .ownerLockProductPreOrderEdits
    );

    let productCount = 0;
    if (Array.isArray(body.products) && body.products.length > 0) {
      const stmts: D1PreparedStatement[] = [];
      for (const p of body.products) {
        if (!p.id || !p.title) continue;
        const gallery = Array.isArray(p.gallery)
          ? p.gallery.filter((x): x is string => typeof x === 'string' && Boolean(x.trim()))
          : [];
        const imgUrl = String(p.imageUrl || '').trim() || gallery[0] || '';
        const sizes = Array.isArray(p.sizes) ? p.sizes : ['S', 'M', 'L', 'XL'];
        const incomingPre = normalizeProductPreOrderConfig(p.preOrder);
        stmts.push(
          env.DB.prepare(
            `INSERT INTO products (
              id, title, category, description, image_url, back_image_url, gallery_json,
              price, on_sale, old_price, sale_price, sizes_json, stock, featured, active,
              is_mystery, mystery_config_json,
              pre_order_enabled, pre_order_max, pre_order_reserved, pre_order_start_at, pre_order_end_at, pre_order_ship_date, pre_order_owner_locked,
              created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 0, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              title = excluded.title, category = excluded.category, description = excluded.description,
              image_url = excluded.image_url, back_image_url = excluded.back_image_url, gallery_json = excluded.gallery_json,
              price = excluded.price, on_sale = excluded.on_sale, old_price = excluded.old_price, sale_price = excluded.sale_price,
              sizes_json = excluded.sizes_json, stock = excluded.stock, featured = excluded.featured,
              active = excluded.active,
              is_mystery = excluded.is_mystery,
              mystery_config_json = excluded.mystery_config_json,
              pre_order_enabled = CASE WHEN (? = 1 OR products.pre_order_owner_locked = 1) THEN products.pre_order_enabled ELSE excluded.pre_order_enabled END,
              pre_order_max = CASE WHEN (? = 1 OR products.pre_order_owner_locked = 1) THEN products.pre_order_max ELSE excluded.pre_order_max END,
              pre_order_start_at = CASE WHEN (? = 1 OR products.pre_order_owner_locked = 1) THEN products.pre_order_start_at ELSE excluded.pre_order_start_at END,
              pre_order_end_at = CASE WHEN (? = 1 OR products.pre_order_owner_locked = 1) THEN products.pre_order_end_at ELSE excluded.pre_order_end_at END,
              pre_order_ship_date = CASE WHEN (? = 1 OR products.pre_order_owner_locked = 1) THEN products.pre_order_ship_date ELSE excluded.pre_order_ship_date END,
              updated_at = excluded.updated_at`
          ).bind(
            String(p.id),
            String(p.title).trim(),
            String(p.category || 'SHELLS'),
            String(p.description || ''),
            imgUrl,
            p.backImageUrl ? String(p.backImageUrl) : null,
            JSON.stringify(gallery.length > 0 ? gallery : imgUrl ? [imgUrl] : []),
            Math.max(0, Number(p.price) || 0),
            p.onSale ? 1 : 0,
            Math.max(0, Number(p.oldPrice) || 0),
            Math.max(0, Number(p.salePrice) || 0),
            JSON.stringify(sizes),
            Math.max(0, Math.floor(Number(p.stock) || 0)),
            p.featured ? 1 : 0,
            p.active !== false ? 1 : 0,
            p.isMystery ? 1 : 0,
            JSON.stringify({
              ...(p.mysteryConfig && typeof p.mysteryConfig === 'object' ? p.mysteryConfig : {}),
              ...(typeof p.imageScale === 'number' && Number.isFinite(p.imageScale)
                ? { imageScale: p.imageScale }
                : {}),
            }),
            incomingPre.enabled ? 1 : 0,
            incomingPre.maxPreOrders,
            incomingPre.startDate || null,
            incomingPre.endDate || null,
            incomingPre.expectedShippingDate || null,
            String(p.createdAt || now),
            now,
            globalPreOrderLockedForSync ? 1 : 0,
            globalPreOrderLockedForSync ? 1 : 0,
            globalPreOrderLockedForSync ? 1 : 0,
            globalPreOrderLockedForSync ? 1 : 0,
            globalPreOrderLockedForSync ? 1 : 0
          )
        );
      }
      if (stmts.length > 0) {
        await env.DB.batch(stmts);
        productCount = stmts.length;
      }
    }

    if (Array.isArray(body.accessPasswords) && body.accessPasswords.length > 0) {
      const pStmts: D1PreparedStatement[] = [];
      for (const pass of body.accessPasswords) {
        const code = String(pass.code || '').trim().toUpperCase();
        if (!code) continue;
        pStmts.push(
          env.DB.prepare(
            `INSERT INTO access_passwords (id, code, label, active, expires_at, created_at, usage_count)
             VALUES (?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(code) DO UPDATE SET label = excluded.label, active = excluded.active, expires_at = excluded.expires_at`
          ).bind(
            String(pass.id || `pw-${Date.now()}`),
            code,
            String(pass.label || 'Early Access Pass'),
            pass.active !== false ? 1 : 0,
            pass.expiresAt ? String(pass.expiresAt) : null,
            String(pass.createdAt || now),
            Number(pass.usageCount) || 0
          )
        );
      }
      if (pStmts.length > 0) {
        await env.DB.batch(pStmts);
      }
    }

    await markD1CatalogInitialized(env.DB);
    return jsonResponse(request, {
      ok: true,
      message: 'State successfully synchronized to Cloudflare D1.',
      syncedProductsCount: productCount,
      updatedAt: now,
    });
  }

  // =========================================================================
  // 3. PRODUCTS CATALOG MANAGEMENT (CLOUDFLARE D1)
  // =========================================================================
  if (path === '/api/club/admin/products' && (method === 'PUT' || method === 'POST')) {
    const adminCheck = await authenticateRole(request, ['admin'], secret);
    if ('error' in adminCheck) return adminCheck.error;
    if (!env.DB) {
      return jsonResponse(request, { error: 'Cloudflare D1 binding DB is not bound.' }, 503);
    }

    const body = (await request.json().catch(() => ({}))) as {
      products?: Array<Record<string, unknown>>;
      product?: Record<string, unknown>;
    };

    const products = Array.isArray(body.products)
      ? body.products
      : body.product
      ? [body.product]
      : null;

    if (!products) {
      return jsonResponse(request, { error: 'Products payload is required.' }, 400);
    }

    const currentSettings = await getD1Setting<Record<string, unknown> | null>(env.DB, 'general', null);
    const globalPreOrderLocked = Boolean(
      normalizeOwnerPreOrderSettings(currentSettings?.ownerPreOrderSettings)
        .ownerLockProductPreOrderEdits
    );
    const now = new Date().toISOString();
    const stmts: D1PreparedStatement[] = [];
    const lowStockList: Array<{ id: string; title: string; stock: number }> = [];

    for (const p of products) {
      const pid = String(p.id || '').trim();
      const title = String(p.title || '').trim();
      if (!pid || !title) continue;
      const gallery = Array.isArray(p.gallery)
        ? p.gallery.filter((x): x is string => typeof x === 'string' && Boolean(x.trim()))
        : [];
      const imgUrl = String(p.imageUrl || '').trim() || gallery[0] || '';
      const sizes = Array.isArray(p.sizes) && p.sizes.length > 0 ? p.sizes : ['S', 'M', 'L', 'XL'];
      const cleanStock = Math.max(0, Math.floor(Number(p.stock) || 0));
      const isActive = p.active !== false ? 1 : 0;
      const incomingPre = normalizeProductPreOrderConfig(p.preOrder);

      if (isActive && cleanStock <= 3) {
        lowStockList.push({ id: pid, title, stock: cleanStock });
      }

      stmts.push(
        env.DB.prepare(
          `INSERT INTO products (
            id, title, category, description, image_url, back_image_url, gallery_json,
            price, on_sale, old_price, sale_price, sizes_json, stock, featured, active,
            is_mystery, mystery_config_json,
            pre_order_enabled, pre_order_max, pre_order_reserved, pre_order_start_at, pre_order_end_at, pre_order_ship_date, pre_order_owner_locked,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 0, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            title = excluded.title, category = excluded.category, description = excluded.description,
            image_url = excluded.image_url, back_image_url = excluded.back_image_url, gallery_json = excluded.gallery_json,
            price = excluded.price, on_sale = excluded.on_sale, old_price = excluded.old_price, sale_price = excluded.sale_price,
            sizes_json = excluded.sizes_json, stock = excluded.stock, featured = excluded.featured,
            active = excluded.active,
            is_mystery = excluded.is_mystery,
            mystery_config_json = excluded.mystery_config_json,
            pre_order_enabled = CASE WHEN (? = 1 OR products.pre_order_owner_locked = 1) THEN products.pre_order_enabled ELSE excluded.pre_order_enabled END,
            pre_order_max = CASE WHEN (? = 1 OR products.pre_order_owner_locked = 1) THEN products.pre_order_max ELSE excluded.pre_order_max END,
            pre_order_start_at = CASE WHEN (? = 1 OR products.pre_order_owner_locked = 1) THEN products.pre_order_start_at ELSE excluded.pre_order_start_at END,
            pre_order_end_at = CASE WHEN (? = 1 OR products.pre_order_owner_locked = 1) THEN products.pre_order_end_at ELSE excluded.pre_order_end_at END,
            pre_order_ship_date = CASE WHEN (? = 1 OR products.pre_order_owner_locked = 1) THEN products.pre_order_ship_date ELSE excluded.pre_order_ship_date END,
            updated_at = excluded.updated_at`
        ).bind(
          pid,
          title,
          String(p.category || 'SHELLS'),
          String(p.description || ''),
          imgUrl,
          p.backImageUrl ? String(p.backImageUrl) : null,
          JSON.stringify(gallery.length > 0 ? gallery : imgUrl ? [imgUrl] : []),
          Math.max(0, Number(p.price) || 0),
          p.onSale ? 1 : 0,
          Math.max(0, Number(p.oldPrice) || 0),
          Math.max(0, Number(p.salePrice) || 0),
          JSON.stringify(sizes),
          cleanStock,
          p.featured ? 1 : 0,
          isActive,
          p.isMystery ? 1 : 0,
          JSON.stringify({
            ...(p.mysteryConfig && typeof p.mysteryConfig === 'object' ? p.mysteryConfig : {}),
            ...(typeof p.imageScale === 'number' && Number.isFinite(p.imageScale)
              ? { imageScale: p.imageScale }
              : {}),
          }),
          incomingPre.enabled ? 1 : 0,
          incomingPre.maxPreOrders,
          incomingPre.startDate || null,
          incomingPre.endDate || null,
          incomingPre.expectedShippingDate || null,
          String(p.createdAt || now),
          now,
          globalPreOrderLocked ? 1 : 0,
          globalPreOrderLocked ? 1 : 0,
          globalPreOrderLocked ? 1 : 0,
          globalPreOrderLocked ? 1 : 0,
          globalPreOrderLocked ? 1 : 0
        )
      );
    }

    if (stmts.length > 0) {
      await env.DB.batch(stmts);
    }
    await markD1CatalogInitialized(env.DB);
    if (lowStockList.length === 1) {
      const ls = lowStockList[0];
      await createD1Notification(
        env.DB,
        env,
        {
          type: 'low_stock',
          category: 'orders',
          title: ls.stock === 0 ? `Out of Stock — ${ls.title}` : `Low Stock (${ls.stock} left) — ${ls.title}`,
          description: `${ls.title} currently has ${ls.stock} unit(s) remaining in D1 inventory.`,
          targetSection: 'products',
          dedupeKey: `low_stock:${ls.id}:${ls.stock}`,
        },
        waitUntil
      );
    }
    return jsonResponse(request, { ok: true, savedCount: stmts.length });
  }

  if (path.startsWith('/api/club/admin/products/') && method === 'DELETE') {
    const adminCheck = await authenticateRole(request, ['admin'], secret);
    if ('error' in adminCheck) return adminCheck.error;
    if (!env.DB) {
      return jsonResponse(request, { error: 'Cloudflare D1 binding DB is not bound.' }, 503);
    }
    const productId = decodeURIComponent(path.replace('/api/club/admin/products/', '').trim());
    if (!productId) {
      return jsonResponse(request, { error: 'Product ID is required.' }, 400);
    }
    const existing = await env.DB.prepare('SELECT id FROM products WHERE id = ?')
      .bind(productId)
      .first<{ id: string }>();
    if (!existing) {
      return jsonResponse(request, { error: 'Product not found.' }, 404);
    }
    await env.DB.prepare('DELETE FROM products WHERE id = ?').bind(productId).run();
    await markD1CatalogInitialized(env.DB);
    return jsonResponse(request, { ok: true, deletedId: productId });
  }

  if (path === '/api/club/admin/products' && method === 'DELETE') {
    const adminCheck = await authenticateRole(request, ['admin'], secret);
    if ('error' in adminCheck) return adminCheck.error;
    if (!env.DB) {
      return jsonResponse(request, { error: 'Cloudflare D1 binding DB is not bound.' }, 503);
    }
    const body = (await request.json().catch(() => ({}))) as { id?: string };
    const productId = String(body.id || url.searchParams.get('id') || '').trim();
    if (!productId) {
      return jsonResponse(request, { error: 'Product ID is required.' }, 400);
    }
    const existing = await env.DB.prepare('SELECT id FROM products WHERE id = ?')
      .bind(productId)
      .first<{ id: string }>();
    if (!existing) {
      return jsonResponse(request, { error: 'Product not found.' }, 404);
    }
    await env.DB.prepare('DELETE FROM products WHERE id = ?').bind(productId).run();
    await markD1CatalogInitialized(env.DB);
    return jsonResponse(request, { ok: true, deletedId: productId });
  }

  // =========================================================================
  // 4. ORDERS INGESTION, SERVER PRICING & MANAGEMENT (CLOUDFLARE D1)
  // =========================================================================
  if (path === '/api/club/orders' && method === 'POST') {
    if (!env.DB) {
      return jsonResponse(request, { error: 'Cloudflare D1 binding DB is not bound.' }, 503);
    }

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const customerName = String(body.customerName || '').trim();
    const phone = String(body.phone || '').trim();
    const address = String(body.address || '').trim();
    const city = String(body.city || '').trim();
    const rawItems = Array.isArray(body.items) ? body.items : [];

    if (!customerName || !phone || !address || !city) {
      return jsonResponse(
        request,
        { error: 'Customer name, phone, address, and city are required.' },
        400
      );
    }
    if (rawItems.length === 0) {
      return jsonResponse(request, { error: 'Order must contain at least one product item.' }, 400);
    }

    const settings = await getD1Setting<Record<string, unknown> | null>(env.DB, 'general', null);
    const rawOwnerPrePolicy = await getD1Setting<Record<string, unknown> | null>(
      env.DB,
      'ownerPreOrderSettings',
      null
    );
    const ownerPreOrderPolicy = normalizeOwnerPreOrderSettings(rawOwnerPrePolicy);
    const verifiedItems: Array<Record<string, unknown>> = [];
    const reservedPreOrderSlots: Array<{ productId: string; quantity: number }> = [];
    let serverSubtotal = 0;
    let hasPreOrderItem = false;
    let orderExpectedShipDate = '';

    const rollbackReservedSlots = async () => {
      const rollbackTime = new Date().toISOString();
      for (const slot of reservedPreOrderSlots) {
        await env.DB!.prepare(
          'UPDATE products SET pre_order_reserved = MAX(0, pre_order_reserved - ?), updated_at = ? WHERE id = ?'
        )
          .bind(slot.quantity, rollbackTime, slot.productId)
          .run();
      }
    };

    for (const rawItem of rawItems as Array<Record<string, unknown>>) {
      const productId = String(rawItem.productId || rawItem.id || '').trim();
      const quantity = Math.floor(Number(rawItem.quantity) || 0);
      const size = String(rawItem.size || 'M').trim() || 'M';
      if (!productId || quantity < 1) {
        await rollbackReservedSlots();
        return jsonResponse(request, { error: 'Invalid order item or quantity.' }, 400);
      }

      const row = await env.DB.prepare('SELECT * FROM products WHERE id = ?')
        .bind(productId)
        .first<Record<string, unknown>>();
      if (!row) {
        await rollbackReservedSlots();
        return jsonResponse(request, { error: `Product not found in catalog (${productId}).` }, 400);
      }
      const product = d1RowToProduct(row);
      const isPreOrderProduct = Boolean(product.preOrder?.enabled);

      if (isPreOrderProduct) {
        const availability = getPreOrderAvailability(
          product.preOrder,
          ownerPreOrderPolicy.preOrdersEnabledGlobally
        );
        if (!availability.canOrder || quantity > availability.remaining) {
          await rollbackReservedSlots();
          return jsonResponse(
            request,
            {
              error:
                availability.reason ||
                `Pre-order limit reached for ${product.title} (${availability.remaining} slot(s) remaining).`,
            },
            400
          );
        }

        const reserveRes = await env.DB.prepare(
          `UPDATE products
           SET pre_order_reserved = pre_order_reserved + ?, updated_at = ?
           WHERE id = ? AND pre_order_enabled = 1 AND (pre_order_max - pre_order_reserved) >= ?`
        )
          .bind(quantity, new Date().toISOString(), product.id, quantity)
          .run();

        if ((reserveRes.meta?.changes || 0) !== 1) {
          await rollbackReservedSlots();
          return jsonResponse(
            request,
            { error: `Pre-order capacity changed for ${product.title}. Please refresh and try again.` },
            409
          );
        }

        reservedPreOrderSlots.push({ productId: product.id, quantity });
        hasPreOrderItem = true;
        if (!orderExpectedShipDate && product.preOrder.expectedShippingDate) {
          orderExpectedShipDate = product.preOrder.expectedShippingDate;
        }
      } else if (product.stock < quantity) {
        await rollbackReservedSlots();
        return jsonResponse(
          request,
          { error: `Insufficient stock for ${product.title} (${product.stock} remaining).` },
          400
        );
      }

      const unitPrice = computeUnitPrice(product, settings);
      serverSubtotal += unitPrice * quantity;
      verifiedItems.push({
        productId: product.id,
        title: product.title,
        size,
        quantity,
        unitPrice,
        imageUrl: product.imageUrl,
        isPreOrder: isPreOrderProduct,
        expectedShippingDate: isPreOrderProduct ? product.preOrder.expectedShippingDate || undefined : undefined,
      });
    }

    serverSubtotal = Number(serverSubtotal.toFixed(2));
    const shippingFee = 0; // Worldwide Free Shipping policy
    const discountAmount = 0;
    const total = serverSubtotal;
    const currency = String(settings?.currency || body.currency || 'MAD');
    const paymentMethod = body.paymentMethod === 'nardo_pay' ? 'nardo_pay' : 'whatsapp';
    const paymentStatus =
      paymentMethod === 'nardo_pay'
        ? 'pending_verification'
        : hasPreOrderItem
        ? 'awaiting_bank_transfer'
        : 'whatsapp_order';
    const transferReference =
      typeof body.transferReference === 'string' && body.transferReference.trim()
        ? body.transferReference.trim().slice(0, 120)
        : null;

    const id = String(body.id || `ord-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`);
    const orderNumber = String(body.orderNumber || `CC-${Math.floor(100000 + Math.random() * 900000)}`);
    const now = new Date().toISOString();

    await env.DB.prepare(
      `INSERT INTO orders (
        id, order_number, customer_name, customer_email, phone, country, country_code, dial_code,
        city, state_region, postal_code, address, items_json, subtotal, shipping_fee, discount_amount,
        total, currency, payment_method, payment_status, status, inventory_deducted,
        is_preorder, expected_shipping_date, fulfillment_status, transfer_reference, preorder_capacity_state,
        updated_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        id,
        orderNumber,
        customerName,
        body.customerEmail ? String(body.customerEmail).trim() : null,
        phone,
        String(body.country || 'Morocco'),
        String(body.countryCode || 'MA'),
        String(body.dialCode || '+212'),
        city,
        body.stateRegion ? String(body.stateRegion).trim() : null,
        body.postalCode ? String(body.postalCode).trim() : null,
        address,
        JSON.stringify(verifiedItems),
        serverSubtotal,
        shippingFee,
        discountAmount,
        total,
        currency,
        paymentMethod,
        paymentStatus,
        'pending',
        hasPreOrderItem ? 1 : 0,
        orderExpectedShipDate || null,
        'pending',
        transferReference,
        hasPreOrderItem ? 'reserved' : 'none',
        now,
        now
      )
      .run();

    const savedRow = await env.DB.prepare('SELECT * FROM orders WHERE id = ?')
      .bind(id)
      .first<Record<string, unknown>>();

    await appendD1OrderHistory(env.DB, {
      orderId: id,
      orderNumber,
      eventType: 'order_created',
      actorRole: 'customer',
      actorEmail: body.customerEmail ? String(body.customerEmail).trim() : undefined,
      details: `${customerName} placed ${hasPreOrderItem ? 'pre-order ' : ''}${
        paymentMethod === 'nardo_pay'
          ? 'NardoPay'
          : hasPreOrderItem
          ? 'WhatsApp Bank Transfer'
          : 'WhatsApp'
      } order for ${total} ${currency} (${verifiedItems.length} item(s)).`,
    });

    await createD1Notification(
      env.DB,
      env,
      {
        type: hasPreOrderItem ? 'preorder_new' : 'order_new',
        category: 'orders',
        title: hasPreOrderItem ? `New Pre-Order — ${orderNumber}` : `New Order — ${orderNumber}`,
        description: `${customerName} • ${total} ${currency} • ${
          paymentMethod === 'nardo_pay'
            ? 'NardoPay Pending'
            : hasPreOrderItem
            ? 'Awaiting Bank Transfer'
            : 'WhatsApp Order'
        }`,
        orderId: id,
        orderNumber,
        customerLabel: customerName,
        targetSection: hasPreOrderItem ? 'preorders' : 'orders',
        dedupeKey: `${hasPreOrderItem ? 'preorder_new' : 'order_new'}:${orderNumber}`,
      },
      waitUntil
    );

    return jsonResponse(request, {
      ok: true,
      id,
      orderNumber,
      order: savedRow ? d1RowToOrder(savedRow) : null,
    });
  }

  if (
    path.startsWith('/api/club/orders/') &&
    path.endsWith('/transfer-reference') &&
    method === 'POST'
  ) {
    if (!env.DB) {
      return jsonResponse(request, { error: 'Cloudflare D1 binding DB is not bound.' }, 503);
    }
    const orderNumberParam = decodeURIComponent(
      path.replace('/api/club/orders/', '').replace('/transfer-reference', '').trim()
    );
    const body = (await request.json().catch(() => ({}))) as {
      transferReference?: string;
      phone?: string;
      customerEmail?: string;
    };
    const transferReference = String(body.transferReference || '').trim().slice(0, 120);
    if (!orderNumberParam || !transferReference) {
      return jsonResponse(request, { error: 'Order number and transfer reference are required.' }, 400);
    }

    const existingRow = await env.DB.prepare(
      'SELECT * FROM orders WHERE order_number = ? OR id = ?'
    )
      .bind(orderNumberParam, orderNumberParam)
      .first<Record<string, unknown>>();
    if (!existingRow) {
      return jsonResponse(request, { error: 'Order not found.' }, 404);
    }

    const phoneMatch =
      typeof body.phone === 'string' &&
      body.phone.trim().length > 0 &&
      body.phone.trim() === String(existingRow.phone || '').trim();
    const emailMatch =
      typeof body.customerEmail === 'string' &&
      body.customerEmail.trim().length > 0 &&
      body.customerEmail.trim().toLowerCase() ===
        String(existingRow.customer_email || '').trim().toLowerCase();
    if (!phoneMatch && !emailMatch) {
      return jsonResponse(
        request,
        { error: 'Verification failed: phone or email does not match order.' },
        403
      );
    }
    if (String(existingRow.payment_method || '') === 'nardo_pay') {
      return jsonResponse(
        request,
        { error: 'Transfer references apply to manual bank transfer orders only.' },
        400
      );
    }
    if (
      String(existingRow.status || '') === 'cancelled' ||
      String(existingRow.payment_status || '') === 'verified_paid'
    ) {
      return jsonResponse(
        request,
        { error: 'Transfer reference can no longer be updated on this order.' },
        400
      );
    }

    const now = new Date().toISOString();
    const resolvedId = String(existingRow.id);
    const resolvedOrderNum = String(existingRow.order_number || orderNumberParam);
    await env.DB.prepare(
      `UPDATE orders
       SET transfer_reference = ?, payment_status = 'payment_submitted', updated_at = ?
       WHERE id = ?`
    )
      .bind(transferReference, now, resolvedId)
      .run();

    await appendD1OrderHistory(env.DB, {
      orderId: resolvedId,
      orderNumber: resolvedOrderNum,
      eventType: 'transfer_reference_submitted',
      actorRole: 'customer',
      actorEmail: existingRow.customer_email ? String(existingRow.customer_email) : undefined,
      details: `Customer submitted transfer reference "${transferReference}" for manual verification.`,
    });

    await createD1Notification(
      env.DB,
      env,
      {
        type: 'payment_submitted',
        category: 'payments',
        title: `Transfer Reference Submitted — ${resolvedOrderNum}`,
        description: `${String(existingRow.customer_name || 'Customer')} • Ref: ${transferReference} • Verify bank account manually`,
        orderId: resolvedId,
        orderNumber: resolvedOrderNum,
        customerLabel: String(existingRow.customer_name || ''),
        targetSection: Boolean(existingRow.is_preorder) ? 'preorders' : 'orders',
        dedupeKey: `payment_submitted:${resolvedOrderNum}:${now.slice(0, 16)}`,
      },
      waitUntil
    );

    const updatedRow = await env.DB.prepare('SELECT * FROM orders WHERE id = ?')
      .bind(resolvedId)
      .first<Record<string, unknown>>();
    return jsonResponse(request, {
      ok: true,
      order: updatedRow ? d1RowToOrder(updatedRow) : null,
    });
  }

  if (path === '/api/club/admin/orders' && method === 'GET') {
    const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
    if (!staffAuth) {
      return jsonResponse(request, { error: 'Authentication required.' }, 401);
    }
    if (!env.DB) {
      return jsonResponse(request, { orders: [] });
    }

    const rows = await env.DB.prepare('SELECT * FROM orders ORDER BY created_at DESC').all<
      Record<string, unknown>
    >();
    return jsonResponse(request, { orders: (rows.results || []).map(d1RowToOrder) });
  }

  if (path.startsWith('/api/club/admin/orders/') && path.endsWith('/history') && method === 'GET') {
    const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
    if (!staffAuth) return jsonResponse(request, { error: 'Authentication required.' }, 401);
    if (!env.DB) return jsonResponse(request, { history: [] });

    const orderId = decodeURIComponent(
      path.replace('/api/club/admin/orders/', '').replace('/history', '').trim()
    );
    const rows = await env.DB.prepare(
      `SELECT * FROM order_history
       WHERE order_id = ? OR order_number = ?
       ORDER BY created_at DESC`
    )
      .bind(orderId, orderId)
      .all<Record<string, unknown>>();

    const history = (rows.results || []).map((r) => ({
      id: String(r.id),
      orderId: String(r.order_id),
      orderNumber: String(r.order_number),
      eventType: String(r.event_type),
      actorRole: String(r.actor_role),
      actorEmail: r.actor_email ? String(r.actor_email) : undefined,
      details: String(r.details),
      metadata: safeJsonParse<Record<string, unknown> | undefined>(r.metadata_json, undefined),
      createdAt: String(r.created_at),
    }));
    return jsonResponse(request, { history });
  }

  if (path.startsWith('/api/club/admin/orders/') && path.endsWith('/confirm') && method === 'POST') {
    const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
    if (!staffAuth) return jsonResponse(request, { error: 'Authentication required.' }, 401);
    if (!env.DB) return jsonResponse(request, { error: 'Cloudflare D1 binding DB is not bound.' }, 503);

    const orderId = decodeURIComponent(
      path.replace('/api/club/admin/orders/', '').replace('/confirm', '').trim()
    );
    const existingRow = await env.DB.prepare('SELECT * FROM orders WHERE id = ? OR order_number = ?')
      .bind(orderId, orderId)
      .first<Record<string, unknown>>();
    if (!existingRow) {
      return jsonResponse(request, { error: 'Order not found.' }, 404);
    }
    if (String(existingRow.status) === 'cancelled') {
      return jsonResponse(request, { error: 'Cancelled orders cannot be confirmed.' }, 400);
    }

    const now = new Date().toISOString();
    const isPreOrder = Boolean(existingRow.is_preorder);
    const nextFulfillment = isPreOrder ? 'preorder_confirmed' : 'confirmed';
    await env.DB.prepare('UPDATE orders SET status = ?, fulfillment_status = ?, updated_at = ? WHERE id = ?')
      .bind('confirmed', nextFulfillment, now, String(existingRow.id))
      .run();

    await appendD1OrderHistory(env.DB, {
      orderId: String(existingRow.id),
      orderNumber: String(existingRow.order_number),
      eventType: 'order_confirmed',
      actorRole: staffAuth.role,
      actorEmail: staffAuth.email,
      details: `Order confirmed for fulfillment by ${staffAuth.email || staffAuth.role}.`,
    });

    await createD1Notification(
      env.DB,
      env,
      {
        type: 'order_confirmed',
        category: 'orders',
        title: `Order Confirmed — ${String(existingRow.order_number)}`,
        description: `${String(existingRow.customer_name || 'Customer')} • Confirmed by ${staffAuth.role}.`,
        orderId: String(existingRow.id),
        orderNumber: String(existingRow.order_number),
        customerLabel: String(existingRow.customer_name || ''),
        targetSection: isPreOrder ? 'preorders' : 'orders',
        dedupeKey: `order_confirmed:${String(existingRow.order_number)}:${now.slice(0, 16)}`,
      },
      waitUntil
    );

    const updatedRow = await env.DB.prepare('SELECT * FROM orders WHERE id = ?')
      .bind(String(existingRow.id))
      .first<Record<string, unknown>>();
    return jsonResponse(request, {
      ok: true,
      order: updatedRow ? d1RowToOrder(updatedRow) : null,
    });
  }

  if (path.startsWith('/api/club/admin/orders/') && path.endsWith('/cancel') && method === 'POST') {
    const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
    if (!staffAuth) return jsonResponse(request, { error: 'Authentication required.' }, 401);
    if (!env.DB) return jsonResponse(request, { error: 'Cloudflare D1 binding DB is not bound.' }, 503);

    const orderId = decodeURIComponent(
      path.replace('/api/club/admin/orders/', '').replace('/cancel', '').trim()
    );
    const body = (await request.json().catch(() => ({}))) as { reason?: string };
    const result = await cancelD1OrderAtomically(
      env.DB,
      env,
      orderId,
      { role: staffAuth.role === 'owner' ? 'owner' : 'admin', email: staffAuth.email },
      String(body.reason || ''),
      waitUntil
    );
    if (!result.found) {
      return jsonResponse(request, { error: 'Order not found.' }, 404);
    }
    return jsonResponse(request, {
      ok: true,
      order: result.order,
      inventoryRestoredNow: result.inventoryRestoredNow,
      alreadyCancelled: Boolean(result.alreadyCancelled),
    });
  }

  if (
    path.startsWith('/api/club/admin/orders/') &&
    path.endsWith('/verify-manual-payment') &&
    method === 'POST'
  ) {
    const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
    if (!staffAuth) return jsonResponse(request, { error: 'Authentication required.' }, 401);
    if (!env.DB) return jsonResponse(request, { error: 'Cloudflare D1 binding DB is not bound.' }, 503);

    const orderId = decodeURIComponent(
      path.replace('/api/club/admin/orders/', '').replace('/verify-manual-payment', '').trim()
    );
    const body = (await request.json().catch(() => ({}))) as {
      transferReference?: string;
      note?: string;
    };

    const existingRow = await env.DB.prepare('SELECT * FROM orders WHERE id = ? OR order_number = ?')
      .bind(orderId, orderId)
      .first<Record<string, unknown>>();
    if (!existingRow) {
      return jsonResponse(request, { error: 'Order not found.' }, 404);
    }
    if (String(existingRow.payment_method || '') === 'nardo_pay') {
      return jsonResponse(
        request,
        { error: 'NardoPay payments cannot be manually bypassed; verify through NardoPay.' },
        400
      );
    }
    if (String(existingRow.status || '') === 'cancelled') {
      return jsonResponse(request, { error: 'Cancelled orders cannot be marked paid.' }, 400);
    }
    if (String(existingRow.payment_status || '') === 'payment_rejected') {
      return jsonResponse(request, { error: 'Rejected payments cannot be marked paid.' }, 400);
    }
    if (String(existingRow.payment_status || '') === 'verified_paid') {
      return jsonResponse(request, {
        ok: true,
        alreadyVerified: true,
        order: d1RowToOrder(existingRow),
      });
    }

    const now = new Date().toISOString();
    const resolvedId = String(existingRow.id);
    const resolvedOrderNum = String(existingRow.order_number || orderId);
    const ref =
      (typeof body.transferReference === 'string' && body.transferReference.trim()) ||
      (existingRow.transfer_reference ? String(existingRow.transfer_reference) : '') ||
      `BANK-${resolvedOrderNum}`;
    const isPreOrder = Boolean(existingRow.is_preorder);

    const stockClaim = await env.DB.prepare(
      'UPDATE orders SET inventory_deducted = 1, updated_at = ? WHERE id = ? AND inventory_deducted = 0'
    )
      .bind(now, resolvedId)
      .run();
    if ((stockClaim.meta?.changes || 0) === 1) {
      const items = safeJsonParse<
        Array<{ productId?: string; id?: string; quantity?: number; isPreOrder?: boolean }>
      >(existingRow.items_json, []);
      for (const item of items) {
        if (item.isPreOrder) continue;
        const pid = String(item.productId || item.id || '').trim();
        const qty = Math.max(0, Math.floor(Number(item.quantity) || 0));
        if (pid && qty > 0) {
          await env.DB.prepare(
            'UPDATE products SET stock = MAX(0, stock - ?), updated_at = ? WHERE id = ?'
          )
            .bind(qty, now, pid)
            .run();
        }
      }
    }

    const currentFulfillment = String(existingRow.fulfillment_status || 'pending');
    const nextFulfillment =
      !currentFulfillment || currentFulfillment === 'pending'
        ? isPreOrder
          ? 'preorder_confirmed'
          : 'confirmed'
        : currentFulfillment;
    const nextStatus =
      String(existingRow.status || 'pending') === 'pending' ? 'paid' : String(existingRow.status);

    await env.DB.prepare(
      `UPDATE orders
       SET payment_status = 'verified_paid',
           payment_verified_at = ?,
           payment_reference = ?,
           transfer_reference = ?,
           status = ?,
           fulfillment_status = ?,
           updated_at = ?
       WHERE id = ?`
    )
      .bind(now, ref, ref, nextStatus, nextFulfillment, now, resolvedId)
      .run();

    await appendD1OrderHistory(env.DB, {
      orderId: resolvedId,
      orderNumber: resolvedOrderNum,
      eventType: 'manual_payment_verified',
      actorRole: staffAuth.role,
      actorEmail: staffAuth.email,
      details: `Bank transfer payment manually verified by ${staffAuth.email || staffAuth.role} (Ref: ${ref}).${
        typeof body.note === 'string' && body.note.trim() ? ` Note: ${body.note.trim()}` : ''
      }`,
    });

    await createD1Notification(
      env.DB,
      env,
      {
        type: 'payment_verified',
        category: 'payments',
        title: `Manual Payment Verified — ${resolvedOrderNum}`,
        description: `${String(existingRow.customer_name || 'Customer')} • Ref ${ref} • Verified by ${staffAuth.role}`,
        orderId: resolvedId,
        orderNumber: resolvedOrderNum,
        customerLabel: String(existingRow.customer_name || ''),
        targetSection: isPreOrder ? 'preorders' : 'orders',
        dedupeKey: `manual_payment_verified:${resolvedOrderNum}`,
      },
      waitUntil
    );

    const updatedRow = await env.DB.prepare('SELECT * FROM orders WHERE id = ?')
      .bind(resolvedId)
      .first<Record<string, unknown>>();
    return jsonResponse(request, {
      ok: true,
      order: updatedRow ? d1RowToOrder(updatedRow) : null,
    });
  }

  if (
    path.startsWith('/api/club/admin/orders/') &&
    path.endsWith('/reject-payment') &&
    method === 'POST'
  ) {
    const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
    if (!staffAuth) return jsonResponse(request, { error: 'Authentication required.' }, 401);
    if (!env.DB) return jsonResponse(request, { error: 'Cloudflare D1 binding DB is not bound.' }, 503);

    const orderId = decodeURIComponent(
      path.replace('/api/club/admin/orders/', '').replace('/reject-payment', '').trim()
    );
    const body = (await request.json().catch(() => ({}))) as { reason?: string };
    const cleanReason =
      typeof body.reason === 'string' && body.reason.trim()
        ? body.reason.trim().slice(0, 280)
        : 'Bank transfer could not be verified.';

    const existingRow = await env.DB.prepare('SELECT * FROM orders WHERE id = ? OR order_number = ?')
      .bind(orderId, orderId)
      .first<Record<string, unknown>>();
    if (!existingRow) {
      return jsonResponse(request, { error: 'Order not found.' }, 404);
    }
    if (String(existingRow.payment_status || '') === 'verified_paid') {
      return jsonResponse(
        request,
        { error: 'Verified paid orders cannot have payment rejected.' },
        400
      );
    }
    if (String(existingRow.status || '') === 'cancelled') {
      return jsonResponse(request, { error: 'Cancelled orders cannot be modified.' }, 400);
    }

    const now = new Date().toISOString();
    const resolvedId = String(existingRow.id);
    const resolvedOrderNum = String(existingRow.order_number || orderId);
    const capacityReleased = await releaseD1PreOrderCapacityOnce(env.DB, resolvedId, {
      role: staffAuth.role,
      email: staffAuth.email,
    });

    await env.DB.prepare(
      `UPDATE orders
       SET payment_status = 'payment_rejected',
           payment_rejected_reason = ?,
           payment_rejected_at = ?,
           fulfillment_status = 'pending',
           updated_at = ?
       WHERE id = ?`
    )
      .bind(cleanReason, now, now, resolvedId)
      .run();

    await appendD1OrderHistory(env.DB, {
      orderId: resolvedId,
      orderNumber: resolvedOrderNum,
      eventType: 'payment_rejected',
      actorRole: staffAuth.role,
      actorEmail: staffAuth.email,
      details: `Payment rejected by ${staffAuth.email || staffAuth.role}: ${cleanReason}${
        capacityReleased ? ' • Pre-order slot released.' : ''
      }`,
    });

    await createD1Notification(
      env.DB,
      env,
      {
        type: 'payment_rejected',
        category: 'payments',
        title: `Payment Rejected — ${resolvedOrderNum}`,
        description: `${String(existingRow.customer_name || 'Customer')} • ${cleanReason}`,
        orderId: resolvedId,
        orderNumber: resolvedOrderNum,
        customerLabel: String(existingRow.customer_name || ''),
        targetSection: Boolean(existingRow.is_preorder) ? 'preorders' : 'orders',
        dedupeKey: `payment_rejected:${resolvedOrderNum}:${now.slice(0, 16)}`,
      },
      waitUntil
    );

    const updatedRow = await env.DB.prepare('SELECT * FROM orders WHERE id = ?')
      .bind(resolvedId)
      .first<Record<string, unknown>>();
    return jsonResponse(request, {
      ok: true,
      capacityReleased,
      order: updatedRow ? d1RowToOrder(updatedRow) : null,
    });
  }

  if (path.startsWith('/api/club/admin/orders/') && method === 'PATCH') {
    const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
    if (!staffAuth) {
      return jsonResponse(request, { error: 'Authentication required.' }, 401);
    }
    if (!env.DB) {
      return jsonResponse(request, { error: 'Cloudflare D1 binding DB is not bound.' }, 503);
    }
    const orderId = decodeURIComponent(path.replace('/api/club/admin/orders/', '').trim());
    const body = (await request.json().catch(() => ({}))) as {
      status?: string;
      fulfillmentStatus?: string;
      paymentStatus?: string;
      transferReference?: string;
      reason?: string;
    };
    const status = body.status ? String(body.status).trim() : '';
    const fulfillmentStatus = body.fulfillmentStatus ? String(body.fulfillmentStatus).trim() : '';
    const paymentStatus = body.paymentStatus ? String(body.paymentStatus).trim() : '';
    const allowedStatus = new Set([
      'pending',
      'paid',
      'confirmed',
      'shipped',
      'delivered',
      'completed',
      'cancelled',
    ]);
    const allowedFulfillment = new Set([
      'pending',
      'preorder_confirmed',
      'preparing',
      'ready_to_ship',
      'confirmed',
      'shipped',
      'delivered',
      'completed',
      'cancelled',
    ]);
    const allowedPaymentPatch = new Set([
      'awaiting_bank_transfer',
      'payment_submitted',
      'expired',
      'refunded',
      'payment_rejected',
    ]);

    if (
      !status &&
      !fulfillmentStatus &&
      !paymentStatus &&
      typeof body.transferReference !== 'string'
    ) {
      return jsonResponse(
        request,
        { error: 'Valid order status or fulfillmentStatus is required.' },
        400
      );
    }
    if (status && !allowedStatus.has(status)) {
      return jsonResponse(request, { error: 'Valid order status is required.' }, 400);
    }
    if (fulfillmentStatus && !allowedFulfillment.has(fulfillmentStatus)) {
      return jsonResponse(request, { error: 'Valid fulfillmentStatus is required.' }, 400);
    }
    if (paymentStatus) {
      if (paymentStatus === 'verified_paid') {
        return jsonResponse(
          request,
          { error: 'Use manual payment verification or NardoPay webhook to mark an order verified_paid.' },
          400
        );
      }
      if (!allowedPaymentPatch.has(paymentStatus)) {
        return jsonResponse(request, { error: 'Invalid paymentStatus.' }, 400);
      }
    }

    if (status === 'cancelled' || fulfillmentStatus === 'cancelled') {
      const cancelRes = await cancelD1OrderAtomically(
        env.DB,
        env,
        orderId,
        { role: staffAuth.role === 'owner' ? 'owner' : 'admin', email: staffAuth.email },
        String(body.reason || ''),
        waitUntil
      );
      if (!cancelRes.found) {
        return jsonResponse(request, { error: 'Order not found.' }, 404);
      }
      return jsonResponse(request, {
        ok: true,
        order: cancelRes.order,
        inventoryRestoredNow: cancelRes.inventoryRestoredNow,
      });
    }

    const existing = await env.DB.prepare('SELECT * FROM orders WHERE id = ? OR order_number = ?')
      .bind(orderId, orderId)
      .first<Record<string, unknown>>();
    if (!existing) {
      return jsonResponse(request, { error: 'Order not found.' }, 404);
    }
    if (String(existing.status) === 'cancelled') {
      return jsonResponse(
        request,
        { error: 'Cancelled orders cannot be transitioned back to active fulfillment.' },
        400
      );
    }

    const now = new Date().toISOString();
    const resolvedId = String(existing.id);
    const resolvedOrderNum = String(existing.order_number || orderId);
    const prevStatus = String(existing.status || 'pending');
    const prevFulfillment = String(existing.fulfillment_status || 'pending');
    const nextStatus = status || prevStatus;
    const nextFulfillment =
      fulfillmentStatus || (status && allowedFulfillment.has(status) ? status : prevFulfillment);
    const nextPaymentStatus = paymentStatus || String(existing.payment_status || 'pending_verification');
    const nextTransferRef =
      typeof body.transferReference === 'string'
        ? body.transferReference.trim().slice(0, 120) || null
        : existing.transfer_reference
        ? String(existing.transfer_reference)
        : null;

    if (nextPaymentStatus === 'expired' || nextPaymentStatus === 'payment_rejected') {
      await releaseD1PreOrderCapacityOnce(env.DB, resolvedId, {
        role: staffAuth.role,
        email: staffAuth.email,
      });
    }

    await env.DB.prepare(
      `UPDATE orders
       SET status = ?, fulfillment_status = ?, payment_status = ?, transfer_reference = ?, updated_at = ?
       WHERE id = ?`
    )
      .bind(nextStatus, nextFulfillment, nextPaymentStatus, nextTransferRef, now, resolvedId)
      .run();

    await appendD1OrderHistory(env.DB, {
      orderId: resolvedId,
      orderNumber: resolvedOrderNum,
      eventType: 'status_updated',
      actorRole: staffAuth.role,
      actorEmail: staffAuth.email,
      details: `Order updated (${prevStatus}/${prevFulfillment} -> ${nextStatus}/${nextFulfillment}).`,
    });

    if (
      Boolean(existing.is_preorder) &&
      prevFulfillment !== 'shipped' &&
      nextFulfillment === 'shipped'
    ) {
      await createD1Notification(
        env.DB,
        env,
        {
          type: 'preorder_shipped',
          category: 'orders',
          title: `Pre-Order Shipped — ${resolvedOrderNum}`,
          description: `${String(existing.customer_name || 'Customer')} • Marked Shipped by ${staffAuth.role}`,
          orderId: resolvedId,
          orderNumber: resolvedOrderNum,
          customerLabel: String(existing.customer_name || ''),
          targetSection: 'preorders',
          dedupeKey: `preorder_shipped:${resolvedOrderNum}`,
        },
        waitUntil
      );
    }

    const updatedRow = await env.DB.prepare('SELECT * FROM orders WHERE id = ?')
      .bind(resolvedId)
      .first<Record<string, unknown>>();
    return jsonResponse(request, {
      ok: true,
      order: updatedRow ? d1RowToOrder(updatedRow) : null,
    });
  }

  // =========================================================================
  // 5. EARLY ACCESS REGISTRATION & SUBSCRIBERS (CLOUDFLARE D1)
  // =========================================================================
  if (path === '/api/club/early-access/register' && method === 'POST') {
    if (!env.DB) {
      return jsonResponse(request, { error: 'Cloudflare D1 binding DB is not bound.' }, 503);
    }
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const contact = String(body.contact || '').trim().toLowerCase();
    const type = body.type === 'phone' ? 'phone' : 'email';

    if (!contact || (type === 'email' && !isValidEmail(contact))) {
      return jsonResponse(request, { error: 'Valid contact is required.' }, 400);
    }

    const id = String(body.id || `sub-${Date.now()}`);
    const now = new Date().toISOString();
    await env.DB.prepare(
      `INSERT INTO subscribers (
        id, contact, type, country_code, country_name, dial_code, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)
      ON CONFLICT(contact) DO UPDATE SET
        country_code = excluded.country_code, country_name = excluded.country_name, dial_code = excluded.dial_code`
    )
      .bind(
        id,
        contact,
        type,
        body.countryCode ? String(body.countryCode) : null,
        body.countryName ? String(body.countryName) : null,
        body.dialCode ? String(body.dialCode) : null,
        now
      )
      .run();

    await createD1Notification(
      env.DB,
      env,
      {
        type: 'early_access_request',
        category: 'early_access',
        title: 'New Early Access Request',
        description: `${contact} (${body.countryName ? String(body.countryName) : type.toUpperCase()}) requested Early Access.`,
        subscriberId: id,
        customerLabel: contact,
        targetSection: 'early_access',
        dedupeKey: `ea_req:${contact}:${now.slice(0, 13)}`,
      },
      waitUntil
    );

    return jsonResponse(request, { ok: true, id });
  }

  if (path === '/api/club/admin/subscribers' && method === 'GET') {
    const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
    if (!staffAuth) {
      return jsonResponse(request, { error: 'Authentication required.' }, 401);
    }
    if (!env.DB) {
      return jsonResponse(request, { subscribers: [] });
    }

    const rows = await env.DB.prepare('SELECT * FROM subscribers ORDER BY created_at DESC').all<
      Record<string, unknown>
    >();
    const subscribers = (rows.results || []).map((r) => ({
      id: String(r.id),
      contact: String(r.contact),
      type: String(r.type || 'email'),
      countryCode: r.country_code ? String(r.country_code) : undefined,
      countryName: r.country_name ? String(r.country_name) : undefined,
      dialCode: r.dial_code ? String(r.dial_code) : undefined,
      status: String(r.status || 'pending'),
      createdAt: String(r.created_at),
      codeSent: Boolean(r.code_sent),
      sentCode: r.sent_code ? String(r.sent_code) : undefined,
      lastSentAt: r.last_sent_at ? String(r.last_sent_at) : undefined,
      emailStatus: String(r.email_status || 'not_sent'),
      resendMessage: r.resend_message ? String(r.resend_message) : undefined,
    }));

    return jsonResponse(request, { subscribers });
  }

  if (path.startsWith('/api/club/admin/subscribers/') && method === 'PATCH') {
    const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
    if (!staffAuth) return jsonResponse(request, { error: 'Authentication required.' }, 401);
    if (!env.DB) return jsonResponse(request, { error: 'Cloudflare D1 binding DB is not bound.' }, 503);

    const subId = decodeURIComponent(path.replace('/api/club/admin/subscribers/', '').trim());
    const body = (await request.json().catch(() => ({}))) as {
      status?: string;
      codeSent?: boolean;
      sentCode?: string;
      emailStatus?: string;
      resendMessage?: string;
    };
    const existing = await env.DB.prepare('SELECT id, contact, status FROM subscribers WHERE id = ?')
      .bind(subId)
      .first<{ id: string; contact: string; status: string }>();
    if (!existing) return jsonResponse(request, { error: 'Subscriber not found.' }, 404);

    if (body.status && ['pending', 'approved', 'rejected'].includes(body.status)) {
      await env.DB.prepare('UPDATE subscribers SET status = ? WHERE id = ?')
        .bind(body.status, subId)
        .run();
      if (body.status === 'approved' && existing.status !== 'approved') {
        await createD1Notification(
          env.DB,
          env,
          {
            type: 'early_access_approved',
            category: 'early_access',
            title: 'Early Access Approved',
            description: `${existing.contact} approved by ${staffAuth.role}.`,
            subscriberId: subId,
            customerLabel: existing.contact,
            targetSection: 'early_access',
          },
          waitUntil
        );
      }
    }
    if (body.codeSent !== undefined || body.emailStatus !== undefined || body.sentCode !== undefined) {
      await env.DB.prepare(
        `UPDATE subscribers
         SET code_sent = COALESCE(?, code_sent),
             sent_code = COALESCE(?, sent_code),
             last_sent_at = COALESCE(?, last_sent_at),
             email_status = COALESCE(?, email_status),
             resend_message = COALESCE(?, resend_message)
         WHERE id = ?`
      )
        .bind(
          body.codeSent === undefined ? null : body.codeSent ? 1 : 0,
          body.sentCode ?? null,
          body.codeSent ? new Date().toISOString() : null,
          body.emailStatus ?? null,
          body.resendMessage ?? null,
          subId
        )
        .run();

      if (body.emailStatus === 'sent') {
        await createD1Notification(
          env.DB,
          env,
          {
            type: 'early_access_email_sent',
            category: 'early_access',
            title: 'Early Access Email Sent',
            description: `Passcode ${body.sentCode || ''} delivered to ${existing.contact}.`,
            subscriberId: subId,
            customerLabel: existing.contact,
            targetSection: 'early_access',
          },
          waitUntil
        );
      } else if (body.emailStatus === 'failed') {
        await createD1Notification(
          env.DB,
          env,
          {
            type: 'early_access_email_failed',
            category: 'email_errors',
            title: 'Early Access Email Failed',
            description: `Failed sending code to ${existing.contact}: ${body.resendMessage || 'Resend error'}`,
            subscriberId: subId,
            customerLabel: existing.contact,
            targetSection: 'early_access',
          },
          waitUntil
        );
      }
    }
    return jsonResponse(request, { ok: true, id: subId });
  }

  if (path.startsWith('/api/club/admin/subscribers/') && method === 'DELETE') {
    const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
    if (!staffAuth) return jsonResponse(request, { error: 'Authentication required.' }, 401);
    if (!env.DB) return jsonResponse(request, { error: 'Cloudflare D1 binding DB is not bound.' }, 503);

    const subId = decodeURIComponent(path.replace('/api/club/admin/subscribers/', '').trim());
    await env.DB.prepare('DELETE FROM subscribers WHERE id = ?').bind(subId).run();
    return jsonResponse(request, { ok: true, deletedId: subId });
  }

  // =========================================================================
  // 6. EARLY ACCESS SCHEDULER CRUD (CLOUDFLARE D1)
  // =========================================================================
  if (path === '/api/club/admin/schedules' && method === 'GET') {
    const adminCheck = await authenticateRole(request, ['admin'], secret);
    if ('error' in adminCheck) return adminCheck.error;
    if (!env.DB) {
      return jsonResponse(request, {
        globalEnabled: true,
        resendConfigured: Boolean((env.RESEND_API_KEY || '').trim()),
        workerIntervalSeconds: 300,
        schedules: [],
      });
    }
    return jsonResponse(request, await listD1SchedulerState(env.DB, env));
  }

  if (path === '/api/club/admin/schedules/settings' && method === 'PUT') {
    const adminCheck = await authenticateRole(request, ['admin'], secret);
    if ('error' in adminCheck) return adminCheck.error;
    if (!env.DB) return jsonResponse(request, { error: 'Cloudflare D1 binding DB is not bound.' }, 503);
    const body = (await request.json().catch(() => ({}))) as { globalEnabled?: unknown };
    if (typeof body.globalEnabled !== 'boolean') {
      return jsonResponse(request, { error: 'globalEnabled boolean is required.' }, 400);
    }
    await setD1Setting(env.DB, 'scheduler_settings', { globalEnabled: body.globalEnabled });
    return jsonResponse(request, await listD1SchedulerState(env.DB, env));
  }

  if ((path === '/api/club/admin/schedules' || path === '/api/club/schedule') && method === 'POST') {
    const adminCheck = await authenticateRole(request, ['admin'], secret);
    if ('error' in adminCheck) return adminCheck.error;
    if (!env.DB) return jsonResponse(request, { error: 'Cloudflare D1 binding DB is not bound.' }, 503);

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const passcode = String(body.passcode || '').trim().toUpperCase();
    const scheduledDate = String(body.scheduledDate || '').trim();
    const scheduledTime = String(body.scheduledTime || '').trim();
    const timezone = String(body.timezone || 'Africa/Casablanca').trim();
    const rawRecipients = Array.isArray(body.recipients) ? body.recipients : [];

    if (!passcode) {
      return jsonResponse(request, { error: 'Please select an Early Access passcode.' }, 400);
    }
    const cleanRecipients = rawRecipients
      .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
      .map((r) => ({
        subscriberId: String(r.subscriberId || '').trim(),
        email: String(r.email || '').trim(),
        status: 'pending',
      }))
      .filter((r) => r.subscriberId && isValidEmail(r.email));

    if (cleanRecipients.length === 0) {
      return jsonResponse(
        request,
        { error: 'Select at least one approved customer with a valid email.' },
        400
      );
    }

    let scheduledAtIso: string;
    try {
      scheduledAtIso =
        typeof body.scheduledAtIso === 'string' && body.scheduledAtIso
          ? body.scheduledAtIso
          : zonedDateTimeToIsoEdge(scheduledDate, scheduledTime, timezone);
    } catch (err) {
      return jsonResponse(
        request,
        { error: err instanceof Error ? err.message : 'Invalid schedule date or time.' },
        400
      );
    }

    const id = `sched-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`;
    const now = new Date().toISOString();

    await env.DB.prepare(
      `INSERT INTO delivery_schedules (
        id, launch_name, passcode, scheduled_date, scheduled_time, timezone, scheduled_at_iso,
        enabled, target_mode, selected_subscriber_ids_json, email_subject, email_message, from_email,
        brand_name, brand_tagline, status, selected_count, sent_count, failed_count, recipients_json,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'scheduled', ?, 0, 0, ?, ?, ?)`
    )
      .bind(
        id,
        String(body.launchName || `Drop Launch — ${passcode}`).trim(),
        passcode,
        scheduledDate,
        scheduledTime,
        timezone,
        scheduledAtIso,
        body.enabled !== false ? 1 : 0,
        body.targetMode === 'selected' ? 'selected' : 'all_approved',
        JSON.stringify(cleanRecipients.map((r) => r.subscriberId)),
        String(body.emailSubject || 'CRESCENT CLUB® — Your Private Early Access Code'),
        String(
          body.emailMessage ||
            'Welcome to CRESCENT CLUB® — NOT MADE TO BLEND.\n\nYour private Early Access Passcode is: {{code}}'
        ),
        String(body.fromEmail || 'CRESCENT CLUB® <onboarding@resend.dev>'),
        String(body.brandName || 'CRESCENT CLUB®'),
        String(body.brandTagline || 'NOT MADE TO BLEND.'),
        cleanRecipients.length,
        JSON.stringify(cleanRecipients),
        now,
        now
      )
      .run();

    let scheduleRow = await env.DB.prepare('SELECT * FROM delivery_schedules WHERE id = ?')
      .bind(id)
      .first<Record<string, unknown>>();
    let schedule = scheduleRow ? d1RowToSchedule(scheduleRow) : null;

    if (body.sendImmediately === true) {
      schedule = await executeD1ScheduleDeliveries(env.DB, env, id, 'send_all');
    }

    return jsonResponse(request, {
      ok: true,
      schedule,
      ...(await listD1SchedulerState(env.DB, env)),
    });
  }

  if (path.startsWith('/api/club/admin/schedules/') && method === 'PUT') {
    const adminCheck = await authenticateRole(request, ['admin'], secret);
    if ('error' in adminCheck) return adminCheck.error;
    if (!env.DB) return jsonResponse(request, { error: 'Cloudflare D1 binding DB is not bound.' }, 503);

    const scheduleId = decodeURIComponent(path.replace('/api/club/admin/schedules/', '').trim());
    const existingRow = await env.DB.prepare('SELECT * FROM delivery_schedules WHERE id = ?')
      .bind(scheduleId)
      .first<Record<string, unknown>>();
    if (!existingRow) return jsonResponse(request, { error: 'Schedule not found.' }, 404);

    const existing = d1RowToSchedule(existingRow);
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const nextDate = typeof body.scheduledDate === 'string' ? body.scheduledDate.trim() : existing.scheduledDate;
    const nextTime = typeof body.scheduledTime === 'string' ? body.scheduledTime.trim() : existing.scheduledTime;
    const nextTz = typeof body.timezone === 'string' ? body.timezone.trim() : existing.timezone;
    let scheduledAtIso = existing.scheduledAtIso;
    try {
      scheduledAtIso = zonedDateTimeToIsoEdge(nextDate, nextTime, nextTz);
    } catch (err) {
      return jsonResponse(
        request,
        { error: err instanceof Error ? err.message : 'Invalid schedule date or time.' },
        400
      );
    }

    const nextPasscode =
      typeof body.passcode === 'string' && body.passcode.trim()
        ? body.passcode.trim().toUpperCase()
        : existing.passcode;

    let nextRecipients = existing.recipients;
    if (Array.isArray(body.recipients)) {
      const prevMap = new Map(existing.recipients.map((r) => [String(r.subscriberId), r]));
      nextRecipients = body.recipients
        .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
        .map((r) => {
          const sid = String(r.subscriberId || '').trim();
          const email = String(r.email || '').trim();
          const prev = prevMap.get(sid);
          if (prev && !body.resetDeliveryResults) return { ...prev, email };
          return { subscriberId: sid, email, status: 'pending' };
        })
        .filter((r) => r.subscriberId && isValidEmail(r.email));
    } else if (body.resetDeliveryResults) {
      nextRecipients = existing.recipients.map((r) => ({
        subscriberId: r.subscriberId,
        email: r.email,
        status: 'pending',
      }));
    }

    const sentCount = nextRecipients.filter((r) => r.status === 'sent').length;
    const failedCount = nextRecipients.filter((r) => r.status === 'failed').length;
    const now = new Date().toISOString();

    await env.DB.prepare(
      `UPDATE delivery_schedules
       SET launch_name = ?, passcode = ?, scheduled_date = ?, scheduled_time = ?, timezone = ?,
           scheduled_at_iso = ?, enabled = ?, target_mode = ?, selected_subscriber_ids_json = ?,
           email_subject = ?, email_message = ?, from_email = ?, brand_name = ?, brand_tagline = ?,
           status = ?, selected_count = ?, sent_count = ?, failed_count = ?, recipients_json = ?, updated_at = ?
       WHERE id = ?`
    )
      .bind(
        typeof body.launchName === 'string' && body.launchName.trim()
          ? body.launchName.trim()
          : existing.launchName,
        nextPasscode,
        nextDate,
        nextTime,
        nextTz,
        scheduledAtIso,
        typeof body.enabled === 'boolean' ? (body.enabled ? 1 : 0) : existing.enabled ? 1 : 0,
        body.targetMode === 'selected' ? 'selected' : body.targetMode === 'all_approved' ? 'all_approved' : existing.targetMode,
        JSON.stringify(nextRecipients.map((r) => r.subscriberId)),
        typeof body.emailSubject === 'string' && body.emailSubject.trim() ? body.emailSubject.trim() : existing.emailSubject,
        typeof body.emailMessage === 'string' && body.emailMessage.trim() ? body.emailMessage.trim() : existing.emailMessage,
        typeof body.fromEmail === 'string' && body.fromEmail.trim() ? body.fromEmail.trim() : existing.fromEmail,
        typeof body.brandName === 'string' && body.brandName.trim() ? body.brandName.trim() : existing.brandName,
        typeof body.brandTagline === 'string' && body.brandTagline.trim() ? body.brandTagline.trim() : existing.brandTagline,
        body.resetDeliveryResults || existing.status === 'cancelled' ? 'scheduled' : existing.status,
        nextRecipients.length,
        sentCount,
        failedCount,
        JSON.stringify(nextRecipients),
        now,
        scheduleId
      )
      .run();

    const updated = await env.DB.prepare('SELECT * FROM delivery_schedules WHERE id = ?')
      .bind(scheduleId)
      .first<Record<string, unknown>>();
    return jsonResponse(request, {
      ok: true,
      schedule: updated ? d1RowToSchedule(updated) : null,
      ...(await listD1SchedulerState(env.DB, env)),
    });
  }

  if (path.startsWith('/api/club/admin/schedules/') && path.endsWith('/cancel') && method === 'POST') {
    const adminCheck = await authenticateRole(request, ['admin'], secret);
    if ('error' in adminCheck) return adminCheck.error;
    if (!env.DB) return jsonResponse(request, { error: 'Cloudflare D1 binding DB is not bound.' }, 503);
    const scheduleId = path.replace('/api/club/admin/schedules/', '').replace('/cancel', '').trim();
    await env.DB.prepare('UPDATE delivery_schedules SET enabled = 0, status = ?, updated_at = ? WHERE id = ?')
      .bind('cancelled', new Date().toISOString(), scheduleId)
      .run();
    const updated = await env.DB.prepare('SELECT * FROM delivery_schedules WHERE id = ?')
      .bind(scheduleId)
      .first<Record<string, unknown>>();
    return jsonResponse(request, {
      ok: true,
      schedule: updated ? d1RowToSchedule(updated) : null,
      ...(await listD1SchedulerState(env.DB, env)),
    });
  }

  if (path.startsWith('/api/club/admin/schedules/') && path.endsWith('/send-now') && method === 'POST') {
    const adminCheck = await authenticateRole(request, ['admin'], secret);
    if ('error' in adminCheck) return adminCheck.error;
    if (!env.DB) return jsonResponse(request, { error: 'Cloudflare D1 binding DB is not bound.' }, 503);
    const scheduleId = path.replace('/api/club/admin/schedules/', '').replace('/send-now', '').trim();
    const row = await env.DB.prepare('SELECT * FROM delivery_schedules WHERE id = ?')
      .bind(scheduleId)
      .first<Record<string, unknown>>();
    if (!row) return jsonResponse(request, { error: 'Schedule not found.' }, 404);
    const cur = d1RowToSchedule(row);
    const hasPending = cur.recipients.some((r) => r.status === 'pending');
    const schedule = await executeD1ScheduleDeliveries(
      env.DB,
      env,
      scheduleId,
      hasPending ? 'all_pending' : 'send_all'
    );
    return jsonResponse(request, { ok: true, schedule, ...(await listD1SchedulerState(env.DB, env)) });
  }

  if (path.startsWith('/api/club/admin/schedules/') && path.endsWith('/retry-failed') && method === 'POST') {
    const adminCheck = await authenticateRole(request, ['admin'], secret);
    if ('error' in adminCheck) return adminCheck.error;
    if (!env.DB) return jsonResponse(request, { error: 'Cloudflare D1 binding DB is not bound.' }, 503);
    const scheduleId = path.replace('/api/club/admin/schedules/', '').replace('/retry-failed', '').trim();
    const schedule = await executeD1ScheduleDeliveries(env.DB, env, scheduleId, 'retry_failed');
    return jsonResponse(request, { ok: true, schedule, ...(await listD1SchedulerState(env.DB, env)) });
  }

  if (path.startsWith('/api/club/admin/schedules/') && path.endsWith('/resend') && method === 'POST') {
    const adminCheck = await authenticateRole(request, ['admin'], secret);
    if ('error' in adminCheck) return adminCheck.error;
    if (!env.DB) return jsonResponse(request, { error: 'Cloudflare D1 binding DB is not bound.' }, 503);
    const scheduleId = path.replace('/api/club/admin/schedules/', '').replace('/resend', '').trim();
    const body = (await request.json().catch(() => ({}))) as { subscriberIds?: unknown[] };
    if (!Array.isArray(body.subscriberIds) || body.subscriberIds.length === 0) {
      return jsonResponse(request, { error: 'Select at least one customer to resend.' }, 400);
    }
    const schedule = await executeD1ScheduleDeliveries(
      env.DB,
      env,
      scheduleId,
      'resend_selected',
      body.subscriberIds.map((v) => String(v))
    );
    return jsonResponse(request, { ok: true, schedule, ...(await listD1SchedulerState(env.DB, env)) });
  }

  if (path.startsWith('/api/club/admin/schedules/') && method === 'DELETE') {
    const adminCheck = await authenticateRole(request, ['admin'], secret);
    if ('error' in adminCheck) return adminCheck.error;
    if (!env.DB) return jsonResponse(request, { error: 'Cloudflare D1 binding DB is not bound.' }, 503);
    const scheduleId = decodeURIComponent(path.replace('/api/club/admin/schedules/', '').trim());
    await env.DB.prepare('DELETE FROM delivery_schedules WHERE id = ?').bind(scheduleId).run();
    return jsonResponse(request, { ok: true, ...(await listD1SchedulerState(env.DB, env)) });
  }

  if (path === '/api/club/scheduler/tick' && method === 'POST') {
    const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
    const envCronSecret = (env.CRON_SECRET || '').trim();
    const bearer = (request.headers.get('Authorization') || '').startsWith('Bearer ')
      ? (request.headers.get('Authorization') || '').slice(7).trim()
      : '';
    const headerSecret = (request.headers.get('X-Cron-Secret') || '').trim();
    const provided = headerSecret || bearer;
    const cronAuthorized = Boolean(
      envCronSecret && provided && timingSafeEqualStr(provided, envCronSecret)
    );
    if (!staffAuth && !cronAuthorized) {
      return jsonResponse(request, { error: 'Admin session or valid CRON_SECRET required.' }, 401);
    }
    if (!env.DB) return jsonResponse(request, { ok: true, processedCount: 0, globalEnabled: true, schedules: [] });

    const state = await listD1SchedulerState(env.DB, env);
    let processedCount = 0;
    if (state.globalEnabled) {
      const nowMs = Date.now();
      for (const s of state.schedules) {
        if (s.enabled && s.status === 'scheduled' && Date.parse(s.scheduledAtIso) <= nowMs) {
          await executeD1ScheduleDeliveries(env.DB, env, s.id, 'all_pending');
          processedCount += 1;
        }
      }
    }
    return jsonResponse(request, { ok: true, processedCount, ...(await listD1SchedulerState(env.DB, env)) });
  }

  // =========================================================================
  // 7. SYSTEM TEST CENTER ORDERS & TEST NOTIFICATIONS (CLOUDFLARE D1)
  // =========================================================================
  const mapTestOrderRow = (r: Record<string, unknown>) => {
    const extra = safeJsonParse<Record<string, unknown>>(r.payload_json, {});
    const total = Number(r.total) || Number(extra.total) || 0;
    const subtotal = Number(extra.subtotal) || total;
    const shippingFee = Number(extra.shippingFee) || 0;
    return {
      ...extra,
      id: String(r.id),
      orderNumber: String(r.order_number),
      customerName: String(r.customer_name),
      customerEmail: String(r.customer_email),
      phone: String(r.phone),
      country: String(extra.country || 'Morocco'),
      countryCode: String(extra.countryCode || 'MA'),
      dialCode: String(extra.dialCode || '+212'),
      city: String(extra.city || ''),
      stateRegion: String(extra.stateRegion || ''),
      postalCode: String(extra.postalCode || ''),
      address: String(extra.address || ''),
      items: safeJsonParse(r.items_json, []),
      subtotal,
      shippingFee,
      total,
      currency: String(r.currency || 'MAD'),
      status: String(extra.status || 'pending'),
      paymentMethod: r.payment_method === 'whatsapp' ? 'whatsapp' : 'nardo_pay',
      paymentStatus: String(r.payment_status || 'pending_verification'),
      notes: r.notes ? String(r.notes) : undefined,
      createdAt: String(r.created_at),
      isTest: true as const,
    };
  };

  if (path === '/api/club/admin/test/emit' && method === 'POST') {
    const adminCheck = await authenticateRole(request, ['admin'], secret);
    if ('error' in adminCheck) return adminCheck.error;
    if (!env.DB) return jsonResponse(request, { error: 'Cloudflare D1 binding DB is not bound.' }, 503);

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const type = typeof body.type === 'string' ? body.type.trim() : '';
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const description = typeof body.description === 'string' ? body.description.trim() : '';
    if (!type || !title || !description) {
      return jsonResponse(request, { error: 'type, title, and description are required.' }, 400);
    }

    const notification = await createD1Notification(
      env.DB,
      env,
      {
        type,
        title,
        description,
        isTest: true,
        orderId: typeof body.orderId === 'string' ? body.orderId : undefined,
        orderNumber: typeof body.orderNumber === 'string' ? body.orderNumber : undefined,
        customerLabel: typeof body.customerLabel === 'string' ? body.customerLabel : undefined,
        metadata:
          body.testOrderSnapshot && typeof body.testOrderSnapshot === 'object'
            ? { testOrderSnapshot: body.testOrderSnapshot }
            : undefined,
      },
      waitUntil
    );
    return jsonResponse(request, { ok: true, notification });
  }

  if ((path === '/api/club/admin/test-orders' || path === '/api/club/test-orders') && method === 'GET') {
    const adminCheck = await authenticateRole(request, ['admin'], secret);
    if ('error' in adminCheck) return adminCheck.error;
    if (!env.DB) return jsonResponse(request, { testOrders: [] });

    const rows = await env.DB.prepare('SELECT * FROM test_orders ORDER BY created_at DESC').all<
      Record<string, unknown>
    >();
    const testOrders = (rows.results || []).map(mapTestOrderRow);
    return jsonResponse(request, { testOrders });
  }

  if ((path === '/api/club/admin/test-orders' || path === '/api/club/test-orders') && method === 'POST') {
    const adminCheck = await authenticateRole(request, ['admin'], secret);
    if ('error' in adminCheck) return adminCheck.error;
    if (!env.DB) return jsonResponse(request, { error: 'Cloudflare D1 binding DB is not bound.' }, 503);

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const items = Array.isArray(body.items) ? body.items : [];
    if (items.length === 0) {
      return jsonResponse(request, { error: 'At least one item is required for a test order.' }, 400);
    }
    const id = `test-ord-${Date.now()}`;
    const orderNumber = String(body.orderNumber || `TEST-CC-${Date.now().toString().slice(-4)}`);
    const now = new Date().toISOString();
    const subtotal = Number(body.subtotal) || 0;
    const shippingFee = Number(body.shippingFee) || 0;
    const total = Number(body.total) || subtotal + shippingFee;
    const paymentMethod = body.paymentMethod === 'whatsapp' ? 'whatsapp' : 'nardo_pay';
    const paymentStatus = paymentMethod === 'whatsapp' ? 'whatsapp_order' : 'pending_verification';
    const extraPayload = {
      country: String(body.country || 'Morocco'),
      countryCode: String(body.countryCode || 'MA'),
      dialCode: String(body.dialCode || '+212'),
      city: String(body.city || 'Casablanca'),
      stateRegion: String(body.stateRegion || 'Casablanca-Settat'),
      postalCode: String(body.postalCode || '20000'),
      address: String(body.address || 'Test Street 101'),
      subtotal,
      shippingFee,
      status: 'pending',
    };

    await env.DB.prepare(
      `INSERT INTO test_orders (
        id, order_number, customer_name, customer_email, phone, items_json, total, currency, payment_method, payment_status, notes, payload_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        id,
        orderNumber,
        String(body.customerName || 'Test VIP Customer'),
        String(body.customerEmail || ''),
        String(body.phone || '+212600000000'),
        JSON.stringify(items),
        total,
        String(body.currency || 'MAD'),
        paymentMethod,
        paymentStatus,
        String(body.notes || 'System Test Center order simulation'),
        JSON.stringify(extraPayload),
        now
      )
      .run();

    const rows = await env.DB.prepare('SELECT * FROM test_orders ORDER BY created_at DESC').all<
      Record<string, unknown>
    >();
    const testOrders = (rows.results || []).map(mapTestOrderRow);
    const testOrder = testOrders.find((o) => o.id === id) || null;
    return jsonResponse(request, { ok: true, id, orderNumber, testOrder, testOrders });
  }

  if (path.startsWith('/api/club/admin/test-orders/') && method === 'PATCH') {
    const adminCheck = await authenticateRole(request, ['admin'], secret);
    if ('error' in adminCheck) return adminCheck.error;
    if (!env.DB) return jsonResponse(request, { error: 'Cloudflare D1 binding DB is not bound.' }, 503);

    const id = decodeURIComponent(path.replace('/api/club/admin/test-orders/', '').trim());
    const existing = await env.DB.prepare('SELECT * FROM test_orders WHERE id = ?')
      .bind(id)
      .first<Record<string, unknown>>();
    if (!existing) {
      return jsonResponse(request, { error: 'Test order not found.' }, 404);
    }

    const patch = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const currentMapped = mapTestOrderRow(existing);
    const merged = {
      ...currentMapped,
      ...patch,
      id: currentMapped.id,
      orderNumber: currentMapped.orderNumber,
      isTest: true as const,
    };

    const { id: _id, orderNumber: _ord, customerName, customerEmail, phone, items, total, currency, paymentMethod, paymentStatus, notes, createdAt: _created, isTest: _isTest, ...extraFields } = merged;
    await env.DB.prepare(
      `UPDATE test_orders SET
        customer_name = ?,
        customer_email = ?,
        phone = ?,
        items_json = ?,
        total = ?,
        currency = ?,
        payment_method = ?,
        payment_status = ?,
        notes = ?,
        payload_json = ?
      WHERE id = ?`
    )
      .bind(
        String(customerName || currentMapped.customerName),
        String(customerEmail ?? currentMapped.customerEmail),
        String(phone || currentMapped.phone),
        JSON.stringify(Array.isArray(items) ? items : currentMapped.items),
        Number(total) || 0,
        String(currency || currentMapped.currency),
        String(paymentMethod || currentMapped.paymentMethod),
        String(paymentStatus || currentMapped.paymentStatus),
        notes ? String(notes) : null,
        JSON.stringify(extraFields),
        id
      )
      .run();

    const rows = await env.DB.prepare('SELECT * FROM test_orders ORDER BY created_at DESC').all<
      Record<string, unknown>
    >();
    const testOrders = (rows.results || []).map(mapTestOrderRow);
    const testOrder = testOrders.find((o) => o.id === id) || null;
    return jsonResponse(request, { ok: true, testOrder, testOrders });
  }

  if (path.startsWith('/api/club/admin/test-orders/') && method === 'DELETE') {
    const adminCheck = await authenticateRole(request, ['admin'], secret);
    if ('error' in adminCheck) return adminCheck.error;
    if (!env.DB) return jsonResponse(request, { error: 'Cloudflare D1 binding DB is not bound.' }, 503);
    const id = decodeURIComponent(path.replace('/api/club/admin/test-orders/', '').trim());
    await env.DB.prepare('DELETE FROM test_orders WHERE id = ?').bind(id).run();
    const rows = await env.DB.prepare('SELECT * FROM test_orders ORDER BY created_at DESC').all<
      Record<string, unknown>
    >();
    const testOrders = (rows.results || []).map(mapTestOrderRow);
    return jsonResponse(request, { ok: true, id, testOrders });
  }

  // =========================================================================
  // 8. ADMIN AUTHENTICATION (STRICT FAIL-CLOSED)
  // =========================================================================
  if (path === '/api/club/admin/status' && method === 'GET') {
    const adminAuth = await extractAuth(request, ['admin'], secret);
    return jsonResponse(request, {
      hasPassword: Boolean(envAdminPass),
      hasEmail: Boolean(envAdminEmail),
      adminEmailHint: adminAuth ? envAdminEmail || adminAuth.email : '',
      usingEnvPassword: Boolean(envAdminPass),
      hasSessionSecret: Boolean(secret),
      authenticated: Boolean(adminAuth),
      authenticatedEmail: adminAuth?.email || '',
    });
  }

  if (path === '/api/club/admin/claim' && method === 'POST') {
    if (!secret) {
      return jsonResponse(
        request,
        { error: 'SESSION_SECRET (>= 32 chars) must be configured in Cloudflare Pages Secrets.' },
        503
      );
    }
    if (!envAdminPass) {
      return jsonResponse(
        request,
        {
          error:
            'Admin credentials must be configured via ADMIN_PASSWORD in Cloudflare Pages Secrets.',
          notConfigured: true,
        },
        503
      );
    }

    const body = (await request.json().catch(() => ({}))) as Record<string, string>;
    const email = body.email || '';
    const password = body.password || '';

    if (
      !password ||
      !timingSafeEqualStr(password, envAdminPass) ||
      (envAdminEmail && (!isValidEmail(email) || !timingSafeEqualStr(email.trim().toLowerCase(), envAdminEmail)))
    ) {
      return jsonResponse(request, { error: 'Incorrect Admin email or password.' }, 401);
    }

    const resolvedEmail =
      envAdminEmail ||
      (isValidEmail(email) ? email.trim().toLowerCase() : 'crescentclub012@gmail.com');
    const token = await signToken('admin', resolvedEmail, secret);
    return jsonResponse(
      request,
      { ok: true, token, email: resolvedEmail, message: 'Signed in with configured Admin credentials.' },
      200,
      { 'Set-Cookie': createCookieHeader(request, ADMIN_COOKIE, token) }
    );
  }

  if (path === '/api/club/admin/login' && method === 'POST') {
    if (!secret) {
      return jsonResponse(
        request,
        { error: 'SESSION_SECRET (>= 32 chars) must be configured in Cloudflare Pages Secrets.' },
        503
      );
    }
    if (!envAdminPass) {
      return jsonResponse(
        request,
        { error: 'Admin password is not configured in Cloudflare environment secrets.' },
        503
      );
    }

    const body = (await request.json().catch(() => ({}))) as Record<string, string>;
    const email = body.email || '';
    const password = body.password || '';

    if (!password) {
      return jsonResponse(request, { error: 'Admin password is required.' }, 400);
    }
    if (!timingSafeEqualStr(password, envAdminPass)) {
      return jsonResponse(request, { error: 'Incorrect Admin email or password.' }, 401);
    }
    if (
      envAdminEmail &&
      (!isValidEmail(email) || !timingSafeEqualStr(email.trim().toLowerCase(), envAdminEmail))
    ) {
      return jsonResponse(request, { error: 'Incorrect Admin email or password.' }, 401);
    }

    const resolvedEmail =
      envAdminEmail ||
      (isValidEmail(email) ? email.trim().toLowerCase() : 'crescentclub012@gmail.com');
    const token = await signToken('admin', resolvedEmail, secret);
    return jsonResponse(request, { ok: true, token, email: resolvedEmail }, 200, {
      'Set-Cookie': createCookieHeader(request, ADMIN_COOKIE, token),
    });
  }

  // =========================================================================
  // CUSTOMER ACCOUNTS (email + password)
  // =========================================================================
  if (path === '/api/club/customer/signup' && method === 'POST') {
    if (!env.DB) return jsonResponse(request, { error: 'Accounts are unavailable right now.' }, 503);
    if (!secret) return jsonResponse(request, { error: 'SESSION_SECRET (>= 32 chars) must be configured.' }, 503);
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const email = String(body.email || '').trim().toLowerCase();
    const password = typeof body.password === 'string' ? body.password : '';
    const name = String(body.name || '').trim().slice(0, 80);
    if (!isValidEmail(email)) return jsonResponse(request, { error: 'Enter a valid email address.' }, 400);
    if (password.length < 8 || password.length > 200) {
      return jsonResponse(request, { error: 'Password must be at least 8 characters.' }, 400);
    }
    await ensureCustomersTable(env.DB);
    const existing = await env.DB.prepare('SELECT id FROM customers WHERE email = ?').bind(email).first();
    if (existing) return jsonResponse(request, { error: 'An account with this email already exists. Log in instead.' }, 409);
    const id = `cus-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
    await env.DB.prepare('INSERT INTO customers (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)')
      .bind(id, email, name, await hashCustomerPassword(password), new Date().toISOString())
      .run();
    const token = await signToken('customer', email, secret, 1000 * 60 * 60 * 24 * 30);
    return jsonResponse(request, { ok: true, customer: { email, name } }, 200, {
      'Set-Cookie': createCookieHeader(request, CUSTOMER_COOKIE, token, 30),
    });
  }

  if (path === '/api/club/customer/login' && method === 'POST') {
    if (!env.DB) return jsonResponse(request, { error: 'Accounts are unavailable right now.' }, 503);
    if (!secret) return jsonResponse(request, { error: 'SESSION_SECRET (>= 32 chars) must be configured.' }, 503);
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const email = String(body.email || '').trim().toLowerCase();
    const password = typeof body.password === 'string' ? body.password : '';
    await ensureCustomersTable(env.DB);
    const row = await env.DB.prepare('SELECT email, name, password_hash FROM customers WHERE email = ?')
      .bind(email)
      .first<{ email: string; name: string; password_hash: string }>();
    const valid = row ? await verifyCustomerPassword(password, row.password_hash) : false;
    if (!row || !valid) return jsonResponse(request, { error: 'Incorrect email or password.' }, 401);
    const token = await signToken('customer', row.email, secret, 1000 * 60 * 60 * 24 * 30);
    return jsonResponse(request, { ok: true, customer: { email: row.email, name: row.name } }, 200, {
      'Set-Cookie': createCookieHeader(request, CUSTOMER_COOKIE, token, 30),
    });
  }

  if (path === '/api/club/customer/me' && method === 'GET') {
    const token = getCookie(request.headers.get('Cookie'), CUSTOMER_COOKIE);
    const verified = token ? await verifyToken(token, ['customer'], secret) : null;
    if (!verified || !env.DB) return jsonResponse(request, { ok: true, customer: null });
    await ensureCustomersTable(env.DB);
    const row = await env.DB.prepare('SELECT email, name FROM customers WHERE email = ?')
      .bind(verified.email)
      .first<{ email: string; name: string }>();
    return jsonResponse(request, { ok: true, customer: row ? { email: row.email, name: row.name } : null });
  }

  if (path === '/api/club/customer/logout' && method === 'POST') {
    return jsonResponse(request, { ok: true }, 200, {
      'Set-Cookie': clearCookieHeader(request, CUSTOMER_COOKIE),
    });
  }

  if (path === '/api/club/admin/logout' && method === 'POST') {
    return jsonResponse(request, { ok: true }, 200, {
      'Set-Cookie': clearCookieHeader(request, ADMIN_COOKIE),
    });
  }

  // =========================================================================
  // 9. OWNER AUTHENTICATION (STRICT FAIL-CLOSED)
  // =========================================================================
  if (path === '/api/club/owner/status' && method === 'GET') {
    const ownerAuth = await extractAuth(request, ['owner'], secret);
    return jsonResponse(request, {
      hasCredentials: Boolean(envOwnerPass),
      usingEnvPassword: Boolean(envOwnerPass),
      hasSessionSecret: Boolean(secret),
      authenticated: Boolean(ownerAuth),
      authenticatedEmail: ownerAuth?.email || '',
    });
  }

  if (path === '/api/club/owner/claim' && method === 'POST') {
    if (!secret) {
      return jsonResponse(
        request,
        { error: 'SESSION_SECRET (>= 32 chars) must be configured in Cloudflare Pages Secrets.' },
        503
      );
    }
    if (!envOwnerPass) {
      return jsonResponse(
        request,
        {
          error:
            'Owner credentials must be configured via OWNER_PASSWORD in Cloudflare Pages Secrets.',
          notConfigured: true,
        },
        503
      );
    }

    const body = (await request.json().catch(() => ({}))) as Record<string, string>;
    const email = body.email || '';
    const password = body.password || '';

    if (
      !password ||
      !timingSafeEqualStr(password, envOwnerPass) ||
      (envOwnerEmail && (!isValidEmail(email) || !timingSafeEqualStr(email.trim().toLowerCase(), envOwnerEmail)))
    ) {
      return jsonResponse(request, { error: 'Incorrect Owner email or password.' }, 401);
    }

    const resolvedEmail =
      envOwnerEmail ||
      (isValidEmail(email) ? email.trim().toLowerCase() : 'crescentclub012@gmail.com');
    const token = await signToken('owner', resolvedEmail, secret);
    return jsonResponse(
      request,
      { ok: true, token, email: resolvedEmail, message: 'Signed in with configured Owner credentials.' },
      200,
      { 'Set-Cookie': createCookieHeader(request, OWNER_COOKIE, token) }
    );
  }

  if (path === '/api/club/owner/login' && method === 'POST') {
    if (!secret) {
      return jsonResponse(
        request,
        { error: 'SESSION_SECRET (>= 32 chars) must be configured in Cloudflare Pages Secrets.' },
        503
      );
    }
    if (!envOwnerPass) {
      return jsonResponse(
        request,
        { error: 'Owner password is not configured in Cloudflare environment secrets.' },
        503
      );
    }

    const body = (await request.json().catch(() => ({}))) as Record<string, string>;
    const email = body.email || '';
    const password = body.password || '';

    if (!password) {
      return jsonResponse(request, { error: 'Owner password is required.' }, 400);
    }
    if (!timingSafeEqualStr(password, envOwnerPass)) {
      return jsonResponse(request, { error: 'Incorrect Owner email or password.' }, 401);
    }
    if (
      envOwnerEmail &&
      (!isValidEmail(email) || !timingSafeEqualStr(email.trim().toLowerCase(), envOwnerEmail))
    ) {
      return jsonResponse(request, { error: 'Incorrect Owner email or password.' }, 401);
    }

    const resolvedEmail =
      envOwnerEmail ||
      (isValidEmail(email) ? email.trim().toLowerCase() : 'crescentclub012@gmail.com');
    const token = await signToken('owner', resolvedEmail, secret);
    return jsonResponse(request, { ok: true, token, email: resolvedEmail }, 200, {
      'Set-Cookie': createCookieHeader(request, OWNER_COOKIE, token),
    });
  }

  if (path === '/api/club/owner/logout' && method === 'POST') {
    return jsonResponse(request, { ok: true }, 200, {
      'Set-Cookie': clearCookieHeader(request, OWNER_COOKIE),
    });
  }

  if (path === '/api/club/owner/settings' && method === 'GET') {
    const ownerCheck = await authenticateRole(request, ['owner'], secret);
    if ('error' in ownerCheck) return ownerCheck.error;
    if (!env.DB) {
      return jsonResponse(request, {
        ok: true,
        ownerSettings: extractOwnerSettingsSlice(null),
        settings: null,
      });
    }
    const existingSettings = await getD1Setting<Record<string, unknown> | null>(env.DB, 'general', null);
    return jsonResponse(request, {
      ok: true,
      ownerSettings: extractOwnerSettingsSlice(existingSettings),
      settings: existingSettings,
    });
  }

  if (path === '/api/club/owner/settings' && method === 'PUT') {
    const ownerCheck = await authenticateRole(request, ['owner'], secret);
    if ('error' in ownerCheck) return ownerCheck.error;
    if (!env.DB) {
      return jsonResponse(request, { error: 'Cloudflare D1 binding DB is not bound.' }, 503);
    }
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const payload = (
      body.ownerSettings && typeof body.ownerSettings === 'object'
        ? body.ownerSettings
        : body.settings && typeof body.settings === 'object'
        ? body.settings
        : body
    ) as Record<string, unknown>;

    const existingSettings = await getD1Setting<Record<string, unknown> | null>(env.DB, 'general', null);
    const prevSettings: Record<string, unknown> =
      existingSettings && typeof existingSettings === 'object' ? { ...existingSettings } : {};

    if (typeof payload.storeOpen === 'boolean') {
      prevSettings.storeOpen = payload.storeOpen;
    }
    if (typeof payload.closedMessage === 'string') {
      prevSettings.closedMessage = payload.closedMessage;
    }
    if (typeof payload.ownerEmail === 'string') {
      prevSettings.ownerEmail = payload.ownerEmail.trim();
    }
    if (typeof payload.supportEmail === 'string') {
      prevSettings.supportEmail = payload.supportEmail.trim();
    }
    if (payload.ownerSocialLinks !== undefined) {
      prevSettings.ownerSocialLinks = normalizeOwnerSocialLinks(payload.ownerSocialLinks);
    }
    if (payload.ownerNotificationPrefs !== undefined) {
      prevSettings.ownerNotificationPrefs = normalizeOwnerNotificationPrefs(payload.ownerNotificationPrefs);
    }
    if (payload.ownerPreOrderSettings !== undefined) {
      prevSettings.ownerPreOrderSettings = normalizeOwnerPreOrderSettings(payload.ownerPreOrderSettings);
    }

    await setD1Setting(env.DB, 'general', prevSettings);
    await markD1CatalogInitialized(env.DB);
    return jsonResponse(request, {
      ok: true,
      ownerSettings: extractOwnerSettingsSlice(prevSettings),
      settings: prevSettings,
    });
  }

  if (
    path.startsWith('/api/club/owner/products/') &&
    path.endsWith('/preorder') &&
    method === 'PUT'
  ) {
    const ownerCheck = await authenticateRole(request, ['owner'], secret);
    if ('error' in ownerCheck) return ownerCheck.error;
    if (!env.DB) {
      return jsonResponse(request, { error: 'Cloudflare D1 binding DB is not bound.' }, 503);
    }
    const productId = decodeURIComponent(
      path.replace('/api/club/owner/products/', '').replace('/preorder', '').trim()
    );
    if (!productId) {
      return jsonResponse(request, { error: 'Product ID is required.' }, 400);
    }
    const existing = await env.DB.prepare('SELECT * FROM products WHERE id = ?')
      .bind(productId)
      .first<Record<string, unknown>>();
    if (!existing) {
      return jsonResponse(request, { error: 'Product not found.' }, 404);
    }
    const body = (await request.json().catch(() => ({}))) as { preOrder?: unknown };
    const incoming = normalizeProductPreOrderConfig(
      body.preOrder && typeof body.preOrder === 'object' ? body.preOrder : body
    );
    const now = new Date().toISOString();
    await env.DB.prepare(
      `UPDATE products
       SET pre_order_enabled = ?,
           pre_order_max = ?,
           pre_order_start_at = ?,
           pre_order_end_at = ?,
           pre_order_ship_date = ?,
           pre_order_owner_locked = ?,
           updated_at = ?
       WHERE id = ?`
    )
      .bind(
        incoming.enabled ? 1 : 0,
        incoming.maxPreOrders,
        incoming.startDate || null,
        incoming.endDate || null,
        incoming.expectedShippingDate || null,
        incoming.ownerLocked ? 1 : 0,
        now,
        productId
      )
      .run();

    const updated = await env.DB.prepare('SELECT * FROM products WHERE id = ?')
      .bind(productId)
      .first<Record<string, unknown>>();
    return jsonResponse(request, {
      ok: true,
      product: updated ? d1RowToProduct(updated) : null,
    });
  }

  // =========================================================================
  // 10. CUSTOMER EARLY ACCESS GATE & PASSCODES CRUD
  // =========================================================================
  if (path === '/api/club/early-access/status' && method === 'GET') {
    const accessAuth = await extractAuth(request, ['early_access', 'admin', 'owner'], secret);
    return jsonResponse(request, {
      unlocked: Boolean(accessAuth),
      role: accessAuth?.role || '',
    });
  }

  if (path === '/api/club/early-access/verify' && method === 'POST') {
    if (!secret) {
      return jsonResponse(
        request,
        { error: 'SESSION_SECRET (>= 32 chars) must be configured in Cloudflare Pages Secrets.' },
        503
      );
    }
    const body = (await request.json().catch(() => ({}))) as { code?: string };
    const entered = typeof body.code === 'string' ? body.code.trim().toUpperCase() : '';
    if (!entered) {
      return jsonResponse(request, { ok: false, error: 'Enter your Early Access password.' }, 400);
    }

    let matchedCode: string | null = null;
    if (env.DB) {
      const found = await env.DB.prepare(
        'SELECT code, active, expires_at FROM access_passwords WHERE code = ?'
      )
        .bind(entered)
        .first<{ code: string; active: number; expires_at: string | null }>();
      if (found) {
        if (!found.active) {
          return jsonResponse(
            request,
            { ok: false, error: 'This Early Access password is currently deactivated.' },
            403
          );
        }
        if (found.expires_at && Date.parse(found.expires_at) <= Date.now()) {
          return jsonResponse(
            request,
            { ok: false, error: 'This Early Access password has expired.' },
            403
          );
        }
        matchedCode = found.code;
        await env.DB.prepare('UPDATE access_passwords SET usage_count = usage_count + 1 WHERE code = ?')
          .bind(matchedCode)
          .run();
      }
    }

    if (!matchedCode) {
      const configuredList = [env.EARLY_ACCESS_CODES || '', env.EARLY_ACCESS_CODE || '']
        .join(',')
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean);
      matchedCode = configuredList.find((c) => timingSafeEqualStr(c, entered)) || null;
    }

    if (!matchedCode) {
      return jsonResponse(request, { ok: false, error: 'Invalid Early Access password.' }, 401);
    }

    const token = await signToken('early_access', matchedCode, secret);
    return jsonResponse(request, { ok: true, token, code: matchedCode }, 200, {
      'Set-Cookie': createCookieHeader(request, ACCESS_COOKIE, token),
    });
  }

  if (path === '/api/club/early-access/lock' && method === 'POST') {
    return jsonResponse(request, { ok: true }, 200, {
      'Set-Cookie': clearCookieHeader(request, ACCESS_COOKIE),
    });
  }

  if (
    (path === '/api/club/admin/access-passwords' || path === '/api/club/early-access/passwords') &&
    method === 'GET'
  ) {
    const adminCheck = await authenticateRole(request, ['admin'], secret);
    if ('error' in adminCheck) return adminCheck.error;
    if (!env.DB) return jsonResponse(request, { passcodes: [] });
    const rows = await env.DB.prepare(
      'SELECT id, code, label, active, expires_at, created_at, usage_count FROM access_passwords ORDER BY created_at DESC'
    ).all<Record<string, unknown>>();
    const passcodes = (rows.results || []).map((r) => ({
      id: String(r.id),
      code: String(r.code),
      label: String(r.label),
      active: Boolean(r.active),
      expiresAt: r.expires_at ? String(r.expires_at) : undefined,
      createdAt: String(r.created_at),
      usageCount: Number(r.usage_count) || 0,
    }));
    return jsonResponse(request, { passcodes });
  }

  if (
    (path === '/api/club/admin/access-passwords' || path === '/api/club/early-access/passwords') &&
    (method === 'PUT' || method === 'POST')
  ) {
    const adminCheck = await authenticateRole(request, ['admin'], secret);
    if ('error' in adminCheck) return adminCheck.error;
    if (!env.DB) return jsonResponse(request, { error: 'Cloudflare D1 binding DB is not bound.' }, 503);

    const body = (await request.json().catch(() => ({}))) as {
      passcodes?: Array<Record<string, unknown>>;
    };
    const passcodes = Array.isArray(body.passcodes) ? body.passcodes : [];
    const now = new Date().toISOString();

    await env.DB.prepare('DELETE FROM access_passwords').run();
    const stmts: D1PreparedStatement[] = [];
    for (const p of passcodes) {
      const cleanCode = String(p.code || '').trim().toUpperCase();
      if (cleanCode.length < 4) continue;
      stmts.push(
        env.DB.prepare(
          `INSERT INTO access_passwords (id, code, label, active, expires_at, created_at, usage_count)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          String(p.id || `pw-${Date.now()}-${stmts.length}`),
          cleanCode,
          String(p.label || 'Private Drop Pass').slice(0, 80),
          p.active !== false ? 1 : 0,
          p.expiresAt ? String(p.expiresAt) : null,
          String(p.createdAt || now),
          Math.max(0, Number(p.usageCount) || 0)
        )
      );
    }
    if (stmts.length > 0) {
      await env.DB.batch(stmts);
    }
    return jsonResponse(request, { ok: true, count: stmts.length });
  }

  if (path.startsWith('/api/club/admin/access-passwords/') && method === 'DELETE') {
    const adminCheck = await authenticateRole(request, ['admin'], secret);
    if ('error' in adminCheck) return adminCheck.error;
    if (!env.DB) return jsonResponse(request, { error: 'Cloudflare D1 binding DB is not bound.' }, 503);
    const pid = decodeURIComponent(path.replace('/api/club/admin/access-passwords/', '').trim());
    await env.DB.prepare('DELETE FROM access_passwords WHERE id = ?').bind(pid).run();
    return jsonResponse(request, { ok: true, deletedId: pid });
  }

  // =========================================================================
  // 11. INTEGRATIONS, RESEND EMAILS & NARDOPAY VERIFICATION
  // =========================================================================
  if (path === '/api/club/admin/integrations' && method === 'GET') {
    const adminCheck = await authenticateRole(request, ['admin'], secret);
    if ('error' in adminCheck) return adminCheck.error;

    const resendKey = (env.RESEND_API_KEY || '').trim();
    const nardoKey = getEnvNardoKey(env);
    const checkoutUrlEnv = getEnvNardoCheckoutUrl(env);

    return jsonResponse(request, {
      hasResendKey: Boolean(resendKey),
      resendMasked: maskSecret(resendKey),
      resendFromEnv: Boolean(resendKey),
      hasNardoKey: Boolean(nardoKey),
      nardoMasked: maskSecret(nardoKey),
      nardoFromEnv: Boolean(nardoKey),
      hasNardoCheckoutUrlEnv: Boolean(checkoutUrlEnv),
      nardoCheckoutUrlEnv: checkoutUrlEnv,
      hasD1: Boolean(env.DB),
      hasR2: Boolean(env.IMAGES_BUCKET),
      hasSessionSecret: Boolean(secret),
      hasAdminPassword: Boolean(envAdminPass),
      hasOwnerPassword: Boolean(envOwnerPass),
      hasCronSecret: Boolean((env.CRON_SECRET || '').trim()),
      hasVapidKeys: Boolean((env.VAPID_PUBLIC_KEY || '').trim() && (env.VAPID_PRIVATE_KEY || '').trim()),
      vapidPublicKey: (env.VAPID_PUBLIC_KEY || '').trim(),
      smsProviderConfigured: false,
    });
  }

  if (path === '/api/club/admin/integrations' && method === 'PUT') {
    const adminCheck = await authenticateRole(request, ['admin'], secret);
    if ('error' in adminCheck) return adminCheck.error;
    if (!env.DB) return jsonResponse(request, { error: 'Cloudflare D1 binding DB is not bound.' }, 503);

    const body = (await request.json().catch(() => ({}))) as {
      integrations?: Record<string, unknown>;
    };
    if (body.integrations && typeof body.integrations === 'object') {
      await setD1Setting(env.DB, 'integrations', body.integrations);
    }
    return jsonResponse(request, { ok: true });
  }

  if (path === '/api/club/resend/send' && method === 'POST') {
    const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
    if (!staffAuth) {
      return jsonResponse(request, { error: 'Authentication required to dispatch emails.' }, 401);
    }

    const body = (await request.json().catch(() => ({}))) as {
      to?: string;
      from?: string;
      subject?: string;
      html?: string;
      text?: string;
      orderId?: string;
      orderNumber?: string;
      receiptTarget?: 'customer' | 'owner';
      purpose?: 'order_receipt' | 'early_access' | 'general';
    };
    if (!isValidEmail(body.to)) {
      return jsonResponse(request, { sent: false, error: 'Valid recipient email is required.' }, 400);
    }

    const resendKey = (env.RESEND_API_KEY || '').trim();
    if (!resendKey) {
      if (env.DB) {
        const failMsg = 'RESEND_API_KEY is not configured in Cloudflare environment.';
        await createD1Notification(
          env.DB,
          env,
          {
            type: body.purpose === 'early_access' ? 'early_access_email_failed' : 'email_failed',
            category: 'email_errors',
            title: 'Email Dispatch Not Sent (Missing Key)',
            description: `To ${body.to}: ${failMsg}`,
            orderId: body.orderId,
            orderNumber: body.orderNumber,
            targetSection: body.purpose === 'early_access' ? 'early_access' : 'orders',
          },
          waitUntil
        );
      }
      return jsonResponse(request, {
        sent: false,
        reason: 'RESEND_API_KEY is not configured in Cloudflare environment.',
      });
    }

    try {
      const sender =
        (typeof body.from === 'string' && body.from.trim()) ||
        (env.RESEND_FROM_EMAIL || '').trim() ||
        'CRESCENT CLUB® <onboarding@resend.dev>';
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: sender,
          to: [body.to.trim()],
          subject: body.subject?.trim() || 'CRESCENT CLUB® — Notification',
          html: body.html || '<p>CRESCENT CLUB®</p>',
          text: typeof body.text === 'string' ? body.text : undefined,
        }),
      });
      const resendData = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
      if (!res.ok) {
        const errMsg = resendData.message || `Resend returned ${res.status}`;
        if (env.DB) {
          if (body.orderId && (body.receiptTarget === 'customer' || body.receiptTarget === 'owner')) {
            const col =
              body.receiptTarget === 'owner'
                ? 'owner_receipt_status = ?, owner_receipt_error = ?'
                : 'customer_receipt_status = ?, customer_receipt_error = ?';
            await env.DB.prepare(`UPDATE orders SET ${col}, updated_at = ? WHERE id = ?`)
              .bind('failed', errMsg, new Date().toISOString(), body.orderId)
              .run();
            await appendD1OrderHistory(env.DB, {
              orderId: body.orderId,
              orderNumber: body.orderNumber || body.orderId,
              eventType: 'email_failed',
              actorRole: staffAuth.role,
              actorEmail: staffAuth.email,
              details: `${body.receiptTarget} receipt email failed: ${errMsg}`,
            });
          }
          await createD1Notification(
            env.DB,
            env,
            {
              type: body.purpose === 'early_access' ? 'early_access_email_failed' : 'email_failed',
              category: 'email_errors',
              title: `Email Failed (${body.orderNumber || body.to})`,
              description: errMsg,
              orderId: body.orderId,
              orderNumber: body.orderNumber,
              targetSection: body.purpose === 'early_access' ? 'early_access' : 'orders',
            },
            waitUntil
          );
        }
        return jsonResponse(
          request,
          { sent: false, error: errMsg },
          502
        );
      }

      if (env.DB) {
        if (body.orderId && (body.receiptTarget === 'customer' || body.receiptTarget === 'owner')) {
          const col =
            body.receiptTarget === 'owner'
              ? 'owner_receipt_status = ?, owner_receipt_error = NULL'
              : 'customer_receipt_status = ?, customer_receipt_error = NULL';
          await env.DB.prepare(`UPDATE orders SET ${col}, updated_at = ? WHERE id = ?`)
            .bind('sent', new Date().toISOString(), body.orderId)
            .run();
          await appendD1OrderHistory(env.DB, {
            orderId: body.orderId,
            orderNumber: body.orderNumber || body.orderId,
            eventType: 'email_sent',
            actorRole: staffAuth.role,
            actorEmail: staffAuth.email,
            details: `${body.receiptTarget} receipt email sent to ${body.to.trim()} (${resendData.id || 'OK'}).`,
          });
        }
        if (body.purpose === 'order_receipt' || body.orderId) {
          await createD1Notification(
            env.DB,
            env,
            {
              type: 'order_email_sent',
              category: 'orders',
              title: `Order Email Sent — ${body.orderNumber || body.to.trim()}`,
              description: `Receipt delivered to ${body.to.trim()} via Resend.`,
              orderId: body.orderId,
              orderNumber: body.orderNumber,
              targetSection: 'orders',
            },
            waitUntil
          );
        }
      }
      return jsonResponse(request, { sent: true, id: resendData.id || '' });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Failed to reach Resend API.';
      if (env.DB) {
        await createD1Notification(
          env.DB,
          env,
          {
            type: body.purpose === 'early_access' ? 'early_access_email_failed' : 'email_failed',
            category: 'email_errors',
            title: 'Email Dispatch Error',
            description: `To ${body.to}: ${errMsg}`,
            orderId: body.orderId,
            orderNumber: body.orderNumber,
            targetSection: body.purpose === 'early_access' ? 'early_access' : 'orders',
          },
          waitUntil
        );
      }
      return jsonResponse(
        request,
        { sent: false, error: errMsg },
        502
      );
    }
  }

  if (path === '/api/club/nardo/checkout' && method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const cleanOrderNo = String(body.orderNumber || `CC-${Date.now()}`).trim();

    let authoritativeAmount = Math.max(0, Number(body.amount) || 0);
    let authoritativeCurrency = String(body.currency || 'MAD');
    if (env.DB && cleanOrderNo) {
      const existingOrder = await env.DB.prepare(
        'SELECT total, currency FROM orders WHERE order_number = ?'
      )
        .bind(cleanOrderNo)
        .first<{ total: number; currency: string }>();
      if (existingOrder) {
        authoritativeAmount = Number(existingOrder.total) || authoritativeAmount;
        authoritativeCurrency = String(existingOrder.currency || authoritativeCurrency);
      }
    }

    const nardoKey = getEnvNardoKey(env);
    const apiEndpoint = getEnvNardoApiEndpoint(env);
    const fallbackUrl =
      (typeof body.checkoutUrl === 'string' ? body.checkoutUrl.trim() : '') ||
      getEnvNardoCheckoutUrl(env);

    if (nardoKey) {
      try {
        const nardoRes = await fetch(apiEndpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${nardoKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            link_type: 'payment',
            product_name: `CRESCENT CLUB® ${cleanOrderNo}`,
            amount_mode: 'fixed',
            amount: authoritativeAmount,
            currency: authoritativeCurrency,
            description: `CRESCENT CLUB® Order ${cleanOrderNo}`,
          }),
        });
        const data = (await nardoRes.json().catch(() => ({}))) as {
          url?: string;
          link_id?: string;
          link_code?: string;
        };
        if (nardoRes.ok && data.url) {
          return jsonResponse(request, {
            configured: true,
            mode: 'api_payment_link',
            linkId: data.link_id || '',
            linkCode: data.link_code || '',
            redirectUrl: forceCheckoutOnlyUrl(data.url),
          });
        }
      } catch {
        // Fall through to direct fallback URL
      }
    }

    if (!fallbackUrl) {
      return jsonResponse(request, { configured: false, redirectUrl: '' });
    }
    try {
      const parsed = new URL(forceCheckoutOnlyUrl(fallbackUrl));
      parsed.searchParams.set('reference', cleanOrderNo);
      parsed.searchParams.set('amount', String(authoritativeAmount));
      parsed.searchParams.set('currency', authoritativeCurrency);
      return jsonResponse(request, {
        configured: true,
        mode: 'direct_url',
        redirectUrl: parsed.toString(),
      });
    } catch {
      return jsonResponse(
        request,
        { configured: false, redirectUrl: '', error: 'Invalid NardoPay checkout URL.' },
        400
      );
    }
  }

  if ((path === '/api/club/nardo/verify' || path === '/api/club/nardo/webhook') && method === 'POST') {
    const rawBody = await request.text();
    const body = safeJsonParse<Record<string, unknown>>(rawBody, {});
    const orderNumber = String(body.orderNumber || body.order_number || body.reference || '').trim();
    if (!orderNumber) {
      return jsonResponse(request, { verified: false, error: 'Order number is required.' }, 400);
    }

    const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
    const nardoSecret = getEnvNardoWebhookSecret(env);
    const headerSig = (
      request.headers.get('X-NardoPay-Signature') ||
      request.headers.get('X-Webhook-Signature') ||
      ''
    ).trim();
    const providedSig = String(body.signature || headerSig || '').trim();

    let webhookVerified = false;
    if (nardoSecret && providedSig) {
      const payloadStr = `${orderNumber}:${body.amount ?? ''}:${body.currency ?? ''}:${body.transactionRef ?? ''}`;
      const expectedPayloadSig = await signHmac(payloadStr, nardoSecret);
      const expectedRawSig = await signHmac(rawBody, nardoSecret);
      webhookVerified =
        timingSafeEqualStr(providedSig.toLowerCase(), expectedPayloadSig.toLowerCase()) ||
        timingSafeEqualStr(providedSig.toLowerCase(), expectedRawSig.toLowerCase());
      if (!webhookVerified) {
        return jsonResponse(
          request,
          { verified: false, error: 'Invalid NardoPay verification signature.' },
          403
        );
      }
    }

    if (!webhookVerified && !staffAuth) {
      return jsonResponse(
        request,
        {
          verified: false,
          error:
            'Payment has not been verified by NardoPay webhook yet. Verify via signed NardoPay webhook or Admin/Owner dashboard.',
        },
        403
      );
    }

    const ref = String(body.transactionRef || body.transaction_id || `VERIFIED-${orderNumber}`);
    const verifiedAt = new Date().toISOString();
    let inventoryDeductedNow = false;
    let verificationMode = webhookVerified ? 'provider_webhook_hmac' : 'provider_api_verified';

    if (env.DB) {
      const orderRow = await env.DB.prepare('SELECT * FROM orders WHERE order_number = ?')
        .bind(orderNumber)
        .first<Record<string, unknown>>();
      if (!orderRow) {
        return jsonResponse(request, { verified: false, error: 'Order not found.' }, 404);
      }

      const webhookStatus = String(body.status || '').toLowerCase();
      if (webhookVerified && (webhookStatus === 'failed' || webhookStatus === 'cancelled')) {
        await releaseD1PreOrderCapacityOnce(env.DB, String(orderRow.id), { role: 'nardopay_webhook' });
        await env.DB.prepare('UPDATE orders SET payment_status = ?, updated_at = ? WHERE id = ?')
          .bind('failed', verifiedAt, String(orderRow.id))
          .run();
        await appendD1OrderHistory(env.DB, {
          orderId: String(orderRow.id),
          orderNumber,
          eventType: 'payment_failed',
          actorRole: 'nardopay_webhook',
          details: `NardoPay reported payment ${webhookStatus}.`,
        });
        await createD1Notification(
          env.DB,
          env,
          {
            type: 'payment_failed',
            category: 'payments',
            title: `Payment Failed — ${orderNumber}`,
            description: `${String(orderRow.customer_name || 'Customer')} • NardoPay status: ${webhookStatus}.`,
            orderId: String(orderRow.id),
            orderNumber,
            targetSection: Boolean(orderRow.is_preorder) ? 'preorders' : 'orders',
          },
          waitUntil
        );
        return jsonResponse(request, {
          verified: false,
          status: 'failed',
          orderNumber,
        });
      }

      if (!webhookVerified && String(orderRow.payment_status) === 'verified_paid') {
        return jsonResponse(request, {
          verified: true,
          verificationMode: 'provider_webhook_hmac',
          reference: String(orderRow.payment_reference || ref),
          verifiedAt: String(orderRow.payment_verified_at || verifiedAt),
          inventoryDeductedNow: false,
          alreadyVerified: true,
        });
      }

      const isNardoMethod = String(orderRow.payment_method || 'nardo_pay') === 'nardo_pay';
      if (!webhookVerified && isNardoMethod) {
        const verifyEndpoint = (
          env.NARDO_PAY_VERIFICATION_ENDPOINT ||
          env.NARDOPAY_VERIFICATION_ENDPOINT ||
          ''
        ).trim();
        const nardoKey = getEnvNardoKey(env);
        let providerConfirmed = false;

        if (verifyEndpoint && nardoKey) {
          try {
            const pRes = await fetch(verifyEndpoint, {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${nardoKey}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                orderNumber,
                reference: orderNumber,
                transactionRef: body.transactionRef || body.transaction_id || '',
              }),
            });
            const pData = (await pRes.json().catch(() => ({}))) as {
              paid?: boolean;
              verified?: boolean;
              status?: string;
              amount?: number;
            };
            const pStatus = String(pData.status || '').toLowerCase();
            const amountMatches =
              pData.amount === undefined ||
              Math.abs(Number(pData.amount) - Number(orderRow.total || 0)) <= 0.01;
            providerConfirmed =
              pRes.ok &&
              amountMatches &&
              (Boolean(pData.verified) ||
                Boolean(pData.paid) ||
                pStatus === 'paid' ||
                pStatus === 'completed' ||
                pStatus === 'succeeded');
          } catch {
            providerConfirmed = false;
          }
        }

        if (!providerConfirmed) {
          return jsonResponse(
            request,
            {
              verified: false,
              awaitingWebhook: true,
              error:
                'Payment cannot be marked paid yet. Awaiting signed NardoPay webhook or confirmed NardoPay server verification.',
            },
            422
          );
        }
      } else if (!webhookVerified && !isNardoMethod) {
        verificationMode = `staff_${staffAuth?.role}_whatsapp_reconciled`;
      }

      if (webhookVerified && body.amount !== undefined) {
        const expectedTotal = Number(orderRow.total) || 0;
        const paidAmount = Number(body.amount);
        if (!Number.isFinite(paidAmount) || Math.abs(paidAmount - expectedTotal) > 0.01) {
          return jsonResponse(
            request,
            { verified: false, error: 'Webhook payment amount does not match order total.' },
            400
          );
        }
      }

      const isPreOrder = Boolean(orderRow.is_preorder);
      const nextFulfillment =
        !orderRow.fulfillment_status || orderRow.fulfillment_status === 'pending'
          ? isPreOrder
            ? 'preorder_confirmed'
            : 'confirmed'
          : String(orderRow.fulfillment_status);

      // Atomically mark inventory_deducted = 1 only once
      const updateRes = await env.DB.prepare(
        `UPDATE orders
         SET payment_status = 'verified_paid',
             payment_verified_at = ?,
             payment_reference = ?,
             status = CASE WHEN status = 'pending' THEN 'paid' ELSE status END,
             fulfillment_status = ?,
             inventory_deducted = 1,
             updated_at = ?
         WHERE order_number = ? AND inventory_deducted = 0`
      )
        .bind(verifiedAt, ref, nextFulfillment, verifiedAt, orderNumber)
        .run();

      if ((updateRes.meta?.changes || 0) === 1) {
        inventoryDeductedNow = true;
        const items = safeJsonParse<Array<{ productId?: string; id?: string; quantity?: number; isPreOrder?: boolean }>>(
          orderRow.items_json,
          []
        );
        for (const item of items) {
          if (item.isPreOrder) continue;
          const pid = String(item.productId || item.id || '').trim();
          const qty = Math.max(0, Math.floor(Number(item.quantity) || 0));
          if (pid && qty > 0) {
            await env.DB.prepare('UPDATE products SET stock = MAX(0, stock - ?), updated_at = ? WHERE id = ?')
              .bind(qty, verifiedAt, pid)
              .run();
            const prodAfter = await env.DB.prepare('SELECT id, title, stock FROM products WHERE id = ?')
              .bind(pid)
              .first<{ id: string; title: string; stock: number }>();
            if (prodAfter && Number(prodAfter.stock) <= 3) {
              await createD1Notification(
                env.DB,
                env,
                {
                  type: 'low_stock',
                  category: 'orders',
                  title:
                    Number(prodAfter.stock) === 0
                      ? `Sold Out — ${prodAfter.title}`
                      : `Low Stock (${prodAfter.stock} left) — ${prodAfter.title}`,
                  description: `${prodAfter.title} reached ${prodAfter.stock} unit(s) after order ${orderNumber}.`,
                  targetSection: 'products',
                  dedupeKey: `low_stock:${prodAfter.id}:${prodAfter.stock}`,
                },
                waitUntil
              );
            }
          }
        }

        await appendD1OrderHistory(env.DB, {
          orderId: String(orderRow.id),
          orderNumber,
          eventType: 'payment_verified',
          actorRole: webhookVerified ? 'nardopay_webhook' : staffAuth?.role || 'system',
          actorEmail: staffAuth?.email,
          details: `Payment verified (${verificationMode}, ref ${ref}) and ${
            isPreOrder ? 'pre-order confirmed' : 'inventory deducted once'
          }.`,
        });

        await createD1Notification(
          env.DB,
          env,
          {
            type: 'payment_verified',
            category: 'payments',
            title: `Payment Verified — ${orderNumber}`,
            description: `${String(orderRow.customer_name || 'Customer')} • ${Number(
              orderRow.total || 0
            )} ${String(orderRow.currency || 'MAD')} • Ref ${ref}`,
            orderId: String(orderRow.id),
            orderNumber,
            customerLabel: String(orderRow.customer_name || ''),
            targetSection: isPreOrder ? 'preorders' : 'orders',
            dedupeKey: `payment_verified:${orderNumber}`,
          },
          waitUntil
        );
      }
    }

    return jsonResponse(request, {
      verified: true,
      verificationMode,
      method: webhookVerified ? 'nardo_signature' : `staff_${staffAuth?.role}`,
      reference: ref,
      verifiedAt,
      inventoryDeductedNow,
    });
  }

  // =========================================================================
  // 12. SHOPIFY-STYLE NOTIFICATIONS CENTER, SSE STREAM & REAL WEB PUSH (VAPID)
  // =========================================================================
  if (path === '/api/club/notifications' && method === 'GET') {
    const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
    if (!staffAuth) return jsonResponse(request, { error: 'Authentication required.' }, 401);
    if (!env.DB) return jsonResponse(request, { notifications: [], unreadCount: 0 });

    const role = staffAuth.role === 'owner' ? 'owner' : 'admin';
    const category = url.searchParams.get('category');
    const notifications = await listD1NotificationsForRole(env.DB, role, category);
    const allForCount =
      category && category !== 'all'
        ? await listD1NotificationsForRole(env.DB, role, null)
        : notifications;
    const unreadCount = allForCount.filter((n) => !n.read).length;

    return jsonResponse(request, { notifications, unreadCount });
  }

  if (path === '/api/club/notifications/read-all' && method === 'POST') {
    const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
    if (!staffAuth) return jsonResponse(request, { error: 'Authentication required.' }, 401);
    if (!env.DB) return jsonResponse(request, { ok: true, notifications: [], unreadCount: 0 });

    const role = staffAuth.role === 'owner' ? 'owner' : 'admin';
    const col = role === 'owner' ? 'is_read_owner' : 'is_read_admin';
    await env.DB.prepare(`UPDATE notifications SET ${col} = 1`).run();
    const notifications = await listD1NotificationsForRole(env.DB, role);
    return jsonResponse(request, { ok: true, notifications, unreadCount: 0 });
  }

  if (path === '/api/club/notifications/clear-tests' && method === 'DELETE') {
    const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
    if (!staffAuth) return jsonResponse(request, { error: 'Authentication required.' }, 401);
    if (!env.DB) return jsonResponse(request, { ok: true, notifications: [], unreadCount: 0 });

    const role = staffAuth.role === 'owner' ? 'owner' : 'admin';
    await env.DB.prepare('DELETE FROM notifications WHERE is_test = 1').run();
    const notifications = await listD1NotificationsForRole(env.DB, role);
    return jsonResponse(request, {
      ok: true,
      notifications,
      unreadCount: notifications.filter((n) => !n.read).length,
    });
  }

  if (path.startsWith('/api/club/notifications/') && path.endsWith('/read') && method === 'POST') {
    const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
    if (!staffAuth) return jsonResponse(request, { error: 'Authentication required.' }, 401);
    if (!env.DB) return jsonResponse(request, { ok: true, notifications: [], unreadCount: 0 });

    const id = decodeURIComponent(
      path.replace('/api/club/notifications/', '').replace('/read', '').trim()
    );
    const body = (await request.json().catch(() => ({}))) as { read?: boolean };
    const role = staffAuth.role === 'owner' ? 'owner' : 'admin';
    const col = role === 'owner' ? 'is_read_owner' : 'is_read_admin';
    await env.DB.prepare(`UPDATE notifications SET ${col} = ? WHERE id = ?`)
      .bind(body.read !== false ? 1 : 0, id)
      .run();
    const notifications = await listD1NotificationsForRole(env.DB, role);
    return jsonResponse(request, {
      ok: true,
      notifications,
      unreadCount: notifications.filter((n) => !n.read).length,
    });
  }

  if (path.startsWith('/api/club/notifications/') && method === 'DELETE') {
    const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
    if (!staffAuth) return jsonResponse(request, { error: 'Authentication required.' }, 401);
    if (!env.DB) return jsonResponse(request, { ok: true, notifications: [], unreadCount: 0 });

    const id = decodeURIComponent(path.replace('/api/club/notifications/', '').trim());
    const role = staffAuth.role === 'owner' ? 'owner' : 'admin';
    await env.DB.prepare('DELETE FROM notifications WHERE id = ?').bind(id).run();
    const notifications = await listD1NotificationsForRole(env.DB, role);
    return jsonResponse(request, {
      ok: true,
      deletedId: id,
      notifications,
      unreadCount: notifications.filter((n) => !n.read).length,
    });
  }

  if (path === '/api/club/events/stream' && method === 'GET') {
    const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
    if (!staffAuth) return jsonResponse(request, { error: 'Authentication required.' }, 401);

    const role = staffAuth.role === 'owner' ? 'owner' : 'admin';
    const notifications = env.DB ? await listD1NotificationsForRole(env.DB, role) : [];
    const unreadCount = notifications.filter((n) => !n.read).length;
    const payload = `event: notification:sync\ndata: ${JSON.stringify({ unreadCount, latestId: notifications[0]?.id || null })}\n\n`;
    return new Response(payload, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        ...buildSameOriginCorsHeaders(request),
      },
    });
  }

  if (path === '/api/club/push/vapid-public-key' && method === 'GET') {
    const pub = (env.VAPID_PUBLIC_KEY || '').trim();
    const priv = (env.VAPID_PRIVATE_KEY || '').trim();
    return jsonResponse(request, {
      configured: Boolean(pub && priv),
      publicKey: pub,
    });
  }

  if (path === '/api/club/push/subscriptions' && method === 'GET') {
    const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
    if (!staffAuth) return jsonResponse(request, { error: 'Authentication required.' }, 401);
    if (!env.DB) return jsonResponse(request, { subscriptions: [] });

    const rows =
      staffAuth.role === 'owner'
        ? await env.DB.prepare('SELECT * FROM push_subscriptions ORDER BY created_at DESC').all<
            Record<string, unknown>
          >()
        : await env.DB.prepare(
            'SELECT * FROM push_subscriptions WHERE role = ? ORDER BY created_at DESC'
          )
            .bind('admin')
            .all<Record<string, unknown>>();

    const subscriptions = (rows.results || []).map((r) => ({
      id: String(r.id),
      role: String(r.role),
      userEmail: String(r.user_email),
      endpoint: String(r.endpoint),
      userAgent: r.user_agent ? String(r.user_agent) : undefined,
      enabled: Boolean(r.enabled),
      lastError: r.last_error ? String(r.last_error) : undefined,
      lastSentAt: r.last_sent_at ? String(r.last_sent_at) : undefined,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));
    return jsonResponse(request, { subscriptions });
  }

  if (path === '/api/club/push/subscribe' && method === 'POST') {
    const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
    if (!staffAuth) return jsonResponse(request, { error: 'Authentication required.' }, 401);
    if (!env.DB) return jsonResponse(request, { error: 'Cloudflare D1 binding DB is not bound.' }, 503);

    const body = (await request.json().catch(() => ({}))) as {
      endpoint?: string;
      keys?: { p256dh?: string; auth?: string };
      p256dh?: string;
      auth?: string;
      userAgent?: string;
    };
    const endpoint = String(body.endpoint || '').trim();
    const p256dh = String(body.keys?.p256dh || body.p256dh || '').trim();
    const auth = String(body.keys?.auth || body.auth || '').trim();
    if (!endpoint.startsWith('https://') || !p256dh || !auth) {
      return jsonResponse(
        request,
        { error: 'Valid HTTPS Web Push endpoint and encryption keys (p256dh, auth) are required.' },
        400
      );
    }

    const id = `push-${Date.now()}-${Math.floor(100 + Math.random() * 899)}`;
    const now = new Date().toISOString();
    const role = staffAuth.role === 'owner' ? 'owner' : 'admin';
    const userAgent = String(body.userAgent || request.headers.get('User-Agent') || '').slice(0, 260);

    await env.DB.prepare(
      `INSERT INTO push_subscriptions (
        id, role, user_email, endpoint, p256dh, auth, user_agent, enabled, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
      ON CONFLICT(endpoint) DO UPDATE SET
        role = excluded.role,
        user_email = excluded.user_email,
        p256dh = excluded.p256dh,
        auth = excluded.auth,
        user_agent = excluded.user_agent,
        enabled = 1,
        last_error = NULL,
        updated_at = excluded.updated_at`
    )
      .bind(id, role, staffAuth.email || role, endpoint, p256dh, auth, userAgent, now, now)
      .run();

    const saved = await env.DB.prepare('SELECT * FROM push_subscriptions WHERE endpoint = ?')
      .bind(endpoint)
      .first<Record<string, unknown>>();

    return jsonResponse(request, {
      ok: true,
      subscription: saved
        ? {
            id: String(saved.id),
            role: String(saved.role),
            userEmail: String(saved.user_email),
            endpoint: String(saved.endpoint),
            userAgent: saved.user_agent ? String(saved.user_agent) : undefined,
            enabled: Boolean(saved.enabled),
            createdAt: String(saved.created_at),
            updatedAt: String(saved.updated_at),
          }
        : null,
    });
  }

  if (path === '/api/club/push/unsubscribe' && method === 'POST') {
    const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
    if (!staffAuth) return jsonResponse(request, { error: 'Authentication required.' }, 401);
    if (!env.DB) return jsonResponse(request, { ok: true });

    const body = (await request.json().catch(() => ({}))) as { endpoint?: string; id?: string };
    if (body.endpoint) {
      await env.DB.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?')
        .bind(String(body.endpoint))
        .run();
    } else if (body.id) {
      await env.DB.prepare('DELETE FROM push_subscriptions WHERE id = ?')
        .bind(String(body.id))
        .run();
    }
    return jsonResponse(request, { ok: true });
  }

  if (path.startsWith('/api/club/push/subscriptions/') && method === 'DELETE') {
    const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
    if (!staffAuth) return jsonResponse(request, { error: 'Authentication required.' }, 401);
    if (!env.DB) return jsonResponse(request, { ok: true });

    const subId = decodeURIComponent(path.replace('/api/club/push/subscriptions/', '').trim());
    if (staffAuth.role === 'owner') {
      await env.DB.prepare('DELETE FROM push_subscriptions WHERE id = ?').bind(subId).run();
    } else {
      await env.DB.prepare('DELETE FROM push_subscriptions WHERE id = ? AND role = ?')
        .bind(subId, 'admin')
        .run();
    }
    return jsonResponse(request, { ok: true, deletedId: subId });
  }

  if (path === '/api/club/push/test' && method === 'POST') {
    const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
    if (!staffAuth) return jsonResponse(request, { error: 'Authentication required.' }, 401);
    if (!env.DB) return jsonResponse(request, { error: 'Cloudflare D1 binding DB is not bound.' }, 503);

    const body = (await request.json().catch(() => ({}))) as {
      subscriptionId?: string;
      title?: string;
      body?: string;
    };
    const role = staffAuth.role === 'owner' ? 'owner' : 'admin';
    const result = await dispatchWebPushToStaff(
      env.DB,
      env,
      role,
      {
        title: String(body.title || 'CRESCENT CLUB® — Push Active'),
        body: String(
          body.body || `Real Web Push verified for ${role.toUpperCase()} (${staffAuth.email || 'staff'}).`
        ),
        url: role === 'owner' ? '/owner?tab=notifications' : '/admin?tab=orders',
        tag: `push-test-${Date.now()}`,
      },
      body.subscriptionId ? String(body.subscriptionId) : undefined
    );

    if (result.sentCount === 0 && result.errors.length > 0) {
      return jsonResponse(request, { ok: false, ...result }, 422);
    }
    return jsonResponse(request, { ok: true, ...result });
  }

  // Protected notification event hooks when called on Pages Edge
  if (
    (path === '/api/club/events/store-status' ||
      path === '/api/club/events/low-stock' ||
      path === '/api/club/events/early-access-approved') &&
    method === 'POST'
  ) {
    const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
    if (!staffAuth) return jsonResponse(request, { error: 'Authentication required.' }, 401);
    if (env.DB) {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      if (path === '/api/club/events/store-status') {
        await createD1Notification(
          env.DB,
          env,
          {
            type: 'store_status',
            category: 'orders',
            title: body.storeOpen === false ? 'Storefront Closed' : 'Storefront Updated',
            description: `Store visibility updated by ${staffAuth.role}.`,
            targetSection: 'settings',
          },
          waitUntil
        );
      }
    }
    return jsonResponse(request, { ok: true });
  }

  if (path === '/api/club/events/order' || path === '/api/club/events/early-access') {
    return jsonResponse(request, { ok: true });
  }

  if (path === '/api/club/health' && method === 'GET') {
    return jsonResponse(request, {
      ok: true,
      serverTime: new Date().toISOString(),
      hasD1: Boolean(env.DB),
      hasR2: Boolean(env.IMAGES_BUCKET),
      resendConfigured: Boolean((env.RESEND_API_KEY || '').trim()),
      nardoConfigured: Boolean(getEnvNardoKey(env)),
      hasSessionSecret: Boolean(secret),
      hasAdminPassword: Boolean(envAdminPass),
      hasOwnerPassword: Boolean(envOwnerPass),
      hasCronSecret: Boolean((env.CRON_SECRET || '').trim()),
      hasVapidKeys: Boolean((env.VAPID_PUBLIC_KEY || '').trim() && (env.VAPID_PRIVATE_KEY || '').trim()),
      sseClients: 0,
    });
  }

  return jsonResponse(request, { error: 'API route not found', path }, 404);
}

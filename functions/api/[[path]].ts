// Cloudflare Pages Functions Edge Handler for CRESCENT CLUB® API
// Provides Cloudflare D1 Database integration, Cloudflare R2 Object Storage for Images,
// strict fail-closed Edge authentication, Resend dispatch, NardoPay checkout & HMAC verification,
// authoritative server-side pricing/stock deduction, and Early Access D1 scheduling.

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
  NARDOPAY_API_KEY?: string;
  NARDOPAY_MERCHANT_KEY?: string;
  NARDOPAY_SECRET_KEY?: string;
  NARDOPAY_WEBHOOK_SECRET?: string;
  NARDOPAY_CHECKOUT_URL?: string;
  NARDOPAY_API_ENDPOINT?: string;

  CRON_SECRET?: string;
  SITE_URL?: string;
  ALLOWED_ORIGINS?: string;
}

type EdgeRole = 'admin' | 'owner' | 'early_access';

const ADMIN_COOKIE = 'crescent_admin_token';
const OWNER_COOKIE = 'crescent_owner_token';
const ACCESS_COOKIE = 'crescent_access_token';
const DEFAULT_NARDO_PAYMENT_LINK_API =
  'https://mczqwqsvumfsneoknlep.supabase.co/functions/v1/create-payment-link-api';

let tablesInitialized = false;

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

async function extractAuth(
  request: Request,
  allowedRoles: EdgeRole[],
  secret: string | null
): Promise<{ role: EdgeRole; email: string } | null> {
  if (!secret) return null;
  const authHeader = request.headers.get('Authorization') || '';
  if (authHeader.startsWith('Bearer ')) {
    const verified = await verifyToken(authHeader.slice(7).trim(), allowedRoles, secret);
    if (verified) return verified;
  }
  const cookieHeader = request.headers.get('Cookie');
  const order: Array<{ role: EdgeRole; name: string }> = [
    { role: 'owner', name: OWNER_COOKIE },
    { role: 'admin', name: ADMIN_COOKIE },
    { role: 'early_access', name: ACCESS_COOKIE },
  ];
  for (const entry of order) {
    if (!allowedRoles.includes(entry.role)) continue;
    const token = getCookie(cookieHeader, entry.name);
    if (token) {
      const verified = await verifyToken(token, allowedRoles, secret);
      if (verified) return verified;
    }
  }
  return null;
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

async function ensureD1Tables(db: D1Database): Promise<void> {
  if (tablesInitialized) return;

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
      created_at TEXT NOT NULL,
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
  ];

  // Create each table separately using prepared statements.
  for (const sql of createTables) {
    const result = await db.prepare(sql).run();

    if (!result.success) {
      throw new Error(
        `D1 table creation failed: ${result.error || 'Unknown database error'}`
      );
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

  if (!colNames.has('inventory_deducted')) {
    const result = await db
      .prepare(
        'ALTER TABLE orders ADD COLUMN inventory_deducted INTEGER NOT NULL DEFAULT 0'
      )
      .run();

    if (!result.success) {
      throw new Error(
        `Could not add inventory_deducted: ${result.error || 'Unknown database error'}`
      );
    }
  }

  if (!colNames.has('updated_at')) {
    const result = await db
      .prepare('ALTER TABLE orders ADD COLUMN updated_at TEXT')
      .run();

    if (!result.success) {
      throw new Error(
        `Could not add updated_at: ${result.error || 'Unknown database error'}`
      );
    }
  }

  tablesInitialized = true;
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
    customerReceiptStatus: String(r.customer_receipt_status || 'not_sent'),
    ownerReceiptStatus: String(r.owner_receipt_status || 'not_sent'),
    status: String(r.status || 'pending'),
    inventoryDeducted: Boolean(r.inventory_deducted),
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

export async function onRequest(context: {
  request: Request;
  env: Env;
  params: { path?: string[] };
}): Promise<Response> {
  const { request, env } = context;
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
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Requested-With, X-Cron-Secret',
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
    const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
    if (!staffAuth) {
      return jsonResponse(request, { error: 'Authentication required to upload images.' }, 401);
    }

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
        await env.IMAGES_BUCKET.put(filename, binaryData, {
          httpMetadata: {
            contentType: mime,
            cacheControl: 'public, max-age=31536000, immutable',
          },
          customMetadata: {
            uploader: staffAuth.email,
            uploadedAt: new Date().toISOString(),
          },
        });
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

      return jsonResponse(request, {
        ok: true,
        source: 'cloudflare_d1',
        hasD1: true,
        initialized: Boolean(catalogMeta?.initialized) || allProducts.length > 0 || settings !== null,
        locked: lockStorefront,
        storeOpen,
        productsRedacted: redactProducts,
        settings,
        integrations,
        products: redactProducts ? [] : allProducts,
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
    const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
    if (!staffAuth) {
      return jsonResponse(request, { error: 'Authentication required.' }, 401);
    }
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
    await setD1Setting(env.DB, 'general', settingsObj);
    await markD1CatalogInitialized(env.DB);
    return jsonResponse(request, { ok: true, settings: settingsObj });
  }

  if (path === '/api/club/admin/sync-state' && method === 'POST') {
    const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
    if (!staffAuth) {
      return jsonResponse(request, { error: 'Authentication required.' }, 401);
    }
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
      await setD1Setting(env.DB, 'general', body.settings);
    }
    if (body.integrations && typeof body.integrations === 'object') {
      await setD1Setting(env.DB, 'integrations', body.integrations);
    }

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
        stmts.push(
          env.DB.prepare(
            `INSERT INTO products (
              id, title, category, description, image_url, back_image_url, gallery_json,
              price, on_sale, old_price, sale_price, sizes_json, stock, featured, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              title = excluded.title, category = excluded.category, description = excluded.description,
              image_url = excluded.image_url, back_image_url = excluded.back_image_url, gallery_json = excluded.gallery_json,
              price = excluded.price, on_sale = excluded.on_sale, old_price = excluded.old_price, sale_price = excluded.sale_price,
              sizes_json = excluded.sizes_json, stock = excluded.stock, featured = excluded.featured, updated_at = excluded.updated_at`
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
            String(p.createdAt || now),
            now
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
    const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
    if (!staffAuth) {
      return jsonResponse(request, { error: 'Authentication required.' }, 401);
    }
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

    const now = new Date().toISOString();
    const stmts: D1PreparedStatement[] = [];

    for (const p of products) {
      const pid = String(p.id || '').trim();
      const title = String(p.title || '').trim();
      if (!pid || !title) continue;
      const gallery = Array.isArray(p.gallery)
        ? p.gallery.filter((x): x is string => typeof x === 'string' && Boolean(x.trim()))
        : [];
      const imgUrl = String(p.imageUrl || '').trim() || gallery[0] || '';
      const sizes = Array.isArray(p.sizes) && p.sizes.length > 0 ? p.sizes : ['S', 'M', 'L', 'XL'];

      stmts.push(
        env.DB.prepare(
          `INSERT INTO products (
            id, title, category, description, image_url, back_image_url, gallery_json,
            price, on_sale, old_price, sale_price, sizes_json, stock, featured, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            title = excluded.title, category = excluded.category, description = excluded.description,
            image_url = excluded.image_url, back_image_url = excluded.back_image_url, gallery_json = excluded.gallery_json,
            price = excluded.price, on_sale = excluded.on_sale, old_price = excluded.old_price, sale_price = excluded.sale_price,
            sizes_json = excluded.sizes_json, stock = excluded.stock, featured = excluded.featured, updated_at = excluded.updated_at`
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
          Math.max(0, Math.floor(Number(p.stock) || 0)),
          p.featured ? 1 : 0,
          String(p.createdAt || now),
          now
        )
      );
    }

    if (stmts.length > 0) {
      await env.DB.batch(stmts);
    }
    await markD1CatalogInitialized(env.DB);
    return jsonResponse(request, { ok: true, savedCount: stmts.length });
  }

  if (path.startsWith('/api/club/admin/products/') && method === 'DELETE') {
    const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
    if (!staffAuth) {
      return jsonResponse(request, { error: 'Authentication required.' }, 401);
    }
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
    const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
    if (!staffAuth) {
      return jsonResponse(request, { error: 'Authentication required.' }, 401);
    }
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
    const verifiedItems: Array<Record<string, unknown>> = [];
    let serverSubtotal = 0;

    for (const rawItem of rawItems as Array<Record<string, unknown>>) {
      const productId = String(rawItem.productId || rawItem.id || '').trim();
      const quantity = Math.floor(Number(rawItem.quantity) || 0);
      const size = String(rawItem.size || 'M').trim() || 'M';
      if (!productId || quantity < 1) {
        return jsonResponse(request, { error: 'Invalid order item or quantity.' }, 400);
      }

      const row = await env.DB.prepare('SELECT * FROM products WHERE id = ?')
        .bind(productId)
        .first<Record<string, unknown>>();
      if (!row) {
        return jsonResponse(request, { error: `Product not found in catalog (${productId}).` }, 400);
      }
      const product = d1RowToProduct(row);
      if (product.stock < quantity) {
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
      });
    }

    serverSubtotal = Number(serverSubtotal.toFixed(2));
    const shippingFee = 0; // Worldwide Free Shipping policy
    const discountAmount = 0;
    const total = serverSubtotal;
    const currency = String(settings?.currency || body.currency || 'MAD');
    const paymentMethod = body.paymentMethod === 'nardo_pay' ? 'nardo_pay' : 'whatsapp';
    const paymentStatus = paymentMethod === 'nardo_pay' ? 'pending_verification' : 'whatsapp_order';

    const id = String(body.id || `ord-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`);
    const orderNumber = String(body.orderNumber || `CC-${Math.floor(100000 + Math.random() * 900000)}`);
    const now = new Date().toISOString();

    await env.DB.prepare(
      `INSERT INTO orders (
        id, order_number, customer_name, customer_email, phone, country, country_code, dial_code,
        city, state_region, postal_code, address, items_json, subtotal, shipping_fee, discount_amount,
        total, currency, payment_method, payment_status, status, inventory_deducted, updated_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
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
        now,
        now
      )
      .run();

    const savedRow = await env.DB.prepare('SELECT * FROM orders WHERE id = ?')
      .bind(id)
      .first<Record<string, unknown>>();

    return jsonResponse(request, {
      ok: true,
      id,
      orderNumber,
      order: savedRow ? d1RowToOrder(savedRow) : null,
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

  if (path.startsWith('/api/club/admin/orders/') && method === 'PATCH') {
    const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
    if (!staffAuth) {
      return jsonResponse(request, { error: 'Authentication required.' }, 401);
    }
    if (!env.DB) {
      return jsonResponse(request, { error: 'Cloudflare D1 binding DB is not bound.' }, 503);
    }
    const orderId = decodeURIComponent(path.replace('/api/club/admin/orders/', '').trim());
    const body = (await request.json().catch(() => ({}))) as { status?: string };
    const allowed = new Set(['pending', 'paid', 'confirmed', 'shipped', 'delivered']);
    if (!body.status || !allowed.has(body.status)) {
      return jsonResponse(request, { error: 'Valid order status is required.' }, 400);
    }
    const existing = await env.DB.prepare('SELECT id FROM orders WHERE id = ? OR order_number = ?')
      .bind(orderId, orderId)
      .first<{ id: string }>();
    if (!existing) {
      return jsonResponse(request, { error: 'Order not found.' }, 404);
    }
    await env.DB.prepare('UPDATE orders SET status = ?, updated_at = ? WHERE id = ?')
      .bind(body.status, new Date().toISOString(), existing.id)
      .run();
    const updatedRow = await env.DB.prepare('SELECT * FROM orders WHERE id = ?')
      .bind(existing.id)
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
    const existing = await env.DB.prepare('SELECT id FROM subscribers WHERE id = ?')
      .bind(subId)
      .first<{ id: string }>();
    if (!existing) return jsonResponse(request, { error: 'Subscriber not found.' }, 404);

    if (body.status && ['pending', 'approved', 'rejected'].includes(body.status)) {
      await env.DB.prepare('UPDATE subscribers SET status = ? WHERE id = ?')
        .bind(body.status, subId)
        .run();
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
    const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
    if (!staffAuth) return jsonResponse(request, { error: 'Authentication required.' }, 401);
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
    const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
    if (!staffAuth) return jsonResponse(request, { error: 'Authentication required.' }, 401);
    if (!env.DB) return jsonResponse(request, { error: 'Cloudflare D1 binding DB is not bound.' }, 503);
    const body = (await request.json().catch(() => ({}))) as { globalEnabled?: unknown };
    if (typeof body.globalEnabled !== 'boolean') {
      return jsonResponse(request, { error: 'globalEnabled boolean is required.' }, 400);
    }
    await setD1Setting(env.DB, 'scheduler_settings', { globalEnabled: body.globalEnabled });
    return jsonResponse(request, await listD1SchedulerState(env.DB, env));
  }

  if ((path === '/api/club/admin/schedules' || path === '/api/club/schedule') && method === 'POST') {
    const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
    if (!staffAuth) return jsonResponse(request, { error: 'Authentication required.' }, 401);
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
    const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
    if (!staffAuth) return jsonResponse(request, { error: 'Authentication required.' }, 401);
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
    const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
    if (!staffAuth) return jsonResponse(request, { error: 'Authentication required.' }, 401);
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
    const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
    if (!staffAuth) return jsonResponse(request, { error: 'Authentication required.' }, 401);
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
    const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
    if (!staffAuth) return jsonResponse(request, { error: 'Authentication required.' }, 401);
    if (!env.DB) return jsonResponse(request, { error: 'Cloudflare D1 binding DB is not bound.' }, 503);
    const scheduleId = path.replace('/api/club/admin/schedules/', '').replace('/retry-failed', '').trim();
    const schedule = await executeD1ScheduleDeliveries(env.DB, env, scheduleId, 'retry_failed');
    return jsonResponse(request, { ok: true, schedule, ...(await listD1SchedulerState(env.DB, env)) });
  }

  if (path.startsWith('/api/club/admin/schedules/') && path.endsWith('/resend') && method === 'POST') {
    const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
    if (!staffAuth) return jsonResponse(request, { error: 'Authentication required.' }, 401);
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
    const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
    if (!staffAuth) return jsonResponse(request, { error: 'Authentication required.' }, 401);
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
  // 7. SYSTEM TEST CENTER ORDERS (CLOUDFLARE D1)
  // =========================================================================
  if ((path === '/api/club/admin/test-orders' || path === '/api/club/test-orders') && method === 'GET') {
    const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
    if (!staffAuth) return jsonResponse(request, { error: 'Authentication required.' }, 401);
    if (!env.DB) return jsonResponse(request, { testOrders: [] });

    const rows = await env.DB.prepare('SELECT * FROM test_orders ORDER BY created_at DESC').all<
      Record<string, unknown>
    >();
    const testOrders = (rows.results || []).map((r) => ({
      id: String(r.id),
      orderNumber: String(r.order_number),
      customerName: String(r.customer_name),
      customerEmail: String(r.customer_email),
      phone: String(r.phone),
      items: safeJsonParse(r.items_json, []),
      total: Number(r.total) || 0,
      currency: String(r.currency || 'MAD'),
      paymentMethod: String(r.payment_method || 'test'),
      paymentStatus: String(r.payment_status || 'test_verified'),
      notes: r.notes ? String(r.notes) : undefined,
      createdAt: String(r.created_at),
    }));
    return jsonResponse(request, { testOrders });
  }

  if ((path === '/api/club/admin/test-orders' || path === '/api/club/test-orders') && method === 'POST') {
    const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
    if (!staffAuth) return jsonResponse(request, { error: 'Authentication required.' }, 401);
    if (!env.DB) return jsonResponse(request, { error: 'Cloudflare D1 binding DB is not bound.' }, 503);

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const id = `test-ord-${Date.now()}`;
    const orderNumber = String(body.orderNumber || `TEST-CC-${Date.now().toString().slice(-4)}`);
    const now = new Date().toISOString();
    await env.DB.prepare(
      `INSERT INTO test_orders (
        id, order_number, customer_name, customer_email, phone, items_json, total, currency, payment_method, payment_status, notes, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'test', 'test_verified', ?, ?)`
    )
      .bind(
        id,
        orderNumber,
        String(body.customerName || 'Test Customer (VIP)'),
        String(body.customerEmail || 'test@crescentclub.dev'),
        String(body.phone || '+212600000000'),
        JSON.stringify(Array.isArray(body.items) ? body.items : []),
        Number(body.total) || 1250,
        String(body.currency || 'MAD'),
        String(body.notes || 'System Test Center order simulation'),
        now
      )
      .run();

    return jsonResponse(request, { ok: true, id, orderNumber });
  }

  if (path.startsWith('/api/club/admin/test-orders/') && method === 'DELETE') {
    const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
    if (!staffAuth) return jsonResponse(request, { error: 'Authentication required.' }, 401);
    if (!env.DB) return jsonResponse(request, { error: 'Cloudflare D1 binding DB is not bound.' }, 503);
    const id = decodeURIComponent(path.replace('/api/club/admin/test-orders/', '').trim());
    await env.DB.prepare('DELETE FROM test_orders WHERE id = ?').bind(id).run();
    return jsonResponse(request, { ok: true, id });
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
    const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
    if (!staffAuth) return jsonResponse(request, { error: 'Authentication required.' }, 401);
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
    const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
    if (!staffAuth) return jsonResponse(request, { error: 'Authentication required.' }, 401);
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
    const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
    if (!staffAuth) return jsonResponse(request, { error: 'Authentication required.' }, 401);
    if (!env.DB) return jsonResponse(request, { error: 'Cloudflare D1 binding DB is not bound.' }, 503);
    const pid = decodeURIComponent(path.replace('/api/club/admin/access-passwords/', '').trim());
    await env.DB.prepare('DELETE FROM access_passwords WHERE id = ?').bind(pid).run();
    return jsonResponse(request, { ok: true, deletedId: pid });
  }

  // =========================================================================
  // 11. INTEGRATIONS, RESEND EMAILS & NARDOPAY VERIFICATION
  // =========================================================================
  if (path === '/api/club/admin/integrations' && method === 'GET') {
    const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
    if (!staffAuth) {
      return jsonResponse(request, { error: 'Authentication required.' }, 401);
    }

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
      smsProviderConfigured: false,
    });
  }

  if (path === '/api/club/admin/integrations' && method === 'PUT') {
    const staffAuth = await extractAuth(request, ['admin', 'owner'], secret);
    if (!staffAuth) return jsonResponse(request, { error: 'Authentication required.' }, 401);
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
    };
    if (!isValidEmail(body.to)) {
      return jsonResponse(request, { sent: false, error: 'Valid recipient email is required.' }, 400);
    }

    const resendKey = (env.RESEND_API_KEY || '').trim();
    if (!resendKey) {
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
        return jsonResponse(
          request,
          { sent: false, error: resendData.message || `Resend returned ${res.status}` },
          502
        );
      }
      return jsonResponse(request, { sent: true, id: resendData.id || '' });
    } catch (err) {
      return jsonResponse(
        request,
        { sent: false, error: err instanceof Error ? err.message : 'Failed to reach Resend API.' },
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

    if (env.DB) {
      const orderRow = await env.DB.prepare('SELECT * FROM orders WHERE order_number = ?')
        .bind(orderNumber)
        .first<Record<string, unknown>>();
      if (!orderRow) {
        return jsonResponse(request, { verified: false, error: 'Order not found.' }, 404);
      }

      const webhookStatus = String(body.status || '').toLowerCase();
      if (webhookVerified && (webhookStatus === 'failed' || webhookStatus === 'cancelled')) {
        await env.DB.prepare('UPDATE orders SET payment_status = ?, updated_at = ? WHERE id = ?')
          .bind('failed', verifiedAt, String(orderRow.id))
          .run();
        return jsonResponse(request, {
          verified: false,
          status: 'failed',
          orderNumber,
        });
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

      // Atomically mark inventory_deducted = 1 only once
      const updateRes = await env.DB.prepare(
        `UPDATE orders
         SET payment_status = 'verified_paid',
             payment_verified_at = ?,
             payment_reference = ?,
             status = CASE WHEN status = 'pending' THEN 'paid' ELSE status END,
             inventory_deducted = 1,
             updated_at = ?
         WHERE order_number = ? AND inventory_deducted = 0`
      )
        .bind(verifiedAt, ref, verifiedAt, orderNumber)
        .run();

      if ((updateRes.meta?.changes || 0) === 1) {
        inventoryDeductedNow = true;
        const items = safeJsonParse<Array<{ productId?: string; id?: string; quantity?: number }>>(
          orderRow.items_json,
          []
        );
        for (const item of items) {
          const pid = String(item.productId || item.id || '').trim();
          const qty = Math.max(0, Math.floor(Number(item.quantity) || 0));
          if (pid && qty > 0) {
            await env.DB.prepare('UPDATE products SET stock = MAX(0, stock - ?), updated_at = ? WHERE id = ?')
              .bind(qty, verifiedAt, pid)
              .run();
          }
        }
      }
    }

    return jsonResponse(request, {
      verified: true,
      verificationMode: webhookVerified ? 'provider_webhook_hmac' : 'manual_staff_approval',
      method: webhookVerified ? 'nardo_signature' : `staff_${staffAuth?.role}`,
      reference: ref,
      verifiedAt,
      inventoryDeductedNow,
    });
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
      sseClients: 0,
    });
  }

  return jsonResponse(request, { error: 'API route not found', path }, 404);
}

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import test from 'node:test';
import {
  onRequest,
  type D1Database,
  type D1PreparedStatement,
  type Env,
  type R2Bucket,
  type R2ObjectBody,
} from '../functions/api/[[path]]';
import {
  base64UrlEncode,
  decryptWebPushPayloadForTest,
  generateVapidKeys,
} from '../server/webPush';
import { applyRolePwaHtmlHead, resolvePwaShellRole } from '../server-html-roles';

function createSqliteD1Adapter(sqlite: DatabaseSync): D1Database {
  const makePrepared = (query: string, boundValues: unknown[] = []): D1PreparedStatement => {
    const stmt: D1PreparedStatement = {
      bind(...values: unknown[]) {
        return makePrepared(query, values);
      },
      async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
        const compiled = sqlite.prepare(query);
        const row = compiled.get(...(boundValues as SQLInputValue[])) as
          | Record<string, unknown>
          | undefined;
        if (!row) return null;
        if (colName) {
          return (row[colName] ?? null) as T | null;
        }
        return row as T;
      },
      async all<T = Record<string, unknown>>() {
        const compiled = sqlite.prepare(query);
        const results = compiled.all(...(boundValues as SQLInputValue[])) as T[];
        return { results, success: true };
      },
      async run() {
        const compiled = sqlite.prepare(query);
        const info = compiled.run(...(boundValues as SQLInputValue[]));
        return {
          success: true,
          meta: { changes: Number(info.changes ?? 0) },
        };
      },
    };
    return stmt;
  };

  return {
    prepare(query: string) {
      return makePrepared(query);
    },
    async batch<T = Record<string, unknown>>(statements: D1PreparedStatement[]) {
      const results: Array<{ results?: T[]; success: boolean }> = [];
      for (const s of statements) {
        const r = await s.all<T>();
        results.push({ results: r.results, success: true });
      }
      return results;
    },
    async exec(query: string) {
      sqlite.exec(query);
      return { count: 1, duration: 1 };
    },
  };
}

function createMemoryR2Bucket(): R2Bucket {
  const store = new Map<
    string,
    { bytes: Uint8Array; contentType?: string; cacheControl?: string; etag: string }
  >();

  return {
    async put(key, value, options) {
      let bytes: Uint8Array;
      if (value instanceof Uint8Array) {
        bytes = value;
      } else if (value instanceof ArrayBuffer) {
        bytes = new Uint8Array(value);
      } else if (ArrayBuffer.isView(value)) {
        bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
      } else if (typeof value === 'string') {
        bytes = new TextEncoder().encode(value);
      } else if (value instanceof Blob) {
        bytes = new Uint8Array(await value.arrayBuffer());
      } else {
        const buf = await new Response(value).arrayBuffer();
        bytes = new Uint8Array(buf);
      }
      const etag = crypto.createHash('md5').update(bytes).digest('hex');
      store.set(key, {
        bytes,
        contentType: options?.httpMetadata?.contentType,
        cacheControl: options?.httpMetadata?.cacheControl,
        etag,
      });
    },
    async get(key): Promise<R2ObjectBody | null> {
      const item = store.get(key);
      if (!item) return null;
      const copy = Uint8Array.from(item.bytes);
      return {
        body: new Response(copy).body!,
        async arrayBuffer() {
          return copy.buffer.slice(copy.byteOffset, copy.byteOffset + copy.byteLength);
        },
        httpMetadata: {
          contentType: item.contentType,
          cacheControl: item.cacheControl,
        },
        size: copy.byteLength,
        etag: item.etag,
      };
    },
    async delete(key) {
      if (Array.isArray(key)) {
        for (const k of key) store.delete(k);
      } else {
        store.delete(key);
      }
    },
    async head(key) {
      const item = store.get(key);
      if (!item) return null;
      return {
        size: item.bytes.byteLength,
        etag: item.etag,
        httpMetadata: { contentType: item.contentType },
      };
    },
  };
}

async function callEdge(
  env: Env,
  endpoint: string,
  options: {
    method?: string;
    body?: unknown;
    token?: string;
    cookie?: string;
    headers?: Record<string, string>;
  } = {}
) {
  const headers: Record<string, string> = {
    'X-Requested-With': 'crescent-client',
    ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
    ...(options.cookie ? { Cookie: options.cookie } : {}),
    ...(options.headers || {}),
  };

  const request = new Request(`https://api.crescentclub.store${endpoint}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const cleanPath = endpoint.split('?')[0].replace(/^\/api\//, '').split('/');
  const res = await onRequest({
    request,
    env,
    params: { path: cleanPath },
  });
  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = JSON.parse(text) as Record<string, unknown>;
  } catch {
    data = {};
  }
  return { status: res.status, headers: res.headers, data, rawText: text };
}

function extractCookiePair(headers: Headers): string {
  const setCookie = headers.get('set-cookie') || '';
  return setCookie.split(';')[0] || '';
}

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function startTestServer(extraEnv: Record<string, string>) {
  const port = await getFreePort();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crescent-role-sep-test-'));
  const child: ChildProcess = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(port),
      CLUB_DATA_DIR: dataDir,
      DISABLE_VITE: '1',
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const baseUrl = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 15_000;
  let ready = false;
  let lastStderr = '';

  child.stderr?.on('data', (chunk) => {
    lastStderr += chunk.toString('utf8');
  });

  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Server exited early with code ${child.exitCode}: ${lastStderr}`);
    }
    try {
      const res = await fetch(`${baseUrl}/api/club/health`);
      if (res.ok) {
        ready = true;
        break;
      }
    } catch {
      // poll
    }
    await new Promise((r) => setTimeout(r, 100));
  }

  if (!ready) {
    child.kill('SIGKILL');
    throw new Error(`Timed out waiting for test server on ${baseUrl}: ${lastStderr}`);
  }

  return {
    baseUrl,
    cleanup: () => {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
      try {
        fs.rmSync(dataDir, { recursive: true, force: true });
      } catch {
        // ignore
      }
    },
  };
}

async function apiJson(
  baseUrl: string,
  endpoint: string,
  options: {
    method?: string;
    body?: unknown;
    token?: string;
    cookie?: string;
    headers?: Record<string, string>;
  } = {}
) {
  const headers: Record<string, string> = {
    'X-Requested-With': 'crescent-client',
    ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
    ...(options.cookie ? { Cookie: options.cookie } : {}),
    ...(options.headers || {}),
  };
  const res = await fetch(`${baseUrl}${endpoint}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, headers: res.headers, data };
}

test('PWA & Frontend Role Separation: manifest start_url, sw.ts fallbacks, and Admin UI isolation', () => {
  const manifestPath = path.resolve(process.cwd(), 'public/manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
    start_url: string;
    scope: string;
  };
  assert.equal(manifest.start_url, '/', 'manifest.json must launch "/" instead of "/owner"');
  assert.equal(manifest.scope, '/');

  const swCode = fs.readFileSync(path.resolve(process.cwd(), 'src/sw.ts'), 'utf8');
  assert.equal(
    /['"]\/owner/.test(swCode),
    false,
    'src/sw.ts must not hardcode "/owner" fallback URLs'
  );

  const adminPage = fs.readFileSync(
    path.resolve(process.cwd(), 'src/pages/AdminDashboardPage.tsx'),
    'utf8'
  );
  assert.equal(
    /STORE CLOSED MESSAGE/.test(adminPage),
    false,
    'AdminDashboardPage must not expose Owner store closed message editor'
  );
  assert.equal(
    /OWNER RECEIPT COPY EMAIL/.test(adminPage),
    false,
    'AdminDashboardPage must not expose Owner receipt email input'
  );
  assert.equal(
    /CUSTOMER SUPPORT EMAIL/.test(adminPage),
    false,
    'AdminDashboardPage must not expose Owner support email input'
  );
});

test('Cloudflare Edge Worker + D1: strict Owner/Admin 403 cross-role boundaries, X-Crescent-Role cookie isolation, settings slicing, and role-scoped push URLs', async (t) => {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());

  for (const mig of [
    'd1/migrations/0001_initial_schema.sql',
    'd1/migrations/0002_production_hardening.sql',
    'd1/migrations/0003_notifications_push_orders_3d.sql',
  ]) {
    sqlite.exec(fs.readFileSync(path.resolve(process.cwd(), mig), 'utf8'));
  }

  const vapid = await generateVapidKeys();
  const env: Env = {
    DB: createSqliteD1Adapter(sqlite),
    IMAGES_BUCKET: createMemoryR2Bucket(),
    SESSION_SECRET: 'crescent-edge-role-separation-session-secret-64-characters-2026!',
    ADMIN_EMAIL: 'admin@crescent.test',
    ADMIN_PASSWORD: 'EdgeAdminPassword!2026',
    OWNER_EMAIL: 'owner@crescent.test',
    OWNER_PASSWORD: 'EdgeOwnerPassword!2026',
    RESEND_API_KEY: 're_test_edge_key_123456',
    RESEND_FROM_EMAIL: 'CRESCENT CLUB® <onboarding@resend.dev>',
    NARDO_PAY_API_KEY: 'np_test_edge_key_123456',
    NARDO_PAY_WEBHOOK_SECRET: 'edge-nardo-role-sep-secret',
    VAPID_PUBLIC_KEY: vapid.publicKey,
    VAPID_PRIVATE_KEY: vapid.privateKey,
    VAPID_SUBJECT: 'mailto:crescentclub012@gmail.com',
    CRON_SECRET: 'edge-cron-secret-123456',
    SITE_URL: 'https://www.crescentclub.store',
  };

  // Sign in both roles and extract tokens & cookies
  const adminLogin = await callEdge(env, '/api/club/admin/login', {
    method: 'POST',
    body: { email: 'admin@crescent.test', password: 'EdgeAdminPassword!2026' },
  });
  assert.equal(adminLogin.status, 200);
  const adminToken = String(adminLogin.data.token);
  const adminCookie = extractCookiePair(adminLogin.headers);
  assert.ok(adminCookie.startsWith('crescent_admin_token='));

  const ownerLogin = await callEdge(env, '/api/club/owner/login', {
    method: 'POST',
    body: { email: 'owner@crescent.test', password: 'EdgeOwnerPassword!2026' },
  });
  assert.equal(ownerLogin.status, 200);
  const ownerToken = String(ownerLogin.data.token);
  const ownerCookie = extractCookiePair(ownerLogin.headers);
  assert.ok(ownerCookie.startsWith('crescent_owner_token='));

  // 1. Unauthenticated access must still return 401
  assert.equal((await callEdge(env, '/api/club/owner/settings')).status, 401);
  assert.equal(
    (
      await callEdge(env, '/api/club/admin/settings', {
        method: 'PUT',
        body: { settings: { brandName: 'X' } },
      })
    ).status,
    401
  );

  // 2. Admin token must get 403 on Owner-only routes
  assert.equal(
    (await callEdge(env, '/api/club/owner/settings', { token: adminToken })).status,
    403
  );
  assert.equal(
    (
      await callEdge(env, '/api/club/owner/settings', {
        method: 'PUT',
        token: adminToken,
        body: { settings: { storeOpen: false } },
      })
    ).status,
    403
  );

  // 3. Owner token must get 403 on all Admin-only routes
  const adminOnlyCalls: Array<{ method: string; path: string; body?: unknown }> = [
    { method: 'PUT', path: '/api/club/admin/settings', body: { settings: { brandName: 'NO' } } },
    { method: 'POST', path: '/api/club/admin/sync-state', body: { settings: { brandName: 'NO' } } },
    { method: 'GET', path: '/api/club/admin/integrations' },
    { method: 'PUT', path: '/api/club/admin/integrations', body: { integrations: {} } },
    {
      method: 'POST',
      path: '/api/club/admin/products',
      body: { product: { id: 'p-blocked', title: 'Blocked', price: 100 } },
    },
    { method: 'DELETE', path: '/api/club/admin/products/nonexistent' },
    { method: 'POST', path: '/api/club/admin/upload', body: { filename: 'x.jpg' } },
    { method: 'GET', path: '/api/club/admin/access-passwords' },
    { method: 'PUT', path: '/api/club/admin/access-passwords', body: { passwords: [] } },
    { method: 'GET', path: '/api/club/admin/schedules' },
    { method: 'POST', path: '/api/club/admin/schedules', body: { schedule: {} } },
    { method: 'GET', path: '/api/club/admin/test-orders' },
  ];
  for (const call of adminOnlyCalls) {
    const res = await callEdge(env, call.path, {
      method: call.method,
      token: ownerToken,
      body: call.body,
    });
    assert.equal(
      res.status,
      403,
      `Expected HTTP 403 when Owner calls Admin-only route ${call.method} ${call.path}, got ${res.status}`
    );
  }

  // 4. Dual-cookie + X-Crescent-Role strict isolation (no cookie fallback leakage across dashboards)
  const dualCookies = `${ownerCookie}; ${adminCookie}`;
  const adminSessCheck = await callEdge(env, '/api/club/admin/status', {
    cookie: dualCookies,
    headers: { 'X-Crescent-Role': 'admin' },
  });
  assert.equal(adminSessCheck.data.authenticated, true);
  assert.equal(adminSessCheck.data.authenticatedEmail, 'admin@crescent.test');

  const ownerSessCheck = await callEdge(env, '/api/club/owner/status', {
    cookie: dualCookies,
    headers: { 'X-Crescent-Role': 'owner' },
  });
  assert.equal(ownerSessCheck.data.authenticated, true);
  assert.equal(ownerSessCheck.data.authenticatedEmail, 'owner@crescent.test');

  // Sending BOTH cookies while asserting X-Crescent-Role: admin to an Owner-only endpoint MUST return 403!
  const crossHeaderOwner = await callEdge(env, '/api/club/owner/settings', {
    cookie: dualCookies,
    headers: { 'X-Crescent-Role': 'admin' },
  });
  assert.equal(crossHeaderOwner.status, 403);

  // Sending BOTH cookies while asserting X-Crescent-Role: owner to an Admin-only endpoint MUST return 403!
  const crossHeaderAdmin = await callEdge(env, '/api/club/admin/integrations', {
    cookie: dualCookies,
    headers: { 'X-Crescent-Role': 'owner' },
  });
  assert.equal(crossHeaderAdmin.status, 403);

  // 5. Settings isolation & non-overwrite between Owner and Admin
  const saveOwner = await callEdge(env, '/api/club/owner/settings', {
    method: 'PUT',
    token: ownerToken,
    body: {
      settings: {
        storeOpen: false,
        closedMessage: 'PRIVATE ARCHIVE OPENING SOON',
        ownerEmail: 'real-owner@crescentclub.store',
        supportEmail: 'concierge@crescentclub.store',
      },
    },
  });
  assert.equal(saveOwner.status, 200);

  // Admin tries to update brandName + lockStorefront AND spoof Owner fields in the payload
  const saveAdminSpoofed = await callEdge(env, '/api/club/admin/settings', {
    method: 'PUT',
    token: adminToken,
    body: {
      settings: {
        brandName: 'CRESCENT ATELIER',
        lockStorefront: false,
        storeOpen: true,
        closedMessage: 'OVERWRITTEN BY ADMIN',
        ownerEmail: 'spoof@evil.test',
        supportEmail: 'spoof2@evil.test',
      },
    },
  });
  assert.equal(saveAdminSpoofed.status, 200);

  // Verify Owner settings survived Admin write intact while Admin settings updated
  const ownerGet = await callEdge(env, '/api/club/owner/settings', { token: ownerToken });
  assert.equal(ownerGet.status, 200);
  const ownerSlice = ownerGet.data.settings as Record<string, unknown>;
  assert.equal(ownerSlice.storeOpen, false);
  assert.equal(ownerSlice.closedMessage, 'PRIVATE ARCHIVE OPENING SOON');
  assert.equal(ownerSlice.ownerEmail, 'real-owner@crescentclub.store');
  assert.equal(ownerSlice.supportEmail, 'concierge@crescentclub.store');

  const staffState = await callEdge(env, '/api/club/state', { token: adminToken });
  const persistedSettings = staffState.data.settings as Record<string, unknown>;
  assert.equal(persistedSettings.brandName, 'CRESCENT ATELIER');
  assert.equal(persistedSettings.lockStorefront, false);
  assert.equal(persistedSettings.storeOpen, false);

  // Re-open store via Owner endpoint and verify Admin brandName stays 'CRESCENT ATELIER'
  const reopenOwner = await callEdge(env, '/api/club/owner/settings', {
    method: 'PUT',
    token: ownerToken,
    body: { settings: { storeOpen: true } },
  });
  assert.equal(reopenOwner.status, 200);
  const stateAfterOwner = await callEdge(env, '/api/club/state');
  assert.equal((stateAfterOwner.data.settings as Record<string, unknown>).brandName, 'CRESCENT ATELIER');
  assert.equal((stateAfterOwner.data.settings as Record<string, unknown>).storeOpen, true);

  // 6. Role-scoped push URLs: Owner push gets /owner?... and Admin push gets /admin?...
  const ownerUa = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits',
  ]);
  const ownerPrivJwk = await crypto.subtle.exportKey('jwk', ownerUa.privateKey);
  const ownerPubB64 = base64UrlEncode(
    new Uint8Array(await crypto.subtle.exportKey('raw', ownerUa.publicKey))
  );
  const ownerAuthB64 = base64UrlEncode(crypto.randomBytes(16));

  const adminUa = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits',
  ]);
  const adminPrivJwk = await crypto.subtle.exportKey('jwk', adminUa.privateKey);
  const adminPubB64 = base64UrlEncode(
    new Uint8Array(await crypto.subtle.exportKey('raw', adminUa.publicKey))
  );
  const adminAuthB64 = base64UrlEncode(crypto.randomBytes(16));

  await callEdge(env, '/api/club/push/subscribe', {
    method: 'POST',
    token: ownerToken,
    headers: { 'X-Crescent-Role': 'owner' },
    body: {
      endpoint: 'https://web.push.apple.com/role-sep-owner-device',
      keys: { p256dh: ownerPubB64, auth: ownerAuthB64 },
      userAgent: 'Owner iPhone',
    },
  });
  await callEdge(env, '/api/club/push/subscribe', {
    method: 'POST',
    token: adminToken,
    headers: { 'X-Crescent-Role': 'admin' },
    body: {
      endpoint: 'https://web.push.apple.com/role-sep-admin-device',
      keys: { p256dh: adminPubB64, auth: adminAuthB64 },
      userAgent: 'Admin Android',
    },
  });

  // Add product so order creation succeeds
  const addProd = await callEdge(env, '/api/club/admin/products', {
    method: 'POST',
    token: adminToken,
    body: {
      product: {
        id: 'role-sep-hoodie',
        title: 'ROLE SEP HOODIE',
        category: 'HEAVY FLEECE',
        price: 950,
        sizes: ['M'],
        stock: 5,
        active: true,
        imageUrl: 'https://www.crescentclub.store/hoodie.jpg',
      },
    },
  });
  assert.equal(addProd.status, 200);

  const originalFetch = globalThis.fetch;
  const decryptedPushes = new Map<string, { url: string; title: string }>();
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.startsWith('https://web.push.apple.com/')) {
      const bodyBuf =
        init?.body instanceof Uint8Array
          ? init.body
          : init?.body instanceof ArrayBuffer
          ? new Uint8Array(init.body)
          : new Uint8Array();
      if (url.includes('role-sep-owner-device')) {
        const plain = await decryptWebPushPayloadForTest(bodyBuf, ownerPrivJwk, ownerAuthB64);
        decryptedPushes.set('owner', JSON.parse(plain) as { url: string; title: string });
      } else if (url.includes('role-sep-admin-device')) {
        const plain = await decryptWebPushPayloadForTest(bodyBuf, adminPrivJwk, adminAuthB64);
        decryptedPushes.set('admin', JSON.parse(plain) as { url: string; title: string });
      }
      return new Response('', { status: 201 });
    }
    return originalFetch(input as RequestInfo, init);
  }) as typeof fetch;

  const orderRes = await callEdge(env, '/api/club/orders', {
    method: 'POST',
    body: {
      orderNumber: 'CC-ROLE-01',
      customerName: 'Amine Benali',
      customerEmail: 'amine@example.com',
      phone: '+212600112233',
      country: 'Morocco',
      countryCode: 'MA',
      dialCode: '+212',
      city: 'Rabat',
      address: '10 Avenue Mohammed V',
      items: [
        {
          productId: 'role-sep-hoodie',
          title: 'ROLE SEP HOODIE',
          size: 'M',
          quantity: 1,
          unitPrice: 950,
        },
      ],
      subtotal: 950,
      shippingFee: 0,
      total: 950,
      currency: 'MAD',
      paymentMethod: 'cash_on_delivery',
    },
  });
  assert.equal(orderRes.status, 200);

  const ownerPush = decryptedPushes.get('owner');
  const adminPush = decryptedPushes.get('admin');
  assert.ok(ownerPush, 'Owner push should have been dispatched');
  assert.ok(adminPush, 'Admin push should have been dispatched');
  assert.ok(
    ownerPush.url.startsWith('/owner?tab=orders'),
    `Owner push URL must target /owner, got ${ownerPush.url}`
  );
  assert.ok(
    adminPush.url.startsWith('/admin?tab=orders'),
    `Admin push URL must target /admin, got ${adminPush.url}`
  );
});

test('Express Dev Server: strict Owner/Admin 403 boundaries, X-Crescent-Role cookie isolation, and settings slice isolation', async (t) => {
  const vapid = await generateVapidKeys();
  const srv = await startTestServer({
    NODE_ENV: 'production',
    SESSION_SECRET: 'crescent-express-role-separation-secret-64-characters-2026!',
    ADMIN_EMAIL: 'admin@crescent.test',
    ADMIN_PASSWORD: 'AdminExpressPassword!2026',
    OWNER_EMAIL: 'owner@crescent.test',
    OWNER_PASSWORD: 'OwnerExpressPassword!2026',
    VAPID_PUBLIC_KEY: vapid.publicKey,
    VAPID_PRIVATE_KEY: vapid.privateKey,
  });
  t.after(srv.cleanup);

  const adminLogin = await apiJson(srv.baseUrl, '/api/club/admin/login', {
    method: 'POST',
    body: { email: 'admin@crescent.test', password: 'AdminExpressPassword!2026' },
  });
  assert.equal(adminLogin.status, 200);
  const adminToken = String(adminLogin.data.token);
  const adminCookie = extractCookiePair(adminLogin.headers);
  assert.ok(adminCookie.startsWith('crescent_admin_token='));

  const ownerLogin = await apiJson(srv.baseUrl, '/api/club/owner/login', {
    method: 'POST',
    body: { email: 'owner@crescent.test', password: 'OwnerExpressPassword!2026' },
  });
  assert.equal(ownerLogin.status, 200);
  const ownerToken = String(ownerLogin.data.token);
  const ownerCookie = extractCookiePair(ownerLogin.headers);
  assert.ok(ownerCookie.startsWith('crescent_owner_token='));

  // Cross-role 403 checks
  assert.equal(
    (await apiJson(srv.baseUrl, '/api/club/owner/settings', { token: adminToken })).status,
    403
  );
  assert.equal(
    (
      await apiJson(srv.baseUrl, '/api/club/owner/settings', {
        method: 'PUT',
        token: adminToken,
        body: { settings: { storeOpen: false } },
      })
    ).status,
    403
  );
  assert.equal(
    (
      await apiJson(srv.baseUrl, '/api/club/admin/settings', {
        method: 'PUT',
        token: ownerToken,
        body: { settings: { brandName: 'NO' } },
      })
    ).status,
    403
  );
  assert.equal(
    (
      await apiJson(srv.baseUrl, '/api/club/admin/products', {
        method: 'POST',
        token: ownerToken,
        body: { product: { id: 'no', title: 'NO', price: 10 } },
      })
    ).status,
    403
  );

  // Dual-cookie + X-Crescent-Role strict isolation
  const dualCookies = `${ownerCookie}; ${adminCookie}`;
  assert.equal(
    (
      await apiJson(srv.baseUrl, '/api/club/owner/settings', {
        cookie: dualCookies,
        headers: { 'X-Crescent-Role': 'admin' },
      })
    ).status,
    403
  );
  assert.equal(
    (
      await apiJson(srv.baseUrl, '/api/club/admin/integrations', {
        cookie: dualCookies,
        headers: { 'X-Crescent-Role': 'owner' },
      })
    ).status,
    403
  );

  // Settings isolation: Owner changes storeOpen -> Admin spoof cannot overwrite storeOpen
  await apiJson(srv.baseUrl, '/api/club/owner/settings', {
    method: 'PUT',
    token: ownerToken,
    body: { settings: { storeOpen: false, closedMessage: 'EXPRESS OWNER CLOSED' } },
  });

  const adminWrite = await apiJson(srv.baseUrl, '/api/club/admin/settings', {
    method: 'PUT',
    token: adminToken,
    body: {
      settings: {
        brandName: 'EXPRESS ADMIN BRAND',
        storeOpen: true,
        closedMessage: 'SPOOF',
      },
    },
  });
  assert.equal(adminWrite.status, 200);

  const ownerCheck = await apiJson(srv.baseUrl, '/api/club/owner/settings', { token: ownerToken });
  assert.equal((ownerCheck.data.settings as Record<string, unknown>).storeOpen, false);
  assert.equal(
    (ownerCheck.data.settings as Record<string, unknown>).closedMessage,
    'EXPRESS OWNER CLOSED'
  );

  const stateCheck = await apiJson(srv.baseUrl, '/api/club/state', { token: adminToken });
  assert.equal((stateCheck.data.settings as Record<string, unknown>).brandName, 'EXPRESS ADMIN BRAND');
  assert.equal((stateCheck.data.settings as Record<string, unknown>).storeOpen, false);

  // Both roles still share operational read/write on orders list
  assert.equal(
    (await apiJson(srv.baseUrl, '/api/club/admin/orders', { token: ownerToken })).status,
    200
  );
  assert.equal(
    (await apiJson(srv.baseUrl, '/api/club/admin/orders', { token: adminToken })).status,
    200
  );
});

test('iPhone Separate Admin & Owner PWAs: isolated manifests, dedicated Home Screen icons, and HTML head rewriter', () => {
  const adminManifest = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'public/manifest-admin.json'), 'utf8')
  ) as { id: string; start_url: string; scope: string; name: string; display: string; icons: Array<{ src: string }> };
  const ownerManifest = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'public/manifest-owner.json'), 'utf8')
  ) as { id: string; start_url: string; scope: string; name: string; display: string; icons: Array<{ src: string }> };

  assert.equal(adminManifest.start_url, '/admin');
  assert.equal(adminManifest.scope, '/admin');
  assert.equal(adminManifest.id, '/admin');
  assert.equal(adminManifest.display, 'standalone');
  assert.equal(adminManifest.name, 'CRESCENT ADMIN');

  assert.equal(ownerManifest.start_url, '/owner');
  assert.equal(ownerManifest.scope, '/owner');
  assert.equal(ownerManifest.id, '/owner');
  assert.equal(ownerManifest.display, 'standalone');
  assert.equal(ownerManifest.name, 'CRESCENT OWNER');

  for (const iconFile of [
    'public/apple-touch-icon-admin.png',
    'public/pwa-admin-192x192.png',
    'public/pwa-admin-512x512.png',
    'public/pwa-admin-maskable-512x512.png',
    'public/apple-touch-icon-owner.png',
    'public/pwa-owner-192x192.png',
    'public/pwa-owner-512x512.png',
    'public/pwa-owner-maskable-512x512.png',
  ]) {
    assert.equal(fs.existsSync(path.resolve(process.cwd(), iconFile)), true, `Missing icon ${iconFile}`);
  }

  assert.equal(resolvePwaShellRole('/admin'), 'admin');
  assert.equal(resolvePwaShellRole('/admin/login'), 'admin');
  assert.equal(resolvePwaShellRole('/owner'), 'owner');
  assert.equal(resolvePwaShellRole('/owner/login'), 'owner');
  assert.equal(resolvePwaShellRole('/store'), 'storefront');
  assert.equal(resolvePwaShellRole('/'), 'storefront');

  const baseHtml = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
  const adminHtml = applyRolePwaHtmlHead(baseHtml, 'admin');
  const ownerHtml = applyRolePwaHtmlHead(baseHtml, 'owner');

  assert.match(adminHtml, /href="\/manifest-admin\.json"/);
  assert.match(adminHtml, /href="\/apple-touch-icon-admin\.png"/);
  assert.match(adminHtml, /name="apple-mobile-web-app-title"\s+content="CRESCENT ADMIN"/);
  assert.match(ownerHtml, /href="\/manifest-owner\.json"/);
  assert.match(ownerHtml, /href="\/apple-touch-icon-owner\.png"/);
  assert.match(ownerHtml, /name="apple-mobile-web-app-title"\s+content="CRESCENT OWNER"/);
});

test('Cloudflare Edge Worker parity: PATCH /api/club/admin/test-orders/:id and POST /api/club/admin/test/emit enforce strict Admin auth', async (t) => {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());

  for (const mig of [
    'd1/migrations/0001_initial_schema.sql',
    'd1/migrations/0002_production_hardening.sql',
    'd1/migrations/0003_notifications_push_orders_3d.sql',
  ]) {
    sqlite.exec(fs.readFileSync(path.resolve(process.cwd(), mig), 'utf8'));
  }

  const env: Env = {
    DB: createSqliteD1Adapter(sqlite),
    IMAGES_BUCKET: createMemoryR2Bucket(),
    SESSION_SECRET: 'crescent-edge-parity-secret-key-64chars-2026-test!!!!!!!!!!!!!!!',
    ADMIN_EMAIL: 'admin@crescentclub.store',
    ADMIN_PASSWORD: 'StrongAdminPassword!2026',
    OWNER_EMAIL: 'owner@crescentclub.store',
    OWNER_PASSWORD: 'StrongOwnerPassword!2026',
  };

  const adminLogin = await callEdge(env, '/api/club/admin/login', {
    method: 'POST',
    body: { email: 'admin@crescentclub.store', password: 'StrongAdminPassword!2026' },
  });
  assert.equal(adminLogin.status, 200);
  const adminToken = String(adminLogin.data.token);

  const ownerLogin = await callEdge(env, '/api/club/owner/login', {
    method: 'POST',
    body: { email: 'owner@crescentclub.store', password: 'StrongOwnerPassword!2026' },
  });
  assert.equal(ownerLogin.status, 200);
  const ownerToken = String(ownerLogin.data.token);

  // Unauthenticated or Owner tokens cannot invoke Admin test-orders/emit
  assert.equal((await callEdge(env, '/api/club/admin/test/emit', { method: 'POST', body: { type: 'new_order', title: 'X', description: 'Y' } })).status, 401);
  assert.equal((await callEdge(env, '/api/club/admin/test/emit', { method: 'POST', token: ownerToken, body: { type: 'new_order', title: 'X', description: 'Y' } })).status, 403);

  const createdTestOrd = await callEdge(env, '/api/club/admin/test-orders', {
    method: 'POST',
    token: adminToken,
    body: {
      customerName: 'VIP Edge Tester',
      customerEmail: 'vip@crescent.test',
      phone: '+212600000001',
      items: [{ productId: 'p1', title: 'Shell Jacket', size: 'L', quantity: 1, unitPrice: 950 }],
      subtotal: 950,
      shippingFee: 0,
      currency: 'MAD',
      paymentMethod: 'nardo_pay',
    },
  });
  assert.equal(createdTestOrd.status, 200);
  const ordId = String(createdTestOrd.data.id);

  const patched = await callEdge(env, `/api/club/admin/test-orders/${encodeURIComponent(ordId)}`, {
    method: 'PATCH',
    token: adminToken,
    body: { paymentStatus: 'verified_paid', status: 'confirmed' },
  });
  assert.equal(patched.status, 200);
  const patchedOrder = patched.data.testOrder as Record<string, unknown>;
  assert.equal(patchedOrder.paymentStatus, 'verified_paid');
  assert.equal(patchedOrder.status, 'confirmed');

  const emitted = await callEdge(env, '/api/club/admin/test/emit', {
    method: 'POST',
    token: adminToken,
    body: {
      type: 'new_order',
      title: '[TEST] Order Received',
      description: 'Simulated order notification',
      orderId: ordId,
      orderNumber: String(createdTestOrd.data.orderNumber),
    },
  });
  assert.equal(emitted.status, 200);
  const notif = emitted.data.notification as Record<string, unknown>;
  assert.equal(notif.isTest, true);
});

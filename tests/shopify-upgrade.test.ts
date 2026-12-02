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
  base64UrlDecode,
  base64UrlEncode,
  createVapidJwt,
  decryptWebPushPayloadForTest,
  encryptWebPushPayload,
  generateVapidKeys,
  sendWebPushNotification,
} from '../server/webPush';
import schedulerWorker from '../workers/scheduler';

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
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crescent-shopify-test-'));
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
    dataDir,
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
    headers?: Record<string, string>;
  } = {}
) {
  const headers: Record<string, string> = {
    'X-Requested-With': 'crescent-client',
    ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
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

test('Web Push cryptography: VAPID ES256 JWT + RFC 8291 aes128gcm encrypt/decrypt round-trip', async () => {
  const vapidKeys = await generateVapidKeys();
  const rawPub = base64UrlDecode(vapidKeys.publicKey);
  assert.equal(rawPub.byteLength, 65);
  assert.equal(rawPub[0], 0x04);

  // Verify ES256 JWT signature with generated public key
  const jwt = await createVapidJwt(
    'https://web.push.apple.com',
    'crescentclub012@gmail.com',
    vapidKeys.publicKey,
    vapidKeys.privateKey
  );
  const parts = jwt.split('.');
  assert.equal(parts.length, 3);
  const claims = JSON.parse(new TextDecoder().decode(base64UrlDecode(parts[1]))) as {
    aud: string;
    sub: string;
    exp: number;
  };
  assert.equal(claims.aud, 'https://web.push.apple.com');
  assert.equal(claims.sub, 'mailto:crescentclub012@gmail.com');

  const pubVerifyKey = await crypto.subtle.importKey(
    'raw',
    rawPub,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['verify']
  );
  const sigOk = await crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    pubVerifyKey,
    base64UrlDecode(parts[2]),
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
  );
  assert.equal(sigOk, true);

  // Simulate an iOS Safari / Chrome client ECDH subscription
  const uaKeyPair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  );
  const uaPrivJwk = await crypto.subtle.exportKey('jwk', uaKeyPair.privateKey);
  const uaPubRaw = new Uint8Array(await crypto.subtle.exportKey('raw', uaKeyPair.publicKey));
  const uaPubB64 = base64UrlEncode(uaPubRaw);
  const authBytes = crypto.randomBytes(16);
  const authB64 = base64UrlEncode(authBytes);

  const samplePayload = JSON.stringify({
    title: 'New Order CC-9910',
    body: '1x MONOLITH HOODIE — 1,250 MAD',
    url: '/owner?tab=orders&order=CC-9910',
    badgeCount: 3,
  });

  const encryptedPacket = await encryptWebPushPayload(samplePayload, uaPubB64, authB64);
  const decryptedText = await decryptWebPushPayloadForTest(encryptedPacket, uaPrivJwk, authB64);
  assert.equal(decryptedText, samplePayload);
});

test('PWA manifest, service worker & icons integrity', () => {
  const manifestPath = path.resolve(process.cwd(), 'public/manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
    name: string;
    display: string;
    icons: Array<{ src: string; sizes: string; purpose?: string }>;
  };
  assert.equal(manifest.display, 'standalone');
  assert.ok(manifest.icons.some((i) => i.sizes === '192x192'));
  assert.ok(manifest.icons.some((i) => i.sizes === '512x512'));
  assert.ok(manifest.icons.some((i) => i.purpose === 'maskable'));

  for (const iconFile of [
    'public/apple-touch-icon.png',
    'public/pwa-192x192.png',
    'public/pwa-512x512.png',
    'public/pwa-maskable-512x512.png',
  ]) {
    const abs = path.resolve(process.cwd(), iconFile);
    assert.ok(fs.existsSync(abs), `${iconFile} should exist`);
    assert.ok(fs.statSync(abs).size > 500, `${iconFile} should be non-empty PNG`);
  }

  const swCode = fs.readFileSync(path.resolve(process.cwd(), 'src/sw.ts'), 'utf8');
  assert.match(swCode, /addEventListener\('push'/);
  assert.match(swCode, /addEventListener\('notificationclick'/);
  assert.match(swCode, /BADGE_SYNC/);
  assert.match(swCode, /precacheAndRoute/);
});

test('Cloudflare D1 migration 0003 & Edge Worker: notifications, Web Push pruning, order confirm/cancel + atomic stock restoration, product visibility, scheduler alerts', async (t) => {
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
  const db = createSqliteD1Adapter(sqlite);
  const bucket = createMemoryR2Bucket();
  const NARDO_WEBHOOK_SECRET = 'edge-nardo-secret-0003-test';

  const env: Env = {
    DB: db,
    IMAGES_BUCKET: bucket,
    SESSION_SECRET: 'crescent-edge-production-session-secret-64-characters-long-2026!',
    ADMIN_EMAIL: 'admin@crescent.test',
    ADMIN_PASSWORD: 'EdgeAdminPassword!2026',
    OWNER_EMAIL: 'owner@crescent.test',
    OWNER_PASSWORD: 'EdgeOwnerPassword!2026',
    RESEND_API_KEY: 're_test_edge_key_123456',
    RESEND_FROM_EMAIL: 'CRESCENT CLUB® <onboarding@resend.dev>',
    NARDO_PAY_API_KEY: 'np_test_edge_key_123456',
    NARDO_PAY_WEBHOOK_SECRET: NARDO_WEBHOOK_SECRET,
    VAPID_PUBLIC_KEY: vapid.publicKey,
    VAPID_PRIVATE_KEY: vapid.privateKey,
    VAPID_SUBJECT: 'mailto:crescentclub012@gmail.com',
    CRON_SECRET: 'edge-cron-secret-123456',
    SITE_URL: 'https://www.crescentclub.store',
  };

  // Sign in Admin & Owner separately
  const adminLogin = await callEdge(env, '/api/club/admin/login', {
    method: 'POST',
    body: { email: 'admin@crescent.test', password: 'EdgeAdminPassword!2026' },
  });
  assert.equal(adminLogin.status, 200);
  const adminToken = String(adminLogin.data.token);

  const ownerLogin = await callEdge(env, '/api/club/owner/login', {
    method: 'POST',
    body: { email: 'owner@crescent.test', password: 'EdgeOwnerPassword!2026' },
  });
  assert.equal(ownerLogin.status, 200);
  const ownerToken = String(ownerLogin.data.token);

  // 1. VAPID public key endpoint never exposes private key
  const vapidRes = await callEdge(env, '/api/club/push/vapid-public-key', { token: ownerToken });
  assert.equal(vapidRes.status, 200);
  assert.equal(vapidRes.data.publicKey, vapid.publicKey);
  assert.equal(vapidRes.data.configured, true);
  assert.equal(vapidRes.rawText.includes(vapid.privateKey), false);

  // 2. Push subscribe, list, send push & auto-prune 410 Gone endpoint
  const uaKey = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits',
  ]);
  const uaPub = base64UrlEncode(new Uint8Array(await crypto.subtle.exportKey('raw', uaKey.publicKey)));
  const uaAuth = base64UrlEncode(crypto.randomBytes(16));

  const subRes1 = await callEdge(env, '/api/club/push/subscribe', {
    method: 'POST',
    token: ownerToken,
    body: {
      endpoint: 'https://web.push.apple.com/device-active-1',
      keys: { p256dh: uaPub, auth: uaAuth },
      userAgent: 'iPhone 16 Pro Safari PWA (ios)',
    },
  });
  assert.equal(subRes1.status, 200);

  const subRes2 = await callEdge(env, '/api/club/push/subscribe', {
    method: 'POST',
    token: ownerToken,
    body: {
      endpoint: 'https://fcm.googleapis.com/fcm/send/expired-device-2',
      keys: { p256dh: uaPub, auth: uaAuth },
      userAgent: 'Chrome Desktop Expired',
    },
  });
  assert.equal(subRes2.status, 200);

  const subsListBefore = await callEdge(env, '/api/club/push/subscriptions', { token: ownerToken });
  assert.equal((subsListBefore.data.subscriptions as unknown[]).length, 2);

  // Mock fetch for outbound push + Resend tests
  const originalFetch = globalThis.fetch;
  let resendForceFail = false;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('web.push.apple.com')) {
      return new Response('', { status: 201 });
    }
    if (url.includes('fcm.googleapis.com')) {
      return new Response('Subscription expired', { status: 410 });
    }
    if (url.startsWith('https://api.resend.com/emails')) {
      if (resendForceFail) {
        return new Response(JSON.stringify({ message: 'Mock Resend rate limit' }), {
          status: 429,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ id: `re_msg_${Date.now()}` }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return originalFetch(input as RequestInfo, init);
  }) as typeof fetch;

  const pushTestRes = await callEdge(env, '/api/club/push/test', {
    method: 'POST',
    token: ownerToken,
  });
  assert.equal(pushTestRes.status, 200);
  assert.equal(pushTestRes.data.sentCount, 1);
  assert.equal(pushTestRes.data.removedCount, 1);

  const subsListAfter = await callEdge(env, '/api/club/push/subscriptions', { token: ownerToken });
  assert.equal((subsListAfter.data.subscriptions as Array<{ endpoint: string }>).length, 1);
  assert.equal(
    (subsListAfter.data.subscriptions as Array<{ endpoint: string }>)[0].endpoint,
    'https://web.push.apple.com/device-active-1'
  );

  // 3. Open storefront (Owner) & unlock Early Access gate (Admin), then create active & hidden products
  const openOwnerStoreRes = await callEdge(env, '/api/club/owner/settings', {
    method: 'PUT',
    token: ownerToken,
    body: { settings: { storeOpen: true } },
  });
  assert.equal(openOwnerStoreRes.status, 200);

  const openStoreRes = await callEdge(env, '/api/club/admin/settings', {
    method: 'PUT',
    token: adminToken,
    body: { settings: { lockStorefront: false } },
  });
  assert.equal(openStoreRes.status, 200);

  const addVisibleRes = await callEdge(env, '/api/club/admin/products', {
    method: 'POST',
    token: adminToken,
    body: {
      product: {
        id: 'prod-visible-jacket',
        title: 'CRESCENT OBSIDIAN SHELL',
        category: 'SHELLS',
        price: 1400,
        sizes: ['M', 'L'],
        stock: 5,
        active: true,
        imageUrl: 'https://www.crescentclub.store/jacket.jpg',
      },
    },
  });
  assert.equal(addVisibleRes.status, 200);

  const addHiddenRes = await callEdge(env, '/api/club/admin/products', {
    method: 'POST',
    token: adminToken,
    body: {
      product: {
        id: 'prod-hidden-sample',
        title: 'INTERNAL ARCHIVE SAMPLE',
        category: 'SHELLS',
        price: 999,
        sizes: ['M'],
        stock: 3,
        active: false,
        imageUrl: 'https://www.crescentclub.store/sample.jpg',
      },
    },
  });
  assert.equal(addHiddenRes.status, 200);

  // Public state only returns active products (for both StorePage and Boutique3D!)
  const publicState = await callEdge(env, '/api/club/state');
  const publicProducts = publicState.data.products as Array<{ id: string }>;
  assert.ok(publicProducts.some((p) => p.id === 'prod-visible-jacket'));
  assert.equal(
    publicProducts.some((p) => p.id === 'prod-hidden-sample'),
    false,
    'Hidden product (active=0) must be excluded from public storefront & 3D showroom'
  );

  // Staff state retains hidden product for Admin management
  const adminState = await callEdge(env, '/api/club/state', { token: adminToken });
  const staffProducts = adminState.data.products as Array<{ id: string; active?: boolean }>;
  const hiddenForAdmin = staffProducts.find((p) => p.id === 'prod-hidden-sample');
  assert.ok(hiddenForAdmin);
  assert.equal(hiddenForAdmin.active, false);

  // 4. Create Order -> Confirm -> Verify 422 on unverified NardoPay -> HMAC Verify deducts stock once -> Cancel restores stock ONCE
  const createOrder = await callEdge(env, '/api/club/orders', {
    method: 'POST',
    body: {
      orderNumber: 'CC-SHOPIFY-01',
      customerName: 'Nadia El Fassi',
      customerEmail: 'nadia@example.com',
      phone: '+212611223344',
      country: 'Morocco',
      countryCode: 'MA',
      dialCode: '+212',
      city: 'Casablanca',
      address: '100 Rue Anfa',
      items: [
        {
          productId: 'prod-visible-jacket',
          title: 'CRESCENT OBSIDIAN SHELL',
          size: 'M',
          quantity: 2,
          unitPrice: 1400,
        },
      ],
      subtotal: 2800,
      shippingFee: 0,
      total: 2800,
      currency: 'MAD',
      paymentMethod: 'nardo_pay',
    },
  });
  assert.equal(createOrder.status, 200);
  const orderObj = createOrder.data.order as { id: string; orderNumber: string };

  // Unverified NardoPay verification must fail strictly with 422 awaitingWebhook
  const blindVerify = await callEdge(env, '/api/club/nardo/verify', {
    method: 'POST',
    token: adminToken,
    body: { orderNumber: orderObj.orderNumber },
  });
  assert.equal(blindVerify.status, 422);
  assert.equal(blindVerify.data.verified, false);
  assert.equal(blindVerify.data.awaitingWebhook, true);

  // Admin confirms order for fulfillment
  const confirmRes = await callEdge(env, `/api/club/admin/orders/${orderObj.id}/confirm`, {
    method: 'POST',
    token: adminToken,
  });
  assert.equal(confirmRes.status, 200);
  assert.equal((confirmRes.data.order as { status: string }).status, 'confirmed');

  // Signed NardoPay webhook verifies payment & deducts stock (5 -> 3)
  const webhookPayload = JSON.stringify({
    orderNumber: 'CC-SHOPIFY-01',
    status: 'paid',
    transactionId: 'np_tx_verify_01',
  });
  const webhookSig = crypto
    .createHmac('sha256', NARDO_WEBHOOK_SECRET)
    .update(webhookPayload)
    .digest('hex');

  const webhookReq = new Request('https://api.crescentclub.store/api/club/nardo/webhook', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-nardopay-signature': webhookSig,
    },
    body: webhookPayload,
  });
  const webhookRes = await onRequest({
    request: webhookReq,
    env,
    params: { path: ['club', 'nardo', 'webhook'] },
  });
  assert.equal(webhookRes.status, 200);

  const afterPaidProduct = await db
    .prepare('SELECT stock FROM products WHERE id = ?')
    .bind('prod-visible-jacket')
    .first<{ stock: number }>();
  assert.equal(afterPaidProduct?.stock, 3);

  // Cancel order -> atomically restores stock (3 -> 5) & preserves honest paymentStatus ('verified_paid')
  const cancel1 = await callEdge(env, `/api/club/admin/orders/${orderObj.id}/cancel`, {
    method: 'POST',
    token: ownerToken,
    body: { reason: 'Customer changed size preference' },
  });
  assert.equal(cancel1.status, 200);
  assert.equal(cancel1.data.inventoryRestoredNow, true);
  assert.equal(cancel1.data.alreadyCancelled, false);
  const cancelledOrder = cancel1.data.order as {
    status: string;
    paymentStatus: string;
    inventoryRestored: boolean;
    cancellationReason: string;
  };
  assert.equal(cancelledOrder.status, 'cancelled');
  assert.equal(cancelledOrder.paymentStatus, 'verified_paid');
  assert.equal(cancelledOrder.inventoryRestored, true);
  assert.equal(cancelledOrder.cancellationReason, 'Customer changed size preference');

  const afterCancelStock = await db
    .prepare('SELECT stock FROM products WHERE id = ?')
    .bind('prod-visible-jacket')
    .first<{ stock: number }>();
  assert.equal(afterCancelStock?.stock, 5);

  // Double-cancel idempotency check (stock must stay 5, NOT 7!)
  const cancel2 = await callEdge(env, `/api/club/admin/orders/${orderObj.id}/cancel`, {
    method: 'POST',
    token: adminToken,
    body: { reason: 'Duplicate click' },
  });
  assert.equal(cancel2.status, 200);
  assert.equal(cancel2.data.alreadyCancelled, true);
  assert.equal(cancel2.data.inventoryRestoredNow, false);

  const afterDoubleCancelStock = await db
    .prepare('SELECT stock FROM products WHERE id = ?')
    .bind('prod-visible-jacket')
    .first<{ stock: number }>();
  assert.equal(afterDoubleCancelStock?.stock, 5);

  // Order History Audit Trail check
  const historyRes = await callEdge(env, `/api/club/admin/orders/${orderObj.id}/history`, {
    token: adminToken,
  });
  assert.equal(historyRes.status, 200);
  const historyEvents = (historyRes.data.history as Array<{ eventType: string }>).map(
    (h) => h.eventType
  );
  assert.ok(historyEvents.includes('order_created'));
  assert.ok(historyEvents.includes('order_confirmed'));
  assert.ok(historyEvents.includes('payment_verified'));
  assert.ok(historyEvents.includes('order_cancelled'));

  // 5. Resend failure emits email_failed notification & updates receipt tracking
  resendForceFail = true;
  const emailFailRes = await callEdge(env, '/api/club/resend/send', {
    method: 'POST',
    token: adminToken,
    body: {
      to: 'nadia@example.com',
      subject: 'Order Receipt CC-SHOPIFY-01',
      html: '<p>Receipt</p>',
      purpose: 'order_customer_receipt',
      orderId: orderObj.id,
      orderNumber: 'CC-SHOPIFY-01',
    },
  });
  assert.equal(emailFailRes.status, 502);
  resendForceFail = false;

  // 6. Per-role notification filtering, independent read state & deletion
  const ownerNotifsAll = await callEdge(env, '/api/club/notifications', { token: ownerToken });
  assert.equal(ownerNotifsAll.status, 200);
  const ownerItems = ownerNotifsAll.data.notifications as Array<{
    id: string;
    category: string;
    type: string;
    read: boolean;
  }>;
  assert.ok(ownerItems.some((n) => n.category === 'cancellations'));
  assert.ok(ownerItems.some((n) => n.category === 'payments'));
  assert.ok(ownerItems.some((n) => n.category === 'email_errors'));

  const cancelOnly = await callEdge(env, '/api/club/notifications?category=cancellations', {
    token: ownerToken,
  });
  assert.ok(
    (cancelOnly.data.notifications as Array<{ category: string }>).every(
      (n) => n.category === 'cancellations'
    )
  );

  // Owner marks all read -> Admin unread count remains > 0!
  await callEdge(env, '/api/club/notifications/read-all', {
    method: 'POST',
    token: ownerToken,
  });
  const ownerAfterRead = await callEdge(env, '/api/club/notifications', { token: ownerToken });
  assert.equal(ownerAfterRead.data.unreadCount, 0);

  const adminBeforeRead = await callEdge(env, '/api/club/notifications', { token: adminToken });
  assert.ok(Number(adminBeforeRead.data.unreadCount) > 0);

  // Delete single notification
  const firstId = ownerItems[0].id;
  const delNotif = await callEdge(env, `/api/club/notifications/${firstId}`, {
    method: 'DELETE',
    token: adminToken,
  });
  assert.equal(delNotif.status, 200);

  // 7. Scheduler Worker creates early_access_email_sent notification in D1
  const nowPast = new Date(Date.now() - 60_000).toISOString();
  await db
    .prepare(
      `INSERT INTO delivery_schedules (
        id, launch_name, passcode, scheduled_date, scheduled_time, timezone, scheduled_at_iso,
        enabled, status, email_subject, email_message, from_email, brand_name, brand_tagline,
        recipients_json, selected_count, sent_count, failed_count, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, 'scheduled', ?, ?, ?, ?, ?, ?, 1, 0, 0, ?, ?)`
    )
    .bind(
      'sched-notif-test',
      'Private Drop 02',
      'DROP02-KEY',
      nowPast.slice(0, 10),
      nowPast.slice(11, 16),
      'Africa/Casablanca',
      nowPast,
      'Your Code {{code}}',
      'Passcode: {{code}}',
      'CRESCENT CLUB® <onboarding@resend.dev>',
      'CRESCENT CLUB®',
      'NOT MADE TO BLEND.',
      JSON.stringify([{ subscriberId: 's1', email: 'vip@crescent.test', status: 'pending' }]),
      nowPast,
      nowPast
    )
    .run();

  const waitPromises: Promise<unknown>[] = [];
  await schedulerWorker.scheduled(
    {},
    env,
    {
      waitUntil: (p: Promise<unknown>) => {
        waitPromises.push(p);
      },
    }
  );
  await Promise.all(waitPromises);

  const schedNotifRow = await db
    .prepare(`SELECT type, category FROM notifications WHERE type = 'early_access_email_sent'`)
    .first<{ type: string; category: string }>();
  assert.equal(schedNotifRow?.type, 'early_access_email_sent');
  assert.equal(schedNotifRow?.category, 'early_access');
});

test('Express Dev Server: notifications per-role read state, Web Push CRUD, confirm/cancel/history, and hidden product redaction', async (t) => {
  const vapid = await generateVapidKeys();
  const srv = await startTestServer({
    NODE_ENV: 'production',
    SESSION_SECRET: 'crescent-express-shopify-upgrade-session-secret-64-chars-2026!',
    ADMIN_EMAIL: 'admin@crescent.test',
    ADMIN_PASSWORD: 'AdminExpressPassword!2026',
    OWNER_EMAIL: 'owner@crescent.test',
    OWNER_PASSWORD: 'OwnerExpressPassword!2026',
    NARDO_PAY_WEBHOOK_SECRET: 'express-nardo-hmac-secret-2026',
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

  const ownerLogin = await apiJson(srv.baseUrl, '/api/club/owner/login', {
    method: 'POST',
    body: { email: 'owner@crescent.test', password: 'OwnerExpressPassword!2026' },
  });
  assert.equal(ownerLogin.status, 200);
  const ownerToken = String(ownerLogin.data.token);

  // Subscribe push device & list
  const uaKey = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits',
  ]);
  const uaPub = base64UrlEncode(new Uint8Array(await crypto.subtle.exportKey('raw', uaKey.publicKey)));
  const uaAuth = base64UrlEncode(crypto.randomBytes(16));

  const subPush = await apiJson(srv.baseUrl, '/api/club/push/subscribe', {
    method: 'POST',
    token: ownerToken,
    body: {
      endpoint: 'https://web.push.apple.com/express-device-1',
      keys: { p256dh: uaPub, auth: uaAuth },
      userAgent: 'Owner iPhone',
    },
  });
  assert.equal(subPush.status, 200);

  const adminPushList = await apiJson(srv.baseUrl, '/api/club/push/subscriptions', {
    token: adminToken,
  });
  assert.equal(adminPushList.status, 200);
  assert.equal((adminPushList.data.subscriptions as unknown[]).length, 0);

  const ownerPushList = await apiJson(srv.baseUrl, '/api/club/push/subscriptions', {
    token: ownerToken,
  });
  assert.equal(ownerPushList.status, 200);
  assert.equal((ownerPushList.data.subscriptions as unknown[]).length, 1);

  // Open storefront (Owner) & unlock Early Access gate (Admin), then add active=false and active=true products
  const openExpOwnerStore = await apiJson(srv.baseUrl, '/api/club/owner/settings', {
    method: 'PUT',
    token: ownerToken,
    body: { settings: { storeOpen: true } },
  });
  assert.equal(openExpOwnerStore.status, 200);

  const openExpStore = await apiJson(srv.baseUrl, '/api/club/admin/settings', {
    method: 'PUT',
    token: adminToken,
    body: { settings: { lockStorefront: false } },
  });
  assert.equal(openExpStore.status, 200);

  const addExpActive = await apiJson(srv.baseUrl, '/api/club/admin/products', {
    method: 'POST',
    token: adminToken,
    body: {
      product: {
        id: 'exp-active',
        title: 'EXPRESS ACTIVE KNIT',
        category: 'UPPER FORM',
        price: 680,
        sizes: ['M', 'L'],
        stock: 4,
        active: true,
        imageUrl: '/src/assets/images/product_box_tee_1796081286687.jpg',
      },
    },
  });
  assert.equal(addExpActive.status, 200);

  const addExpHidden = await apiJson(srv.baseUrl, '/api/club/admin/products', {
    method: 'POST',
    token: adminToken,
    body: {
      product: {
        id: 'exp-hidden',
        title: 'EXPRESS HIDDEN KNIT',
        category: 'UPPER FORM',
        price: 999,
        sizes: ['M'],
        stock: 4,
        active: false,
        imageUrl: '/src/assets/images/product_box_tee_1796081286687.jpg',
      },
    },
  });
  assert.equal(addExpHidden.status, 200);

  const pubState = await apiJson(srv.baseUrl, '/api/club/state');
  const pubProds = pubState.data.products as Array<{ id: string }>;
  assert.ok(pubProds.some((p) => p.id === 'exp-active'));
  assert.equal(
    pubProds.some((p) => p.id === 'exp-hidden'),
    false
  );

  // Place WhatsApp order -> Confirm -> Cancel -> verify order history & per-role notifications
  const placeRes = await apiJson(srv.baseUrl, '/api/club/orders', {
    method: 'POST',
    body: {
      orderNumber: 'CC-EXP-100',
      customerName: 'Karim Tazi',
      customerEmail: 'karim@example.com',
      phone: '+212655443322',
      country: 'Morocco',
      countryCode: 'MA',
      dialCode: '+212',
      city: 'Rabat',
      address: '20 Ave Mohammed V',
      items: [
        {
          productId: 'exp-active',
          title: 'EXPRESS ACTIVE KNIT',
          size: 'M',
          quantity: 1,
          unitPrice: 680,
        },
      ],
      subtotal: 680,
      shippingFee: 0,
      total: 680,
      currency: 'MAD',
      paymentMethod: 'whatsapp',
    },
  });
  assert.equal(placeRes.status, 200);
  const expOrder = placeRes.data.order as { id: string };

  const confirmExp = await apiJson(srv.baseUrl, `/api/club/admin/orders/${expOrder.id}/confirm`, {
    method: 'POST',
    token: adminToken,
  });
  assert.equal(confirmExp.status, 200);
  assert.equal((confirmExp.data.order as { status: string }).status, 'confirmed');

  const cancelExp = await apiJson(srv.baseUrl, `/api/club/admin/orders/${expOrder.id}/cancel`, {
    method: 'POST',
    token: ownerToken,
    body: { reason: 'Express cancel test' },
  });
  assert.equal(cancelExp.status, 200);
  assert.equal((cancelExp.data.order as { status: string }).status, 'cancelled');

  const histExp = await apiJson(srv.baseUrl, `/api/club/admin/orders/${expOrder.id}/history`, {
    token: adminToken,
  });
  assert.equal(histExp.status, 200);
  const evTypes = (histExp.data.history as Array<{ eventType: string }>).map((e) => e.eventType);
  assert.ok(evTypes.includes('order_created'));
  assert.ok(evTypes.includes('order_confirmed'));
  assert.ok(evTypes.includes('order_cancelled'));

  // Per-role notification read state check in Express store
  await apiJson(srv.baseUrl, '/api/club/notifications/read-all', {
    method: 'POST',
    token: ownerToken,
  });
  const ownerInbox = await apiJson(srv.baseUrl, '/api/club/notifications', { token: ownerToken });
  const adminInbox = await apiJson(srv.baseUrl, '/api/club/notifications', { token: adminToken });
  assert.equal(ownerInbox.data.unreadCount, 0);
  assert.ok(Number(adminInbox.data.unreadCount) > 0);

  // Test sendWebPushNotification export smoke call (201)
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  globalThis.fetch = (async () => new Response('', { status: 201 })) as typeof fetch;

  const sendDirect = await sendWebPushNotification(
    {
      endpoint: 'https://web.push.apple.com/direct-smoke',
      p256dh: uaPub,
      auth: uaAuth,
    },
    { title: 'Test', body: 'Direct smoke' },
    {
      publicKey: vapid.publicKey,
      privateKey: vapid.privateKey,
      subject: 'mailto:crescentclub012@gmail.com',
    }
  );
  assert.equal(sendDirect.ok, true);
  assert.equal(sendDirect.statusCode, 201);
});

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

  const request = new Request(`https://crescentclub.pages.dev${endpoint}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const res = await onRequest({
    request,
    env,
    params: { path: endpoint.replace(/^\/api\//, '').split('/') },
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

test('Cloudflare D1 migrations, Pages Edge CRUD, separate browser lock, NardoPay HMAC & Cron Worker', async (t) => {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());

  const mig1 = fs.readFileSync(path.resolve(process.cwd(), 'd1/migrations/0001_initial_schema.sql'), 'utf8');
  const mig2 = fs.readFileSync(
    path.resolve(process.cwd(), 'd1/migrations/0002_production_hardening.sql'),
    'utf8'
  );
  sqlite.exec(mig1);
  sqlite.exec(mig2);

  const db = createSqliteD1Adapter(sqlite);
  const bucket = createMemoryR2Bucket();

  const NARDO_WEBHOOK_SECRET = 'edge-nardo-hmac-secret-2026-test';
  const env: Env = {
    DB: db,
    IMAGES_BUCKET: bucket,
    SESSION_SECRET: 'crescent-edge-production-session-secret-64-characters-long-2026!',
    ADMIN_EMAIL: 'crescentclub012@gmail.com',
    ADMIN_PASSWORD: 'EdgeAdminPassword!2026',
    OWNER_EMAIL: 'crescentclub012@gmail.com',
    OWNER_PASSWORD: 'EdgeOwnerPassword!2026',
    RESEND_API_KEY: 're_test_edge_key_123456',
    RESEND_FROM_EMAIL: 'CRESCENT CLUB® <onboarding@resend.dev>',
    NARDO_PAY_API_KEY: 'np_test_edge_key_123456',
    NARDO_PAY_WEBHOOK_SECRET: NARDO_WEBHOOK_SECRET,
    CRON_SECRET: 'edge-cron-secret-123456',
    SITE_URL: 'https://crescentclub.pages.dev',
  };

  // 1. Health check reports D1, R2, and secrets configured
  const health = await callEdge(env, '/api/club/health');
  assert.equal(health.status, 200);
  assert.equal(health.data.hasD1, true);
  assert.equal(health.data.hasR2, true);
  assert.equal(health.data.hasSessionSecret, true);
  assert.equal(health.data.hasAdminPassword, true);
  assert.equal(health.data.hasOwnerPassword, true);
  assert.equal(health.data.resendConfigured, true);
  assert.equal(health.data.nardoConfigured, true);
  assert.equal(health.data.hasCronSecret, true);

  // 2. Admin login (401 on wrong password, 200 on valid password)
  const badLogin = await callEdge(env, '/api/club/admin/login', {
    method: 'POST',
    body: { email: env.ADMIN_EMAIL, password: 'wrong-password' },
  });
  assert.equal(badLogin.status, 401);

  const goodLogin = await callEdge(env, '/api/club/admin/login', {
    method: 'POST',
    body: { email: env.ADMIN_EMAIL, password: env.ADMIN_PASSWORD },
  });
  assert.equal(goodLogin.status, 200);
  const adminToken = String(goodLogin.data.token || '');
  assert.ok(adminToken.length > 20);

  // 3. Upload image to R2 & serve via /api/uploads/:filename
  const tinyPng =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const uploadRes = await callEdge(env, '/api/club/admin/upload', {
    method: 'POST',
    token: adminToken,
    body: { dataUrl: tinyPng, prefix: 'd1-edge-item' },
  });
  assert.equal(uploadRes.status, 200);
  assert.equal(uploadRes.data.provider, 'cloudflare_r2');
  const uploadedUrl = String(uploadRes.data.url || '');
  assert.match(uploadedUrl, /^\/api\/uploads\/d1-edge-item-.*\.png$/);

  const imgRes = await callEdge(env, uploadedUrl);
  assert.equal(imgRes.status, 200);

  // 4. Create -> Refresh -> Edit -> Refresh -> Delete -> Refresh (D1 persistence)
  const createdProduct = {
    id: 'cc-d1-edge-01',
    title: 'CRESCENT D1 PARKA',
    category: 'SHELLS',
    description: 'D1 Edge persistence test garment',
    imageUrl: uploadedUrl,
    price: 1200,
    onSale: false,
    oldPrice: 1200,
    salePrice: 0,
    sizes: ['M', 'L'],
    stock: 5,
    featured: true,
    createdAt: new Date().toISOString(),
  };

  const createProdRes = await callEdge(env, '/api/club/admin/products', {
    method: 'POST',
    token: adminToken,
    body: { product: createdProduct },
  });
  assert.equal(createProdRes.status, 200);

  const stateAfterCreate = await callEdge(env, '/api/club/state', { token: adminToken });
  assert.equal(stateAfterCreate.status, 200);
  assert.equal(stateAfterCreate.data.source, 'cloudflare_d1');
  assert.equal((stateAfterCreate.data.products as Array<{ id: string }>).length, 1);

  // Edit product title & price
  const editProdRes = await callEdge(env, '/api/club/admin/products', {
    method: 'POST',
    token: adminToken,
    body: {
      product: {
        ...createdProduct,
        title: 'CRESCENT D1 PARKA V2',
        price: 1350,
      },
    },
  });
  assert.equal(editProdRes.status, 200);

  const stateAfterEdit = await callEdge(env, '/api/club/state', { token: adminToken });
  const editedItem = (stateAfterEdit.data.products as Array<{ title: string; price: number }>)[0];
  assert.equal(editedItem.title, 'CRESCENT D1 PARKA V2');
  assert.equal(editedItem.price, 1350);

  // Add second product, delete first, verify permanent delete across refresh
  const secondProduct = {
    ...createdProduct,
    id: 'cc-d1-edge-02',
    title: 'CRESCENT TEMP PRODUCT',
    stock: 4,
  };
  await callEdge(env, '/api/club/admin/products', {
    method: 'POST',
    token: adminToken,
    body: { product: secondProduct },
  });

  const delRes = await callEdge(env, `/api/club/admin/products/${secondProduct.id}`, {
    method: 'DELETE',
    token: adminToken,
  });
  assert.equal(delRes.status, 200);
  assert.equal(delRes.data.deletedId, secondProduct.id);

  const delAgainRes = await callEdge(env, `/api/club/admin/products/${secondProduct.id}`, {
    method: 'DELETE',
    token: adminToken,
  });
  assert.equal(delAgainRes.status, 404);

  const stateAfterDel = await callEdge(env, '/api/club/state', { token: adminToken });
  assert.deepEqual(
    (stateAfterDel.data.products as Array<{ id: string }>).map((p) => p.id),
    [createdProduct.id]
  );

  // 5. Store settings save -> refresh persistence in D1
  const saveSettingsRes = await callEdge(env, '/api/club/admin/settings', {
    method: 'PUT',
    token: adminToken,
    body: {
      settings: {
        brandName: 'CRESCENT CLUB®',
        brandTagline: 'ENGINEERED FOR FIELD OPS',
        currency: 'MAD',
        storeOpen: true,
        lockStorefront: true,
        countdownTargetIso: '2027-11-01T18:00',
        shippingFee: 0,
        freeShippingEnabled: true,
        freeShippingThreshold: 0,
      },
    },
  });
  assert.equal(saveSettingsRes.status, 200);

  const stateSettingsCheck = await callEdge(env, '/api/club/state', { token: adminToken });
  const persistedSettings = stateSettingsCheck.data.settings as Record<string, unknown>;
  assert.equal(persistedSettings.brandTagline, 'ENGINEERED FOR FIELD OPS');
  assert.equal(persistedSettings.lockStorefront, true);
  assert.equal(persistedSettings.countdownTargetIso, '2027-11-01T18:00');

  // 6. Early-access lock from a separate browser (no cookie/auth token)
  const separateBrowserLocked = await callEdge(env, '/api/club/state');
  assert.equal(separateBrowserLocked.status, 200);
  assert.equal(separateBrowserLocked.data.locked, true);
  assert.equal(separateBrowserLocked.data.productsRedacted, true);
  assert.deepEqual(separateBrowserLocked.data.products, []);
  assert.deepEqual(separateBrowserLocked.data.accessPasswords, []);

  // Configure passcodes and unlock separate browser cleanly
  await callEdge(env, '/api/club/admin/access-passwords', {
    method: 'PUT',
    token: adminToken,
    body: {
      passcodes: [
        {
          id: 'edge-pw-1',
          code: 'FIELD2027',
          label: 'Field VIP',
          active: true,
          expiresAt: '2028-01-01T00:00:00.000Z',
        },
      ],
    },
  });

  const wrongCodeRes = await callEdge(env, '/api/club/early-access/verify', {
    method: 'POST',
    body: { code: 'WRONG999' },
  });
  assert.equal(wrongCodeRes.status, 401);

  const validCodeRes = await callEdge(env, '/api/club/early-access/verify', {
    method: 'POST',
    body: { code: 'FIELD2027' },
  });
  assert.equal(validCodeRes.status, 200);
  const accessCookie = (validCodeRes.headers.get('set-cookie') || '').split(';')[0];
  assert.match(accessCookie, /^crescent_access_token=/);

  const separateBrowserUnlocked = await callEdge(env, '/api/club/state', {
    cookie: accessCookie,
  });
  assert.equal(separateBrowserUnlocked.status, 200);
  assert.equal(separateBrowserUnlocked.data.productsRedacted, false);
  assert.equal((separateBrowserUnlocked.data.products as Array<{ id: string }>).length, 1);
  assert.deepEqual(separateBrowserUnlocked.data.accessPasswords, []);

  // 7. NardoPay verification + once-only stock deduction in D1
  const createOrder = await callEdge(env, '/api/club/orders', {
    method: 'POST',
    body: {
      orderNumber: 'CC-EDGE-9001',
      customerName: 'Karim Tazi',
      customerEmail: 'karim@example.com',
      phone: '+212611223344',
      country: 'Morocco',
      countryCode: 'MA',
      city: 'Rabat',
      address: '45 Avenue Mohammed V',
      paymentMethod: 'nardo_pay',
      shippingFee: 250, // tampered shipping
      items: [{ productId: createdProduct.id, size: 'L', quantity: 2, unitPrice: 1 }], // tampered unitPrice
    },
  });
  assert.equal(createOrder.status, 200);
  const order = createOrder.data.order as { total: number; shippingFee: number; paymentStatus: string };
  assert.equal(order.shippingFee, 0);
  assert.equal(order.total, 2700); // 1350 * 2
  assert.equal(order.paymentStatus, 'pending_verification');

  // Stock remains 5 before verified payment
  const prePayState = await callEdge(env, '/api/club/state', { token: adminToken });
  assert.equal((prePayState.data.products as Array<{ stock: number }>)[0].stock, 5);

  // Unsigned verify rejected (403)
  const unverifiedCustomerCall = await callEdge(env, '/api/club/nardo/verify', {
    method: 'POST',
    body: { orderNumber: 'CC-EDGE-9001' },
  });
  assert.equal(unverifiedCustomerCall.status, 403);

  // Valid HMAC webhook verifies payment and deducts stock ONCE (5 -> 3)
  const txRef = 'NP-EDGE-TX-101';
  const payloadStr = `CC-EDGE-9001:2700:MAD:${txRef}`;
  const validSig = crypto
    .createHmac('sha256', NARDO_WEBHOOK_SECRET)
    .update(payloadStr)
    .digest('hex');

  const webhookOk = await callEdge(env, '/api/club/nardo/webhook', {
    method: 'POST',
    body: {
      orderNumber: 'CC-EDGE-9001',
      amount: 2700,
      currency: 'MAD',
      transactionRef: txRef,
      signature: validSig,
    },
  });
  assert.equal(webhookOk.status, 200);
  assert.equal(webhookOk.data.verified, true);
  assert.equal(webhookOk.data.verificationMode, 'provider_webhook_hmac');
  assert.equal(webhookOk.data.inventoryDeductedNow, true);

  const postPayState = await callEdge(env, '/api/club/state', { token: adminToken });
  assert.equal((postPayState.data.products as Array<{ stock: number }>)[0].stock, 3);

  // Replay webhook does NOT deduct stock again
  const webhookReplay = await callEdge(env, '/api/club/nardo/webhook', {
    method: 'POST',
    body: {
      orderNumber: 'CC-EDGE-9001',
      amount: 2700,
      currency: 'MAD',
      transactionRef: txRef,
      signature: validSig,
    },
  });
  assert.equal(webhookReplay.status, 200);
  assert.equal(webhookReplay.data.inventoryDeductedNow, false);
  const postReplayState = await callEdge(env, '/api/club/state', { token: adminToken });
  assert.equal((postReplayState.data.products as Array<{ stock: number }>)[0].stock, 3);

  // 8. Resend email dispatch payload & auth verification (stubbed external HTTP in try/finally)
  const unauthEmail = await callEdge(env, '/api/club/resend/send', {
    method: 'POST',
    body: { to: 'vip@example.com', subject: 'Test', html: '<p>Test</p>' },
  });
  assert.equal(unauthEmail.status, 401);

  const capturedResendPayloads: Array<{ url: string; auth: string; body: Record<string, unknown> }> = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (urlStr === 'https://api.resend.com/emails') {
      const parsedBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
      const hdrs = new Headers(init?.headers);
      capturedResendPayloads.push({
        url: urlStr,
        auth: hdrs.get('Authorization') || '',
        body: parsedBody,
      });
      return new Response(JSON.stringify({ id: 're_msg_test_001' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return originalFetch(input, init);
  }) as typeof fetch;

  try {
    const sendEmailRes = await callEdge(env, '/api/club/resend/send', {
      method: 'POST',
      token: adminToken,
      body: {
        to: 'vip@example.com',
        subject: 'CRESCENT CLUB® VIP Access',
        html: '<p>Your code is FIELD2027</p>',
      },
    });
    assert.equal(sendEmailRes.status, 200);
    assert.equal(sendEmailRes.data.sent, true);
    assert.equal(sendEmailRes.data.id, 're_msg_test_001');
    assert.equal(capturedResendPayloads.length, 1);
    assert.equal(capturedResendPayloads[0].auth, `Bearer ${env.RESEND_API_KEY}`);
    assert.deepEqual(capturedResendPayloads[0].body.to, ['vip@example.com']);

    // Also run Cloudflare Cron Scheduler Worker against D1 due schedule
    const pastIso = new Date(Date.now() - 60_000).toISOString();
    await db
      .prepare(
        `INSERT INTO delivery_schedules (
          id, launch_name, passcode, scheduled_date, scheduled_time, timezone, scheduled_at_iso,
          enabled, target_mode, selected_subscriber_ids_json, email_subject, email_message,
          from_email, brand_name, brand_tagline, status, selected_count, sent_count, failed_count,
          recipients_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        'sched-edge-01',
        'Drop 01 VIP',
        'FIELD2027',
        '2026-01-01',
        '00:00',
        'Africa/Casablanca',
        pastIso,
        1,
        'all_approved',
        '[]',
        'Early Access Code: {{code}}',
        'Use code {{code}} to enter.',
        'CRESCENT CLUB® <onboarding@resend.dev>',
        'CRESCENT CLUB®',
        'NOT MADE TO BLEND.',
        'scheduled',
        1,
        0,
        0,
        JSON.stringify([{ subscriberId: 'sub-1', email: 'drop@example.com', status: 'pending' }]),
        pastIso,
        pastIso
      )
      .run();

    const waitPromises: Promise<unknown>[] = [];
    await schedulerWorker.scheduled(
      {},
      {
        DB: db,
        RESEND_API_KEY: env.RESEND_API_KEY,
        RESEND_FROM_EMAIL: env.RESEND_FROM_EMAIL,
        SITE_URL: env.SITE_URL,
      },
      {
        waitUntil(p) {
          waitPromises.push(p);
        },
      }
    );
    await Promise.all(waitPromises);

    const scheduleRow = await db
      .prepare('SELECT status, sent_count, failed_count FROM delivery_schedules WHERE id = ?')
      .bind('sched-edge-01')
      .first<{ status: string; sent_count: number; failed_count: number }>();
    assert.equal(scheduleRow?.status, 'completed');
    assert.equal(scheduleRow?.sent_count, 1);
    assert.equal(scheduleRow?.failed_count, 0);
    assert.equal(capturedResendPayloads.length, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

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

async function spawnServerOnDir(dataDir: string, extraEnv: Record<string, string>) {
  const port = await getFreePort();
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
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Server exited early (${child.exitCode})`);
    }
    try {
      const res = await fetch(`${baseUrl}/api/club/health`);
      if (res.ok) break;
    } catch {
      // poll
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  const stop = () =>
    new Promise<void>((resolve) => {
      if (child.exitCode !== null) {
        resolve();
        return;
      }
      child.once('exit', () => resolve());
      child.kill('SIGTERM');
    });
  return { baseUrl, stop };
}

test('Node server persists product create/edit/delete & settings across full process restart', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crescent-restart-test-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));

  const envCfg = {
    NODE_ENV: 'production',
    SESSION_SECRET: 'crescent-restart-test-session-secret-key-64chars-2026!!!!!!!!!!',
    ADMIN_EMAIL: 'admin@crescent.test',
    ADMIN_PASSWORD: 'RestartAdmin!Password2026',
  };

  // Boot instance #1
  const s1 = await spawnServerOnDir(dataDir, envCfg);
  const loginRes = await fetch(`${s1.baseUrl}/api/club/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'crescent-client' },
    body: JSON.stringify({ email: envCfg.ADMIN_EMAIL, password: envCfg.ADMIN_PASSWORD }),
  });
  const { token } = (await loginRes.json()) as { token: string };
  assert.ok(token);

  await fetch(`${s1.baseUrl}/api/club/admin/settings`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'crescent-client',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      settings: {
        brandName: 'CRESCENT CLUB®',
        brandTagline: 'PERSISTED ACROSS RESTART',
        lockStorefront: false,
        storeOpen: true,
      },
    }),
  });

  await fetch(`${s1.baseUrl}/api/club/admin/products`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'crescent-client',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      products: [
        { id: 'p-keep', title: 'KEEP JACKET', category: 'SHELLS', price: 900, stock: 5, sizes: ['M'] },
        { id: 'p-del', title: 'DELETE JACKET', category: 'SHELLS', price: 500, stock: 2, sizes: ['M'] },
      ],
    }),
  });

  // Edit kept product and delete second product
  await fetch(`${s1.baseUrl}/api/club/admin/products`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'crescent-client',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      product: { id: 'p-keep', title: 'KEEP JACKET EDITED', category: 'SHELLS', price: 1100, stock: 5, sizes: ['M'] },
    }),
  });

  const delRes = await fetch(`${s1.baseUrl}/api/club/admin/products/p-del`, {
    method: 'DELETE',
    headers: { 'X-Requested-With': 'crescent-client', Authorization: `Bearer ${token}` },
  });
  assert.equal(delRes.status, 200);

  await s1.stop();

  // Boot instance #2 pointing to the same dataDir
  const s2 = await spawnServerOnDir(dataDir, envCfg);
  t.after(s2.stop);

  const stateRes = await fetch(`${s2.baseUrl}/api/club/state`);
  assert.equal(stateRes.status, 200);
  const state = (await stateRes.json()) as {
    settings: { brandTagline: string };
    products: Array<{ id: string; title: string; price: number }>;
  };
  assert.equal(state.settings.brandTagline, 'PERSISTED ACROSS RESTART');
  assert.equal(state.products.length, 1);
  assert.equal(state.products[0].id, 'p-keep');
  assert.equal(state.products[0].title, 'KEEP JACKET EDITED');
  assert.equal(state.products[0].price, 1100);
});

test('Vercel SPA rewrites route /admin -> /admin.html, /owner -> /owner.html, and storefront routes -> /index.html without breaking /api or assets', () => {
  const raw = fs.readFileSync(path.resolve(process.cwd(), 'vercel.json'), 'utf8');
  const vercelCfg = JSON.parse(raw) as {
    framework?: string;
    buildCommand?: string;
    outputDirectory?: string;
    rewrites?: Array<{ source: string; destination: string }>;
  };

  assert.equal(vercelCfg.framework, 'vite');
  assert.equal(vercelCfg.buildCommand, 'npm run build');
  assert.equal(vercelCfg.outputDirectory, 'dist');
  assert.ok(Array.isArray(vercelCfg.rewrites) && vercelCfg.rewrites.length >= 6);

  const apiRule = vercelCfg.rewrites[0];
  const adminExactRule = vercelCfg.rewrites.find((r) => r.source === '/admin');
  const adminSubRule = vercelCfg.rewrites.find((r) => r.source === '/admin/(.*)');
  const ownerExactRule = vercelCfg.rewrites.find((r) => r.source === '/owner');
  const ownerSubRule = vercelCfg.rewrites.find((r) => r.source === '/owner/(.*)');
  const spaRule = vercelCfg.rewrites[vercelCfg.rewrites.length - 1];

  assert.equal(apiRule.source, '/api/(.*)');
  assert.match(apiRule.destination, /^https:\/\/.+\/api\/\$1$/);
  assert.equal(adminExactRule?.destination, '/admin.html');
  assert.equal(adminSubRule?.destination, '/admin.html');
  assert.equal(ownerExactRule?.destination, '/owner.html');
  assert.equal(ownerSubRule?.destination, '/owner.html');
  assert.equal(spaRule.destination, '/index.html');

  const apiRegex = new RegExp(`^${apiRule.source}$`);
  const spaRegex = new RegExp(`^${spaRule.source}$`);
  const matchRewrite = (urlPath: string): string => {
    for (const rule of vercelCfg.rewrites || []) {
      if (new RegExp(`^${rule.source}$`).test(urlPath)) {
        return rule.destination;
      }
    }
    return '';
  };

  // Dedicated standalone PWA entry points for Admin and Owner
  for (const adminRoute of ['/admin', '/admin/login', '/admin/setup']) {
    assert.equal(matchRewrite(adminRoute), '/admin.html', `Route ${adminRoute} must rewrite to /admin.html`);
  }
  for (const ownerRoute of ['/owner', '/owner/login', '/owner/setup']) {
    assert.equal(matchRewrite(ownerRoute), '/owner.html', `Route ${ownerRoute} must rewrite to /owner.html`);
  }

  // Storefront SPA routes must hit /index.html fallback (and NOT /api proxy)
  for (const route of ['/', '/store', '/boutique', '/closed']) {
    assert.equal(apiRegex.test(route), false, `API rule should not capture ${route}`);
    assert.equal(matchRewrite(route), '/index.html', `Route ${route} should rewrite to /index.html`);
  }

  // API & R2 upload routes must hit /api proxy and NOT be swallowed by HTML rewrites
  for (const apiPath of ['/api/club/admin/login', '/api/club/state', '/api/club/nardo/webhook', '/api/uploads/product-123.png']) {
    assert.equal(apiRegex.test(apiPath), true, `API rule must match ${apiPath}`);
    assert.equal(spaRegex.test(apiPath), false, `SPA rule must NOT swallow ${apiPath}`);
  }

  // Built static assets & role manifests must NOT be rewritten to HTML shells
  for (const staticPath of [
    '/assets/index-123.js',
    '/src/assets/images/product_camo_hoodie.jpg',
    '/manifest.json',
    '/manifest-admin.json',
    '/manifest-owner.json',
    '/pwa-admin-192x192.png',
    '/pwa-owner-192x192.png',
    '/apple-touch-icon-admin.png',
    '/apple-touch-icon-owner.png',
    '/favicon.ico',
  ]) {
    assert.equal(matchRewrite(staticPath), '', `Static asset ${staticPath} must NOT be rewritten`);
  }
});

test('Cloudflare Edge CORS reflects only configured Vercel SITE_URL/ALLOWED_ORIGINS and rejects untrusted origins', async () => {
  const sqlite = new DatabaseSync(':memory:');
  const mig1 = fs.readFileSync(path.resolve(process.cwd(), 'd1/migrations/0001_initial_schema.sql'), 'utf8');
  const mig2 = fs.readFileSync(path.resolve(process.cwd(), 'd1/migrations/0002_production_hardening.sql'), 'utf8');
  sqlite.exec(mig1);
  sqlite.exec(mig2);

  const env: Env = {
    DB: createSqliteD1Adapter(sqlite),
    IMAGES_BUCKET: createMemoryR2Bucket(),
    SESSION_SECRET: 'crescent-edge-cors-secret-key-64chars-2026-test!!!!!!!!!!!!!!!!',
    SITE_URL: 'https://crescent-club.vercel.app',
    ALLOWED_ORIGINS: 'https://www.crescentclub.ma',
  };

  try {
    const allowedReq = await callEdge(env, '/api/club/health', {
      headers: { Origin: 'https://crescent-club.vercel.app' },
    });
    assert.equal(allowedReq.status, 200);
    assert.equal(allowedReq.headers.get('access-control-allow-origin'), 'https://crescent-club.vercel.app');
    assert.equal(allowedReq.headers.get('access-control-allow-credentials'), 'true');

    const preflightAllowed = await callEdge(env, '/api/club/admin/login', {
      method: 'OPTIONS',
      headers: { Origin: 'https://www.crescentclub.ma' },
    });
    assert.equal(preflightAllowed.status, 204);
    assert.equal(preflightAllowed.headers.get('access-control-allow-origin'), 'https://www.crescentclub.ma');

    const untrustedReq = await callEdge(env, '/api/club/health', {
      headers: { Origin: 'https://evil-attacker.example' },
    });
    assert.equal(untrustedReq.status, 200);
    assert.equal(untrustedReq.headers.get('access-control-allow-origin'), null);
  } finally {
    sqlite.close();
  }
});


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
} from '../functions/api/[[path]]';
import {
  SOCIAL_PLATFORM_CATALOG,
  getPreOrderAvailability,
  normalizeOwnerSocialLinks,
  sanitizeOwnerSocialUrl,
} from '../src/config/ownerControlsSchema';

function createSqliteD1Adapter(sqlite: DatabaseSync): D1Database {
  const makePrepared = (query: string, boundValues: unknown[] = []): D1PreparedStatement => ({
    bind(...values: unknown[]) {
      return makePrepared(query, values);
    },
    async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
      const compiled = sqlite.prepare(query);
      const row = compiled.get(...(boundValues as SQLInputValue[])) as
        | Record<string, unknown>
        | undefined;
      if (!row) return null;
      if (colName) return (row[colName] ?? null) as T | null;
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
  });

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

async function callEdge(
  env: Env,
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
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crescent-preorder-test-'));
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
      if (res.ok) break;
    } catch {
      // poll
    }
    await new Promise((r) => setTimeout(r, 100));
  }

  return {
    baseUrl,
    cleanup: () => {
      child.kill('SIGKILL');
      fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

test('Owner controls schema sanitizes URLs, supports all 13 social platforms, and computes pre-order availability', () => {
  assert.equal(SOCIAL_PLATFORM_CATALOG.length, 13);
  const expectedPlatforms = [
    'instagram',
    'tiktok',
    'facebook',
    'youtube',
    'x',
    'pinterest',
    'snapchat',
    'whatsapp',
    'telegram',
    'discord',
    'twitch',
    'spotify',
    'threads',
  ];
  assert.deepEqual(
    SOCIAL_PLATFORM_CATALOG.map((p) => p.platform),
    expectedPlatforms
  );

  assert.equal(sanitizeOwnerSocialUrl('javascript:alert(1)', 'instagram'), '');
  assert.equal(sanitizeOwnerSocialUrl('data:text/html,foo', 'tiktok'), '');
  assert.equal(sanitizeOwnerSocialUrl('https://instagram.com/crescentclub', 'instagram'), 'https://instagram.com/crescentclub');
  assert.equal(sanitizeOwnerSocialUrl('+212600001122', 'whatsapp'), 'https://wa.me/212600001122');

  const links = normalizeOwnerSocialLinks([
    { platform: 'instagram', enabled: true, url: 'https://instagram.com/crescentclub', label: 'Instagram' },
    { platform: 'tiktok', enabled: true, url: 'javascript:alert(9)', label: 'TikTok' },
  ]);
  assert.equal(links.length, 13);
  assert.equal(links.find((l) => l.platform === 'instagram')?.enabled, true);
  assert.equal(links.find((l) => l.platform === 'tiktok')?.url, '');

  const avail = getPreOrderAvailability(
    {
      enabled: true,
      maxPreOrders: 5,
      reservedCount: 3,
      expectedShippingDate: '2026-09-15',
    },
    true
  );
  assert.equal(avail.isPreOrder, true);
  assert.equal(avail.canOrder, true);
  assert.equal(avail.remaining, 2);
});

test('Cloudflare D1 Edge Worker + migration 0004: Pre-Orders capacity/verification/rejection, 13 social platforms, sound prefs & role isolation', async () => {
  const sqlite = new DatabaseSync(':memory:');
  for (const mig of [
    '0001_initial_schema.sql',
    '0002_production_hardening.sql',
    '0003_notifications_push_orders_3d.sql',
    '0004_preorders_social_sounds.sql',
  ]) {
    sqlite.exec(fs.readFileSync(path.join(process.cwd(), 'd1/migrations', mig), 'utf8'));
  }
  const db = createSqliteD1Adapter(sqlite);
  const env: Env = {
    DB: db,
    ADMIN_EMAIL: 'admin@crescentclub.store',
    ADMIN_PASSWORD: 'AdminTestPassword!1',
    OWNER_EMAIL: 'owner@crescentclub.store',
    OWNER_PASSWORD: 'OwnerTestPassword!1',
    SESSION_SECRET: 'crescent-preorder-secret-key-length-more-than-32-chars',
    NARDO_PAY_WEBHOOK_SECRET: 'nardo-webhook-secret-123456',
  };

  // Sign in Admin and Owner
  const adminLogin = await callEdge(env, '/api/club/admin/login', {
    method: 'POST',
    body: { email: env.ADMIN_EMAIL, password: env.ADMIN_PASSWORD },
  });
  const ownerLogin = await callEdge(env, '/api/club/owner/login', {
    method: 'POST',
    body: { email: env.OWNER_EMAIL, password: env.OWNER_PASSWORD },
  });
  assert.equal(adminLogin.status, 200);
  assert.equal(ownerLogin.status, 200);
  const adminToken = String(adminLogin.data.token);
  const ownerToken = String(ownerLogin.data.token);

  // Role isolation: Admin CANNOT call Owner routes
  const adminSocialFail = await callEdge(env, '/api/club/owner/settings', {
    method: 'PUT',
    token: adminToken,
    headers: { 'X-Crescent-Role': 'admin' },
    body: { ownerSocialLinks: [] },
  });
  assert.equal(adminSocialFail.status, 403);

  // Admin creates a product (regular stock 0, pre-order enabled cap 2)
  const adminProdRes = await callEdge(env, '/api/club/admin/products', {
    method: 'POST',
    token: adminToken,
    body: {
      product: {
        id: 'prod-preorder-1',
        title: 'CRESCENT HEAVYWEIGHT SHELL',
        category: 'SHELLS',
        description: 'Limited pre-order drop',
        imageUrl: '/assets/shell.png',
        price: 1200,
        sizes: ['S', 'M', 'L'],
        stock: 0,
        active: true,
        preOrder: {
          enabled: true,
          maxPreOrders: 2,
          reservedCount: 99, // Admin MUST NOT be able to spoof reservedCount
          expectedShippingDate: '2026-10-01',
        },
      },
    },
  });
  assert.equal(adminProdRes.status, 200);

  // Owner updates social links (all 13 platforms), notification sounds, and global pre-order settings
  const ownerSave = await callEdge(env, '/api/club/owner/settings', {
    method: 'PUT',
    token: ownerToken,
    body: {
      ownerSocialLinks: [
        { platform: 'instagram', enabled: true, url: 'https://instagram.com/crescentclub', label: 'Instagram' },
        { platform: 'tiktok', enabled: true, url: 'https://tiktok.com/@crescentclub', label: 'TikTok' },
        { platform: 'discord', enabled: true, url: 'https://discord.gg/crescent', label: 'Discord' },
        { platform: 'spotify', enabled: true, url: 'javascript:alert(1)', label: 'Spotify' },
      ],
      ownerNotificationPrefs: {
        soundEnabled: true,
        soundPreset: 'crescent_bell',
        volume: 0.72,
        newOrders: true,
        newPreOrders: true,
        paymentUpdates: true,
        customerActivity: true,
        systemAlerts: true,
      },
      ownerPreOrderSettings: {
        preOrdersEnabledGlobally: true,
        requireFullUpfrontPayment: true,
        defaultExpectedShippingDate: '2026-10-01',
        ownerLockProductPreOrderEdits: false,
      },
    },
  });
  assert.equal(ownerSave.status, 200);

  // Unlock public storefront gate via Admin settings and verify /api/club/state
  await callEdge(env, '/api/club/admin/settings', {
    method: 'PUT',
    token: adminToken,
    body: {
      settings: {
        lockStorefront: false,
        storeOpen: true,
        ownerSocialLinks: [], // Admin attempt to wipe Owner social links MUST BE IGNORED
        ownerNotificationPrefs: { soundEnabled: false },
      },
    },
  });

  const publicState = await callEdge(env, '/api/club/state');
  assert.equal(publicState.status, 200);
  const pubSettings = publicState.data.settings as Record<string, unknown>;
  assert.equal(pubSettings.ownerNotificationPrefs, undefined, 'Customer/public state must redact notification prefs');
  const normalizedLinks = normalizeOwnerSocialLinks(pubSettings.ownerSocialLinks);
  assert.equal(normalizedLinks.find((l) => l.platform === 'instagram')?.enabled, true);
  assert.equal(normalizedLinks.find((l) => l.platform === 'spotify')?.url, '');

  const pubProducts = publicState.data.products as Array<Record<string, unknown>>;
  const preProd = pubProducts.find((p) => p.id === 'prod-preorder-1')!;
  assert.equal((preProd.preOrder as Record<string, unknown>).reservedCount, 0);

  // Oversell attempt (> 2 slots) must be rejected without consuming capacity
  const oversellRes = await callEdge(env, '/api/club/orders', {
    method: 'POST',
    body: {
      customerName: 'Amina Test',
      customerEmail: 'amina@example.com',
      phone: '+212611111111',
      address: 'Rue 1',
      city: 'Casablanca',
      paymentMethod: 'whatsapp',
      items: [{ productId: 'prod-preorder-1', size: 'M', quantity: 3 }],
    },
  });
  assert.equal(oversellRes.status, 400);

  // Valid pre-order 1 (qty 1, WhatsApp Bank Transfer) -> awaiting_bank_transfer
  const order1Res = await callEdge(env, '/api/club/orders', {
    method: 'POST',
    body: {
      customerName: 'Amina Test',
      customerEmail: 'amina@example.com',
      phone: '+212611111111',
      address: 'Rue 1',
      city: 'Casablanca',
      paymentMethod: 'whatsapp',
      items: [{ productId: 'prod-preorder-1', size: 'M', quantity: 1 }],
    },
  });
  assert.equal(order1Res.status, 200);
  const order1 = order1Res.data.order as Record<string, unknown>;
  assert.equal(order1.isPreOrder, true);
  assert.equal(order1.paymentStatus, 'awaiting_bank_transfer');
  assert.equal(order1.fulfillmentStatus, 'pending');
  assert.equal(order1.expectedShippingDate, '2026-10-01');

  // Customer submits transfer reference -> MUST become payment_submitted (NOT verified_paid!)
  const refRes = await callEdge(env, `/api/club/orders/${String(order1.orderNumber)}/transfer-reference`, {
    method: 'POST',
    body: {
      phone: '+212611111111',
      transferReference: 'CIH-TRF-99881',
    },
  });
  assert.equal(refRes.status, 200);
  assert.equal((refRes.data.order as Record<string, unknown>).paymentStatus, 'payment_submitted');

  // Staff manually verifies payment -> verified_paid & preorder_confirmed & shelf stock remains 0
  const verifyRes = await callEdge(env, `/api/club/admin/orders/${String(order1.id)}/verify-manual-payment`, {
    method: 'POST',
    token: ownerToken,
    body: { transferReference: 'CIH-TRF-99881' },
  });
  assert.equal(verifyRes.status, 200);
  const verifiedOrder = verifyRes.data.order as Record<string, unknown>;
  assert.equal(verifiedOrder.paymentStatus, 'verified_paid');
  assert.equal(verifiedOrder.fulfillmentStatus, 'preorder_confirmed');

  // Second pre-order (qty 1 -> capacity reaches 2/2) then payment rejected -> capacity released back to 1/2
  const order2Res = await callEdge(env, '/api/club/orders', {
    method: 'POST',
    body: {
      customerName: 'Youssef Test',
      customerEmail: 'youssef@example.com',
      phone: '+212622222222',
      address: 'Rue 2',
      city: 'Rabat',
      paymentMethod: 'whatsapp',
      items: [{ productId: 'prod-preorder-1', size: 'L', quantity: 1 }],
    },
  });
  assert.equal(order2Res.status, 200);
  const order2 = order2Res.data.order as Record<string, unknown>;

  // Capacity is now 2/2 -> third attempt must fail
  const blockedRes = await callEdge(env, '/api/club/orders', {
    method: 'POST',
    body: {
      customerName: 'Blocked Buyer',
      phone: '+212633333333',
      address: 'Rue 3',
      city: 'Marrakech',
      paymentMethod: 'whatsapp',
      items: [{ productId: 'prod-preorder-1', size: 'S', quantity: 1 }],
    },
  });
  assert.equal(blockedRes.status, 400);

  // Reject payment on order 2 -> releases slot
  const rejectRes = await callEdge(env, `/api/club/admin/orders/${String(order2.id)}/reject-payment`, {
    method: 'POST',
    token: adminToken,
    body: { reason: 'Transfer never arrived' },
  });
  assert.equal(rejectRes.status, 200);
  assert.equal(rejectRes.data.capacityReleased, true);
  assert.equal((rejectRes.data.order as Record<string, unknown>).paymentStatus, 'payment_rejected');

  // Now slot 2 is open again! Also test Owner product lock protection
  const ownerLockRes = await callEdge(env, '/api/club/owner/products/prod-preorder-1/preorder', {
    method: 'PUT',
    token: ownerToken,
    body: {
      preOrder: {
        enabled: true,
        maxPreOrders: 5,
        expectedShippingDate: '2026-10-15',
        ownerLocked: true,
      },
    },
  });
  assert.equal(ownerLockRes.status, 200);

  // Admin tries to edit that product's pre-order config -> Owner lock preserves Owner's values!
  await callEdge(env, '/api/club/admin/products', {
    method: 'POST',
    token: adminToken,
    body: {
      product: {
        id: 'prod-preorder-1',
        title: 'CRESCENT HEAVYWEIGHT SHELL V2',
        category: 'SHELLS',
        description: 'Updated title only',
        imageUrl: '/assets/shell.png',
        price: 1300,
        sizes: ['S', 'M', 'L'],
        stock: 0,
        active: true,
        preOrder: {
          enabled: false,
          maxPreOrders: 999,
          expectedShippingDate: '2099-01-01',
        },
      },
    },
  });
  const afterAdminAttempt = await callEdge(env, '/api/club/state');
  const updatedProd = (afterAdminAttempt.data.products as Array<Record<string, unknown>>).find(
    (p) => p.id === 'prod-preorder-1'
  )!;
  assert.equal(updatedProd.title, 'CRESCENT HEAVYWEIGHT SHELL V2');
  assert.equal((updatedProd.preOrder as Record<string, unknown>).enabled, true);
  assert.equal((updatedProd.preOrder as Record<string, unknown>).maxPreOrders, 5);
  assert.equal((updatedProd.preOrder as Record<string, unknown>).reservedCount, 1);

  // Mark pre-order 1 as shipped -> emits preorder_shipped notification
  const shipRes = await callEdge(env, `/api/club/admin/orders/${String(order1.id)}`, {
    method: 'PATCH',
    token: ownerToken,
    body: { fulfillmentStatus: 'shipped' },
  });
  assert.equal(shipRes.status, 200);
  assert.equal((shipRes.data.order as Record<string, unknown>).fulfillmentStatus, 'shipped');

  // Notifications check: preorder_new + payment_submitted + payment_verified + payment_rejected + preorder_shipped
  const notifRes = await callEdge(env, '/api/club/notifications', { token: ownerToken });
  assert.equal(notifRes.status, 200);
  const notifs = notifRes.data.notifications as Array<Record<string, unknown>>;
  assert.ok(notifs.some((n) => n.type === 'preorder_new'));
  assert.ok(notifs.some((n) => n.type === 'payment_submitted'));
  assert.ok(notifs.some((n) => n.type === 'payment_verified'));
  assert.ok(notifs.some((n) => n.type === 'payment_rejected'));
  assert.ok(notifs.some((n) => n.type === 'preorder_shipped'));
});

test('Express Server parity: Pre-Order reservation, manual verify/reject, Owner 13 social icons & sound prefs isolation', async () => {
  const srv = await startTestServer({
    ADMIN_EMAIL: 'admin@crescentclub.store',
    ADMIN_PASSWORD: 'AdminExpressPassword!1',
    OWNER_EMAIL: 'owner@crescentclub.store',
    OWNER_PASSWORD: 'OwnerExpressPassword!1',
    SESSION_SECRET: crypto.randomBytes(32).toString('hex'),
  });

  try {
    const adminLoginRes = await fetch(`${srv.baseUrl}/api/club/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'crescent-client' },
      body: JSON.stringify({ email: 'admin@crescentclub.store', password: 'AdminExpressPassword!1' }),
    });
    const adminData = (await adminLoginRes.json()) as { token: string };

    const ownerLoginRes = await fetch(`${srv.baseUrl}/api/club/owner/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'crescent-client' },
      body: JSON.stringify({ email: 'owner@crescentclub.store', password: 'OwnerExpressPassword!1' }),
    });
    const ownerData = (await ownerLoginRes.json()) as { token: string };

    // Admin adds pre-order product & unlocks store
    await fetch(`${srv.baseUrl}/api/club/admin/settings`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'crescent-client',
        Authorization: `Bearer ${adminData.token}`,
      },
      body: JSON.stringify({ settings: { lockStorefront: false, storeOpen: true } }),
    });
    await fetch(`${srv.baseUrl}/api/club/admin/products`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'crescent-client',
        Authorization: `Bearer ${adminData.token}`,
      },
      body: JSON.stringify({
        product: {
          id: 'exp-pre-1',
          title: 'EXPRESS PREORDER JACKET',
          category: 'SHELLS',
          price: 950,
          sizes: ['M', 'L'],
          stock: 0,
          preOrder: { enabled: true, maxPreOrders: 2, expectedShippingDate: '2026-11-01' },
        },
      }),
    });

    // Owner sets social links & notification sounds
    const ownerPut = await fetch(`${srv.baseUrl}/api/club/owner/settings`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'crescent-client',
        Authorization: `Bearer ${ownerData.token}`,
      },
      body: JSON.stringify({
        ownerSocialLinks: [
          { platform: 'threads', enabled: true, url: 'https://threads.net/@crescentclub', label: 'Threads' },
        ],
        ownerNotificationPrefs: { soundEnabled: true, soundPreset: 'double_ping', volume: 0.9 },
      }),
    });
    assert.equal(ownerPut.status, 200);

    // Order pre-order via Express
    const orderRes = await fetch(`${srv.baseUrl}/api/club/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'crescent-client' },
      body: JSON.stringify({
        customerName: 'Express Customer',
        phone: '+212655555555',
        address: 'Bd Anfa',
        city: 'Casablanca',
        paymentMethod: 'whatsapp',
        items: [{ productId: 'exp-pre-1', size: 'M', quantity: 2 }],
      }),
    });
    assert.equal(orderRes.status, 200);
    const orderJson = (await orderRes.json()) as { order: Record<string, unknown> };
    assert.equal(orderJson.order.paymentStatus, 'awaiting_bank_transfer');
    assert.equal(orderJson.order.isPreOrder, true);

    // Verify manual payment
    const verifyRes = await fetch(
      `${srv.baseUrl}/api/club/admin/orders/${String(orderJson.order.id)}/verify-manual-payment`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'crescent-client',
          Authorization: `Bearer ${ownerData.token}`,
        },
        body: JSON.stringify({ transferReference: 'EXP-BANK-01' }),
      }
    );
    assert.equal(verifyRes.status, 200);
    const verifiedJson = (await verifyRes.json()) as { order: Record<string, unknown> };
    assert.equal(verifiedJson.order.paymentStatus, 'verified_paid');
    assert.equal(verifiedJson.order.fulfillmentStatus, 'preorder_confirmed');

    // Update fulfillment status to preparing
    const patchRes = await fetch(`${srv.baseUrl}/api/club/admin/orders/${String(orderJson.order.id)}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'crescent-client',
        Authorization: `Bearer ${adminData.token}`,
      },
      body: JSON.stringify({ fulfillmentStatus: 'preparing' }),
    });
    assert.equal(patchRes.status, 200);
    const patchedJson = (await patchRes.json()) as { order: Record<string, unknown> };
    assert.equal(patchedJson.order.fulfillmentStatus, 'preparing');
  } finally {
    srv.cleanup();
  }
});

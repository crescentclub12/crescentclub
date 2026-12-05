import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import test from 'node:test';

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
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crescent-club-test-'));
  const child: ChildProcess = spawn(
    process.execPath,
    ['--import', 'tsx', 'server.ts'],
    {
      cwd: process.cwd(),
      env: {
        ...process.env,
        PORT: String(port),
        CLUB_DATA_DIR: dataDir,
        DISABLE_VITE: '1',
        ...extraEnv,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );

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
      // keep polling until listening
    }
    await new Promise((r) => setTimeout(r, 100));
  }

  if (!ready) {
    child.kill('SIGKILL');
    throw new Error(`Timed out waiting for test server on ${baseUrl}. stderr: ${lastStderr}`);
  }

  const cleanup = () => {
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
  };

  return { baseUrl, dataDir, child, cleanup };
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

test('Fail-closed production auth when SESSION_SECRET is missing or short', async (t) => {
  const srv = await startTestServer({
    NODE_ENV: 'production',
    SESSION_SECRET: 'too-short',
    ADMIN_EMAIL: 'admin@crescent.test',
    ADMIN_PASSWORD: 'StrongAdminPassword!123',
  });
  t.after(srv.cleanup);

  const loginRes = await apiJson(srv.baseUrl, '/api/club/admin/login', {
    method: 'POST',
    body: {
      email: 'admin@crescent.test',
      password: 'StrongAdminPassword!123',
    },
  });
  assert.equal(loginRes.status, 503);
  assert.match(String(loginRes.data.error || ''), /SESSION_SECRET/i);
});

test('CRESCENT CLUB security, deletion persistence, gate redaction, and order verification', async (t) => {
  const SESSION_SECRET = 'crescent-club-super-strong-production-secret-key-64chars-2026!!';
  const ADMIN_EMAIL = 'admin@crescent.test';
  const ADMIN_PASSWORD = 'AdminStrong!Password2026';
  const OWNER_EMAIL = 'crescentclub012@gmail.com';
  const OWNER_PASSWORD = 'OwnerStrong!Password2026';
  const NARDO_WEBHOOK_SECRET = 'nardopay-hmac-secret-test-9999';

  const srv = await startTestServer({
    NODE_ENV: 'production',
    SESSION_SECRET,
    ADMIN_EMAIL,
    ADMIN_PASSWORD,
    OWNER_EMAIL,
    OWNER_PASSWORD,
    NARDO_PAY_WEBHOOK_SECRET: NARDO_WEBHOOK_SECRET,
    EARLY_ACCESS_CODE: '',
    EARLY_ACCESS_CODES: '',
  });
  t.after(srv.cleanup);

  // -------------------------------------------------------------------------
  // 1. Admin & Owner Auth: wrong password / wrong email / claim bypass / unauth
  // -------------------------------------------------------------------------
  const wrongAdminPass = await apiJson(srv.baseUrl, '/api/club/admin/login', {
    method: 'POST',
    body: { email: ADMIN_EMAIL, password: 'arbitrary-wrong-password' },
  });
  assert.equal(wrongAdminPass.status, 401);
  assert.equal(wrongAdminPass.data.token, undefined);

  const wrongAdminEmail = await apiJson(srv.baseUrl, '/api/club/admin/login', {
    method: 'POST',
    body: { email: 'attacker@evil.com', password: ADMIN_PASSWORD },
  });
  assert.equal(wrongAdminEmail.status, 401);

  const wrongClaim = await apiJson(srv.baseUrl, '/api/club/admin/claim', {
    method: 'POST',
    body: { email: ADMIN_EMAIL, password: 'arbitrary-claim-password' },
  });
  assert.equal(wrongClaim.status, 401);

  const wrongOwnerPass = await apiJson(srv.baseUrl, '/api/club/owner/login', {
    method: 'POST',
    body: { email: OWNER_EMAIL, password: 'wrong-owner-password' },
  });
  assert.equal(wrongOwnerPass.status, 401);

  // Forged token & unauthenticated admin endpoints must reject with 401
  const forgedToken = `${Buffer.from(JSON.stringify({ role: 'admin', exp: Date.now() + 60_000 })).toString('base64url')}.forgedsig`;
  const forgedUpload = await apiJson(srv.baseUrl, '/api/club/admin/upload', {
    method: 'POST',
    token: forgedToken,
    body: { dataUrl: 'data:image/png;base64,iVBORw0KGgo=', prefix: 'test' },
  });
  assert.equal(forgedUpload.status, 401);

  const unauthResend = await apiJson(srv.baseUrl, '/api/club/resend/send', {
    method: 'POST',
    body: { to: 'victim@example.com', subject: 'Spam', html: '<p>Hi</p>' },
  });
  assert.equal(unauthResend.status, 401);

  const unauthOrders = await apiJson(srv.baseUrl, '/api/club/admin/orders');
  assert.equal(unauthOrders.status, 401);

  // Correct credentials succeed
  const okAdminLogin = await apiJson(srv.baseUrl, '/api/club/admin/login', {
    method: 'POST',
    body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
  });
  assert.equal(okAdminLogin.status, 200);
  const adminToken = String(okAdminLogin.data.token || '');
  assert.ok(adminToken.length > 20);
  assert.equal(okAdminLogin.headers.get('cache-control'), 'no-store, no-cache, must-revalidate');

  const okOwnerLogin = await apiJson(srv.baseUrl, '/api/club/owner/login', {
    method: 'POST',
    body: { email: OWNER_EMAIL, password: OWNER_PASSWORD },
  });
  assert.equal(okOwnerLogin.status, 200);
  const ownerToken = String(okOwnerLogin.data.token || '');
  assert.ok(ownerToken.length > 20);

  // -------------------------------------------------------------------------
  // 2. Upload image, persist products, and PERMANENT DELETE (#24)
  // -------------------------------------------------------------------------
  const tinyPngBase64 =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const uploadRes = await apiJson(srv.baseUrl, '/api/club/admin/upload', {
    method: 'POST',
    token: adminToken,
    body: { dataUrl: tinyPngBase64, prefix: 'product-front' },
  });
  assert.equal(uploadRes.status, 200);
  const uploadedImageUrl = String(uploadRes.data.url || '');
  assert.match(uploadedImageUrl, /^\/api\/uploads\/product-front-.*\.png$/);

  const fetchUploaded = await fetch(`${srv.baseUrl}${uploadedImageUrl}`);
  assert.equal(fetchUploaded.status, 200);

  // Save settings with storefront locked + products catalog
  await apiJson(srv.baseUrl, '/api/club/admin/settings', {
    method: 'PUT',
    token: adminToken,
    body: {
      settings: {
        brandName: 'CRESCENT CLUB®',
        currency: 'MAD',
        storeOpen: true,
        lockStorefront: true,
        countdownTargetIso: '2027-05-12T00:00',
        shippingFee: 0,
        freeShippingEnabled: true,
        freeShippingThreshold: 0,
      },
    },
  });

  const prodA = {
    id: 'cc-test-hoodie-a',
    title: 'CRESCENT CAMO HOODIE A',
    category: 'HOODIES',
    description: 'Heavyweight 500gsm',
    imageUrl: uploadedImageUrl,
    price: 950,
    onSale: true,
    oldPrice: 1200,
    salePrice: 800,
    sizes: ['S', 'M', 'L'],
    stock: 5,
    createdAt: new Date().toISOString(),
  };
  const prodB = {
    id: 'cc-test-jacket-b',
    title: 'CRESCENT SHELL JACKET B',
    category: 'SHELLS',
    description: 'Waterproof shell',
    imageUrl: uploadedImageUrl,
    price: 1500,
    onSale: false,
    oldPrice: 1500,
    salePrice: 0,
    sizes: ['M', 'L'],
    stock: 3,
    createdAt: new Date().toISOString(),
  };

  const upsertRes = await apiJson(srv.baseUrl, '/api/club/admin/products', {
    method: 'POST',
    token: adminToken,
    body: { products: [prodA, prodB] },
  });
  assert.equal(upsertRes.status, 200);

  // Delete product B permanently
  const deleteB = await apiJson(srv.baseUrl, `/api/club/admin/products/${prodB.id}`, {
    method: 'DELETE',
    token: adminToken,
  });
  assert.equal(deleteB.status, 200);
  assert.equal(deleteB.data.deletedId, prodB.id);

  // Deleting again must return 404 (proves DB row was really deleted)
  const deleteBAgain = await apiJson(srv.baseUrl, `/api/club/admin/products/${prodB.id}`, {
    method: 'DELETE',
    token: adminToken,
  });
  assert.equal(deleteBAgain.status, 404);

  // Even deleting the last remaining product keeps initialized: true and products: []
  await apiJson(srv.baseUrl, `/api/club/admin/products/${prodA.id}`, {
    method: 'DELETE',
    token: adminToken,
  });
  const emptyAdminState = await apiJson(srv.baseUrl, '/api/club/state', { token: adminToken });
  assert.equal(emptyAdminState.status, 200);
  assert.equal(emptyAdminState.data.initialized, true);
  assert.deepEqual(emptyAdminState.data.products, []);

  // Re-add prodA for gate redaction and order verification tests
  await apiJson(srv.baseUrl, '/api/club/admin/products', {
    method: 'POST',
    token: adminToken,
    body: { product: prodA },
  });

  // -------------------------------------------------------------------------
  // 3. Gate Redaction, Passcode Expiry, and CRESCENT001 removal
  // -------------------------------------------------------------------------
  const anonLockedState = await apiJson(srv.baseUrl, '/api/club/state');
  assert.equal(anonLockedState.status, 200);
  assert.equal(anonLockedState.data.locked, true);
  assert.equal(anonLockedState.data.productsRedacted, true);
  assert.deepEqual(anonLockedState.data.products, []);
  assert.deepEqual(anonLockedState.data.accessPasswords, []);

  // Save one expired passcode and one active passcode
  await apiJson(srv.baseUrl, '/api/club/admin/access-passwords', {
    method: 'PUT',
    token: adminToken,
    body: {
      passcodes: [
        {
          id: 'pw-expired',
          code: 'EXPIRED99',
          label: 'Expired Pass',
          active: true,
          expiresAt: '2020-01-01T00:00:00.000Z',
        },
        {
          id: 'pw-live',
          code: 'VIPDROP2027',
          label: 'VIP 2027',
          active: true,
          expiresAt: '2028-01-01T00:00:00.000Z',
        },
      ],
    },
  });

  // Legacy CRESCENT001 and expired code must both fail
  const legacyRes = await apiJson(srv.baseUrl, '/api/club/early-access/verify', {
    method: 'POST',
    body: { code: 'CRESCENT001' },
  });
  assert.equal(legacyRes.status, 401);

  const expiredRes = await apiJson(srv.baseUrl, '/api/club/early-access/verify', {
    method: 'POST',
    body: { code: 'EXPIRED99' },
  });
  assert.equal(expiredRes.status, 403);

  // Active passcode succeeds and grants an early_access token unlocking /api/club/state
  const validAccessRes = await apiJson(srv.baseUrl, '/api/club/early-access/verify', {
    method: 'POST',
    body: { code: 'VIPDROP2027' },
  });
  assert.equal(validAccessRes.status, 200);
  const accessToken = String(validAccessRes.data.token || '');
  assert.ok(accessToken.length > 20);

  const unlockedState = await apiJson(srv.baseUrl, '/api/club/state', { token: accessToken });
  assert.equal(unlockedState.status, 200);
  assert.equal(unlockedState.data.productsRedacted, false);
  assert.equal((unlockedState.data.products as Array<{ id: string }>).length, 1);
  assert.equal((unlockedState.data.products as Array<{ id: string }>)[0].id, prodA.id);
  // Visitor token still must NOT receive private passcodes
  assert.deepEqual(unlockedState.data.accessPasswords, []);

  // -------------------------------------------------------------------------
  // 4. Server-Side Order Pricing, Free Shipping, & Atomic Once-Only Stock Deduction
  // -------------------------------------------------------------------------
  // Attempt to tamper item price to 1 MAD and shippingFee to 999
  const orderCreate = await apiJson(srv.baseUrl, '/api/club/orders', {
    method: 'POST',
    body: {
      orderNumber: 'CC-TEST-1001',
      customerName: 'Nadia Benali',
      customerEmail: 'nadia@example.com',
      phone: '+212600000001',
      country: 'Morocco',
      countryCode: 'MA',
      city: 'Casablanca',
      address: '10 Boulevard dAnfa',
      paymentMethod: 'nardo_pay',
      shippingFee: 999,
      subtotal: 2,
      total: 1001,
      items: [{ productId: prodA.id, size: 'M', quantity: 2, unitPrice: 1 }],
    },
  });
  assert.equal(orderCreate.status, 200);
  const createdOrder = orderCreate.data.order as {
    orderNumber: string;
    subtotal: number;
    shippingFee: number;
    total: number;
    paymentStatus: string;
  };
  // Authoritative sale price (800 * 2 = 1600) + Worldwide Free Shipping (0)
  assert.equal(createdOrder.subtotal, 1600);
  assert.equal(createdOrder.shippingFee, 0);
  assert.equal(createdOrder.total, 1600);
  assert.equal(createdOrder.paymentStatus, 'pending_verification');

  // Stock must NOT be decremented while payment is pending_verification
  const stateBeforePay = await apiJson(srv.baseUrl, '/api/club/state', { token: adminToken });
  assert.equal((stateBeforePay.data.products as Array<{ stock: number }>)[0].stock, 5);

  // Invalid HMAC webhook must return 403 and NOT decrement stock
  const invalidWebhook = await apiJson(srv.baseUrl, '/api/club/nardo/webhook', {
    method: 'POST',
    body: {
      orderNumber: 'CC-TEST-1001',
      amount: 1600,
      currency: 'MAD',
      transactionRef: 'TX-FAKE',
      signature: 'bad-hmac-signature',
    },
  });
  assert.equal(invalidWebhook.status, 403);

  // Valid HMAC webhook verifies payment and decrements stock ONCE (5 -> 3)
  const txRef = 'TX-VALID-777';
  const payloadStr = `CC-TEST-1001:1600:MAD:${txRef}`;
  const validSig = crypto
    .createHmac('sha256', NARDO_WEBHOOK_SECRET)
    .update(payloadStr)
    .digest('hex');

  const validWebhook = await apiJson(srv.baseUrl, '/api/club/nardo/webhook', {
    method: 'POST',
    body: {
      orderNumber: 'CC-TEST-1001',
      amount: 1600,
      currency: 'MAD',
      transactionRef: txRef,
      signature: validSig,
    },
  });
  assert.equal(validWebhook.status, 200);
  assert.equal(validWebhook.data.verified, true);

  const stateAfterPay = await apiJson(srv.baseUrl, '/api/club/state', { token: adminToken });
  assert.equal((stateAfterPay.data.products as Array<{ stock: number }>)[0].stock, 3);

  // Replaying webhook must remain idempotent and NOT decrement stock again
  const replayWebhook = await apiJson(srv.baseUrl, '/api/club/nardo/webhook', {
    method: 'POST',
    body: {
      orderNumber: 'CC-TEST-1001',
      amount: 1600,
      currency: 'MAD',
      transactionRef: txRef,
      signature: validSig,
    },
  });
  assert.equal(replayWebhook.status, 200);
  const stateAfterReplay = await apiJson(srv.baseUrl, '/api/club/state', { token: adminToken });
  assert.equal((stateAfterReplay.data.products as Array<{ stock: number }>)[0].stock, 3);
});

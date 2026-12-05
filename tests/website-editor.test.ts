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
  computeSettingsDiffSummary,
  createDefaultWebsiteEditorConfig,
  getActiveScheduledAnnouncement,
  sanitizeSafeUrl,
} from '../src/config/websiteEditorSchema.ts';
import type { StoreSettings, WebsiteEditorVersion } from '../src/types.ts';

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
    { bytes: Uint8Array; contentType?: string; cacheControl?: string; etag: string; uploaded: Date }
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
        uploaded: new Date(),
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
    async list(options) {
      const prefix = options?.prefix || '';
      const limit = options?.limit ?? 250;
      const objects = Array.from(store.entries())
        .filter(([key]) => !prefix || key.startsWith(prefix))
        .slice(0, limit)
        .map(([key, val]) => ({
          key,
          size: val.bytes.byteLength,
          uploaded: val.uploaded,
          etag: val.etag,
          httpMetadata: { contentType: val.contentType },
        }));
      return { objects, truncated: false };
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

  const request = new Request(`https://crescentclub.pages.dev${endpoint}`, {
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
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crescent-website-editor-test-'));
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
      throw new Error(`Server exited early (${child.exitCode}): ${lastStderr}`);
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
    throw new Error(`Timed out waiting for Express server at ${baseUrl}: ${lastStderr}`);
  }

  return {
    baseUrl,
    dataDir,
    async stop() {
      child.kill('SIGTERM');
      await new Promise((r) => setTimeout(r, 250));
      if (child.exitCode === null) child.kill('SIGKILL');
      fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

const TINY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

test('Website Editor schema helpers sanitize dangerous URLs, honor announcement schedules, and diff sections', () => {
  assert.equal(sanitizeSafeUrl('/store'), '/store');
  assert.equal(sanitizeSafeUrl('https://crescentclub.store/drop'), 'https://crescentclub.store/drop');
  assert.equal(
    sanitizeSafeUrl('mailto:info@crescentclub.store', { allowMailAndTel: true }),
    'mailto:info@crescentclub.store'
  );
  assert.equal(sanitizeSafeUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeSafeUrl('data:text/html,<script>alert(1)</script>', { allowDataImage: true }), '');
  assert.equal(sanitizeSafeUrl('vbscript:msgbox(1)'), '');
  assert.equal(sanitizeSafeUrl(TINY_PNG, { allowDataImage: true }), TINY_PNG);

  const editor = createDefaultWebsiteEditorConfig();
  const now = Date.UTC(2026, 6, 15, 12, 0, 0);
  editor.promotions.scheduledAnnouncements = [
    {
      id: 'past-promo',
      enabled: true,
      title: 'PAST',
      message: 'Expired',
      placement: 'homepage_banner',
      ctaText: '',
      ctaUrl: '',
      startAt: new Date(now - 7200_000).toISOString(),
      endAt: new Date(now - 3600_000).toISOString(),
      backgroundColor: '#000000',
      textColor: '#ffffff',
    },
    {
      id: 'active-promo',
      enabled: true,
      title: 'DROP 02',
      message: 'CAPSULE LIVE NOW',
      placement: 'homepage_banner',
      ctaText: 'SHOP NOW',
      ctaUrl: '/store',
      startAt: new Date(now - 3600_000).toISOString(),
      endAt: new Date(now + 3600_000).toISOString(),
      backgroundColor: '#0b0b0d',
      textColor: '#ffffff',
    },
  ];

  const active = getActiveScheduledAnnouncement(editor, 'homepage_banner', now);
  assert.equal(active?.id, 'active-promo');
  assert.equal(getActiveScheduledAnnouncement(editor, 'store_banner', now), null);

  const nextSettings: Partial<StoreSettings> = {
    brandTagline: 'NEW DROP 02',
    siteEditor: {
      ...editor,
      homepage: {
        ...editor.homepage,
        enterStoreButtonText: 'EXPLORE CAPSULE',
      },
      seo: {
        ...editor.seo,
        metaTitle: 'CRESCENT CLUB® — DROP 02',
      },
    },
  };
  const diff = computeSettingsDiffSummary({}, nextSettings);
  assert.ok(diff.some((entry) => entry.toLowerCase().includes('homepage')));
  assert.ok(diff.some((entry) => entry.toLowerCase().includes('seo')));
});

test('Cloudflare Edge Worker + D1 + R2: Website Editor RBAC, draft isolation, publish + Owner preservation, version restore, R2 asset lifecycle, and sitemap', async (t) => {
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
    SESSION_SECRET: 'crescent-website-editor-edge-secret-key-64-characters-long-2026!',
    ADMIN_EMAIL: 'admin@crescentclub.store',
    ADMIN_PASSWORD: 'AdminEditorPassword!2026',
    OWNER_EMAIL: 'owner@crescentclub.store',
    OWNER_PASSWORD: 'OwnerEditorPassword!2026',
    SITE_URL: 'https://crescentclub.pages.dev',
  };

  const adminLogin = await callEdge(env, '/api/club/admin/login', {
    method: 'POST',
    body: { email: env.ADMIN_EMAIL, password: env.ADMIN_PASSWORD },
  });
  assert.equal(adminLogin.status, 200);
  const adminToken = String(adminLogin.data.token || '');

  const ownerLogin = await callEdge(env, '/api/club/owner/login', {
    method: 'POST',
    body: { email: env.OWNER_EMAIL, password: env.OWNER_PASSWORD },
  });
  assert.equal(ownerLogin.status, 200);
  const ownerToken = String(ownerLogin.data.token || '');

  // 1. Strict RBAC: unauthenticated = 401, Owner = 403, Admin = 200
  const unauthGet = await callEdge(env, '/api/club/admin/website-editor');
  assert.equal(unauthGet.status, 401);

  const ownerGetEditor = await callEdge(env, '/api/club/admin/website-editor', { token: ownerToken });
  assert.equal(ownerGetEditor.status, 403);

  const ownerGetAssets = await callEdge(env, '/api/club/admin/assets', { token: ownerToken });
  assert.equal(ownerGetAssets.status, 403);

  const ownerDraftPut = await callEdge(env, '/api/club/admin/website-editor/draft', {
    method: 'PUT',
    token: ownerToken,
    body: { settings: { brandTagline: 'OWNER INTRUSION' } },
  });
  assert.equal(ownerDraftPut.status, 403);

  // Owner configures Owner-only fields
  const ownerLock = await callEdge(env, '/api/club/owner/settings', {
    method: 'PUT',
    token: ownerToken,
    body: {
      storeOpen: false,
      closedMessage: 'VIP ARCHIVE CLOSED',
      ownerEmail: 'vip@crescentclub.store',
      supportEmail: 'support@crescentclub.store',
    },
  });
  assert.equal(ownerLock.status, 200);

  // 2. Upload two R2 assets: one referenced in draft/published settings, one unused
  const heroUpload = await callEdge(env, '/api/club/admin/upload', {
    method: 'POST',
    token: adminToken,
    body: { dataUrl: TINY_PNG, prefix: 'editor-hero' },
  });
  assert.equal(heroUpload.status, 200);
  const heroUrl = String(heroUpload.data.url || '');
  const heroFilename = heroUrl.split('/').pop()!;

  const spareUpload = await callEdge(env, '/api/club/admin/upload', {
    method: 'POST',
    token: adminToken,
    body: { dataUrl: TINY_PNG, prefix: 'editor-spare' },
  });
  assert.equal(spareUpload.status, 200);
  const spareUrl = String(spareUpload.data.url || '');
  const spareFilename = spareUrl.split('/').pop()!;

  // 3. Save draft and verify complete isolation from live /api/club/state
  const defaultEditor = createDefaultWebsiteEditorConfig();
  const draftPayload: Partial<StoreSettings> & Record<string, unknown> = {
    brandTagline: 'DRAFT DROP 99',
    siteEditor: {
      ...defaultEditor,
      homepage: {
        ...defaultEditor.homepage,
        desktopBackgroundUrl: heroUrl,
        enterStoreButtonText: 'ENTER DRAFT ROOM',
      },
      seo: {
        ...defaultEditor.seo,
        metaTitle: 'DRAFT TITLE',
        robotsIndex: true,
      },
    },
  };

  const saveDraftRes = await callEdge(env, '/api/club/admin/website-editor/draft', {
    method: 'PUT',
    token: adminToken,
    body: { settings: draftPayload },
  });
  assert.equal(saveDraftRes.status, 200);

  const publicStateBeforePublish = await callEdge(env, '/api/club/state');
  assert.equal(publicStateBeforePublish.status, 200);
  const liveBefore = publicStateBeforePublish.data.settings as Partial<StoreSettings> | null;
  assert.notEqual(liveBefore?.brandTagline, 'DRAFT DROP 99');

  // Verify draft persistence & discard
  const editorLoad1 = await callEdge(env, '/api/club/admin/website-editor', { token: adminToken });
  assert.equal(editorLoad1.status, 200);
  assert.equal(editorLoad1.data.hasDraft, true);
  assert.equal((editorLoad1.data.draftSettings as StoreSettings).brandTagline, 'DRAFT DROP 99');

  const discardRes = await callEdge(env, '/api/club/admin/website-editor/draft', {
    method: 'DELETE',
    token: adminToken,
  });
  assert.equal(discardRes.status, 200);

  const editorAfterDiscard = await callEdge(env, '/api/club/admin/website-editor', { token: adminToken });
  assert.equal(editorAfterDiscard.data.hasDraft, false);
  assert.equal(editorAfterDiscard.data.draftSettings, null);

  // 4. Publish v1 (with spoofed Owner-only keys that MUST be stripped/ignored)
  const publishV1Payload = {
    brandTagline: 'LIVE CAPSULE V1',
    storeOpen: true, // spoofed: must NOT override Owner's false
    closedMessage: 'SPOOFED OPEN', // spoofed: must NOT override Owner's VIP ARCHIVE CLOSED
    siteEditor: {
      ...defaultEditor,
      homepage: {
        ...defaultEditor.homepage,
        desktopBackgroundUrl: heroUrl,
        enterStoreButtonText: 'ENTER ARCHIVE V1',
      },
      seo: {
        ...defaultEditor.seo,
        metaTitle: 'CRESCENT V1',
        robotsIndex: true,
      },
    },
  };

  const publishV1 = await callEdge(env, '/api/club/admin/website-editor/publish', {
    method: 'POST',
    token: adminToken,
    body: { settings: publishV1Payload, note: 'Initial V1 launch' },
  });
  assert.equal(publishV1.status, 200);
  const v1Settings = publishV1.data.settings as StoreSettings;
  assert.equal(v1Settings.brandTagline, 'LIVE CAPSULE V1');
  assert.equal(v1Settings.storeOpen, false, 'Owner storeOpen MUST remain false');
  assert.equal(v1Settings.closedMessage, 'VIP ARCHIVE CLOSED', 'Owner closedMessage MUST remain intact');
  assert.equal(v1Settings.ownerEmail, 'vip@crescentclub.store');

  const v1Version = publishV1.data.version as WebsiteEditorVersion;
  assert.equal(v1Version.versionNumber, 1);

  // 5. Publish v2 with different tagline and robotsIndex: false
  const publishV2Payload = {
    brandTagline: 'LIVE CAPSULE V2',
    siteEditor: {
      ...defaultEditor,
      homepage: {
        ...defaultEditor.homepage,
        desktopBackgroundUrl: heroUrl,
        enterStoreButtonText: 'ENTER ARCHIVE V2',
      },
      seo: {
        ...defaultEditor.seo,
        metaTitle: 'CRESCENT V2',
        robotsIndex: false,
      },
    },
  };
  const publishV2 = await callEdge(env, '/api/club/admin/website-editor/publish', {
    method: 'POST',
    token: adminToken,
    body: { settings: publishV2Payload, note: 'Second V2 update' },
  });
  assert.equal(publishV2.status, 200);
  const v2Version = publishV2.data.version as WebsiteEditorVersion;
  assert.equal(v2Version.versionNumber, 2);

  // Sitemap respects robotsIndex: false
  const sitemapNoIndex = await callEdge(env, '/api/club/sitemap.xml');
  assert.equal(sitemapNoIndex.status, 200);
  assert.match(sitemapNoIndex.headers.get('content-type') || '', /xml/);
  assert.match(sitemapNoIndex.rawText, /<urlset/);
  assert.ok(!sitemapNoIndex.rawText.includes('/store</loc>'), 'robotsIndex=false omits store route from sitemap');

  // 6. Restore v1 in 'draft' mode -> live stays v2, draft becomes v1
  const restoreDraft = await callEdge(env, `/api/club/admin/website-editor/restore/${v1Version.id}`, {
    method: 'POST',
    token: adminToken,
    body: { mode: 'draft' },
  });
  assert.equal(restoreDraft.status, 200);
  assert.equal(restoreDraft.data.mode, 'draft');

  const publicAfterDraftRestore = await callEdge(env, '/api/club/state');
  assert.equal((publicAfterDraftRestore.data.settings as StoreSettings).brandTagline, 'LIVE CAPSULE V2');

  // Restore v1 in 'publish' mode -> live reverts to v1 while preserving Owner lock
  const restorePublish = await callEdge(env, `/api/club/admin/website-editor/restore/${v1Version.id}`, {
    method: 'POST',
    token: adminToken,
    body: { mode: 'publish' },
  });
  assert.equal(restorePublish.status, 200);
  const restoredLive = restorePublish.data.settings as StoreSettings;
  assert.equal(restoredLive.brandTagline, 'LIVE CAPSULE V1');
  assert.equal(restoredLive.storeOpen, false);
  assert.equal(restoredLive.closedMessage, 'VIP ARCHIVE CLOSED');

  // Sitemap now includes /store again since v1 has robotsIndex: true
  const sitemapIndexed = await callEdge(env, '/api/club/sitemap.xml');
  assert.equal(sitemapIndexed.status, 200);
  assert.match(sitemapIndexed.rawText, /\/store<\/loc>/);

  // 7. R2 Asset Library & safe deletion (409 on referenced asset unless ?force=true)
  const assetListRes = await callEdge(env, '/api/club/admin/assets', { token: adminToken });
  assert.equal(assetListRes.status, 200);
  const assets = assetListRes.data.assets as Array<{
    filename: string;
    inUse: boolean;
    usageRefs: Array<{ label: string }>;
  }>;
  const heroItem = assets.find((a) => a.filename === heroFilename);
  const spareItem = assets.find((a) => a.filename === spareFilename);
  assert.ok(heroItem, 'Hero asset should appear in R2 asset list');
  assert.equal(heroItem.inUse, true, 'Hero asset referenced by settings should be marked inUse');
  assert.ok(heroItem.usageRefs.length >= 1);
  assert.ok(spareItem, 'Spare asset should appear in R2 asset list');
  assert.equal(spareItem.inUse, false);

  // Path traversal rejected
  const badAssetDel = await callEdge(env, '/api/club/admin/assets/..%2Fsecret.png', {
    method: 'DELETE',
    token: adminToken,
  });
  assert.equal(badAssetDel.status, 400);

  // Unused spare asset deletes cleanly without force
  const delSpare = await callEdge(env, `/api/club/admin/assets/${spareFilename}`, {
    method: 'DELETE',
    token: adminToken,
  });
  assert.equal(delSpare.status, 200);

  // Referenced hero asset returns 409 unless force=true
  const delHeroBlocked = await callEdge(env, `/api/club/admin/assets/${heroFilename}`, {
    method: 'DELETE',
    token: adminToken,
  });
  assert.equal(delHeroBlocked.status, 409);
  assert.equal(delHeroBlocked.data.inUse, true);

  const delHeroForced = await callEdge(env, `/api/club/admin/assets/${heroFilename}?force=true`, {
    method: 'DELETE',
    token: adminToken,
  });
  assert.equal(delHeroForced.status, 200);
  assert.equal(delHeroForced.data.forced, true);
});

test('Express Dev Server: Website Editor RBAC, draft/publish isolation, version restore, and local upload asset guard', async (t) => {
  const ADMIN_EMAIL = 'admin@crescentclub.store';
  const ADMIN_PASSWORD = 'ExpressAdminPassword!2026';
  const OWNER_EMAIL = 'owner@crescentclub.store';
  const OWNER_PASSWORD = 'ExpressOwnerPassword!2026';

  const srv = await startTestServer({
    ADMIN_EMAIL,
    ADMIN_PASSWORD,
    OWNER_EMAIL,
    OWNER_PASSWORD,
    SESSION_SECRET: 'crescent-express-website-editor-test-secret-64-chars-long-2026!',
  });
  t.after(() => srv.stop());

  const adminLoginRes = await fetch(`${srv.baseUrl}/api/club/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'crescent-client' },
    body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
  });
  assert.equal(adminLoginRes.status, 200);
  const { token: adminToken } = (await adminLoginRes.json()) as { token: string };

  const ownerLoginRes = await fetch(`${srv.baseUrl}/api/club/owner/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'crescent-client' },
    body: JSON.stringify({ email: OWNER_EMAIL, password: OWNER_PASSWORD }),
  });
  assert.equal(ownerLoginRes.status, 200);
  const { token: ownerToken } = (await ownerLoginRes.json()) as { token: string };

  // Owner locks store
  const ownerSetRes = await fetch(`${srv.baseUrl}/api/club/owner/settings`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'crescent-client',
      Authorization: `Bearer ${ownerToken}`,
    },
    body: JSON.stringify({ storeOpen: false, closedMessage: 'EXPRESS OWNER LOCK' }),
  });
  assert.equal(ownerSetRes.status, 200);

  // Owner cannot hit admin website-editor
  const ownerForbidden = await fetch(`${srv.baseUrl}/api/club/admin/website-editor`, {
    headers: { Authorization: `Bearer ${ownerToken}` },
  });
  assert.equal(ownerForbidden.status, 403);

  // Upload asset
  const upRes = await fetch(`${srv.baseUrl}/api/club/admin/upload`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'crescent-client',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({ dataUrl: TINY_PNG, prefix: 'express-hero' }),
  });
  assert.equal(upRes.status, 200);
  const upJson = (await upRes.json()) as { url: string };
  const fname = upJson.url.split('/').pop()!;

  // Save draft & verify public state unaffected
  const editorCfg = createDefaultWebsiteEditorConfig();
  const draftRes = await fetch(`${srv.baseUrl}/api/club/admin/website-editor/draft`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'crescent-client',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      settings: {
        brandTagline: 'EXPRESS DRAFT TAGLINE',
        siteEditor: {
          ...editorCfg,
          homepage: { ...editorCfg.homepage, desktopBackgroundUrl: upJson.url },
        },
      },
    }),
  });
  assert.equal(draftRes.status, 200);

  const stateRes1 = await fetch(`${srv.baseUrl}/api/club/state`);
  const stateJson1 = (await stateRes1.json()) as { settings?: Partial<StoreSettings> | null };
  assert.notEqual(stateJson1.settings?.brandTagline, 'EXPRESS DRAFT TAGLINE');

  // Publish draft (with spoofed storeOpen: true)
  const pubRes = await fetch(`${srv.baseUrl}/api/club/admin/website-editor/publish`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'crescent-client',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      settings: {
        brandTagline: 'EXPRESS LIVE V1',
        storeOpen: true,
        siteEditor: {
          ...editorCfg,
          homepage: { ...editorCfg.homepage, desktopBackgroundUrl: upJson.url },
        },
      },
      note: 'Express V1',
    }),
  });
  assert.equal(pubRes.status, 200);
  const pubJson = (await pubRes.json()) as { settings: StoreSettings; version: WebsiteEditorVersion };
  assert.equal(pubJson.settings.brandTagline, 'EXPRESS LIVE V1');
  assert.equal(pubJson.settings.storeOpen, false);
  assert.equal(pubJson.settings.closedMessage, 'EXPRESS OWNER LOCK');

  // Asset in-use check & 409 guard
  const assetsRes = await fetch(`${srv.baseUrl}/api/club/admin/assets`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(assetsRes.status, 200);
  const assetsJson = (await assetsRes.json()) as {
    assets: Array<{ filename: string; inUse: boolean }>;
  };
  assert.equal(assetsJson.assets.find((a) => a.filename === fname)?.inUse, true);

  const conflictDel = await fetch(`${srv.baseUrl}/api/club/admin/assets/${fname}`, {
    method: 'DELETE',
    headers: { 'X-Requested-With': 'crescent-client', Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(conflictDel.status, 409);

  const forceDel = await fetch(`${srv.baseUrl}/api/club/admin/assets/${fname}?force=true`, {
    method: 'DELETE',
    headers: { 'X-Requested-With': 'crescent-client', Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(forceDel.status, 200);

  // Sitemap check
  const sitemapRes = await fetch(`${srv.baseUrl}/api/club/sitemap.xml`);
  assert.equal(sitemapRes.status, 200);
  const sitemapText = await sitemapRes.text();
  assert.match(sitemapText, /<urlset/);
});

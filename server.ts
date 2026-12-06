import 'dotenv/config';
import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import path from 'path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { applyRolePwaHtmlHead, resolvePwaShellRole } from './server-html-roles.ts';
import {
  ACCESS_COOKIE,
  ADMIN_COOKIE,
  CUSTOMER_COOKIE,
  OWNER_COOKIE,
  clearAuthCookie,
  extractToken,
  getRequestedRoleHeader,
  hasConfiguredSessionSecret,
  hashPassword,
  isProductionMode,
  parseCookies,
  setAuthCookie,
  signToken,
  verifyMutationCsrf,
  verifyPassword,
  verifyToken,
} from './server/auth.ts';
import {
  UPLOADS_DIR,
  loadClubStateFile,
  loadSecrets,
  loadServerPasscodes,
  maskSecret,
  saveClubStateFile,
  saveSecrets,
  saveServerPasscodes,
  verifyServerPasscode,
  type ServerAccessPasscode,
} from './server/clubStore.ts';
import {
  cancelScheduleRecord,
  createScheduleRecord,
  deleteScheduleRecord,
  executeScheduleDeliveries,
  loadSchedulerStore,
  processDueSchedules,
  sanitizeRecipientsInput,
  saveSchedulerStore,
  updateScheduleRecord,
} from './server/schedulerStore.ts';
import {
  appendOrderHistory,
  clearTestNotifications,
  createTestOrderRecord,
  deleteNotificationById,
  deleteTestOrderRecord,
  dispatchLocalWebPush,
  emitOwnerNotification,
  getOrderHistory,
  getSseClientCount,
  listNotificationsForRole,
  listPushSubscriptionsForStaff,
  loadTestOrders,
  markAllNotificationsRead,
  markNotificationRead,
  registerSseClient,
  removePushSubscriptionByEndpoint,
  removePushSubscriptionById,
  unregisterSseClient,
  updateTestOrderRecord,
  upsertPushSubscription,
} from './server/notificationStore.ts';
import {
  buildDynamicSitemapXml,
  buildPublishedVersionRecord,
  findAssetUsageRefs,
  isValidAssetFilename,
} from './server/websiteEditorHelpers.ts';
import {
  getPreOrderAvailability,
  normalizeOwnerNotificationPrefs,
  normalizeOwnerPreOrderSettings,
  normalizeOwnerSocialLinks,
  normalizeProductPreOrderConfig,
} from './src/config/ownerControlsSchema.ts';
import type {
  AssetLibraryItem,
  StoreSettings,
  WebsiteEditorDraft,
  WebsiteEditorVersion,
} from './src/types.ts';

const PORT = Number(process.env.PORT) || 3000;

function isValidEmail(email: unknown): email is string {
  return (
    typeof email === 'string' &&
    email.trim().length >= 5 &&
    email.trim().length <= 160 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
  );
}

function timingSafeStrEqual(aStr: string, bStr: string): boolean {
  const a = Buffer.from(aStr, 'utf8');
  const b = Buffer.from(bStr, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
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
  existingSettings: Record<string, unknown> | undefined,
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

function mergeProductPreOrderForAdmin(
  incomingProduct: Record<string, unknown>,
  existingProduct: Record<string, unknown> | undefined,
  settings: Record<string, unknown> | undefined
): Record<string, unknown> {
  const ownerPolicy = normalizeOwnerPreOrderSettings(settings?.ownerPreOrderSettings);
  const existingPre = normalizeProductPreOrderConfig(existingProduct?.preOrder);
  const locked = Boolean(ownerPolicy.ownerLockProductPreOrderEdits || existingPre.ownerLocked);
  const incomingPre = normalizeProductPreOrderConfig(incomingProduct.preOrder);
  const finalPre = locked
    ? existingPre
    : {
        ...incomingPre,
        reservedCount: existingProduct ? existingPre.reservedCount : 0,
        ownerLocked: existingPre.ownerLocked,
      };
  return {
    ...incomingProduct,
    preOrder: finalPre,
  };
}

function computeServerUnitPrice(
  product: Record<string, unknown>,
  settings: Record<string, unknown> | undefined
): number {
  const basePrice = Math.max(0, Number(product.price) || 0);
  const salePrice = Math.max(0, Number(product.salePrice) || 0);
  if (product.onSale && salePrice > 0) {
    return Number(salePrice.toFixed(2));
  }
  const ds = (settings?.discountShowcase || null) as {
    enabled?: boolean;
    discountPercent?: number;
    appliedProductIds?: string[];
  } | null;
  if (ds?.enabled && Number(ds.discountPercent) > 0 && Number(ds.discountPercent) < 100) {
    const applied = Array.isArray(ds.appliedProductIds) ? ds.appliedProductIds : [];
    const pid = String(product.id || '');
    if (applied.length === 0 || applied.includes(pid)) {
      return Number((basePrice * (1 - Number(ds.discountPercent) / 100)).toFixed(2));
    }
  }
  return Number(basePrice.toFixed(2));
}

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  app.set('trust proxy', 1);
  app.use(
    express.json({
      limit: '16mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: string }).rawBody = buf.toString('utf8');
      },
    })
  );
  app.use('/api', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    if (req.path === '/club/nardo/webhook') {
      next();
      return;
    }
    verifyMutationCsrf(req, res, next);
  });

  // Safely serve uploaded images
  app.get('/api/uploads/:filename', (req, res) => {
    const rawName = path.basename(String(req.params.filename || ''));
    if (!/^[a-zA-Z0-9._-]+\.(png|jpg|jpeg|webp)$/.test(rawName)) {
      res.status(400).json({ error: 'Invalid filename.' });
      return;
    }
    const resolved = path.resolve(UPLOADS_DIR, rawName);
    if (!resolved.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    res.sendFile(resolved);
  });

  // =========================================================================
  // 1. ADMIN AUTHENTICATION SYSTEM (Gmail + Password, independent from Owner)
  // =========================================================================
  app.get('/api/club/admin/status', (req, res) => {
    const envAdminPass = (process.env.ADMIN_PASSWORD || '').trim();
    const envAdminEmail = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
    const secrets = loadSecrets();
    const hasPassword = Boolean(envAdminPass || secrets.adminPasswordHash);
    const adminToken = extractToken(req, ['admin']);

    res.json({
      hasPassword,
      hasEmail: Boolean(envAdminEmail || secrets.adminEmail),
      adminEmailHint: adminToken ? (envAdminEmail || secrets.adminEmail || '') : '',
      usingEnvPassword: Boolean(envAdminPass),
      hasSessionSecret: !isProductionMode() || hasConfiguredSessionSecret(),
      authenticated: Boolean(adminToken),
      authenticatedEmail: adminToken?.email || '',
    });
  });

  app.post('/api/club/admin/claim', (req, res) => {
    if (isProductionMode() && !hasConfiguredSessionSecret()) {
      res.status(503).json({
        error: 'SESSION_SECRET (>= 32 chars) must be configured in production.',
      });
      return;
    }

    const envAdminPass = (process.env.ADMIN_PASSWORD || '').trim();
    const envAdminEmail = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
    const secrets = loadSecrets();
    const { email, password } = req.body ?? {};

    const hasExistingAdmin = Boolean(envAdminPass || secrets.adminPasswordHash);
    if (!hasExistingAdmin) {
      res.status(503).json({
        error: 'Admin credentials must be configured on the server (ADMIN_PASSWORD).',
        notConfigured: true,
      });
      return;
    }

    const expectedEmail = envAdminEmail || secrets.adminEmail;
    const validPass =
      typeof password === 'string' &&
      password.length > 0 &&
      (envAdminPass
        ? timingSafeStrEqual(password, envAdminPass)
        : verifyPassword(password, secrets.adminPasswordHash));
    const validEmail =
      !expectedEmail ||
      (isValidEmail(email) && timingSafeStrEqual(email.trim().toLowerCase(), expectedEmail));

    if (!validPass || !validEmail) {
      res.status(401).json({
        error: 'Incorrect Admin email or password.',
        alreadyConfigured: true,
      });
      return;
    }

    const resolvedEmail =
      expectedEmail ||
      (isValidEmail(email) ? email.trim().toLowerCase() : 'crescentclub012@gmail.com');
    const token = signToken('admin', resolvedEmail);
    setAuthCookie(res, req, ADMIN_COOKIE, token);
    res.json({
      ok: true,
      token,
      email: resolvedEmail,
      message: 'Signed in successfully with configured Admin credentials.',
    });
  });

  app.post('/api/club/admin/login', (req, res) => {
    if (isProductionMode() && !hasConfiguredSessionSecret()) {
      res.status(503).json({
        error: 'SESSION_SECRET (>= 32 chars) must be configured in production.',
      });
      return;
    }

    const envAdminPass = (process.env.ADMIN_PASSWORD || '').trim();
    const envAdminEmail = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
    const secrets = loadSecrets();
    const { email, password } = req.body ?? {};

    if (!envAdminPass && !secrets.adminPasswordHash) {
      res.status(503).json({
        error: 'Admin password is not configured on the server.',
        notConfigured: true,
      });
      return;
    }

    if (typeof password !== 'string' || !password) {
      res.status(400).json({ error: 'Admin password is required.' });
      return;
    }

    const validPass = envAdminPass
      ? timingSafeStrEqual(password, envAdminPass)
      : verifyPassword(password, secrets.adminPasswordHash);

    if (!validPass) {
      res.status(401).json({ error: 'Incorrect Admin email or password.' });
      return;
    }

    const expectedEmail = envAdminEmail || secrets.adminEmail;
    if (expectedEmail) {
      if (!isValidEmail(email) || !timingSafeStrEqual(email.trim().toLowerCase(), expectedEmail)) {
        res.status(401).json({ error: 'Incorrect Admin email or password.' });
        return;
      }
    } else if (isValidEmail(email)) {
      secrets.adminEmail = email.trim().toLowerCase();
      saveSecrets(secrets);
    }

    const resolvedEmail =
      expectedEmail ||
      (isValidEmail(email) ? email.trim().toLowerCase() : 'crescentclub012@gmail.com');
    const token = signToken('admin', resolvedEmail);
    setAuthCookie(res, req, ADMIN_COOKIE, token);
    res.json({ ok: true, token, email: resolvedEmail });
  });

  // ---------------- Customer accounts (email + password) ----------------
  const CUSTOMERS_FILE = path.join(
    path.resolve(process.env.CLUB_DATA_DIR || path.join(process.cwd(), '.data')),
    'customers.json'
  );
  type CustomerRecord = { id: string; email: string; name: string; passwordHash: string; createdAt: string };
  const loadCustomers = (): CustomerRecord[] => {
    try {
      return JSON.parse(fs.readFileSync(CUSTOMERS_FILE, 'utf8')) as CustomerRecord[];
    } catch {
      return [];
    }
  };
  const saveCustomers = (list: CustomerRecord[]) => {
    fs.mkdirSync(path.dirname(CUSTOMERS_FILE), { recursive: true });
    const tmp = `${CUSTOMERS_FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(list, null, 2));
    fs.renameSync(tmp, CUSTOMERS_FILE);
  };
  const loginAttempts = new Map<string, { n: number; reset: number }>();
  const tooManyAttempts = (key: string): boolean => {
    const now = Date.now();
    const e = loginAttempts.get(key);
    if (!e || now > e.reset) {
      loginAttempts.set(key, { n: 1, reset: now + 15 * 60 * 1000 });
      return false;
    }
    e.n += 1;
    return e.n > 10;
  };

  app.post('/api/club/customer/signup', (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const name = String(req.body?.name || '').trim().slice(0, 80);
    if (!isValidEmail(email)) {
      res.status(400).json({ error: 'Enter a valid email address.' });
      return;
    }
    if (password.length < 8 || password.length > 200) {
      res.status(400).json({ error: 'Password must be at least 8 characters.' });
      return;
    }
    const list = loadCustomers();
    if (list.some((c) => c.email === email)) {
      res.status(409).json({ error: 'An account with this email already exists. Log in instead.' });
      return;
    }
    list.push({
      id: `cus-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`,
      email,
      name,
      passwordHash: hashPassword(password),
      createdAt: new Date().toISOString(),
    });
    saveCustomers(list);
    setAuthCookie(res, req, CUSTOMER_COOKIE, signToken('customer', email, 1000 * 60 * 60 * 24 * 30));
    res.json({ ok: true, customer: { email, name } });
  });

  app.post('/api/club/customer/login', (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (tooManyAttempts(`${req.ip}|${email}`)) {
      res.status(429).json({ error: 'Too many attempts. Try again in a few minutes.' });
      return;
    }
    const customer = loadCustomers().find((c) => c.email === email);
    if (!customer || !verifyPassword(password, customer.passwordHash)) {
      res.status(401).json({ error: 'Incorrect email or password.' });
      return;
    }
    setAuthCookie(res, req, CUSTOMER_COOKIE, signToken('customer', email, 1000 * 60 * 60 * 24 * 30));
    res.json({ ok: true, customer: { email: customer.email, name: customer.name } });
  });

  app.get('/api/club/customer/me', (req, res) => {
    const payload = verifyToken(parseCookies(req.headers.cookie)[CUSTOMER_COOKIE]);
    const customer =
      payload && payload.role === 'customer'
        ? loadCustomers().find((c) => c.email === payload.email)
        : undefined;
    res.json({ ok: true, customer: customer ? { email: customer.email, name: customer.name } : null });
  });

  app.post('/api/club/customer/logout', (req, res) => {
    clearAuthCookie(res, req, CUSTOMER_COOKIE);
    res.json({ ok: true });
  });

  app.post('/api/club/admin/logout', (req, res) => {
    clearAuthCookie(res, req, ADMIN_COOKIE);
    res.json({ ok: true });
  });

  function requireAdmin(req: express.Request, res: express.Response, next: express.NextFunction) {
    const auth = extractToken(req, ['admin']);
    if (auth) {
      next();
      return;
    }
    const requestedRole = getRequestedRoleHeader(req);
    if (requestedRole === 'owner' || (!requestedRole && extractToken(req, ['owner']))) {
      res.status(403).json({ error: 'Access denied. Admin role required.' });
      return;
    }
    res.status(401).json({ error: 'Admin authentication required.' });
  }

  function requireOwner(req: express.Request, res: express.Response, next: express.NextFunction) {
    const auth = extractToken(req, ['owner']);
    if (auth) {
      next();
      return;
    }
    const requestedRole = getRequestedRoleHeader(req);
    if (requestedRole === 'admin' || (!requestedRole && extractToken(req, ['admin']))) {
      res.status(403).json({ error: 'Access denied. Owner role required.' });
      return;
    }
    res.status(401).json({ error: 'Owner authentication required.' });
  }

  app.put('/api/club/admin/password', requireAdmin, (req, res) => {
    const envAdminPass = (process.env.ADMIN_PASSWORD || '').trim();
    if (envAdminPass) {
      res.status(400).json({ error: 'Admin credentials are controlled by server environment.' });
      return;
    }
    const { email, newPassword, confirmPassword } = req.body ?? {};
    const secrets = loadSecrets();

    if (email !== undefined && String(email).trim()) {
      if (!isValidEmail(email)) {
        res.status(400).json({ error: 'Invalid Admin email format.' });
        return;
      }
      secrets.adminEmail = email.trim().toLowerCase();
    }

    if (typeof newPassword === 'string' && newPassword.length > 0) {
      if (newPassword.length < 6) {
        res.status(400).json({ error: 'Password must be at least 6 characters.' });
        return;
      }
      if (newPassword !== confirmPassword) {
        res.status(400).json({ error: 'Passwords do not match.' });
        return;
      }
      secrets.adminPasswordHash = hashPassword(newPassword);
    }

    saveSecrets(secrets);
    res.json({ ok: true, email: secrets.adminEmail });
  });

  // =========================================================================
  // 2. OWNER APP AUTHENTICATION SYSTEM (Separate Gmail + Password)
  // =========================================================================
  app.get('/api/club/owner/status', (req, res) => {
    const envOwnerPass = (process.env.OWNER_PASSWORD || '').trim();
    const envOwnerEmail = (process.env.OWNER_EMAIL || '').trim().toLowerCase();
    const secrets = loadSecrets();
    const hasCredentials = Boolean(envOwnerPass || secrets.ownerPasswordHash);
    const ownerToken = extractToken(req, ['owner']);

    res.json({
      hasCredentials,
      usingEnvPassword: Boolean(envOwnerPass),
      hasSessionSecret: !isProductionMode() || hasConfiguredSessionSecret(),
      authenticated: Boolean(ownerToken),
      authenticatedEmail: ownerToken?.email || (ownerToken ? envOwnerEmail || secrets.ownerEmail : ''),
    });
  });

  app.post('/api/club/owner/claim', (req, res) => {
    if (isProductionMode() && !hasConfiguredSessionSecret()) {
      res.status(503).json({
        error: 'SESSION_SECRET (>= 32 chars) must be configured in production.',
      });
      return;
    }

    const envOwnerPass = (process.env.OWNER_PASSWORD || '').trim();
    const envOwnerEmail = (process.env.OWNER_EMAIL || '').trim().toLowerCase();
    const secrets = loadSecrets();
    const { email, password } = req.body ?? {};

    const hasExistingOwner = Boolean(envOwnerPass || secrets.ownerPasswordHash);
    if (!hasExistingOwner) {
      res.status(503).json({
        error: 'Owner credentials must be configured on the server (OWNER_PASSWORD).',
        notConfigured: true,
      });
      return;
    }

    const expectedEmail = envOwnerEmail || secrets.ownerEmail;
    const validPass =
      typeof password === 'string' &&
      password.length > 0 &&
      (envOwnerPass
        ? timingSafeStrEqual(password, envOwnerPass)
        : verifyPassword(password, secrets.ownerPasswordHash));
    const validEmail =
      !expectedEmail ||
      (isValidEmail(email) && timingSafeStrEqual(email.trim().toLowerCase(), expectedEmail));

    if (!validPass || !validEmail) {
      res.status(401).json({
        error: 'Incorrect Owner email or password.',
        alreadyConfigured: true,
      });
      return;
    }

    const resolvedEmail =
      expectedEmail ||
      (isValidEmail(email) ? email.trim().toLowerCase() : 'crescentclub012@gmail.com');
    const token = signToken('owner', resolvedEmail);
    setAuthCookie(res, req, OWNER_COOKIE, token);
    res.json({
      ok: true,
      token,
      email: resolvedEmail,
      message: 'Signed in successfully with configured Owner credentials.',
    });
  });

  app.post('/api/club/owner/login', (req, res) => {
    if (isProductionMode() && !hasConfiguredSessionSecret()) {
      res.status(503).json({
        error: 'SESSION_SECRET (>= 32 chars) must be configured in production.',
      });
      return;
    }

    const envOwnerPass = (process.env.OWNER_PASSWORD || '').trim();
    const envOwnerEmail = (process.env.OWNER_EMAIL || '').trim().toLowerCase();
    const secrets = loadSecrets();
    const { email, password } = req.body ?? {};

    if (!envOwnerPass && !secrets.ownerPasswordHash) {
      res.status(503).json({
        error: 'Owner password is not configured on the server.',
        notConfigured: true,
      });
      return;
    }

    if (typeof password !== 'string' || !password) {
      res.status(400).json({ error: 'Owner password is required.' });
      return;
    }

    const validPass = envOwnerPass
      ? timingSafeStrEqual(password, envOwnerPass)
      : verifyPassword(password, secrets.ownerPasswordHash);

    if (!validPass) {
      res.status(401).json({ error: 'Incorrect Owner email or password.' });
      return;
    }

    const expectedEmail = envOwnerEmail || secrets.ownerEmail;
    if (expectedEmail) {
      if (!isValidEmail(email) || !timingSafeStrEqual(email.trim().toLowerCase(), expectedEmail)) {
        res.status(401).json({ error: 'Incorrect Owner email or password.' });
        return;
      }
    } else if (isValidEmail(email)) {
      secrets.ownerEmail = email.trim().toLowerCase();
      saveSecrets(secrets);
    }

    const resolvedEmail =
      expectedEmail ||
      (isValidEmail(email) ? email.trim().toLowerCase() : 'crescentclub012@gmail.com');
    const token = signToken('owner', resolvedEmail);
    setAuthCookie(res, req, OWNER_COOKIE, token);
    res.json({ ok: true, token, email: resolvedEmail });
  });

  app.post('/api/club/owner/logout', (req, res) => {
    clearAuthCookie(res, req, OWNER_COOKIE);
    res.json({ ok: true });
  });

  app.get('/api/club/owner/settings', requireOwner, (_req, res) => {
    const existing = loadClubStateFile() ?? {};
    const existingSettings = (existing.settings || null) as Record<string, unknown> | null;
    res.json({
      ok: true,
      ownerSettings: extractOwnerSettingsSlice(existingSettings),
      settings: existingSettings,
    });
  });

  app.put('/api/club/owner/settings', requireOwner, (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const payload = (
      body.ownerSettings && typeof body.ownerSettings === 'object'
        ? body.ownerSettings
        : body.settings && typeof body.settings === 'object'
        ? body.settings
        : body
    ) as Record<string, unknown>;

    const existing = loadClubStateFile() ?? {};
    const prevSettings =
      existing.settings && typeof existing.settings === 'object'
        ? { ...(existing.settings as Record<string, unknown>) }
        : {};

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

    const updated = {
      ...existing,
      initialized: true,
      settings: prevSettings,
      updatedAt: new Date().toISOString(),
    };
    saveClubStateFile(updated);
    res.json({
      ok: true,
      ownerSettings: extractOwnerSettingsSlice(prevSettings),
      settings: prevSettings,
    });
  });

  app.put('/api/club/owner/products/:id/preorder', requireOwner, (req, res) => {
    const productId = decodeURIComponent(String(req.params.id || '').trim());
    if (!productId) {
      res.status(400).json({ error: 'Product ID is required.' });
      return;
    }
    const state = loadClubStateFile() ?? {};
    const products = Array.isArray(state.products) ? [...state.products] : [];
    const idx = products.findIndex((p) => String(p.id || '') === productId);
    if (idx === -1) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }
    const existing = products[idx] as Record<string, unknown>;
    const existingPre = normalizeProductPreOrderConfig(existing.preOrder);
    const body = (req.body ?? {}) as { preOrder?: unknown };
    const incoming = normalizeProductPreOrderConfig(
      body.preOrder && typeof body.preOrder === 'object' ? body.preOrder : body
    );
    const nextPre = {
      ...incoming,
      reservedCount: existingPre.reservedCount,
    };
    const updatedProduct = {
      ...existing,
      preOrder: nextPre,
    };
    products[idx] = updatedProduct;
    state.products = products;
    state.updatedAt = new Date().toISOString();
    saveClubStateFile(state);
    res.json({ ok: true, product: updatedProduct });
  });

  function requireAdminOrOwner(
    req: express.Request,
    res: express.Response,
    next: express.NextFunction
  ) {
    const auth = extractToken(req, ['admin', 'owner']);
    if (!auth) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    next();
  }

  // =========================================================================
  // 2B. CUSTOMER EARLY ACCESS GATE VERIFICATION (Server-Confirmed)
  // =========================================================================
  app.get('/api/club/early-access/status', (req, res) => {
    const token = extractToken(req, ['early_access', 'admin', 'owner']);
    res.json({
      unlocked: Boolean(token),
      role: token?.role || '',
    });
  });

  app.post('/api/club/early-access/verify', (req, res) => {
    if (isProductionMode() && !hasConfiguredSessionSecret()) {
      res.status(503).json({ error: 'SESSION_SECRET (>= 32 chars) must be configured in production.' });
      return;
    }
    const { code } = req.body ?? {};
    const result = verifyServerPasscode(code);
    if (!result.ok || !result.code) {
      res.status(result.status).json({
        ok: false,
        error: result.error || 'Invalid Early Access password.',
      });
      return;
    }
    const token = signToken('early_access', result.code);
    setAuthCookie(res, req, ACCESS_COOKIE, token);
    res.json({
      ok: true,
      token,
      code: result.code,
    });
  });

  app.post('/api/club/early-access/lock', (req, res) => {
    clearAuthCookie(res, req, ACCESS_COOKIE);
    res.json({ ok: true });
  });

  app.get('/api/club/admin/access-passwords', requireAdmin, (_req, res) => {
    res.json({ passcodes: loadServerPasscodes() });
  });

  app.get('/api/club/early-access/passwords', requireAdmin, (_req, res) => {
    res.json({ passcodes: loadServerPasscodes() });
  });

  const saveAccessPasscodesHandler = (req: express.Request, res: express.Response) => {
    const { passcodes } = req.body ?? {};
    if (!Array.isArray(passcodes)) {
      res.status(400).json({ error: 'passcodes array is required.' });
      return;
    }
    const existing = loadServerPasscodes();
    const cleaned: ServerAccessPasscode[] = passcodes
      .filter((p): p is Partial<ServerAccessPasscode> => Boolean(p && typeof p === 'object'))
      .map((p, idx) => {
        const cleanCode = typeof p.code === 'string' ? p.code.trim().toUpperCase() : '';
        const prev = existing.find((e) => e.id === p.id || e.code === cleanCode);
        return {
          id: typeof p.id === 'string' && p.id ? p.id : `pw-${Date.now()}-${idx}`,
          code: cleanCode,
          label: typeof p.label === 'string' && p.label ? p.label.slice(0, 80) : 'Private Drop Pass',
          active: typeof p.active === 'boolean' ? p.active : true,
          expiresAt: typeof p.expiresAt === 'string' && p.expiresAt ? p.expiresAt : undefined,
          createdAt:
            typeof p.createdAt === 'string' && p.createdAt
              ? p.createdAt
              : new Date().toISOString(),
          usageCount: Math.max(
            prev?.usageCount || 0,
            Number.isFinite(Number(p.usageCount)) ? Math.max(0, Number(p.usageCount)) : 0
          ),
        };
      })
      .filter((p) => p.code.length >= 4);

    saveServerPasscodes(cleaned);
    res.json({ ok: true, count: cleaned.length });
  };

  app.put('/api/club/admin/access-passwords', requireAdmin, saveAccessPasscodesHandler);
  app.put('/api/club/early-access/passwords', requireAdmin, saveAccessPasscodesHandler);

  app.delete('/api/club/admin/access-passwords/:id', requireAdmin, (req, res) => {
    const pid = decodeURIComponent(String(req.params.id || '').trim());
    const next = loadServerPasscodes().filter((p) => p.id !== pid);
    saveServerPasscodes(next);
    res.json({ ok: true, deletedId: pid });
  });

  function getEffectiveResendKey(secrets: ReturnType<typeof loadSecrets>): string {
    return (process.env.RESEND_API_KEY || '').trim() || secrets.resendApiKey;
  }

  function getEffectiveNardoKey(secrets: ReturnType<typeof loadSecrets>): string {
    return (
      (
        process.env.NARDO_PAY_API_KEY ||
        process.env.NARDOPAY_API_KEY ||
        process.env.NARDO_PAY_MERCHANT_KEY ||
        process.env.NARDOPAY_MERCHANT_KEY ||
        process.env.NARDO_PAY_SECRET_KEY ||
        process.env.NARDOPAY_SECRET_KEY ||
        ''
      ).trim() || secrets.nardoMerchantKey
    );
  }

  function getEffectiveNardoWebhookSecret(secrets: ReturnType<typeof loadSecrets>): string {
    return (
      (process.env.NARDO_PAY_WEBHOOK_SECRET || process.env.NARDOPAY_WEBHOOK_SECRET || '').trim() ||
      getEffectiveNardoKey(secrets)
    );
  }

  function getEffectiveNardoCheckoutUrl(): string {
    return (process.env.NARDO_PAY_CHECKOUT_URL || process.env.NARDOPAY_CHECKOUT_URL || '').trim();
  }

  // =========================================================================
  // 3. INTEGRATIONS & FILE UPLOADS
  // =========================================================================
  app.get('/api/club/admin/integrations', requireAdmin, (_req, res) => {
    const secrets = loadSecrets();
    const effectiveResend = getEffectiveResendKey(secrets);
    const effectiveNardo = getEffectiveNardoKey(secrets);
    const envNardoUrl = getEffectiveNardoCheckoutUrl();
    const nardoFromEnv = Boolean(
      (
        process.env.NARDO_PAY_API_KEY ||
        process.env.NARDOPAY_API_KEY ||
        process.env.NARDO_PAY_MERCHANT_KEY ||
        process.env.NARDOPAY_MERCHANT_KEY ||
        process.env.NARDO_PAY_SECRET_KEY ||
        process.env.NARDOPAY_SECRET_KEY ||
        process.env.NARDO_PAY_WEBHOOK_SECRET ||
        process.env.NARDOPAY_WEBHOOK_SECRET ||
        ''
      ).trim()
    );
    res.json({
      hasResendKey: Boolean(effectiveResend),
      resendMasked: maskSecret(effectiveResend),
      resendFromEnv: Boolean((process.env.RESEND_API_KEY || '').trim()),
      hasNardoKey: Boolean(effectiveNardo),
      nardoMasked: maskSecret(effectiveNardo),
      nardoFromEnv,
      hasNardoCheckoutUrlEnv: Boolean(envNardoUrl),
      nardoCheckoutUrlEnv: envNardoUrl,
      hasD1: true,
      hasR2: true,
      hasSessionSecret: !isProductionMode() || hasConfiguredSessionSecret(),
      hasAdminPassword: Boolean((process.env.ADMIN_PASSWORD || '').trim() || secrets.adminPasswordHash),
      hasOwnerPassword: Boolean((process.env.OWNER_PASSWORD || '').trim() || secrets.ownerPasswordHash),
      hasCronSecret: Boolean((process.env.CRON_SECRET || '').trim()),
      hasVapidKeys: Boolean(
        (process.env.VAPID_PUBLIC_KEY || '').trim() && (process.env.VAPID_PRIVATE_KEY || '').trim()
      ),
      vapidPublicKey: (process.env.VAPID_PUBLIC_KEY || '').trim(),
      smsProviderConfigured: false,
    });
  });

  app.put('/api/club/admin/integrations', requireAdmin, (req, res) => {
    const { resendApiKey, nardoMerchantKey, clearResendKey, clearNardoKey, integrations } =
      req.body ?? {};
    const secrets = loadSecrets();

    if (clearResendKey) {
      secrets.resendApiKey = '';
    } else if (typeof resendApiKey === 'string' && resendApiKey.trim()) {
      secrets.resendApiKey = resendApiKey.trim();
    }

    if (clearNardoKey) {
      secrets.nardoMerchantKey = '';
    } else if (typeof nardoMerchantKey === 'string' && nardoMerchantKey.trim()) {
      secrets.nardoMerchantKey = nardoMerchantKey.trim();
    }

    saveSecrets(secrets);

    if (integrations && typeof integrations === 'object') {
      const state = loadClubStateFile() ?? {};
      state.integrations = integrations as Record<string, unknown>;
      state.updatedAt = new Date().toISOString();
      saveClubStateFile(state);
    }

    const effectiveResend = getEffectiveResendKey(secrets);
    const effectiveNardo = getEffectiveNardoKey(secrets);
    const envNardoUrl = getEffectiveNardoCheckoutUrl();
    res.json({
      ok: true,
      hasResendKey: Boolean(effectiveResend),
      resendMasked: maskSecret(effectiveResend),
      resendFromEnv: Boolean((process.env.RESEND_API_KEY || '').trim()),
      hasNardoKey: Boolean(effectiveNardo),
      nardoMasked: maskSecret(effectiveNardo),
      nardoFromEnv: Boolean(
        (
          process.env.NARDO_PAY_API_KEY ||
          process.env.NARDOPAY_API_KEY ||
          process.env.NARDO_PAY_MERCHANT_KEY ||
          process.env.NARDOPAY_MERCHANT_KEY ||
          process.env.NARDO_PAY_SECRET_KEY ||
          process.env.NARDOPAY_SECRET_KEY ||
          process.env.NARDO_PAY_WEBHOOK_SECRET ||
          process.env.NARDOPAY_WEBHOOK_SECRET ||
          ''
        ).trim()
      ),
      hasNardoCheckoutUrlEnv: Boolean(envNardoUrl),
      nardoCheckoutUrlEnv: envNardoUrl,
      hasD1: true,
      hasR2: true,
      smsProviderConfigured: false,
    });
  });

  // Central Storefront State API (redacts locked catalog & never leaks passcodes publicly)
  app.get('/api/club/state', (req, res) => {
    const fileData = loadClubStateFile();
    const staffToken = extractToken(req, ['admin', 'owner']);
    const accessToken = staffToken || extractToken(req, ['early_access']);
    const settings = (fileData?.settings || null) as Record<string, unknown> | null;
    const storeOpen = settings ? settings.storeOpen !== false : true;
    const lockStorefront = settings ? settings.lockStorefront !== false : true;
    const isGated = storeOpen === false || lockStorefront === true;
    const redactProducts = isGated && !accessToken;
    const rawProducts = Array.isArray(fileData?.products) ? fileData.products : [];
    const visibleProductsRaw = staffToken
      ? rawProducts
      : rawProducts.filter((p) => (p as { active?: unknown })?.active !== false);

    const visibleProducts = staffToken
      ? visibleProductsRaw
      : visibleProductsRaw.map((p) => {
          const prod = p as Record<string, unknown>;
          if (prod.isMystery) {
            return {
              ...prod,
              title: 'MYSTERY PRODUCT',
              imageUrl: '',
              backImageUrl: '',
              gallery: [],
              description:
                'Secret mystery archive piece. Exact contents are completely unknown before purchase. Final sale.',
            };
          }
          return prod;
        });

    const publicSettings = settings
      ? staffToken
        ? settings
        : (() => {
            const copy = { ...settings };
            delete copy.ownerNotificationPrefs;
            return copy;
          })()
      : null;

    res.json({
      ok: true,
      source: fileData ? 'server_json' : 'server_json_empty',
      hasD1: true,
      initialized: Boolean(fileData?.initialized) || rawProducts.length > 0 || settings !== null,
      locked: lockStorefront,
      storeOpen,
      productsRedacted: redactProducts,
      settings: publicSettings,
      integrations: fileData?.integrations ?? null,
      products: redactProducts ? [] : visibleProducts,
      accessPasswords: staffToken ? loadServerPasscodes() : [],
    });
  });

  app.put('/api/club/admin/settings', requireAdmin, (req, res) => {
    const body = req.body ?? {};
    const settingsObj = (body.settings && typeof body.settings === 'object' ? body.settings : body) as Record<
      string,
      unknown
    >;
    const existing = loadClubStateFile() ?? {};
    const merged = mergeAdminSettingsPreservingOwner(
      existing.settings as Record<string, unknown> | undefined,
      settingsObj
    );
    const updated = {
      ...existing,
      initialized: true,
      settings: merged,
      updatedAt: new Date().toISOString(),
    };
    saveClubStateFile(updated);
    res.json({ ok: true, settings: merged });
  });

  app.get('/api/club/sitemap.xml', (req, res) => {
    const fileData = loadClubStateFile();
    const originFallback = `${req.protocol}://${req.get('host') || 'localhost:3000'}`;
    const xml = buildDynamicSitemapXml(
      originFallback,
      fileData?.settings as Partial<StoreSettings> | undefined
    );
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.send(xml);
  });

  app.get('/api/club/admin/website-editor', requireAdmin, (_req, res) => {
    const fileData = loadClubStateFile() ?? {};
    const draft = fileData.websiteEditorDraft ?? null;
    const versions = Array.isArray(fileData.websiteEditorVersions)
      ? fileData.websiteEditorVersions
      : [];
    res.json({
      ok: true,
      publishedSettings: fileData.settings ?? null,
      draftSettings: draft?.settings ?? null,
      hasDraft: Boolean(draft?.settings),
      updatedAt: draft?.updatedAt ?? null,
      updatedBy: draft?.updatedBy ?? null,
      versions,
    });
  });

  app.put('/api/club/admin/website-editor/draft', requireAdmin, (req, res) => {
    const body = req.body ?? {};
    const rawSettings = (body.settings && typeof body.settings === 'object'
      ? body.settings
      : body) as Record<string, unknown>;
    if (!rawSettings || typeof rawSettings !== 'object') {
      res.status(400).json({ error: 'Valid draft settings object is required.' });
      return;
    }
    const adminAuth = extractToken(req, ['admin']);
    const sanitized = stripOwnerSettingsKeys(rawSettings);
    const updatedAt = new Date().toISOString();
    const draftRecord: WebsiteEditorDraft = {
      settings: sanitized as Partial<StoreSettings>,
      updatedAt,
      updatedBy: adminAuth?.email || 'admin',
    };
    const existing = loadClubStateFile() ?? {};
    saveClubStateFile({
      ...existing,
      websiteEditorDraft: draftRecord,
      updatedAt,
    });
    res.json({
      ok: true,
      draftSettings: draftRecord.settings,
      updatedAt,
      updatedBy: draftRecord.updatedBy,
    });
  });

  app.delete('/api/club/admin/website-editor/draft', requireAdmin, (_req, res) => {
    const existing = loadClubStateFile() ?? {};
    saveClubStateFile({
      ...existing,
      websiteEditorDraft: null,
      updatedAt: new Date().toISOString(),
    });
    res.json({ ok: true, discarded: true });
  });

  app.post('/api/club/admin/website-editor/publish', requireAdmin, (req, res) => {
    const body = (req.body ?? {}) as { settings?: Record<string, unknown>; note?: string };
    const existing = loadClubStateFile() ?? {};
    const candidate =
      body.settings && typeof body.settings === 'object'
        ? body.settings
        : (existing.websiteEditorDraft?.settings as Record<string, unknown> | undefined);
    if (!candidate) {
      res.status(400).json({ error: 'No draft or settings payload found to publish.' });
      return;
    }

    const adminAuth = extractToken(req, ['admin']);
    const mergedSettings = mergeAdminSettingsPreservingOwner(
      existing.settings as Record<string, unknown> | undefined,
      candidate
    ) as unknown as StoreSettings;

    const existingVersions = Array.isArray(existing.websiteEditorVersions)
      ? existing.websiteEditorVersions
      : [];
    const nextVersion = buildPublishedVersionRecord({
      previousLive: existing.settings as Partial<StoreSettings> | undefined,
      nextLive: mergedSettings,
      existingVersions,
      publishedBy: adminAuth?.email || 'admin',
      note: body.note,
    });
    const nextVersions = [nextVersion, ...existingVersions].slice(0, 25);

    saveClubStateFile({
      ...existing,
      initialized: true,
      settings: mergedSettings as unknown as Record<string, unknown>,
      websiteEditorVersions: nextVersions,
      websiteEditorDraft: null,
      updatedAt: new Date().toISOString(),
    });

    res.json({
      ok: true,
      settings: mergedSettings,
      version: nextVersion,
      versions: nextVersions,
    });
  });

  app.post('/api/club/admin/website-editor/restore/:versionId', requireAdmin, (req, res) => {
    const versionId = decodeURIComponent(String(req.params.versionId || '')).trim();
    const body = (req.body ?? {}) as { mode?: 'publish' | 'draft' };
    const restoreMode = body.mode === 'draft' ? 'draft' : 'publish';
    const existing = loadClubStateFile() ?? {};
    const existingVersions = Array.isArray(existing.websiteEditorVersions)
      ? existing.websiteEditorVersions
      : [];
    const target = existingVersions.find((v) => v.id === versionId);
    if (!target) {
      res.status(404).json({ error: 'Version snapshot not found.' });
      return;
    }

    const adminAuth = extractToken(req, ['admin']);
    if (restoreMode === 'draft') {
      const sanitized = stripOwnerSettingsKeys(
        target.snapshot as unknown as Record<string, unknown>
      );
      const draftRecord: WebsiteEditorDraft = {
        settings: sanitized as Partial<StoreSettings>,
        updatedAt: new Date().toISOString(),
        updatedBy: adminAuth?.email || 'admin',
      };
      saveClubStateFile({
        ...existing,
        websiteEditorDraft: draftRecord,
        updatedAt: new Date().toISOString(),
      });
      res.json({
        ok: true,
        mode: 'draft',
        draftSettings: draftRecord.settings,
        restoredFromVersion: target.versionNumber,
      });
      return;
    }

    const mergedSettings = mergeAdminSettingsPreservingOwner(
      existing.settings as Record<string, unknown> | undefined,
      target.snapshot as unknown as Record<string, unknown>
    ) as unknown as StoreSettings;

    const restoredVersion = buildPublishedVersionRecord({
      previousLive: existing.settings as Partial<StoreSettings> | undefined,
      nextLive: mergedSettings,
      existingVersions,
      publishedBy: adminAuth?.email || 'admin',
      note: `Restored from v${target.versionNumber}`,
    });
    const nextVersions = [restoredVersion, ...existingVersions].slice(0, 25);

    saveClubStateFile({
      ...existing,
      initialized: true,
      settings: mergedSettings as unknown as Record<string, unknown>,
      websiteEditorVersions: nextVersions,
      websiteEditorDraft: null,
      updatedAt: new Date().toISOString(),
    });

    res.json({
      ok: true,
      mode: 'publish',
      settings: mergedSettings,
      version: restoredVersion,
      versions: nextVersions,
    });
  });

  app.get('/api/club/admin/assets', requireAdmin, (_req, res) => {
    const existing = loadClubStateFile() ?? {};
    const products = Array.isArray(existing.products) ? existing.products : [];
    const publishedSettings = existing.settings as Partial<StoreSettings> | undefined;
    const draftSettings = existing.websiteEditorDraft?.settings;
    const indexed = Array.isArray(existing.assetLibrary) ? existing.assetLibrary : [];
    const byFilename = new Map<string, AssetLibraryItem>();

    for (const item of indexed) {
      if (item?.filename) byFilename.set(item.filename, item);
    }

    if (fs.existsSync(UPLOADS_DIR)) {
      const files = fs.readdirSync(UPLOADS_DIR);
      for (const fname of files) {
        if (!isValidAssetFilename(fname)) continue;
        const full = path.resolve(UPLOADS_DIR, fname);
        if (!full.startsWith(UPLOADS_DIR + path.sep)) continue;
        const stat = fs.statSync(full);
        const prev = byFilename.get(fname);
        byFilename.set(fname, {
          key: fname,
          filename: fname,
          url: `/api/uploads/${fname}`,
          size: stat.size,
          contentType:
            prev?.contentType ||
            (fname.endsWith('.png')
              ? 'image/png'
              : fname.endsWith('.webp')
              ? 'image/webp'
              : 'image/jpeg'),
          uploadedAt: prev?.uploadedAt || stat.mtime.toISOString(),
          provider: 'local',
          inUse: false,
          usageRefs: [],
        });
      }
    }

    const assets: AssetLibraryItem[] = Array.from(byFilename.values())
      .map((item) => {
        const usageRefs = findAssetUsageRefs(
          item.filename,
          products,
          publishedSettings,
          draftSettings
        );
        return {
          ...item,
          inUse: usageRefs.length > 0,
          usageRefs,
        };
      })
      .sort((a, b) => Date.parse(b.uploadedAt || '') - Date.parse(a.uploadedAt || ''));

    res.json({ ok: true, provider: 'local', assets });
  });

  app.delete('/api/club/admin/assets/:filename', requireAdmin, (req, res) => {
    const filename = decodeURIComponent(String(req.params.filename || '')).trim();
    if (!isValidAssetFilename(filename)) {
      res.status(400).json({ error: 'Invalid asset filename.' });
      return;
    }

    const resolved = path.resolve(UPLOADS_DIR, filename);
    if (!resolved.startsWith(UPLOADS_DIR + path.sep)) {
      res.status(400).json({ error: 'Invalid asset path.' });
      return;
    }

    const force = String(req.query.force || '') === 'true';
    const existing = loadClubStateFile() ?? {};
    const products = Array.isArray(existing.products) ? existing.products : [];
    const usageRefs = findAssetUsageRefs(
      filename,
      products,
      existing.settings as Partial<StoreSettings> | undefined,
      existing.websiteEditorDraft?.settings
    );

    if (usageRefs.length > 0 && !force) {
      res.status(409).json({
        ok: false,
        inUse: true,
        usageRefs,
        error:
          'Asset is currently referenced in active products or website settings. Confirm force deletion to remove it.',
      });
      return;
    }

    if (fs.existsSync(resolved)) {
      fs.unlinkSync(resolved);
    }
    const existingLibrary = Array.isArray(existing.assetLibrary) ? existing.assetLibrary : [];
    saveClubStateFile({
      ...existing,
      assetLibrary: existingLibrary.filter((item) => item.filename !== filename),
      updatedAt: new Date().toISOString(),
    });

    res.json({
      ok: true,
      deletedFilename: filename,
      forced: force && usageRefs.length > 0,
    });
  });

  app.post('/api/club/admin/sync-state', requireAdmin, (req, res) => {
    const { settings, integrations, products, accessPasswords, subscribers, orders } = req.body ?? {};
    const existing = loadClubStateFile() ?? {};
    const mergedSettings =
      settings && typeof settings === 'object'
        ? mergeAdminSettingsPreservingOwner(
            existing.settings as Record<string, unknown> | undefined,
            settings as Record<string, unknown>
          )
        : existing.settings;
    const existingProducts = Array.isArray(existing.products) ? existing.products : [];
    const mergedProducts = Array.isArray(products)
      ? products.map((p) => {
          const rec = p as Record<string, unknown>;
          const prev = existingProducts.find((c) => String(c.id || '') === String(rec.id || '')) as
            | Record<string, unknown>
            | undefined;
          return mergeProductPreOrderForAdmin(
            rec,
            prev,
            mergedSettings as Record<string, unknown> | undefined
          );
        })
      : existing.products;
    const updated = {
      ...existing,
      initialized: true,
      settings: mergedSettings,
      integrations: integrations ?? existing.integrations,
      products: mergedProducts,
      accessPasswords: Array.isArray(accessPasswords) ? accessPasswords : existing.accessPasswords,
      subscribers: Array.isArray(subscribers) ? subscribers : existing.subscribers,
      orders: Array.isArray(orders) ? orders : existing.orders,
      updatedAt: new Date().toISOString(),
    };
    saveClubStateFile(updated);
    res.json({
      ok: true,
      message: 'State synchronized to server store.',
      syncedProductsCount: updated.products?.length ?? 0,
      updatedAt: updated.updatedAt,
    });
  });

  app.put('/api/club/admin/products', requireAdmin, (req, res) => {
    const { products } = req.body ?? {};
    if (!Array.isArray(products)) {
      res.status(400).json({ error: 'Products array is required.' });
      return;
    }
    const state = loadClubStateFile() ?? {};
    const existingProducts = Array.isArray(state.products) ? state.products : [];
    state.initialized = true;
    state.products = products.map((p) => {
      const rec = p as Record<string, unknown>;
      const prev = existingProducts.find((c) => String(c.id || '') === String(rec.id || '')) as
        | Record<string, unknown>
        | undefined;
      return mergeProductPreOrderForAdmin(
        rec,
        prev,
        state.settings as Record<string, unknown> | undefined
      );
    });
    state.updatedAt = new Date().toISOString();
    saveClubStateFile(state);
    res.json({ ok: true, savedCount: products.length });
  });

  app.post('/api/club/admin/products', requireAdmin, (req, res) => {
    const { product, products } = req.body ?? {};
    const state = loadClubStateFile() ?? {};
    const current = Array.isArray(state.products) ? [...state.products] : [];
    const incoming = Array.isArray(products) ? products : product ? [product] : null;
    if (!incoming) {
      res.status(400).json({ error: 'Product payload is required.' });
      return;
    }
    for (const p of incoming) {
      if (!p || typeof p !== 'object' || !p.id || !p.title) continue;
      const idx = current.findIndex((c) => c.id === p.id);
      const prev = idx !== -1 ? (current[idx] as Record<string, unknown>) : undefined;
      const merged = mergeProductPreOrderForAdmin(
        { ...p, active: (p as { active?: unknown }).active !== false },
        prev,
        state.settings as Record<string, unknown> | undefined
      );
      if (idx !== -1) current[idx] = merged;
      else current.unshift(merged);
      const stockNum = Number((merged as { stock?: unknown }).stock);
      if (Number.isFinite(stockNum) && stockNum <= 3) {
        emitOwnerNotification({
          type: 'low_stock',
          category: 'orders',
          title:
            stockNum === 0
              ? `Sold Out — ${String(merged.title)}`
              : `Low Stock (${stockNum} left) — ${String(merged.title)}`,
          description: `${String(merged.title)} stock updated to ${stockNum} unit(s).`,
          targetSection: 'products',
          dedupeKey: `low-stock:${String(merged.id)}:${stockNum}`,
        });
      }
    }
    state.initialized = true;
    state.products = current;
    state.updatedAt = new Date().toISOString();
    saveClubStateFile(state);
    res.json({ ok: true, savedCount: incoming.length });
  });

  app.delete('/api/club/admin/products/:id', requireAdmin, (req, res) => {
    const productId = decodeURIComponent(String(req.params.id || '').trim());
    if (!productId) {
      res.status(400).json({ error: 'Product ID is required.' });
      return;
    }
    const state = loadClubStateFile() ?? {};
    const current = Array.isArray(state.products) ? state.products : [];
    if (!current.some((p) => String(p.id || '') === productId)) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }
    state.initialized = true;
    state.products = current.filter((p) => String(p.id || '') !== productId);
    state.updatedAt = new Date().toISOString();
    saveClubStateFile(state);
    res.json({ ok: true, deletedId: productId });
  });

  app.delete('/api/club/admin/products', requireAdmin, (req, res) => {
    const productId = String(req.body?.id || req.query?.id || '').trim();
    if (!productId) {
      res.status(400).json({ error: 'Product ID is required.' });
      return;
    }
    const state = loadClubStateFile() ?? {};
    const current = Array.isArray(state.products) ? state.products : [];
    if (!current.some((p) => String(p.id || '') === productId)) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }
    state.initialized = true;
    state.products = current.filter((p) => String(p.id || '') !== productId);
    state.updatedAt = new Date().toISOString();
    saveClubStateFile(state);
    res.json({ ok: true, deletedId: productId });
  });

  app.post('/api/club/orders', (req, res) => {
    const body = req.body ?? {};
    const customerName = String(body.customerName || '').trim();
    const phone = String(body.phone || '').trim();
    const address = String(body.address || '').trim();
    const city = String(body.city || '').trim();
    const rawItems = Array.isArray(body.items) ? body.items : [];

    if (!customerName || !phone || !address || !city) {
      res.status(400).json({ error: 'Customer name, phone, address, and city are required.' });
      return;
    }
    if (rawItems.length === 0) {
      res.status(400).json({ error: 'Order must contain at least one product item.' });
      return;
    }

    const state = loadClubStateFile() ?? {};
    const products = Array.isArray(state.products)
      ? state.products.map((p) => ({ ...(p as Record<string, unknown>) }))
      : [];
    const ownerPreOrderPolicy = normalizeOwnerPreOrderSettings(
      (state.settings as Record<string, unknown> | undefined)?.ownerPreOrderSettings
    );
    const verifiedItems: Array<Record<string, unknown>> = [];
    let serverSubtotal = 0;
    let hasPreOrderItem = false;
    let orderExpectedShipDate = '';

    for (const rawItem of rawItems as Array<Record<string, unknown>>) {
      const productId = String(rawItem.productId || rawItem.id || '').trim();
      const quantity = Math.floor(Number(rawItem.quantity) || 0);
      const size = String(rawItem.size || 'M').trim() || 'M';
      if (!productId || quantity < 1) {
        res.status(400).json({ error: 'Invalid order item or quantity.' });
        return;
      }
      const pIdx = products.findIndex((p) => String(p.id || '') === productId);
      if (pIdx === -1) {
        res.status(400).json({ error: `Product not found in catalog (${productId}).` });
        return;
      }
      const product = products[pIdx];
      const normalizedPre = normalizeProductPreOrderConfig(product.preOrder);
      const isPreOrderProduct = normalizedPre.enabled;

      if (isPreOrderProduct) {
        const availability = getPreOrderAvailability(
          normalizedPre,
          ownerPreOrderPolicy.preOrdersEnabledGlobally
        );
        if (!availability.canOrder || quantity > availability.remaining) {
          res.status(400).json({
            error:
              availability.reason ||
              `Pre-order limit reached for ${String(product.title || productId)} (${availability.remaining} slot(s) remaining).`,
          });
          return;
        }
        products[pIdx] = {
          ...product,
          preOrder: {
            ...normalizedPre,
            reservedCount: normalizedPre.reservedCount + quantity,
          },
        };
        hasPreOrderItem = true;
        if (!orderExpectedShipDate && normalizedPre.expectedShippingDate) {
          orderExpectedShipDate = normalizedPre.expectedShippingDate;
        }
      } else {
        const stock = Math.max(0, Number(product.stock) || 0);
        if (stock < quantity) {
          res.status(400).json({
            error: `Insufficient stock for ${String(product.title || productId)} (${stock} remaining).`,
          });
          return;
        }
      }

      const unitPrice = computeServerUnitPrice(product, state.settings);
      serverSubtotal += unitPrice * quantity;
      verifiedItems.push({
        productId,
        title: String(product.title || ''),
        size,
        quantity,
        unitPrice,
        imageUrl: String(product.imageUrl || ''),
        isPreOrder: isPreOrderProduct,
        expectedShippingDate: isPreOrderProduct ? normalizedPre.expectedShippingDate || undefined : undefined,
      });
    }

    serverSubtotal = Number(serverSubtotal.toFixed(2));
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
        : undefined;
    const orderNumber = String(body.orderNumber || `CC-${Math.floor(100000 + Math.random() * 900000)}`);
    const id = String(body.id || `ord-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`);
    const orders = Array.isArray(state.orders) ? state.orders : [];

    const newOrder = {
      id,
      orderNumber,
      customerName,
      customerEmail: body.customerEmail ? String(body.customerEmail).trim() : '',
      phone,
      country: String(body.country || 'Morocco'),
      countryCode: String(body.countryCode || 'MA'),
      dialCode: String(body.dialCode || '+212'),
      city,
      stateRegion: body.stateRegion ? String(body.stateRegion).trim() : '',
      postalCode: body.postalCode ? String(body.postalCode).trim() : '',
      address,
      items: verifiedItems,
      subtotal: serverSubtotal,
      shippingFee: 0,
      discountAmount: 0,
      total: serverSubtotal,
      currency: String(state.settings?.currency || body.currency || 'MAD'),
      paymentMethod,
      paymentStatus,
      transferReference,
      customerReceiptStatus: 'not_sent',
      ownerReceiptStatus: 'not_sent',
      status: 'pending',
      fulfillmentStatus: 'pending',
      isPreOrder: hasPreOrderItem,
      expectedShippingDate: orderExpectedShipDate || undefined,
      preorderCapacityState: hasPreOrderItem ? 'reserved' : 'none',
      inventoryDeducted: false,
      inventoryRestored: false,
      createdAt: new Date().toISOString(),
    };

    state.products = products;
    state.orders = [newOrder, ...orders.filter((o: { id?: string }) => o.id !== id)];
    state.updatedAt = new Date().toISOString();
    saveClubStateFile(state);

    appendOrderHistory({
      orderId: id,
      orderNumber,
      eventType: 'order_created',
      actorRole: 'customer',
      actorEmail: body.customerEmail ? String(body.customerEmail).trim() : undefined,
      details: `${customerName} placed ${hasPreOrderItem ? 'pre-order ' : ''}${
        paymentMethod === 'nardo_pay' ? 'NardoPay' : hasPreOrderItem ? 'WhatsApp Bank Transfer' : 'WhatsApp'
      } order for ${serverSubtotal} ${newOrder.currency} (${verifiedItems.length} item(s)).`,
    });

    emitOwnerNotification({
      type: hasPreOrderItem ? 'preorder_new' : 'order_new',
      category: 'orders',
      title: hasPreOrderItem ? `New Pre-Order — ${orderNumber}` : `New Order — ${orderNumber}`,
      description: `${customerName} • ${serverSubtotal} ${newOrder.currency} • ${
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
      dedupeKey: `${hasPreOrderItem ? 'preorder-new' : 'order-new'}:${orderNumber}`,
    });

    res.json({ ok: true, id, orderNumber, order: newOrder });
  });

  app.post('/api/club/orders/:orderNumber/transfer-reference', (req, res) => {
    const orderNumber = decodeURIComponent(String(req.params.orderNumber || '').trim());
    const transferReference = String(req.body?.transferReference || '').trim().slice(0, 120);
    if (!orderNumber || !transferReference) {
      res.status(400).json({ error: 'Order number and transfer reference are required.' });
      return;
    }
    const state = loadClubStateFile() ?? {};
    const orders = Array.isArray(state.orders) ? [...state.orders] : [];
    const idx = orders.findIndex(
      (o) => String(o.orderNumber || '') === orderNumber || String(o.id || '') === orderNumber
    );
    if (idx === -1) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    const existing = orders[idx];
    const phoneMatch =
      typeof req.body?.phone === 'string' &&
      req.body.phone.trim().length > 0 &&
      req.body.phone.trim() === String(existing.phone || '').trim();
    const emailMatch =
      typeof req.body?.customerEmail === 'string' &&
      req.body.customerEmail.trim().length > 0 &&
      req.body.customerEmail.trim().toLowerCase() ===
        String(existing.customerEmail || '').trim().toLowerCase();
    if (!phoneMatch && !emailMatch) {
      res.status(403).json({ error: 'Verification failed: phone or email does not match order.' });
      return;
    }
    if (String(existing.paymentMethod || '') === 'nardo_pay') {
      res.status(400).json({ error: 'Transfer references apply to manual bank transfer orders only.' });
      return;
    }
    if (String(existing.status || '') === 'cancelled' || String(existing.paymentStatus || '') === 'verified_paid') {
      res.status(400).json({ error: 'Transfer reference can no longer be updated on this order.' });
      return;
    }

    const now = new Date().toISOString();
    orders[idx] = {
      ...existing,
      transferReference,
      paymentStatus: 'payment_submitted',
      updatedAt: now,
    };
    state.orders = orders;
    state.updatedAt = now;
    saveClubStateFile(state);

    const resolvedOrderNum = String(existing.orderNumber || orderNumber);
    appendOrderHistory({
      orderId: String(existing.id || orderNumber),
      orderNumber: resolvedOrderNum,
      eventType: 'transfer_reference_submitted',
      actorRole: 'customer',
      actorEmail: existing.customerEmail ? String(existing.customerEmail) : undefined,
      details: `Customer submitted transfer reference "${transferReference}" for manual verification.`,
    });

    emitOwnerNotification({
      type: 'payment_submitted',
      category: 'payments',
      title: `Transfer Reference Submitted — ${resolvedOrderNum}`,
      description: `${String(existing.customerName || 'Customer')} • Ref: ${transferReference} • Verify bank account manually`,
      orderId: String(existing.id || orderNumber),
      orderNumber: resolvedOrderNum,
      customerLabel: String(existing.customerName || ''),
      targetSection: Boolean(existing.isPreOrder) ? 'preorders' : 'orders',
      dedupeKey: `payment-submitted:${resolvedOrderNum}:${now.slice(0, 16)}`,
    });

    res.json({ ok: true, order: orders[idx] });
  });

  app.get('/api/club/admin/orders', requireAdminOrOwner, (_req, res) => {
    const state = loadClubStateFile() ?? {};
    res.json({ orders: state.orders ?? [] });
  });

  app.get('/api/club/admin/orders/:id/history', requireAdminOrOwner, (req, res) => {
    const orderId = decodeURIComponent(String(req.params.id || '').trim());
    res.json({ history: getOrderHistory(orderId) });
  });

  function releaseLocalPreOrderCapacityOnce(
    state: { products?: Array<Record<string, unknown>> },
    order: Record<string, unknown>
  ): { released: boolean; order: Record<string, unknown> } {
    if (!Boolean(order.isPreOrder) || order.preorderCapacityState !== 'reserved') {
      return { released: false, order };
    }
    const items = Array.isArray(order.items)
      ? (order.items as Array<{ productId?: string; id?: string; quantity?: number; isPreOrder?: boolean }>)
      : [];
    if (Array.isArray(state.products)) {
      state.products = state.products.map((p) => {
        const matched = items.filter(
          (i) => i.isPreOrder !== false && String(i.productId || i.id || '') === String(p.id || '')
        );
        if (matched.length === 0) return p;
        const qty = matched.reduce(
          (sum, i) => sum + Math.max(0, Math.floor(Number(i.quantity) || 0)),
          0
        );
        const pre = normalizeProductPreOrderConfig(p.preOrder);
        return {
          ...p,
          preOrder: {
            ...pre,
            reservedCount: Math.max(0, pre.reservedCount - qty),
          },
        };
      });
    }
    return {
      released: true,
      order: {
        ...order,
        preorderCapacityState: 'released',
      },
    };
  }

  function cancelLocalOrderAtomically(
    orderId: string,
    actor: { role: 'owner' | 'admin'; email?: string },
    reason: string
  ): {
    found: boolean;
    order?: Record<string, unknown>;
    inventoryRestoredNow: boolean;
    alreadyCancelled?: boolean;
  } {
    const state = loadClubStateFile() ?? {};
    const orders = Array.isArray(state.orders) ? [...state.orders] : [];
    const idx = orders.findIndex(
      (o) => String(o.id || '') === orderId || String(o.orderNumber || '') === orderId
    );
    if (idx === -1) {
      return { found: false, inventoryRestoredNow: false };
    }
    const existing = orders[idx];
    if (String(existing.status || '') === 'cancelled') {
      return {
        found: true,
        order: existing,
        inventoryRestoredNow: false,
        alreadyCancelled: true,
      };
    }

    const now = new Date().toISOString();
    const cleanReason = reason.trim() || `Cancelled by ${actor.role}`;
    const shouldRestoreStock = Boolean(existing.inventoryDeducted) && !Boolean(existing.inventoryRestored);

    if (shouldRestoreStock && Array.isArray(state.products)) {
      const items = Array.isArray(existing.items)
        ? (existing.items as Array<{ productId?: string; id?: string; quantity?: number; isPreOrder?: boolean }>)
        : [];
      state.products = state.products.map((p) => {
        const matched = items.filter(
          (i) => !i.isPreOrder && String(i.productId || i.id || '') === String(p.id || '')
        );
        if (matched.length === 0) return p;
        const qty = matched.reduce(
          (sum, i) => sum + Math.max(0, Math.floor(Number(i.quantity) || 0)),
          0
        );
        return { ...p, stock: Math.max(0, (Number(p.stock) || 0) + qty) };
      });
    }

    const capacityRelease = releaseLocalPreOrderCapacityOnce(state, existing);
    const updatedOrder = {
      ...capacityRelease.order,
      status: 'cancelled',
      fulfillmentStatus: 'cancelled',
      inventoryRestored: shouldRestoreStock ? true : Boolean(existing.inventoryRestored),
      cancelledAt: now,
      cancelledBy: actor.email || actor.role,
      cancellationReason: cleanReason,
      updatedAt: now,
    };
    orders[idx] = updatedOrder;
    state.orders = orders;
    state.updatedAt = now;
    saveClubStateFile(state);

    const orderNumber = String(existing.orderNumber || orderId);
    if (capacityRelease.released) {
      appendOrderHistory({
        orderId: String(existing.id || orderId),
        orderNumber,
        eventType: 'preorder_capacity_released',
        actorRole: actor.role,
        actorEmail: actor.email,
        details: 'Released reserved pre-order slot(s) back to availability.',
      });
    }

    appendOrderHistory({
      orderId: String(existing.id || orderId),
      orderNumber,
      eventType: 'order_cancelled',
      actorRole: actor.role,
      actorEmail: actor.email,
      details: `${cleanReason}${
        shouldRestoreStock ? ' • Reserved stock restored to inventory.' : ''
      }`,
      metadata: {
        previousStatus: existing.status,
        paymentStatus: existing.paymentStatus,
        inventoryRestored: shouldRestoreStock,
      },
    });

    emitOwnerNotification({
      type: 'order_cancelled',
      category: 'cancellations',
      title: `Order Cancelled — ${orderNumber}`,
      description: `${String(existing.customerName || 'Customer')} • ${cleanReason}`,
      orderId: String(existing.id || orderId),
      orderNumber,
      customerLabel: String(existing.customerName || ''),
      targetSection: Boolean(existing.isPreOrder) ? 'preorders' : 'orders',
      dedupeKey: `order-cancelled:${orderNumber}`,
    });

    return {
      found: true,
      order: updatedOrder,
      inventoryRestoredNow: shouldRestoreStock,
    };
  }

  app.post('/api/club/admin/orders/:id/confirm', requireAdminOrOwner, (req, res) => {
    const orderId = decodeURIComponent(String(req.params.id || '').trim());
    const staffToken = extractToken(req, ['admin', 'owner'])!;
    const state = loadClubStateFile() ?? {};
    const orders = Array.isArray(state.orders) ? [...state.orders] : [];
    const idx = orders.findIndex(
      (o) => String(o.id || '') === orderId || String(o.orderNumber || '') === orderId
    );
    if (idx === -1) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    const existing = orders[idx];
    if (String(existing.status || '') === 'cancelled') {
      res.status(400).json({ error: 'Cancelled orders cannot be confirmed.' });
      return;
    }
    const now = new Date().toISOString();
    orders[idx] = {
      ...existing,
      status: 'confirmed',
      fulfillmentStatus: existing.isPreOrder ? 'preorder_confirmed' : 'confirmed',
      updatedAt: now,
    };
    state.orders = orders;
    state.updatedAt = now;
    saveClubStateFile(state);

    const orderNumber = String(existing.orderNumber || orderId);
    appendOrderHistory({
      orderId: String(existing.id || orderId),
      orderNumber,
      eventType: 'order_confirmed',
      actorRole: staffToken.role,
      actorEmail: staffToken.email,
      details: `Order confirmed for fulfillment by ${staffToken.email || staffToken.role}.`,
    });

    emitOwnerNotification({
      type: 'order_confirmed',
      category: 'orders',
      title: `Order Confirmed — ${orderNumber}`,
      description: `${String(existing.customerName || 'Customer')} • Confirmed by ${staffToken.role}.`,
      orderId: String(existing.id || orderId),
      orderNumber,
      customerLabel: String(existing.customerName || ''),
      targetSection: Boolean(existing.isPreOrder) ? 'preorders' : 'orders',
      dedupeKey: `order-confirmed:${orderNumber}:${now.slice(0, 16)}`,
    });

    res.json({ ok: true, order: orders[idx] });
  });

  app.post('/api/club/admin/orders/:id/cancel', requireAdminOrOwner, (req, res) => {
    const orderId = decodeURIComponent(String(req.params.id || '').trim());
    const staffToken = extractToken(req, ['admin', 'owner'])!;
    const reason = typeof req.body?.reason === 'string' ? req.body.reason : '';
    const result = cancelLocalOrderAtomically(
      orderId,
      { role: staffToken.role === 'owner' ? 'owner' : 'admin', email: staffToken.email },
      reason
    );
    if (!result.found) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    res.json({
      ok: true,
      order: result.order,
      inventoryRestoredNow: result.inventoryRestoredNow,
      alreadyCancelled: Boolean(result.alreadyCancelled),
    });
  });

  app.post('/api/club/admin/orders/:id/verify-manual-payment', requireAdminOrOwner, (req, res) => {
    const orderId = decodeURIComponent(String(req.params.id || '').trim());
    const staffToken = extractToken(req, ['admin', 'owner'])!;
    const state = loadClubStateFile() ?? {};
    const orders = Array.isArray(state.orders) ? [...state.orders] : [];
    const idx = orders.findIndex(
      (o) => String(o.id || '') === orderId || String(o.orderNumber || '') === orderId
    );
    if (idx === -1) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    const existing = orders[idx];
    if (String(existing.paymentMethod || '') === 'nardo_pay') {
      res.status(400).json({ error: 'NardoPay payments cannot be manually bypassed; verify through NardoPay.' });
      return;
    }
    if (String(existing.status || '') === 'cancelled') {
      res.status(400).json({ error: 'Cancelled orders cannot be marked paid.' });
      return;
    }
    if (String(existing.paymentStatus || '') === 'payment_rejected') {
      res.status(400).json({ error: 'Rejected payments cannot be marked paid.' });
      return;
    }
    if (String(existing.paymentStatus || '') === 'verified_paid') {
      res.json({ ok: true, alreadyVerified: true, order: existing });
      return;
    }

    const now = new Date().toISOString();
    const orderNumber = String(existing.orderNumber || orderId);
    const ref =
      (typeof req.body?.transferReference === 'string' && req.body.transferReference.trim()) ||
      (existing.transferReference ? String(existing.transferReference) : '') ||
      `BANK-${orderNumber}`;
    const isPreOrder = Boolean(existing.isPreOrder);

    if (!Boolean(existing.inventoryDeducted) && Array.isArray(state.products)) {
      const orderItems = Array.isArray(existing.items)
        ? (existing.items as Array<{ productId?: string; id?: string; quantity?: number; isPreOrder?: boolean }>)
        : [];
      state.products = state.products.map((p) => {
        const matched = orderItems.filter(
          (i) => !i.isPreOrder && String(i.productId || i.id || '') === String(p.id || '')
        );
        if (matched.length === 0) return p;
        const totalQty = matched.reduce(
          (sum, i) => sum + Math.max(0, Math.floor(Number(i.quantity) || 0)),
          0
        );
        return { ...p, stock: Math.max(0, (Number(p.stock) || 0) - totalQty) };
      });
    }

    const nextFulfillment =
      !existing.fulfillmentStatus || existing.fulfillmentStatus === 'pending'
        ? isPreOrder
          ? 'preorder_confirmed'
          : 'confirmed'
        : existing.fulfillmentStatus;

    orders[idx] = {
      ...existing,
      paymentStatus: 'verified_paid',
      paymentVerifiedAt: now,
      paymentReference: ref,
      transferReference: ref,
      status: existing.status === 'pending' ? 'paid' : existing.status,
      fulfillmentStatus: nextFulfillment,
      inventoryDeducted: true,
      updatedAt: now,
    };
    state.orders = orders;
    state.updatedAt = now;
    saveClubStateFile(state);

    appendOrderHistory({
      orderId: String(existing.id || orderId),
      orderNumber,
      eventType: 'manual_payment_verified',
      actorRole: staffToken.role,
      actorEmail: staffToken.email,
      details: `Bank transfer payment manually verified by ${staffToken.email || staffToken.role} (Ref: ${ref}).${
        typeof req.body?.note === 'string' && req.body.note.trim() ? ` Note: ${req.body.note.trim()}` : ''
      }`,
    });

    emitOwnerNotification({
      type: 'payment_verified',
      category: 'payments',
      title: `Manual Payment Verified — ${orderNumber}`,
      description: `${String(existing.customerName || 'Customer')} • Ref ${ref} • Verified by ${staffToken.role}`,
      orderId: String(existing.id || orderId),
      orderNumber,
      customerLabel: String(existing.customerName || ''),
      targetSection: isPreOrder ? 'preorders' : 'orders',
      dedupeKey: `manual-payment-verified:${orderNumber}`,
    });

    res.json({ ok: true, order: orders[idx] });
  });

  app.post('/api/club/admin/orders/:id/reject-payment', requireAdminOrOwner, (req, res) => {
    const orderId = decodeURIComponent(String(req.params.id || '').trim());
    const staffToken = extractToken(req, ['admin', 'owner'])!;
    const cleanReason =
      typeof req.body?.reason === 'string' && req.body.reason.trim()
        ? req.body.reason.trim().slice(0, 280)
        : 'Bank transfer could not be verified.';

    const state = loadClubStateFile() ?? {};
    const orders = Array.isArray(state.orders) ? [...state.orders] : [];
    const idx = orders.findIndex(
      (o) => String(o.id || '') === orderId || String(o.orderNumber || '') === orderId
    );
    if (idx === -1) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    const existing = orders[idx];
    if (String(existing.paymentStatus || '') === 'verified_paid') {
      res.status(400).json({ error: 'Verified paid orders cannot have payment rejected.' });
      return;
    }
    if (String(existing.status || '') === 'cancelled') {
      res.status(400).json({ error: 'Cancelled orders cannot be modified.' });
      return;
    }

    const now = new Date().toISOString();
    const capacityRelease = releaseLocalPreOrderCapacityOnce(state, existing);
    orders[idx] = {
      ...capacityRelease.order,
      paymentStatus: 'payment_rejected',
      paymentRejectionReason: cleanReason,
      paymentRejectedAt: now,
      fulfillmentStatus: 'pending',
      updatedAt: now,
    };
    state.orders = orders;
    state.updatedAt = now;
    saveClubStateFile(state);

    const orderNumber = String(existing.orderNumber || orderId);
    appendOrderHistory({
      orderId: String(existing.id || orderId),
      orderNumber,
      eventType: 'payment_rejected',
      actorRole: staffToken.role,
      actorEmail: staffToken.email,
      details: `Payment rejected by ${staffToken.email || staffToken.role}: ${cleanReason}${
        capacityRelease.released ? ' • Pre-order slot released.' : ''
      }`,
    });

    emitOwnerNotification({
      type: 'payment_rejected',
      category: 'payments',
      title: `Payment Rejected — ${orderNumber}`,
      description: `${String(existing.customerName || 'Customer')} • ${cleanReason}`,
      orderId: String(existing.id || orderId),
      orderNumber,
      customerLabel: String(existing.customerName || ''),
      targetSection: Boolean(existing.isPreOrder) ? 'preorders' : 'orders',
      dedupeKey: `payment-rejected:${orderNumber}:${now.slice(0, 16)}`,
    });

    res.json({ ok: true, capacityReleased: capacityRelease.released, order: orders[idx] });
  });

  app.patch('/api/club/admin/orders/:id', requireAdminOrOwner, (req, res) => {
    const orderId = decodeURIComponent(String(req.params.id || '').trim());
    const status = req.body?.status ? String(req.body.status).trim() : '';
    const fulfillmentStatus = req.body?.fulfillmentStatus
      ? String(req.body.fulfillmentStatus).trim()
      : '';
    const paymentStatus = req.body?.paymentStatus ? String(req.body.paymentStatus).trim() : '';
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
      typeof req.body?.transferReference !== 'string'
    ) {
      res.status(400).json({ error: 'Valid order status or fulfillmentStatus is required.' });
      return;
    }
    if (status && !allowedStatus.has(status)) {
      res.status(400).json({ error: 'Valid order status is required.' });
      return;
    }
    if (fulfillmentStatus && !allowedFulfillment.has(fulfillmentStatus)) {
      res.status(400).json({ error: 'Valid fulfillmentStatus is required.' });
      return;
    }
    if (paymentStatus) {
      if (paymentStatus === 'verified_paid') {
        res.status(400).json({
          error: 'Use manual payment verification or NardoPay webhook to mark an order verified_paid.',
        });
        return;
      }
      if (!allowedPaymentPatch.has(paymentStatus)) {
        res.status(400).json({ error: 'Invalid paymentStatus.' });
        return;
      }
    }

    const staffToken = extractToken(req, ['admin', 'owner'])!;
    if (status === 'cancelled' || fulfillmentStatus === 'cancelled') {
      const reason = typeof req.body?.reason === 'string' ? req.body.reason : '';
      const result = cancelLocalOrderAtomically(
        orderId,
        { role: staffToken.role === 'owner' ? 'owner' : 'admin', email: staffToken.email },
        reason
      );
      if (!result.found) {
        res.status(404).json({ error: 'Order not found.' });
        return;
      }
      res.json({
        ok: true,
        order: result.order,
        inventoryRestoredNow: result.inventoryRestoredNow,
      });
      return;
    }

    const state = loadClubStateFile() ?? {};
    const orders = Array.isArray(state.orders) ? state.orders : [];
    const idx = orders.findIndex(
      (o) => String(o.id || '') === orderId || String(o.orderNumber || '') === orderId
    );
    if (idx === -1) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    if (String(orders[idx].status || '') === 'cancelled') {
      res.status(400).json({
        error: 'Cancelled orders cannot be transitioned back to active fulfillment.',
      });
      return;
    }
    const prevStatus = String(orders[idx].status || 'pending');
    const prevFulfillment = String(orders[idx].fulfillmentStatus || 'pending');
    const nextStatus = status || prevStatus;
    const nextFulfillment =
      fulfillmentStatus || (status && allowedFulfillment.has(status) ? status : prevFulfillment);
    const nextPaymentStatus = paymentStatus || String(orders[idx].paymentStatus || 'pending_verification');
    const nextTransferRef =
      typeof req.body?.transferReference === 'string'
        ? req.body.transferReference.trim().slice(0, 120) || undefined
        : orders[idx].transferReference;

    let updatedOrder: Record<string, unknown> = {
      ...orders[idx],
      status: nextStatus,
      fulfillmentStatus: nextFulfillment,
      paymentStatus: nextPaymentStatus,
      transferReference: nextTransferRef,
      updatedAt: new Date().toISOString(),
    };
    if (nextPaymentStatus === 'expired' || nextPaymentStatus === 'payment_rejected') {
      updatedOrder = releaseLocalPreOrderCapacityOnce(state, updatedOrder).order;
    }

    orders[idx] = updatedOrder;
    state.orders = orders;
    state.updatedAt = new Date().toISOString();
    saveClubStateFile(state);

    appendOrderHistory({
      orderId: String(orders[idx].id || orderId),
      orderNumber: String(orders[idx].orderNumber || orderId),
      eventType: 'status_updated',
      actorRole: staffToken.role,
      actorEmail: staffToken.email,
      details: `Order updated (${prevStatus}/${prevFulfillment} -> ${nextStatus}/${nextFulfillment}).`,
    });

    if (
      Boolean(orders[idx].isPreOrder) &&
      prevFulfillment !== 'shipped' &&
      nextFulfillment === 'shipped'
    ) {
      const orderNum = String(orders[idx].orderNumber || orderId);
      emitOwnerNotification({
        type: 'preorder_shipped',
        category: 'orders',
        title: `Pre-Order Shipped — ${orderNum}`,
        description: `${String(orders[idx].customerName || 'Customer')} • Marked Shipped by ${staffToken.role}`,
        orderId: String(orders[idx].id || orderId),
        orderNumber: orderNum,
        customerLabel: String(orders[idx].customerName || ''),
        targetSection: 'preorders',
        dedupeKey: `preorder-shipped:${orderNum}`,
      });
    }

    res.json({ ok: true, order: orders[idx] });
  });

  app.post('/api/club/early-access/register', (req, res) => {
    const { contact, type, countryCode, countryName, dialCode } = req.body ?? {};
    const clean = String(contact || '').trim().toLowerCase();
    if (!clean) {
      res.status(400).json({ error: 'Valid contact is required.' });
      return;
    }
    const state = loadClubStateFile() ?? {};
    const subs = Array.isArray(state.subscribers) ? state.subscribers : [];
    const existingIdx = subs.findIndex((s: { contact?: string }) => s.contact?.toLowerCase() === clean);
    const newSub = {
      id: `sub-${Date.now()}`,
      contact: clean,
      type: type === 'phone' ? 'phone' : 'email',
      countryCode,
      countryName,
      dialCode,
      status: 'pending',
      createdAt: new Date().toISOString(),
    };
    if (existingIdx !== -1) {
      subs[existingIdx] = { ...subs[existingIdx], ...newSub, id: subs[existingIdx].id };
    } else {
      subs.unshift(newSub);
    }
    state.subscribers = subs;
    saveClubStateFile(state);
    res.json({ ok: true, id: existingIdx !== -1 ? subs[existingIdx].id : newSub.id });
  });

  app.get('/api/club/admin/subscribers', requireAdminOrOwner, (_req, res) => {
    const state = loadClubStateFile() ?? {};
    res.json({ subscribers: state.subscribers ?? [] });
  });

  app.patch('/api/club/admin/subscribers/:id', requireAdminOrOwner, (req, res) => {
    const subId = decodeURIComponent(String(req.params.id || '').trim());
    const staffToken = extractToken(req, ['admin', 'owner'])!;
    const state = loadClubStateFile() ?? {};
    const subs = Array.isArray(state.subscribers) ? state.subscribers : [];
    const idx = subs.findIndex((s) => String(s.id || '') === subId);
    if (idx === -1) {
      res.status(404).json({ error: 'Subscriber not found.' });
      return;
    }
    const existing = subs[idx] as Record<string, unknown>;
    const patch = req.body ?? {};
    const prevStatus = String(existing.status || 'pending');
    subs[idx] = {
      ...existing,
      ...(patch.status && ['pending', 'approved', 'rejected'].includes(patch.status)
        ? { status: patch.status }
        : {}),
      ...(typeof patch.codeSent === 'boolean' ? { codeSent: patch.codeSent } : {}),
      ...(typeof patch.sentCode === 'string' ? { sentCode: patch.sentCode } : {}),
      ...(typeof patch.emailStatus === 'string' ? { emailStatus: patch.emailStatus } : {}),
      ...(typeof patch.resendMessage === 'string' ? { resendMessage: patch.resendMessage } : {}),
      ...(patch.codeSent ? { lastSentAt: new Date().toISOString() } : {}),
    };
    state.subscribers = subs;
    saveClubStateFile(state);

    const contact = String(existing.contact || '');
    if (patch.status === 'approved' && prevStatus !== 'approved') {
      emitOwnerNotification({
        type: 'early_access_approved',
        category: 'early_access',
        title: 'Early Access Approved',
        description: `${contact} approved by ${staffToken.role}.`,
        subscriberId: subId,
        customerLabel: contact,
        targetSection: 'early_access',
      });
    }
    if (patch.emailStatus === 'sent') {
      emitOwnerNotification({
        type: 'early_access_email_sent',
        category: 'early_access',
        title: 'Early Access Email Sent',
        description: `Passcode ${typeof patch.sentCode === 'string' ? patch.sentCode : ''} delivered to ${contact}.`,
        subscriberId: subId,
        customerLabel: contact,
        targetSection: 'early_access',
      });
    } else if (patch.emailStatus === 'failed') {
      emitOwnerNotification({
        type: 'early_access_email_failed',
        category: 'email_errors',
        title: 'Early Access Email Failed',
        description: `Failed sending code to ${contact}: ${
          typeof patch.resendMessage === 'string' ? patch.resendMessage : 'Resend error'
        }`,
        subscriberId: subId,
        customerLabel: contact,
        targetSection: 'early_access',
      });
    }

    res.json({ ok: true, subscriber: subs[idx] });
  });

  app.delete('/api/club/admin/subscribers/:id', requireAdminOrOwner, (req, res) => {
    const subId = decodeURIComponent(String(req.params.id || '').trim());
    const state = loadClubStateFile() ?? {};
    const subs = Array.isArray(state.subscribers) ? state.subscribers : [];
    state.subscribers = subs.filter((s) => String(s.id || '') !== subId);
    saveClubStateFile(state);
    res.json({ ok: true, deletedId: subId });
  });

  app.post('/api/club/admin/upload', requireAdmin, (req, res) => {
    const { dataUrl, prefix } = req.body ?? {};
    if (typeof dataUrl !== 'string') {
      res.status(400).json({ error: 'Missing image payload.' });
      return;
    }
    const match = /^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
    if (!match) {
      res.status(400).json({ error: 'Use PNG, JPG, or WEBP image files.' });
      return;
    }
    const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.length > 10 * 1024 * 1024) {
      res.status(400).json({ error: 'Image must be smaller than 10 MB.' });
      return;
    }
    if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    const safePrefix = String(prefix || 'club').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 20) || 'club';
    const filename = `${safePrefix}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${ext}`;
    const target = path.resolve(UPLOADS_DIR, filename);
    if (!target.startsWith(UPLOADS_DIR + path.sep)) {
      res.status(400).json({ error: 'Invalid upload target.' });
      return;
    }
    fs.writeFileSync(target, buffer);
    const existingState = loadClubStateFile() ?? {};
    const existingLibrary = Array.isArray(existingState.assetLibrary)
      ? existingState.assetLibrary
      : [];
    const assetEntry: AssetLibraryItem = {
      key: filename,
      filename,
      url: `/api/uploads/${filename}`,
      size: buffer.length,
      contentType: `image/${ext === 'jpg' ? 'jpeg' : ext}`,
      uploadedAt: new Date().toISOString(),
      provider: 'local',
      inUse: false,
      usageRefs: [],
    };
    saveClubStateFile({
      ...existingState,
      assetLibrary: [
        assetEntry,
        ...existingLibrary.filter((i) => i.filename !== filename),
      ].slice(0, 250),
    });
    res.json({ ok: true, url: `/api/uploads/${filename}`, filename, size: buffer.length });
  });

  // Server-side Resend Email Dispatch Proxy (protected — admin or owner only)
  app.post('/api/club/resend/send', requireAdminOrOwner, async (req, res) => {
    const {
      to,
      from,
      subject,
      html,
      text,
      orderId,
      orderNumber,
      receiptTarget,
      purpose,
    } = req.body ?? {};
    if (!isValidEmail(to)) {
      res.status(400).json({ sent: false, error: 'Valid recipient email is required.' });
      return;
    }

    const staffToken = extractToken(req, ['admin', 'owner'])!;
    const isTest = Boolean(req.body?.isTest);
    const secrets = loadSecrets();
    const apiKey = getEffectiveResendKey(secrets);

    const recordLocalOrderReceipt = (status: 'sent' | 'failed', errMsg?: string) => {
      if (!orderId || (receiptTarget !== 'customer' && receiptTarget !== 'owner')) return;
      const state = loadClubStateFile() ?? {};
      const orders = Array.isArray(state.orders) ? [...state.orders] : [];
      const idx = orders.findIndex(
        (o) => String(o.id || '') === String(orderId) || String(o.orderNumber || '') === String(orderId)
      );
      if (idx !== -1) {
        orders[idx] = {
          ...orders[idx],
          ...(receiptTarget === 'owner'
            ? { ownerReceiptStatus: status, ownerReceiptError: errMsg }
            : { customerReceiptStatus: status, customerReceiptError: errMsg }),
          updatedAt: new Date().toISOString(),
        };
        state.orders = orders;
        saveClubStateFile(state);
      }
      appendOrderHistory({
        orderId: String(orderId),
        orderNumber: String(orderNumber || orderId),
        eventType: status === 'sent' ? 'email_sent' : 'email_failed',
        actorRole: staffToken.role,
        actorEmail: staffToken.email,
        details:
          status === 'sent'
            ? `${receiptTarget} receipt email sent to ${to.trim()}.`
            : `${receiptTarget} receipt email failed: ${errMsg || 'Error'}`,
      });
    };

    if (!apiKey) {
      const failMsg = 'RESEND_API_KEY is not configured in server Secrets.';
      if (!isTest) {
        recordLocalOrderReceipt('failed', failMsg);
        emitOwnerNotification({
          type: purpose === 'early_access' ? 'early_access_email_failed' : 'email_failed',
          category: 'email_errors',
          title: 'Email Dispatch Not Sent (Missing Key)',
          description: `To ${to.trim()}: ${failMsg}`,
          orderId: typeof orderId === 'string' ? orderId : undefined,
          orderNumber: typeof orderNumber === 'string' ? orderNumber : undefined,
          customerLabel: to.trim(),
          targetSection: purpose === 'early_access' ? 'early_access' : 'orders',
        });
      }
      res.json({
        sent: false,
        reason: failMsg,
      });
      return;
    }

    const envFrom = (process.env.RESEND_FROM_EMAIL || '').trim();
    const sender =
      (typeof from === 'string' && from.trim()) ||
      envFrom ||
      'CRESCENT CLUB® <onboarding@resend.dev>';
    const mailSubject =
      typeof subject === 'string' && subject.trim()
        ? subject.trim()
        : 'CRESCENT CLUB® — Notification';
    const mailHtml =
      typeof html === 'string' && html.trim()
        ? html
        : '<p>CRESCENT CLUB®</p>';

    try {
      const resendRes = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: sender,
          to: [to.trim()],
          subject: mailSubject,
          html: mailHtml,
          text: typeof text === 'string' ? text : undefined,
        }),
      });
      const data = (await resendRes.json().catch(() => ({}))) as { id?: string; message?: string };
      if (!resendRes.ok) {
        const errMsg = data.message || `Resend returned ${resendRes.status}`;
        if (!isTest) {
          recordLocalOrderReceipt('failed', errMsg);
          emitOwnerNotification({
            type: purpose === 'early_access' ? 'early_access_email_failed' : 'email_failed',
            category: 'email_errors',
            title: `Email Failed (${String(orderNumber || to.trim())})`,
            description: `Failed sending "${mailSubject}" to ${to.trim()}: ${errMsg}`,
            orderId: typeof orderId === 'string' ? orderId : undefined,
            orderNumber: typeof orderNumber === 'string' ? orderNumber : undefined,
            customerLabel: to.trim(),
            targetSection: purpose === 'early_access' ? 'early_access' : 'orders',
          });
        }
        res.status(502).json({
          sent: false,
          error: errMsg,
        });
        return;
      }

      if (!isTest) {
        recordLocalOrderReceipt('sent');
        if (purpose === 'order_receipt' || orderId) {
          emitOwnerNotification({
            type: 'order_email_sent',
            category: 'orders',
            title: `Order Email Sent — ${String(orderNumber || to.trim())}`,
            description: `Receipt delivered to ${to.trim()} via Resend.`,
            orderId: typeof orderId === 'string' ? orderId : undefined,
            orderNumber: typeof orderNumber === 'string' ? orderNumber : undefined,
            customerLabel: to.trim(),
            targetSection: 'orders',
          });
        }
      }
      res.json({ sent: true, id: data.id || '' });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Failed to reach Resend API.';
      if (!isTest) {
        recordLocalOrderReceipt('failed', errMsg);
        emitOwnerNotification({
          type: purpose === 'early_access' ? 'early_access_email_failed' : 'email_failed',
          category: 'email_errors',
          title: 'Email Network Error',
          description: `Could not reach Resend API for ${to.trim()}: ${errMsg}`,
          orderId: typeof orderId === 'string' ? orderId : undefined,
          orderNumber: typeof orderNumber === 'string' ? orderNumber : undefined,
          customerLabel: to.trim(),
          targetSection: purpose === 'early_access' ? 'early_access' : 'orders',
        });
      }
      res.status(502).json({
        sent: false,
        error: errMsg,
      });
    }
  });

  const DEFAULT_NARDO_PAYMENT_LINK_API =
    'https://mczqwqsvumfsneoknlep.supabase.co/functions/v1/create-payment-link-api';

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

  // NardoPay Direct Checkout Session Builder (uses authoritative order total/currency when present)
  app.post('/api/club/nardo/checkout', async (req, res) => {
    const {
      checkoutUrl,
      orderNumber,
      amount,
      currency,
      customerName,
      customerEmail,
      phone,
      country,
      city,
      itemsSummary,
    } = req.body ?? {};

    const cleanOrderNo = String(orderNumber || `CC-${Date.now()}`).trim();
    const state = loadClubStateFile() ?? {};
    const existingOrder = (Array.isArray(state.orders) ? state.orders : []).find(
      (o) => String(o.orderNumber || '') === cleanOrderNo
    );
    const authoritativeAmount = existingOrder
      ? Math.max(0, Number(existingOrder.total) || 0)
      : Math.max(0, Number(amount) || 0);
    const authoritativeCurrency = existingOrder
      ? String(existingOrder.currency || 'MAD')
      : String(currency || 'MAD');

    const secrets = loadSecrets();
    const nardoApiKey = getEffectiveNardoKey(secrets);
    const apiEndpoint =
      (
        process.env.NARDO_PAY_API_ENDPOINT ||
        process.env.NARDOPAY_API_ENDPOINT ||
        ''
      ).trim() || DEFAULT_NARDO_PAYMENT_LINK_API;

    if (nardoApiKey) {
      try {
        const cleanSummary = typeof itemsSummary === 'string' ? itemsSummary.trim() : '';
        const nardoRes = await fetch(apiEndpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${nardoApiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            link_type: 'payment',
            product_name: `CRESCENT CLUB® ${cleanOrderNo}`,
            amount_mode: 'fixed',
            amount: authoritativeAmount,
            currency: authoritativeCurrency,
            description: cleanSummary
              ? `Order ${cleanOrderNo} — ${cleanSummary}`.slice(0, 240)
              : `CRESCENT CLUB® Order ${cleanOrderNo}`,
            metadata: {
              order_id: cleanOrderNo,
              order_number: cleanOrderNo,
              currency: authoritativeCurrency,
              customer_name: String(customerName || ''),
              customer_email: String(customerEmail || ''),
              phone: String(phone || ''),
              country: String(country || ''),
              city: String(city || ''),
            },
          }),
        });

        const data = (await nardoRes.json().catch(() => ({}))) as {
          url?: string;
          link_id?: string;
          link_code?: string;
          error?: string;
          message?: string;
        };

        if (nardoRes.ok && data.url) {
          res.json({
            configured: true,
            mode: 'api_payment_link',
            linkId: data.link_id || '',
            linkCode: data.link_code || '',
            redirectUrl: forceCheckoutOnlyUrl(data.url),
          });
          return;
        }

        const apiError = data.error || data.message || `NardoPay API returned ${nardoRes.status}`;
        const fallbackBase =
          (typeof checkoutUrl === 'string' ? checkoutUrl.trim() : '') ||
          getEffectiveNardoCheckoutUrl();
        if (!fallbackBase) {
          res.status(502).json({ configured: false, redirectUrl: '', error: apiError });
          return;
        }
      } catch (err) {
        const fallbackBase =
          (typeof checkoutUrl === 'string' ? checkoutUrl.trim() : '') ||
          getEffectiveNardoCheckoutUrl();
        if (!fallbackBase) {
          res.status(502).json({
            configured: false,
            redirectUrl: '',
            error: err instanceof Error ? err.message : 'Failed to create NardoPay checkout session.',
          });
          return;
        }
      }
    }

    const baseUrl =
      (typeof checkoutUrl === 'string' ? checkoutUrl.trim() : '') || getEffectiveNardoCheckoutUrl();
    if (!baseUrl) {
      res.json({ configured: false, redirectUrl: '' });
      return;
    }
    try {
      const url = new URL(forceCheckoutOnlyUrl(baseUrl));
      url.searchParams.set('reference', cleanOrderNo);
      url.searchParams.set('amount', String(authoritativeAmount));
      url.searchParams.set('currency', authoritativeCurrency);
      if (customerName) url.searchParams.set('customer_name', String(customerName));
      if (customerEmail) url.searchParams.set('email', String(customerEmail));
      if (phone) url.searchParams.set('phone', String(phone));
      if (country) url.searchParams.set('country', String(country));
      if (city) url.searchParams.set('city', String(city));
      res.json({ configured: true, mode: 'direct_url', redirectUrl: url.toString() });
    } catch {
      res.status(400).json({ configured: false, redirectUrl: '', error: 'Invalid NardoPay checkout URL.' });
    }
  });

  // NardoPay Payment Verification & Webhook (strict webhook or provider endpoint for nardo_pay)
  const handleNardoVerifyOrWebhook = async (req: express.Request, res: express.Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const orderNumber = String(body.orderNumber || body.order_number || body.reference || '').trim();
    if (!orderNumber) {
      res.status(400).json({ verified: false, error: 'Order number is required.' });
      return;
    }

    const secrets = loadSecrets();
    const nardoSecret = getEffectiveNardoWebhookSecret(secrets);
    const staffToken = extractToken(req, ['admin', 'owner']);
    const headerSig = String(
      req.headers['x-nardopay-signature'] || req.headers['x-webhook-signature'] || ''
    ).trim();
    const providedSig = String(body.signature || headerSig || '').trim();

    let webhookVerified = false;
    if (nardoSecret && providedSig) {
      const payloadStr = `${orderNumber}:${body.amount ?? ''}:${body.currency ?? ''}:${body.transactionRef ?? ''}`;
      const expectedPayloadSig = crypto
        .createHmac('sha256', nardoSecret)
        .update(payloadStr)
        .digest('hex');
      const rawBody = (req as express.Request & { rawBody?: string }).rawBody || '';
      const expectedRawSig = rawBody
        ? crypto.createHmac('sha256', nardoSecret).update(rawBody).digest('hex')
        : '';

      webhookVerified =
        timingSafeStrEqual(providedSig.toLowerCase(), expectedPayloadSig.toLowerCase()) ||
        Boolean(expectedRawSig && timingSafeStrEqual(providedSig.toLowerCase(), expectedRawSig.toLowerCase()));

      if (!webhookVerified) {
        emitOwnerNotification({
          type: 'payment_failed',
          category: 'payments',
          title: `Payment Verification Failed: ${orderNumber}`,
          description: 'Invalid NardoPay verification signature received.',
          orderNumber,
          targetSection: 'orders',
        });
        res.status(403).json({ verified: false, error: 'Invalid NardoPay verification signature.' });
        return;
      }
    }

    if (!webhookVerified && !staffToken) {
      res.status(403).json({
        verified: false,
        error:
          'Payment has not been verified by NardoPay webhook yet. Verify via signed NardoPay webhook or Admin/Owner dashboard.',
      });
      return;
    }

    const state = loadClubStateFile() ?? {};
    const orders = Array.isArray(state.orders) ? [...state.orders] : [];
    const orderIdx = orders.findIndex((o) => String(o.orderNumber || '') === orderNumber);
    if (orderIdx === -1) {
      res.status(404).json({ verified: false, error: 'Order not found.' });
      return;
    }

    const order = orders[orderIdx];
    const now = new Date().toISOString();
    const ref = String(body.transactionRef || body.transaction_id || `VERIFIED-${orderNumber}`);
    const webhookStatus = String(body.status || '').toLowerCase();

    if (webhookVerified && (webhookStatus === 'failed' || webhookStatus === 'cancelled')) {
      orders[orderIdx] = { ...order, paymentStatus: 'failed', updatedAt: now };
      state.orders = orders;
      state.updatedAt = now;
      saveClubStateFile(state);
      appendOrderHistory({
        orderId: String(order.id || orderNumber),
        orderNumber,
        eventType: 'payment_failed',
        actorRole: 'nardopay_webhook',
        details: `NardoPay reported payment ${webhookStatus}.`,
      });
      emitOwnerNotification({
        type: 'payment_failed',
        category: 'payments',
        title: `Payment Failed — ${orderNumber}`,
        description: `${String(order.customerName || 'Customer')} • NardoPay status: ${webhookStatus}.`,
        orderId: String(order.id || orderNumber),
        orderNumber,
        targetSection: 'orders',
      });
      res.json({ verified: false, status: 'failed', orderNumber });
      return;
    }

    if (!webhookVerified && String(order.paymentStatus) === 'verified_paid') {
      res.json({
        verified: true,
        verificationMode: 'provider_webhook_hmac',
        reference: String(order.paymentReference || ref),
        verifiedAt: String(order.paymentVerifiedAt || now),
        inventoryDeductedNow: false,
        alreadyVerified: true,
      });
      return;
    }

    const isNardoMethod = String(order.paymentMethod || 'nardo_pay') === 'nardo_pay';
    let verificationMode = webhookVerified ? 'provider_webhook_hmac' : 'provider_api_verified';

    if (!webhookVerified && isNardoMethod) {
      const verifyEndpoint = (
        process.env.NARDO_PAY_VERIFICATION_ENDPOINT ||
        process.env.NARDOPAY_VERIFICATION_ENDPOINT ||
        ''
      ).trim();
      const nardoKey = getEffectiveNardoKey(secrets);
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
            Math.abs(Number(pData.amount) - Number(order.total || 0)) <= 0.01;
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
        res.status(422).json({
          verified: false,
          awaitingWebhook: true,
          error:
            'Payment cannot be marked paid yet. Awaiting signed NardoPay webhook or confirmed NardoPay server verification.',
        });
        return;
      }
    } else if (!webhookVerified && !isNardoMethod) {
      verificationMode = `staff_${staffToken!.role}_whatsapp_reconciled`;
    }

    if (webhookVerified && body.amount !== undefined) {
      const expectedTotal = Number(order.total) || 0;
      const paidAmount = Number(body.amount);
      if (!Number.isFinite(paidAmount) || Math.abs(paidAmount - expectedTotal) > 0.01) {
        res.status(400).json({ verified: false, error: 'Webhook amount does not match order total.' });
        return;
      }
    }

    const alreadyDeducted = Boolean(order.inventoryDeducted);
    let inventoryDeductedNow = false;
    const isPreOrder = Boolean(order.isPreOrder);

    if (!alreadyDeducted) {
      inventoryDeductedNow = true;
      const orderItems = Array.isArray(order.items)
        ? (order.items as Array<{ productId?: string; id?: string; quantity?: number; isPreOrder?: boolean }>)
        : [];
      if (Array.isArray(state.products)) {
        state.products = state.products.map((p) => {
          const matchedItems = orderItems.filter(
            (i) => !i.isPreOrder && String(i.productId || i.id || '') === String(p.id || '')
          );
          if (matchedItems.length === 0) return p;
          const totalQty = matchedItems.reduce(
            (sum, i) => sum + Math.max(0, Math.floor(Number(i.quantity) || 0)),
            0
          );
          const nextStock = Math.max(0, (Number(p.stock) || 0) - totalQty);
          if (nextStock <= 3) {
            emitOwnerNotification({
              type: 'low_stock',
              category: 'orders',
              title:
                nextStock === 0
                  ? `Sold Out — ${String(p.title)}`
                  : `Low Stock (${nextStock} left) — ${String(p.title)}`,
              description: `${String(p.title)} reached ${nextStock} unit(s) after order ${orderNumber}.`,
              targetSection: 'products',
              dedupeKey: `low-stock:${String(p.id)}:${nextStock}`,
            });
          }
          return { ...p, stock: nextStock };
        });
      }
    }

    const nextFulfillment =
      isPreOrder && (!order.fulfillmentStatus || order.fulfillmentStatus === 'pending')
        ? 'preorder_confirmed'
        : order.fulfillmentStatus || 'pending';

    orders[orderIdx] = {
      ...order,
      paymentStatus: 'verified_paid',
      paymentVerifiedAt: now,
      paymentReference: ref,
      status: order.status === 'pending' ? 'paid' : order.status,
      fulfillmentStatus: nextFulfillment,
      inventoryDeducted: true,
      updatedAt: now,
    };
    state.orders = orders;
    state.updatedAt = now;
    saveClubStateFile(state);

    if (inventoryDeductedNow) {
      appendOrderHistory({
        orderId: String(order.id || orderNumber),
        orderNumber,
        eventType: 'payment_verified',
        actorRole: webhookVerified ? 'nardopay_webhook' : staffToken?.role || 'system',
        actorEmail: staffToken?.email,
        details: `Payment verified (${verificationMode}, ref ${ref}) and ${
          isPreOrder ? 'pre-order confirmed' : 'inventory deducted once'
        }.`,
      });
    }

    emitOwnerNotification({
      type: 'payment_verified',
      category: 'payments',
      title: `Payment Verified — ${orderNumber}`,
      description: `${String(order.customerName || 'Customer')} • ${Number(order.total || 0)} ${String(
        order.currency || 'MAD'
      )} • Ref ${ref}`,
      orderId: String(order.id || orderNumber),
      orderNumber,
      customerLabel: String(order.customerName || ''),
      targetSection: isPreOrder ? 'preorders' : 'orders',
      dedupeKey: `payment-verified:${orderNumber}`,
    });

    res.json({
      verified: true,
      verificationMode,
      method: webhookVerified ? 'nardo_signature' : `staff_${staffToken!.role}`,
      reference: ref,
      verifiedAt: now,
      inventoryDeductedNow,
    });
  };

  app.post('/api/club/nardo/verify', handleNardoVerifyOrWebhook);
  app.post('/api/club/nardo/webhook', handleNardoVerifyOrWebhook);

  // =========================================================================
  // 4. EARLY ACCESS SCHEDULED DELIVERY SYSTEM (Server-Persistent + Resend)
  // =========================================================================
  const resolveServerResendKey = () => getEffectiveResendKey(loadSecrets());

  function buildSchedulerResponse() {
    const store = loadSchedulerStore();
    return {
      globalEnabled: store.globalEnabled,
      resendConfigured: Boolean(resolveServerResendKey()),
      workerIntervalSeconds: 10,
      schedules: store.schedules,
    };
  }

  app.get('/api/club/admin/schedules', requireAdmin, (_req, res) => {
    res.json(buildSchedulerResponse());
  });

  app.put('/api/club/admin/schedules/settings', requireAdmin, (req, res) => {
    const { globalEnabled } = req.body ?? {};
    if (typeof globalEnabled !== 'boolean') {
      res.status(400).json({ error: 'globalEnabled boolean is required.' });
      return;
    }
    const store = loadSchedulerStore();
    store.globalEnabled = globalEnabled;
    saveSchedulerStore(store);
    res.json(buildSchedulerResponse());
  });

  app.post('/api/club/admin/schedules', requireAdmin, async (req, res) => {
    const {
      launchName,
      passcode,
      scheduledDate,
      scheduledTime,
      timezone,
      enabled,
      targetMode,
      recipients,
      emailSubject,
      emailMessage,
      fromEmail,
      brandName,
      brandTagline,
      sendImmediately,
    } = req.body ?? {};

    const cleanRecipients = sanitizeRecipientsInput(recipients);
    if (cleanRecipients.length === 0) {
      res.status(400).json({ error: 'Select at least one approved customer with a valid email.' });
      return;
    }

    try {
      let schedule = createScheduleRecord({
        launchName: typeof launchName === 'string' ? launchName : '',
        passcode: typeof passcode === 'string' ? passcode : '',
        scheduledDate: typeof scheduledDate === 'string' ? scheduledDate : '',
        scheduledTime: typeof scheduledTime === 'string' ? scheduledTime : '',
        timezone: typeof timezone === 'string' ? timezone : 'Morocco/Casablanca',
        enabled: typeof enabled === 'boolean' ? enabled : true,
        targetMode: targetMode === 'selected' ? 'selected' : 'all_approved',
        recipients: cleanRecipients,
        emailSubject: typeof emailSubject === 'string' ? emailSubject : '',
        emailMessage: typeof emailMessage === 'string' ? emailMessage : '',
        fromEmail: typeof fromEmail === 'string' ? fromEmail : '',
        brandName: typeof brandName === 'string' ? brandName : '',
        brandTagline: typeof brandTagline === 'string' ? brandTagline : '',
      });

      if (sendImmediately === true) {
        schedule = await executeScheduleDeliveries(
          schedule.id,
          { mode: 'send_all' },
          resolveServerResendKey
        );
      }

      res.json({ ok: true, schedule, ...buildSchedulerResponse() });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to create scheduled delivery.',
      });
    }
  });

  app.put('/api/club/admin/schedules/:id', requireAdmin, (req, res) => {
    const scheduleId = String(req.params.id || '').trim();
    const {
      launchName,
      passcode,
      scheduledDate,
      scheduledTime,
      timezone,
      enabled,
      targetMode,
      recipients,
      emailSubject,
      emailMessage,
      fromEmail,
      brandName,
      brandTagline,
      resetDeliveryResults,
    } = req.body ?? {};

    try {
      const cleanRecipients =
        recipients !== undefined ? sanitizeRecipientsInput(recipients) : undefined;
      const schedule = updateScheduleRecord(scheduleId, {
        launchName: typeof launchName === 'string' ? launchName : undefined,
        passcode: typeof passcode === 'string' ? passcode : undefined,
        scheduledDate: typeof scheduledDate === 'string' ? scheduledDate : undefined,
        scheduledTime: typeof scheduledTime === 'string' ? scheduledTime : undefined,
        timezone: typeof timezone === 'string' ? timezone : undefined,
        enabled: typeof enabled === 'boolean' ? enabled : undefined,
        targetMode:
          targetMode === 'selected' || targetMode === 'all_approved' ? targetMode : undefined,
        recipients: cleanRecipients,
        emailSubject: typeof emailSubject === 'string' ? emailSubject : undefined,
        emailMessage: typeof emailMessage === 'string' ? emailMessage : undefined,
        fromEmail: typeof fromEmail === 'string' ? fromEmail : undefined,
        brandName: typeof brandName === 'string' ? brandName : undefined,
        brandTagline: typeof brandTagline === 'string' ? brandTagline : undefined,
        resetDeliveryResults: Boolean(resetDeliveryResults),
      });
      res.json({ ok: true, schedule, ...buildSchedulerResponse() });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to update schedule.',
      });
    }
  });

  app.post('/api/club/admin/schedules/:id/cancel', requireAdmin, (req, res) => {
    try {
      const schedule = cancelScheduleRecord(String(req.params.id || '').trim());
      res.json({ ok: true, schedule, ...buildSchedulerResponse() });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to cancel schedule.',
      });
    }
  });

  app.post('/api/club/admin/schedules/:id/send-now', requireAdmin, async (req, res) => {
    const scheduleId = String(req.params.id || '').trim();
    const store = loadSchedulerStore();
    const existing = store.schedules.find((s) => s.id === scheduleId);
    if (!existing) {
      res.status(404).json({ error: 'Schedule not found.' });
      return;
    }
    const hasPending = existing.recipients.some((r) => r.status === 'pending');
    try {
      const schedule = await executeScheduleDeliveries(
        scheduleId,
        { mode: hasPending ? 'all_pending' : 'send_all' },
        resolveServerResendKey
      );
      res.json({ ok: true, schedule, ...buildSchedulerResponse() });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to execute immediate delivery.',
      });
    }
  });

  app.post('/api/club/admin/schedules/:id/retry-failed', requireAdmin, async (req, res) => {
    const scheduleId = String(req.params.id || '').trim();
    try {
      const schedule = await executeScheduleDeliveries(
        scheduleId,
        { mode: 'retry_failed' },
        resolveServerResendKey
      );
      res.json({ ok: true, schedule, ...buildSchedulerResponse() });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to retry failed deliveries.',
      });
    }
  });

  app.post('/api/club/admin/schedules/:id/resend', requireAdmin, async (req, res) => {
    const scheduleId = String(req.params.id || '').trim();
    const { subscriberIds } = req.body ?? {};
    if (!Array.isArray(subscriberIds) || subscriberIds.length === 0) {
      res.status(400).json({ error: 'Select at least one customer to resend.' });
      return;
    }
    try {
      const schedule = await executeScheduleDeliveries(
        scheduleId,
        {
          mode: 'resend_selected',
          subscriberIds: subscriberIds.map((v) => String(v)),
        },
        resolveServerResendKey
      );
      res.json({ ok: true, schedule, ...buildSchedulerResponse() });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to resend selected deliveries.',
      });
    }
  });

  app.delete('/api/club/admin/schedules/:id', requireAdmin, (req, res) => {
    try {
      deleteScheduleRecord(String(req.params.id || '').trim());
      res.json({ ok: true, ...buildSchedulerResponse() });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to delete schedule.',
      });
    }
  });

  // External Cron or Admin manual tick endpoint to wake & process due scheduled drops
  app.post('/api/club/scheduler/tick', async (req, res) => {
    const adminAuth = extractToken(req, ['admin']);
    const envCronSecret = (process.env.CRON_SECRET || '').trim();
    const bearer = String(req.headers.authorization || '').startsWith('Bearer ')
      ? String(req.headers.authorization || '').slice(7).trim()
      : '';
    const headerSecret = String(req.headers['x-cron-secret'] || '').trim();
    const providedCronSecret = headerSecret || bearer;
    const cronAuthorized = Boolean(
      envCronSecret && providedCronSecret && timingSafeStrEqual(providedCronSecret, envCronSecret)
    );

    if (!adminAuth && !cronAuthorized) {
      res.status(401).json({ error: 'Admin session or valid CRON_SECRET required.' });
      return;
    }

    const processedCount = await processDueSchedules(resolveServerResendKey);
    res.json({ ok: true, processedCount, ...buildSchedulerResponse() });
  });

  // =========================================================================
  // 5. REAL-TIME OWNER NOTIFICATION STREAM (SSE) & ISOLATED TEST CENTER API
  // =========================================================================
  app.get('/api/club/events/stream', requireAdminOrOwner, (req, res) => {
    const staffToken = extractToken(req, ['admin', 'owner'])!;
    const role = staffToken.role === 'owner' ? 'owner' : 'admin';

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    registerSseClient(res);
    const scoped = listNotificationsForRole(role);
    res.write(
      `event: connected\ndata: ${JSON.stringify({
        connectedAt: new Date().toISOString(),
        unreadCount: scoped.filter((n) => !n.read).length,
      })}\n\n`
    );

    const heartbeat = setInterval(() => {
      try {
        res.write(`event: heartbeat\ndata: ${JSON.stringify({ ts: Date.now() })}\n\n`);
      } catch {
        clearInterval(heartbeat);
        unregisterSseClient(res);
      }
    }, 15_000);

    req.on('close', () => {
      clearInterval(heartbeat);
      unregisterSseClient(res);
    });
  });

  app.get('/api/club/notifications', requireAdminOrOwner, (req, res) => {
    const staffToken = extractToken(req, ['admin', 'owner'])!;
    const role = staffToken.role === 'owner' ? 'owner' : 'admin';
    const category = typeof req.query.category === 'string' ? req.query.category : null;
    const notifications = listNotificationsForRole(role, category);
    const allForCount =
      category && category !== 'all' ? listNotificationsForRole(role, null) : notifications;
    res.json({
      notifications,
      unreadCount: allForCount.filter((n) => !n.read).length,
      connectedClients: getSseClientCount(),
    });
  });

  app.post('/api/club/notifications/:id/read', requireAdminOrOwner, (req, res) => {
    const staffToken = extractToken(req, ['admin', 'owner'])!;
    const role = staffToken.role === 'owner' ? 'owner' : 'admin';
    const id = decodeURIComponent(String(req.params.id || '').trim());
    const read = typeof req.body?.read === 'boolean' ? req.body.read : true;
    const notifications = markNotificationRead(id, read, role);
    res.json({
      ok: true,
      notifications,
      unreadCount: notifications.filter((n) => !n.read).length,
    });
  });

  app.post('/api/club/notifications/read-all', requireAdminOrOwner, (req, res) => {
    const staffToken = extractToken(req, ['admin', 'owner'])!;
    const role = staffToken.role === 'owner' ? 'owner' : 'admin';
    const notifications = markAllNotificationsRead(role);
    res.json({ ok: true, notifications, unreadCount: 0 });
  });

  app.delete('/api/club/notifications/clear-tests', requireAdminOrOwner, (req, res) => {
    const staffToken = extractToken(req, ['admin', 'owner'])!;
    const role = staffToken.role === 'owner' ? 'owner' : 'admin';
    const notifications = clearTestNotifications(role);
    res.json({
      ok: true,
      notifications,
      unreadCount: notifications.filter((n) => !n.read).length,
    });
  });

  app.delete('/api/club/notifications/:id', requireAdminOrOwner, (req, res) => {
    const staffToken = extractToken(req, ['admin', 'owner'])!;
    const role = staffToken.role === 'owner' ? 'owner' : 'admin';
    const id = decodeURIComponent(String(req.params.id || '').trim());
    const notifications = deleteNotificationById(id, role);
    res.json({
      ok: true,
      deletedId: id,
      notifications,
      unreadCount: notifications.filter((n) => !n.read).length,
    });
  });

  // Web Push (VAPID) Endpoints
  app.get('/api/club/push/vapid-public-key', (_req, res) => {
    const pub = (process.env.VAPID_PUBLIC_KEY || '').trim();
    const priv = (process.env.VAPID_PRIVATE_KEY || '').trim();
    res.json({
      configured: Boolean(pub && priv),
      publicKey: pub,
    });
  });

  app.get('/api/club/push/subscriptions', requireAdminOrOwner, (req, res) => {
    const staffToken = extractToken(req, ['admin', 'owner'])!;
    const role = staffToken.role === 'owner' ? 'owner' : 'admin';
    res.json({ subscriptions: listPushSubscriptionsForStaff(role) });
  });

  app.post('/api/club/push/subscribe', requireAdminOrOwner, (req, res) => {
    const staffToken = extractToken(req, ['admin', 'owner'])!;
    const role = staffToken.role === 'owner' ? 'owner' : 'admin';
    const endpoint = String(req.body?.endpoint || '').trim();
    const p256dh = String(req.body?.keys?.p256dh || req.body?.p256dh || '').trim();
    const auth = String(req.body?.keys?.auth || req.body?.auth || '').trim();
    if (!endpoint.startsWith('https://') || !p256dh || !auth) {
      res.status(400).json({
        error: 'Valid HTTPS Web Push endpoint and encryption keys (p256dh, auth) are required.',
      });
      return;
    }
    const saved = upsertPushSubscription({
      role,
      userEmail: staffToken.email || role,
      endpoint,
      p256dh,
      auth,
      userAgent: String(req.body?.userAgent || req.headers['user-agent'] || '').slice(0, 260),
    });
    const { p256dh: _p, auth: _a, ...pubView } = saved;
    res.json({ ok: true, subscription: pubView });
  });

  app.post('/api/club/push/unsubscribe', requireAdminOrOwner, (req, res) => {
    const staffToken = extractToken(req, ['admin', 'owner'])!;
    const role = staffToken.role === 'owner' ? 'owner' : 'admin';
    if (req.body?.endpoint) {
      removePushSubscriptionByEndpoint(String(req.body.endpoint));
    } else if (req.body?.id) {
      removePushSubscriptionById(String(req.body.id), role);
    }
    res.json({ ok: true });
  });

  app.delete('/api/club/push/subscriptions/:id', requireAdminOrOwner, (req, res) => {
    const staffToken = extractToken(req, ['admin', 'owner'])!;
    const role = staffToken.role === 'owner' ? 'owner' : 'admin';
    const id = decodeURIComponent(String(req.params.id || '').trim());
    removePushSubscriptionById(id, role);
    res.json({ ok: true, deletedId: id });
  });

  app.post('/api/club/push/test', requireAdminOrOwner, async (req, res) => {
    const staffToken = extractToken(req, ['admin', 'owner'])!;
    const role = staffToken.role === 'owner' ? 'owner' : 'admin';
    const result = await dispatchLocalWebPush(
      role,
      {
        title: String(req.body?.title || 'CRESCENT CLUB® — Push Active'),
        body: String(
          req.body?.body || `Real Web Push verified for ${role.toUpperCase()} (${staffToken.email || 'staff'}).`
        ),
        url: role === 'owner' ? '/owner?tab=notifications' : '/admin?tab=orders',
        tag: `push-test-${Date.now()}`,
      },
      req.body?.subscriptionId ? String(req.body.subscriptionId) : undefined
    );
    if (result.sentCount === 0 && result.errors.length > 0) {
      res.status(422).json({ ok: false, ...result });
      return;
    }
    res.json({ ok: true, ...result });
  });

  // Real Storefront Order Event Emitter (broadcasts immediately to open Owner App)
  app.post('/api/club/events/order', (req, res) => {
    const { orderId, orderNumber, customerName, total, currency, country, paymentMethod } =
      req.body ?? {};
    if (typeof orderId !== 'string' || typeof orderNumber !== 'string' || !orderNumber.trim()) {
      res.status(400).json({ error: 'Valid orderId and orderNumber are required.' });
      return;
    }
    const cleanNum = orderNumber.trim().slice(0, 40);
    const cleanCustomer =
      typeof customerName === 'string' && customerName.trim()
        ? customerName.trim().slice(0, 80)
        : 'Customer';
    const cleanTotal = Number(total) || 0;
    const cleanCurrency = typeof currency === 'string' ? currency.trim().slice(0, 8) : 'MAD';
    const cleanCountry = typeof country === 'string' ? country.trim().slice(0, 60) : '';
    const methodLabel = paymentMethod === 'nardo_pay' ? 'NardoPay' : 'WhatsApp Order';

    const notification = emitOwnerNotification({
      type: 'order_new',
      title: `New Order ${cleanNum}`,
      description: `${cleanCustomer}${cleanCountry ? ` (${cleanCountry})` : ''} placed a ${methodLabel} order for ${cleanTotal.toFixed(2)} ${cleanCurrency}.`,
      orderId: orderId.trim(),
      orderNumber: cleanNum,
      customerLabel: cleanCustomer,
      targetSection: 'orders',
      dedupeKey: `order-new:${orderId.trim()}`,
    });

    res.json({ ok: true, emitted: Boolean(notification), notification });
  });

  // Real Early Access Signup Event Emitter
  app.post('/api/club/events/early-access', (req, res) => {
    const { subscriberId, contact, type, countryName } = req.body ?? {};
    if (typeof subscriberId !== 'string' || typeof contact !== 'string' || !contact.trim()) {
      res.status(400).json({ error: 'Valid subscriberId and contact are required.' });
      return;
    }
    const notification = emitOwnerNotification({
      type: 'early_access_request',
      title: `New Early Access Request`,
      description: `${contact.trim().slice(0, 120)} (${type === 'phone' ? 'Phone' : 'Email'}${countryName ? ` • ${String(countryName).slice(0, 40)}` : ''}) requested drop access.`,
      customerLabel: contact.trim().slice(0, 120),
      targetSection: 'early_access',
      dedupeKey: `ea-req:${subscriberId.trim()}`,
    });
    res.json({ ok: true, emitted: Boolean(notification), notification });
  });

  app.post('/api/club/events/early-access-approved', requireAdminOrOwner, (req, res) => {
    const { subscriberId, contact } = req.body ?? {};
    const notification = emitOwnerNotification({
      type: 'early_access_approved',
      title: 'Customer Approved for Early Access',
      description: `${String(contact || 'Subscriber').slice(0, 120)} has been approved for scheduled passcode delivery.`,
      customerLabel: String(contact || '').slice(0, 120),
      targetSection: 'early_access',
      dedupeKey: subscriberId ? `ea-approved:${String(subscriberId).trim()}` : undefined,
    });
    res.json({ ok: true, notification });
  });

  app.post('/api/club/events/store-status', requireAdminOrOwner, (req, res) => {
    const storeOpen = Boolean(req.body?.storeOpen);
    const actor = String(req.body?.actor || 'Owner').slice(0, 40);
    const notification = emitOwnerNotification({
      type: 'store_status',
      title: storeOpen ? 'Storefront Opened' : 'Storefront Closed',
      description: `${actor} set the public storefront status to ${storeOpen ? 'OPEN' : 'CLOSED'}.`,
      targetSection: 'overview',
    });
    res.json({ ok: true, notification });
  });

  app.post('/api/club/events/low-stock', requireAdminOrOwner, (req, res) => {
    const { productId, title, stock } = req.body ?? {};
    if (!title) {
      res.status(400).json({ error: 'Product title required.' });
      return;
    }
    const qty = Math.max(0, Number(stock) || 0);
    const notification = emitOwnerNotification({
      type: 'low_stock',
      title: qty <= 0 ? `Sold Out: ${String(title).slice(0, 60)}` : `Low Stock Alert: ${String(title).slice(0, 60)}`,
      description:
        qty <= 0
          ? `${String(title)} has 0 units remaining.`
          : `${String(title)} is down to ${qty} unit(s) remaining.`,
      targetSection: 'overview',
      dedupeKey: productId ? `low-stock:${String(productId)}:${qty}` : undefined,
    });
    res.json({ ok: true, notification });
  });

  // Admin Test Center: Emit clearly labeled [TEST] notifications (never mixed with real alerts)
  app.post('/api/club/admin/test/emit', requireAdmin, (req, res) => {
    const { type, title, description, orderId, orderNumber, customerLabel, testOrderSnapshot } =
      req.body ?? {};
    if (typeof type !== 'string' || typeof title !== 'string' || typeof description !== 'string') {
      res.status(400).json({ error: 'type, title, and description are required.' });
      return;
    }
    const notification = emitOwnerNotification({
      type: type as Parameters<typeof emitOwnerNotification>[0]['type'],
      title,
      description,
      isTest: true,
      orderId: typeof orderId === 'string' ? orderId : undefined,
      orderNumber: typeof orderNumber === 'string' ? orderNumber : undefined,
      customerLabel: typeof customerLabel === 'string' ? customerLabel : undefined,
      testOrderSnapshot:
        testOrderSnapshot && typeof testOrderSnapshot === 'object' ? testOrderSnapshot : undefined,
    });
    res.json({ ok: true, notification });
  });

  // Admin Test Center: Strictly Isolated Test Orders (.data/test-orders.json)
  app.get('/api/club/admin/test-orders', requireAdmin, (_req, res) => {
    res.json({ testOrders: loadTestOrders() });
  });

  app.post('/api/club/admin/test-orders', requireAdmin, (req, res) => {
    const body = req.body ?? {};
    const items = Array.isArray(body.items) ? body.items : [];
    if (items.length === 0) {
      res.status(400).json({ error: 'At least one item is required for a test order.' });
      return;
    }
    const order = createTestOrderRecord({
      customerName: String(body.customerName || 'Test VIP Customer'),
      customerEmail: String(body.customerEmail || ''),
      phone: String(body.phone || '+212600000000'),
      country: String(body.country || 'Morocco'),
      countryCode: String(body.countryCode || 'MA'),
      dialCode: String(body.dialCode || '+212'),
      city: String(body.city || 'Casablanca'),
      stateRegion: String(body.stateRegion || 'Casablanca-Settat'),
      postalCode: String(body.postalCode || '20000'),
      address: String(body.address || 'Test Street 101'),
      items,
      subtotal: Number(body.subtotal) || 0,
      shippingFee: Number(body.shippingFee) || 0,
      currency: String(body.currency || 'MAD'),
      paymentMethod: body.paymentMethod === 'nardo_pay' ? 'nardo_pay' : 'whatsapp',
    });

    res.json({ ok: true, testOrder: order, testOrders: loadTestOrders() });
  });

  app.patch('/api/club/admin/test-orders/:id', requireAdmin, (req, res) => {
    const id = String(req.params.id || '').trim();
    const updated = updateTestOrderRecord(id, req.body ?? {});
    if (!updated) {
      res.status(404).json({ error: 'Test order not found.' });
      return;
    }
    res.json({ ok: true, testOrder: updated, testOrders: loadTestOrders() });
  });

  app.delete('/api/club/admin/test-orders/:id', requireAdmin, (req, res) => {
    const id = String(req.params.id || '').trim();
    const testOrders = deleteTestOrderRecord(id);
    res.json({ ok: true, testOrders });
  });

  // Health & Network Ping Endpoint for Performance Audit
  app.get('/api/club/health', (_req, res) => {
    const secrets = loadSecrets();
    res.json({
      ok: true,
      serverTime: new Date().toISOString(),
      hasD1: true,
      hasR2: true,
      resendConfigured: Boolean(getEffectiveResendKey(secrets)),
      nardoConfigured: Boolean(getEffectiveNardoKey(secrets)),
      hasSessionSecret: !isProductionMode() || hasConfiguredSessionSecret(),
      hasAdminPassword: Boolean((process.env.ADMIN_PASSWORD || '').trim() || secrets.adminPasswordHash),
      hasOwnerPassword: Boolean((process.env.OWNER_PASSWORD || '').trim() || secrets.ownerPasswordHash),
      hasCronSecret: Boolean((process.env.CRON_SECRET || '').trim()),
      hasVapidKeys: Boolean(
        (process.env.VAPID_PUBLIC_KEY || '').trim() && (process.env.VAPID_PRIVATE_KEY || '').trim()
      ),
      sseClients: getSseClientCount(),
    });
  });

  if (process.env.DISABLE_VITE !== '1') {
    if (process.env.NODE_ENV !== 'production') {
      const vite = await createViteServer({
        server: {
          middlewareMode: true,
          ws: { server: httpServer },
        },
        appType: 'spa',
      });
      app.use(async (req, res, next) => {
        const shellRole = resolvePwaShellRole(req.path);
        const accept = req.headers.accept || '';
        if (
          req.method === 'GET' &&
          shellRole !== 'storefront' &&
          accept.includes('text/html') &&
          !req.path.startsWith('/api/')
        ) {
          try {
            const rawHtml = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
            const transformed = await vite.transformIndexHtml(req.originalUrl, rawHtml);
            res
              .status(200)
              .set('Content-Type', 'text/html; charset=utf-8')
              .set('Cache-Control', 'no-cache, no-store, must-revalidate')
              .end(applyRolePwaHtmlHead(transformed, shellRole));
            return;
          } catch {
            // Fall through to vite.middlewares
          }
        }
        next();
      });
      app.use(vite.middlewares);
    } else {
      const distPath = path.resolve(process.cwd(), 'dist');
      app.use(express.static(distPath));
      app.get('*', (req, res) => {
        const shellRole = resolvePwaShellRole(req.path);
        const targetFile =
          shellRole === 'admin'
            ? path.join(distPath, 'admin.html')
            : shellRole === 'owner'
            ? path.join(distPath, 'owner.html')
            : path.join(distPath, 'index.html');
        if (fs.existsSync(targetFile)) {
          res.sendFile(targetFile);
          return;
        }
        const fallbackIndex = path.join(distPath, 'index.html');
        if (shellRole !== 'storefront' && fs.existsSync(fallbackIndex)) {
          const baseHtml = fs.readFileSync(fallbackIndex, 'utf8');
          res
            .status(200)
            .set('Content-Type', 'text/html; charset=utf-8')
            .end(applyRolePwaHtmlHead(baseHtml, shellRole));
          return;
        }
        res.sendFile(fallbackIndex);
      });
    }
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    const addr = httpServer.address();
    const activePort = typeof addr === 'object' && addr ? addr.port : PORT;
    console.log(`CRESCENT CLUB® server running on http://0.0.0.0:${activePort}`);
    // Run automatic scheduler checks every 10 seconds while server is active
    windowSetTimeoutSafe();
  });

  function windowSetTimeoutSafe() {
    setTimeout(() => {
      void processDueSchedules(resolveServerResendKey);
    }, 2000);
    const interval = setInterval(() => {
      void processDueSchedules(resolveServerResendKey);
    }, 10_000);
    interval.unref?.();
  }
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

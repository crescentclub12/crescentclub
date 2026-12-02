import 'dotenv/config';
import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import path from 'path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import {
  ACCESS_COOKIE,
  ADMIN_COOKIE,
  OWNER_COOKIE,
  clearAuthCookie,
  extractToken,
  hasConfiguredSessionSecret,
  hashPassword,
  isProductionMode,
  setAuthCookie,
  signToken,
  verifyMutationCsrf,
  verifyPassword,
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
  clearTestNotifications,
  createTestOrderRecord,
  deleteTestOrderRecord,
  emitOwnerNotification,
  getSseClientCount,
  loadNotificationsStore,
  loadTestOrders,
  markAllNotificationsRead,
  markNotificationRead,
  registerSseClient,
  unregisterSseClient,
  updateTestOrderRecord,
} from './server/notificationStore.ts';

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

  app.post('/api/club/admin/logout', (req, res) => {
    clearAuthCookie(res, req, ADMIN_COOKIE);
    res.json({ ok: true });
  });

  function requireAdmin(req: express.Request, res: express.Response, next: express.NextFunction) {
    const auth = extractToken(req, ['admin']);
    if (!auth) {
      res.status(401).json({ error: 'Admin authentication required.' });
      return;
    }
    next();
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

  app.get('/api/club/admin/access-passwords', requireAdminOrOwner, (_req, res) => {
    res.json({ passcodes: loadServerPasscodes() });
  });

  app.get('/api/club/early-access/passwords', requireAdminOrOwner, (_req, res) => {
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

  app.put('/api/club/admin/access-passwords', requireAdminOrOwner, saveAccessPasscodesHandler);
  app.put('/api/club/early-access/passwords', requireAdminOrOwner, saveAccessPasscodesHandler);

  app.delete('/api/club/admin/access-passwords/:id', requireAdminOrOwner, (req, res) => {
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
  app.get('/api/club/admin/integrations', requireAdminOrOwner, (_req, res) => {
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
      smsProviderConfigured: false,
    });
  });

  app.put('/api/club/admin/integrations', requireAdminOrOwner, (req, res) => {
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
    const products = Array.isArray(fileData?.products) ? fileData.products : [];

    res.json({
      ok: true,
      source: fileData ? 'server_json' : 'server_json_empty',
      hasD1: true,
      initialized: Boolean(fileData?.initialized) || products.length > 0 || settings !== null,
      locked: lockStorefront,
      storeOpen,
      productsRedacted: redactProducts,
      settings,
      integrations: fileData?.integrations ?? null,
      products: redactProducts ? [] : products,
      accessPasswords: staffToken ? loadServerPasscodes() : [],
    });
  });

  app.put('/api/club/admin/settings', requireAdminOrOwner, (req, res) => {
    const body = req.body ?? {};
    const settingsObj = (body.settings && typeof body.settings === 'object' ? body.settings : body) as Record<
      string,
      unknown
    >;
    const existing = loadClubStateFile() ?? {};
    const updated = {
      ...existing,
      initialized: true,
      settings: settingsObj,
      updatedAt: new Date().toISOString(),
    };
    saveClubStateFile(updated);
    res.json({ ok: true, settings: settingsObj });
  });

  app.post('/api/club/admin/sync-state', requireAdminOrOwner, (req, res) => {
    const { settings, integrations, products, accessPasswords, subscribers, orders } = req.body ?? {};
    const existing = loadClubStateFile() ?? {};
    const updated = {
      ...existing,
      initialized: true,
      settings: settings ?? existing.settings,
      integrations: integrations ?? existing.integrations,
      products: Array.isArray(products) ? products : existing.products,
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

  app.put('/api/club/admin/products', requireAdminOrOwner, (req, res) => {
    const { products } = req.body ?? {};
    if (!Array.isArray(products)) {
      res.status(400).json({ error: 'Products array is required.' });
      return;
    }
    const state = loadClubStateFile() ?? {};
    state.initialized = true;
    state.products = products;
    state.updatedAt = new Date().toISOString();
    saveClubStateFile(state);
    res.json({ ok: true, savedCount: products.length });
  });

  app.post('/api/club/admin/products', requireAdminOrOwner, (req, res) => {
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
      if (idx !== -1) current[idx] = p;
      else current.unshift(p);
    }
    state.initialized = true;
    state.products = current;
    state.updatedAt = new Date().toISOString();
    saveClubStateFile(state);
    res.json({ ok: true, savedCount: incoming.length });
  });

  app.delete('/api/club/admin/products/:id', requireAdminOrOwner, (req, res) => {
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

  app.delete('/api/club/admin/products', requireAdminOrOwner, (req, res) => {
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
    const products = Array.isArray(state.products) ? state.products : [];
    const verifiedItems: Array<Record<string, unknown>> = [];
    let serverSubtotal = 0;

    for (const rawItem of rawItems as Array<Record<string, unknown>>) {
      const productId = String(rawItem.productId || rawItem.id || '').trim();
      const quantity = Math.floor(Number(rawItem.quantity) || 0);
      const size = String(rawItem.size || 'M').trim() || 'M';
      if (!productId || quantity < 1) {
        res.status(400).json({ error: 'Invalid order item or quantity.' });
        return;
      }
      const product = products.find((p) => String(p.id || '') === productId);
      if (!product) {
        res.status(400).json({ error: `Product not found in catalog (${productId}).` });
        return;
      }
      const stock = Math.max(0, Number(product.stock) || 0);
      if (stock < quantity) {
        res.status(400).json({
          error: `Insufficient stock for ${String(product.title || productId)} (${stock} remaining).`,
        });
        return;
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
      });
    }

    serverSubtotal = Number(serverSubtotal.toFixed(2));
    const paymentMethod = body.paymentMethod === 'nardo_pay' ? 'nardo_pay' : 'whatsapp';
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
      paymentStatus: paymentMethod === 'nardo_pay' ? 'pending_verification' : 'whatsapp_order',
      customerReceiptStatus: 'not_sent',
      ownerReceiptStatus: 'not_sent',
      status: 'pending',
      inventoryDeducted: false,
      createdAt: new Date().toISOString(),
    };

    state.orders = [newOrder, ...orders.filter((o: { id?: string }) => o.id !== id)];
    state.updatedAt = new Date().toISOString();
    saveClubStateFile(state);
    res.json({ ok: true, id, orderNumber, order: newOrder });
  });

  app.get('/api/club/admin/orders', requireAdminOrOwner, (_req, res) => {
    const state = loadClubStateFile() ?? {};
    res.json({ orders: state.orders ?? [] });
  });

  app.patch('/api/club/admin/orders/:id', requireAdminOrOwner, (req, res) => {
    const orderId = decodeURIComponent(String(req.params.id || '').trim());
    const status = String(req.body?.status || '').trim();
    const allowed = new Set(['pending', 'paid', 'confirmed', 'shipped', 'delivered']);
    if (!allowed.has(status)) {
      res.status(400).json({ error: 'Valid order status is required.' });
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
    orders[idx] = { ...orders[idx], status, updatedAt: new Date().toISOString() };
    state.orders = orders;
    state.updatedAt = new Date().toISOString();
    saveClubStateFile(state);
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
    const state = loadClubStateFile() ?? {};
    const subs = Array.isArray(state.subscribers) ? state.subscribers : [];
    const idx = subs.findIndex((s) => String(s.id || '') === subId);
    if (idx === -1) {
      res.status(404).json({ error: 'Subscriber not found.' });
      return;
    }
    const patch = req.body ?? {};
    subs[idx] = {
      ...subs[idx],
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

  app.post('/api/club/admin/upload', requireAdminOrOwner, (req, res) => {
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
    res.json({ ok: true, url: `/api/uploads/${filename}`, filename, size: buffer.length });
  });

  // Server-side Resend Email Dispatch Proxy (protected — admin or owner only)
  app.post('/api/club/resend/send', requireAdminOrOwner, async (req, res) => {
    const { to, from, subject, html, text } = req.body ?? {};
    if (!isValidEmail(to)) {
      res.status(400).json({ sent: false, error: 'Valid recipient email is required.' });
      return;
    }

    const isTest = Boolean(req.body?.isTest);
    const secrets = loadSecrets();
    const apiKey = getEffectiveResendKey(secrets);
    if (!apiKey) {
      if (!isTest) {
        emitOwnerNotification({
          type: 'email_failed',
          title: 'Email Delivery Failed (Resend Missing)',
          description: `Could not email ${to.trim()}: RESEND_API_KEY is not configured in server Secrets.`,
          customerLabel: to.trim(),
          targetSection: 'notifications',
        });
      }
      res.json({
        sent: false,
        reason: 'RESEND_API_KEY is not configured in server Secrets.',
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
          emitOwnerNotification({
            type: 'email_failed',
            title: 'Resend Email Delivery Failed',
            description: `Failed sending "${mailSubject}" to ${to.trim()}: ${errMsg}`,
            customerLabel: to.trim(),
            targetSection: 'notifications',
          });
        }
        res.status(502).json({
          sent: false,
          error: errMsg,
        });
        return;
      }
      res.json({ sent: true, id: data.id || '' });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Failed to reach Resend API.';
      if (!isTest) {
        emitOwnerNotification({
          type: 'email_failed',
          title: 'Email Network Error',
          description: `Could not reach Resend API for ${to.trim()}: ${errMsg}`,
          customerLabel: to.trim(),
          targetSection: 'notifications',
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

  // NardoPay Payment Verification & Webhook (HMAC-SHA256 OR Admin/Owner approval, atomic once-only stock deduction)
  const handleNardoVerifyOrWebhook = (req: express.Request, res: express.Response) => {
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
    const webhookStatus = String(body.status || '').toLowerCase();
    if (webhookVerified && (webhookStatus === 'failed' || webhookStatus === 'cancelled')) {
      orders[orderIdx] = { ...order, paymentStatus: 'failed', updatedAt: now };
      state.orders = orders;
      state.updatedAt = now;
      saveClubStateFile(state);
      res.json({ verified: false, status: 'failed', orderNumber });
      return;
    }

    if (webhookVerified && body.amount !== undefined) {
      const expectedTotal = Number(order.total) || 0;
      const paidAmount = Number(body.amount);
      if (!Number.isFinite(paidAmount) || Math.abs(paidAmount - expectedTotal) > 0.01) {
        res.status(400).json({ verified: false, error: 'Webhook amount does not match order total.' });
        return;
      }
    }

    const ref = String(body.transactionRef || body.transaction_id || `VERIFIED-${orderNumber}`);
    const alreadyDeducted = Boolean(order.inventoryDeducted);
    let inventoryDeductedNow = false;

    if (!alreadyDeducted) {
      inventoryDeductedNow = true;
      const orderItems = Array.isArray(order.items)
        ? (order.items as Array<{ productId?: string; id?: string; quantity?: number }>)
        : [];
      if (Array.isArray(state.products)) {
        state.products = state.products.map((p) => {
          const matchedItems = orderItems.filter(
            (i) => String(i.productId || i.id || '') === String(p.id || '')
          );
          if (matchedItems.length === 0) return p;
          const totalQty = matchedItems.reduce(
            (sum, i) => sum + Math.max(0, Math.floor(Number(i.quantity) || 0)),
            0
          );
          return { ...p, stock: Math.max(0, (Number(p.stock) || 0) - totalQty) };
        });
      }
    }

    orders[orderIdx] = {
      ...order,
      paymentStatus: 'verified_paid',
      paymentVerifiedAt: now,
      paymentReference: ref,
      status: order.status === 'pending' ? 'paid' : order.status,
      inventoryDeducted: true,
      updatedAt: now,
    };
    state.orders = orders;
    state.updatedAt = now;
    saveClubStateFile(state);

    emitOwnerNotification({
      type: 'payment_verified',
      title: `Payment Verified: ${orderNumber}`,
      description: webhookVerified
        ? `NardoPay webhook settlement confirmed (${body.amount ?? order.total} ${body.currency ?? order.currency}) • Ref: ${ref}`
        : `Settlement confirmed by ${staffToken!.role.toUpperCase()} (${staffToken!.email}) • Ref: ${ref}`,
      orderNumber,
      targetSection: 'orders',
      dedupeKey: `payment-verified:${orderNumber}`,
    });

    res.json({
      verified: true,
      verificationMode: webhookVerified ? 'provider_webhook_hmac' : 'manual_staff_approval',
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
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    registerSseClient(res);
    const store = loadNotificationsStore();
    res.write(
      `event: connected\ndata: ${JSON.stringify({
        connectedAt: new Date().toISOString(),
        unreadCount: store.notifications.filter((n) => !n.read).length,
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

  app.get('/api/club/notifications', requireAdminOrOwner, (_req, res) => {
    const store = loadNotificationsStore();
    res.json({
      notifications: store.notifications,
      unreadCount: store.notifications.filter((n) => !n.read).length,
      connectedClients: getSseClientCount(),
    });
  });

  app.post('/api/club/notifications/:id/read', requireAdminOrOwner, (req, res) => {
    const id = String(req.params.id || '').trim();
    const read = typeof req.body?.read === 'boolean' ? req.body.read : true;
    const notifications = markNotificationRead(id, read);
    res.json({
      ok: true,
      notifications,
      unreadCount: notifications.filter((n) => !n.read).length,
    });
  });

  app.post('/api/club/notifications/read-all', requireAdminOrOwner, (_req, res) => {
    const notifications = markAllNotificationsRead();
    res.json({ ok: true, notifications, unreadCount: 0 });
  });

  app.delete('/api/club/notifications/clear-tests', requireAdminOrOwner, (_req, res) => {
    const notifications = clearTestNotifications();
    res.json({
      ok: true,
      notifications,
      unreadCount: notifications.filter((n) => !n.read).length,
    });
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
  app.get('/api/club/admin/test-orders', requireAdminOrOwner, (_req, res) => {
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
      app.use(vite.middlewares);
    } else {
      const distPath = path.resolve(process.cwd(), 'dist');
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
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

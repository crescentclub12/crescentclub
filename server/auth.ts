import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';
export type UserRole = 'admin' | 'owner' | 'early_access' | 'customer';

const DEV_FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');

export function isProductionMode(): boolean {
  return process.env.NODE_ENV === 'production' || process.env.REQUIRE_SESSION_SECRET === '1';
}

export function hasConfiguredSessionSecret(): boolean {
  const configured = (process.env.SESSION_SECRET || '').trim();
  return configured.length >= 32;
}

function getSessionSecret(): string | null {
  const configured = (process.env.SESSION_SECRET || '').trim();
  if (configured.length >= 32) {
    return configured;
  }
  if (isProductionMode()) {
    return null;
  }
  return DEV_FALLBACK_SECRET;
}

export const ADMIN_COOKIE = 'crescent_admin_token';
export const OWNER_COOKIE = 'crescent_owner_token';
export const ACCESS_COOKIE = 'crescent_access_token';
export const CUSTOMER_COOKIE = 'crescent_customer_token';

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  try {
    const keyBuf = Buffer.from(keyHex, 'hex');
    const derivedBuf = crypto.scryptSync(password, salt, 64);
    if (keyBuf.length !== derivedBuf.length) return false;
    return crypto.timingSafeEqual(keyBuf, derivedBuf);
  } catch {
    return false;
  }
}

interface TokenPayload {
  role: UserRole;
  email?: string;
  iat: number;
  exp: number;
}

export function signToken(role: UserRole, email?: string, ttlMs = 1000 * 60 * 60 * 24): string {
  const secret = getSessionSecret();
  if (!secret) {
    throw new Error('SESSION_SECRET (>= 32 chars) must be configured in production.');
  }
  const now = Date.now();
  const payload: TokenPayload = {
    role,
    email,
    iat: now,
    exp: now + ttlMs,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyToken(token: string | undefined | null): TokenPayload | null {
  if (!token || typeof token !== 'string') return null;
  const secret = getSessionSecret();
  if (!secret) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;
  try {
    const expectedSig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as TokenPayload;
    if (!parsed.role || typeof parsed.exp !== 'number' || Date.now() > parsed.exp) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!cookieHeader) return cookies;
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    if (key) {
      try {
        cookies[key] = decodeURIComponent(val);
      } catch {
        cookies[key] = val;
      }
    }
  }
  return cookies;
}

function isHttpsRequest(req: Request): boolean {
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const origin = String(req.headers.origin || '').toLowerCase();
  const referer = String(req.headers.referer || '').toLowerCase();
  return (
    req.secure ||
    forwardedProto === 'https' ||
    origin.startsWith('https://') ||
    referer.startsWith('https://')
  );
}

export function setAuthCookie(res: Response, req: Request, name: string, token: string): void {
  const isHttps = isHttpsRequest(req);
  res.cookie(name, token, {
    httpOnly: true,
    secure: isHttps,
    sameSite: isHttps ? 'none' : 'lax',
    partitioned: isHttps,
    maxAge: name === CUSTOMER_COOKIE ? 1000 * 60 * 60 * 24 * 30 : 1000 * 60 * 60 * 24,
    path: '/',
  });
}

export function clearAuthCookie(res: Response, req: Request, name: string): void {
  const isHttps = isHttpsRequest(req);
  res.clearCookie(name, {
    httpOnly: true,
    secure: isHttps,
    sameSite: isHttps ? 'none' : 'lax',
    partitioned: isHttps,
    path: '/',
  });
}

export function getRequestedRoleHeader(req: Request): UserRole | null {
  const raw = String(req.headers['x-crescent-role'] || '').trim().toLowerCase();
  if (raw === 'owner' || raw === 'admin' || raw === 'early_access') {
    return raw;
  }
  return null;
}

export function extractToken(req: Request, preferredRoles: UserRole[]): TokenPayload | null {
  const requestedRole = getRequestedRoleHeader(req);
  if (requestedRole && !preferredRoles.includes(requestedRole)) {
    return null;
  }
  const effectiveRoles: UserRole[] = requestedRole ? [requestedRole] : preferredRoles;

  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    const verified = verifyToken(token);
    if (verified && effectiveRoles.includes(verified.role)) {
      return verified;
    }
  }

  const cookies = parseCookies(req.headers.cookie);
  const cookieOrder: Array<{ role: UserRole; name: string }> = [
    { role: 'owner', name: OWNER_COOKIE },
    { role: 'admin', name: ADMIN_COOKIE },
    { role: 'early_access', name: ACCESS_COOKIE },
  ];

  for (const entry of cookieOrder) {
    if (!effectiveRoles.includes(entry.role)) continue;
    const verified = verifyToken(cookies[entry.name]);
    if (verified && effectiveRoles.includes(verified.role)) {
      return verified;
    }
  }
  return null;
}

export function verifyMutationCsrf(req: Request, res: Response, next: NextFunction): void {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    next();
    return;
  }
  const hasBearer = Boolean(req.headers.authorization?.startsWith('Bearer '));
  const hasCustomHeader = req.headers['x-requested-with'] === 'crescent-client';
  if (!hasBearer && !hasCustomHeader) {
    res.status(403).json({ error: 'Missing required request verification header.' });
    return;
  }
  next();
}

import fs from 'fs';
import path from 'path';
import type {
  AssetLibraryItem,
  WebsiteEditorDraft,
  WebsiteEditorVersion,
} from '../src/types.ts';

export interface ClubSecretsRecord {
  adminEmail: string;
  adminPasswordHash: string;
  ownerEmail: string;
  ownerPasswordHash: string;
  resendApiKey: string;
  nardoMerchantKey: string;
}

const DATA_DIR = path.resolve(process.env.CLUB_DATA_DIR || path.join(process.cwd(), '.data'));
const SECRETS_FILE = path.join(DATA_DIR, 'club-secrets.json');
export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');

function ensureDirs() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

function emptySecrets(): ClubSecretsRecord {
  return {
    adminEmail: '',
    adminPasswordHash: '',
    ownerEmail: '',
    ownerPasswordHash: '',
    resendApiKey: '',
    nardoMerchantKey: '',
  };
}

export function loadSecrets(): ClubSecretsRecord {
  ensureDirs();
  const envAdminEmail = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const envOwnerEmail = (process.env.OWNER_EMAIL || '').trim().toLowerCase();

  if (!fs.existsSync(SECRETS_FILE)) {
    const empty = {
      ...emptySecrets(),
      adminEmail: envAdminEmail,
      ownerEmail: envOwnerEmail,
    };
    saveSecrets(empty);
    return empty;
  }
  try {
    const raw = fs.readFileSync(SECRETS_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<ClubSecretsRecord>;
    const merged: ClubSecretsRecord = {
      ...emptySecrets(),
      ...parsed,
      adminEmail: parsed.adminEmail || envAdminEmail,
      ownerEmail: parsed.ownerEmail || envOwnerEmail,
    };
    return merged;
  } catch {
    return {
      ...emptySecrets(),
      adminEmail: envAdminEmail,
      ownerEmail: envOwnerEmail,
    };
  }
}

export function saveSecrets(record: ClubSecretsRecord): void {
  ensureDirs();
  const tmp = `${SECRETS_FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(record, null, 2), 'utf8');
  fs.renameSync(tmp, SECRETS_FILE);
}

export function maskSecret(value: string): string {
  if (!value) return '';
  if (value.length <= 8) return '••••••••';
  return `${value.slice(0, 5)}••••${value.slice(-4)}`;
}

export interface ServerAccessPasscode {
  id: string;
  code: string;
  label: string;
  active: boolean;
  expiresAt?: string;
  createdAt: string;
  usageCount: number;
}

const PASSCODES_FILE = path.join(DATA_DIR, 'early-access-codes.json');

function defaultServerPasscodes(): ServerAccessPasscode[] {
  const rawList = [process.env.EARLY_ACCESS_CODE || '', process.env.EARLY_ACCESS_CODES || '']
    .join(',')
    .split(',')
    .map((c) => c.trim().toUpperCase())
    .filter((c) => c.length >= 4);
  const unique = Array.from(new Set(rawList));
  return unique.map((code, idx) => ({
    id: `pw-env-${idx + 1}`,
    code,
    label: idx === 0 ? 'Configured Drop VIP Access' : `Configured Drop Pass ${idx + 1}`,
    active: true,
    createdAt: new Date().toISOString(),
    usageCount: 0,
  }));
}

export function loadServerPasscodes(): ServerAccessPasscode[] {
  ensureDirs();
  if (!fs.existsSync(PASSCODES_FILE)) {
    const initial = defaultServerPasscodes();
    saveServerPasscodes(initial);
    return initial;
  }
  try {
    const raw = fs.readFileSync(PASSCODES_FILE, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return defaultServerPasscodes();
    const cleaned = parsed
      .filter((p): p is Partial<ServerAccessPasscode> => Boolean(p && typeof p === 'object'))
      .map((p, idx) => ({
        id: typeof p.id === 'string' && p.id ? p.id : `pw-${Date.now()}-${idx}`,
        code: typeof p.code === 'string' ? p.code.trim().toUpperCase() : '',
        label: typeof p.label === 'string' && p.label ? p.label : 'Private Drop Pass',
        active: typeof p.active === 'boolean' ? p.active : true,
        expiresAt: typeof p.expiresAt === 'string' && p.expiresAt ? p.expiresAt : undefined,
        createdAt:
          typeof p.createdAt === 'string' && p.createdAt ? p.createdAt : new Date().toISOString(),
        usageCount: Number.isFinite(Number(p.usageCount)) ? Math.max(0, Number(p.usageCount)) : 0,
      }))
      .filter((p) => p.code.length >= 4);
    return cleaned;
  } catch {
    return defaultServerPasscodes();
  }
}

export function saveServerPasscodes(passcodes: ServerAccessPasscode[]): void {
  ensureDirs();
  const tmp = `${PASSCODES_FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(passcodes, null, 2), 'utf8');
  fs.renameSync(tmp, PASSCODES_FILE);
}

export function verifyServerPasscode(rawCode: unknown): {
  ok: boolean;
  status: number;
  code?: string;
  error?: string;
} {
  const entered = typeof rawCode === 'string' ? rawCode.trim().toUpperCase() : '';
  if (!entered) {
    return { ok: false, status: 400, error: 'Enter your Early Access password.' };
  }

  const list = loadServerPasscodes();
  const idx = list.findIndex((p) => p.code.trim().toUpperCase() === entered);
  if (idx !== -1) {
    const matched = list[idx];
    if (!matched.active) {
      return {
        ok: false,
        status: 403,
        error: 'This Early Access password is currently deactivated.',
      };
    }
    if (matched.expiresAt && Date.parse(matched.expiresAt) <= Date.now()) {
      return { ok: false, status: 403, error: 'This Early Access password has expired.' };
    }
    list[idx] = { ...matched, usageCount: (matched.usageCount || 0) + 1 };
    saveServerPasscodes(list);
    return { ok: true, status: 200, code: matched.code };
  }

  const envCodes = [process.env.EARLY_ACCESS_CODE || '', process.env.EARLY_ACCESS_CODES || '']
    .join(',')
    .split(',')
    .map((c) => c.trim().toUpperCase())
    .filter(Boolean);
  if (envCodes.includes(entered)) {
    return { ok: true, status: 200, code: entered };
  }

  return { ok: false, status: 401, error: 'Invalid Early Access password.' };
}

const CLUB_STATE_FILE = path.join(DATA_DIR, 'club-state.json');

export interface ServerPersistedState {
  initialized?: boolean;
  settings?: Record<string, unknown>;
  integrations?: Record<string, unknown>;
  products?: Array<Record<string, unknown>>;
  accessPasswords?: Array<Record<string, unknown>>;
  subscribers?: Array<Record<string, unknown>>;
  orders?: Array<Record<string, unknown>>;
  websiteEditorDraft?: WebsiteEditorDraft | null;
  websiteEditorVersions?: WebsiteEditorVersion[];
  assetLibrary?: AssetLibraryItem[];
  updatedAt?: string;
}

export function loadClubStateFile(): ServerPersistedState | null {
  ensureDirs();
  if (!fs.existsSync(CLUB_STATE_FILE)) return null;
  try {
    const raw = fs.readFileSync(CLUB_STATE_FILE, 'utf8');
    return JSON.parse(raw) as ServerPersistedState;
  } catch {
    return null;
  }
}

export function saveClubStateFile(data: ServerPersistedState): void {
  ensureDirs();
  const tmp = `${CLUB_STATE_FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, CLUB_STATE_FILE);
}

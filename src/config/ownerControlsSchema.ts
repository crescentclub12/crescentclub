import type {
  OwnerNotificationPreferences,
  OwnerPreOrderSettings,
  OwnerSocialLinkEntry,
  ProductPreOrderConfig,
  SocialPlatformId,
  SoundPresetId,
} from '../types.ts';

export const SOCIAL_PLATFORM_CATALOG: ReadonlyArray<{
  platform: SocialPlatformId;
  label: string;
  placeholder: string;
}> = [
  { platform: 'instagram', label: 'Instagram', placeholder: 'https://instagram.com/crescentclub' },
  { platform: 'tiktok', label: 'TikTok', placeholder: 'https://tiktok.com/@crescentclub' },
  { platform: 'facebook', label: 'Facebook', placeholder: 'https://facebook.com/crescentclub' },
  { platform: 'youtube', label: 'YouTube', placeholder: 'https://youtube.com/@crescentclub' },
  { platform: 'x', label: 'X (Twitter)', placeholder: 'https://x.com/crescentclub' },
  { platform: 'pinterest', label: 'Pinterest', placeholder: 'https://pinterest.com/crescentclub' },
  { platform: 'snapchat', label: 'Snapchat', placeholder: 'https://snapchat.com/add/crescentclub' },
  { platform: 'whatsapp', label: 'WhatsApp', placeholder: 'https://wa.me/212600000000' },
  { platform: 'telegram', label: 'Telegram', placeholder: 'https://t.me/crescentclub' },
  { platform: 'discord', label: 'Discord', placeholder: 'https://discord.gg/crescentclub' },
  { platform: 'twitch', label: 'Twitch', placeholder: 'https://twitch.tv/crescentclub' },
  { platform: 'spotify', label: 'Spotify', placeholder: 'https://open.spotify.com/user/crescentclub' },
  { platform: 'threads', label: 'Threads', placeholder: 'https://threads.net/@crescentclub' },
];

export const VALID_SOCIAL_PLATFORM_IDS = new Set<SocialPlatformId>(
  SOCIAL_PLATFORM_CATALOG.map((p) => p.platform)
);

export function sanitizeOwnerSocialUrl(rawUrl: unknown, platform?: SocialPlatformId): string {
  const val = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!val) return '';
  if (/^javascript:/i.test(val) || /^data:/i.test(val) || /^vbscript:/i.test(val)) {
    return '';
  }
  if (platform === 'whatsapp' && /^\+?[0-9][0-9\s\-()]{5,}$/.test(val)) {
    const digits = val.replace(/[^\d]/g, '');
    return digits.length >= 7 ? `https://wa.me/${digits}` : '';
  }
  if (/^(https?:\/\/|mailto:|tel:)/i.test(val)) {
    try {
      const parsed = new URL(val);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:' || parsed.protocol === 'tel:') {
        return val;
      }
      return '';
    } catch {
      return '';
    }
  }
  if (/^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}(\/.*)?$/i.test(val)) {
    return `https://${val}`;
  }
  return '';
}

export function createDefaultOwnerSocialLinks(): OwnerSocialLinkEntry[] {
  return SOCIAL_PLATFORM_CATALOG.map((p) => ({
    platform: p.platform,
    label: p.label,
    url: '',
    enabled: false,
  }));
}

export function normalizeOwnerSocialLinks(raw: unknown): OwnerSocialLinkEntry[] {
  const inputList = Array.isArray(raw) ? raw : [];
  const byPlatform = new Map<SocialPlatformId, Partial<OwnerSocialLinkEntry>>();

  for (const item of inputList) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const rawPlat = String(rec.platform || '').trim().toLowerCase() as SocialPlatformId;
    if (!VALID_SOCIAL_PLATFORM_IDS.has(rawPlat)) continue;
    byPlatform.set(rawPlat, {
      platform: rawPlat,
      label: typeof rec.label === 'string' && rec.label.trim() ? rec.label.trim().slice(0, 40) : undefined,
      url: sanitizeOwnerSocialUrl(rec.url, rawPlat),
      enabled: Boolean(rec.enabled),
    });
  }

  return SOCIAL_PLATFORM_CATALOG.map((meta) => {
    const saved = byPlatform.get(meta.platform);
    return {
      platform: meta.platform,
      label: saved?.label || meta.label,
      url: saved?.url || '',
      enabled: Boolean(saved?.enabled),
    };
  });
}

export const SOUND_PRESET_CATALOG: ReadonlyArray<{
  id: SoundPresetId;
  label: string;
  description: string;
}> = [
  {
    id: 'obsidian_chime',
    label: 'Obsidian Chime',
    description: 'Crisp three-note ascending studio chime',
  },
  {
    id: 'crescent_bell',
    label: 'Crescent Bell',
    description: 'Warm two-tone boutique register ping',
  },
  {
    id: 'double_ping',
    label: 'Double Ping',
    description: 'Clean high-clarity retail alert double chime',
  },
  {
    id: 'soft_drop',
    label: 'Soft Drop',
    description: 'Subtle muted luxury confirmation tone',
  },
];

export const VALID_SOUND_PRESET_IDS = new Set<SoundPresetId>(
  SOUND_PRESET_CATALOG.map((p) => p.id)
);

export const DEFAULT_OWNER_NOTIFICATION_PREFS: OwnerNotificationPreferences = {
  soundEnabled: true,
  newOrderSoundEnabled: true,
  preOrderSoundEnabled: true,
  paymentSoundEnabled: true,
  customerActivitySoundEnabled: true,
  importantAlertsSoundEnabled: true,
  otherSoundsEnabled: true,
  volume: 0.78,
  selectedSoundId: 'obsidian_chime',
  browserNotificationsEnabled: false,
  alerts: {
    newOrder: true,
    preOrder: true,
    payment: true,
    earlyAccess: true,
    lowStock: true,
    emailFailure: true,
  },
};

export function normalizeOwnerNotificationPrefs(raw: unknown): OwnerNotificationPreferences {
  if (!raw || typeof raw !== 'object') {
    return structuredClone(DEFAULT_OWNER_NOTIFICATION_PREFS);
  }
  const obj = raw as Record<string, unknown>;
  const rawAlerts = obj.alerts && typeof obj.alerts === 'object' ? (obj.alerts as Record<string, unknown>) : {};
  const presetCandidate = String(obj.selectedSoundId || '').trim() as SoundPresetId;

  const newOrderSound =
    typeof obj.newOrderSoundEnabled === 'boolean'
      ? obj.newOrderSoundEnabled
      : Boolean(DEFAULT_OWNER_NOTIFICATION_PREFS.newOrderSoundEnabled);
  const preOrderSound =
    typeof obj.preOrderSoundEnabled === 'boolean'
      ? obj.preOrderSoundEnabled
      : Boolean(DEFAULT_OWNER_NOTIFICATION_PREFS.preOrderSoundEnabled);
  const paymentSound =
    typeof obj.paymentSoundEnabled === 'boolean'
      ? obj.paymentSoundEnabled
      : Boolean(DEFAULT_OWNER_NOTIFICATION_PREFS.paymentSoundEnabled);
  const customerActivitySound =
    typeof obj.customerActivitySoundEnabled === 'boolean'
      ? obj.customerActivitySoundEnabled
      : typeof obj.otherSoundsEnabled === 'boolean'
      ? obj.otherSoundsEnabled
      : Boolean(DEFAULT_OWNER_NOTIFICATION_PREFS.customerActivitySoundEnabled);
  const importantAlertsSound =
    typeof obj.importantAlertsSoundEnabled === 'boolean'
      ? obj.importantAlertsSoundEnabled
      : typeof obj.otherSoundsEnabled === 'boolean'
      ? obj.otherSoundsEnabled
      : Boolean(DEFAULT_OWNER_NOTIFICATION_PREFS.importantAlertsSoundEnabled);

  return {
    soundEnabled:
      typeof obj.soundEnabled === 'boolean'
        ? obj.soundEnabled
        : DEFAULT_OWNER_NOTIFICATION_PREFS.soundEnabled,
    newOrderSoundEnabled: newOrderSound,
    preOrderSoundEnabled: preOrderSound,
    paymentSoundEnabled: paymentSound,
    customerActivitySoundEnabled: customerActivitySound,
    importantAlertsSoundEnabled: importantAlertsSound,
    otherSoundsEnabled:
      typeof obj.otherSoundsEnabled === 'boolean'
        ? obj.otherSoundsEnabled
        : DEFAULT_OWNER_NOTIFICATION_PREFS.otherSoundsEnabled,
    volume:
      typeof obj.volume === 'number' && Number.isFinite(obj.volume)
        ? Math.max(0, Math.min(1, Number(obj.volume.toFixed(2))))
        : DEFAULT_OWNER_NOTIFICATION_PREFS.volume,
    selectedSoundId: VALID_SOUND_PRESET_IDS.has(presetCandidate)
      ? presetCandidate
      : DEFAULT_OWNER_NOTIFICATION_PREFS.selectedSoundId,
    browserNotificationsEnabled:
      typeof obj.browserNotificationsEnabled === 'boolean'
        ? obj.browserNotificationsEnabled
        : DEFAULT_OWNER_NOTIFICATION_PREFS.browserNotificationsEnabled,
    alerts: {
      newOrder:
        typeof rawAlerts.newOrder === 'boolean'
          ? rawAlerts.newOrder
          : newOrderSound,
      preOrder:
        typeof rawAlerts.preOrder === 'boolean'
          ? rawAlerts.preOrder
          : preOrderSound,
      payment:
        typeof rawAlerts.payment === 'boolean'
          ? rawAlerts.payment
          : paymentSound,
      earlyAccess:
        typeof rawAlerts.earlyAccess === 'boolean'
          ? rawAlerts.earlyAccess
          : customerActivitySound,
      lowStock:
        typeof rawAlerts.lowStock === 'boolean'
          ? rawAlerts.lowStock
          : importantAlertsSound,
      emailFailure:
        typeof rawAlerts.emailFailure === 'boolean'
          ? rawAlerts.emailFailure
          : importantAlertsSound,
    },
  };
}

export const DEFAULT_OWNER_PREORDER_SETTINGS: OwnerPreOrderSettings = {
  preOrdersEnabledGlobally: true,
  ownerLockProductPreOrderEdits: false,
  upfrontPaymentNotice: 'Full payment upfront is required to secure a pre-order allocation.',
  bankTransferNotice:
    'WhatsApp Bank Transfer pre-orders remain Pending until the Owner personally verifies receipt of funds in the bank account.',
};

export function normalizeOwnerPreOrderSettings(raw: unknown): OwnerPreOrderSettings {
  if (!raw || typeof raw !== 'object') {
    return structuredClone(DEFAULT_OWNER_PREORDER_SETTINGS);
  }
  const obj = raw as Record<string, unknown>;
  return {
    preOrdersEnabledGlobally:
      typeof obj.preOrdersEnabledGlobally === 'boolean'
        ? obj.preOrdersEnabledGlobally
        : DEFAULT_OWNER_PREORDER_SETTINGS.preOrdersEnabledGlobally,
    ownerLockProductPreOrderEdits:
      typeof obj.ownerLockProductPreOrderEdits === 'boolean'
        ? obj.ownerLockProductPreOrderEdits
        : DEFAULT_OWNER_PREORDER_SETTINGS.ownerLockProductPreOrderEdits,
    upfrontPaymentNotice:
      typeof obj.upfrontPaymentNotice === 'string' && obj.upfrontPaymentNotice.trim()
        ? obj.upfrontPaymentNotice.trim().slice(0, 280)
        : DEFAULT_OWNER_PREORDER_SETTINGS.upfrontPaymentNotice,
    bankTransferNotice:
      typeof obj.bankTransferNotice === 'string' && obj.bankTransferNotice.trim()
        ? obj.bankTransferNotice.trim().slice(0, 320)
        : DEFAULT_OWNER_PREORDER_SETTINGS.bankTransferNotice,
  };
}

export function normalizeProductPreOrderConfig(raw: unknown): ProductPreOrderConfig {
  if (!raw || typeof raw !== 'object') {
    return {
      enabled: false,
      maxPreOrders: 0,
      reservedCount: 0,
      startDate: '',
      endDate: '',
      expectedShippingDate: '',
      ownerLocked: false,
    };
  }
  const obj = raw as Record<string, unknown>;
  const enabled = Boolean(obj.enabled);
  const maxPreOrders = Math.max(0, Math.floor(Number(obj.maxPreOrders) || 0));
  const reservedCount = Math.max(0, Math.floor(Number(obj.reservedCount) || 0));
  return {
    enabled,
    maxPreOrders,
    reservedCount,
    startDate: typeof obj.startDate === 'string' ? obj.startDate.trim() : '',
    endDate: typeof obj.endDate === 'string' ? obj.endDate.trim() : '',
    expectedShippingDate:
      typeof obj.expectedShippingDate === 'string' ? obj.expectedShippingDate.trim() : '',
    ownerLocked: Boolean(obj.ownerLocked),
  };
}

export function getPreOrderAvailability(
  preOrder?: ProductPreOrderConfig | null,
  globalEnabled = true,
  nowMs = Date.now()
): {
  isPreOrder: boolean;
  canOrder: boolean;
  remaining: number;
  maxPreOrders: number;
  reservedCount: number;
  reason?: string;
} {
  if (!preOrder || !preOrder.enabled) {
    return {
      isPreOrder: false,
      canOrder: false,
      remaining: 0,
      maxPreOrders: 0,
      reservedCount: 0,
    };
  }
  const maxPreOrders = Math.max(0, Math.floor(Number(preOrder.maxPreOrders) || 0));
  const reservedCount = Math.max(0, Math.floor(Number(preOrder.reservedCount) || 0));
  const remaining = Math.max(0, maxPreOrders - reservedCount);

  if (!globalEnabled) {
    return {
      isPreOrder: true,
      canOrder: false,
      remaining,
      maxPreOrders,
      reservedCount,
      reason: 'Pre-orders are temporarily paused.',
    };
  }

  if (preOrder.startDate) {
    const startMs = Date.parse(preOrder.startDate);
    if (Number.isFinite(startMs) && nowMs < startMs) {
      return {
        isPreOrder: true,
        canOrder: false,
        remaining,
        maxPreOrders,
        reservedCount,
        reason: `Pre-order opens ${preOrder.startDate.slice(0, 10)}.`,
      };
    }
  }

  if (preOrder.endDate) {
    const endRaw = preOrder.endDate.trim();
    const endMs = /^\d{4}-\d{2}-\d{2}$/.test(endRaw)
      ? Date.parse(`${endRaw}T23:59:59.999Z`)
      : Date.parse(endRaw);
    if (Number.isFinite(endMs) && nowMs > endMs) {
      return {
        isPreOrder: true,
        canOrder: false,
        remaining,
        maxPreOrders,
        reservedCount,
        reason: 'Pre-order window has closed.',
      };
    }
  }

  if (maxPreOrders <= 0 || remaining <= 0) {
    return {
      isPreOrder: true,
      canOrder: false,
      remaining: 0,
      maxPreOrders,
      reservedCount,
      reason: 'Pre-order allocation sold out.',
    };
  }

  return {
    isPreOrder: true,
    canOrder: true,
    remaining,
    maxPreOrders,
    reservedCount,
  };
}

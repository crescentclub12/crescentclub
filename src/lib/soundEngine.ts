import type { OwnerNotificationPreferences } from '../types.ts';

const OWNER_PREFS_STORAGE_KEY = 'crescent_owner_notif_prefs_v1';
const PLAYED_SOUND_IDS_KEY = 'crescent_owner_played_sound_ids_v1';

export const DEFAULT_OWNER_NOTIFICATION_PREFS: OwnerNotificationPreferences = {
  newOrderSoundEnabled: true,
  otherSoundsEnabled: true,
  volume: 0.78,
  browserNotificationsEnabled: false,
  alerts: {
    newOrder: true,
    payment: true,
    earlyAccess: true,
    lowStock: true,
    emailFailure: true,
  },
};

export function loadOwnerPrefs(): OwnerNotificationPreferences {
  try {
    const raw = window.localStorage.getItem(OWNER_PREFS_STORAGE_KEY);
    if (!raw) return DEFAULT_OWNER_NOTIFICATION_PREFS;
    const parsed = JSON.parse(raw) as Partial<OwnerNotificationPreferences>;
    return {
      newOrderSoundEnabled:
        typeof parsed.newOrderSoundEnabled === 'boolean'
          ? parsed.newOrderSoundEnabled
          : DEFAULT_OWNER_NOTIFICATION_PREFS.newOrderSoundEnabled,
      otherSoundsEnabled:
        typeof parsed.otherSoundsEnabled === 'boolean'
          ? parsed.otherSoundsEnabled
          : DEFAULT_OWNER_NOTIFICATION_PREFS.otherSoundsEnabled,
      volume:
        typeof parsed.volume === 'number'
          ? Math.max(0, Math.min(1, parsed.volume))
          : DEFAULT_OWNER_NOTIFICATION_PREFS.volume,
      browserNotificationsEnabled:
        typeof parsed.browserNotificationsEnabled === 'boolean'
          ? parsed.browserNotificationsEnabled
          : DEFAULT_OWNER_NOTIFICATION_PREFS.browserNotificationsEnabled,
      alerts: {
        ...DEFAULT_OWNER_NOTIFICATION_PREFS.alerts,
        ...(parsed.alerts || {}),
      },
    };
  } catch {
    return DEFAULT_OWNER_NOTIFICATION_PREFS;
  }
}

export function saveOwnerPrefs(prefs: OwnerNotificationPreferences): void {
  try {
    window.localStorage.setItem(OWNER_PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors
  }
}

let sharedCtx: AudioContext | null = null;
let audioUnlocked = false;
let unlockListenersAttached = false;
const memoryPlayedIds = new Set<string>();

function loadPlayedIds(): Set<string> {
  try {
    const raw = window.sessionStorage.getItem(PLAYED_SOUND_IDS_KEY);
    if (raw) {
      const list = JSON.parse(raw) as unknown;
      if (Array.isArray(list)) {
        for (const item of list) {
          if (typeof item === 'string') memoryPlayedIds.add(item);
        }
      }
    }
  } catch {
    // ignore
  }
  return memoryPlayedIds;
}

function markIdPlayed(id: string) {
  memoryPlayedIds.add(id);
  try {
    const recent = Array.from(memoryPlayedIds).slice(-250);
    window.sessionStorage.setItem(PLAYED_SOUND_IDS_KEY, JSON.stringify(recent));
  } catch {
    // ignore
  }
}

export function hasSoundPlayedForId(id?: string): boolean {
  if (!id) return false;
  return loadPlayedIds().has(id);
}

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (sharedCtx) return sharedCtx;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    sharedCtx = new Ctor();
    if (sharedCtx.state === 'running') {
      audioUnlocked = true;
    }
    return sharedCtx;
  } catch {
    return null;
  }
}

export function isAudioUnlocked(): boolean {
  if (sharedCtx && sharedCtx.state === 'running') {
    audioUnlocked = true;
  }
  return audioUnlocked;
}

export async function unlockAudioContext(): Promise<boolean> {
  const ctx = getAudioContext();
  if (!ctx) return false;
  try {
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    audioUnlocked = ctx.state === 'running';
    return audioUnlocked;
  } catch {
    return false;
  }
}

export function attachAudioUnlockListeners(): void {
  if (typeof window === 'undefined' || unlockListenersAttached) return;
  unlockListenersAttached = true;
  const onGesture = () => {
    void unlockAudioContext().then((ok) => {
      if (ok) {
        window.removeEventListener('pointerdown', onGesture);
        window.removeEventListener('keydown', onGesture);
        window.removeEventListener('touchstart', onGesture);
      }
    });
  };
  window.addEventListener('pointerdown', onGesture, { passive: true });
  window.addEventListener('keydown', onGesture, { passive: true });
  window.addEventListener('touchstart', onGesture, { passive: true });
}

function scheduleTone(
  ctx: AudioContext,
  freq: number,
  startOffsetSec: number,
  durationSec: number,
  peakGain: number,
  type: OscillatorType = 'sine'
) {
  const start = ctx.currentTime + startOffsetSec;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);

  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.001, peakGain), start + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + durationSec);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(start);
  osc.stop(start + durationSec + 0.02);
}

/**
 * Original CRESCENT synthesized new-order chime (no external copyrighted audio).
 */
export async function playNewOrderSound(
  volume = 0.78,
  dedupeKey?: string
): Promise<{ played: boolean; reason?: string }> {
  if (dedupeKey && hasSoundPlayedForId(dedupeKey)) {
    return { played: false, reason: 'already_played_for_order' };
  }

  const ctx = getAudioContext();
  if (!ctx) {
    return { played: false, reason: 'Web Audio API unavailable in this browser.' };
  }

  if (ctx.state === 'suspended') {
    try {
      await ctx.resume();
    } catch {
      return {
        played: false,
        reason: 'Browser blocked autoplay audio. Tap anywhere or click Test Sound to unlock.',
      };
    }
  }

  if (ctx.state !== 'running') {
    return {
      played: false,
      reason: 'AudioContext suspended until a user interaction unlocks sound.',
    };
  }

  audioUnlocked = true;
  const v = Math.max(0.05, Math.min(1, volume)) * 0.34;

  // Signature obsidian luxury chime: D5 -> A5 -> D6 crisp shimmer
  scheduleTone(ctx, 587.33, 0.0, 0.22, v * 0.9, 'triangle');
  scheduleTone(ctx, 880.0, 0.11, 0.28, v * 1.0, 'sine');
  scheduleTone(ctx, 1174.66, 0.24, 0.42, v * 0.75, 'sine');

  if (dedupeKey) {
    markIdPlayed(dedupeKey);
  }
  return { played: true };
}

export async function playAlertSound(
  volume = 0.65,
  kind: 'success' | 'warning' | 'info' | 'error' = 'info',
  dedupeKey?: string
): Promise<{ played: boolean; reason?: string }> {
  if (dedupeKey && hasSoundPlayedForId(dedupeKey)) {
    return { played: false, reason: 'already_played' };
  }

  const ctx = getAudioContext();
  if (!ctx) {
    return { played: false, reason: 'Web Audio API unavailable.' };
  }
  if (ctx.state === 'suspended') {
    try {
      await ctx.resume();
    } catch {
      return { played: false, reason: 'Audio blocked until user gesture.' };
    }
  }
  if (ctx.state !== 'running') {
    return { played: false, reason: 'AudioContext suspended.' };
  }

  audioUnlocked = true;
  const v = Math.max(0.05, Math.min(1, volume)) * 0.25;

  if (kind === 'error' || kind === 'warning') {
    scheduleTone(ctx, 392.0, 0.0, 0.16, v, 'triangle');
    scheduleTone(ctx, 329.63, 0.15, 0.24, v * 0.9, 'triangle');
  } else if (kind === 'success') {
    scheduleTone(ctx, 659.25, 0.0, 0.16, v, 'sine');
    scheduleTone(ctx, 987.77, 0.1, 0.24, v * 0.85, 'sine');
  } else {
    scheduleTone(ctx, 783.99, 0.0, 0.2, v * 0.8, 'sine');
  }

  if (dedupeKey) {
    markIdPlayed(dedupeKey);
  }
  return { played: true };
}

const INTRO_SEEN_KEY = 'crescent_boutique_intro_seen_v1';

// In-memory fallback guarantees zero errors & zero infinite intro loops in strict Private Browsing
let memoryIntroSeen = false;

export function hasCompletedBoutiqueIntro(): boolean {
  if (memoryIntroSeen) return true;
  if (typeof window === 'undefined') return false;
  try {
    if (window.sessionStorage.getItem(INTRO_SEEN_KEY) === '1') {
      memoryIntroSeen = true;
      return true;
    }
  } catch {
    // ignore storage access errors
  }
  try {
    if (window.localStorage.getItem(INTRO_SEEN_KEY) === '1') {
      memoryIntroSeen = true;
      return true;
    }
  } catch {
    // ignore storage access errors
  }
  return false;
}

export function markBoutiqueIntroCompleted(): void {
  memoryIntroSeen = true;
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(INTRO_SEEN_KEY, '1');
  } catch {
    // ignore private mode quota / security restrictions
  }
  try {
    window.localStorage.setItem(INTRO_SEEN_KEY, '1');
  } catch {
    // ignore private mode quota / security restrictions
  }
}

export function resetBoutiqueIntroForSession(): void {
  memoryIntroSeen = false;
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(INTRO_SEEN_KEY);
  } catch {
    // ignore
  }
  try {
    window.localStorage.removeItem(INTRO_SEEN_KEY);
  } catch {
    // ignore
  }
}

export function isReducedMotionPreferred(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

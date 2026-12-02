/**
 * Per-user, versioned localStorage cache for the screens that must stay
 * readable offline: profile, subjects and the active compete goal. It is only
 * read after a network failure and only written after a successful fetch, so a
 * live response always wins. Sign-out clears the user's entries.
 */
const CACHE_VERSION = "v1";
const CACHE_PREFIX = "valuable:cache:" + CACHE_VERSION + ":";

export type CachedName = "profile" | "subjects" | "goal" | "stats";

const CACHE_NAMES: CachedName[] = ["profile", "subjects", "goal", "stats"];

interface CacheEnvelope<T> {
  at: number;
  value: T;
}

function storageKey(userId: string, name: CachedName): string {
  return CACHE_PREFIX + name + ":" + userId;
}

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function readUserCache<T>(userId: string, name: CachedName): T | null {
  if (!userId) return null;
  const store = storage();
  if (!store) return null;
  try {
    const raw = store.getItem(storageKey(userId, name));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CacheEnvelope<T> | null;
    if (!parsed || typeof parsed !== "object" || !("value" in parsed)) {
      return null;
    }
    return parsed.value ?? null;
  } catch {
    return null;
  }
}

export function writeUserCache<T>(
  userId: string,
  name: CachedName,
  value: T,
): void {
  if (!userId) return;
  const store = storage();
  if (!store) return;
  try {
    const envelope: CacheEnvelope<T> = { at: Date.now(), value };
    store.setItem(storageKey(userId, name), JSON.stringify(envelope));
  } catch {
    /* quota or private mode: caching is best effort */
  }
}

/**
 * Drops the cached screens for one user. The focus-session queue
 * (valuable:session-queue:v1) is a different key and is never touched here.
 */
export function clearUserCache(userId: string | null | undefined): void {
  if (!userId) return;
  const store = storage();
  if (!store) return;
  for (const name of CACHE_NAMES) {
    try {
      store.removeItem(storageKey(userId, name));
    } catch {
      /* ignore */
    }
  }
}

/**
 * Per-user reminder preferences.
 *
 * Keyed by user id on purpose: the device can hold several accounts, and each
 * one keeps their own reminder choice (focusPrefs.ts stays device-global for
 * the DND/alert switches — do not merge the two).
 *
 * Same event pattern as focusPrefs so any screen can react to a change.
 */
export const REMINDER_PREFS_EVENT = "valuable:reminder-prefs-changed";

const STORAGE_KEY = "valuable-reminders:v1";

export interface ReminderPrefs {
  /** Daily study reminder on/off. */
  daily: boolean;
  /** "HH:mm" picked by the user, or null = derive from study history. */
  dailyTime: string | null;
  /** Evening streak saver on/off. */
  streak: boolean;
}

export const DEFAULT_REMINDER_PREFS: ReminderPrefs = {
  daily: false,
  dailyTime: null,
  streak: false,
};

type ReminderPrefsMap = Record<string, ReminderPrefs>;

const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isValidReminderTime(value: string): boolean {
  return TIME_PATTERN.test(value);
}

function emit(): void {
  try {
    window.dispatchEvent(new Event(REMINDER_PREFS_EVENT));
  } catch {
    /* non-fatal */
  }
}

function readAll(): ReminderPrefsMap {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    return parsed as ReminderPrefsMap;
  } catch {
    return {};
  }
}

function writeAll(map: ReminderPrefsMap): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    /* quota: the in-memory event still updates the UI */
  }
}

function normalize(value: unknown): ReminderPrefs {
  if (!value || typeof value !== "object") return { ...DEFAULT_REMINDER_PREFS };
  const v = value as Record<string, unknown>;
  const time = typeof v.dailyTime === "string" && isValidReminderTime(v.dailyTime)
    ? v.dailyTime
    : null;
  return {
    daily: v.daily === true,
    dailyTime: time,
    streak: v.streak === true,
  };
}

export function readReminderPrefs(userId: string | null | undefined): ReminderPrefs {
  if (!userId) return { ...DEFAULT_REMINDER_PREFS };
  const map = readAll();
  return normalize(map[userId]);
}

export function isRemindersEnabled(userId: string | null | undefined): boolean {
  const prefs = readReminderPrefs(userId);
  return prefs.daily || prefs.streak;
}

function update(userId: string, patch: Partial<ReminderPrefs>): ReminderPrefs {
  if (!userId) return { ...DEFAULT_REMINDER_PREFS };
  const map = readAll();
  const next = { ...normalize(map[userId]), ...patch };
  map[userId] = next;
  writeAll(map);
  emit();
  return next;
}

export function setReminderDaily(userId: string, on: boolean): ReminderPrefs {
  return update(userId, { daily: on });
}

export function setReminderDailyTime(userId: string, time: string | null): ReminderPrefs {
  return update(userId, {
    dailyTime: time && isValidReminderTime(time) ? time : null,
  });
}

export function setReminderStreak(userId: string, on: boolean): ReminderPrefs {
  return update(userId, { streak: on });
}

/** Drop one user's stored reminder choice (account deletion). */
export function clearReminderPrefs(userId: string): void {
  if (!userId) return;
  const map = readAll();
  if (!(userId in map)) return;
  delete map[userId];
  writeAll(map);
  emit();
}

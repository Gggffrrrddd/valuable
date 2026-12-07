import { readUserCache } from "./offlineCache";
import { readQueuedSessions } from "./sessionQueue";
import { readLiveFocusMarker } from "./localSession";

/**
 * LOCAL-calendar-day helpers for reminders only.
 *
 * The Stats screen intentionally buckets by UTC day (stats.ts dateKey) and that
 * is not changed here. Reminders must fire on the user's wall clock, so this
 * module derives its own day keys from started_at in local time. Same data
 * sources as readOfflineStats: the cached stats rows plus still-queued
 * sessions, and additionally the cross-tab live marker (a session that already
 * finished but whose app was killed before the save).
 */

const DAY_MS = 86_400_000;

interface CachedStatsSnapshot {
  rows?: unknown;
}

/** [id, started_at, seconds, completed, subject_tag] — stats.ts cache shape. */
type CachedRow = [string, string, number, boolean, string | null];

export function localDayKey(ms: number): string {
  const d = new Date(ms);
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${month}-${day}`;
}

export function startOfLocalDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function cachedStartTimes(userId: string): number[] {
  const snapshot = readUserCache<CachedStatsSnapshot>(userId, "stats");
  if (!snapshot || !Array.isArray(snapshot.rows)) return [];
  const out: number[] = [];
  for (const row of snapshot.rows as CachedRow[]) {
    if (!Array.isArray(row) || row.length < 2 || typeof row[1] !== "string") continue;
    const ms = Date.parse(row[1]);
    if (Number.isFinite(ms) && ms > 0) out.push(ms);
  }
  return out;
}

function queuedStartTimes(userId: string): number[] {
  const out: number[] = [];
  for (const entry of readQueuedSessions(userId)) {
    const ms = Date.parse(entry.startedAt);
    if (Number.isFinite(ms) && ms > 0) out.push(ms);
  }
  return out;
}

function liveStartTime(now: number): number[] {
  const marker = readLiveFocusMarker();
  if (!marker) return [];
  const endMs = marker.startMs + marker.pausedTotalMs + marker.durationMs;
  // Only a session that already ended counts as completed study time.
  if (endMs > now) return [];
  if (endMs < now - DAY_MS) return [];
  return [marker.startMs];
}

/** Every known session start (local, ms), newest first, de-duplicated. */
export function readSessionStartTimes(userId: string, now = Date.now()): number[] {
  if (!userId) return [];
  const all = [
    ...cachedStartTimes(userId),
    ...queuedStartTimes(userId),
    ...liveStartTime(now),
  ].filter((ms) => ms <= now + 60_000);
  return Array.from(new Set(all)).sort((a, b) => b - a);
}

export function hasSessionOnLocalDay(
  userId: string,
  dayMs: number,
  now = Date.now(),
): boolean {
  const key = localDayKey(dayMs);
  return readSessionStartTimes(userId, now).some((ms) => localDayKey(ms) === key);
}

/** Whether the user has already completed a session today (local day). */
export function completedTodayLocal(userId: string, now = Date.now()): boolean {
  return hasSessionOnLocalDay(userId, now, now);
}

/** Number of consecutive local days with a session, counted up to yesterday. */
export function streakAsOfYesterdayLocal(userId: string, now = Date.now()): number {
  const days = new Set(readSessionStartTimes(userId, now).map(localDayKey));
  let cursor = startOfLocalDay(now) - DAY_MS;
  let streak = 0;
  // 400 is a safe ceiling: one year of consecutive days.
  for (let i = 0; i < 400; i += 1) {
    if (!days.has(localDayKey(cursor))) break;
    streak += 1;
    cursor -= DAY_MS;
  }
  return streak;
}

export function lastSessionStartMs(userId: string, now = Date.now()): number | null {
  const times = readSessionStartTimes(userId, now);
  return times.length > 0 ? times[0] : null;
}

export const FALLBACK_REMINDER_TIME = "19:00";

function formatMinutes(totalMinutes: number): string {
  const clamped = Math.min(21 * 60 + 30, Math.max(6 * 60, totalMinutes));
  const hours = Math.floor(clamped / 60);
  const minutes = clamped % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

/**
 * B3: usual study time = median local start of the last 14 sessions, minus 30
 * min, clamped to 06:00-21:30; 19:00 with no history. Only used while the user
 * has not picked a time themselves.
 */
export function defaultReminderTime(userId: string, now = Date.now()): string {
  const times = readSessionStartTimes(userId, now).slice(0, 14);
  if (times.length === 0) return FALLBACK_REMINDER_TIME;
  const minutes = times
    .map((ms) => {
      const d = new Date(ms);
      return d.getHours() * 60 + d.getMinutes();
    })
    .sort((a, b) => a - b);
  const middle = Math.floor(minutes.length / 2);
  const median =
    minutes.length % 2 === 0
      ? (minutes[middle - 1] + minutes[middle]) / 2
      : minutes[middle];
  return formatMinutes(Math.round(median) - 30);
}

import { readUserCache } from "./offlineCache";
import { readQueuedSessions } from "./sessionQueue";
import { readLiveFocusMarker } from "./localSession";
import {
  addCalendarDays,
  dayKey,
  minutesOfDay,
  todayDayKey,
} from "./localDay";

/** Used only for the live marker's "too old to matter" window. */
const DAY_MS = 86_400_000;

/**
 * LOCAL-calendar-day helpers for reminders.
 *
 * Reminders must fire on the user's wall clock, so they use the same shared
 * day helper as Stats and Compete (lib/localDay): a session counts on the day
 * of its own zone, and "today" is the device's calendar day. Same data
 * sources as readOfflineStats: the cached stats rows plus still-queued
 * sessions, and additionally the cross-tab live marker (a session that already
 * finished but whose app was killed before the save).
 */

interface CachedStatsSnapshot {
  rows?: unknown;
}

/**
 * [id, started_at, seconds, completed, subject_tag, tz?] — stats.ts cache
 * shape. The zone is optional: snapshots cached before it existed read fine
 * and fall back to the device zone.
 */
type CachedRow = [string, string, number, boolean, string | null, string?];

interface SessionStart {
  ms: number;
  tz?: string | null;
}

export function localDayKey(ms: number, tz?: string | null): string {
  return dayKey(ms, tz);
}

function cachedSessionStarts(userId: string): SessionStart[] {
  const snapshot = readUserCache<CachedStatsSnapshot>(userId, "stats");
  if (!snapshot || !Array.isArray(snapshot.rows)) return [];
  const out: SessionStart[] = [];
  for (const row of snapshot.rows as CachedRow[]) {
    if (!Array.isArray(row) || row.length < 2 || typeof row[1] !== "string") continue;
    const ms = Date.parse(row[1]);
    if (!Number.isFinite(ms) || ms <= 0) continue;
    out.push({ ms, tz: typeof row[5] === "string" ? row[5] : null });
  }
  return out;
}

function queuedSessionStarts(userId: string): SessionStart[] {
  const out: SessionStart[] = [];
  for (const entry of readQueuedSessions(userId)) {
    const ms = Date.parse(entry.startedAt);
    if (Number.isFinite(ms) && ms > 0) out.push({ ms, tz: entry.tz ?? null });
  }
  return out;
}

function liveSessionStarts(userId: string, now: number): SessionStart[] {
  const marker = readLiveFocusMarker(userId);
  if (!marker) return [];
  const endMs = marker.startMs + marker.pausedTotalMs + marker.durationMs;
  // Only a session that already ended counts as completed study time.
  if (endMs > now) return [];
  if (endMs < now - DAY_MS) return [];
  // The live marker has no zone: it was written on this device.
  return [{ ms: marker.startMs, tz: null }];
}

/** Every known session start, with the zone it was recorded in, newest first. */
function readSessionStarts(userId: string, now = Date.now()): SessionStart[] {
  if (!userId) return [];
  const all = [
    ...cachedSessionStarts(userId),
    ...queuedSessionStarts(userId),
    ...liveSessionStarts(userId, now),
  ].filter((entry) => entry.ms <= now + 60_000);
  const seen = new Set<number>();
  const unique: SessionStart[] = [];
  for (const entry of all) {
    if (seen.has(entry.ms)) continue;
    seen.add(entry.ms);
    unique.push(entry);
  }
  return unique.sort((a, b) => b.ms - a.ms);
}

/** Every known session start (ms), newest first, de-duplicated. */
export function readSessionStartTimes(userId: string, now = Date.now()): number[] {
  return readSessionStarts(userId, now).map((entry) => entry.ms);
}

export function hasSessionOnLocalDay(
  userId: string,
  dayMs: number,
  now = Date.now(),
): boolean {
  const key = dayKey(dayMs);
  return readSessionStarts(userId, now).some(
    (entry) => dayKey(entry.ms, entry.tz) === key,
  );
}

/** Whether the user has already completed a session today (local day). */
export function completedTodayLocal(userId: string, now = Date.now()): boolean {
  return hasSessionOnLocalDay(userId, now, now);
}

/** Number of consecutive local days with a session, counted up to yesterday. */
export function streakAsOfYesterdayLocal(userId: string, now = Date.now()): number {
  const days = new Set(
    readSessionStarts(userId, now).map((entry) => dayKey(entry.ms, entry.tz)),
  );
  // Calendar stepping (never "minus 24h"), so a DST change cannot skip a day.
  let cursor = addCalendarDays(todayDayKey(undefined, now), -1);
  let streak = 0;
  // 400 is a safe ceiling: one year of consecutive days.
  for (let i = 0; i < 400; i += 1) {
    if (!days.has(cursor)) break;
    streak += 1;
    cursor = addCalendarDays(cursor, -1);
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
  const starts = readSessionStarts(userId, now).slice(0, 14);
  if (starts.length === 0) return FALLBACK_REMINDER_TIME;
  const minutes = starts
    .map((entry) => minutesOfDay(entry.ms, entry.tz))
    .sort((a, b) => a - b);
  const middle = Math.floor(minutes.length / 2);
  const median =
    minutes.length % 2 === 0
      ? (minutes[middle - 1] + minutes[middle]) / 2
      : minutes[middle];
  return formatMinutes(Math.round(median) - 30);
}

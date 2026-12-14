import { supabase, supabaseConfigured } from "@/lib/supabase";
import { deviceTimeZone } from "@/lib/localDay";
import { normalizeTz, withOptionalTz } from "@/lib/sessionTz";

/**
 * Offline-safe queue for completed focus sessions.
 *
 * A finished session is written here first (localStorage) and only then sent
 * to Supabase, so losing connectivity never loses the session. Every entry
 * carries a client generated uuid that is also `focus_sessions.id`, so a
 * retry is idempotent: writing the same row again is `on conflict do
 * nothing` instead of a duplicate.
 *
 * The queue holds entries for every user that signed in on this device. A
 * flush only ever processes the signed-in user's entries; signing out keeps
 * the queue, deleting the account clears it.
 */

const STORAGE_KEY = "valuable:session-queue:v1";

/** Fired after a flush wrote at least one session to Supabase. */
export const SESSION_QUEUE_SYNCED_EVENT = "valuable:sessions-synced";

/** Backoff steps for transient failures; the last one repeats. */
const RETRY_DELAYS_MS = [15_000, 60_000, 5 * 60_000];

/** Floor so a retry never spins, whatever the stored backoff says. */
const MIN_RETRY_MS = 5_000;

export interface QueuedSession {
  /** Client generated uuid — also the primary key of the Supabase row. */
  id: string;
  userId: string;
  subjectTag: string | null;
  startedAt: string;
  endedAt: string;
  durationSeconds: number;
  completedFully: boolean;
  queuedAt: number;
  attempts: number;
  nextAttemptAt: number;
  /** True when Supabase rejected the write for good (constraint / RLS). */
  failed: boolean;
  lastError: string | null;
  /** IANA zone the session ended in, for local-day bucketing. */
  tz?: string | null;
}

export interface SessionQueueInput {
  id?: string;
  userId: string;
  subjectTag: string | null;
  durationSeconds: number;
  completedFully: boolean;
  /**
   * Real wall-clock times, ISO. Used by a late recovery of a session that ended
   * while the app was gone, and by normal completion (stored start + computed
   * end) so the row matches the timer instead of the save moment. Callers that
   * omit them keep the old behaviour: end = now, start = end - duration.
   */
  startedAt?: string;
  endedAt?: string;
  /**
   * IANA zone the session was completed in. Defaults to the device zone at
   * save time, which is also what a late recovery must use.
   */
  tz?: string | null;
}

export interface FlushResult {
  synced: number;
  pending: number;
  failed: number;
}

interface QueueError {
  message?: string;
  code?: string;
  status?: number;
}

export function createSessionId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  // WebViews without crypto.randomUUID: RFC 4122 v4 fallback.
  const bytes = new Uint8Array(16);
  if (c && typeof c.getRandomValues === "function") c.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
}

function isQueuedSession(value: unknown): value is QueuedSession {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.id === "string" &&
    typeof v.userId === "string" &&
    typeof v.durationSeconds === "number" &&
    typeof v.queuedAt === "number"
  );
}

/**
 * Sessions written while localStorage refused the write (quota, private mode).
 * They live for the app's lifetime only: every flush retries them, and they are
 * never silently dropped. Small on purpose — one entry per finished session.
 */
let memoryQueue: QueuedSession[] = [];

function readQueue(): QueuedSession[] {
  const stored = readStoredQueue();
  if (memoryQueue.length === 0) return stored;
  const seen = new Set(stored.map((entry) => entry.id));
  return [...stored, ...memoryQueue.filter((entry) => !seen.has(entry.id))];
}

function readStoredQueue(): QueuedSession[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isQueuedSession).map((entry) => ({
      ...entry,
      attempts: entry.attempts ?? 0,
      nextAttemptAt: entry.nextAttemptAt ?? 0,
      failed: entry.failed ?? false,
      lastError: entry.lastError ?? null,
    }));
  } catch (error) {
    console.error("Session queue read failed:", error);
    return [];
  }
}

function writeQueue(entries: QueuedSession[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
    memoryQueue = [];
  } catch (error) {
    // Keep the sessions in memory so the next flush can still save them.
    console.error("Session queue write failed; holding sessions in memory:", error);
    memoryQueue = entries;
  }
}

function parseTimestamp(value: string | undefined): number | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && ms > 0 ? ms : null;
}

/**
 * Store a finished session locally. Callers must run this before any network
 * write: it is the only step that guarantees the session is not lost.
 */
export function enqueueSession(input: SessionQueueInput): QueuedSession {
  const now = Date.now();
  const requestedEnd = parseTimestamp(input.endedAt);
  const requestedStart = parseTimestamp(input.startedAt);
  const endedMs = requestedEnd ?? now;
  const startedMs =
    requestedStart !== null && requestedStart <= endedMs
      ? requestedStart
      : Math.max(0, endedMs - Math.max(0, input.durationSeconds) * 1000);
  const entry: QueuedSession = {
    id: input.id ?? createSessionId(),
    userId: input.userId,
    subjectTag: input.subjectTag,
    startedAt: new Date(startedMs).toISOString(),
    endedAt: new Date(endedMs).toISOString(),
    durationSeconds: input.durationSeconds,
    completedFully: input.completedFully,
    queuedAt: now,
    attempts: 0,
    nextAttemptAt: 0,
    failed: false,
    lastError: null,
    tz: normalizeTz(input.tz ?? deviceTimeZone()),
  };
  const entries = readQueue();
  const existing = entries.find((item) => item.id === entry.id);
  if (existing && existing.userId !== entry.userId) {
    throw new Error("This focus session belongs to another account.");
  }
  if (!existing) entries.push(entry);
  // Callers may clear the live record only when this write succeeds.
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
  memoryQueue = [];
  return existing ?? entry;
}

function retryDelay(attempts: number): number {
  const index = Math.min(Math.max(attempts, 1) - 1, RETRY_DELAYS_MS.length - 1);
  return Math.max(MIN_RETRY_MS, RETRY_DELAYS_MS[index]);
}

/**
 * A failure that will never succeed on retry: bad payload, constraint clash or
 * a row-level-security rejection. Network, timeout, 5xx and 401 stay retryable
 * because the token can be refreshed or the connection can come back.
 */
function isPermanentFailure(error: QueueError): boolean {
  const message = error.message ?? "";
  const status = error.status;
  const code = error.code ?? "";
  if (status === 401 || status === 408 || status === 429) return false;
  if (typeof status === "number" && status >= 500) return false;
  if (!status && /failed to fetch|network|load failed|timeout|abort|offline/i.test(message)) {
    return false;
  }
  if (status === 400 || status === 403 || status === 409 || status === 422) return true;
  if (code === "42501" || code.startsWith("23")) return true;
  return /row-level security|violates .*constraint|permission denied|invalid input/i.test(message);
}

let inFlight: { userId: string; result: Promise<FlushResult> } | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let retryUserId: string | null = null;

function scheduleRetry(userId: string): void {
  const pending = readQueue().filter((entry) => entry.userId === userId && !entry.failed);
  if (pending.length === 0) return;
  const next = Math.min(...pending.map((entry) => entry.nextAttemptAt || Date.now()));
  const delay = Math.max(MIN_RETRY_MS, next - Date.now());
  if (retryTimer) clearTimeout(retryTimer);
  retryUserId = userId;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    if (retryUserId) void flushSessionQueue(retryUserId);
  }, delay);
}

async function runFlush(userId: string): Promise<FlushResult> {
  const result: FlushResult = { synced: 0, pending: 0, failed: 0 };
  const now = Date.now();
  const due = readQueue()
    .filter((entry) => entry.userId === userId && !entry.failed && entry.nextAttemptAt <= now)
    .sort((a, b) => a.queuedAt - b.queuedAt);

  const isCurrentOwner = async () => {
    const { data } = await supabase.auth.getSession();
    return data.session?.user.id === userId;
  };

  // Oldest first, one at a time, so one bad row never blocks the batch.
  for (const entry of due) {
    if (!(await isCurrentOwner())) break;
    let error: QueueError | null = null;
    try {
      // The timezone column is optional: if the migration has not been run,
      // the same upsert is retried once without it so the session still
      // reaches the server (de-dup by client uuid is unchanged).
      const { error: writeError } = await withOptionalTz((includeTz) =>
        supabase.from("focus_sessions").upsert(
          {
            id: entry.id,
            user_id: entry.userId,
            subject_tag: entry.subjectTag,
            started_at: entry.startedAt,
            ended_at: entry.endedAt,
            duration_seconds: entry.durationSeconds,
            completed_fully: entry.completedFully,
            ...(includeTz && entry.tz ? { tz: entry.tz } : {}),
          },
          { onConflict: "id", ignoreDuplicates: true },
        ),
      );
      if (writeError) error = writeError;
    } catch (thrown) {
      error = { message: thrown instanceof Error ? thrown.message : String(thrown) };
    }

    const entries = readQueue();
    const stored = entries.find((candidate) => candidate.id === entry.id);
    if (!stored) continue;

    if (!error) {
      writeQueue(entries.filter((candidate) => candidate.id !== entry.id));
      result.synced += 1;
      continue;
    }

    if (!(await isCurrentOwner())) break;
    const message = error.message ?? "Unknown error";
    if (isPermanentFailure(error)) {
      stored.failed = true;
      stored.lastError = message;
      console.error("Session queue entry rejected by Supabase:", message, {
        id: entry.id,
      });
      writeQueue(entries);
      continue;
    }

    stored.attempts += 1;
    stored.lastError = message;
    stored.nextAttemptAt = Date.now() + retryDelay(stored.attempts);
    writeQueue(entries);
    break;
  }

  const remaining = readQueue().filter((entry) => entry.userId === userId);
  result.pending = remaining.filter((entry) => !entry.failed).length;
  result.failed = remaining.filter((entry) => entry.failed).length;

  if (result.synced > 0 && typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent(SESSION_QUEUE_SYNCED_EVENT, {
        detail: { userId, synced: result.synced },
      }),
    );
  }
  if (result.pending > 0 && await isCurrentOwner()) scheduleRetry(userId);
  return result;
}

/**
 * Send this user's queued sessions to Supabase, oldest first. Safe to call
 * from every trigger: concurrent calls share one in-flight pass, and a pass
 * never throws — failures stay queued with a backoff.
 */
export async function flushSessionQueue(userId: string): Promise<FlushResult> {
  if (!userId || !supabaseConfigured) return { synced: 0, pending: 0, failed: 0 };
  if (inFlight?.userId === userId) return inFlight.result;
  if (inFlight) {
    await inFlight.result;
    return flushSessionQueue(userId);
  }
  const run = runFlush(userId)
    .catch((error) => {
      console.error("Session queue flush failed:", error);
      return { synced: 0, pending: 0, failed: 0 };
    })
    .finally(() => {
      if (inFlight?.result === run) inFlight = null;
    });
  inFlight = { userId, result: run };
  return run;
}

/**
 * Read-only view of one user's pending entries, for screens that show local
 * data before it is synced. Never writes.
 */
export function readQueuedSessions(userId: string): QueuedSession[] {
  if (!userId) return [];
  return readQueue().filter((entry) => entry.userId === userId);
}

/** Drop every queued session of one user (account deletion). */
export function clearSessionQueueForUser(userId: string): void {
  memoryQueue = memoryQueue.filter((entry) => entry.userId !== userId);
  writeQueue(readQueue().filter((entry) => entry.userId !== userId));
}

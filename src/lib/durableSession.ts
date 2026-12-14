import { MIN_BREAK_MINUTES, clampBreakMinutes } from "./timerLimits";

/**
 * Durable copy of the live focus session.
 *
 * sessionStorage dies with the WebView, so an OS kill, a swipe-away or a
 * reboot used to erase a running session. This localStorage mirror is the same
 * session in one JSON value, written whenever the session changes and read
 * only when sessionStorage is empty (fresh WebView). It never replaces the
 * sessionStorage keys: every read path keeps working exactly as before.
 *
 * It also carries the user id, because the device can be shared: a session
 * belonging to another account is ignored (and never saved for the wrong one).
 */
export const DURABLE_SESSION_KEY = "valuable-live-session:v1";

export interface DurableLiveSession {
  id: string;
  userId: string;
  startMs: number;
  durationMs: number;
  pausedAtMs: number | null;
  pausedTotalMs: number;
  subjectTag: string | null;
  breakMinutes: number;
  /** Particle Painting slot pinned for this session. Optional: records
   *  written before this field existed simply have none (recovered older
   *  sessions fall back to the normal round-robin pick). */
  paintingIndex?: number | null;
  /** When the mirror was written; lets a corrupt/old value be recognized. */
  savedAtMs: number;
}

export type DurableSessionInput = Omit<DurableLiveSession, "savedAtMs" | "id">;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** A usable painting slot, or null. The range is validated by the visual
 *  itself (it owns the artwork list); this only rejects garbage types. */
function normalizePaintingIndex(value: unknown): number | null {
  if (!isFiniteNumber(value)) return null;
  if (!Number.isInteger(value) || value < 0) return null;
  return value;
}

export function writeDurableLiveSession(input: DurableSessionInput): void {
  if (typeof window === "undefined") return;
  try {
    if (
      !input.userId ||
      !isFiniteNumber(input.startMs) ||
      input.startMs <= 0 ||
      !isFiniteNumber(input.durationMs) ||
      input.durationMs <= 0
    ) {
      return;
    }
    const previous = readDurableLiveSession();
    const value: DurableLiveSession = {
      id: previous?.startMs === input.startMs && previous.userId === input.userId
        ? previous.id : crypto.randomUUID(),
      userId: input.userId,
      startMs: input.startMs,
      durationMs: input.durationMs,
      pausedAtMs: isFiniteNumber(input.pausedAtMs) ? input.pausedAtMs : null,
      pausedTotalMs: isFiniteNumber(input.pausedTotalMs)
        ? Math.max(0, input.pausedTotalMs)
        : 0,
      subjectTag: input.subjectTag ?? null,
      breakMinutes: clampBreakMinutes(input.breakMinutes || MIN_BREAK_MINUTES),
      paintingIndex: normalizePaintingIndex(input.paintingIndex),
      savedAtMs: Date.now(),
    };
    window.localStorage.setItem(DURABLE_SESSION_KEY, JSON.stringify(value));
  } catch {
    // Quota or private mode: the session still lives in sessionStorage.
  }
}

export function readDurableLiveSession(): DurableLiveSession | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(DURABLE_SESSION_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const v = parsed as Record<string, unknown>;
    if (typeof v.userId !== "string" || !v.userId) return null;
    if (!isFiniteNumber(v.startMs) || v.startMs <= 0) return null;
    if (!isFiniteNumber(v.durationMs) || v.durationMs <= 0) return null;
    if (typeof v.id !== "string") {
      v.id = crypto.randomUUID();
      window.localStorage.setItem(DURABLE_SESSION_KEY, JSON.stringify(v));
    }
    return {
      id: v.id as string,
      userId: v.userId,
      startMs: v.startMs,
      durationMs: v.durationMs,
      pausedAtMs: isFiniteNumber(v.pausedAtMs) ? v.pausedAtMs : null,
      pausedTotalMs: isFiniteNumber(v.pausedTotalMs)
        ? Math.max(0, v.pausedTotalMs)
        : 0,
      subjectTag: typeof v.subjectTag === "string" ? v.subjectTag : null,
      breakMinutes: clampBreakMinutes(
        isFiniteNumber(v.breakMinutes)
          ? v.breakMinutes
          : MIN_BREAK_MINUTES,
      ),
      // Absent in records written before this field existed.
      paintingIndex: normalizePaintingIndex(v.paintingIndex),
      savedAtMs: isFiniteNumber(v.savedAtMs) ? v.savedAtMs : 0,
    };
  } catch {
    return null;
  }
}

/**
 * Record which painting the running session is on, without touching the rest
 * of the mirror (the caller may not know the session fields; FocusTimer keeps
 * them fresh on start/pause/resume). A no-op when there is no mirror, when it
 * belongs to another user, or when the slot is already the same.
 */
export function setDurablePaintingIndex(
  userId: string,
  paintingIndex: number,
): void {
  const slot = normalizePaintingIndex(paintingIndex);
  if (typeof window === "undefined" || !userId || slot === null) return;
  try {
    const raw = window.localStorage.getItem(DURABLE_SESSION_KEY);
    if (!raw) return;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return;
    const v = parsed as Record<string, unknown>;
    if (v.userId !== userId) return;
    if (normalizePaintingIndex(v.paintingIndex) === slot) return;
    window.localStorage.setItem(
      DURABLE_SESSION_KEY,
      JSON.stringify({ ...v, paintingIndex: slot }),
    );
  } catch {
    /* quota or corrupt mirror — recovery just re-picks, harmless */
  }
}

export function clearDurableLiveSession(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(DURABLE_SESSION_KEY);
  } catch {
    /* non-fatal */
  }
}


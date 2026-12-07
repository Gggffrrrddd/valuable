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
  userId: string;
  startMs: number;
  durationMs: number;
  pausedAtMs: number | null;
  pausedTotalMs: number;
  subjectTag: string | null;
  breakMinutes: number;
  /** When the mirror was written; lets a corrupt/old value be recognized. */
  savedAtMs: number;
}

export type DurableSessionInput = Omit<DurableLiveSession, "savedAtMs">;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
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
    const value: DurableLiveSession = {
      userId: input.userId,
      startMs: input.startMs,
      durationMs: input.durationMs,
      pausedAtMs: isFiniteNumber(input.pausedAtMs) ? input.pausedAtMs : null,
      pausedTotalMs: isFiniteNumber(input.pausedTotalMs)
        ? Math.max(0, input.pausedTotalMs)
        : 0,
      subjectTag: input.subjectTag ?? null,
      breakMinutes: clampBreakMinutes(input.breakMinutes || MIN_BREAK_MINUTES),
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
    return {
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
      savedAtMs: isFiniteNumber(v.savedAtMs) ? v.savedAtMs : 0,
    };
  } catch {
    return null;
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


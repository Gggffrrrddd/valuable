/*
 * Shared read-only view of the focus session that FocusTimer persists in
 * sessionStorage. The study table's own seat (seat 1) reflects this state
 * directly instead of going through presence polling.
 *
 * The keys below are the storage contract with FocusTimer — keep values in sync
 * (FocusTimer imports them from here).
 */

import { readDurableLiveSession } from './durableSession';

export const SESSION_START_KEY = 'valuable-session-start';
export const SESSION_ID_KEY = 'valuable-session-id';
export const SESSION_OWNER_KEY = 'valuable-session-owner';
export const SESSION_DURATION_KEY = 'valuable-session-duration';
export const SESSION_PAUSED_AT_KEY = 'valuable-session-paused-at';
export const SESSION_PAUSED_TOTAL_KEY = 'valuable-session-paused-total';
export const SESSION_SUBJECT_KEY = 'valuable-session-subject';
export const SESSION_BREAK_KEY = 'valuable-session-break';
/** Garden finale choices, persisted so a mid-session refresh keeps them. */
export const SESSION_PALETTE_KEY = 'valuable-session-palette';
export const SESSION_PHRASE_KEY = 'valuable-session-phrase';
/** Particle Painting index pinned for the live session (same idea as the two
 *  above): leaving the stage and coming back must not re-pick the artwork. */
export const SESSION_PAINTING_KEY = 'valuable-session-painting';

export type LocalFocusState = 'idle' | 'focusing' | 'paused';

export interface LocalFocusSnapshot {
  state: LocalFocusState;
  /** ISO timestamp of the running/paused session's start, when one exists. */
  sessionStartedAt: string | null;
}

export function readLiveSessionId(userId?: string): string | null {
  if (!userId || !sessionStorage.getItem(SESSION_START_KEY)) return null;
  const owner = sessionStorage.getItem(SESSION_OWNER_KEY);
  if (owner === userId) return sessionStorage.getItem(SESSION_ID_KEY);
  if (owner) return null;
  // Older live keys have no owner. Adopt them only with a matching mirror.
  const mirror = readDurableLiveSession();
  if (mirror?.userId !== userId || mirror.startMs !== Number(sessionStorage.getItem(SESSION_START_KEY))) return null;
  sessionStorage.setItem(SESSION_ID_KEY, mirror.id);
  sessionStorage.setItem(SESSION_OWNER_KEY, userId);
  return mirror.id;
}

export function readLocalFocusState(userId?: string): LocalFocusState {
  if (!readLiveSessionId(userId)) return 'idle';
  const pausedAtRaw = sessionStorage.getItem(SESSION_PAUSED_AT_KEY);
  if (pausedAtRaw) return 'paused';
  return 'focusing';
}

export function readLocalFocusSnapshot(userId: string): LocalFocusSnapshot {
  const state = readLocalFocusState(userId);
  if (state === 'idle') return { state, sessionStartedAt: null };
  const startMs = Number(sessionStorage.getItem(SESSION_START_KEY));
  return {
    state,
    sessionStartedAt: Number.isFinite(startMs) && startMs > 0 ? new Date(startMs).toISOString() : null,
  };
}

/* --------------------------------------------------------------------------
   Cross-tab live focus marker.
   FocusTimer owns sessionStorage (per tab). This tiny localStorage mirror lets
   the Compete tab show live growth while a session runs in another tab.
   -------------------------------------------------------------------------- */
export const LIVE_FOCUS_KEY = 'valuable-live-focus';

export interface LiveFocusMarker {
  id: string;
  userId: string;
  startMs: number;
  durationMs: number;
  pausedAtMs: number | null;
  pausedTotalMs: number;
}

/** Mirror the current sessionStorage timer state for other tabs. */
export function syncLiveFocus(userId?: string): void {
  try {
    const id = readLiveSessionId(userId);
    if (!userId || !id) return;
    const startMs = Number(sessionStorage.getItem(SESSION_START_KEY));
    const durationMs = Number(sessionStorage.getItem(SESSION_DURATION_KEY) ?? 0) * 1000;
    if (!Number.isFinite(startMs) || startMs <= 0 || !Number.isFinite(durationMs) || durationMs <= 0) {
      localStorage.removeItem(LIVE_FOCUS_KEY);
      return;
    }
    const pausedAtRaw = sessionStorage.getItem(SESSION_PAUSED_AT_KEY);
    const marker: LiveFocusMarker = {
      id,
      userId,
      startMs,
      durationMs,
      pausedAtMs: pausedAtRaw ? Number(pausedAtRaw) : null,
      pausedTotalMs: Number(sessionStorage.getItem(SESSION_PAUSED_TOTAL_KEY) ?? 0),
    };
    localStorage.setItem(LIVE_FOCUS_KEY, JSON.stringify(marker));
  } catch {
    /* storage can be unavailable in private mode */
  }
}

export function clearLiveFocus(userId: string, id: string): void {
  try {
    if (readLiveFocusMarker(userId)?.id !== id) return;
    localStorage.removeItem(LIVE_FOCUS_KEY);
  } catch {
    /* non-fatal */
  }
}

/**
 * The raw cross-tab marker, or null when no session is mirrored. Reminder
 * planning reads it so a session that already finished (but whose app was
 * killed before the save) still counts as "studied today".
 */
export function readLiveFocusMarker(userId: string): LiveFocusMarker | null {
  try {
    const raw = localStorage.getItem(LIVE_FOCUS_KEY);
    if (!raw) return null;
    const marker = JSON.parse(raw) as LiveFocusMarker;
    if (!marker || marker.userId !== userId || !Number.isFinite(marker.startMs) || marker.startMs <= 0) return null;
    if (!Number.isFinite(marker.durationMs) || marker.durationMs <= 0) return null;
    return {
      id: marker.id,
      userId,
      startMs: marker.startMs,
      durationMs: marker.durationMs,
      pausedAtMs:
        typeof marker.pausedAtMs === "number" && Number.isFinite(marker.pausedAtMs)
          ? marker.pausedAtMs
          : null,
      pausedTotalMs:
        typeof marker.pausedTotalMs === "number" && Number.isFinite(marker.pausedTotalMs)
          ? Math.max(0, marker.pausedTotalMs)
          : 0,
    };
  } catch {
    return null;
  }
}

/** Elapsed focus milliseconds for a live session, or 0 when none is running. */
export function readLiveFocusElapsedMs(userId: string, now = Date.now()): number {
  try {
    const marker = readLiveFocusMarker(userId);
    if (!marker) return 0;
    // A session that crossed midnight should not leak into today's tree.
    if (new Date(marker.startMs).toDateString() !== new Date(now).toDateString()) return 0;
    const pausedNow = marker.pausedAtMs ? Math.max(0, now - marker.pausedAtMs) : 0;
    const elapsed = now - marker.startMs - marker.pausedTotalMs - pausedNow;
    return Math.max(0, Math.min(marker.durationMs, elapsed));
  } catch {
    return 0;
  }
}

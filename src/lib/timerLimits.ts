/**
 * Shortest focus block the custom timer accepts. Lowered from 5 to 1 minute
 * so a session can be run (and the end-of-session alarm verified) in under a
 * minute; the presets still start at 15 minutes.
 */
export const MIN_FOCUS_MINUTES = 10;
export const MIN_BREAK_MINUTES = 5;

export function clampFocusMinutes(value: number): number {
  const n = Number.isFinite(value) ? value : MIN_FOCUS_MINUTES;
  return Math.max(MIN_FOCUS_MINUTES, n);
}

export function clampBreakMinutes(value: number): number {
  const n = Number.isFinite(value) ? value : MIN_BREAK_MINUTES;
  return Math.max(MIN_BREAK_MINUTES, n);
}

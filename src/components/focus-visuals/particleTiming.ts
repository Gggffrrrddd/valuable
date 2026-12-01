/** Shared session-clock schedule for the painting's inner and outer dust. */
export function particleDepartedFraction(progress: number, duration: number): number {
  const p = Math.min(1, Math.max(0, progress));
  if (duration <= 0) return p;
  const elapsed = p * duration;
  // Start enough ahead for particles to travel, but reserve some until the
  // final seconds so the field does not finish at 97% on long sessions.
  const finale = Math.min(10, duration * 0.1);
  const lead = Math.min(7, finale * 0.7);
  const mainEnd = Math.max(1, duration - finale);
  const main = Math.min(1, Math.max(0, (elapsed + lead) / (mainEnd + lead)));
  const tail = Math.min(1, Math.max(0, (elapsed - mainEnd + 2) / Math.max(1, finale - 3)));
  return Math.min(1, 0.96 * main + 0.04 * tail);
}

/** Distance fraction to cover per frame to reach the canvas before the clock ends. */
export function deadlineStep(progress: number, duration: number, dt: number): number {
  if (duration <= 0) return 0;
  const remaining = Math.max(0, (1 - progress) * duration);
  return Math.min(1, dt / Math.max(dt, remaining - 0.9));
}

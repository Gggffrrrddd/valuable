/**
 * Tiny flag that tells app-level chrome (the offline banner) to stay out of
 * the full-screen rotated stages. It is deliberately independent of the native
 * system bars: the stages just publish when they own the screen.
 */
import { useSyncExternalStore } from "react";

let active = false;
const listeners = new Set<() => void>();

export function setImmersiveUiActive(value: boolean): void {
  if (active === value) return;
  active = value;
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      /* one listener must never break the stage */
    }
  }
}

export function getImmersiveUiActive(): boolean {
  return active;
}

export function subscribeImmersiveUi(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useImmersiveUiActive(): boolean {
  return useSyncExternalStore(
    subscribeImmersiveUi,
    getImmersiveUiActive,
    () => false,
  );
}

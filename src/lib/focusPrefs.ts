/**
 * Focus-session preferences that live entirely on the device: silencing
 * notifications while a session runs, and the end-of-session alert.
 *
 * localStorage matches how the visual theme and leaf are persisted, so the
 * settings screen and the timer read the same value without any provider.
 */

export const FOCUS_DND_KEY = "valuable-focus-dnd";
export const FOCUS_ALERT_KEY = "valuable-focus-alert";

/** Fired on the window whenever either toggle changes. */
export const FOCUS_PREFS_EVENT = "valuable:focus-prefs-changed";

export interface FocusPrefs {
  /** Silence notifications (alarms only) while a session runs. */
  dnd: boolean;
  /** Show a notification when the session ends. On by default. */
  alert: boolean;
}

function emit() {
  try {
    window.dispatchEvent(new Event(FOCUS_PREFS_EVENT));
  } catch {
    /* non-fatal */
  }
}

export function readFocusPrefs(): FocusPrefs {
  try {
    const rawAlert = localStorage.getItem(FOCUS_ALERT_KEY);
    return {
      dnd: localStorage.getItem(FOCUS_DND_KEY) === "1",
      alert: rawAlert === null ? true : rawAlert === "1",
    };
  } catch {
    return { dnd: false, alert: true };
  }
}

export function setFocusDnd(on: boolean): void {
  try {
    localStorage.setItem(FOCUS_DND_KEY, on ? "1" : "0");
  } catch {
    /* storage can be unavailable in private mode */
  }
  emit();
}

export function setFocusAlert(on: boolean): void {
  try {
    localStorage.setItem(FOCUS_ALERT_KEY, on ? "1" : "0");
  } catch {
    /* non-fatal */
  }
  emit();
}
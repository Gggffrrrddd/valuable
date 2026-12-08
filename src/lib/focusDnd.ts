import { Capacitor, registerPlugin } from "@capacitor/core";
import { readFocusPrefs } from "./focusPrefs";

interface FocusDndNative {
  isAccessGranted(): Promise<{ granted: boolean }>;
  openAccessSettings(): Promise<void>;
  /** App-notification settings page. Missing on builds before this method. */
  openNotificationSettings(): Promise<void>;
  enable(): Promise<{ changed: boolean; previous: number }>;
  restore(): Promise<void>;
  scheduleEnd(options: {
    atMs: number;
    title: string;
    body: string;
    notify: boolean;
  }): Promise<{ scheduled: boolean }>;
  cancelEnd(): Promise<void>;
  /** Posts the end-of-session alert immediately. Missing on older builds. */
  postEnd(options: { title: string; body: string }): Promise<void>;
}

/** Custom Android plugin: android/app/.../FocusDndPlugin.java */
const FocusDnd = registerPlugin<FocusDndNative>("FocusDnd");

/** Default copy for the native end-of-session notification. */
export const SESSION_END_ALERT_TITLE = "Session complete";
export const SESSION_END_ALERT_BODY =
  "Your focus session is over — time for a break.";

export interface SessionEndAlarm {
  /** Absolute wall-clock end time, in ms. */
  atMs: number;
  title?: string;
  body?: string;
}

export function isSupported(): boolean {
  try {
    return Capacitor.getPlatform() === "android";
  } catch {
    return false;
  }
}

/**
 * Whether Android grants this app the notification-policy access it needs.
 * Always false on web/iOS, so callers can treat it as "never available".
 */
export async function isAccessGranted(): Promise<boolean> {
  if (!isSupported()) return false;
  try {
    const result = await FocusDnd.isAccessGranted();
    return result?.granted === true;
  } catch {
    return false;
  }
}

/** Opens the system "Do Not Disturb access" list. No-op off Android. */
export async function openAccessSettings(): Promise<void> {
  if (!isSupported()) return;
  try {
    await FocusDnd.openAccessSettings();
  } catch (e) {
    console.warn("Could not open notification policy settings", e);
  }
}

/**
 * Opens this app's notification settings page, the only place a permanently
 * denied POST_NOTIFICATIONS can be re-enabled. Resolves false when this build
 * of the native plugin predates the method; callers then keep the manual
 * instructions visible.
 */
export async function openNotificationSettings(): Promise<boolean> {
  if (!isSupported()) return false;
  try {
    await FocusDnd.openNotificationSettings();
    return true;
  } catch (e) {
    console.warn("Could not open notification settings", e);
    return false;
  }
}

/**
 * Puts the device on alarms-only for the duration of a session. The native
 * side stores the previous filter and reports whether it changed anything.
 * Safe to call repeatedly and while the phone is already stricter.
 */
export async function enableForSession(): Promise<void> {
  if (!isSupported()) return;
  const prefs = readFocusPrefs();
  if (!prefs.dnd) return;
  try {
    await FocusDnd.enable();
  } catch (e) {
    // ACCESS_NOT_GRANTED or a revoked policy: the session simply runs with
    // notifications on rather than failing to start.
    console.warn("Focus DND not applied", e);
  }
}

/**
 * Undoes enable(). Never throws, and is a no-op when nothing was changed,
 * so every exit path of a session can call it unconditionally.
 */
export async function restoreAfterSession(): Promise<void> {
  if (!isSupported()) return;
  try {
    await FocusDnd.restore();
  } catch (e) {
    console.warn("Focus DND restore failed", e);
  }
}

/**
 * Arms exactly one native alarm at the session end. The receiver behind it
 * restores DND and posts the alert, so both happen even when the WebView is
 * backgrounded, frozen or killed.
 *
 * Reads the two device-local toggles itself: with both off nothing is armed,
 * and the notification is only posted when the alert toggle is on (the DND
 * restore is then a natural no-op, because enableForSession() never muted).
 * Re-arming replaces the previous alarm, so pause/resume cannot leave two.
 */
export async function scheduleEnd(alarm: SessionEndAlarm): Promise<void> {
  if (!isSupported()) return;
  if (!Number.isFinite(alarm.atMs) || alarm.atMs <= Date.now()) {
    await cancelEnd();
    return;
  }
  const prefs = readFocusPrefs();
  if (!prefs.dnd && !prefs.alert) {
    await cancelEnd();
    return;
  }
  try {
    await FocusDnd.scheduleEnd({
      atMs: alarm.atMs,
      title: alarm.title ?? SESSION_END_ALERT_TITLE,
      body: alarm.body ?? SESSION_END_ALERT_BODY,
      notify: prefs.alert,
    });
  } catch (e) {
    // Best effort: the in-app completion path still finishes the session.
    console.warn("Session end alarm not scheduled", e);
  }
}

/** Drops the native end alarm. Never throws; safe when none is armed. */
export async function cancelEnd(): Promise<void> {
  if (!isSupported()) return;
  try {
    await FocusDnd.cancelEnd();
  } catch {
    /* nothing armed, or the plugin is unavailable */
  }
}

/**
 * Posts the end-of-session notification right now, on the same
 * USAGE_ALARM channel the scheduled alarm uses.
 *
 * Why this exists: when the session ends while the app is in the foreground,
 * the phase effect cancels the pending native alarm at the same instant, so
 * the receiver never runs and the user hears nothing. Completing the timer
 * in-app now posts the alert itself. The Android notification id is the same
 * (4201), so a native alarm that already fired is simply replaced, never
 * duplicated. Respects the alert toggle and is a no-op off Android.
 */
export async function postSessionEndAlertNow(): Promise<void> {
  if (!isSupported()) return;
  if (!readFocusPrefs().alert) return;
  try {
    await FocusDnd.postEnd({
      title: SESSION_END_ALERT_TITLE,
      body: SESSION_END_ALERT_BODY,
    });
  } catch (e) {
    // Older native build without postEnd, or notifications blocked.
    console.warn("Session end alert not posted", e);
  }
}

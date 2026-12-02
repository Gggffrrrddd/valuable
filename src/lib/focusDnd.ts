import { Capacitor, registerPlugin } from "@capacitor/core";
import { readFocusPrefs } from "./focusPrefs";

interface FocusDndNative {
  isAccessGranted(): Promise<{ granted: boolean }>;
  openAccessSettings(): Promise<void>;
  enable(): Promise<{ changed: boolean; previous: number }>;
  restore(): Promise<void>;
}

/** Custom Android plugin: android/app/.../FocusDndPlugin.java */
const FocusDnd = registerPlugin<FocusDndNative>("FocusDnd");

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
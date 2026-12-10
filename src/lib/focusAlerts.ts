import { Capacitor } from "@capacitor/core";
import { readFocusPrefs } from "./focusPrefs";
import {
  SESSION_END_ALERT_BODY,
  SESSION_END_ALERT_TITLE,
  cancelEnd,
  isExactAlarmGranted,
  openExactAlarmSettings,
  scheduleEnd,
} from "./focusDnd";

/**
 * End-of-session alert, delivered natively on Android.
 *
 * Why not @capacitor/local-notifications any more: a normal notification is
 * silenced by "Alarms only", and only an alarm-typed channel is let through.
 * The plugin hardcodes AudioAttributes USAGE_NOTIFICATION for every channel it
 * creates (node_modules/@capacitor/local-notifications/.../
 * NotificationChannelManager.kt:86-91) and exposes no category field, so the
 * alert is posted from FocusDndAlarmReceiver on the USAGE_ALARM channel
 * "valuable_session_alarm_v1" instead. The plugin is still used for the
 * POST_NOTIFICATIONS permission flow and to purge notifications scheduled by
 * older builds.
 */
export const SESSION_ALERT_CHANNEL_ID = "valuable_session_alarm_v1";
export const SESSION_ALERT_NOTIFICATION_ID = 4201;
/* The old channel ("valuable_session_alerts") is deleted natively in
   FocusDndPlugin.ensureNotificationChannel(); Android cannot change a
   channel's audio attributes in place. */

function isAndroid(): boolean {
  try {
    return Capacitor.getPlatform() === "android";
  } catch {
    return false;
  }
}

/**
 * The plugin module, loaded on demand so the web/PWA build keeps it out of the
 * main chunk.
 *
 * Returning `mod.LocalNotifications` directly from this function used to throw
 * `"LocalNotifications.then()" is not implemented on android`: Capacitor hands
 * back a proxy, and an `async` return value is passed through Promise.resolve,
 * which touches `.then`. Every permission call therefore rejected, Android was
 * never asked, and the Settings switches could not turn on. Callers must
 * destructure the module instead of awaiting a proxy.
 */
type LocalNotificationsModule = typeof import("@capacitor/local-notifications");
let pluginPromise: Promise<LocalNotificationsModule> | null = null;
function plugin(): Promise<LocalNotificationsModule> {
  pluginPromise ??= import("@capacitor/local-notifications");
  return pluginPromise;
}

let legacyPurged = false;

/**
 * Drops the one notification an older build may still have queued in the
 * plugin's own store (id 4201). Runs once per app launch: after this build,
 * nothing schedules through the plugin any more.
 */
async function purgeLegacyAlert(): Promise<void> {
  if (legacyPurged) return;
  legacyPurged = true;
  try {
    const { LocalNotifications } = await plugin();
    await LocalNotifications.cancel({
      notifications: [{ id: SESSION_ALERT_NOTIFICATION_ID }],
    });
  } catch {
    /* nothing scheduled, or the plugin is unavailable */
  }
}

/**
 * Kept for callers (Settings toggling the alert on): the channel itself is
 * created natively in FocusDndPlugin.load(), so this only clears leftovers.
 */
export async function ensureSessionAlertChannel(): Promise<void> {
  if (!isAndroid()) return;
  await purgeLegacyAlert();
}

/**
 * Real POST_NOTIFICATIONS state, as Android reports it.
 *
 * "denied" is terminal: once the permission has been denied, Android stops
 * showing the dialog and every further request resolves to "denied" without
 * any UI. The only way back is the system app-notification settings page, so
 * callers must surface that path instead of silently retrying the request.
 */
export type NotificationPermission = "granted" | "prompt" | "denied" | "unknown";

function toState(display: string | undefined): NotificationPermission {
  if (display === "granted") return "granted";
  if (display === "denied") return "denied";
  if (display === "prompt" || display === "prompt-with-rationale") return "prompt";
  return "unknown";
}

/** Read-only check: never shows a prompt, safe to call on every refresh. */
export async function getNotificationPermission(): Promise<NotificationPermission> {
  if (!isAndroid()) return "unknown";
  try {
    const { LocalNotifications } = await plugin();
    const status = await LocalNotifications.checkPermissions();
    return toState(status.display);
  } catch {
    return "unknown";
  }
}

/**
 * Asks for POST_NOTIFICATIONS (dialog only the first time) and reports the
 * resulting state, so the UI can tell "user just allowed" apart from "Android
 * will not ask again".
 */
export async function requestNotificationPermission(): Promise<NotificationPermission> {
  if (!isAndroid()) return "unknown";
  try {
    const { LocalNotifications } = await plugin();
    let status = await LocalNotifications.checkPermissions();
    if (status.display !== "granted") {
      status = await LocalNotifications.requestPermissions();
    }
    return toState(status.display);
  } catch (e) {
    console.warn("Notification permission unavailable", e);
    return "unknown";
  }
}

/**
 * Asks for POST_NOTIFICATIONS the first time it is actually needed (the user
 * turns the toggle on, or a session starts with it on) — never on launch.
 * Returns false when denied or unavailable; callers just skip the alert.
 */
export async function requestSessionAlertPermission(): Promise<boolean> {
  return (await requestNotificationPermission()) === "granted";
}

/**
 * Android 14+ denies SCHEDULE_EXACT_ALARM by default, so the end-of-session
 * alert silently degrades to an inexact alarm until the user allows "Alarms &
 * reminders". Switching the alert on is the one moment that screen makes sense;
 * once the grant is there this is a single read and does nothing.
 */
export async function ensureExactAlarmAccess(): Promise<void> {
  if (!isAndroid()) return;
  try {
    if (await isExactAlarmGranted()) return;
    await openExactAlarmSettings();
  } catch {
    /* best effort: the alert still fires, just not exactly on time */
  }
}

/** Drops the pending end alarm (and any legacy plugin alert). Safe when none. */
export async function cancelSessionEndAlert(): Promise<void> {
  if (!isAndroid()) return;
  await cancelEnd();
  await purgeLegacyAlert();
}

/**
 * Schedules exactly one alert for the session end time. The native side
 * replaces any previous alarm, so pausing/resuming or re-computing the end
 * time can never leave two notifications queued.
 *
 * The alarm is armed even when the alert toggle is off but DND is on (the
 * receiver then only restores DND); with both off nothing is armed at all.
 */
export async function scheduleSessionEndAlert(endsAtMs: number): Promise<void> {
  if (!isAndroid()) return;
  await purgeLegacyAlert();
  if (readFocusPrefs().alert) {
    // Never blocks the schedule: a denied permission only costs the
    // notification, not the DND restore at the end of the session.
    await requestSessionAlertPermission();
  }
  await scheduleEnd({
    atMs: endsAtMs,
    title: SESSION_END_ALERT_TITLE,
    body: SESSION_END_ALERT_BODY,
  });
}

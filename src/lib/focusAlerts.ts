import { Capacitor } from "@capacitor/core";
import { readFocusPrefs } from "./focusPrefs";
import {
  SESSION_END_ALERT_BODY,
  SESSION_END_ALERT_TITLE,
  cancelEnd,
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

async function plugin() {
  const mod = await import("@capacitor/local-notifications");
  return mod.LocalNotifications;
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
    const LocalNotifications = await plugin();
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
 * Asks for POST_NOTIFICATIONS the first time it is actually needed (the user
 * turns the toggle on, or a session starts with it on) — never on launch.
 * Returns false when denied or unavailable; callers just skip the alert.
 */
export async function requestSessionAlertPermission(): Promise<boolean> {
  if (!isAndroid()) return false;
  try {
    const LocalNotifications = await plugin();
    let status = await LocalNotifications.checkPermissions();
    if (status.display !== "granted") {
      status = await LocalNotifications.requestPermissions();
    }
    return status.display === "granted";
  } catch (e) {
    console.warn("Session alert permission unavailable", e);
    return false;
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

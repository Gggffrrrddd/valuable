import { Capacitor } from "@capacitor/core";
import { readFocusPrefs } from "./focusPrefs";

/** High-importance channel created once for the end-of-session alert. */
export const SESSION_ALERT_CHANNEL_ID = "valuable_session_alerts";
export const SESSION_ALERT_NOTIFICATION_ID = 4201;
/** res/raw clip so the channel actually has a sound on Android 8+. */
const SESSION_ALERT_SOUND = "valuable_session_end.wav";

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

let channelReady = false;

/** Channel settings are immutable after creation, so this runs once. */
async function ensureChannel(): Promise<void> {
  if (channelReady) return;
  try {
    const LocalNotifications = await plugin();
    await LocalNotifications.createChannel({
      id: SESSION_ALERT_CHANNEL_ID,
      name: "Session complete",
      description: "Tells you when a focus session ends.",
      importance: 5,
      sound: SESSION_ALERT_SOUND,
      vibration: true,
    });
    channelReady = true;
  } catch (e) {
    console.warn("Session alert channel unavailable", e);
  }
}

export async function ensureSessionAlertChannel(): Promise<void> {
  if (!isAndroid()) return;
  await ensureChannel();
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

/** Drops any pending alert; safe when none exists. */
export async function cancelSessionEndAlert(): Promise<void> {
  if (!isAndroid()) return;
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
 * Schedules exactly one alert for the session end time. Any previous one is
 * cancelled first, so pausing/resuming or re-computing the end time can never
 * leave two notifications queued.
 */
export async function scheduleSessionEndAlert(endsAtMs: number): Promise<void> {
  if (!isAndroid()) return;
  const prefs = readFocusPrefs();
  if (!prefs.alert) {
    await cancelSessionEndAlert();
    return;
  }
  if (!Number.isFinite(endsAtMs) || endsAtMs <= Date.now()) {
    await cancelSessionEndAlert();
    return;
  }
  await cancelSessionEndAlert();
  const granted = await requestSessionAlertPermission();
  if (!granted) return;
  await ensureChannel();
  try {
    const LocalNotifications = await plugin();
    await LocalNotifications.schedule({
      notifications: [
        {
          id: SESSION_ALERT_NOTIFICATION_ID,
          title: "Session complete",
          body: "Your focus session is over — time for a break.",
          channelId: SESSION_ALERT_CHANNEL_ID,
          isExactNotification: true,
          schedule: {
            at: new Date(Math.max(Date.now() + 1000, endsAtMs)),
            allowWhileIdle: true,
          },
        },
      ],
    });
  } catch (e) {
    // Denied exact-alarm permission or anything else: no alert, no crash.
    console.warn("Session end alert not scheduled", e);
  }
}
import { Capacitor } from "@capacitor/core";
import type { LocalNotificationSchema } from "@capacitor/local-notifications";
import { readReminderPrefs, isValidReminderTime } from "./reminderPrefs";
import {
  completedTodayLocal,
  defaultReminderTime,
  lastSessionStartMs,
  streakAsOfYesterdayLocal,
} from "./reminderData";

/**
 * Daily study reminder + evening streak saver.
 *
 * Scheduling model: three one-shot notifications per reminder (today, +1, +2)
 * and a full re-plan whenever the inputs change (launch, foreground, toggle,
 * time change, session completed, sign-in). Nothing repeating, so if the app
 * is not opened for three days the reminders simply stop.
 *
 * The channel is a normal-priority notification channel: DND during a focus
 * session blocks it, and it never plays the session-end alarm sound. The
 * session-end alert id 4201 and channel valuable_session_alarm_v1 are not
 * touched here.
 */

export const REMINDER_CHANNEL_ID = "valuable_reminders_v1";
export const DAILY_REMINDER_IDS = [5101, 5102, 5103] as const;
export const STREAK_REMINDER_IDS = [5201, 5202, 5203] as const;

const ALL_REMINDER_IDS: number[] = [...DAILY_REMINDER_IDS, ...STREAK_REMINDER_IDS];

const DAY_MS = 86_400_000;
const STREAK_MINUTES = 21 * 60 + 30;

const DAILY_BODIES = [
  "Ready for a focus session? One session today keeps you moving.",
  "Your study time is coming up. Start when you're ready.",
  "A quiet block of focus is waiting. Start whenever you like.",
];

const STREAK_BODIES_WITH_COUNT = (n: number) => [
  `Your ${n}-day streak is still alive. One session tonight keeps it going.`,
  `${n} days in a row so far. One quick session keeps it safe.`,
  `A ${n}-day streak is a nice thing to keep. One session tonight is enough.`,
];

const STREAK_BODIES_PLAIN = [
  "One session tonight keeps your streak going.",
  "A short session tonight is all it takes to keep it going.",
  "Ready for one last focus before the day ends? Your streak stays warm.",
];

export function isReminderNotificationId(id: number): boolean {
  return ALL_REMINDER_IDS.includes(id);
}

/**
 * Loaded on demand (same trick as focusAlerts) so the web/PWA bundle keeps the
 * plugin out of the main chunk: nothing here ever runs off Android.
 */
type LocalNotificationsModule = typeof import("@capacitor/local-notifications");
let pluginPromise: Promise<LocalNotificationsModule> | null = null;
function plugin(): Promise<LocalNotificationsModule> {
  pluginPromise ??= import("@capacitor/local-notifications");
  return pluginPromise;
}

function variantIndex(userId: string, dayOffset: number, length: number): number {
  let hash = 0;
  for (let i = 0; i < userId.length; i += 1) {
    hash = (hash * 31 + userId.charCodeAt(i)) % 997;
  }
  return (hash + dayOffset) % length;
}

function parseMinutesOfDay(value: string): number | null {
  if (!isValidReminderTime(value)) return null;
  const [hours, minutes] = value.split(":").map(Number);
  return hours * 60 + minutes;
}

function atLocalTime(base: Date, dayOffset: number, minutesOfDay: number): Date {
  return new Date(
    base.getFullYear(),
    base.getMonth(),
    base.getDate() + dayOffset,
    Math.floor(minutesOfDay / 60),
    minutesOfDay % 60,
    0,
    0,
  );
}

async function canNotify(): Promise<boolean> {
  try {
    const { LocalNotifications } = await plugin();
    const result = await LocalNotifications.checkPermissions();
    return result.display === "granted";
  } catch {
    return false;
  }
}

/**
 * Importance 3 (default), default sound, no alarm category and no
 * bypassDnd flag: this channel is deliberately blockable by Do Not Disturb.
 */
async function ensureChannel(): Promise<boolean> {
  try {
    const { LocalNotifications } = await plugin();
    await LocalNotifications.createChannel({
      id: REMINDER_CHANNEL_ID,
      name: "Study reminders",
      description: "Daily study reminder and evening streak saver",
      importance: 3,
    });
    return true;
  } catch (error) {
    console.error("Reminder channel setup failed:", error);
    return false;
  }
}

export interface ReminderTapHandle {
  remove: () => Promise<void>;
}

/** B8: reminder taps are reported here; other notification ids are ignored. */
export async function listenForReminderTaps(
  onTap: (id: number) => void,
): Promise<ReminderTapHandle | null> {
  if (Capacitor.getPlatform() !== "android") return null;
  try {
    const { LocalNotifications } = await plugin();
    return await LocalNotifications.addListener(
      "localNotificationActionPerformed",
      (action) => {
        if (isReminderNotificationId(action.notification.id)) {
          onTap(action.notification.id);
        }
      },
    );
  } catch (error) {
    console.error("Reminder tap listener failed:", error);
    return null;
  }
}

export async function cancelReminders(): Promise<void> {
  if (Capacitor.getPlatform() !== "android") return;
  try {
    const { LocalNotifications } = await plugin();
    await LocalNotifications.cancel({
      notifications: ALL_REMINDER_IDS.map((id) => ({ id })),
    });
  } catch (error) {
    console.error("Reminder cancel failed:", error);
  }
}

/**
 * Re-plan the next three days of reminders for one user. Safe to call from
 * every trigger: it always cancels 5101-5103 / 5201-5203 first, and does
 * nothing at all when both switches are off.
 */
export async function planReminders(userId: string | null | undefined): Promise<void> {
  if (!userId || Capacitor.getPlatform() !== "android") return;
  try {
    const prefs = readReminderPrefs(userId);
    if (!prefs.daily && !prefs.streak) {
      await cancelReminders();
      return;
    }
    if (!(await canNotify())) return;
    const { LocalNotifications } = await plugin();
    if (!(await ensureChannel())) return;

    // Cancel before scheduling so a changed time never leaves the old one
    // behind (an id scheduled twice is replaced by the plugin, but cancelled
    // ids would otherwise stay armed when a day no longer qualifies).
    await cancelReminders();

    const now = Date.now();
    const nowDate = new Date(now);
    const studiedToday = completedTodayLocal(userId, now);
    const dailyTime = prefs.daily
      ? (prefs.dailyTime ?? defaultReminderTime(userId, now))
      : null;
    const dailyMinutes = dailyTime ? parseMinutesOfDay(dailyTime) : null;
    const streak = prefs.streak ? streakAsOfYesterdayLocal(userId, now) : 0;
    const lastStart = prefs.streak ? lastSessionStartMs(userId, now) : null;
    const streakEligible =
      prefs.streak &&
      streak >= 2 &&
      lastStart !== null &&
      now - lastStart <= 7 * DAY_MS;

    const notifications: LocalNotificationSchema[] = [];

    for (let dayOffset = 0; dayOffset < 3; dayOffset += 1) {
      if (dailyMinutes !== null) {
        const at = atLocalTime(nowDate, dayOffset, dailyMinutes);
        if (at.getTime() > now + 60_000 && !(dayOffset === 0 && studiedToday)) {
          notifications.push({
            id: DAILY_REMINDER_IDS[dayOffset],
            title: "Focus time",
            body: DAILY_BODIES[variantIndex(userId, dayOffset, DAILY_BODIES.length)],
            channelId: REMINDER_CHANNEL_ID,
            // Plugin default is exact (true); reminders are deliberately
            // inexact, so no exact-alarm grant/prompt is involved.
            isExactNotification: false,
            schedule: { at, allowWhileIdle: true },
          });
        }
      }

      if (streakEligible) {
        const at = atLocalTime(nowDate, dayOffset, STREAK_MINUTES);
        const skipToday = dayOffset === 0 && studiedToday;
        if (at.getTime() > now + 60_000 && !skipToday) {
          // Only today's copy can honestly claim the current count.
          const bodies =
            dayOffset === 0
              ? STREAK_BODIES_WITH_COUNT(streak)
              : STREAK_BODIES_PLAIN;
          notifications.push({
            id: STREAK_REMINDER_IDS[dayOffset],
            title: "Streak check",
            body: bodies[variantIndex(userId, dayOffset + 5, bodies.length)],
            channelId: REMINDER_CHANNEL_ID,
            isExactNotification: false,
            schedule: { at, allowWhileIdle: true },
          });
        }
      }
    }

    if (notifications.length === 0) return;
    await LocalNotifications.schedule({ notifications });
  } catch (error) {
    console.error("Reminder planning failed:", error);
  }
}

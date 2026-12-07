import { useCallback, useEffect, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { BellRing, Clock3, Flame } from "lucide-react";
import { Toggle } from "./SettingsFocus";
import { requestSessionAlertPermission } from "@/lib/focusAlerts";
import {
  REMINDER_PREFS_EVENT,
  isValidReminderTime,
  readReminderPrefs,
  setReminderDaily,
  setReminderDailyTime,
  setReminderStreak,
} from "@/lib/reminderPrefs";
import { defaultReminderTime } from "@/lib/reminderData";
import { useAuth } from "@/lib/auth";

/**
 * Android-only "Reminders" section in Settings.
 *
 * Two opt-in nudges, both off by default. Turning one on asks for the
 * notification permission (same helper as the session-end alert); a denial
 * leaves the switch off and shows the settings hint. Reminders use their own
 * normal-priority channel, so Do Not Disturb during a focus session blocks
 * them.
 */
export default function SettingsReminders() {
  const { session } = useAuth();
  const userId = session?.user.id;
  const native = Capacitor.getPlatform() === "android";
  const [daily, setDaily] = useState(false);
  const [streak, setStreak] = useState(false);
  const [time, setTime] = useState("19:00");
  const [hint, setHint] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(() => {
    if (!userId) return;
    const prefs = readReminderPrefs(userId);
    setDaily(prefs.daily);
    setStreak(prefs.streak);
    setTime(prefs.dailyTime ?? defaultReminderTime(userId));
  }, [userId]);

  useEffect(() => {
    if (!native || !userId) return;
    refresh();
    const onPrefs = () => refresh();
    window.addEventListener(REMINDER_PREFS_EVENT, onPrefs);
    return () => window.removeEventListener(REMINDER_PREFS_EVENT, onPrefs);
  }, [native, refresh, userId]);

  if (!native || !userId) return null;
  const uid = userId;

  async function ensurePermission(): Promise<boolean> {
    setBusy(true);
    try {
      const granted = await requestSessionAlertPermission();
      if (!granted) {
        setHint(
          "Notifications are off for Valuable. Turn them on in Android Settings, then try again.",
        );
        return false;
      }
      setHint(null);
      return true;
    } finally {
      setBusy(false);
    }
  }

  async function chooseDaily(next: boolean) {
    if (next) {
      setDaily(true);
      if (!(await ensurePermission())) {
        setDaily(false);
        return;
      }
    }
    setDaily(next);
    setReminderDaily(uid, next);
  }

  async function chooseStreak(next: boolean) {
    if (next) {
      setStreak(true);
      if (!(await ensurePermission())) {
        setStreak(false);
        return;
      }
    }
    setStreak(next);
    setReminderStreak(uid, next);
  }

  function chooseTime(value: string) {
    if (!isValidReminderTime(value)) return;
    setTime(value);
    setReminderDailyTime(uid, value);
  }

  return (
    <section className="mt-4 rounded-[1.5rem] border border-white/[.07] bg-white/[.025] p-5">
      <div className="page-kicker">Reminders</div>
      <h2 className="mt-1 text-sm font-bold text-stone-200">
        Keep your momentum
      </h2>
      <p className="mt-1 text-[11px] leading-5 text-stone-500">
        Optional nudges for the next three days. They stop on their own if you
        do not open the app, and Do Not Disturb still blocks them mid-session.
      </p>

      <div className="mt-4 flex items-start justify-between gap-4 border-t border-white/[.06] pt-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-sm font-bold text-stone-200">
            <BellRing className="h-4 w-4 text-lime-300" />
            Daily study reminder
          </div>
          <p className="mt-1 text-[11px] leading-5 text-stone-500">
            A short nudge at your usual study time. Skipped on days you have
            already finished a session.
          </p>
        </div>
        <Toggle
          on={daily}
          label="Daily study reminder"
          disabled={busy}
          onChange={(next) => void chooseDaily(next)}
        />
      </div>

      <div className="mt-3 flex items-center justify-between gap-4 rounded-xl bg-white/[.02] px-3 py-2">
        <div className="flex items-center gap-2 text-xs font-bold text-stone-300">
          <Clock3 className="h-4 w-4 text-stone-500" />
          Reminder time
        </div>
        <input
          type="time"
          value={time}
          disabled={!daily || busy}
          aria-label="Daily reminder time"
          onChange={(event) => chooseTime(event.target.value)}
          className="h-9 rounded-lg border border-white/10 bg-white/[.04] px-2 text-xs font-bold text-stone-200 [color-scheme:dark] disabled:opacity-40"
        />
      </div>
      {!daily && (
        <p className="mt-1 px-1 text-[10px] leading-4 text-stone-600">
          Your usual time is based on when you tend to start. You can change it
          once the reminder is on.
        </p>
      )}

      <div className="mt-4 flex items-start justify-between gap-4 border-t border-white/[.06] pt-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-sm font-bold text-stone-200">
            <Flame className="h-4 w-4 text-lime-300" />
            Streak saver (evening)
          </div>
          <p className="mt-1 text-[11px] leading-5 text-stone-500">
            One gentle nudge at 21:30, only when you have a 2+ day streak and
            today is still empty.
          </p>
        </div>
        <Toggle
          on={streak}
          label="Streak saver (evening)"
          disabled={busy}
          onChange={(next) => void chooseStreak(next)}
        />
      </div>

      {hint && (
        <p className="mt-3 rounded-xl bg-amber-300/10 px-3 py-2 text-[11px] leading-5 text-amber-200/80">
          {hint}
        </p>
      )}
    </section>
  );
}

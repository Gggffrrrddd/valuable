import { useCallback, useEffect, useRef, useState } from "react";
import { App as CapacitorApp } from "@capacitor/app";
import { BellRing, Moon } from "lucide-react";
import {
  isSupported,
  isAccessGranted,
  openAccessSettings,
  restoreAfterSession,
} from "@/lib/focusDnd";
import {
  ensureSessionAlertChannel,
  cancelSessionEndAlert,
  ensureExactAlarmAccess,
  getNotificationPermission,
  requestSessionAlertPermission,
  type NotificationPermission,
} from "@/lib/focusAlerts";
import { readFocusPrefs, setFocusAlert, setFocusDnd } from "@/lib/focusPrefs";

/**
 * Android-only "Focus" section in Settings.
 *
 * Two device-local switches. The DND one cannot take effect without a system
 * grant, so turning it on first explains why and opens that one screen; the
 * switch only stays on once the grant is actually there (re-checked every
 * time the app comes back to the foreground, which also covers revocation).
 */

/**
 * "The user is in the system DND screen right now, expecting the switch to
 * come back on." Persisted because the WebView can be recreated while the
 * Settings screen is in front of us, which used to lose the in-memory intent
 * and leave the switch off with the permission already granted.
 */
const DND_PENDING_KEY = "valuable-dnd-pending";

function readDndPending(): boolean {
  try {
    return window.localStorage.getItem(DND_PENDING_KEY) === "1";
  } catch {
    return false;
  }
}

function writeDndPending(on: boolean): void {
  try {
    if (on) window.localStorage.setItem(DND_PENDING_KEY, "1");
    else window.localStorage.removeItem(DND_PENDING_KEY);
  } catch {
    /* storage unavailable: the in-memory ref still covers this run */
  }
}

export function Toggle({
  on,
  label,
  onChange,
  disabled,
}: {
  on: boolean;
  label: string;
  onChange: (next: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={`relative h-6 w-11 shrink-0 rounded-full border transition ${
        on
          ? "border-lime-300/50 bg-lime-300/80"
          : "border-white/15 bg-white/[.07]"
      } ${disabled ? "opacity-40" : ""}`}
    >
      <span
        className={`absolute top-1/2 h-4 w-4 -translate-y-1/2 rounded-full bg-[#0b0d0c] transition-all ${
          on ? "left-[1.45rem]" : "left-[0.15rem]"
        }`}
      />
    </button>
  );
}

export default function SettingsFocus() {
  const supported = isSupported();
  const [dnd, setDnd] = useState(false);
  const [alert, setAlert] = useState(true);
  const [granted, setGranted] = useState(false);
  const [notif, setNotif] = useState<NotificationPermission>("unknown");
  const [sheetOpen, setSheetOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const wantsDndRef = useRef(false);
  const retryTimersRef = useRef<number[]>([]);

  const refresh = useCallback(async () => {
    if (!supported) return;
    const prefs = readFocusPrefs();
    const ok = await isAccessGranted();
    setGranted(ok);
    setAlert(prefs.alert);
    setNotif(await getNotificationPermission());
    if (wantsDndRef.current || readDndPending()) {
      // Coming back from the system screen after tapping Allow. The marker is
      // persisted, so this also works if the Activity was recreated while the
      // Settings screen was in front.
      if (ok) {
        wantsDndRef.current = false;
        writeDndPending(false);
        setFocusDnd(true);
        setDnd(true);
      } else {
        setDnd(false);
      }
      return;
    }
    if (prefs.dnd && !ok) {
      // Access was revoked (or never completed): the switch must show OFF.
      setFocusDnd(false);
      setDnd(false);
      void restoreAfterSession();
      return;
    }
    setDnd(prefs.dnd);
  }, [supported]);

  useEffect(() => {
    if (!supported) return;
    void refresh();
    let disposed = false;
    let handle: { remove: () => Promise<void> } | undefined;
    const clearRetries = () => {
      retryTimersRef.current.forEach((id) => window.clearTimeout(id));
      retryTimersRef.current = [];
    };
    void CapacitorApp.addListener("appStateChange", ({ isActive }) => {
      if (!isActive) return;
      void refresh();
      // Android can report the grant a beat after we resume (Samsung is
      // consistently late), so a single check right on resume was able to
      // read "not granted" and leave the switch off. Re-check twice, then
      // stop; refresh() is idempotent and cheap.
      clearRetries();
      retryTimersRef.current = [400, 1200].map((delay) =>
        window.setTimeout(() => void refresh(), delay),
      );
    }).then((listener) => {
      if (disposed) void listener.remove();
      else handle = listener;
    });
    return () => {
      disposed = true;
      clearRetries();
      void handle?.remove();
    };
  }, [refresh, supported]);

  if (!supported) return null;

  async function chooseDnd(next: boolean) {
    if (busy) return;
    if (!next) {
      setDnd(false);
      setFocusDnd(false);
      wantsDndRef.current = false;
      writeDndPending(false);
      void restoreAfterSession();
      return;
    }
    const ok = await isAccessGranted();
    setGranted(ok);
    if (ok) {
      setDnd(true);
      setFocusDnd(true);
      return;
    }
    // Not granted yet: explain first, then the system screen.
    wantsDndRef.current = true;
    writeDndPending(true);
    setSheetOpen(true);
  }

  async function allowDnd() {
    setBusy(true);
    try {
      await openAccessSettings();
    } finally {
      setBusy(false);
      setSheetOpen(false);
    }
  }

  function cancelDnd() {
    wantsDndRef.current = false;
    writeDndPending(false);
    setSheetOpen(false);
    setDnd(false);
  }

  async function chooseAlert(next: boolean) {
    setAlert(next);
    setFocusAlert(next);
    if (next) {
      const allowed = await requestSessionAlertPermission();
      await ensureSessionAlertChannel();
      // Exact alarms are a separate, user-granted permission on Android 14+.
      // Only worth asking for once the notification itself is allowed.
      if (allowed) await ensureExactAlarmAccess();
    } else {
      await cancelSessionEndAlert();
    }
  }

  return (
    <section className="mt-4 rounded-[1.5rem] border border-white/[.07] bg-white/[.025] p-5">
      <div className="page-kicker">Focus</div>
      <h2 className="mt-1 text-sm font-bold text-stone-200">
        During a session
      </h2>
      <p className="mt-1 text-[11px] leading-5 text-stone-500">
        These stay on this phone. Valuable never reads your notifications.
      </p>

      <div className="mt-4 flex items-start justify-between gap-4 border-t border-white/[.06] pt-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-sm font-bold text-stone-200">
            <Moon className="h-4 w-4 text-lime-300" />
            Silence notifications during focus
          </div>
          <p className="mt-1 text-[11px] leading-5 text-stone-500">
            Alarms only, from the moment a session starts until it pauses or
            ends. Your previous Do Not Disturb setting comes back after.
          </p>
          {!granted && dnd === false && (
            <p className="mt-1 text-[10px] leading-4 text-amber-200/70">
              {sheetOpen
                ? ""
                : "Needs the one-time Do Not Disturb permission."}
            </p>
          )}
          <p className="mt-1 text-[10px] leading-4 text-stone-600">
            For per-app control use Android Settings &gt; Digital Wellbeing &gt;
            Focus mode.
          </p>
        </div>
        <Toggle
          on={dnd}
          label="Silence notifications during focus"
          onChange={(next) => void chooseDnd(next)}
        />
      </div>

      <div className="mt-4 flex items-start justify-between gap-4 border-t border-white/[.06] pt-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-sm font-bold text-stone-200">
            <BellRing className="h-4 w-4 text-lime-300" />
            Alert when session ends
          </div>
          <p className="mt-1 text-[11px] leading-5 text-stone-500">
            One notification when the timer finishes, so a session that ends
            while the app is closed still reaches you.
          </p>
        </div>
        <Toggle
          on={alert}
          label="Alert when session ends"
          onChange={(next) => void chooseAlert(next)}
        />
      </div>

      {notif === "denied" && (
        <p className="mt-2 px-1 text-[10px] leading-4 text-amber-200/70">
          Notifications are blocked for Valuable, so this alert and every
          reminder stay silent even while switched on. Allow notifications in
          Android Settings to fix it.
        </p>
      )}

      {sheetOpen && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Do Not Disturb access"
          onClick={() => !busy && cancelDnd()}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-white/10 bg-[#101310] p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-sm font-bold text-stone-100">
              Allow Do Not Disturb access?
            </h3>
            <p className="mt-2 text-xs leading-5 text-stone-400">
              Android needs a one-time permission. Valuable only turns on Do Not
              Disturb (alarms only) while you focus and restores your previous
              setting after. It does not read your notifications or any content.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                data-android-back-close
                onClick={cancelDnd}
                disabled={busy}
                className="h-10 rounded-xl px-3 text-xs font-bold text-stone-400 hover:text-white disabled:opacity-40"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void allowDnd()}
                disabled={busy}
                className="h-10 rounded-xl bg-lime-300 px-4 text-xs font-extrabold text-[#11130f] transition hover:bg-lime-200 disabled:opacity-40"
              >
                {busy ? "Opening…" : "Allow"}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

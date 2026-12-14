import { useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { App as CapacitorApp } from "@capacitor/app";
import { AuthProvider, useAuth } from "@/lib/auth";
import { closeAndroidBackOverlay } from "@/lib/androidBackOverlay";
import { initSystemBars, showExitHint } from "@/lib/systemBars";
import { restoreAfterSession } from "@/lib/focusDnd";
import { readDurableLiveSession, writeDurableLiveSession } from "@/lib/durableSession";
import {
  SESSION_BREAK_KEY,
  SESSION_DURATION_KEY,
  SESSION_PAUSED_AT_KEY,
  SESSION_PAUSED_TOTAL_KEY,
  SESSION_START_KEY,
  SESSION_ID_KEY,
  SESSION_OWNER_KEY,
  SESSION_SUBJECT_KEY,
  SESSION_PAINTING_KEY,
  syncLiveFocus,
} from "@/lib/localSession";
import { REMINDER_PREFS_EVENT } from "@/lib/reminderPrefs";
import {
  cancelReminders,
  listenForReminderTaps,
  planReminders,
} from "@/lib/reminders";
import {
  SESSION_QUEUE_SYNCED_EVENT,
  enqueueSession,
  flushSessionQueue,
} from "@/lib/sessionQueue";
import { startPresenceHeartbeat } from "@/lib/presence";
import { breadcrumb, installTelemetry } from "@/lib/telemetry";
import AuthScreen from "@/screens/AuthScreen";
import AgeGate from "@/screens/AgeGate";
import FocusTimer, {
  readStoredSession,
  clearSessionStorage,
} from "@/screens/FocusTimer";
import StatsScreen from "@/screens/StatsScreen";
import BreakScreen from "@/screens/BreakScreen";
import PremiumScreen from "@/screens/PremiumScreen";
import FriendsScreen from "@/screens/FriendsScreen";
import StudyTableScreen from "@/screens/StudyTableScreen";
import CompeteScreen from "@/screens/CompeteScreen";
import SettingsScreen from "@/screens/SettingsScreen";
import { PremiumConfigProvider } from "@/lib/premium/PremiumConfigProvider";
import { usePremiumConfig } from "@/lib/premium/PremiumConfigProvider";
import { useEntitlement } from "@/lib/premium/useEntitlement";
import { isFeatureLocked } from "@/lib/premium/features";
import { OPEN_PREMIUM_EVENT, openPremiumPage } from "@/lib/premium/openPremium";
import { billing } from "@/lib/billing";
import { MIN_BREAK_MINUTES } from "@/lib/timerLimits";
import {
  Home,
  BarChart3,
  Users,
  Crown,
  LogOut,
  Timer,
  Sparkles,
  ArrowUpRight,
  Command,
  TreePine,
  MoreVertical,
  Download,
  Check,
  Settings2,
} from "lucide-react";

type Tab = "home" | "stats" | "compete" | "friends";
type Screen = "tab" | "timer" | "break" | "premium" | "table" | "settings";

/** Minimal shape of the PWA install prompt event. */
interface DeferredInstallPrompt extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

function isStandaloneDisplay(): boolean {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia?.("(display-mode: standalone)").matches ||
    (window.navigator as Navigator & { standalone?: boolean }).standalone ===
      true
  );
}

const TAB_STORAGE_KEY = "valuable-app-tab";
/** Legacy screen persistence (older builds) — only cleared, never restored. */
const SCREEN_STORAGE_KEY = "valuable-app-screen";

const VALID_TABS: Tab[] = ["home", "stats", "compete", "friends"];

function AppContent() {
  const { session, profile, loading, passwordRecovery, signOut, refreshProfile } = useAuth();
  const userId = session?.user.id;
  const { config } = usePremiumConfig();
  const { isPremium } = useEntitlement();
  const [tab, setTab] = useState<Tab>(() => {
    const saved = sessionStorage.getItem(TAB_STORAGE_KEY);
    return VALID_TABS.includes(saved as Tab) ? (saved as Tab) : "home";
  });
  // The screen follows deliberate actions only: a reload can never revive a
  // stale "timer"/"table" entry (an older build persisted the screen — its
  // key is dropped, not restored).
  const [screen, setScreen] = useState<Screen>(() => {
    try {
      const saved = sessionStorage.getItem(SCREEN_STORAGE_KEY);
      if (saved === "timer" || saved === "table") {
        sessionStorage.removeItem(SCREEN_STORAGE_KEY);
      }
    } catch {
      /* storage unavailable — start on the tab */
    }
    return "tab";
  });
  const [breakMinutes, setBreakMinutes] = useState(MIN_BREAK_MINUTES);
  // True when the study table was opened mid-session: the wall-clock timer
  // lives in sessionStorage, so the table unmounts FocusTimer safely and
  // "go back" remounts it into the same running session.
  const [tableFromTimer, setTableFromTimer] = useState(false);
  // Bumped when queued sessions reach Supabase so stats reload.
  const [statsVersion, setStatsVersion] = useState(0);

  useEffect(() => {
    const onOpenPremium = () => setScreen("premium");
    window.addEventListener(OPEN_PREMIUM_EVENT, onOpenPremium);
    return () => window.removeEventListener(OPEN_PREMIUM_EVENT, onOpenPremium);
  }, []);

  // Mobile overflow menu + PWA install prompt (captured for the menu item).
  const [menuOpen, setMenuOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [deferredPrompt, setDeferredPrompt] =
    useState<DeferredInstallPrompt | null>(null);
  const [installed, setInstalled] = useState(isStandaloneDisplay);
  const [showInstallHint, setShowInstallHint] = useState(false);
  // A Capacitor build is already an installed app: the PWA install UI (menu
  // item + hint) is a browser-only affordance and is hidden on native.
  const nativePlatform = Capacitor.isNativePlatform();

  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as DeferredInstallPrompt);
    };
    const onInstalled = () => {
      setInstalled(true);
      setDeferredPrompt(null);
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);
    const mq = window.matchMedia("(display-mode: standalone)");
    const onDisplayChange = () => setInstalled(isStandaloneDisplay());
    mq.addEventListener?.("change", onDisplayChange);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onInstalled);
      mq.removeEventListener?.("change", onDisplayChange);
    };
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  useEffect(() => {
    if (!accountMenuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setAccountMenuOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [accountMenuOpen]);

  async function handleInstallClick() {
    if (installed) return;
    if (deferredPrompt) {
      try {
        await deferredPrompt.prompt();
        await deferredPrompt.userChoice;
      } catch {
        /* prompt dismissed or failed — menu stays usable */
      }
      setDeferredPrompt(null);
      setMenuOpen(false);
      return;
    }
    setShowInstallHint((v) => !v);
  }

  useEffect(() => {
    sessionStorage.setItem(TAB_STORAGE_KEY, tab);
  }, [tab]);

  // System back-button base: mark the home entry once per page load so
  // sections trap exactly one level above it (section → home → exit).
  // Skipped when an entry already exists (reload mid-session order).
  useEffect(() => {
    try {
      if (!window.history.state)
        window.history.replaceState({ app: "home" }, "");
    } catch {
      /* history unavailable — back falls back to default behavior */
    }
    installTelemetry();
  }, []);

  // Latest session-saver for the back-button handler (registered once).
  const handleSessionCompleteRef = useRef(handleSessionComplete);
  handleSessionCompleteRef.current = handleSessionComplete;

  // System back-button protocol (single owner — FocusTimer never listens).
  // Stack invariant: [home] or [home, section]; timer entries are pushed by
  // FocusTimer on session start and replaced away by the reconcile effect.
  // Back from anywhere: live session → bank time exactly like an early quit
  // (same elapsed math: readStoredSession) and land on the home tab; no
  // session → land home anyway. Either way the NEXT back exits (stack holds
  // only home entries afterwards). Keys are cleared synchronously before the
  // async save, so a rapid double-back can never double-insert.
  useEffect(() => {
    if (Capacitor.getPlatform() === "android") return;
    const onPopState = () => {
      if (screen === "timer") {
        // The live-session guard owns back while a session exists. On the
        // setup screen there is no guard, so return to the tab that opened it.
        const live = readStoredSession(userId);
        if (live && live.remainingMs > 0) return;
        setScreen("tab");
        return;
      }
      const s = readStoredSession(userId);
      if (s && s.remainingMs > 0) {
        const elapsedSeconds = Math.max(0, Math.round(s.elapsedMs / 1000));
        const navigate = handleSessionCompleteRef.current(
          elapsedSeconds,
          s.subjectTag,
          false,
          s.breakMinutes,
          true,
          { id: s.id, userId: s.userId, startedAtMs: s.startMs, endedAtMs: s.pausedAtMs ?? Date.now() },
        );
        if (!navigate) return;
        clearSessionStorage(s.userId, s.id);
        navigate();
      } else {
        breadcrumb("nav", "back-to-home", {});
      }
      setTab("home");
      setScreen("tab");
      try {
        window.history.replaceState({ app: "home" }, "");
      } catch {
        /* ignore */
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [screen, userId]);

  const lastExitBack = useRef(0);
  const previousTabs = useRef<Tab[]>([]);
  const lastTab = useRef(tab);
  const pendingSessionBack = useRef(false);
  const backUser = useRef<string | null>(null);
  useEffect(() => {
    if (Capacitor.getPlatform() !== "android") return;
    const id = session?.user.id ?? null;
    if (backUser.current !== id) {
      backUser.current = id;
      previousTabs.current = [];
      lastTab.current = "home";
      setTab("home");
      setScreen("tab");
    }
  }, [session?.user.id]);
  useEffect(() => {
    if (lastTab.current !== tab) {
      previousTabs.current.push(lastTab.current);
      lastTab.current = tab;
    }
  }, [tab]);
  useEffect(() => {
    if (screen === "timer" && pendingSessionBack.current) {
      pendingSessionBack.current = false;
      window.setTimeout(() => window.dispatchEvent(new Event("valuable-native-session-back")), 100);
    }
  }, [screen]);

  // One Android listener owns hardware and gesture back; browser history stays web-only.
  useEffect(() => {
    if (Capacitor.getPlatform() !== "android") return;
    let disposed = false;
    let handle: { remove: () => Promise<void> } | undefined;
    void CapacitorApp.addListener("backButton", () => {
      if (closeAndroidBackOverlay()) return;
      if (menuOpen) { setMenuOpen(false); return; }
      if (accountMenuOpen) { setAccountMenuOpen(false); return; }
      if (readStoredSession(userId)) {
        if (screen === "table") {
          pendingSessionBack.current = true;
          setTableFromTimer(false);
          setScreen("timer");
        } else {
          window.dispatchEvent(new Event("valuable-native-session-back"));
        }
        return;
      }
      if (screen !== "tab") { setScreen("tab"); return; }
      if (tab !== "home") {
        const previous = previousTabs.current.pop() ?? "home";
        lastTab.current = previous;
        setTab(previous);
        return;
      }
      if (Date.now() - lastExitBack.current < 2000) void CapacitorApp.exitApp();
      else { lastExitBack.current = Date.now(); showExitHint(); }
    }).then((listener) => {
      if (disposed) void listener.remove();
      else handle = listener;
    });
    return () => {
      disposed = true;
      void handle?.remove();
    };
  }, [screen, tab, menuOpen, accountMenuOpen, userId]);

  // History reconcile: exactly one slot above home. Entering a section
  // swaps the slot (replace); entering from home pushes it. Home collapses
  // the slot. Timer screen entries are owned by FocusTimer — skipped here.
  // Desktop: same rules, zero visual change (history only).
  useEffect(() => {
    if (screen === "timer") return;
    let key: string;
    if (screen === "tab" && tab === "home") key = "home";
    else if (screen === "tab") key = tab;
    else key = screen; // break | premium | table
    try {
      const cur =
        (window.history.state as { app?: string } | null)?.app ?? null;
      if (cur === key) return;
      if (key === "home" || (cur !== null && cur !== "home")) {
        window.history.replaceState({ app: key }, "");
      } else {
        window.history.pushState({ app: key }, "");
      }
    } catch {
      /* ignore */
    }
  }, [screen, tab]);

  // Publish this user's presence while the app is foregrounded, so friends'
  // study tables can see them. Skips beats while the tab is hidden.
  // Record the last foreground observation even while the study table is open.
  useEffect(() => {
    if (Capacitor.getPlatform() !== "android" || !userId) return;
    const beat = () => {
      if (document.hidden) return;
      const s = readStoredSession(userId);
      if (!s) return;
      writeDurableLiveSession({ id: s.id, userId, startMs: s.startMs, durationMs: s.durationMs,
        pausedAtMs: s.pausedAtMs, pausedTotalMs: s.pausedTotalMs,
        subjectTag: s.subjectTag, breakMinutes: s.breakMinutes,
        paintingIndex: readDurableLiveSession()?.paintingIndex });
    };
    beat();
    const timer = setInterval(beat, 10000);
    document.addEventListener("visibilitychange", beat);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", beat); };
  }, [userId]);

  /**
   * A2/A6 (native only — a web tab keeps its own sessionStorage, so there is
   * nothing to recover and nothing to clear).
   *
   * When the WebView was killed mid-session the sessionStorage keys are gone
   * but the durable mirror is not. If the session is still running it is
   * rebuilt into those same keys and the normal resume path (screen = timer)
   * takes over; if it already ended it is saved once with its real times and
   * the user lands on the break screen. Anything unreadable (>24 h, another
   * user) is dropped without inventing a completion.
   */
  const recoveredUserRef = useRef<string | null>(null);
  useEffect(() => {
    if (!Capacitor.isNativePlatform() || !userId) {
      recoveredUserRef.current = null;
      return;
    }
    if (recoveredUserRef.current === userId) return;
    recoveredUserRef.current = userId;

    // sessionStorage wins when it still has a session (reload, table return).
    if (readStoredSession(userId)) return;

    const durable = readDurableLiveSession();
    if (!durable) {
      return;
    }

    if (Capacitor.getPlatform() === "android") {
      if (durable.userId !== userId) return;
      const last = Math.max(durable.startMs, durable.savedAtMs);
      const effectiveEnd = Math.min(last, durable.pausedAtMs ?? last);
      const elapsed = Math.max(0, Math.min(durable.durationMs,
        effectiveEnd - durable.startMs - durable.pausedTotalMs));
      const seconds = Math.floor(elapsed / 1000);
      if (seconds >= 10) {
        try {
          enqueueSession({ id: durable.id, userId, subjectTag: durable.subjectTag,
            durationSeconds: seconds, completedFully: elapsed >= durable.durationMs,
            startedAt: new Date(durable.startMs).toISOString(),
            endedAt: new Date(Math.min(effectiveEnd, durable.startMs + durable.pausedTotalMs + durable.durationMs)).toISOString() });
        } catch (error) {
          console.error("Recovered session queue error:", error);
          return;
        }
        void flushSessionQueue(userId);
      }
      clearSessionStorage(userId, durable.id);
      setScreen("tab");
      return;
    }

    const now = Date.now();
    const endMs = durable.startMs + durable.pausedTotalMs + durable.durationMs;

    if (durable.userId !== userId) {
      // Another account's session: never restore or save it for this user.
      return;
    }

    if (now - durable.startMs > 24 * 60 * 60 * 1000) {
      clearSessionStorage(userId, durable.id);
      return;
    }

    // A paused session stops the clock, so it can never "end" on its own —
    // even if the naive end timestamp is already in the past, it is still
    // resumable. Only a running session can have ended while the app was gone.
    const paused = durable.pausedAtMs !== null;
    if (paused || now < endMs) {
      sessionStorage.setItem(SESSION_ID_KEY, durable.id);
      sessionStorage.setItem(SESSION_OWNER_KEY, userId);
      sessionStorage.setItem(SESSION_START_KEY, String(durable.startMs));
      sessionStorage.setItem(
        SESSION_DURATION_KEY,
        String(Math.round(durable.durationMs / 1000)),
      );
      if (durable.pausedAtMs !== null) {
        sessionStorage.setItem(SESSION_PAUSED_AT_KEY, String(durable.pausedAtMs));
      } else {
        sessionStorage.removeItem(SESSION_PAUSED_AT_KEY);
      }
      sessionStorage.setItem(
        SESSION_PAUSED_TOTAL_KEY,
        String(durable.pausedTotalMs),
      );
      sessionStorage.setItem(SESSION_SUBJECT_KEY, durable.subjectTag ?? "");
      sessionStorage.setItem(SESSION_BREAK_KEY, String(durable.breakMinutes));
      // Same artwork as before the app was killed (records written by an
      // older build have no field → the visual picks from the sequence).
      if (durable.paintingIndex !== null && durable.paintingIndex !== undefined) {
        sessionStorage.setItem(
          SESSION_PAINTING_KEY,
          String(durable.paintingIndex),
        );
      }
      syncLiveFocus(userId);
      breadcrumb("session", "recovered live session", {
        remainingSeconds: Math.round((endMs - now) / 1000),
      });
      setScreen("timer");
      return;
    }

    // Ended while the app was gone: one save with the real wall-clock times.
    const durationSeconds = Math.round(durable.durationMs / 1000);
    const saved = durationSeconds >= 10;
    if (saved) {
      try {
        enqueueSession({
          id: durable.id,
          userId,
          subjectTag: durable.subjectTag,
          durationSeconds,
          completedFully: true,
          startedAt: new Date(durable.startMs).toISOString(),
          endedAt: new Date(endMs).toISOString(),
        });
        void flushSessionQueue(userId);
        // Today is no longer empty: drop today's daily/streak reminders.
        void planReminders(userId);
        breadcrumb("session", "recovered finished session", { durationSeconds });
      } catch (error) {
        console.error("Recovered session queue error:", error);
        return;
      }
    }
    clearSessionStorage(userId, durable.id);
    if (saved) {
      setBreakMinutes(durable.breakMinutes);
      setScreen("break");
    } else {
      setScreen("tab");
    }
  }, [userId]);

  // B4: reminders are re-planned on launch, foreground, sign-in and each
  // preference change; signing out cancels every reminder id.
  const previousReminderUserRef = useRef<string | null>(null);
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    if (!userId) {
      if (previousReminderUserRef.current) {
        previousReminderUserRef.current = null;
        void cancelReminders();
      }
      return;
    }
    previousReminderUserRef.current = userId;
    void planReminders(userId);

    let disposed = false;
    let handle: { remove: () => Promise<void> } | undefined;
    void CapacitorApp.addListener("appStateChange", ({ isActive }) => {
      if (isActive) void planReminders(userId);
    }).then((listener) => {
      if (disposed) void listener.remove();
      else handle = listener;
    });
    const onPrefsChanged = () => {
      void planReminders(userId);
    };
    window.addEventListener(REMINDER_PREFS_EVENT, onPrefsChanged);
    return () => {
      disposed = true;
      void handle?.remove();
      window.removeEventListener(REMINDER_PREFS_EVENT, onPrefsChanged);
    };
  }, [userId]);

  // B8: tapping a reminder opens Home (where Start Focus lives). A running
  // session is left exactly where it is.
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let disposed = false;
    let handle: { remove: () => Promise<void> } | null = null;
    void listenForReminderTaps(() => {
      const live = readStoredSession(userId);
      if (live && live.remainingMs > 0) return;
      setTab("home");
      setScreen("tab");
    }).then((listener) => {
      if (!listener) return;
      if (disposed) void listener.remove();
      else handle = listener;
    });
    return () => {
      disposed = true;
      void handle?.remove();
    };
  }, [userId]);

  useEffect(() => {
    if (!userId) return;
    void billing.init(userId);
    return startPresenceHeartbeat(userId);
  }, [userId]);

  // Native only: dark system bars with light icons on normal screens, and
  // re-applied whenever the app comes back to the foreground.
  useEffect(() => {
    initSystemBars();
  }, []);

  // A session that died with the app (force-stop, update, WebView crash) must
  // not leave the phone silenced: restore as soon as the app is up and every
  // time it returns to the foreground, unless a session is really running.
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    const reconcile = () => {
      const live = readStoredSession(userId);
      if (!live || live.remainingMs <= 0) void restoreAfterSession();
    };
    reconcile();
    let disposed = false;
    let handle: { remove: () => Promise<void> } | undefined;
    void CapacitorApp.addListener("appStateChange", ({ isActive }) => {
      if (isActive) reconcile();
    }).then((listener) => {
      if (disposed) void listener.remove();
      else handle = listener;
    });
    return () => {
      disposed = true;
      void handle?.remove();
    };
  }, [userId]);

  // Offline-safe session queue: flush as soon as auth is ready (app
  // start), on reconnect, and whenever the app returns to the foreground.
  // Only the signed-in user's entries are ever sent.
  useEffect(() => {
    if (!userId) return;
    const flush = () => void flushSessionQueue(userId);
    const onVisible = () => {
      if (!document.hidden) flush();
    };
    flush();
    window.addEventListener("online", flush);
    document.addEventListener("visibilitychange", onVisible);

    let disposed = false;
    let nativeHandle: { remove: () => Promise<void> } | undefined;
    if (Capacitor.isNativePlatform()) {
      void CapacitorApp.addListener("appStateChange", ({ isActive }) => {
        if (isActive) flush();
      }).then((listener) => {
        if (disposed) void listener.remove();
        else nativeHandle = listener;
      });
    }

    const onSynced = (event: Event) => {
      const detail = (event as CustomEvent<{ userId?: string; synced?: number }>)
        .detail;
      if (!detail || detail.userId !== userId || !detail.synced) return;
      setStatsVersion((version) => version + 1);
    };
    window.addEventListener(SESSION_QUEUE_SYNCED_EVENT, onSynced);

    return () => {
      disposed = true;
      window.removeEventListener("online", flush);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener(SESSION_QUEUE_SYNCED_EVENT, onSynced);
      void nativeHandle?.remove();
    };
  }, [userId]);

  if (loading && !passwordRecovery) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#090b0a]">
        <div className="flex flex-col items-center gap-4 text-stone-500 animate-pulse-soft">
          <div className="h-11 w-11 rounded-2xl bg-lime-300/10 p-3">
            <Timer className="h-full w-full text-lime-300" />
          </div>
          <span className="text-sm">Preparing your space</span>
        </div>
      </div>
    );
  }

  if (passwordRecovery || !session) {
    return <AuthScreen />;
  }

  if (!profile) {
    if (Capacitor.getPlatform() !== "android") return <AuthScreen />;
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#090b0a] p-6 text-stone-200">
        <div className="max-w-sm text-center">
          <p className="text-lg font-semibold">Your profile could not load</p>
          <p className="mt-2 text-sm text-stone-400">Check your connection and try again. Your sign-in is still active.</p>
          <button className="mt-5 rounded-xl bg-lime-300 px-5 py-3 font-bold text-[#11130f]" onClick={() => void refreshProfile()}>
            Try again
          </button>
          <button className="mt-3 block w-full p-3 text-sm text-stone-400" onClick={() => void signOut()}>
            Sign out
          </button>
        </div>
      </div>
    );
  }

  // Age gate: asked once, right after the first sign-in. Anyone under 13 stops
  // here; no other screen (and no session) is reachable before an answer.
  if (profile.age_band === "under13" || !profile.birth_year) {
    return <AgeGate />;
  }

  function handleSessionComplete(
    durationSeconds: number,
    subjectTag: string | null,
    completedFully: boolean,
    breakMins: number,
    delayNavigation: boolean = false,
    times?: { id: string; userId: string; startedAtMs: number; endedAtMs: number },
  ) {
    const doNavigate = () => {
      if (durationSeconds < 10 && !completedFully) {
        setScreen("tab");
        return;
      }
      if (completedFully) {
        setBreakMinutes(breakMins);
        setScreen("break");
      } else {
        setScreen("tab");
      }
    };

    if (!session || !times || times.userId !== session.user.id) return null;
    if (durationSeconds < 10) {
      if (!delayNavigation) doNavigate();
      return doNavigate;
    }

    // Local first: the session is queued on this device before any
    // network call, so it survives being offline or force-closed.
    try {
      const entry = enqueueSession({
        id: times.id,
        userId: session.user.id,
        subjectTag,
        durationSeconds,
        completedFully,
        // Real wall clock when the timer knows it (A3): a late save must not
        // record "now" as the end of a session that ended minutes ago.
        startedAt: new Date(times.startedAtMs).toISOString(),
        endedAt: new Date(times.endedAtMs).toISOString(),
      });
      breadcrumb("session", "focus_sessions queued", {
        durationSeconds,
        completedFully,
        id: entry.id,
      });
    } catch (e) {
      console.error("Session queue error:", e);
      breadcrumb("session", "focus_sessions queue failed", {
        durationSeconds,
        completedFully,
      });
      return null;
    }

    // Fire and forget: navigation must not wait for the network, and the
    // queue retries on its own until Supabase confirms the row.
    void flushSessionQueue(session.user.id);
    // A completed session changes "studied today": re-plan so today's daily
    // reminder and today's streak saver are not sent.
    void planReminders(session.user.id);

    if (!delayNavigation) {
      doNavigate();
    }

    return doNavigate;
  }

  const openSettingsSubjects = () => {
    setScreen("settings");
    window.setTimeout(() => {
      document
        .getElementById("your-subjects")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 120);
  };

  if (screen === "timer") {
    return (
      <FocusTimer
        key={userId}
        onComplete={handleSessionComplete}
        onBack={() => setScreen("tab")}
        onOpenSettings={openSettingsSubjects}
        onOpenStudyTable={() => {
          setTableFromTimer(true);
          setScreen("table");
        }}
      />
    );
  }

  if (screen === "break") {
    return (
      <BreakScreen
        breakMinutes={breakMinutes}
        onDone={() => setScreen("tab")}
        onCutToFocus={() => setScreen("timer")}
      />
    );
  }

  if (screen === "premium") {
    return <PremiumScreen onBack={() => setScreen("tab")} />;
  }

  if (screen === "settings") {
    return <SettingsScreen onBack={() => setScreen("tab")} />;
  }

  if (screen === "table") {
    return (
      <StudyTableScreen
        onBack={() => {
          if (tableFromTimer) {
            setTableFromTimer(false);
            setScreen("timer");
          } else {
            setScreen("tab");
          }
        }}
        backLabel={tableFromTimer ? "Go back" : "Circle"}
      />
    );
  }

  return (
    <div className="app-bg min-h-screen">
      <div className="mx-auto min-h-screen max-w-[1600px] lg:grid lg:grid-cols-[260px_1fr]">
        <aside className="fixed inset-y-0 left-0 z-40 hidden w-[260px] flex-col overflow-y-auto border-r border-white/[.07] bg-[#0d0f0c]/90 p-5 backdrop-blur-2xl lg:flex xl:left-[max(0px,calc((100vw-1600px)/2))]">
          <div className="flex items-center gap-3 px-2 py-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-[14px] bg-lime-300 text-[#11130f] shadow-[0_0_34px_rgba(197,255,84,.15)]">
              <Timer className="h-5 w-5" strokeWidth={2.5} />
            </div>
            <span className="font-display text-xl font-extrabold tracking-[-.05em] text-stone-50">
              Valuable<span className="text-lime-300">.</span>
            </span>
          </div>

          <div className="mt-10 px-3 text-[10px] font-bold uppercase tracking-[.2em] text-stone-600">
            Workspace
          </div>
          <nav className="mt-3 space-y-1.5">
            <SideNavButton
              active={tab === "home" && screen === "tab"}
              onClick={() => {
                setTab("home");
                setScreen("tab");
              }}
              icon={<Home className="h-[18px] w-[18px]" />}
              label="Focus space"
            />
            <SideNavButton
              active={tab === "stats" && screen === "tab"}
              onClick={() => {
                setTab("stats");
                setScreen("tab");
              }}
              icon={<BarChart3 className="h-[18px] w-[18px]" />}
              label="Performance"
            />
            <SideNavButton
              active={tab === "compete" && screen === "tab"}
              onClick={() => {
                setTab("compete");
                setScreen("tab");
              }}
              icon={<TreePine className="h-[18px] w-[18px]" />}
              label="Compete"
            />
            <SideNavButton
              active={tab === "friends" && screen === "tab"}
              onClick={() => {
                setTab("friends");
                setScreen("tab");
              }}
              icon={<Users className="h-[18px] w-[18px]" />}
              label="Circle"
            />
          </nav>

          <button
            onClick={() => setScreen("premium")}
            className="group relative mt-6 shrink-0 overflow-hidden rounded-[1.5rem] border border-[#c9a24a]/25 bg-[#1a1613] p-4 pb-5 text-left transition hover:border-[#c9a24a]/40 hover:bg-[#201c17]"
          >
            <div className="absolute -right-8 -top-8 h-24 w-24 rounded-full bg-[#c9a24a]/10 blur-2xl" />
            <div className="relative flex h-9 w-9 items-center justify-center rounded-xl bg-[#c9a24a] text-[#11130f]">
              <Crown className="h-3.5 w-3.5" />
            </div>
            <div className="relative mt-3 font-display text-sm font-bold text-stone-100">
              Unlock your full potential
            </div>
            <div className="relative mt-1 text-xs leading-5 text-stone-500">
              Deeper insights and unlimited content.
            </div>
            <div className="relative mt-3 flex items-center gap-1 text-xs font-bold text-[#c9a24a] transition-colors group-hover:text-[#d4b05f]">
              Explore Premium{" "}
              <ArrowUpRight className="h-3.5 w-3.5 transition group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
            </div>
          </button>

          <div className="mt-auto border-t border-white/[.06] pt-4">
            <div className="flex items-center gap-3 rounded-2xl p-2">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-stone-700 to-stone-900 font-display text-sm font-extrabold text-lime-300 ring-1 ring-white/10">
                {profile.display_name.charAt(0).toUpperCase()}
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-bold text-stone-200">
                  {profile.display_name}
                </div>
                <div className="text-[11px] text-stone-600">Focus member</div>
              </div>
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setAccountMenuOpen((v) => !v)}
                  className="icon-button h-9 w-9 shrink-0"
                  aria-label="Account menu"
                  aria-haspopup="menu"
                  aria-expanded={accountMenuOpen}
                >
                  <MoreVertical className="h-4 w-4" />
                </button>
                {accountMenuOpen && (
                  <>
                    <button
                      aria-hidden
                      tabIndex={-1}
                      data-android-back-close
                      onClick={() => setAccountMenuOpen(false)}
                      className="fixed inset-0 z-40 cursor-default bg-transparent"
                    />
                    <div
                      role="menu"
                      className="absolute bottom-full right-0 z-50 mb-2 w-40 overflow-hidden rounded-2xl border border-white/[.08] bg-[#0d0f0c]/95 p-1.5 shadow-2xl backdrop-blur-2xl"
                    >
                      <button
                        role="menuitem"
                        onClick={() => {
                          setAccountMenuOpen(false);
                          setScreen("settings");
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-xs font-bold text-stone-200 transition hover:bg-white/[.06]"
                      >
                        <Settings2 className="h-4 w-4" /> Settings
                      </button>
                      <button
                        role="menuitem"
                        onClick={() => {
                          setAccountMenuOpen(false);
                          void signOut();
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-xs font-bold text-stone-200 transition hover:bg-white/[.06]"
                      >
                        <LogOut className="h-4 w-4" /> Sign out
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
        </aside>

        <div className="relative flex min-h-screen min-w-0 flex-col lg:col-start-2">
          <header
            className={`safe-top sticky top-0 flex items-center justify-between border-b border-white/[.06] bg-[#090b0a]/80 px-5 pb-4 backdrop-blur-xl sm:px-8 lg:hidden ${tab === "compete" ? "z-[60]" : "z-40"}`}
          >
            <div className="flex items-center gap-2">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-lime-300 text-[#11130f] shadow-[0_0_30px_rgba(197,255,84,.12)]">
                <Timer className="h-[18px] w-[18px]" strokeWidth={2.4} />
              </div>
              <span className="font-display text-lg font-extrabold tracking-[-.04em] text-stone-50">
                Valuable<span className="text-lime-300">.</span>
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setScreen("premium")}
                className="hidden items-center gap-2 rounded-xl border border-lime-300/20 bg-lime-300/[.06] px-3 py-2 text-xs font-bold text-lime-300 sm:flex"
              >
                <Sparkles className="h-3.5 w-3.5" /> Go Premium
              </button>
              <div className="relative">
                <button
                  onClick={() => setMenuOpen((v) => !v)}
                  className="icon-button h-9 w-9"
                  aria-label="Menu"
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                >
                  <MoreVertical className="h-4 w-4" />
                </button>
                {menuOpen && (
                  <>
                    <button
                      aria-hidden
                      tabIndex={-1}
                      data-android-back-close
                      onClick={() => setMenuOpen(false)}
                      className="fixed inset-0 z-40 cursor-default bg-transparent"
                    />
                    <div
                      role="menu"
                      className="absolute right-0 top-full z-50 mt-2 w-56 overflow-hidden rounded-2xl border border-white/[.08] bg-[#0d0f0c]/95 p-1.5 shadow-2xl backdrop-blur-2xl"
                    >
                      {!nativePlatform && (
                        <>
                          <button
                            role="menuitem"
                            onClick={handleInstallClick}
                            disabled={installed}
                            className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-xs font-bold text-stone-200 transition hover:bg-white/[.06] disabled:cursor-default disabled:opacity-50 disabled:hover:bg-transparent"
                          >
                            {installed ? (
                              <Check className="h-4 w-4 text-lime-300" />
                            ) : (
                              <Download className="h-4 w-4" />
                            )}
                            {installed
                              ? "Installed"
                              : deferredPrompt
                                ? "Install app"
                                : "Download app"}
                          </button>
                          {!installed && !deferredPrompt && showInstallHint && (
                            <p className="px-3 pb-2 pt-1 text-[11px] leading-5 text-stone-500">
                              {/iphone|ipad|ipod/i.test(navigator.userAgent)
                                ? "Tap Share, then “Add to Home Screen”."
                                : "Open the browser menu (⋮), then “Add to Home Screen” or “Install app”."}
                            </p>
                          )}
                        </>
                      )}
                      <div className="mx-2 my-1 h-px bg-white/[.07]" />
                      <button
                        role="menuitem"
                        onClick={() => {
                          setMenuOpen(false);
                          setScreen("settings");
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-xs font-bold text-stone-200 transition hover:bg-white/[.06]"
                      >
                        <Settings2 className="h-4 w-4" /> Settings
                      </button>
                      <button
                        role="menuitem"
                        onClick={() => {
                          setMenuOpen(false);
                          signOut();
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-xs font-bold text-stone-200 transition hover:bg-white/[.06]"
                      >
                        <LogOut className="h-4 w-4" /> Sign out
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          </header>

          <main
            className={
              tab === "compete"
                ? "app-main overflow-hidden bg-[#090b0a] p-0 lg:bg-transparent"
                : "app-main lg:px-10 lg:pb-12 xl:px-16"
            }
          >
            {tab === "home" && (
              <div className="mx-auto max-w-6xl animate-fade-in pt-7 sm:pt-12 lg:pt-16">
                <div className="grid items-end gap-8 px-1 pb-3 sm:pb-7 lg:grid-cols-[1fr_280px]">
                  <div>
                    <div className="page-kicker">Your focus space</div>
                    <h1 className="text-4xl font-extrabold leading-[1.08] text-stone-50 sm:text-6xl xl:text-7xl">
                      Make this hour{" "}
                      <span className="text-stone-600">count.</span>
                    </h1>
                    <p className="mt-5 max-w-xl text-sm leading-6 text-stone-400 sm:text-base">
                      Welcome back, {profile.display_name}. Remove the noise and
                      give one meaningful thing your complete attention.
                    </p>
                  </div>
                  <div className="hidden rounded-[1.4rem] border border-white/[.07] bg-white/[.025] p-4 lg:block">
                    <div className="flex items-center justify-between text-xs text-stone-500">
                      <span className="flex items-center gap-2">
                        <span className="h-2 w-2 rounded-full bg-lime-300 shadow-[0_0_10px_rgba(197,255,84,.6)]" />{" "}
                        Ready
                      </span>
                      <Command className="h-3.5 w-3.5" />
                    </div>
                    <div className="mt-4 font-display text-sm font-bold text-stone-200">
                      One task. Full presence.
                    </div>
                    <div className="mt-1 text-xs leading-5 text-stone-600">
                      Your session will be quietly logged when you finish.
                    </div>
                  </div>
                </div>
                <FocusTimer
                  key={userId}
                  onComplete={handleSessionComplete}
                  onOpenSettings={openSettingsSubjects}
                  onOpenStudyTable={() => {
                    if (
                      isFeatureLocked("study_table", config.flags, isPremium)
                    ) {
                      openPremiumPage("Study table");
                      return;
                    }
                    setTableFromTimer(true);
                    setScreen("table");
                  }}
                />
              </div>
            )}
            {tab === "stats" && (
              <StatsScreen
                key={statsVersion}
                onStartTimer={() => setScreen("timer")}
                onUpgrade={() => setScreen("premium")}
                onNavigateToCompete={() => setTab("compete")}
              />
            )}
            {tab === "compete" && (
              <div className="compete-sim fixed inset-0 z-50 overflow-hidden bg-[#090b0a] lg:contents">
                <CompeteScreen />
              </div>
            )}
            {tab === "friends" && (
              <FriendsScreen
                onOpenStudyTable={() => {
                  if (isFeatureLocked("study_table", config.flags, isPremium)) {
                    openPremiumPage("Study table");
                    return;
                  }
                  setTableFromTimer(false);
                  setScreen("table");
                }}
              />
            )}
          </main>

          <nav
            className={`safe-bottom fixed bottom-3 left-1/2 flex w-[calc(100%-1.5rem)] max-w-md -translate-x-1/2 items-center justify-around rounded-[1.4rem] border border-white/10 bg-[#171a16]/90 px-2 py-1.5 shadow-[0_20px_60px_rgba(0,0,0,.55)] backdrop-blur-2xl lg:hidden ${tab === "compete" ? "z-[60]" : "z-40"}`}
          >
            <NavButton
              active={tab === "home"}
              onClick={() => setTab("home")}
              icon={<Home className="w-5 h-5" />}
              label="Focus"
            />
            <NavButton
              active={tab === "stats"}
              onClick={() => setTab("stats")}
              icon={<BarChart3 className="w-5 h-5" />}
              label="Stats"
            />
            <NavButton
              active={tab === "compete"}
              onClick={() => setTab("compete")}
              icon={<TreePine className="w-5 h-5" />}
              label="Compete"
            />
            <NavButton
              active={tab === "friends"}
              onClick={() => setTab("friends")}
              icon={<Users className="w-5 h-5" />}
              label="Friends"
            />
            <NavButton
              active={false}
              onClick={() => setScreen("premium")}
              icon={<Crown className="w-5 h-5" />}
              label="Premium"
            />
          </nav>
        </div>
      </div>
    </div>
  );
}

function SideNavButton({
  active,
  onClick,
  icon,
  label,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
}) {
  return (
    <button
      onClick={onClick}
      className={`group flex w-full items-center gap-3 rounded-2xl px-3.5 py-3 text-sm font-semibold transition-all ${active ? "bg-white/[.075] text-stone-50 shadow-[inset_0_0_0_1px_rgba(255,255,255,.04)]" : "text-stone-500 hover:bg-white/[.035] hover:text-stone-200"}`}
    >
      <span
        className={`transition ${active ? "text-lime-300" : "text-stone-600 group-hover:text-stone-300"}`}
      >
        {icon}
      </span>
      <span>{label}</span>
      {active && (
        <span className="ml-auto h-1.5 w-1.5 rounded-full bg-lime-300 shadow-[0_0_10px_rgba(197,255,84,.7)]" />
      )}
    </button>
  );
}

function NavButton({
  active,
  onClick,
  icon,
  label,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
}) {
  return (
    <button
      onClick={onClick}
      className={`relative flex min-w-[64px] flex-col items-center gap-1 rounded-2xl px-3 py-2 transition-all ${
        active
          ? "bg-lime-300/[.09] text-lime-300"
          : "text-stone-500 hover:text-stone-200"
      }`}
    >
      {icon}
      <span className="text-[10px] font-bold">{label}</span>
    </button>
  );
}

export default function App() {
  // The launch splash lives in index.html so it paints before this bundle
  // runs; it fades out once this first commit has been painted.
  useEffect(() => {
    const notify = (
      window as unknown as { __valuableSplashReady?: () => void }
    ).__valuableSplashReady;
    if (notify) notify();
  }, []);

  return (
    <AuthProvider>
      <PremiumConfigProvider>
        <AppContent />
      </PremiumConfigProvider>
    </AuthProvider>
  );
}

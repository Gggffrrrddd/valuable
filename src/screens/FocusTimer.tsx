import { Component, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Capacitor } from "@capacitor/core";
import { App as CapacitorApp } from "@capacitor/app";
import { TIMER_PRESETS, SUBJECT_PRESETS, type TimerPreset } from "@/types";
import {
  Play,
  Pause,
  X,
  Check,
  ChevronDown,
  ArrowLeft,
  Plus,
  Clock3,
  Coffee,
  Zap,
  Lock,
} from "lucide-react";
import FocusVisual from "@/components/focus-visuals/FocusVisual";
import HourglassStage, {
  useHgLocked,
} from "@/components/focus-visuals/HourglassStage";
import JarVisual from "@/components/focus-visuals/JarVisual";
import JarStage from "@/components/focus-visuals/JarStage";
import TreeStage from "@/components/focus-visuals/TreeStage";
import BladeStage from "@/components/focus-visuals/BladeStage";
import AmbientParticles from "@/components/focus-visuals/AmbientParticles";
import GardenVisual from "@/components/focus-visuals/GardenVisual";
import FlipClock from "@/components/FlipClock";
import LeafPicker from "@/components/LeafPicker";
import StudyMusicPlayer from "@/components/StudyMusicPlayer";
import PremiumLock from "@/components/premium/PremiumLock";
import { useAuth } from "@/lib/auth";
import { setImmersiveStage } from "@/lib/systemBars";
import { setImmersiveUiActive } from "@/lib/immersiveUi";
import { pushTimerHistory, useSessionBackGuard } from "@/lib/sessionBackGuard";
import { SUBJECTS_CHANGED_EVENT, fetchUserSubjects } from "@/lib/subjects";
import {
  MIN_BREAK_MINUTES,
  MIN_FOCUS_MINUTES,
  clampBreakMinutes,
  clampFocusMinutes,
} from "@/lib/timerLimits";
import { usePremiumConfig } from "@/lib/premium/PremiumConfigProvider";
import { useEntitlement } from "@/lib/premium/useEntitlement";
import { isFeatureLocked, visualFeature } from "@/lib/premium/features";
import { openPremiumPage } from "@/lib/premium/openPremium";
import { setSessionPaused, stopAndReset } from "@/lib/studyMusicEngine";
import {
  cancelEnd,
  enableForSession,
  restoreAfterSession,
  scheduleEnd,
} from "@/lib/focusDnd";
import {
  cancelSessionEndAlert,
  scheduleSessionEndAlert,
} from "@/lib/focusAlerts";
import { LEAF_OPTIONS, LEAF_STORAGE_KEY } from "@/components/leafOptions";
import {
  FOCUS_VISUAL_THEMES,
  type FocusVisualTheme,
} from "@/components/focus-visuals/types";
import {
  SESSION_START_KEY,
  SESSION_ID_KEY,
  SESSION_OWNER_KEY,
  readLiveSessionId,
  SESSION_DURATION_KEY,
  SESSION_PAUSED_AT_KEY,
  SESSION_PAUSED_TOTAL_KEY,
  SESSION_SUBJECT_KEY,
  SESSION_BREAK_KEY,
  SESSION_PHRASE_KEY,
  SESSION_PAINTING_KEY,
  syncLiveFocus,
  clearLiveFocus,
} from "@/lib/localSession";
import {
  clearDurableLiveSession,
  readDurableLiveSession,
  writeDurableLiveSession,
} from "@/lib/durableSession";

import { createSessionId } from "@/lib/sessionQueue";

interface FocusTimerProps {
  onComplete: (
    durationSeconds: number,
    subjectTag: string | null,
    completedFully: boolean,
    breakMinutes: number,
    delayNavigation?: boolean,
    times?: { id: string; userId: string; startedAtMs: number; endedAtMs: number },
  ) => (() => void) | null;
  /** Peek at the study table mid-session. The wall-clock timer keeps running; visuals rehydrate on return. */
  onOpenStudyTable?: () => void;
  /** Opens Settings scrolled to the subjects section. */
  onOpenSettings?: () => void;
  /** Returns from session setup to the previous app screen. */
  onBack?: () => void;
}

type Phase = "config" | "focus" | "paused" | "completing";

const VISUAL_STORAGE_KEY = "valuable-focus-visual";

interface StoredSession {
  id: string;
  userId: string;
  startMs: number;
  durationMs: number;
  pausedAtMs: number | null;
  pausedTotalMs: number;
  subjectTag: string | null;
  breakMinutes: number;
  paused: boolean;
  remainingMs: number;
  elapsedMs: number;
}

export function readStoredSession(userId?: string): StoredSession | null {
  const id = readLiveSessionId(userId);
  if (!id || !userId) return null;
  const startRaw = sessionStorage.getItem(SESSION_START_KEY);
  if (!startRaw) return null;
  const startMs = Number(startRaw);
  const storedDurationMs =
    Number(sessionStorage.getItem(SESSION_DURATION_KEY) ?? 0) * 1000;
  if (
    !Number.isFinite(startMs) ||
    !Number.isFinite(storedDurationMs) ||
    storedDurationMs <= 0
  ) {
    return null;
  }
  const durationMs = Math.max(
    storedDurationMs,
    MIN_FOCUS_MINUTES * 60 * 1000,
  );
  const pausedAtRaw = sessionStorage.getItem(SESSION_PAUSED_AT_KEY);
  const pausedAtMs = pausedAtRaw ? Number(pausedAtRaw) : null;
  const pausedTotalMs = Number(
    sessionStorage.getItem(SESSION_PAUSED_TOTAL_KEY) ?? 0,
  );
  const now = Date.now();
  const pausedNowMs = pausedAtMs !== null ? Math.max(0, now - pausedAtMs) : 0;
  const pausedMs = pausedTotalMs + pausedNowMs;
  const elapsedMs = Math.max(0, now - startMs - pausedMs);
  const remainingMs = Math.max(0, durationMs - elapsedMs);
  return {
    id,
    userId,
    startMs,
    durationMs,
    pausedAtMs,
    pausedTotalMs,
    subjectTag: sessionStorage.getItem(SESSION_SUBJECT_KEY) || null,
    breakMinutes: clampBreakMinutes(
      Number(sessionStorage.getItem(SESSION_BREAK_KEY) ?? MIN_BREAK_MINUTES) ||
        MIN_BREAK_MINUTES,
    ),
    paused: pausedAtMs !== null,
    remainingMs,
    elapsedMs,
  };
}

export function clearSessionStorage(userId: string, id: string) {
  const durable = readDurableLiveSession();
  if (durable?.userId === userId && durable.id === id) clearDurableLiveSession();
  clearLiveFocus(userId, id);
  if (readLiveSessionId(userId) !== id) return;
  sessionStorage.removeItem(SESSION_ID_KEY);
  sessionStorage.removeItem(SESSION_OWNER_KEY);
  sessionStorage.removeItem(SESSION_START_KEY);
  sessionStorage.removeItem(SESSION_DURATION_KEY);
  sessionStorage.removeItem(SESSION_PAUSED_AT_KEY);
  sessionStorage.removeItem(SESSION_PAUSED_TOTAL_KEY);
  sessionStorage.removeItem(SESSION_SUBJECT_KEY);
  sessionStorage.removeItem(SESSION_BREAK_KEY);
  sessionStorage.removeItem(SESSION_PAINTING_KEY);
}

class VisualErrorBoundary extends Component<
  { onError: () => void; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error("Focus visual failed:", error);
    this.props.onError();
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/**
 * The Particle Painting slot this session pinned, or null. The visual writes
 * it when it mounts (per session, cleared on start); a non-numeric value is
 * ignored so a junk key can never pin the wrong artwork.
 */
function readPinnedPainting(): number | null {
  try {
    const raw = sessionStorage.getItem(SESSION_PAINTING_KEY);
    if (raw === null || !/^\d+$/.test(raw.trim())) return null;
    return Number(raw);
  } catch {
    return null;
  }
}

export default function FocusTimer({
  onComplete,
  onOpenStudyTable,
  onBack,
  onOpenSettings,
}: FocusTimerProps) {
  const { session } = useAuth();
  const userId = session?.user.id;
  const { config } = usePremiumConfig();
  const { isPremium } = useEntitlement();
  const [preset, setPreset] = useState<TimerPreset>(TIMER_PRESETS[0]);
  const [customFocus, setCustomFocus] = useState(25);
  const [customBreak, setCustomBreak] = useState(MIN_BREAK_MINUTES);
  const [isCustom, setIsCustom] = useState(false);
  const [subjectTag, setSubjectTag] = useState<string>("");
  const [showSubjects, setShowSubjects] = useState(false);
  const [subjectOptions, setSubjectOptions] = useState<string[]>([]);
  const [subjectInfoOpen, setSubjectInfoOpen] = useState(false);
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    const load = () => {
      fetchUserSubjects(userId)
        .then((rows) => {
          if (cancelled) return;
          const names = rows.filter((s) => !s.archived_at).map((s) => s.name);
          setSubjectOptions(names);
          setSubjectTag((prev) => (prev && !names.includes(prev) ? "" : prev));
        })
        .catch(() => {
          if (!cancelled) setSubjectOptions(SUBJECT_PRESETS.slice(0, 5));
        });
    };
    load();
    window.addEventListener(SUBJECTS_CHANGED_EVENT, load);
    return () => {
      cancelled = true;
      window.removeEventListener(SUBJECTS_CHANGED_EVENT, load);
    };
  }, [userId]);

  const [phase, setPhase] = useState<Phase>(() => {
    const s = readStoredSession(userId);
    if (!s) return "config";
    return s.paused && s.remainingMs > 0 ? "paused" : "focus";
  });
  const [secondsLeft, setSecondsLeft] = useState(() => {
    const s = readStoredSession(userId);
    return s ? Math.ceil(s.remainingMs / 1000) : 25 * 60;
  });
  const [activeDurationSeconds, setActiveDurationSeconds] = useState(() => {
    const s = readStoredSession(userId);
    return s ? s.durationMs / 1000 : 0;
  });
  const [showQuitConfirm, setShowQuitConfirm] = useState(false);
  const [quitSaveError, setQuitSaveError] = useState(false);
  const SOLAR_DEPTH = 0.2;
  const [minimalMode, setMinimalMode] = useState(() => {
    try {
      return localStorage.getItem(VISUAL_STORAGE_KEY) === "minimal";
    } catch {
      return false;
    }
  });
  const [visualFallback, setVisualFallback] = useState(false);
  const [visualTheme, setVisualTheme] = useState<FocusVisualTheme>(() => {
    const saved = localStorage.getItem(VISUAL_STORAGE_KEY);
    return FOCUS_VISUAL_THEMES.some((theme) => theme.id === saved)
      ? (saved as FocusVisualTheme)
      : "hourglass";
  });
  const [selectedLeaf, setSelectedLeaf] = useState<string>(() => {
    const saved = localStorage.getItem(LEAF_STORAGE_KEY);
    return LEAF_OPTIONS.some((option) => option.url === saved)
      ? (saved as string)
      : LEAF_OPTIONS[0].url;
  });
  const [showLeafPicker, setShowLeafPicker] = useState(false);

  // Music follows the session rule: pause/resume in sync, stop when the
  // session ends (quit/complete). Navigating away (e.g. study-table peek)
  // intentionally does NOT stop it — the engine outlives this component.
  useEffect(() => {
    if (phase === "config" || phase === "completing") stopAndReset();
    else setSessionPaused(phase === "paused");
  }, [phase]);

  // Native-only: Do Not Disturb follows the session, and the end-of-session
  // alarm is armed only while the app is NOT in front. Foreground completion is
  // silent (the user is watching the timer); background, recents and the lock
  // screen need the native alarm because the WebView can be frozen or killed.
  const wasFocusRef = useRef(false);
  const phaseRef = useRef<Phase>(phase);
  const appActiveRef = useRef(true);
  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  // Tracks whether the app is in front. Backgrounding re-arms the alarm;
  // returning to the app drops it again, so the timer completes silently.
  useEffect(() => {
    let cancelled = false;
    let handle: { remove: () => void } | null = null;
    const syncAlarm = (active: boolean) => {
      appActiveRef.current = active;
      if (phaseRef.current !== "focus") return;
      const s = readStoredSession(userId);
      if (!s) return;
      const endsAtMs = s.startMs + s.durationMs + s.pausedTotalMs;
      if (active) {
        void cancelSessionEndAlert();
        void cancelEnd();
      } else {
        void scheduleSessionEndAlert(endsAtMs);
        void scheduleEnd({ atMs: endsAtMs });
      }
    };
    void (async () => {
      try {
        const state = await CapacitorApp.getState();
        if (!cancelled) syncAlarm(state.isActive);
        const h = await CapacitorApp.addListener("appStateChange", (state) =>
          syncAlarm(state.isActive),
        );
        if (cancelled) void h.remove();
        else handle = h;
      } catch {
        // Plugin unavailable (plain web): stay "in front", so no alarm is armed.
      }
    })();
    return () => {
      cancelled = true;
      void handle?.remove();
    };
  }, [userId]);

  useEffect(() => {
    if (phase === "focus") {
      wasFocusRef.current = true;
      void enableForSession();
      // Arm the native end alarm only when the app is already in the
      // background; in front, the timer itself finishes the session.
      const s = readStoredSession(userId);
      if (s && !appActiveRef.current) {
        const endsAtMs = s.startMs + s.durationMs + s.pausedTotalMs;
        void scheduleSessionEndAlert(endsAtMs);
        void scheduleEnd({ atMs: endsAtMs });
      }
    } else {
      void restoreAfterSession();
      // A session that ends while the app is in the background must still be
      // announced: keep the native alarm so the receiver fires. Everything
      // else (pause, quit, foreground finish) drops it.
      const endsInBackground = phase === "completing" && !appActiveRef.current;
      if (!endsInBackground) {
        void cancelSessionEndAlert();
        void cancelEnd();
      }
    }
  }, [phase, userId]);

  // Backgrounding the app is NOT an exit: the session keeps running, so DND
  // and the pending alert must survive it. Only a real unload (reload, kill)
  // or an unmount of the session screen restores here.
  //
  // Android's WebView can report pagehide when the app is merely backgrounded,
  // and unmuting the phone there would defeat the whole session. The native
  // end alarm covers real unloads, so the listener stays web-only; unmount
  // (leaving the session screen) still restores on both platforms.
  useEffect(() => {
    const native = Capacitor.isNativePlatform();
    const onPageHide = () => {
      void restoreAfterSession();
      void cancelSessionEndAlert();
      void cancelEnd();
    };
    if (!native) window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      if (wasFocusRef.current) {
        void restoreAfterSession();
        void cancelSessionEndAlert();
        void cancelEnd();
      }
    };
  }, []);
  // Asset/video load errors cannot be caught by an error boundary.
  useEffect(() => {
    if (minimalMode || !["focus", "paused", "completing"].includes(phase))
      return;
    const onResourceError = (event: Event) => {
      const target = event.target as HTMLElement | null;
      // Includes the hourglass clip (a remote video): offline it errors
      // immediately and the session continues on the timer-only rotated
      // stage — dark, no placeholder box and no shimmer.
      if (
        target &&
        ["IMG", "VIDEO", "CANVAS"].includes(target.tagName)
      ) {
        console.error("Focus visual asset failed:", target.tagName);
        setVisualFallback(true);
      }
    };
    window.addEventListener("error", onResourceError, true);
    return () =>
      window.removeEventListener("error", onResourceError, true);
  }, [minimalMode, phase]);

  // Immersive session: hide the phone's own system bars (status +
  // navigation) while the landscape timer runs, YouTube-fullscreen style.
  // Web path uses the Fullscreen API (fail-soft); the native wrapper will
  // additionally lock orientation + immersive-sticky mode on its side.
  const askedFullscreenRef = useRef(false);

  function enterImmersive() {
    if (askedFullscreenRef.current) return;
    askedFullscreenRef.current = true;
    try {
      const request = document.documentElement.requestFullscreen?.bind(
        document.documentElement,
      ) as (() => Promise<void> | void) | undefined;
      const result = request?.();
      if (result && typeof (result as Promise<void>).catch === "function") {
        (result as Promise<void>).catch(() => undefined);
      }
    } catch {
      /* Fullscreen unavailable (e.g. iPhone Safari) — sim still rotates. */
    }
  }

  function exitImmersive() {
    if (!askedFullscreenRef.current) return;
    askedFullscreenRef.current = false;
    try {
      if (document.fullscreenElement) {
        const result = document.exitFullscreen?.();
        if (result && typeof result.catch === "function")
          result.catch(() => undefined);
      }
    } catch {
      /* no-op */
    }
  }

  // The rotated (fake-landscape) stage is up in these phases. The timer-only
  // screen (picked as "Just the timer", or used when a visual cannot load)
  // runs on the same stage, so the system bars stay hidden exactly like the
  // other themes.
  const rotatedStage =
    phase === "focus" || phase === "paused" || phase === "completing";

  useEffect(() => {
    if (phase === "focus" || phase === "paused") {
      enterImmersive();
    } else {
      exitImmersive();
    }
  }, [phase]);

  // Native only: hide both system bars while the rotated stage is on screen
  // (sticky immersive) and restore them as soon as it is left.
  useEffect(() => {
    setImmersiveStage(rotatedStage);
    // App-level chrome (the offline banner) stays out of the rotated stage.
    setImmersiveUiActive(rotatedStage);
    return () => setImmersiveUiActive(false);
  }, [rotatedStage]);

  useEffect(
    () => () => {
      exitImmersive();
      setImmersiveStage(false);
    },
    [],
  );

  // Native only: keep the screen awake during an active focus block. The Web
  // Screen Wake Lock API is available in Android's WebView; guarded because
  // not every wrapper exposes it, and released on pause/end/unmount.
  useEffect(() => {
    if (!Capacitor.isNativePlatform() || phase !== "focus") return;
    const wakeLock = (
      navigator as Navigator & {
        wakeLock?: {
          request: (type: "screen") => Promise<{ release: () => Promise<void> }>;
        };
      }
    ).wakeLock;
    if (!wakeLock) return;
    let cancelled = false;
    let sentinel: { release: () => Promise<void> } | null = null;
    const request = async () => {
      if (cancelled || document.visibilityState !== "visible") return;
      try {
        sentinel = await wakeLock.request("screen");
        if (cancelled) {
          void sentinel.release();
          sentinel = null;
        }
      } catch {
        sentinel = null;
      }
    };
    void request();
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        void sentinel?.release();
        sentinel = null;
      } else {
        void request();
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      void sentinel?.release();
      sentinel = null;
    };
  }, [phase]);

  function selectLeaf(asset: string) {
    setSelectedLeaf(asset);
    localStorage.setItem(LEAF_STORAGE_KEY, asset);
    setShowLeafPicker(false);
  }

  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const completionRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resumeAfterQuitRef = useRef(false);
  const bootHandledRef = useRef(false);

  const focusMinutes = clampFocusMinutes(
    isCustom ? customFocus : preset.focusMinutes,
  );
  const breakMinutes = clampBreakMinutes(
    isCustom ? customBreak : preset.breakMinutes,
  );
  const totalFocusSeconds = focusMinutes * 60;

  // On the mobile landscape lock the hourglass flip clock lives inside the
  // scaled stage (so it tracks the fit); everywhere else it stays in the
  // layout's clock zone, exactly as before.
  const hgLocked = useHgLocked(visualTheme === "hourglass");

  const navigateToNextScreenRef = useRef<(() => void) | null>(null);

  /**
   * Mirror the live session into localStorage so an OS kill / swipe-away /
   * reboot can recover it on the next launch (App.tsx does the recovery).
   * Written on start, pause, resume and quit-confirm only — the sessionStorage
   * keys stay the single source of truth while the WebView is alive.
   */
  const persistDurableLiveSession = useCallback(() => {
    const s = readStoredSession(userId);
    if (!s) return;
    writeDurableLiveSession({
      id: s.id,
      userId: s.userId,
      startMs: s.startMs,
      durationMs: s.durationMs,
      pausedAtMs: s.pausedAtMs,
      pausedTotalMs: s.pausedTotalMs,
      subjectTag: s.subjectTag,
      breakMinutes: s.breakMinutes,
      // The artwork the visual pinned for this session (survives an OS kill).
      // Falls back to the mirror's own value when no session is running yet.
      paintingIndex: readPinnedPainting() ?? readDurableLiveSession()?.paintingIndex ?? null,
    });
  }, [userId]);

  const completionStartedRef = useRef(false);
  const nextSaveAttemptRef = useRef(0);

  const completeSession = useCallback(() => {
    // Two triggers can race (the 1 s interval and the boot effect): one save.
    if (completionStartedRef.current || Date.now() < nextSaveAttemptRef.current) return;
    const s = readStoredSession(userId);
    if (!s) return;
    const navFn = onComplete(s.durationMs / 1000, s.subjectTag, true, s.breakMinutes, true, {
      id: s.id,
      userId: s.userId,
      startedAtMs: s.startMs,
      endedAtMs: s.startMs + s.pausedTotalMs + s.durationMs,
    });
    if (!navFn) {
      nextSaveAttemptRef.current = Date.now() + 5000;
      return;
    }
    completionStartedRef.current = true;
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
    setPhase("completing");

    clearSessionStorage(s.userId, s.id);
    navigateToNextScreenRef.current = navFn;

    if (visualTheme === "butterfly") {
      // Butterfly finale owns navigation; navFn runs when it finishes.
      return;
    }

    completionRef.current = setTimeout(() => {
      navigateToNextScreenRef.current?.();
    }, 1300);
  }, [onComplete, userId, visualTheme]);

  useEffect(() => {
    if (bootHandledRef.current) return;
    bootHandledRef.current = true;
    const s = readStoredSession(userId);
    if (!s) return;
    setActiveDurationSeconds(s.durationMs / 1000);
    // Covers a session started on an older build (no mirror yet) so the next
    // kill can still recover it.
    persistDurableLiveSession();
    if (s.remainingMs <= 0) {
      completeSession();
    } else {
      // Resumed live session (reload/table return) — trap back like a start.
      pushTimerHistory();
    }
  }, [completeSession, persistDurableLiveSession, userId]);

  useEffect(() => {
    if (phase === "config") setSecondsLeft(totalFocusSeconds);
  }, [totalFocusSeconds, phase]);

  useEffect(() => {
    if (phase === "focus") {
      intervalRef.current = setInterval(() => {
        const s = readStoredSession(userId);
        if (!s) return;
        setSecondsLeft(Math.ceil(s.remainingMs / 1000));
        if (s.remainingMs <= 0) {
          // The in-app completion stays silent: if the user is watching the
          // timer, no alert is wanted. When the app is not in front, the
          // native end alarm (armed on backgrounding) delivered the alert.
          completeSession();
        }
      }, 1000);
      return () => {
        if (intervalRef.current) clearInterval(intervalRef.current);
      };
    }
  }, [phase, completeSession, userId]);

  useEffect(
    () => () => {
      if (completionRef.current) clearTimeout(completionRef.current);
    },
    [],
  );

  function selectVisual(theme: FocusVisualTheme) {
    setVisualTheme(theme);
    setMinimalMode(false);
    setVisualFallback(false);
    localStorage.setItem(VISUAL_STORAGE_KEY, theme);
  }

  function selectMinimal() {
    setMinimalMode(true);
    setVisualFallback(false);
    localStorage.setItem(VISUAL_STORAGE_KEY, "minimal");
  }

  function handleStart() {
    if (!userId) return;
    sessionStorage.setItem(SESSION_ID_KEY, createSessionId());
    sessionStorage.setItem(SESSION_OWNER_KEY, userId);
    completionStartedRef.current = false;
    nextSaveAttemptRef.current = 0;
    sessionStorage.setItem(SESSION_START_KEY, String(Date.now()));
    sessionStorage.setItem(SESSION_DURATION_KEY, String(totalFocusSeconds));
    sessionStorage.removeItem(SESSION_PAUSED_AT_KEY);
    sessionStorage.setItem(SESSION_PAUSED_TOTAL_KEY, "0");
    sessionStorage.setItem(SESSION_SUBJECT_KEY, subjectTag || "");
    sessionStorage.setItem(SESSION_BREAK_KEY, String(breakMinutes));
    syncLiveFocus(userId);
    persistDurableLiveSession();
    // New session, new phrase: clear the cached pick so the garden draws a
    // fresh one (GardenVisual mounts after this, once phase becomes 'focus').
    sessionStorage.removeItem(SESSION_PHRASE_KEY);
    // Same for Particle Painting: the pick is per session, so the visual
    // (which mounts now) reserves the next painting and pins it again.
    sessionStorage.removeItem(SESSION_PAINTING_KEY);
    setActiveDurationSeconds(totalFocusSeconds);
    setSecondsLeft(totalFocusSeconds);
    setVisualFallback(false);
    setPhase("focus");
    // Trap the system back button for this session (no-op if already trapped).
    pushTimerHistory();
  }

  function handlePause() {
    if (!readStoredSession(userId)) return;
    if (intervalRef.current) clearInterval(intervalRef.current);
    sessionStorage.setItem(SESSION_PAUSED_AT_KEY, String(Date.now()));
    syncLiveFocus(userId);
    persistDurableLiveSession();
    setPhase("paused");
  }

  function handleResume() {
    if (!readStoredSession(userId)) return;
    const pausedAtRaw = sessionStorage.getItem(SESSION_PAUSED_AT_KEY);
    if (pausedAtRaw) {
      const prevTotal = Number(
        sessionStorage.getItem(SESSION_PAUSED_TOTAL_KEY) ?? 0,
      );
      sessionStorage.setItem(
        SESSION_PAUSED_TOTAL_KEY,
        String(prevTotal + Math.max(0, Date.now() - Number(pausedAtRaw))),
      );
      sessionStorage.removeItem(SESSION_PAUSED_AT_KEY);
      syncLiveFocus(userId);
      persistDurableLiveSession();
    }
    setPhase("focus");
  }

  function handleQuitRequest() {
    const s = readStoredSession(userId);
    if (!s || showQuitConfirm) return;
    const android = Capacitor.getPlatform() === "android";
    resumeAfterQuitRef.current = !android || !s.paused;
    if (!android || !s.paused) handlePause();
    setQuitSaveError(false);
    setShowQuitConfirm(true);
  }

  function handleQuitConfirm(yes: boolean) {
    if (!yes) {
      setShowQuitConfirm(false);
      if (resumeAfterQuitRef.current) handleResume();
      return;
    }
    const s = readStoredSession(userId);
    if (!s) return;
    const elapsedSeconds = Math.round(Math.min(s.elapsedMs, s.durationMs) / 1000);
    const navigate = onComplete(elapsedSeconds, s.subjectTag, false, s.breakMinutes, true, {
      id: s.id,
      userId: s.userId,
      startedAtMs: s.startMs,
      endedAtMs: s.pausedAtMs ?? Date.now(),
    });
    if (!navigate) {
      setQuitSaveError(true);
      return;
    }
    clearSessionStorage(s.userId, s.id);
    setShowQuitConfirm(false);
    setPhase("config");
    navigate();
  }

  useSessionBackGuard(
    phase === "focus" || phase === "paused",
    showQuitConfirm,
    (open) => (open ? handleQuitConfirm(false) : handleQuitRequest()),
  );

  const nativeBackRef = useRef<() => void>(() => undefined);
  nativeBackRef.current = () => showQuitConfirm ? handleQuitConfirm(false) : handleQuitRequest();
  useEffect(() => {
    if (Capacitor.getPlatform() !== "android") return;
    const onBack = () => nativeBackRef.current();
    window.addEventListener("valuable-native-session-back", onBack);
    return () => window.removeEventListener("valuable-native-session-back", onBack);
  }, []);

  const progress =
    activeDurationSeconds > 0
      ? Math.min(1, 1 - secondsLeft / activeDurationSeconds)
      : 0;

  // Minimal mode: no visual assets, just the shared clock and controls.
  if (
    (minimalMode || visualFallback) &&
    (phase === "focus" || phase === "paused" || phase === "completing")
  ) {
    return (
      <div className="minimal-timer mob-sim fixed inset-0 z-50 overflow-hidden">
        <div className="flex h-full min-h-0 flex-col items-center justify-center gap-5 px-4 pb-[max(6.5rem,env(safe-area-inset-bottom))] pt-[max(1.5rem,env(safe-area-inset-top))]">
          {subjectTag && (
            <div className="max-w-[min(88vw,28rem)] truncate text-center text-[11px] font-bold uppercase tracking-[.2em] text-stone-400">
              {subjectTag}
            </div>
          )}
          <div className="minimal-clock max-w-full">
            <FlipClock secondsLeft={secondsLeft} />
          </div>
        </div>

        {onOpenStudyTable && phase !== "completing" && (
          <div className="absolute bottom-[max(1rem,env(safe-area-inset-bottom))] right-[max(1rem,env(safe-area-inset-right))] z-[45] flex flex-col items-end gap-3">
            <button
              type="button"
              onClick={onOpenStudyTable}
              className="inline-flex items-center rounded-full border border-white/20 bg-black/75 px-3 py-1.5 text-[11px] font-semibold tracking-wide text-stone-100 shadow-lg backdrop-blur-md transition hover:bg-black/90 hover:text-white"
            >
              see your friends →
            </button>
            <PremiumLock feature="focus_music" compact>
              <StudyMusicPlayer />
            </PremiumLock>
          </div>
        )}

        {phase !== "completing" && (
          <div className="absolute bottom-[max(1.25rem,env(safe-area-inset-bottom))] left-1/2 z-20 flex -translate-x-1/2 items-center gap-3 rounded-full border border-white/[.08] bg-black/45 p-1.5 backdrop-blur-xl shadow-[0_14px_50px_rgba(0,0,0,.35)]">
            {phase === "focus" ? (
              <button
                onClick={handlePause}
                className="group flex h-12 w-12 items-center justify-center rounded-full bg-white/[.06] text-stone-100 transition hover:scale-105 hover:bg-white/[.10] active:scale-95 sm:h-[3.75rem] sm:w-[3.75rem]"
                aria-label="Pause"
              >
                <Pause className="h-6 w-6 transition group-hover:scale-105 sm:h-7 sm:w-7" strokeWidth={1.8} />
              </button>
            ) : (
              <button
                onClick={handleResume}
                className="group flex h-12 w-12 items-center justify-center rounded-full bg-lime-300 text-[#11130f] transition hover:scale-105 hover:bg-lime-200 active:scale-95 sm:h-[3.75rem] sm:w-[3.75rem]"
                aria-label="Resume"
              >
                <Play className="ml-0.5 h-6 w-6 transition group-hover:scale-105 sm:h-7 sm:w-7" strokeWidth={1.8} />
              </button>
            )}
            <button
              onClick={handleQuitRequest}
              className="group flex h-12 w-12 items-center justify-center rounded-full bg-white/[.06] text-stone-300 transition hover:scale-105 hover:bg-white/[.10] hover:text-red-400 active:scale-95 sm:h-[3.75rem] sm:w-[3.75rem]"
              aria-label="Quit session"
            >
              <X className="h-6 w-6 transition group-hover:scale-105 sm:h-7 sm:w-7" strokeWidth={1.8} />
            </button>
          </div>
        )}

        {showQuitConfirm && (
          <div className="fixed inset-0 z-[60] flex items-center justify-center bg-[#090b0a]/90 px-6 backdrop-blur-sm">
            <div className="w-full max-w-sm rounded-2xl border border-slate-800 bg-slate-900 p-6 animate-grow-in">
              <h3 className="mb-2 text-lg font-semibold text-white">
                End this session?
              </h3>
              {quitSaveError && <p role="alert">Could not save your session. Try again.</p>}
              <p className="mb-6 text-sm text-slate-400">
                Your progress so far will still be saved. No pressure — you can
                always start another.
              </p>
              <div className="flex gap-3">
                <button
                  data-android-back-close
                  onClick={() => handleQuitConfirm(false)}
                  className="flex-1 rounded-xl bg-slate-800 py-3 font-medium text-white transition-colors hover:bg-slate-700"
                >
                  Keep Going
                </button>
                <button
                  onClick={() => handleQuitConfirm(true)}
                  className="flex-1 rounded-xl border border-red-500/20 bg-red-500/10 py-3 font-medium text-red-400 transition-colors hover:bg-red-500/20"
                >
                  End Session
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // Butterfly theme: render the Garden visual as a full-screen background
  // and show the same minimal black flip-clock as the jar/tree sessions.
  if (
    visualTheme === "butterfly" &&
    (phase === "focus" || phase === "paused" || phase === "completing")
  ) {
    return (
      <VisualErrorBoundary onError={() => setVisualFallback(true)}>
      <div className="mob-sim fixed inset-0 z-50 overflow-hidden bg-[#090b0a]">
        <GardenVisual
          progress={progress}
          running={phase === "focus"}
          onFinaleComplete={() => {
            if (navigateToNextScreenRef.current)
              navigateToNextScreenRef.current();
          }}
        />

        <div className="butterfly-focus-layout relative z-10 h-full w-full">
          <div />
          <div
            className="pointer-events-none transition-opacity duration-700 ease-out"
            style={{
              opacity:
                activeDurationSeconds > 0 && secondsLeft <= 5 && secondsLeft > 0
                  ? 0
                  : 1,
            }}
          >
            <FlipClock secondsLeft={secondsLeft} />
          </div>
        </div>

        {/* See your friends + focus music — same bottom-right cluster as other visuals */}
        {onOpenStudyTable && phase !== "completing" && (
          <div className="absolute bottom-6 right-5 z-[45] flex flex-col items-end gap-3">
            <button
              type="button"
              onClick={onOpenStudyTable}
              className="inline-flex items-center rounded-full border border-white/20 bg-black/75 px-3 py-1.5 text-[11px] font-semibold tracking-wide text-stone-100 shadow-lg backdrop-blur-md transition hover:bg-black/90 hover:text-white"
            >
              see your friends →
            </button>
            <PremiumLock feature="focus_music" compact>
              <StudyMusicPlayer />
            </PremiumLock>
          </div>
        )}

        {/* Session controls — same as jar/tree */}
        {phase !== "completing" && (
          <div className="solar-controls absolute bottom-12 left-1/2 z-20 -translate-x-1/2 flex items-center gap-4 rounded-full border border-white/[.08] bg-black/35 p-2 backdrop-blur-xl shadow-[0_14px_50px_rgba(0,0,0,.35)]">
            {phase === "focus" ? (
              <button
                onClick={handlePause}
                className="group h-[3.75rem] w-[3.75rem] rounded-full bg-white/[.06] flex items-center justify-center text-stone-100 transition hover:bg-white/[.10] hover:scale-105 active:scale-95"
                aria-label="Pause"
              >
                <Pause
                  className="h-7 w-7 transition group-hover:scale-105"
                  strokeWidth={1.8}
                />
              </button>
            ) : (
              <button
                onClick={handleResume}
                className="group h-[3.75rem] w-[3.75rem] rounded-full bg-lime-300 flex items-center justify-center text-[#11130f] transition hover:bg-lime-200 hover:scale-105 active:scale-95"
                aria-label="Resume"
              >
                <Play
                  className="h-7 w-7 ml-0.5 transition group-hover:scale-105"
                  strokeWidth={1.8}
                />
              </button>
            )}
            <button
              onClick={handleQuitRequest}
              className="group h-[3.75rem] w-[3.75rem] rounded-full bg-white/[.06] flex items-center justify-center text-stone-300 transition hover:bg-white/[.10] hover:text-red-400 hover:scale-105 active:scale-95"
              aria-label="Quit session"
            >
              <X
                className="h-7 w-7 transition group-hover:scale-105"
                strokeWidth={1.8}
              />
            </button>
          </div>
        )}

        {showQuitConfirm && (
          <div className="fixed inset-0 z-[60] flex items-center justify-center bg-[#090b0a]/90 px-6 backdrop-blur-sm">
            <div className="bg-slate-900 rounded-2xl p-6 max-w-sm w-full border border-slate-800 animate-grow-in">
              <h3 className="text-lg font-semibold text-white mb-2">
                End this session?
              </h3>
              {quitSaveError && <p role="alert">Could not save your session. Try again.</p>}
              <p className="text-slate-400 text-sm mb-6">
                Your progress so far will still be saved. No pressure — you can
                always start another.
              </p>
              <div className="flex gap-3">
                <button
                  data-android-back-close
                  onClick={() => handleQuitConfirm(false)}
                  className="flex-1 py-3 rounded-xl bg-slate-800 text-white font-medium hover:bg-slate-700 transition-colors"
                >
                  Keep Going
                </button>
                <button
                  onClick={() => handleQuitConfirm(true)}
                  className="flex-1 py-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 font-medium hover:bg-red-500/20 transition-colors"
                >
                  End Session
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
      </VisualErrorBoundary>
    );
  }

  if (phase === "focus" || phase === "paused" || phase === "completing") {
    return (
      <VisualErrorBoundary onError={() => setVisualFallback(true)}>
      <div
        className={`mob-sim fixed inset-0 z-50 bg-[#090b0a] transition-colors duration-1000 ${visualTheme === "hourglass" ? "hourglass-focus-session hg-sim-hg" : ""} ${visualTheme === "tree" ? "tree-focus-session tr-sim" : ""} ${visualTheme === "jar" ? "jar-focus-session jr-sim" : ""} ${visualTheme === "blade" ? "blade-focus-session bd-sim" : ""} ${visualTheme === "butterfly" ? "butterfly-focus-session" : ""} ${visualTheme === "solar-system" ? "solar-system-focus-session !bg-black" : ""}`}
      >
        <HourglassStage enabled={visualTheme === "hourglass"}>
          {visualTheme === "hourglass" && hgLocked && (
            <img
              className="hg-ext-stage-bg"
              src="/visuals/hourglass/hourglass-scene-ext.png"
              alt=""
              aria-hidden="true"
              draggable={false}
            />
          )}
          {visualTheme === "hourglass" && hgLocked && (
            <div className="hg-stage-clock">
              <div
                className="pointer-events-none transition-opacity duration-700 ease-out"
                style={{
                  opacity:
                    activeDurationSeconds > 0 &&
                    secondsLeft <= 5 &&
                    secondsLeft > 0
                      ? 0
                      : 1,
                }}
              >
                <FlipClock secondsLeft={secondsLeft} />
              </div>
            </div>
          )}
        </HourglassStage>
        {visualTheme === "hourglass" && !hgLocked && (
          <div className="hg-ext-window" aria-hidden="true">
            <img
              className="hourglass-focus-background-ext"
              src="/visuals/hourglass/hourglass-scene-ext.png"
              alt=""
              draggable={false}
            />
          </div>
        )}
        {/* Restrained architectural backdrop; the hourglass keeps its own ambient glow. */}
        <div className="focus-atmosphere" aria-hidden="true" />
        <div className="focus-grid" aria-hidden="true" />
        <div className="focus-orbit focus-orbit-left" aria-hidden="true" />
        <div className="focus-orbit focus-orbit-right" aria-hidden="true" />
        <div className="focus-vignette" aria-hidden="true" />

        {/* Subject tag */}
        {subjectTag && (
          <div className="absolute left-1/2 top-7 z-20 -translate-x-1/2 rounded-full border border-white/[.08] bg-black/35 px-5 py-2 text-[11px] font-bold uppercase tracking-[.16em] text-lime-300 backdrop-blur-xl sm:top-9">
            {subjectTag}
          </div>
        )}

        {/* Solar System Top-Right FlipClock */}
        {visualTheme === "solar-system" && (
          <div
            className="absolute top-6 right-6 z-50 origin-top-right scale-50 sm:scale-50 md:scale-75 pointer-events-none transition-opacity duration-700 ease-out"
            style={{
              opacity:
                activeDurationSeconds > 0 && secondsLeft <= 5 && secondsLeft > 0
                  ? 0
                  : 1,
            }}
          >
            <FlipClock secondsLeft={secondsLeft} />
          </div>
        )}

        {/* Premium split-layout: hourglass left/center, flip-clock right (solar-system takes the full stage, no FlipClock) */}
        <div
          className={`relative z-10 flex h-full w-full flex-col items-center justify-center px-6 pb-36 pt-24 lg:flex-row lg:items-center lg:justify-center lg:pb-20 lg:pt-16 ${visualTheme === "hourglass" ? "hg-row" : ""} ${visualTheme === "tree" ? "tree-focus-layout" : ""} ${visualTheme === "jar" ? "jar-focus-layout jr-classic-row" : ""} ${visualTheme === "blade" ? "blade-focus-layout" : ""} ${visualTheme === "butterfly" ? "butterfly-focus-layout" : ""}`}
        >
          {/* Left / center zone: hourglass visual. Solar System is always
              full-bleed (absolute inset-0) on every breakpoint — the clock
              is the top-right overlay, never a split-layout sibling. */}
          <div
            className={`${visualTheme === "solar-system" ? "absolute inset-0 z-0 h-full w-full" : visualTheme === "jar" ? "absolute inset-0 z-0 h-full w-full lg:relative lg:flex lg:w-7/12 lg:justify-end lg:pr-10 xl:pr-20" : "flex w-full flex-1 items-center justify-center lg:w-7/12 lg:justify-end lg:pr-10 xl:pr-20"} ${visualTheme === "hourglass" ? "hg-visual-zone" : ""} ${visualTheme === "jar" ? "jr-visual-zone" : ""}`}
          >
            <div
              className={`${visualTheme === "solar-system" ? "relative h-full w-full" : visualTheme === "jar" ? "relative h-full w-full lg:max-h-[76vh] lg:max-w-2xl lg:flex lg:items-center lg:justify-center" : "relative flex max-h-[48vh] w-full max-w-xl items-center justify-center lg:max-h-[76vh] lg:max-w-2xl"} ${visualTheme === "hourglass" ? "hg-visual-box" : ""} ${visualTheme === "jar" ? "jr-visual-box" : ""}`}
            >
              {visualTheme === "jar" ? (
                <JarStage enabled={visualTheme === "jar"}>
                  <JarVisual
                    progress={progress}
                    running={phase === "focus"}
                  />
                </JarStage>
              ) : visualTheme === "tree" ? (
                <TreeStage enabled>
                  <img
                    className="tree-focus-background"
                    src="/visuals/tree/tree-scene.png"
                    alt=""
                    aria-hidden="true"
                  />
                  <FocusVisual
                    theme="tree"
                    progress={progress}
                    duration={activeDurationSeconds}
                    running={phase === "focus"}
                    leafAsset={selectedLeaf}
                    depth={SOLAR_DEPTH}
                  />
                </TreeStage>
              ) : visualTheme === "blade" ? (
                <>
                  <BladeStage enabled>
                    <FocusVisual
                      theme="blade"
                      progress={progress}
                      duration={activeDurationSeconds}
                      running={phase === "focus"}
                      depth={SOLAR_DEPTH}
                    />
                  </BladeStage>
                  <AmbientParticles
                    active={phase === "focus" || phase === "paused"}
                    running={phase === "focus"}
                    progress={progress}
                    duration={activeDurationSeconds}
                  />
                </>
              ) : (
                <FocusVisual
                  theme={visualTheme}
                  progress={progress}
                  duration={activeDurationSeconds}
                  running={phase === "focus"}
                  depth={SOLAR_DEPTH}
                />
              )}
            </div>
          </div>

          {/* Right zone: flip-clock timer (suppressed for solar-system — digits live on the Sun) */}
          {visualTheme !== "solar-system" && (
            <div
              className={`mt-7 flex w-full items-center justify-center lg:mt-0 lg:w-5/12 lg:justify-start lg:pl-8 xl:pl-14 mob-clock-zone ${visualTheme === "hourglass" ? "hg-clock-zone" : ""}`}
            >
              {/* Hourglass only vacates this zone on the mobile lock, where its
                  clock lives inside the fixed stage to track the backdrop; on
                  desktop (and every other theme) the clock sits here as before. */}
              {(visualTheme !== "hourglass" || !hgLocked) && (
                <div
                  className="pointer-events-none transition-opacity duration-700 ease-out"
                  style={{
                    opacity:
                      activeDurationSeconds > 0 &&
                      secondsLeft <= 5 &&
                      secondsLeft > 0
                        ? 0
                        : 1,
                  }}
                >
                  <FlipClock secondsLeft={secondsLeft} />
                </div>
              )}
            </div>
          )}
        </div>

        {/* See your friends — peeks at the study table while the timer runs on */}
        {onOpenStudyTable && phase !== "completing" && (
          <div
            className={`absolute bottom-6 right-5 flex flex-col items-end gap-3 ${visualTheme === "solar-system" ? "z-[55]" : "z-[45]"}`}
          >
            <button
              type="button"
              onClick={onOpenStudyTable}
              className="text-[11px] font-semibold tracking-wide text-stone-500 underline decoration-stone-700 underline-offset-4 transition hover:text-stone-200 hover:decoration-stone-400"
            >
              see your friends →
            </button>
            <PremiumLock feature="focus_music" compact>
              <StudyMusicPlayer />
            </PremiumLock>
          </div>
        )}

        {/* Session status */}
        <div
          className={`session-status absolute bottom-32 left-1/2 z-20 -translate-x-1/2 rounded-full border border-white/[.07] bg-black/30 px-5 py-2 text-[11px] font-bold uppercase tracking-[.18em] text-stone-400 backdrop-blur-xl md:bottom-[7.5rem] ${visualTheme === "solar-system" && phase === "focus" ? "solar-session-status--running" : ""} ${visualTheme === "solar-system" && phase === "paused" ? "solar-session-status--paused" : ""}`}
        >
          {phase === "paused"
            ? "Session paused"
            : phase === "completing"
              ? "Focus complete"
              : visualTheme === "jar"
                ? "Water Jar"
                : FOCUS_VISUAL_THEMES.find((theme) => theme.id === visualTheme)
                    ?.label}
        </div>
        {visualTheme === "solar-system" && phase === "paused" && (
          <div className="solar-session-extra pointer-events-none absolute left-1/2 z-20 hidden -translate-x-1/2 whitespace-nowrap rounded-full border border-white/[.07] bg-black/30 px-5 py-2 text-[11px] font-bold uppercase tracking-[.18em] text-stone-400 backdrop-blur-xl">
            Solar System
          </div>
        )}

        {/* Session controls */}
        {phase !== "completing" && (
          <div className="solar-controls absolute bottom-12 left-1/2 z-20 -translate-x-1/2 flex items-center gap-4 rounded-full border border-white/[.08] bg-black/35 p-2 backdrop-blur-xl shadow-[0_14px_50px_rgba(0,0,0,.35)]">
            {phase === "focus" ? (
              <button
                onClick={handlePause}
                className="group h-[3.75rem] w-[3.75rem] rounded-full bg-white/[.06] flex items-center justify-center text-stone-100 transition hover:bg-white/[.10] hover:scale-105 active:scale-95"
                aria-label="Pause"
              >
                <Pause
                  className="h-7 w-7 transition group-hover:scale-105"
                  strokeWidth={1.8}
                />
              </button>
            ) : (
              <button
                onClick={handleResume}
                className="group h-[3.75rem] w-[3.75rem] rounded-full bg-lime-300 flex items-center justify-center text-[#11130f] transition hover:bg-lime-200 hover:scale-105 active:scale-95"
                aria-label="Resume"
              >
                <Play
                  className="h-7 w-7 ml-0.5 transition group-hover:scale-105"
                  strokeWidth={1.8}
                />
              </button>
            )}
            <button
              onClick={handleQuitRequest}
              className="group h-[3.75rem] w-[3.75rem] rounded-full bg-white/[.06] flex items-center justify-center text-stone-300 transition hover:bg-white/[.10] hover:text-red-400 hover:scale-105 active:scale-95"
              aria-label="Quit session"
            >
              <X
                className="h-7 w-7 transition group-hover:scale-105"
                strokeWidth={1.8}
              />
            </button>
          </div>
        )}

        {showQuitConfirm && (
          <div className="fixed inset-0 z-[60] flex items-center justify-center bg-[#090b0a]/90 px-6 backdrop-blur-sm">
            <div className="bg-slate-900 rounded-2xl p-6 max-w-sm w-full border border-slate-800 animate-grow-in">
              <h3 className="text-lg font-semibold text-white mb-2">
                End this session?
              </h3>
              {quitSaveError && <p role="alert">Could not save your session. Try again.</p>}
              <p className="text-slate-400 text-sm mb-6">
                Your progress so far will still be saved. No pressure — you can
                always start another.
              </p>
              <div className="flex gap-3">
                <button
                  data-android-back-close
                  onClick={() => handleQuitConfirm(false)}
                  className="flex-1 py-3 rounded-xl bg-slate-800 text-white font-medium hover:bg-slate-700 transition-colors"
                >
                  Keep Going
                </button>
                <button
                  onClick={() => handleQuitConfirm(true)}
                  className="flex-1 py-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 font-medium hover:bg-red-500/20 transition-colors"
                >
                  End Session
                </button>
              </div>
            </div>
          </div>
        )}

      </div>
      </VisualErrorBoundary>
    );
  }

  return (
    <div className="w-full pt-5 sm:pt-6">
      <div className="surface relative overflow-visible p-4 sm:p-7 lg:p-8">
        <div className="pointer-events-none absolute right-8 top-0 hidden h-px w-48 bg-gradient-to-r from-transparent via-lime-300/50 to-transparent lg:block" />
        <div className="mb-5 flex items-center justify-between px-1">
          <div className="flex items-start gap-3">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/[.08] bg-white/[.03] text-stone-400 transition hover:border-white/20 hover:bg-white/[.06] hover:text-stone-100"
                aria-label="Back"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
            )}
            <div>
              <div className="text-xs font-bold uppercase tracking-[.18em] text-stone-500">
                Session setup
              </div>
              <h2 className="mt-1 text-xl font-bold text-stone-50">
                Choose your rhythm
              </h2>
            </div>
          </div>
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-lime-300/[.08] text-lime-300">
            <Zap className="h-5 w-5" />
          </div>
        </div>

        <div className="mb-6 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {TIMER_PRESETS.map((p) => (
            <button
              key={p.label}
              onClick={() => {
                setPreset(p);
                setIsCustom(false);
              }}
              className={`group flex min-h-24 flex-col items-start justify-between rounded-2xl border p-3.5 text-left transition-all sm:min-h-28 sm:p-4 ${
                !isCustom && preset.label === p.label
                  ? "border-lime-300/40 bg-lime-300/[.08] text-stone-50 shadow-[inset_0_0_30px_rgba(197,255,84,.03),0_8px_30px_rgba(0,0,0,.15)]"
                  : "border-white/[.07] bg-white/[.025] text-stone-400 hover:-translate-y-0.5 hover:border-white/15 hover:bg-white/[.045]"
              }`}
            >
              <span className="font-display text-2xl font-extrabold tabular-nums">
                {p.focusMinutes}
                <span className="ml-0.5 text-xs font-semibold text-stone-500">
                  min
                </span>
              </span>
              <span className="text-xs font-semibold leading-tight">
                {p.label}
              </span>
            </button>
          ))}
        </div>
        <div className="mb-6">
          <button
            onClick={() => setIsCustom((v) => !v)}
            className={`w-full flex items-center justify-between px-4 py-3.5 rounded-2xl border transition-colors ${
              isCustom
                ? "bg-emerald-500/10 border-emerald-500/40 text-white"
                : "bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-700"
            }`}
          >
            <span className="font-semibold">Set your own time</span>
            <span className="text-sm tabular-nums">
              {customFocus}m focus · {customBreak}m break
            </span>
          </button>
        </div>

        {isCustom && (
          <div className="grid grid-cols-2 gap-3 mb-6 animate-fade-in">
            <div>
              <label className="block text-xs font-medium text-slate-400 mb-1.5">
                Focus (min)
              </label>
              <input
                type="number"
                min={MIN_FOCUS_MINUTES}
                max={180}
                value={customFocus}
                onChange={(e) =>
                  setCustomFocus(
                    Math.min(180, Math.max(0, Number(e.target.value) || 0)),
                  )
                }
                onBlur={() =>
                  setCustomFocus((value) => clampFocusMinutes(value))
                }
                className="w-full px-3 py-2.5 rounded-xl bg-slate-900 border border-slate-800 text-white text-center focus:outline-none focus:border-emerald-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-400 mb-1.5">
                Break (min)
              </label>
              <input
                type="number"
                min={MIN_BREAK_MINUTES}
                max={60}
                value={customBreak}
                onChange={(e) =>
                  setCustomBreak(
                    Math.min(60, Math.max(0, Number(e.target.value) || 0)),
                  )
                }
                onBlur={() =>
                  setCustomBreak((value) => clampBreakMinutes(value))
                }
                className="w-full px-3 py-2.5 rounded-xl bg-slate-900 border border-slate-800 text-white text-center focus:outline-none focus:border-emerald-500"
              />
            </div>
          </div>
        )}
        {isCustom &&
          (customFocus < MIN_FOCUS_MINUTES ||
            customBreak < MIN_BREAK_MINUTES) && (
            <p className="-mt-3 mb-4 px-1 text-xs text-amber-300/80">
              Minimum focus time is {MIN_FOCUS_MINUTES} min · minimum break
              time is {MIN_BREAK_MINUTES} min.
            </p>
          )}

        <div className="mb-6">
          <div className="mb-3 flex items-end justify-between px-1">
            <div>
              <div className="text-xs font-bold uppercase tracking-[.18em] text-stone-500">
                Choose your focus visual
              </div>
              <p className="mt-1 text-xs text-stone-600">
                Your visual unfolds as the session progresses.
              </p>
            </div>
            <span className="hidden text-[10px] font-bold uppercase tracking-[.16em] text-stone-700 sm:block">
              Saved automatically
            </span>
          </div>
          <div
            className="visual-picker-scroll grid grid-cols-2 gap-2.5 sm:grid-cols-3"
            role="radiogroup"
            aria-label="Focus visual"
          >
            {FOCUS_VISUAL_THEMES.map((theme, index) => {
              const feature = visualFeature(theme.id);
              const locked = feature
                ? isFeatureLocked(feature, config.flags, isPremium)
                : false;
              return (
                <div key={theme.id} className="relative">
                  <button
                    type="button"
                    onClick={() =>
                      locked
                        ? openPremiumPage(theme.label)
                        : selectVisual(theme.id)
                    }
                    aria-pressed={!minimalMode && visualTheme === theme.id}
                    role="radio"
                    aria-checked={!minimalMode && visualTheme === theme.id}
                    className={`group block w-full overflow-hidden rounded-2xl border p-2 text-left transition-all ${!minimalMode && visualTheme === theme.id ? "border-lime-300/40 bg-lime-300/[.075] shadow-[inset_0_0_30px_rgba(197,255,84,.025)]" : "border-white/[.07] bg-white/[.02] hover:-translate-y-0.5 hover:border-white/15"}`}
                  >
                    <div className="flex h-24 items-center justify-center overflow-hidden rounded-xl bg-black/20 sm:h-28">
                      {theme.id === "butterfly" ? (
                        <img
                          src="/visuals/butterfly/butterfly-preview.png"
                          alt={theme.label}
                          className="h-full w-full object-contain"
                          style={{
                            filter: "brightness(0.9)",
                            transform: "scale(0.96)",
                          }}
                          draggable={false}
                        />
                      ) : theme.id === "hourglass" ? (
                        <img
                          src="/visuals/hourglass/hourglass-preview.png"
                          alt={theme.label}
                          className="h-[97%] w-[97%] object-contain brightness-[.72] transition-all duration-500 group-hover:scale-[1.1] group-hover:brightness-[.8]"
                          draggable={false}
                        />
                      ) : theme.id === "tree" ? (
                        <img
                          src="/visuals/tree/tree-preview.png"
                          alt={theme.label}
                          className="h-[97%] w-[97%] object-contain brightness-[.72] transition-all duration-500 group-hover:scale-[1.1] group-hover:brightness-[.82]"
                          draggable={false}
                        />
                      ) : theme.id === "jar" ? (
                        <img
                          src="/visuals/jar/jar-preview.png"
                          alt={theme.label}
                          className="h-[90%] w-[90%] object-contain brightness-[.98] transition-all duration-500 group-hover:scale-[1.1] group-hover:brightness-[1]"
                          draggable={false}
                        />
                      ) : theme.id === "blade" ? (
                        <img
                          src="/visuals/blade/particle-painting-preview.png"
                          alt={theme.label}
                          className="h-[80%] w-[80%] object-contain transition-transform duration-500 group-hover:scale-[1.1]"
                          draggable={false}
                        />
                      ) : theme.id === "solar-system" ? (
                        <span className="block h-[92%] w-[92%] transition-transform duration-500 group-hover:scale-[1.08]">
                          <img
                            src="/visuals/solar-system/solar-preview.png"
                            alt={theme.label}
                            className="h-full w-full object-contain"
                            style={{
                              filter:
                                "drop-shadow(0 0 8px rgba(255,120,70,.9)) drop-shadow(0 0 16px rgba(255,45,70,.5)) brightness(1.03)",
                            }}
                            draggable={false}
                          />
                        </span>
                      ) : (
                        <FocusVisual
                          theme={theme.id}
                          progress={[0.35, 0.3, 0.5, 0.42, 0.4, 0.46][index]}
                          leafAsset={
                            theme.id === "tree" ? selectedLeaf : undefined
                          }
                        />
                      )}
                    </div>
                    <div className="px-1 pb-1 pt-2.5">
                      <div
                        className={`text-xs font-bold ${!minimalMode && visualTheme === theme.id ? "text-lime-300" : "text-stone-300"}`}
                      >
                        {theme.label}
                      </div>
                      <div className="mt-1 hidden text-[10px] leading-4 text-stone-600 sm:block">
                        {theme.description}
                      </div>
                    </div>
                  </button>
                  {locked && (
                    <span className="pointer-events-none absolute right-2 top-2 inline-flex items-center gap-1 rounded-full border border-[#f6e3ba]/25 bg-[#090b0a]/80 px-2 py-1 text-[8px] font-extrabold uppercase tracking-wide text-[#f6e3ba] backdrop-blur">
                      <Lock className="h-2.5 w-2.5" /> Premium
                    </span>
                  )}
                </div>
              );
            })}
            <button
              type="button"
              role="radio"
              aria-checked={minimalMode}
              aria-label="Just the timer, no animation"
              onClick={selectMinimal}
              className={`col-span-2 flex min-h-11 w-full items-center gap-3 rounded-2xl border px-3 py-1.5 text-left transition-all sm:col-span-3 ${minimalMode ? "border-lime-300/40 bg-lime-300/[.075] shadow-[inset_0_0_30px_rgba(197,255,84,.025)]" : "border-white/[.07] bg-white/[.02] hover:border-white/15"}`}
            >
              <Clock3
                className={`h-4 w-4 shrink-0 ${minimalMode ? "text-lime-300" : "text-stone-400"}`}
              />
              <span className="min-w-0 flex-1">
                <span
                  className={`block text-xs font-bold ${minimalMode ? "text-lime-300" : "text-stone-300"}`}
                >
                  Just the timer
                </span>
                <span className="minimal-row-sub mt-0.5 block text-[10px] leading-4 text-stone-600">
                  No animation · lightest
                </span>
              </span>
              <span
                aria-hidden="true"
                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${minimalMode ? "border-lime-300" : "border-stone-600"}`}
              >
                {minimalMode && (
                  <span className="h-2.5 w-2.5 rounded-full bg-lime-300" />
                )}
              </span>
            </button>
          </div>
          <p className="mt-2 px-1 text-[10px] leading-4 text-stone-600">
            Planet textures: Solar System Scope · CC BY 4.0
          </p>
        </div>

        <div className="mb-6">
          <label className="mb-2 block text-xs font-bold uppercase tracking-[.14em] text-stone-500">
            What are you focusing on?
          </label>
          <div className="flex items-stretch gap-2">
            <div className="relative min-w-0 flex-1">
              <input
                type="text"
                readOnly
                value={subjectTag}
                onClick={() => setShowSubjects((v) => !v)}
                onFocus={() => setShowSubjects(true)}
                onBlur={() => setTimeout(() => setShowSubjects(false), 150)}
                placeholder="Choose a subject (optional)"
                className="premium-input cursor-pointer pr-10"
              />
              <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              {showSubjects && (
                <div className="absolute z-20 mt-1 max-h-48 w-full overflow-auto rounded-xl border border-slate-800 bg-slate-900 py-1 shadow-xl">
                  <button type="button" hidden tabIndex={-1} data-android-back-close onClick={() => setShowSubjects(false)} />
                  {subjectOptions.length === 0 ? (
                    <p className="px-4 py-2 text-xs text-slate-500">
                      No subjects yet. Add one in Settings.
                    </p>
                  ) : (
                    subjectOptions.map((s) => (
                      <button
                        key={s}
                        type="button"
                        onMouseDown={() => {
                          setSubjectTag(s);
                          setShowSubjects(false);
                        }}
                        className="w-full px-4 py-2 text-left text-sm text-slate-300 hover:bg-slate-800 hover:text-white"
                      >
                        {s}
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                setShowSubjects(false);
                setSubjectInfoOpen(true);
              }}
              aria-label="Change your subjects"
              title="Change your subjects"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[.03] text-stone-400 transition hover:border-[#f6e3ba]/40 hover:text-[#f6e3ba]"
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>
        </div>

        {subjectInfoOpen && (
          <div
            className="fixed inset-0 z-[70] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
            role="dialog"
            aria-modal="true"
            aria-label="Change your subjects"
            onClick={() => setSubjectInfoOpen(false)}
          >
            <div
              className="w-full max-w-sm rounded-2xl border border-white/10 bg-[#101310] p-5 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <h3 className="text-sm font-bold text-stone-100">
                Change your subjects
              </h3>
              <p className="mt-2 text-xs leading-5 text-stone-400">
                You can add or remove subjects in Settings.
              </p>
              <div className="mt-4 flex justify-end gap-2">
                <button
                  type="button"
                  data-android-back-close
                  onClick={() => setSubjectInfoOpen(false)}
                  className="h-10 rounded-xl px-3 text-xs font-bold text-stone-400 hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSubjectInfoOpen(false);
                    onOpenSettings?.();
                  }}
                  className="h-10 rounded-xl bg-lime-300 px-3 text-xs font-extrabold text-[#11130f] hover:bg-lime-200"
                >
                  Go to Settings
                </button>
              </div>
            </div>
          </div>
        )}

        <button
          onClick={handleStart}
          className="primary-button flex w-full items-center justify-center gap-2 py-4 text-base"
        >
          <Play className="w-5 h-5" />
          Start {focusMinutes}m focus
        </button>

        <div className="mt-5 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-stone-500 text-xs">
          <span className="flex items-center gap-1.5">
            <Clock3 className="h-3.5 w-3.5 text-lime-300/60" /> {focusMinutes}m
            uninterrupted
          </span>
          <span className="flex items-center gap-1.5">
            <Coffee className="h-3.5 w-3.5 text-lime-300/60" /> {breakMinutes}m
            intentional break
          </span>
          <span className="flex items-center gap-1.5">
            <Check className="h-3.5 w-3.5 text-lime-300/60" /> Progress saved
          </span>
        </div>
      </div>
      {showLeafPicker && (
        <LeafPicker
          selectedAsset={selectedLeaf}
          onSelect={selectLeaf}
          onClose={() => setShowLeafPicker(false)}
        />
      )}
    </div>
  );
}

import { Capacitor, SystemBars, SystemBarsStyle, registerPlugin } from "@capacitor/core";
import { App as CapacitorApp } from "@capacitor/app";

/**
 * Android system bars, native only.
 *
 * Two pieces cooperate:
 *  - Capacitor core's `SystemBars` plugin (no extra package) hides/shows both
 *    bars and sets the dark icon style.
 *  - A tiny native helper (`ImmersiveBars`) makes the hide "sticky" (an edge
 *    swipe reveals the bars temporarily, then they auto-hide) and lets the
 *    layout draw into the display cutout, so a rotated stage leaves no strip.
 *
 * Every call is native-gated and wrapped in try/catch: on the web — or if a
 * plugin is missing — these are no-ops and can never break startup.
 */

interface ImmersiveBarsPlugin {
  enter(): Promise<void>;
  exit(): Promise<void>;
  exitHint(): Promise<void>;
}

const ImmersiveBars = registerPlugin<ImmersiveBarsPlugin>("ImmersiveBars");
export function showExitHint(): void { void ImmersiveBars.exitHint(); }

let immersive = false;
let initialised = false;
let pendingBars = Promise.resolve();

function queueBars(): void {
  pendingBars = pendingBars.then(() => applyBars(immersive));
}

function isNative(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

async function applyBars(hidden: boolean): Promise<void> {
  if (!isNative()) return;
  try {
    if (hidden) await SystemBars.hide();
    else await SystemBars.show();
  } catch (e) {
    console.warn("SystemBars call failed", e);
  }
  try {
    if (hidden) await ImmersiveBars.enter();
    else await ImmersiveBars.exit();
  } catch (e) {
    console.warn("ImmersiveBars call failed", e);
  }
}

/** Dark bars with light icons, re-applied when the app returns to foreground. */
export function initSystemBars(): void {
  if (!isNative()) return;
  void (async () => {
    try {
      await SystemBars.setStyle({ style: SystemBarsStyle.Dark });
    } catch (e) {
      console.warn("SystemBars style failed", e);
    }
  })();
  if (initialised) return;
  initialised = true;
  try {
    void CapacitorApp.addListener("appStateChange", ({ isActive }) => {
      if (isActive) queueBars();
    });
  } catch (e) {
    console.warn("appStateChange listener failed", e);
  }
  try {
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) queueBars();
    });
  } catch (e) {
    console.warn("visibilitychange listener failed", e);
  }
}

/**
 * Immersive mode while a rotated (fake-landscape) stage is on screen.
 * Called with `false` whenever that screen unmounts, which restores the bars.
 */
export function setImmersiveStage(on: boolean): void {
  immersive = on;
  if (Capacitor.getPlatform() === "android") {
    document.documentElement.classList.toggle("native-landscape-stage", on);
  }
  queueBars();
}

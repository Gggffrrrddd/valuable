import { Capacitor } from "@capacitor/core";

/** Web origin that hosts the static legal pages (Vercel cleanUrls). */
export const WEB_ORIGIN = "https://valuable-coral.vercel.app";

export function isNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

/** Absolute URL for an in-app path such as "/privacy". */
export function absoluteUrl(target: string): string {
  if (/^[a-z][a-z0-9+.-]*:/i.test(target)) return target;
  return WEB_ORIGIN + (target.startsWith("/") ? target : "/" + target);
}

/**
 * Open a link outside the WebView: a Custom Tab on native. On web nothing
 * happens here, so plain anchor navigation stays exactly as it was.
 */
export async function openExternalUrl(url: string): Promise<void> {
  try {
    const { Browser } = await import("@capacitor/browser");
    await Browser.open({ url });
    return;
  } catch (e) {
    console.error("Could not open link in browser:", e);
  }
  // Last resort: hand the URL to the system handler, never to the WebView.
  try {
    window.open(url, "_system");
  } catch (e) {
    console.error("Could not open link:", e);
  }
}

/**
 * Click handler for an anchor pointing at an in-app path (e.g. "/privacy").
 *
 * The Android WebView cannot serve those client paths (they are Vercel
 * clean-URLs of static pages), so on native the click is captured and the page
 * opens in the Custom Tab. On web the default navigation is left untouched.
 */
export function handleExternalClick(
  event: { preventDefault: () => void },
  target: string,
): boolean {
  if (!isNativeApp()) return false;
  try {
    event.preventDefault();
  } catch (e) {
    console.warn("preventDefault failed", e);
  }
  void openExternalUrl(absoluteUrl(target));
  return true;
}

import { Capacitor } from "@capacitor/core";
import { supabase } from "./supabase";
import { NETWORK_ERROR_MESSAGE, isNetworkError } from "./networkErrors";

/**
 * Google Web client ID from Google Cloud. Not a secret: the same value is
 * registered in Supabase Auth > Google. Set VITE_GOOGLE_WEB_CLIENT_ID in .env.
 */
const GOOGLE_WEB_CLIENT_ID = (
  import.meta.env.VITE_GOOGLE_WEB_CLIENT_ID as string | undefined
)?.trim() ?? "";

let warnedMissingClientId = false;

/**
 * Android only: the native picker flow is usable inside the Capacitor shell
 * only when the web client ID was present at build time. Web keeps OAuth.
 */
export function isNativeGoogleSignInAvailable(): boolean {
  if (Capacitor.getPlatform() !== "android") return false;
  if (!GOOGLE_WEB_CLIENT_ID) {
    if (!warnedMissingClientId) {
      warnedMissingClientId = true;
      console.warn(
        "Google sign-in is disabled on Android: VITE_GOOGLE_WEB_CLIENT_ID is missing. Set it in .env and rebuild.",
      );
    }
    return false;
  }
  return true;
}

/**
 * Single place for Google auth. Web uses Supabase's hosted OAuth flow. On
 * Android Google blocks OAuth inside the embedded WebView, so the build uses
 * the native account picker and exchanges its ID token with Supabase instead.
 */
export async function continueWithGoogle(): Promise<{ error: string | null }> {
  if (Capacitor.getPlatform() === "android") {
    if (!isNativeGoogleSignInAvailable()) return { error: null };
    const { signInWithGoogleNative } = await import("./googleAuthNative");
    return signInWithGoogleNative(GOOGLE_WEB_CLIENT_ID);
  }
  try {
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: window.location.origin,
      },
    });
    if (error) {
      return {
        error: isNetworkError(error) ? NETWORK_ERROR_MESSAGE : error.message,
      };
    }
    // Success navigates away to Google; the redirect completes on return.
    return { error: null };
  } catch (e) {
    return {
      error: isNetworkError(e)
        ? NETWORK_ERROR_MESSAGE
        : e instanceof Error
          ? e.message
          : "Google sign-in could not start. Please try again.",
    };
  }
}

/**
 * Android only: clear the native Google session so the account picker shows
 * again next time. Never throws and never blocks the existing sign-out.
 */
export async function signOutNativeGoogle(): Promise<void> {
  if (Capacitor.getPlatform() !== "android") return;
  try {
    const { signOutGoogleNativeFlow } = await import("./googleAuthNative");
    await signOutGoogleNativeFlow();
  } catch (error) {
    console.warn("Native Google sign-out skipped:", error);
  }
}

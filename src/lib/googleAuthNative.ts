import { supabase } from "./supabase";
import { NETWORK_ERROR_MESSAGE, isNetworkError } from "./networkErrors";

/**
 * Android only: native Google account picker via the OS Credential Manager,
 * then the returned ID token is exchanged with Supabase (signInWithIdToken).
 * Loaded with a dynamic import from googleAuth.ts so web never loads the plugin.
 */

const GENERIC_ERROR =
  "Google sign-in could not start. Check your connection and try again.";

let pluginModule: typeof import("@capgo/capacitor-social-login") | null = null;
let initPromise: Promise<void> | null = null;

async function loadPlugin() {
  pluginModule ??= await import("@capgo/capacitor-social-login");
  return pluginModule.SocialLogin;
}

/**
 * Initialize the plugin lazily, once per app run. A failed initialize resets
 * the memo so the next tap can retry instead of sticking on the failure.
 */
async function ensureInitialized(webClientId: string): Promise<void> {
  if (!initPromise) {
    initPromise = (async () => {
      const SocialLogin = await loadPlugin();
      await SocialLogin.initialize({
        google: {
          webClientId,
          mode: "online",
          // Stock BridgeActivity cannot route the follow-up authorization
          // request; online mode already returns the ID token we need.
          skipAuthOnlyAuthorizationAfterSignIn: true,
        },
      });
    })();
    initPromise = initPromise.catch((error: unknown) => {
      initPromise = null;
      throw error;
    });
  }
  return initPromise;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function randomNonce(): string | null {
  try {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    return toHex(bytes);
  } catch {
    return null;
  }
}

/** SHA-256, hex encoded. Null when the WebView cannot hash (rare). */
async function sha256Hex(value: string): Promise<string | null> {
  try {
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) return null;
    const digest = await subtle.digest("SHA-256", new TextEncoder().encode(value));
    return toHex(new Uint8Array(digest));
  } catch {
    return null;
  }
}

function errorText(error: unknown): string {
  if (typeof error === "string") return error;
  if (!error || typeof error !== "object") return "";
  const record = error as {
    name?: unknown;
    message?: unknown;
    code?: unknown;
    errorCode?: unknown;
  };
  return [record.name, record.message, record.code, record.errorCode]
    .map((part) => (typeof part === "string" ? part : ""))
    .filter(Boolean)
    .join(" ");
}

/** Closing the picker is not an error: no message, button goes back to idle. */
function isCancelled(error: unknown): boolean {
  const text = errorText(error).toLowerCase();
  return (
    text.includes("cancel") ||
    text.includes("12501") ||
    text.includes("social_login_cancelled")
  );
}

/** Nonce/JWT rejections are the only ones worth one automatic retry. */
function isNonceOrJwtError(error: unknown): boolean {
  const text = errorText(error).toLowerCase();
  return (
    text.includes("nonce") ||
    text.includes("jwt") ||
    text.includes("invalid token") ||
    text.includes("id token") ||
    text.includes("signature") ||
    text.includes("claims")
  );
}

function friendlyError(error: unknown): string {
  return isNetworkError(error) ? NETWORK_ERROR_MESSAGE : GENERIC_ERROR;
}

interface AttemptResult {
  error: string | null;
  retry: boolean;
}

async function attemptSignIn(): Promise<AttemptResult> {
  const SocialLogin = await loadPlugin();
  const rawNonce = randomNonce();
  const hashedNonce = rawNonce ? await sha256Hex(rawNonce) : null;

  const login = await SocialLogin.login({
    provider: "google",
    options: hashedNonce ? { nonce: hashedNonce } : {},
  });
  const idToken =
    login.provider === "google" && login.result.responseType === "online"
      ? login.result.idToken
      : null;

  if (!idToken) {
    console.warn("Native Google sign-in returned no ID token:", login);
    return {
      error: "Google sign-in did not return a session. Please try again.",
      retry: false,
    };
  }

  const { error } = await supabase.auth.signInWithIdToken({
    provider: "google",
    token: idToken,
    ...(hashedNonce && rawNonce ? { nonce: rawNonce } : {}),
  });
  if (!error) return { error: null, retry: false };

  console.warn("Supabase rejected the Google ID token:", error);
  if (hashedNonce && isNonceOrJwtError(error)) {
    return { error: GENERIC_ERROR, retry: true };
  }
  return { error: friendlyError(error), retry: false };
}

export async function signInWithGoogleNative(
  webClientId: string,
): Promise<{ error: string | null }> {
  try {
    await ensureInitialized(webClientId);
    const first = await attemptSignIn();
    if (!first.retry) return { error: first.error };

    // A stale plugin session can hand back an ID token minted with an older
    // nonce: drop it and try exactly once more.
    await signOutGoogleNativeFlow();
    await ensureInitialized(webClientId);
    const second = await attemptSignIn();
    return { error: second.error };
  } catch (error) {
    if (isCancelled(error)) return { error: null };
    console.warn("Native Google sign-in failed:", error);
    return { error: friendlyError(error) };
  }
}

/** Never throws: a missing native session must not block sign-out. */
export async function signOutGoogleNativeFlow(): Promise<void> {
  try {
    const SocialLogin = await loadPlugin();
    await SocialLogin.logout({ provider: "google" });
  } catch (error) {
    console.warn("Native Google sign-out skipped:", error);
  }
}

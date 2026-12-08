import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { Session } from "@supabase/supabase-js";
import {
  guardWebSignOut,
  supabase,
  supabaseConfigured,
} from "./supabase";
import {
  continueWithGoogle as startGoogleOAuth,
  signOutNativeGoogle,
} from "./googleAuth";
import { EMAIL_SEND_FALLBACK, isEmailSendError } from "./authErrors";
import { NETWORK_ERROR_MESSAGE, isNetworkError } from "./networkErrors";
import { clearUserCache, readUserCache, writeUserCache } from "./offlineCache";
import type { AvatarCharacter, Profile } from "../types";
import { ageBandFor } from "../types";
import type { AgeBand } from "../types";

interface AuthContextValue {
  session: Session | null;
  profile: Profile | null;
  loading: boolean;
  passwordRecovery: boolean;
  continueWithGoogle: () => Promise<AuthResult>;
  signUp: (
    email: string,
    password: string,
    displayName: string,
  ) => Promise<AuthResult>;
  signIn: (email: string, password: string) => Promise<AuthResult>;
  verifyEmailCode: (email: string, token: string) => Promise<AuthResult>;
  resendVerification: (email: string) => Promise<AuthResult>;
  sendPasswordReset: (email: string) => Promise<AuthResult>;
  resendPasswordReset: (email: string) => Promise<AuthResult>;
  verifyRecoveryCode: (email: string, token: string) => Promise<AuthResult>;
  updatePassword: (password: string) => Promise<AuthResult>;
  endPasswordRecovery: () => void;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  updateAvatarCharacter: (
    character: AvatarCharacter,
  ) => Promise<{ error: string | null }>;
  /** Saves the age gate answer; returns the stored band (null on failure). */
  saveBirthYear: (birthYear: number) => Promise<{ band: AgeBand; error: string | null }>;
}

interface AuthResult {
  error: string | null;
  /** True when Supabase sent a code and the user must verify before signing in. */
  needsVerification?: boolean;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

const NOT_CONFIGURED_MESSAGE =
  "This build is missing its backend settings, so accounts cannot load. Install a build made with the app environment variables.";

/** Network failures get the one shared message; every other text is kept. */
function errorMsg(error: unknown): string {
  if (isNetworkError(error)) return NETWORK_ERROR_MESSAGE;
  return error instanceof Error
    ? error.message
    : "Something went wrong. Please try again.";
}

/** Email delivery and network failures first, then the untouched message. */
function deliveryErrorMsg(error: unknown): string {
  if (isNetworkError(error)) return NETWORK_ERROR_MESSAGE;
  return isEmailSendError(error) ? EMAIL_SEND_FALLBACK : errorMsg(error);
}

/** Remove OAuth code/hash after a successful redirect without touching app state. */
function cleanAuthUrl() {
  try {
    const url = new URL(window.location.href);
    const hasAuthCode =
      url.searchParams.has("code") ||
      url.searchParams.has("error") ||
      /access_token=|refresh_token=|error_description=/.test(url.hash);
    if (!hasAuthCode) return;
    window.history.replaceState({}, document.title, url.origin + url.pathname);
  } catch {
    /* history unavailable */
  }
}

/**
 * Web only: true while a sign-in the user just started (email/password, code)
 * is producing its session. The storage-recovery guard in ./supabase reads it
 * to tell a real sign-in from a session that was silently picked back up. It is
 * never set on native, so the Android behaviour is unchanged.
 */
let pendingUserSignIn = false;

function withUserSignIn<T>(run: () => Promise<T>): Promise<T> {
  const capacitor = (
    globalThis as unknown as { Capacitor?: unknown }
  ).Capacitor;
  if (typeof window !== "undefined" && capacitor) return run();
  pendingUserSignIn = true;
  return run().finally(() => {
    pendingUserSignIn = false;
  });
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [passwordRecovery, setPasswordRecovery] = useState(false);
  const currentUserIdRef = useRef<string | null>(null);

  async function loadProfile(userId: string) {
    const { data, error } = await supabase
      .from("profiles")
      .select("*")
      .eq("id", userId)
      .maybeSingle();
    if (error) {
      // Offline: the signed-in identity stays readable from this user's cache.
      // Any other failure (auth, RLS) keeps the current behaviour.
      if (isNetworkError(error)) {
        const cached = readUserCache<Profile>(userId, "profile");
        if (cached) {
          setProfile(cached);
          return cached;
        }
      }
      console.error("Profile load error:", error.message);
      return null;
    }
    setProfile(data as Profile | null);
    if (data) writeUserCache(userId, "profile", data as Profile);
    return data as Profile | null;
  }

  useEffect(() => {
    let mounted = true;

    if (!supabaseConfigured) {
      console.error(NOT_CONFIGURED_MESSAGE);
      setLoading(false);
      return () => {
        mounted = false;
      };
    }

    supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return;
      setSession(data.session);
      currentUserIdRef.current = data.session?.user?.id ?? null;
      if (data.session) {
        cleanAuthUrl();
        loadProfile(data.session.user.id).finally(() => {
          if (mounted) setLoading(false);
        });
      } else {
        setLoading(false);
      }
    });

    // Drops any session that a storage/URL recovery pass brought back after a
    // sign-out, so a signed-out tab cannot sign itself back in.
    guardWebSignOut(supabase.auth, () => pendingUserSignIn);

    const { data: sub } = supabase.auth.onAuthStateChange((event, sess) => {
      if (!mounted) return;
      if (event === "PASSWORD_RECOVERY") {
        setPasswordRecovery(true);
        setSession(sess);
        return;
      }
      if (event === "TOKEN_REFRESHED") {
        setSession(sess);
        return;
      }
      if (
        event !== "INITIAL_SESSION" &&
        event !== "SIGNED_IN" &&
        event !== "SIGNED_OUT"
      ) {
        setSession(sess);
        return;
      }
      if (event === "SIGNED_IN" && sess) {
        cleanAuthUrl();
        const incomingUserId = sess.user?.id ?? null;
        if (
          currentUserIdRef.current &&
          currentUserIdRef.current === incomingUserId
        ) {
          setSession(sess);
          return;
        }
        currentUserIdRef.current = incomingUserId;
        setSession(sess);
        setLoading(true);
        (async () => {
          await loadProfile(sess.user.id);
          if (mounted) setLoading(false);
        })();
        return;
      }
      if (event === "INITIAL_SESSION" && sess) {
        currentUserIdRef.current = sess.user?.id ?? null;
      }
      if (event === "SIGNED_OUT") {
        currentUserIdRef.current = null;
      }
      setSession(sess);
      if (sess) {
        setLoading(true);
        (async () => {
          await loadProfile(sess.user.id);
          if (mounted) setLoading(false);
        })();
      } else {
        setProfile(null);
        setLoading(false);
      }
    });

    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  // Keep server-owned entitlement fields reasonably fresh after webhook updates.
  useEffect(() => {
    if (!session) return;
    const id = window.setInterval(() => {
      if (!document.hidden) void loadProfile(session.user.id);
    }, 60_000);
    const onVisible = () => {
      if (!document.hidden) void loadProfile(session.user.id);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.user.id]);

  async function continueWithGoogle(): Promise<AuthResult> {
    // The web path leaves the page for Google; on return the redirect itself
    // creates the session. Marked so that is not mistaken for a recovery.
    const result = await withUserSignIn(() => startGoogleOAuth());
    return { error: result.error };
  }

  async function signUp(
    email: string,
    password: string,
    displayName: string,
  ): Promise<AuthResult> {
    if (!supabaseConfigured) return { error: NOT_CONFIGURED_MESSAGE };
    let result: Awaited<ReturnType<typeof supabase.auth.signUp>>;
    try {
      result = await withUserSignIn(() =>
        supabase.auth.signUp({
          email,
          password,
          options: { data: { display_name: displayName } },
        }),
      );
    } catch (error) {
      return {
        error: deliveryErrorMsg(error),
      };
    }
    const { data, error } = result;
    if (error) {
      return {
        error: deliveryErrorMsg(error),
      };
    }
    // Supabase returns an empty identities array when the email already exists.
    if (
      data.user &&
      Array.isArray(data.user.identities) &&
      data.user.identities.length === 0
    ) {
      return {
        error: "An account with this email already exists. Sign in instead.",
      };
    }
    if (data.session) {
      if (data.user) await loadProfile(data.user.id);
      return { error: null, needsVerification: false };
    }
    // Email confirmation is on: no session until the code is verified.
    return { error: null, needsVerification: true };
  }

  async function signIn(email: string, password: string): Promise<AuthResult> {
    if (!supabaseConfigured) return { error: NOT_CONFIGURED_MESSAGE };
    const { data, error } = await withUserSignIn(() =>
      supabase.auth.signInWithPassword({
        email,
        password,
      }),
    );
    if (error) {
      const message = error.message.toLowerCase();
      if (message.includes("email not confirmed")) {
        return {
          error:
            "Your email is not verified yet. Enter the code we sent to your inbox.",
          needsVerification: true,
        };
      }
      if (message.includes("invalid login credentials")) {
        return { error: "Email or password is incorrect." };
      }
      return { error: deliveryErrorMsg(error) };
    }
    if (data.user) await loadProfile(data.user.id);
    return { error: null };
  }

  async function verifyEmailCode(
    email: string,
    token: string,
  ): Promise<AuthResult> {
    const { data, error } = await withUserSignIn(() =>
      supabase.auth.verifyOtp({
        email,
        token: token.trim(),
        type: "signup",
      }),
    );
    if (error) return { error: deliveryErrorMsg(error) };
    if (data.session?.user) await loadProfile(data.session.user.id);
    return { error: null };
  }

  async function resendVerification(email: string): Promise<AuthResult> {
    try {
      const { error } = await supabase.auth.resend({ type: "signup", email });
      if (error) {
        return {
          error: deliveryErrorMsg(error),
        };
      }
      return { error: null };
    } catch (error) {
      return {
        error: deliveryErrorMsg(error),
      };
    }
  }

  async function sendPasswordReset(email: string): Promise<AuthResult> {
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email);
      if (error) {
        return {
          error: deliveryErrorMsg(error),
        };
      }
      return { error: null };
    } catch (error) {
      return {
        error: deliveryErrorMsg(error),
      };
    }
  }

  async function resendPasswordReset(email: string): Promise<AuthResult> {
    return sendPasswordReset(email);
  }

  async function verifyRecoveryCode(
    email: string,
    token: string,
  ): Promise<AuthResult> {
    // Set this before verifyOtp so the app does not jump to the main screen
    // when the recovery session arrives.
    setPasswordRecovery(true);
    const { data, error } = await withUserSignIn(() =>
      supabase.auth.verifyOtp({
        email,
        token: token.trim(),
        type: "recovery",
      }),
    );
    if (error) {
      setPasswordRecovery(false);
      return { error: deliveryErrorMsg(error) };
    }
    if (data.session?.user) await loadProfile(data.session.user.id);
    return { error: null };
  }

  async function updatePassword(password: string): Promise<AuthResult> {
    const { error } = await supabase.auth.updateUser({ password });
    if (error) return { error: deliveryErrorMsg(error) };
    return { error: null };
  }

  async function signOut() {
    const userId = session?.user?.id ?? currentUserIdRef.current;
    try {
      await supabase.auth.signOut();
    } catch (error) {
      console.warn("Sign out request failed:", error);
    }
    // Android: drop the native Google session so the account picker returns
    // next time. Fire-and-forget; it never blocks or fails the sign-out.
    void signOutNativeGoogle();
    // Cached screens belong to this user only. The focus-session queue keeps
    // its own key and is deliberately left alone.
    clearUserCache(userId);
    setProfile(null);
  }

  async function refreshProfile() {
    if (session) await loadProfile(session.user.id);
  }

  async function updateAvatarCharacter(character: AvatarCharacter) {
    if (!session) return { error: "Not signed in" };
    const { error } = await supabase
      .from("profiles")
      .update({ avatar_character: character, character_chosen: true })
      .eq("id", session.user.id);
    if (error) return { error: deliveryErrorMsg(error) };
    await loadProfile(session.user.id);
    return { error: null };
  }

  async function saveBirthYear(birthYear: number) {
    if (!session) {
      return { band: "adult" as AgeBand, error: "Not signed in" };
    }
    if (!Number.isInteger(birthYear)) {
      return { band: "adult" as AgeBand, error: "Enter a valid year" };
    }
    const band = ageBandFor(birthYear);
    const { error } = await supabase
      .from("profiles")
      .update({ birth_year: birthYear, age_band: band })
      .eq("id", session.user.id);
    if (error) return { band, error: deliveryErrorMsg(error) };
    await loadProfile(session.user.id);
    return { band, error: null };
  }

  return (
    <AuthContext.Provider
      value={{
        session,
        profile,
        loading,
        passwordRecovery,
        continueWithGoogle,
        signUp,
        signIn,
        verifyEmailCode,
        resendVerification,
        sendPasswordReset,
        resendPasswordReset,
        verifyRecoveryCode,
        updatePassword,
        endPasswordRecovery: () => setPasswordRecovery(false),
        signOut,
        refreshProfile,
        updateAvatarCharacter,
        saveBirthYear,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

// Context and hook stay together to keep the authentication API self-contained.
// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}

import { createClient } from '@supabase/supabase-js';
import type { SupabaseClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

// Guarded creation: without env vars (e.g. local previews of the standalone
// tool routes like /leaf-stem-calibration) the app must still mount instead of
// throwing at module scope. Any auth/data call will fail visibly instead.
let client: SupabaseClient | null = null;
if (supabaseUrl && supabaseAnonKey) {
  client = createClient(supabaseUrl, supabaseAnonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });
} else {
  console.warn('Supabase env vars missing (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY) — backend features are disabled.');
}

/*
 * Sign-out has to stick. supabase-js listens for window `visibilitychange` and,
 * whenever the tab becomes visible again, reads the session back out of
 * localStorage (GoTrueClient#_onVisibilityChanged → #_recoverAndRefresh) and
 * re-emits SIGNED_IN. When the revoke request fails — signing out offline or on
 * a flaky connection does exactly that — signOut() only drops the in-memory
 * session, so the stored one survives and returning to the tab signs the user
 * back in with no sign-in step. The same applies to the other storage/URL
 * recovery passes.
 *
 * So once a sign-out has happened, a session may only come back from a sign-in
 * the user actually performs. Recovered sessions are dropped again with a local
 * (storage-only) sign-out — never a remote one, so /logout is not hit in a
 * loop. The Android app is untouched: it has no visibility recovery, and
 * Capacitor marks every platform it runs on (web included) on window.Capacitor,
 * so the guard only arms when that bridge is absent, i.e. in a plain browser.
 */
function isPlainBrowser(): boolean {
  const capacitor = (
    globalThis as unknown as { Capacitor?: unknown }
  ).Capacitor;
  return typeof window !== 'undefined' && !capacitor;
}

export function guardWebSignOut(
  auth: SupabaseClient['auth'],
  isUserSignInPending: () => boolean,
): (() => void) | undefined {
  if (!isPlainBrowser()) return;

  // Armed by a sign-out, cleared only by the next user-initiated sign-in.
  let storageRecoveryBlocked = false;
  // Our own local sign-out re-emits SIGNED_OUT; it must not re-arm anything.
  let localSignOutInFlight = false;

  let active = true;
  const { data: { subscription } } = auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT') {
      if (!localSignOutInFlight) storageRecoveryBlocked = true;
      return;
    }
    if (!storageRecoveryBlocked) return;
    if (event === 'INITIAL_SESSION' || event === 'TOKEN_REFRESHED') return;

    // Only a sign-in the user just made leaves the blocked state.
    if (
      event === 'SIGNED_IN' &&
      isUserSignInPending()
    ) {
      storageRecoveryBlocked = false;
      return;
    }

    if (event === 'SIGNED_IN') {
      // Recovered from storage or from the URL — drop it again, locally.
      localSignOutInFlight = true;
      window.setTimeout(() => {
        if (!active || !storageRecoveryBlocked) {
          localSignOutInFlight = false;
          return;
        }
        void auth.signOut({ scope: 'local' })
          .catch(() => undefined)
          .finally(() => { localSignOutInFlight = false; });
      }, 0);
    }
  });
  return () => {
    active = false;
    subscription.unsubscribe();
  };
}

export const supabase = client as unknown as SupabaseClient;

/** True only when both env vars were present at build time. */
export const supabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

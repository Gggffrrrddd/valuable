import { useState } from "react";
import { CalendarDays, ShieldCheck } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { MIN_AGE_YEARS, ageBandFor } from "@/types";

/**
 * One-time age gate shown right after the first sign-in (and to any older
 * account that predates it). Asks only the year of birth, stores it on the
 * profile and, for under-13 users, blocks the app and deletes the account that
 * signup already created instead of keeping any of their data.
 */
export default function AgeGate() {
  const { session, signOut, saveBirthYear } = useAuth();
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState("");
  const [saving, setSaving] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const parsed = Number(year);
  const valid =
    Number.isInteger(parsed) &&
    parsed >= thisYear - 100 &&
    parsed <= thisYear;

  async function submit() {
    if (!valid || saving) return;
    setError(null);
    if (ageBandFor(parsed) === "under13") {
      // The account already exists when the gate is answered: signup created
      // the auth user and the trigger created a profile. Block the screen, then
      // remove that account. The year of birth is never written.
      setBlocked(true);
      void deleteUnder13Account();
      return;
    }
    setSaving(true);
    const { error: saveError } = await saveBirthYear(parsed);
    setSaving(false);
    if (saveError) setError(saveError);
  }

  /**
   * Removes the account of a user who reported being under 13.
   *
   * 1. Best effort: mark the profile `age_band = 'under13'` first, so even if
   *    the delete call fails the existing daily prune job can still find it.
   * 2. Delete the caller's own account with the same `delete-account` Edge
   *    Function Settings uses. It takes the user from the JWT (never a client
   *    supplied id), removes the user's dream images and deletes the auth
   *    user; the profile and every row keyed to it cascade.
   * 3. Sign out either way, which also drops the local cache, so no stale
   *    session or profile is left behind.
   *
   * Delete failures are logged only: the blocked screen must stay the same and
   * never surface an error the user cannot act on.
   */
  async function deleteUnder13Account() {
    const userId = session?.user.id;
    if (userId) {
      try {
        await supabase
          .from("profiles")
          .update({ age_band: "under13" })
          .eq("id", userId);
      } catch {
        /* best effort: the delete call below is the real cleanup */
      }
    }
    try {
      const { error } = await supabase.functions.invoke("delete-account", {
        body: { confirm: "DELETE" },
      });
      if (error) console.warn("Under-13 account deletion failed:", error);
    } catch (e) {
      console.warn("Under-13 account deletion failed:", e);
    }
    await signOut();
  }

  if (blocked) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#090b0a] px-6">
        <div className="surface max-w-sm w-full p-6 text-center">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-amber-300/25 bg-amber-300/[.07] text-amber-300">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <h2 className="font-display text-lg font-bold text-stone-50">
            You need to be {MIN_AGE_YEARS} or older
          </h2>
          <p className="mt-2 text-sm leading-6 text-stone-400">
            Valuable is not for users under {MIN_AGE_YEARS}. This account cannot
            be used. If you created it by mistake, sign out; write to
            <a
              className="text-lime-300 underline"
              href="mailto:valuablesupport100@gmail.com"
            >
              valuablesupport100@gmail.com
            </a>
            to have it and its data removed.
          </p>
          <button
            type="button"
            onClick={() => void signOut()}
            className="mt-5 w-full rounded-xl border border-slate-800 bg-slate-900 px-4 py-2.5 text-sm font-semibold text-stone-200 transition hover:border-slate-700"
          >
            Sign out
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#090b0a] px-6">
      <div className="surface max-w-sm w-full p-6">
        <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-[#f6e3ba]/25 bg-[#f6e3ba]/[.07] text-[#f6e3ba]">
          <CalendarDays className="h-5 w-5" />
        </div>
        <h2 className="font-display text-lg font-bold text-stone-50">
          When were you born?
        </h2>
        <p className="mt-1.5 text-sm leading-6 text-stone-400">
          We only keep your year of birth, to apply the {MIN_AGE_YEARS}+ age rule.
          It is never shown to anyone.
        </p>
        <label
          htmlFor="birth-year"
          className="mt-5 block text-[11px] font-bold uppercase tracking-[.18em] text-stone-500"
        >
          Year of birth
        </label>
        <input
          id="birth-year"
          type="number"
          inputMode="numeric"
          placeholder="2005"
          value={year}
          min={thisYear - 100}
          max={thisYear}
          onChange={(event) => setYear(event.target.value.slice(0, 4))}
          className="mt-2 w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-2.5 text-center text-lg font-bold tracking-[.2em] text-white focus:border-[#f6e3ba]/60 focus:outline-none"
        />
        {year.length === 4 && !valid && (
          <p className="mt-2 text-xs text-amber-300/80">
            Enter a year between {thisYear - 100} and {thisYear}.
          </p>
        )}
        {error && (
          <p className="mt-2 text-xs text-red-300">{error}</p>
        )}
        <button
          type="button"
          disabled={!valid || saving}
          onClick={submit}
          className="mt-5 w-full rounded-xl bg-[#f6e3ba] px-4 py-2.5 text-sm font-extrabold text-[#11130f] transition disabled:opacity-40"
        >
          {saving ? "Saving…" : "Continue"}
        </button>
        <button
          type="button"
          onClick={() => void signOut()}
          className="mt-3 w-full rounded-xl px-4 py-2 text-xs font-semibold text-stone-500 transition hover:text-stone-300"
        >
          Sign out
        </button>
      </div>
    </div>
  );
}

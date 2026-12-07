/**
 * The optional `focus_sessions.tz` column.
 *
 * The migration that adds it may not be applied yet (the web app can be
 * deployed before the SQL is run). Every read or write that mentions `tz`
 * therefore goes through withOptionalTz: one retry without the column, a
 * warning, and a run-scoped flag so no request keeps retrying a column that
 * this server does not have. A session is never dropped because of it.
 */

/** Postgres undefined_column. */
const PG_UNDEFINED_COLUMN = "42703";
/** PostgREST: column not found in the schema cache. */
const POSTGREST_UNKNOWN_COLUMN = "PGRST204";

interface ErrorLike {
  code?: unknown;
  message?: unknown;
  details?: unknown;
  hint?: unknown;
}

let tzColumnMissing = false;

/** True once a request in this app run proved the column does not exist. */
export function tzColumnUnavailable(): boolean {
  return tzColumnMissing;
}

/** Remember (for this app run only) that the migration is not applied. */
export function rememberTzColumnMissing(): void {
  tzColumnMissing = true;
}

/** Test-only hook: forget the flag. */
export function __resetTzColumnFlagForTests(): void {
  tzColumnMissing = false;
}

function errorText(error: ErrorLike): string {
  return [error.message, error.details, error.hint]
    .filter((part): part is string => typeof part === "string" && part.length > 0)
    .join(" ");
}

function namesTzColumn(error: ErrorLike): boolean {
  return /(^|[^A-Za-z0-9_])tz([^A-Za-z0-9_]|$)/i.test(errorText(error));
}

/**
 * Does this Supabase/Postgres error mean "focus_sessions.tz is missing"?
 *
 * Matched exactly:
 *   42703    undefined_column, e.g. `column focus_sessions.tz does not exist`
 *   PGRST204 unknown column, e.g. `Could not find the 'tz' column of
 *            'focus_sessions' in the schema cache`
 * Both must mention tz, so an unrelated 42703 (another column) stays an error.
 * The message-only patterns cover proxies that rewrite `code`.
 */
export function isMissingTzColumnError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as ErrorLike;
  const code = typeof e.code === "string" ? e.code : "";
  const text = errorText(e);
  if (code === PG_UNDEFINED_COLUMN) {
    return /column .*focus_sessions\.tz .*does not exist/i.test(text) || namesTzColumn(e);
  }
  if (code === POSTGREST_UNKNOWN_COLUMN) {
    return /could not find the ['"]?tz['"]? column/i.test(text) || namesTzColumn(e);
  }
  return (
    /could not find the ['"]?tz['"]? column/i.test(text) ||
    /column .*focus_sessions\.tz .*does not exist/i.test(text)
  );
}

/**
 * Run a query that selects/writes `tz`; if the column is missing, remember it
 * and run the same query once more without `tz`. Any other error is returned
 * untouched, and the caller still decides what to do with it.
 *
 * `R` is the query's own response type (Supabase's builder is a thenable with
 * `data` and `error`), so no cast is needed at the call sites.
 */
export async function withOptionalTz<R extends { error: unknown }>(
  run: (includeTz: boolean) => PromiseLike<R>,
): Promise<R> {
  if (tzColumnMissing) return run(false);
  const first = await run(true);
  if (!first.error || !isMissingTzColumnError(first.error)) return first;
  tzColumnMissing = true;
  console.warn(
    "focus_sessions.tz is not available yet (apply the Supabase migration); " +
      "continuing without the timezone for this app run.",
  );
  return run(false);
}

/** IANA zone for a queued session: drop junk, cap the length the DB checks. */
export function normalizeTz(tz: string | null | undefined): string | null {
  if (typeof tz !== "string") return null;
  const trimmed = tz.trim();
  if (!trimmed || trimmed.length > 64) return null;
  return trimmed;
}

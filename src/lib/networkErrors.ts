/**
 * One place that recognises a network failure. Every user-facing catch calls
 * this first so an offline phone never shows a raw "Failed to fetch", while
 * every other message (wrong code, validation, RLS, rate limits) stays exactly
 * as it was.
 */
export const NETWORK_ERROR_MESSAGE =
  "Low internet connection. Please connect your phone to the internet and try again.";

/** Fetch/WebView failures, Capacitor and Supabase network rejections. */
const NETWORK_TEXT = [
  "low internet connection",
  "failed to fetch",
  "fetch failed",
  "networkerror",
  "network error",
  "network request failed",
  "load failed",
  "failed to send a request",
  "authretryablefetcherror",
  "err_internet_disconnected",
  "err_network_changed",
  "err_name_not_resolved",
  "err_connection",
  "net::err_",
  "timeout",
  "timed out",
  "the internet connection appears to be offline",
  "could not connect to the server",
];

interface ErrorShape {
  message?: unknown;
  code?: unknown;
  name?: unknown;
  status?: unknown;
  details?: unknown;
  error_description?: unknown;
}

function asRecord(value: unknown): ErrorShape | null {
  if (!value || typeof value !== "object") return null;
  return value as ErrorShape;
}

function textOf(value: unknown): string {
  if (typeof value === "string") return value;
  if (value instanceof Error) {
    const extra = asRecord(value);
    return [value.name, value.message, extra?.code].filter(Boolean).join(" ");
  }
  const record = asRecord(value);
  if (!record) return "";
  return [
    record.message,
    record.code,
    record.name,
    record.details,
    record.error_description,
  ]
    .map((part) => (typeof part === "string" ? part : ""))
    .filter(Boolean)
    .join(" ");
}

function codeOf(value: unknown): string {
  const record = asRecord(value);
  return typeof record?.code === "string" ? record.code : "";
}

function statusOf(value: unknown): number | null {
  const record = asRecord(value);
  return typeof record?.status === "number" ? record.status : null;
}

/** Device-reported connectivity, when the platform exposes it. */
export function isDeviceOffline(): boolean {
  try {
    return typeof navigator !== "undefined" && navigator.onLine === false;
  } catch {
    return false;
  }
}

/**
 * True only for a network failure: a fetch/TypeError rejection, a timeout, a
 * Supabase AuthRetryableFetchError, or any failure while the device reports
 * that it is offline. A server verdict (status/code) is never treated as one.
 */
export function isNetworkError(error: unknown): boolean {
  if (error === null || error === undefined) return false;
  const haystack = textOf(error).toLowerCase();
  if (haystack && NETWORK_TEXT.some((pattern) => haystack.includes(pattern))) {
    return true;
  }
  if (error instanceof TypeError) return true;
  if (!haystack) {
    // Aborted fetches can reject with a bare error object.
    if (isDeviceOffline()) return true;
    return false;
  }
  if (isDeviceOffline() && statusOf(error) === null && !codeOf(error)) {
    return true;
  }
  return false;
}

/** The friendly message for a network failure, otherwise null. */
export function networkErrorText(error: unknown): string | null {
  return isNetworkError(error) ? NETWORK_ERROR_MESSAGE : null;
}

/**
 * One calendar-day model for the whole app.
 *
 * A session belongs to the local day the user actually studied on: 00:30 in
 * India is the 7th there even though UTC is still on the 6th. Sessions store
 * the IANA zone they were recorded in, so anything that groups sessions by day
 * (Stats, Compete, reminders) asks this module instead of slicing a UTC ISO
 * string. Instants themselves (timestamptz, always UTC on the server) are never
 * rewritten.
 */

const DAY_MS = 86_400_000;

export interface DayParts {
  year: number;
  month: number;
  day: number;
}

let cachedDeviceTz: string | null = null;
const formatterCache = new Map<string, Intl.DateTimeFormat>();

/** True when the runtime accepts this IANA zone name. */
export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** The device's IANA zone, cached for the app run ("UTC" if unknown). */
export function deviceTimeZone(): string {
  if (cachedDeviceTz) return cachedDeviceTz;
  let tz = "";
  try {
    tz = new Intl.DateTimeFormat().resolvedOptions().timeZone || "";
  } catch {
    tz = "";
  }
  cachedDeviceTz = tz && isValidTimeZone(tz) ? tz : "UTC";
  return cachedDeviceTz;
}

/** A known zone, or the device zone when tz is missing/invalid. */
export function resolveTimeZone(tz?: string | null): string {
  const candidate = typeof tz === "string" ? tz.trim() : "";
  if (candidate && isValidTimeZone(candidate)) return candidate;
  return deviceTimeZone();
}

function formatter(tz: string): Intl.DateTimeFormat {
  const cached = formatterCache.get(tz);
  if (cached) return cached;
  const created = new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  formatterCache.set(tz, created);
  return created;
}

function toDate(value: string | number | Date): Date | null {
  const date =
    value instanceof Date
      ? new Date(value.getTime())
      : typeof value === "number"
        ? new Date(value)
        : new Date(Date.parse(value));
  return Number.isFinite(date.getTime()) ? date : null;
}

function partsOf(date: Date, tz: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const part of formatter(tz).formatToParts(date)) {
    if (part.type === "year" || part.type === "month" || part.type === "day" || part.type === "hour" || part.type === "minute" || part.type === "second") {
      out[part.type] = Number(part.value);
    }
  }
  return out;
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/**
 * `YYYY-MM-DD` for that instant in `tz` (device zone by default). An invalid
 * zone falls back to the device zone, an unparseable value returns "".
 */
export function dayKey(value: string | number | Date, tz?: string | null): string {
  const date = toDate(value);
  if (!date) return "";
  const zone = resolveTimeZone(tz);
  try {
    const p = partsOf(date, zone);
    if (!p.year || !p.month || !p.day) return "";
    return `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
  } catch {
    const p = partsOf(date, deviceTimeZone());
    return `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
  }
}

/** Hour (0-23) of that instant in `tz`, for the time-of-day buckets. */
export function hourOfDay(value: string | number | Date, tz?: string | null): number {
  const date = toDate(value);
  if (!date) return 0;
  const zone = resolveTimeZone(tz);
  try {
    const p = partsOf(date, zone);
    const hour = Number.isFinite(p.hour) ? p.hour : 0;
    return hour === 24 ? 0 : hour;
  } catch {
    return date.getHours();
  }
}

/** Minutes since local midnight (hour * 60 + minute) in `tz`. */
export function minutesOfDay(value: string | number | Date, tz?: string | null): number {
  const date = toDate(value);
  if (!date) return 0;
  try {
    const p = partsOf(date, resolveTimeZone(tz));
    const hour = Number.isFinite(p.hour) ? (p.hour === 24 ? 0 : p.hour) : 0;
    const minute = Number.isFinite(p.minute) ? p.minute : 0;
    return hour * 60 + minute;
  } catch {
    return date.getHours() * 60 + date.getMinutes();
  }
}

/** Today's `YYYY-MM-DD` in `tz` (device zone by default). */
export function todayDayKey(tz?: string | null, now: Date | number = Date.now()): string {
  return dayKey(now, tz);
}

/** Parse a `YYYY-MM-DD` key as a pure calendar date (no zone attached). */
export function parseDayKey(key: string): DayParts | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, month, day };
}

/**
 * Move a calendar key by whole days. Built on UTC calendar dates, so a DST
 * change can never add or drop an hour, and the date line is never crossed by
 * adding 24h to an instant.
 */
export function addCalendarDays(key: string, days: number): string {
  const parts = parseDayKey(key);
  if (!parts) return key;
  const shifted = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days));
  return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}`;
}

/** Whole days from one calendar key to another (positive when `to` is later). */
export function calendarDaysBetween(from: string, to: string): number {
  const a = parseDayKey(from);
  const b = parseDayKey(to);
  if (!a || !b) return Number.NaN;
  const fromMs = Date.UTC(a.year, a.month - 1, a.day);
  const toMs = Date.UTC(b.year, b.month - 1, b.day);
  return Math.round((toMs - fromMs) / DAY_MS);
}

/** ISO instant for local midnight of a calendar key — for query windows only. */
export function startOfDayISO(key: string): string {
  const parts = parseDayKey(key);
  if (!parts) return new Date(0).toISOString();
  const local = new Date(parts.year, parts.month - 1, parts.day, 0, 0, 0, 0);
  return local.toISOString();
}

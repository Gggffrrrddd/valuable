/*
 * Tester board data endpoint — NOT part of the app.
 *
 * This file lives outside src/ and public/, so Vite never bundles it and the
 * Capacitor webDir (dist) never contains it. Only Vercel runs it, as a
 * serverless function, so the Supabase service-role key stays server-side.
 *
 * Data source: public.focus_sessions
 *   user_id (uuid), started_at (timestamptz), duration_seconds (integer)
 * A day's focus minutes are the sum of duration_seconds for rows whose
 * started_at falls on that IST (Asia/Kolkata) calendar day — the same
 * started-at bucketing the app's Stats and Compete maths use.
 *
 * Security: TESTER_BOARD_PASSCODE is compared in constant time from the
 * x-tester-passcode header. TESTER_EMAILS and the service-role key are read
 * from server env only and never returned in an error.
 */

import { createHash, timingSafeEqual } from 'node:crypto';

export const IST_TIME_ZONE = 'Asia/Kolkata';
const DEFAULT_DAYS = 14;
const MAX_DAYS = 62;
const MAX_PAGES = 50;
const PAGE_SIZE = 1000;
const ID_CHUNK = 40;
const FETCH_TIMEOUT_MS = 15000;

const DATE_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function pad2(value) {
  return String(value).padStart(2, '0');
}

export function normalizeEmail(value) {
  return String(value == null ? '' : value).trim().toLowerCase();
}

/** `YYYY-MM-DD` for an instant in IST (fixed UTC+05:30, no DST). */
export function istDayKey(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: IST_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const out = {};
  for (const part of parts) {
    if (part.type === 'year' || part.type === 'month' || part.type === 'day') {
      out[part.type] = part.value;
    }
  }
  if (!out.year || !out.month || !out.day) return '';
  return `${out.year}-${out.month}-${out.day}`;
}

export function isValidDayKey(key) {
  const match = DATE_KEY_RE.exec(String(key || ''));
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

/** Move a calendar key by whole days (UTC calendar, never 24h arithmetic). */
export function addDaysKey(key, days) {
  const match = DATE_KEY_RE.exec(String(key || ''));
  if (!match) return key;
  const shifted = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + days),
  );
  return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(
    shifted.getUTCDate(),
  )}`;
}

export function todayIstKey(now = new Date()) {
  return istDayKey(now);
}

/** The UTC instant of IST midnight for a calendar key (query window only). */
export function startOfIstDayIso(key) {
  if (!isValidDayKey(key)) return new Date(0).toISOString();
  return new Date(`${key}T00:00:00+05:30`).toISOString();
}

/** UTC bounds [start, end) of an IST calendar day, for tests/debugging. */
export function istDayBounds(key) {
  return {
    start: startOfIstDayIso(key),
    end: startOfIstDayIso(addDaysKey(key, 1)),
  };
}

/**
 * Constant-time string compare. Both inputs are hashed to a fixed 32 bytes
 * first, so neither the length nor an early mismatch is observable.
 */
export function safeEqual(a, b) {
  const left = createHash('sha256').update(String(a == null ? '' : a)).digest();
  const right = createHash('sha256').update(String(b == null ? '' : b)).digest();
  return timingSafeEqual(left, right);
}

/**
 * The calendar window. Defaults to the last 14 days ending today (IST); an
 * explicit start date extends the window backwards. A future/invalid start
 * falls back to the default, and a very old start is clamped so today is
 * always the last column and the table stays readable.
 */
export function buildDayWindow(startDate, todayKey) {
  const today = isValidDayKey(todayKey) ? todayKey : todayIstKey();
  let start = isValidDayKey(startDate) ? startDate : addDaysKey(today, -(DEFAULT_DAYS - 1));
  if (start > today) start = addDaysKey(today, -(DEFAULT_DAYS - 1));
  let days = [];
  let cursor = start;
  while (cursor <= today) {
    days.push(cursor);
    cursor = addDaysKey(cursor, 1);
  }
  if (days.length > MAX_DAYS) {
    days = days.slice(days.length - MAX_DAYS);
    start = days[0];
  }
  if (days.length === 0) {
    days = [today];
    start = today;
  }
  return { startDate: start, endDate: today, days };
}

/**
 * Pure board maths: emails in, dated minute totals out. Only ids that matched
 * an auth user contribute; everyone else stays "not signed up".
 */
export function buildBoard({ emails, usersByEmail, sessions, days, todayKey }) {
  const rows = [];
  for (const raw of emails) {
    const email = String(raw || '').trim();
    if (!email) continue;
    const userId = usersByEmail.get(normalizeEmail(email)) || null;
    rows.push({ email, userId, secondsByDay: new Map(), days: {} });
  }

  const rowsById = new Map();
  for (const row of rows) {
    if (!row.userId) continue;
    const list = rowsById.get(row.userId);
    if (list) list.push(row);
    else rowsById.set(row.userId, [row]);
  }

  const window = new Set(days);
  for (const session of sessions || []) {
    if (!session || !session.user_id) continue;
    const targets = rowsById.get(session.user_id);
    if (!targets) continue;
    const day = istDayKey(session.started_at);
    if (!day || !window.has(day)) continue;
    const seconds = Math.max(0, Number(session.duration_seconds) || 0);
    if (!seconds) continue;
    for (const row of targets) {
      row.secondsByDay.set(day, (row.secondsByDay.get(day) || 0) + seconds);
    }
  }

  const outRows = rows.map((row) => {
    const signedUp = Boolean(row.userId);
    const dayCells = {};
    let fiveDays = 0;
    let tenDays = 0;
    for (const day of days) {
      const seconds = signedUp ? row.secondsByDay.get(day) || 0 : 0;
      // Integer-second thresholds: no float drift at exactly 5 or 10 min.
      const five = seconds >= 300;
      const ten = seconds >= 600;
      if (five) fiveDays += 1;
      if (ten) tenDays += 1;
      dayCells[day] = {
        minutes: Math.round((seconds / 60) * 10) / 10,
        five,
        ten,
      };
    }
    return {
      email: row.email,
      signedUp,
      days: signedUp ? dayCells : {},
      totals: { fiveDays, tenDays },
    };
  });

  const signedUpRows = outRows.filter((row) => row.signedUp);
  const today = todayKey;
  const todayFive = signedUpRows.filter((row) => row.days[today] && row.days[today].five).length;
  const todayTen = signedUpRows.filter((row) => row.days[today] && row.days[today].ten).length;

  return {
    rows: outRows,
    summary: {
      testers: outRows.length,
      signedUp: signedUpRows.length,
      notSignedUp: outRows.length - signedUpRows.length,
      today: { five: todayFive, ten: todayTen },
      fiveDays: {
        atLeast1: signedUpRows.filter((row) => row.totals.fiveDays >= 1).length,
        atLeast7: signedUpRows.filter((row) => row.totals.fiveDays >= 7).length,
      },
      tenDays: {
        atLeast1: signedUpRows.filter((row) => row.totals.tenDays >= 1).length,
        atLeast7: signedUpRows.filter((row) => row.totals.tenDays >= 7).length,
      },
    },
  };
}

export function parseTesterEmails(raw) {
  const seen = new Set();
  const out = [];
  for (const part of String(raw || '').split(',')) {
    const email = part.trim();
    if (!email) continue;
    const key = normalizeEmail(email);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(email);
  }
  return out;
}

async function fetchJson(url, options) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    if (!response.ok) throw new Error(`upstream_${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

async function listAuthUsers(baseUrl, key) {
  const byEmail = new Map();
  for (let page = 1; page <= 20; page += 1) {
    const url = `${baseUrl}/auth/v1/admin/users?page=${page}&per_page=1000`;
    const payload = await fetchJson(url, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
    });
    const users = Array.isArray(payload) ? payload : payload && Array.isArray(payload.users) ? payload.users : [];
    for (const user of users) {
      if (!user || !user.email) continue;
      byEmail.set(normalizeEmail(user.email), user.id);
    }
    if (users.length < 1000) break;
  }
  return byEmail;
}

async function fetchSessions(baseUrl, key, userIds, fromIso) {
  const rows = [];
  for (let offset = 0, page = 0; page < MAX_PAGES; offset += PAGE_SIZE) {
    const params = new URLSearchParams({
      select: 'user_id,started_at,duration_seconds',
      user_id: `in.(${userIds.join(',')})`,
      started_at: `gte.${fromIso}`,
      order: 'started_at.asc,id.asc',
      limit: String(PAGE_SIZE),
      offset: String(offset),
    });
    const data = await fetchJson(`${baseUrl}/rest/v1/focus_sessions?${params.toString()}`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
    });
    const pageRows = Array.isArray(data) ? data : [];
    rows.push(...pageRows);
    page += 1;
    if (pageRows.length < PAGE_SIZE) break;
  }
  return rows;
}

function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.end(JSON.stringify(body));
}

export default async function handler(req, res) {
  if (!req || req.method !== 'GET') {
    sendJson(res, 405, { error: 'method_not_allowed' });
    return;
  }

  const expected = process.env.TESTER_BOARD_PASSCODE || '';
  const headers = req.headers || {};
  const provided = headers['x-tester-passcode'] || headers['X-Tester-Passcode'] || '';

  if (!expected) {
    sendJson(res, 500, { error: 'not_configured' });
    return;
  }
  if (typeof provided !== 'string' || !provided || !safeEqual(provided, expected)) {
    sendJson(res, 401, { error: 'unauthorized' });
    return;
  }

  const emails = parseTesterEmails(process.env.TESTER_EMAILS);
  const baseUrl = String(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '')
    .trim()
    .replace(/\/+$/, '');
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

  if (!emails.length || !baseUrl || !serviceKey) {
    sendJson(res, 500, { error: 'not_configured' });
    return;
  }

  const todayKey = todayIstKey();
  const { startDate, endDate, days } = buildDayWindow(
    process.env.TESTER_BOARD_START_DATE,
    todayKey,
  );

  try {
    const usersByEmail = await listAuthUsers(baseUrl, serviceKey);
    const wantedIds = [];
    for (const email of emails) {
      const id = usersByEmail.get(normalizeEmail(email));
      if (id && !wantedIds.includes(id)) wantedIds.push(id);
    }

    let sessions = [];
    if (wantedIds.length > 0) {
      const fromIso = startOfIstDayIso(startDate);
      for (let i = 0; i < wantedIds.length; i += ID_CHUNK) {
        const chunk = wantedIds.slice(i, i + ID_CHUNK);
        sessions = sessions.concat(await fetchSessions(baseUrl, serviceKey, chunk, fromIso));
      }
    }

    const board = buildBoard({ emails, usersByEmail, sessions, days, todayKey });
    sendJson(res, 200, {
      generatedAt: new Date().toISOString(),
      timezone: IST_TIME_ZONE,
      startDate,
      endDate,
      days: days.map((key) => ({ key, isToday: key === endDate })),
      ...board,
    });
  } catch {
    // No upstream body, URL or key material is logged or returned.
    sendJson(res, 502, { error: 'upstream_error' });
  }
}

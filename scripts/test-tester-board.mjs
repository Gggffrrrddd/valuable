/*
 * Code-level checks for the tester board (no network, no real credentials).
 *
 * Run: node scripts/test-tester-board.mjs
 *
 * Covers the pieces that are easy to get wrong: the IST day boundary, the
 * 5/10 minute thresholds, "not signed up" rows, the day window, constant-time
 * passcode compare, and the endpoint's 401 / 405 / 500 responses.
 */

import assert from 'node:assert/strict';

import handler, {
  IST_TIME_ZONE,
  addDaysKey,
  buildBoard,
  buildDayWindow,
  istDayBounds,
  istDayKey,
  normalizeEmail,
  parseTesterEmails,
  safeEqual,
  startOfIstDayIso,
} from '../api/tester-progress.js';
import pageRoute from '../api/tester-board.js';

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  process.stdout.write(`ok ${passed} - ${name}\n`);
}

function fakeRes() {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(key, value) {
      this.headers[String(key).toLowerCase()] = value;
    },
    end(body) {
      this.body = body == null ? '' : String(body);
    },
  };
}

function bodyOf(res) {
  try {
    return JSON.parse(res.body);
  } catch {
    return null;
  }
}

/* ---------------------------------------------------------------- day keys */

check('IST day flips at 18:30 UTC, not at 00:00 UTC', () => {
  assert.equal(istDayKey('2026-12-09T18:29:59.999Z'), '2026-12-09');
  assert.equal(istDayKey('2026-12-09T18:30:00.000Z'), '2026-12-10');
  // 00:30 IST is still the previous UTC day.
  assert.equal(istDayKey('2026-12-09T19:00:00.000Z'), '2026-12-10');
  assert.equal(istDayKey('2026-12-10T00:10:00.000Z'), '2026-12-10');
});

check('IST day bounds map to the right UTC instants', () => {
  const bounds = istDayBounds('2026-12-10');
  assert.equal(bounds.start, '2026-12-09T18:30:00.000Z');
  assert.equal(bounds.end, '2026-12-10T18:30:00.000Z');
  assert.equal(startOfIstDayIso('2026-12-10'), bounds.start);
  assert.equal(IST_TIME_ZONE, 'Asia/Kolkata');
});

check('calendar day arithmetic survives month/year edges', () => {
  assert.equal(addDaysKey('2026-12-31', 1), '2027-01-01');
  assert.equal(addDaysKey('2026-03-01', -1), '2026-02-28');
  assert.equal(addDaysKey('2026-01-01', -1), '2025-12-31');
});

/* -------------------------------------------------------------- thresholds */

function oneRowBoard(sessions, { days, todayKey = days[days.length - 1] }) {
  return buildBoard({
    emails: ['a@example.com'],
    usersByEmail: new Map([['a@example.com', 'user-1']]),
    sessions,
    days,
    todayKey,
  });
}

const DAYS = ['2026-12-08', '2026-12-09', '2026-12-10'];

check('5 min and 10 min thresholds use recorded seconds, not rounded minutes', () => {
  const board = oneRowBoard(
    [
      { user_id: 'user-1', started_at: '2026-12-09T04:00:00.000Z', duration_seconds: 299 },
      { user_id: 'user-1', started_at: '2026-12-10T04:00:00.000Z', duration_seconds: 300 },
    ],
    { days: DAYS },
  );
  const row = board.rows[0];
  assert.equal(row.days['2026-12-09'].five, false);
  assert.equal(row.days['2026-12-09'].ten, false);
  assert.equal(row.days['2026-12-10'].five, true);
  assert.equal(row.days['2026-12-10'].ten, false);
  assert.equal(row.totals.fiveDays, 1);
  assert.equal(row.totals.tenDays, 0);
});

check('the same day can pass 10 min only after summing sessions', () => {
  const board = oneRowBoard(
    [
      { user_id: 'user-1', started_at: '2026-12-10T04:00:00.000Z', duration_seconds: 240 },
      { user_id: 'user-1', started_at: '2026-12-10T12:00:00.000Z', duration_seconds: 360 },
      // Started 00:30 IST on the 11th -> belongs to the 11th, outside this window.
      { user_id: 'user-1', started_at: '2026-12-10T19:00:00.000Z', duration_seconds: 900 },
    ],
    { days: DAYS },
  );
  const row = board.rows[0];
  assert.equal(row.days['2026-12-10'].minutes, 10);
  assert.equal(row.days['2026-12-10'].ten, true);
  assert.equal(row.totals.fiveDays, 1);
  assert.equal(row.totals.tenDays, 1);
});

check('sessions are bucketed by start day, even when they run past midnight', () => {
  const board = oneRowBoard(
    // 23:50 IST on the 9th, 20 minutes long: counted on the 9th only.
    [{ user_id: 'user-1', started_at: '2026-12-09T18:20:00.000Z', duration_seconds: 1200 }],
    { days: DAYS },
  );
  const row = board.rows[0];
  assert.equal(row.days['2026-12-09'].minutes, 20);
  assert.equal(row.days['2026-12-10'].minutes, 0);
  assert.equal(row.days['2026-12-09'].ten, true);
});

/* ------------------------------------------------------------ sign-up rows */

check('email missing from auth users -> whole row is "not signed up"', () => {
  const board = buildBoard({
    emails: ['known@example.com', 'missing@example.com'],
    usersByEmail: new Map([['known@example.com', 'user-1']]),
    sessions: [
      { user_id: 'user-1', started_at: '2026-12-10T04:00:00.000Z', duration_seconds: 600 },
      { user_id: 'ghost-id', started_at: '2026-12-10T04:00:00.000Z', duration_seconds: 600 },
    ],
    days: DAYS,
    todayKey: '2026-12-10',
  });
  assert.equal(board.rows.length, 2);
  assert.equal(board.rows[0].signedUp, true);
  assert.equal(board.rows[1].signedUp, false);
  assert.deepEqual(board.rows[1].days, {});
  assert.deepEqual(board.rows[1].totals, { fiveDays: 0, tenDays: 0 });
  assert.equal(board.summary.signedUp, 1);
  assert.equal(board.summary.notSignedUp, 1);
});

check('email matching is case-insensitive and trimmed', () => {
  const board = buildBoard({
    emails: ['  Known@Example.COM '],
    usersByEmail: new Map([['known@example.com', 'user-1']]),
    sessions: [{ user_id: 'user-1', started_at: '2026-12-10T04:00:00.000Z', duration_seconds: 600 }],
    days: DAYS,
    todayKey: '2026-12-10',
  });
  assert.equal(board.rows[0].signedUp, true);
  assert.equal(board.rows[0].email, 'Known@Example.COM');
  assert.equal(board.rows[0].days['2026-12-10'].ten, true);
  assert.equal(normalizeEmail('  A@B.CO  '), 'a@b.co');
});

check('duplicate tester emails are dropped, blanks ignored', () => {
  assert.deepEqual(parseTesterEmails('a@b.co, A@B.CO ,, c@d.co,'), ['a@b.co', 'c@d.co']);
  assert.deepEqual(parseTesterEmails(undefined), []);
});

/* -------------------------------------------------------------- summaries */

check('today counts and per-row day totals are correct', () => {
  const board = buildBoard({
    emails: ['one@x.co', 'two@x.co', 'out@x.co'],
    usersByEmail: new Map([
      ['one@x.co', 'u1'],
      ['two@x.co', 'u2'],
    ]),
    sessions: [
      { user_id: 'u1', started_at: '2026-12-10T04:00:00.000Z', duration_seconds: 600 },
      { user_id: 'u1', started_at: '2026-12-09T04:00:00.000Z', duration_seconds: 300 },
      { user_id: 'u2', started_at: '2026-12-10T04:00:00.000Z', duration_seconds: 320 },
    ],
    days: DAYS,
    todayKey: '2026-12-10',
  });
  assert.equal(board.summary.today.five, 2);
  assert.equal(board.summary.today.ten, 1);
  assert.equal(board.rows[0].totals.fiveDays, 2);
  assert.equal(board.rows[0].totals.tenDays, 1);
  assert.equal(board.rows[1].totals.fiveDays, 1);
  assert.equal(board.rows[1].totals.tenDays, 0);
  assert.equal(board.summary.fiveDays.atLeast1, 2);
  assert.equal(board.summary.tenDays.atLeast1, 1);
  assert.equal(board.summary.tenDays.atLeast7, 0);
});

check('sessions outside the window and zero/negative durations are ignored', () => {
  const board = oneRowBoard(
    [
      { user_id: 'user-1', started_at: '2026-12-01T04:00:00.000Z', duration_seconds: 3600 },
      { user_id: 'user-1', started_at: '2026-12-10T04:00:00.000Z', duration_seconds: 0 },
      { user_id: 'user-1', started_at: '2026-12-10T05:00:00.000Z', duration_seconds: -120 },
      { user_id: null, started_at: '2026-12-10T05:00:00.000Z', duration_seconds: 600 },
    ],
    { days: DAYS },
  );
  assert.equal(board.rows[0].totals.fiveDays, 0);
  assert.equal(board.rows[0].totals.tenDays, 0);
  assert.equal(board.summary.signedUp, 1);
});

/* ----------------------------------------------------------- day window */

check('default window is the last 14 IST days including today', () => {
  const { days, startDate, endDate } = buildDayWindow(undefined, '2026-12-10');
  assert.equal(days.length, 14);
  assert.equal(endDate, '2026-12-10');
  assert.equal(startDate, '2026-11-27');
  assert.equal(days[13], '2026-12-10');
  assert.equal(days[0], '2026-11-27');
});

check('configured start date and bad start dates behave', () => {
  const explicit = buildDayWindow('2026-12-01', '2026-12-10');
  assert.equal(explicit.days.length, 10);
  assert.equal(explicit.startDate, '2026-12-01');

  const future = buildDayWindow('2027-01-01', '2026-12-10');
  assert.equal(future.endDate, '2026-12-10');
  assert.equal(future.startDate, '2026-11-27');

  const invalid = buildDayWindow('not-a-date', '2026-12-10');
  assert.equal(invalid.startDate, '2026-11-27');

  const clamped = buildDayWindow('2026-10-01', '2026-12-10');
  assert.ok(clamped.days.length <= 62);
  assert.equal(clamped.endDate, '2026-12-10');
});

/* ----------------------------------------------------------- passcode */

check('constant-time compare accepts only an exact passcode', () => {
  assert.equal(safeEqual('abc', 'abc'), true);
  assert.equal(safeEqual('abc', 'abd'), false);
  assert.equal(safeEqual('abc', 'abcd'), false);
  assert.equal(safeEqual('', 'abc'), false);
  assert.equal(safeEqual(undefined, undefined), true);
});

/* ------------------------------------------------------------ endpoint */

check('wrong passcode -> 401, no data, no-store', () => {
  const before = process.env.TESTER_BOARD_PASSCODE;
  process.env.TESTER_BOARD_PASSCODE = 'correct-horse';
  try {
    const res = fakeRes();
    handler({ method: 'GET', headers: { 'x-tester-passcode': 'wrong' } }, res);
    const body = bodyOf(res);
    assert.equal(res.statusCode, 401);
    assert.equal(body.error, 'unauthorized');
    assert.equal(body.rows, undefined);
    assert.equal(body.emails, undefined);
    assert.match(String(res.headers['cache-control']), /no-store/);
    assert.match(String(res.headers['x-robots-tag']), /noindex/);
  } finally {
    if (before === undefined) delete process.env.TESTER_BOARD_PASSCODE;
    else process.env.TESTER_BOARD_PASSCODE = before;
  }
});

check('missing passcode header -> 401', () => {
  const before = process.env.TESTER_BOARD_PASSCODE;
  process.env.TESTER_BOARD_PASSCODE = 'correct-horse';
  try {
    const res = fakeRes();
    handler({ method: 'GET', headers: {} }, res);
    assert.equal(res.statusCode, 401);
  } finally {
    if (before === undefined) delete process.env.TESTER_BOARD_PASSCODE;
    else process.env.TESTER_BOARD_PASSCODE = before;
  }
});

check('POST -> 405 and unconfigured server -> 500', () => {
  const post = fakeRes();
  handler({ method: 'POST', headers: { 'x-tester-passcode': 'x' } }, post);
  assert.equal(post.statusCode, 405);

  const before = process.env.TESTER_BOARD_PASSCODE;
  delete process.env.TESTER_BOARD_PASSCODE;
  try {
    const res = fakeRes();
    handler({ method: 'GET', headers: { 'x-tester-passcode': 'anything' } }, res);
    assert.equal(res.statusCode, 500);
  } finally {
    if (before !== undefined) process.env.TESTER_BOARD_PASSCODE = before;
  }
});

check('page route renders HTML with noindex and no data', () => {
  const res = fakeRes();
  pageRoute({ method: 'GET', headers: {} }, res);
  assert.equal(res.statusCode, 200);
  assert.match(String(res.headers['content-type']), /text\/html/);
  assert.match(String(res.headers['x-robots-tag']), /noindex/);
  assert.match(String(res.headers['cache-control']), /no-store/);
  assert.match(res.body, /<meta name="robots" content="noindex/);
  assert.match(res.body, /\/api\/tester-progress/);
  // No Supabase key, URL or service-role names in the shipped HTML.
  assert.ok(!/service_role|SUPABASE_SERVICE_ROLE_KEY|TESTER_EMAILS|TESTER_BOARD_PASSCODE/i.test(res.body));
});

process.stdout.write(`\nall ${passed} checks passed\n`);

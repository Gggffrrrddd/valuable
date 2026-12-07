import { supabase } from "./supabase";
import { readUserCache, writeUserCache } from "./offlineCache";
import { readQueuedSessions } from "./sessionQueue";
import {
  addCalendarDays,
  calendarDaysBetween,
  dayKey,
  hourOfDay,
  startOfDayISO,
  todayDayKey,
} from "./localDay";
import { withOptionalTz } from "./sessionTz";
import type { FocusSession } from "../types";

export interface Stats {
  todayMinutes: number;
  weekMinutes: number;
  lastWeekMinutes: number;
  monthMinutes: number;
  lastMonthMinutes: number;
  totalMinutes: number;

  currentStreak: number;
  longestStreak: number;

  sessionsCompleted: number;
  sessionsTotal: number;

  last30Days: { date: string; minutes: number }[];
  last90Days: { date: string; minutes: number }[];

  subjects: { name: string; minutes: number; percentage: number }[];
  archivedSubjects: { name: string; minutes: number; percentage: number }[];
  timeOfDay: {
    morning: number;
    afternoon: number;
    evening: number;
    night: number;
    peak: string;
  };

  writtenInsight: string;
  milestones: {
    id: string;
    title: string;
    description: string;
    unlocked: boolean;
    icon: string;
  }[];
}

/**
 * The columns the Stats maths needs. Also the exact shape cached for offline
 * viewing, so the cached path and the online path share one computation.
 */
export type StatsSession = Pick<
  FocusSession,
  "id" | "started_at" | "duration_seconds" | "completed_fully" | "subject_tag" | "tz"
>;

/**
 * Compact cached row: [id, started_at, seconds, completed, subject_tag, tz?].
 * The zone is an optional trailing element, so snapshots cached before it
 * existed still read (undefined -> device zone) instead of being thrown away.
 */
type CachedStatsRow = [
  string,
  string,
  number,
  boolean,
  string | null,
  string?,
];

interface CachedStatsSnapshot {
  rows: CachedStatsRow[];
  /** Names of subjects archived at fetch time (the chart hides them). */
  archived: string[];
  /** Whether a Compete goal had already been completed at fetch time. */
  goal: boolean;
}

const STATS_CACHE_NAME = "stats";

function cacheStatsSnapshot(
  userId: string,
  sessions: StatsSession[],
  archivedSubjectNames: Set<string>,
  hasCompletedGoal: boolean,
): void {
  if (!userId) return;
  const rows: CachedStatsRow[] = sessions.map((s) => {
    const row: CachedStatsRow = [
      String(s.id),
      String(s.started_at),
      Number(s.duration_seconds) || 0,
      Boolean(s.completed_fully),
      s.subject_tag ?? null,
    ];
    // Only when known: an older/none zone keeps the five-element shape.
    if (s.tz) row.push(s.tz);
    return row;
  });
  const snapshot: CachedStatsSnapshot = {
    rows,
    archived: Array.from(archivedSubjectNames),
    goal: hasCompletedGoal,
  };
  writeUserCache(userId, STATS_CACHE_NAME, snapshot);
}

/**
 * Rebuild Stats from the last successful load, with this user's still-pending
 * queued sessions merged in so a session finished offline shows immediately.
 *
 * Rows are de-duplicated by session id — queue entries carry the same uuid as
 * the Supabase row — so nothing is ever counted twice, before or after the
 * queue flushes. The queue is only read here, never written.
 */
export function readOfflineStats(userId: string): Stats | null {
  if (!userId) return null;
  const snapshot = readUserCache<CachedStatsSnapshot>(userId, STATS_CACHE_NAME);
  if (!snapshot || !Array.isArray(snapshot.rows)) return null;

  const sessions: StatsSession[] = [];
  const seen = new Set<string>();

  for (const row of snapshot.rows) {
    if (!Array.isArray(row) || row.length < 5) continue;
    const id = typeof row[0] === "string" ? row[0] : "";
    const startedAt = typeof row[1] === "string" ? row[1] : "";
    if (!id || !startedAt) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    sessions.push({
      id,
      started_at: startedAt,
      duration_seconds: typeof row[2] === "number" ? row[2] : 0,
      completed_fully: Boolean(row[3]),
      subject_tag: typeof row[4] === "string" ? row[4] : null,
      // Old caches have no sixth element: fall back to the device zone.
      tz: typeof row[5] === "string" && row[5] ? row[5] : null,
    });
  }

  for (const queued of readQueuedSessions(userId)) {
    // Only sessions that will actually reach Supabase, so the offline numbers
    // match the ones that come back after the next sync.
    if (queued.failed) continue;
    if (seen.has(queued.id)) continue;
    seen.add(queued.id);
    sessions.push({
      id: queued.id,
      started_at: queued.startedAt,
      duration_seconds: queued.durationSeconds,
      completed_fully: queued.completedFully,
      subject_tag: queued.subjectTag,
      tz: queued.tz ?? null,
    });
  }

  if (sessions.length === 0) return null;
  return computeStats(
    sessions,
    new Set(snapshot.archived ?? []),
    Boolean(snapshot.goal),
  );
}

/** Columns the Stats maths reads; `tz` is optional and retried without. */
const SESSION_COLUMNS =
  "id, started_at, duration_seconds, completed_fully, subject_tag";

export async function fetchStats(userId: string): Promise<Stats> {
  // Fetch ALL sessions for this user to compute accurate all-time stats, streaks, etc.
  // In a massive production app, we'd paginate or use RPC, but this is fine for now.
  // The timezone column is optional: if the migration has not been run, the
  // same select runs once more without it instead of breaking the screen.
  const { data, error } = await withOptionalTz((includeTz) =>
    supabase
      .from("focus_sessions")
      .select(includeTz ? SESSION_COLUMNS + ", tz" : SESSION_COLUMNS)
      .eq("user_id", userId)
      .order("started_at", { ascending: false }),
  );

  if (error) throw error;

  const archivedSubjectNames = new Set<string>();
  try {
    const { data: subjectRows, error: subjectError } = await supabase
      .from("user_subjects")
      .select("name, archived_at")
      .eq("user_id", userId)
      .not("archived_at", "is", null);
    if (!subjectError) {
      for (const row of subjectRows ?? []) {
        const name = String(row.name ?? "")
          .trim()
          .toLowerCase();
        if (name) archivedSubjectNames.add(name);
      }
    }
  } catch {
    /* migration missing — archived subjects simply stay in the active list */
  }

  let hasCompletedGoal = false;
  try {
    const { count, error: goalError } = await supabase
      .from("compete_goals")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .not("completed_at", "is", null);
    if (!goalError) hasCompletedGoal = (count ?? 0) > 0;
  } catch {
    /* completion migration missing — badge simply stays locked */
  }

  const sessions = (data || []) as unknown as StatsSession[];

  cacheStatsSnapshot(userId, sessions, archivedSubjectNames, hasCompletedGoal);
  return computeStats(sessions, archivedSubjectNames, hasCompletedGoal);
}

/**
 * The Stats maths, kept pure so the online fetch and the offline cache both
 * run the exact same code over the exact same row shape.
 */
export function computeStats(
  sessions: StatsSession[],
  archivedSubjectNames: Set<string>,
  hasCompletedGoal: boolean,
): Stats {
  const now = new Date();
  // "Today" and the streak walk follow the device's calendar day.
  const today = todayDayKey();

  let todayMinutes = 0;
  let totalMinutes = 0;
  let weekMinutes = 0;
  let lastWeekMinutes = 0;
  let monthMinutes = 0;
  let lastMonthMinutes = 0;

  let sessionsCompleted = 0;
  const sessionsTotal = sessions.length;

  const dayMap = new Map<string, number>();
  const subjectMap = new Map<string, number>();

  let morning = 0; // 6 AM - 12 PM
  let afternoon = 0; // 12 PM - 5 PM
  let evening = 0; // 5 PM - 10 PM
  let night = 0; // 10 PM - 6 AM

  // Calculate cutoffs for comparisons
  const startOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  );

  const startOfWeek = new Date(startOfToday);
  startOfWeek.setDate(startOfWeek.getDate() - startOfWeek.getDay()); // Sunday as start

  const startOfLastWeek = new Date(startOfWeek);
  startOfLastWeek.setDate(startOfLastWeek.getDate() - 7);

  const startOfMonth = new Date(startOfToday);
  startOfMonth.setDate(startOfMonth.getDate() - 30); // Using 30 days rolling

  const startOfLastMonth = new Date(startOfMonth);
  startOfLastMonth.setDate(startOfLastMonth.getDate() - 30);

  for (const s of sessions) {
    const mins = s.duration_seconds / 60;
    const sessionDate = new Date(s.started_at);
    // The session's own zone when it has one (so a trip cannot move it),
    // otherwise the device zone.
    const key = dayKey(sessionDate, s.tz);

    totalMinutes += mins;
    if (s.completed_fully) sessionsCompleted++;

    dayMap.set(key, (dayMap.get(key) || 0) + mins);

    if (key === today) todayMinutes += mins;

    // Time categorizations
    if (sessionDate >= startOfWeek) {
      weekMinutes += mins;
    } else if (sessionDate >= startOfLastWeek) {
      lastWeekMinutes += mins;
    }

    if (sessionDate >= startOfMonth) {
      monthMinutes += mins;
    } else if (sessionDate >= startOfLastMonth) {
      lastMonthMinutes += mins;
    }

    // Subjects
    const subj = s.subject_tag || "Untagged";
    subjectMap.set(subj, (subjectMap.get(subj) || 0) + mins);

    // Time of day, in the session's own zone.
    const hour = hourOfDay(s.started_at, s.tz);
    if (hour >= 6 && hour < 12) morning += mins;
    else if (hour >= 12 && hour < 17) afternoon += mins;
    else if (hour >= 17 && hour < 22) evening += mins;
    else night += mins;
  }

  const last30Days = buildDayArray(30, dayMap, today);
  const last90Days = buildDayArray(90, dayMap, today);

  const { currentStreak, longestStreak } = computeStreaks(dayMap, today);

  // Subject formatting. Archived names leave the active chart but keep their
  // sessions in totals, streaks, tracker and milestones.
  const allSubjects = Array.from(subjectMap.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([name, minutes]) => ({
      name,
      minutes,
      percentage: totalMinutes > 0 ? (minutes / totalMinutes) * 100 : 0,
    }));
  const activeSubjects = allSubjects.filter(
    (s) => !archivedSubjectNames.has(s.name.trim().toLowerCase()),
  );
  const archivedSubjects = allSubjects
    .filter((s) => archivedSubjectNames.has(s.name.trim().toLowerCase()))
    .map((s) => ({ ...s, minutes: Math.round(s.minutes) }));
  const sortedSubjects = activeSubjects.map((s) => ({
    ...s,
    minutes: Math.round(s.minutes),
  }));

  // Time of Day calculations
  let peak = "Morning";
  let maxTime = morning;
  if (afternoon > maxTime) {
    peak = "Afternoon";
    maxTime = afternoon;
  }
  if (evening > maxTime) {
    peak = "Evening";
    maxTime = evening;
  }
  if (night > maxTime) {
    peak = "Night";
    maxTime = night;
  }

  // Generate Insights
  let writtenInsight =
    "Welcome to Valuable! Start focusing to build your metrics.";
  if (totalMinutes > 0) {
    if (currentStreak > 3) {
      writtenInsight = `You're on a ${currentStreak}-day roll. Keep the momentum going!`;
    } else if (weekMinutes > lastWeekMinutes && lastWeekMinutes > 0) {
      const pct = Math.round(
        ((weekMinutes - lastWeekMinutes) / lastWeekMinutes) * 100,
      );
      writtenInsight = `You're ${pct}% more focused than last week. Great job!`;
    } else {
      writtenInsight = `Your best focus window is usually in the ${peak.toLowerCase()}.`;
    }
  }

  // Generate Milestones
  const milestones = [
    {
      id: "streak-7",
      title: "7-Day Streak",
      description: "Focused for 7 days in a row.",
      unlocked: longestStreak >= 7,
      icon: "flame",
    },
    {
      id: "streak-30",
      title: "30-Day Streak",
      description: "Focused for 30 days in a row.",
      unlocked: longestStreak >= 30,
      icon: "flame",
    },
    {
      id: "hours-10",
      title: "10 Hours Total",
      description: "Reached 10 total hours of focus.",
      unlocked: totalMinutes >= 600,
      icon: "hourglass",
    },
    {
      id: "hours-50",
      title: "50 Hours Total",
      description: "Reached 50 total hours of focus.",
      unlocked: totalMinutes >= 3000,
      icon: "hourglass",
    },
    {
      id: "sessions-10",
      title: "10 Sessions",
      description: "Completed 10 focus sessions.",
      unlocked: sessionsCompleted >= 10,
      icon: "check",
    },
    {
      id: "subject-master",
      title: "Subject Master",
      description: "Spent 20+ hours on a single subject.",
      unlocked: allSubjects.some((s) => s.minutes >= 1200),
      icon: "star",
    },
    {
      id: "goal-completed",
      title: "Goal completed",
      description: "Finished a Compete goal from start to exam day.",
      unlocked: hasCompletedGoal,
      icon: "trophy",
    },
  ];

  return {
    todayMinutes: Math.round(todayMinutes),
    weekMinutes: Math.round(weekMinutes),
    lastWeekMinutes: Math.round(lastWeekMinutes),
    monthMinutes: Math.round(monthMinutes),
    lastMonthMinutes: Math.round(lastMonthMinutes),
    totalMinutes: Math.round(totalMinutes),
    currentStreak,
    longestStreak,
    sessionsCompleted,
    sessionsTotal,
    last30Days,
    last90Days,
    subjects: sortedSubjects,
    archivedSubjects,
    timeOfDay: {
      morning: Math.round(morning),
      afternoon: Math.round(afternoon),
      evening: Math.round(evening),
      night: Math.round(night),
      peak,
    },
    writtenInsight,
    milestones,
  };
}


function buildDayArray(
  days: number,
  dayMap: Map<string, number>,
  today: string,
) {
  const arr: { date: string; minutes: number }[] = [];
  // Calendar stepping, never "now minus N * 24h": a DST boundary must not
  // shift a bar by a day.
  for (let i = days - 1; i >= 0; i--) {
    const key = addCalendarDays(today, -i);
    arr.push({ date: key, minutes: Math.round(dayMap.get(key) || 0) });
  }
  return arr;
}

function computeStreaks(
  dayMap: Map<string, number>,
  today: string,
): {
  currentStreak: number;
  longestStreak: number;
} {
  const activeDays = new Set<string>();
  for (const [key, mins] of dayMap.entries()) {
    if (mins > 0) activeDays.add(key);
  }

  let currentStreak = 0;
  // Today empty: the streak can still be alive from yesterday. Spelled out
  // instead of the old `(x || 0 > 0)` precedence trap, same behaviour.
  const minutesToday = dayMap.get(today) ?? 0;
  let cursor = minutesToday > 0 ? today : addCalendarDays(today, -1);

  while ((dayMap.get(cursor) ?? 0) > 0) {
    currentStreak++;
    cursor = addCalendarDays(cursor, -1);
  }

  let longestStreak = 0;
  let run = 0;
  const sortedDays = Array.from(activeDays).sort();
  let prev: string | null = null;
  for (const day of sortedDays) {
    if (prev) {
      // Whole calendar days between two YYYY-MM-DD keys: no instant maths,
      // so DST can never turn a one-day gap into 0.96 days.
      const diff = calendarDaysBetween(prev, day);
      if (diff === 1) run++;
      else run = 1;
    } else {
      run = 1;
    }
    longestStreak = Math.max(longestStreak, run);
    prev = day;
  }

  // Failsafe - current could be higher if bug in sorting
  longestStreak = Math.max(longestStreak, currentStreak);

  return { currentStreak, longestStreak };
}

export interface FriendStat {
  profile: { id: string; display_name: string; friend_code: string };
  todayMinutes: number;
  currentStreak: number;
}

export async function fetchFriendStat(friendId: string): Promise<FriendStat> {
  const { data: profile } = await supabase
    .from("profiles")
    .select("id, display_name, friend_code")
    .eq("id", friendId)
    .maybeSingle();

  if (!profile) throw new Error("Friend profile not found");

  const today = todayDayKey();
  // Window from a couple of days back so local time and zones ahead of UTC
  // are fully included; each row is bucketed by its own day key below.
  const { data: sessions } = await withOptionalTz((includeTz) =>
    supabase
      .from("focus_sessions")
      .select(
        includeTz
          ? "started_at, duration_seconds, tz"
          : "started_at, duration_seconds",
      )
      .eq("user_id", friendId)
      .gte("started_at", startOfDayISO(addCalendarDays(today, -2))),
  );

  const sList = (sessions || []) as unknown as {
    started_at: string;
    duration_seconds: number;
    tz?: string | null;
  }[];
  const todayMinutes = sList
    .filter((s) => dayKey(s.started_at, s.tz) === today)
    .reduce((a, s) => a + s.duration_seconds / 60, 0);

  const dayMap = new Map<string, number>();
  for (const s of sList) {
    const key = dayKey(s.started_at, s.tz);
    dayMap.set(key, (dayMap.get(key) || 0) + s.duration_seconds / 60);
  }
  const { currentStreak } = computeStreaks(dayMap, today);

  return {
    profile: profile as {
      id: string;
      display_name: string;
      friend_code: string;
    },
    todayMinutes: Math.round(todayMinutes),
    currentStreak,
  };
}

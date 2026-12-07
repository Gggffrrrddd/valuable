-- Store the IANA time zone each focus session was completed in, so Stats,
-- Compete and reminders bucket a session by the user's own calendar day
-- instead of UTC (a 00:30 session in India belongs to that local day, not the
-- previous UTC one).
-- Additive only: no backfill, no policy change. Existing rows keep tz NULL and
-- the app falls back to the device zone for them.
-- The app runs this column's absence safely: a request that names tz fails
-- once with 42703/PGRST204 and is retried without it.
-- Run after 20261124150000_friend_limit.sql.

BEGIN;

ALTER TABLE public.focus_sessions
  ADD COLUMN IF NOT EXISTS tz text;

-- Optional, but never junk: a valid IANA name is short. Enforced only when
-- the constraint is not there yet, so the file stays re-runnable.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'focus_sessions_tz_len'
      AND conrelid = 'public.focus_sessions'::regclass
  ) THEN
    ALTER TABLE public.focus_sessions
      ADD CONSTRAINT focus_sessions_tz_len
      CHECK (tz IS NULL OR char_length(tz) <= 64);
  END IF;
END $$;

COMMENT ON COLUMN public.focus_sessions.tz IS
  'IANA time zone the session ended in; NULL on rows saved before this column (client falls back to the device zone).';

COMMIT;

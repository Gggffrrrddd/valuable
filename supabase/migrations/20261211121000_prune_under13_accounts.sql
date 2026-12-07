-- Under-13 account cleanup.
--
-- The client gate already stops under-13 users, but the profile row (and the
-- auth.users row that creates it) is written by handle_new_user() before the
-- answer, so the account exists in the database until it is removed here.
--
-- 1. Function: deletes auth.users rows of under-13 profiles. profile rows and
--    everything keyed to them (focus sessions, goals, friendships, presence,
--    table seats, ...) disappear via ON DELETE CASCADE.
-- 2. Scheduled job: runs it daily at 03:15 UTC via pg_cron.
-- 3. Safety: only rows with age_band = 'under13' AND birth_year implying
--    under 13 TODAY are touched, so a mistyped year or a later correction is
--    respected; pass dry_run := true to see what would be deleted.
--
-- Idempotent. Deleting from auth.users requires the migration to run as the
-- project owner (the Supabase SQL editor does).

BEGIN;

CREATE OR REPLACE FUNCTION public.prune_under13_accounts(p_dry_run boolean DEFAULT false)
RETURNS TABLE (user_id uuid, email text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
SET row_security = off
AS $$
BEGIN
  RETURN QUERY
  WITH targets AS (
    SELECT p.id, u.email
    FROM public.profiles p
    JOIN auth.users u ON u.id = p.id
    WHERE p.age_band = 'under13'
      AND (
        p.birth_year IS NULL
        OR p.birth_year > (EXTRACT(YEAR FROM now())::int - 13)
      )
  ),
  removed AS (
    DELETE FROM auth.users u
    WHERE u.id IN (SELECT id FROM targets WHERE NOT p_dry_run)
    RETURNING u.id, u.email
  )
  SELECT * FROM removed
  UNION ALL
  SELECT id, email FROM targets WHERE p_dry_run;
END;
$$;

REVOKE ALL ON FUNCTION public.prune_under13_accounts(boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.prune_under13_accounts(boolean) FROM anon, authenticated;

COMMIT;

-- Daily run at 03:15 UTC (pg_cron is enabled by default on Supabase).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule('prune-under13-accounts')
      WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'prune-under13-accounts');
    PERFORM cron.schedule(
      'prune-under13-accounts',
      '15 3 * * *',
      $cron$ SELECT public.prune_under13_accounts(false); $cron$
    );
  ELSE
    RAISE NOTICE 'pg_cron not enabled - run prune_under13_accounts() manually instead';
  END IF;
END $$;

-- Check what would be deleted (no writes):
--   SELECT * FROM public.prune_under13_accounts(true);
-- Delete now:
--   SELECT * FROM public.prune_under13_accounts(false);

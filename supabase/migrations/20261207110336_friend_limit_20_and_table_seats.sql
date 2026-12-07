/*
# Raise the circle limit (5 → 20) and add the study-table selection

1. Changes
- `enforce_friendship_limit()` is redefined with v_max = 20 and the same
  'Your circle is full' wording (the app matches that substring to show its
  own message, so it must survive). The existing trigger stays as it is.
- `public.table_seats` holds the friends a user picked for their study table
  (seat 0 is always the user). No rows = the app's previous fallback order.

2. Notes
- Idempotent: safe to run more than once.
- No prune trigger: stale friends and deleted/blocked users are filtered on
  the client, so this migration only defines storage + access.
- Study table seats: study-table choice is capped in the app (5), not here.
*/

-- 1. Circle limit: 20 accepted friends per user (was 5).
CREATE OR REPLACE FUNCTION public.enforce_friendship_limit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_max constant integer := 20;
  v_count integer;
  v_me uuid := auth.uid();
  v_old_status text;
  v_old_user uuid;
  v_old_friend uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_old_status := NULL;
    v_old_user := NULL;
    v_old_friend := NULL;
  ELSE
    v_old_status := OLD.status;
    v_old_user := OLD.user_id;
    v_old_friend := OLD.friend_id;
  END IF;

  -- Sending a new request: the sender must have room.
  IF NEW.status = 'pending'
     AND (
       TG_OP = 'INSERT'
       OR (TG_OP = 'UPDATE' AND v_old_status IS DISTINCT FROM 'pending')
     ) THEN
    SELECT count(DISTINCT CASE
             WHEN f.user_id = NEW.user_id THEN f.friend_id
             ELSE f.user_id
           END)
      INTO v_count
      FROM public.friendships f
     WHERE f.status = 'accepted'
       AND (f.user_id = NEW.user_id OR f.friend_id = NEW.user_id)
       AND f.id IS DISTINCT FROM NEW.id;

    IF v_count >= v_max THEN
      RAISE EXCEPTION 'Your circle is full (20 friends). Remove a friend to add a new one.';
    END IF;
  END IF;

  -- Accepting: both people must have room. Check the receiver first so the
  -- current user gets the clear "your circle" message when they are full.
  IF NEW.status = 'accepted'
     AND (
       TG_OP = 'INSERT'
       OR v_old_status IS DISTINCT FROM 'accepted'
       OR v_old_user IS DISTINCT FROM NEW.user_id
       OR v_old_friend IS DISTINCT FROM NEW.friend_id
     ) THEN
    SELECT count(DISTINCT CASE
             WHEN f.user_id = NEW.friend_id THEN f.friend_id
             ELSE f.user_id
           END)
      INTO v_count
      FROM public.friendships f
     WHERE f.status = 'accepted'
       AND (f.user_id = NEW.friend_id OR f.friend_id = NEW.friend_id)
       AND f.id IS DISTINCT FROM NEW.id;

    IF v_count >= v_max THEN
      IF v_me IS NOT DISTINCT FROM NEW.friend_id THEN
        RAISE EXCEPTION 'Your circle is full (20 friends). Remove a friend to add a new one.';
      ELSE
        RAISE EXCEPTION 'This person''s circle is full.';
      END IF;
    END IF;

    SELECT count(DISTINCT CASE
             WHEN f.user_id = NEW.user_id THEN f.friend_id
             ELSE f.user_id
           END)
      INTO v_count
      FROM public.friendships f
     WHERE f.status = 'accepted'
       AND (f.user_id = NEW.user_id OR f.friend_id = NEW.user_id)
       AND f.id IS DISTINCT FROM NEW.id;

    IF v_count >= v_max THEN
      IF v_me IS NOT DISTINCT FROM NEW.user_id THEN
        RAISE EXCEPTION 'Your circle is full (20 friends). Remove a friend to add a new one.';
      ELSE
        RAISE EXCEPTION 'This person''s circle is full.';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- The trigger still points at this function; recreate only if it went missing.
DROP TRIGGER IF EXISTS enforce_friendship_limit ON public.friendships;
CREATE TRIGGER enforce_friendship_limit
BEFORE INSERT OR UPDATE OF status, user_id, friend_id ON public.friendships
FOR EACH ROW EXECUTE FUNCTION public.enforce_friendship_limit();

-- 2. Study-table selection: one row per user, own row only.
CREATE TABLE IF NOT EXISTS public.table_seats (
  user_id    uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  friend_ids uuid[] NOT NULL DEFAULT '{}'
);
ALTER TABLE public.table_seats ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "table_seats_select_own" ON public.table_seats;
CREATE POLICY "table_seats_select_own" ON public.table_seats FOR SELECT
  TO authenticated USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "table_seats_insert_own" ON public.table_seats;
CREATE POLICY "table_seats_insert_own" ON public.table_seats FOR INSERT
  TO authenticated WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "table_seats_update_own" ON public.table_seats;
CREATE POLICY "table_seats_update_own" ON public.table_seats FOR UPDATE
  TO authenticated USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "table_seats_delete_own" ON public.table_seats;
CREATE POLICY "table_seats_delete_own" ON public.table_seats FOR DELETE
  TO authenticated USING (auth.uid() = user_id);

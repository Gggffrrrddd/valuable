/*
# Age gate: year of birth on profiles

1. Columns
- profiles.birth_year  (int, nullable while rows predate the gate)
- profiles.age_band    ('under13' | 'teen' | 'adult' | null)
2. Why only the year
- Minimal collection: the year plus a coarse band is enough to enforce the
  13+ rule; the exact date of birth is never requested.
3. Notes
- Existing rows stay NULL, so they are asked once after sign-in.
- under13 rows are blocked client-side and never use the app; they can be
  pruned by hand from the Supabase Auth dashboard.
*/

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS birth_year integer,
  ADD COLUMN IF NOT EXISTS age_band text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'profiles_birth_year_check'
      AND conrelid = 'public.profiles'::regclass
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_birth_year_check
      CHECK (birth_year IS NULL OR (birth_year >= 1900 AND birth_year <= 2100));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'profiles_age_band_check'
      AND conrelid = 'public.profiles'::regclass
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_age_band_check
      CHECK (age_band IS NULL OR age_band IN ('under13', 'teen', 'adult'));
  END IF;
END $$;

-- Owner-scoped writes already exist (insert_own_profile / update_own_profile);
-- these columns need no new policies.

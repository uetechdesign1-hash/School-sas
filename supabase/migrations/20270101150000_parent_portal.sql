BEGIN;

DO $$
DECLARE
  unexpected_constraint text;
  trig record;
BEGIN
  SELECT conname INTO unexpected_constraint
  FROM pg_constraint
  WHERE conrelid = 'public.schools'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) ILIKE '%enabled_modules%'
    AND conname <> 'schools_enabled_modules_check'
  LIMIT 1;
  IF unexpected_constraint IS NOT NULL THEN
    RAISE EXCEPTION 'Unexpected schools module constraint %; review before migration.', unexpected_constraint;
  END IF;

  -- Temporarily disable trigger(s) on public.schools that call guard_school_modules_change()
  FOR trig IN
    SELECT tgname
    FROM pg_trigger t
    JOIN pg_proc p ON p.oid = t.tgfoid
    WHERE t.tgrelid = 'public.schools'::regclass
      AND NOT t.tgisinternal
      AND p.proname = 'guard_school_modules_change'
  LOOP
    EXECUTE format('ALTER TABLE public.schools DISABLE TRIGGER %I', trig.tgname);
  END LOOP;
END;
$$;

-- Sanitize existing public.schools rows before replacing schools_enabled_modules_check
UPDATE public.schools
SET enabled_modules = COALESCE(
  (
    SELECT ARRAY_AGG(m ORDER BY m)
    FROM (
      SELECT DISTINCT lower(trim(elem)) AS m
      FROM unnest(enabled_modules) AS elem
      WHERE elem IS NOT NULL
        AND trim(elem) <> ''
        AND lower(trim(elem)) IN ('fees', 'payroll', 'parent_portal')
    ) AS normalized
  ),
  ARRAY[]::text[]
)
WHERE enabled_modules IS NULL
   OR array_position(enabled_modules, NULL::text) IS NOT NULL
   OR NOT (enabled_modules <@ ARRAY['fees', 'payroll', 'parent_portal']::text[])
   OR cardinality(enabled_modules) <> (
     (CASE WHEN 'fees' = ANY(enabled_modules) THEN 1 ELSE 0 END) +
     (CASE WHEN 'payroll' = ANY(enabled_modules) THEN 1 ELSE 0 END) +
     (CASE WHEN 'parent_portal' = ANY(enabled_modules) THEN 1 ELSE 0 END)
   );

UPDATE public.subscription_plans
SET enabled_modules = COALESCE(
  (
    SELECT ARRAY_AGG(m ORDER BY m)
    FROM (
      SELECT DISTINCT lower(trim(elem)) AS m
      FROM unnest(enabled_modules) AS elem
      WHERE elem IS NOT NULL
        AND trim(elem) <> ''
        AND lower(trim(elem)) IN ('fees', 'payroll', 'parent_portal')
    ) AS normalized
  ),
  ARRAY['fees']::text[]
)
WHERE enabled_modules IS NULL
   OR cardinality(enabled_modules) < 1
   OR NOT (enabled_modules <@ ARRAY['fees', 'payroll', 'parent_portal']::text[]);

ALTER TABLE public.schools DROP CONSTRAINT schools_enabled_modules_check;
ALTER TABLE public.schools ADD CONSTRAINT schools_enabled_modules_check CHECK (
  array_position(enabled_modules, NULL::text) IS NULL
  AND enabled_modules <@ ARRAY['fees', 'payroll', 'parent_portal']::text[]
  AND cardinality(enabled_modules) =
    (CASE WHEN 'fees' = ANY(enabled_modules) THEN 1 ELSE 0 END) +
    (CASE WHEN 'payroll' = ANY(enabled_modules) THEN 1 ELSE 0 END) +
    (CASE WHEN 'parent_portal' = ANY(enabled_modules) THEN 1 ELSE 0 END)
);

ALTER TABLE public.subscription_plans DROP CONSTRAINT subscription_plans_enabled_modules_check;
ALTER TABLE public.subscription_plans ADD CONSTRAINT subscription_plans_enabled_modules_check CHECK (
  cardinality(enabled_modules) >= 1
  AND enabled_modules <@ ARRAY['fees', 'payroll', 'parent_portal']::text[]
);

DO $$
DECLARE
  definition text;
  modules_clause text := 'ARRAY[''fees'', ''payroll'']::text[]';
  count_clause text := '(CASE WHEN ''payroll'' = ANY(NEW.enabled_modules) THEN 1 ELSE 0 END)';
  trig record;
BEGIN
  SELECT pg_get_functiondef('public.guard_school_modules_change()'::regprocedure)
    INTO definition;
  IF definition IS NULL
     OR (length(definition) - length(replace(definition, modules_clause, ''))) <> length(modules_clause)
     OR (length(definition) - length(replace(definition, count_clause, ''))) <> length(count_clause)
  THEN
    RAISE EXCEPTION 'Unexpected school creation guard; review before adding parent_portal.';
  END IF;
  definition := replace(definition, modules_clause, 'ARRAY[''fees'', ''payroll'', ''parent_portal'']::text[]');
  definition := replace(definition, count_clause, count_clause ||
    ' + (CASE WHEN ''parent_portal'' = ANY(NEW.enabled_modules) THEN 1 ELSE 0 END)');
  EXECUTE definition;

  -- Re-enable trigger(s) on public.schools
  FOR trig IN
    SELECT tgname
    FROM pg_trigger t
    JOIN pg_proc p ON p.oid = t.tgfoid
    WHERE t.tgrelid = 'public.schools'::regclass
      AND NOT t.tgisinternal
      AND p.proname = 'guard_school_modules_change'
  LOOP
    EXECUTE format('ALTER TABLE public.schools ENABLE TRIGGER %I', trig.tgname);
  END LOOP;
END;
$$;

CREATE TABLE IF NOT EXISTS public.parent_accounts (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  mobile text NOT NULL UNIQUE CHECK (mobile ~ '^[0-9]{10}$'),
  must_change_password boolean NOT NULL DEFAULT true,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.parent_students (
  parent_user_id uuid NOT NULL REFERENCES public.parent_accounts(user_id) ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (parent_user_id, student_id)
);

ALTER TABLE public.parent_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.parent_students ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.parent_accounts, public.parent_students FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.parent_accounts, public.parent_students TO service_role;

COMMIT;

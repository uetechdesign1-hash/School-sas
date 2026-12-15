DO $$
BEGIN
  IF to_regprocedure(
    'public.promote_students_before_year_guard(uuid,uuid,uuid,uuid,uuid,uuid[])'
  ) IS NULL THEN
    ALTER FUNCTION public.promote_students(uuid, uuid, uuid, uuid, uuid, uuid[])
      RENAME TO promote_students_before_year_guard;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.promote_students_before_year_guard(
  uuid, uuid, uuid, uuid, uuid, uuid[]
) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.promote_students(
  p_school_id uuid,
  p_from_academic_year_id uuid,
  p_to_academic_year_id uuid,
  p_to_class_id uuid,
  p_to_section_id uuid,
  p_student_ids uuid[]
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_from_start date;
  v_to_start date;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.school_users su
    WHERE su.school_id = p_school_id
      AND su.user_id = auth.uid()
      AND su.is_active = true
      AND lower(coalesce(su.role, '')) = 'owner'
  ) THEN
    RAISE EXCEPTION 'Only the school owner can promote students.'
      USING ERRCODE = '42501';
  END IF;

  PERFORM 1
  FROM public.schools
  WHERE id = p_school_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'School was not found.';
  END IF;

  SELECT start_date
  INTO v_from_start
  FROM public.academic_years
  WHERE id = p_from_academic_year_id
    AND school_id = p_school_id
    AND archived_at IS NULL
  FOR UPDATE;
  IF NOT FOUND OR v_from_start IS NULL THEN
    RAISE EXCEPTION 'Source academic year was not found or is archived.';
  END IF;

  SELECT start_date
  INTO v_to_start
  FROM public.academic_years
  WHERE id = p_to_academic_year_id
    AND school_id = p_school_id
    AND archived_at IS NULL
  FOR UPDATE;
  IF NOT FOUND OR v_to_start IS NULL THEN
    RAISE EXCEPTION 'Target academic year was not found or is archived.';
  END IF;

  IF v_to_start <= v_from_start THEN
    RAISE EXCEPTION 'Target academic year must start after the source academic year.';
  END IF;

  RETURN public.promote_students_before_year_guard(
    p_school_id,
    p_from_academic_year_id,
    p_to_academic_year_id,
    p_to_class_id,
    p_to_section_id,
    p_student_ids
  );
END;
$$;

REVOKE ALL ON FUNCTION public.promote_students(
  uuid, uuid, uuid, uuid, uuid, uuid[]
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.promote_students(
  uuid, uuid, uuid, uuid, uuid, uuid[]
) TO authenticated;

NOTIFY pgrst, 'reload schema';

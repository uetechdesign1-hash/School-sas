CREATE OR REPLACE FUNCTION public.set_academic_year_current(
  p_school_id uuid,
  p_academic_year_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.school_users su
    WHERE su.school_id = p_school_id
      AND su.user_id = auth.uid()
      AND su.is_active = true
      AND lower(coalesce(su.role, '')) IN (
        'owner', 'admin', 'principal', 'school_admin'
      )
  ) THEN
    RAISE EXCEPTION 'Only an active school administrator can change the current academic year.'
      USING ERRCODE = '42501';
  END IF;

  PERFORM 1
  FROM public.schools
  WHERE id = p_school_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'School was not found.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.academic_years
    WHERE id = p_academic_year_id
      AND school_id = p_school_id
      AND archived_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Academic year was not found in this school or is archived.';
  END IF;

  UPDATE public.academic_years
  SET is_current = false
  WHERE school_id = p_school_id
    AND is_current = true;

  UPDATE public.academic_years
  SET is_current = true
  WHERE id = p_academic_year_id
    AND school_id = p_school_id;
END;
$$;

REVOKE ALL ON FUNCTION public.set_academic_year_current(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_academic_year_current(uuid, uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';

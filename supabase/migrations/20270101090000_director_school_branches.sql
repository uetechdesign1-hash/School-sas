ALTER TYPE public.platform_role ADD VALUE IF NOT EXISTS 'school_director';

CREATE TABLE IF NOT EXISTS public.director_groups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (btrim(name) <> ''),
  public_token uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  director_user_id uuid NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  created_by uuid NOT NULL REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.director_group_schools (
  group_id uuid NOT NULL REFERENCES public.director_groups(id) ON DELETE CASCADE,
  school_id uuid NOT NULL UNIQUE REFERENCES public.schools(id) ON DELETE CASCADE,
  branch_name text,
  created_by uuid NOT NULL REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (group_id, school_id)
);

ALTER TABLE public.director_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.director_group_schools ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.director_groups FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.director_group_schools FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.director_groups, public.director_group_schools TO authenticated;

DROP POLICY IF EXISTS director_groups_owner_read ON public.director_groups;
CREATE POLICY director_groups_owner_read ON public.director_groups
  FOR SELECT TO authenticated
  USING (director_user_id = auth.uid());

DROP POLICY IF EXISTS director_group_schools_owner_read ON public.director_group_schools;
CREATE POLICY director_group_schools_owner_read ON public.director_group_schools
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.director_groups dg
    WHERE dg.id = director_group_schools.group_id
      AND dg.director_user_id = auth.uid()
  ));

CREATE OR REPLACE FUNCTION public.director_require_group()
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_group_id uuid;
BEGIN
  SELECT dg.id INTO v_group_id
  FROM public.director_groups dg
  JOIN public.user_profiles up ON up.id = dg.director_user_id
  WHERE dg.director_user_id = auth.uid()
    AND up.is_active = true
    AND up.platform_role::text = 'school_director';
  IF v_group_id IS NULL THEN
    RAISE EXCEPTION 'Active School Director access is required.'
      USING ERRCODE = '42501';
  END IF;
  RETURN v_group_id;
END;
$$;

REVOKE ALL ON FUNCTION public.director_require_group() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.director_dashboard()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_group_id uuid := public.director_require_group();
  v_result jsonb;
BEGIN
  SELECT jsonb_build_object(
    'group', jsonb_build_object('id', dg.id, 'name', dg.name, 'public_token', dg.public_token),
    'branches', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'school_id', s.id,
        'name', s.name,
        'branch_name', dgs.branch_name,
        'city', s.city,
        'district', s.district,
        'state', s.state,
        'status', s.status,
        'student_count', (SELECT count(*) FROM public.students st
                          WHERE st.school_id = s.id AND st.status = 'active'),
        'staff_count', (SELECT count(*) FROM public.staff sf
                        WHERE sf.school_id = s.id AND sf.status = 'active'),
        'pending_admissions', (SELECT count(*) FROM public.admission_applications aa
                               WHERE aa.school_id = s.id AND aa.status = 'pending'),
        'admission_enabled', COALESCE(saf.is_enabled, false),
        'admission_token', saf.public_token,
        'admission_academic_year_id', saf.academic_year_id,
        'admission_year_name', ay.name
      ) ORDER BY COALESCE(dgs.branch_name, s.city, s.name), s.name)
      FROM public.director_group_schools dgs
      JOIN public.schools s ON s.id = dgs.school_id
      LEFT JOIN public.school_admission_forms saf ON saf.school_id = s.id
      LEFT JOIN public.academic_years ay
        ON ay.id = saf.academic_year_id AND ay.school_id = s.id
      WHERE dgs.group_id = dg.id
    ), '[]'::jsonb)
  )
  INTO v_result
  FROM public.director_groups dg
  WHERE dg.id = v_group_id;
  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.director_save_admission_form(
  p_school_id uuid,
  p_academic_year_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_group_id uuid := public.director_require_group();
  v_result jsonb;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.director_group_schools dgs
    WHERE dgs.group_id = v_group_id AND dgs.school_id = p_school_id
  ) THEN
    RAISE EXCEPTION 'This school is not one of your branches.'
      USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.academic_years ay
    WHERE ay.id = p_academic_year_id
      AND ay.school_id = p_school_id
      AND ay.archived_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Select an active academic year for the admission form.'
      USING ERRCODE = '23514';
  END IF;

  INSERT INTO public.school_admission_forms (school_id, academic_year_id, is_enabled)
  VALUES (p_school_id, p_academic_year_id, true)
  ON CONFLICT (school_id) DO UPDATE
    SET academic_year_id = EXCLUDED.academic_year_id,
        is_enabled = true,
        updated_at = now();

  SELECT jsonb_build_object(
    'public_token', saf.public_token,
    'academic_year_id', saf.academic_year_id,
    'academic_year_name', ay.name,
    'is_enabled', saf.is_enabled
  ) INTO v_result
  FROM public.school_admission_forms saf
  JOIN public.academic_years ay
    ON ay.id = saf.academic_year_id AND ay.school_id = saf.school_id
  WHERE saf.school_id = p_school_id;
  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.director_academic_years(p_school_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_group_id uuid := public.director_require_group();
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.director_group_schools dgs
    WHERE dgs.group_id = v_group_id AND dgs.school_id = p_school_id
  ) THEN
    RAISE EXCEPTION 'This school is not one of your branches.'
      USING ERRCODE = '42501';
  END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'id', ay.id,
      'name', ay.name,
      'is_current', ay.is_current
    ) ORDER BY ay.start_date DESC)
    FROM public.academic_years ay
    WHERE ay.school_id = p_school_id AND ay.archived_at IS NULL
  ), '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION public.director_set_admission_form_enabled(
  p_school_id uuid,
  p_is_enabled boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_group_id uuid := public.director_require_group();
  v_result jsonb;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.director_group_schools dgs
    WHERE dgs.group_id = v_group_id AND dgs.school_id = p_school_id
  ) THEN
    RAISE EXCEPTION 'This school is not one of your branches.'
      USING ERRCODE = '42501';
  END IF;

  UPDATE public.school_admission_forms saf
  SET is_enabled = p_is_enabled, updated_at = now()
  WHERE saf.school_id = p_school_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Generate an admission form link before changing its status.'
      USING ERRCODE = '23514';
  END IF;

  SELECT jsonb_build_object(
    'public_token', saf.public_token,
    'academic_year_id', saf.academic_year_id,
    'academic_year_name', ay.name,
    'is_enabled', saf.is_enabled
  ) INTO v_result
  FROM public.school_admission_forms saf
  JOIN public.academic_years ay
    ON ay.id = saf.academic_year_id AND ay.school_id = saf.school_id
  WHERE saf.school_id = p_school_id;
  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_public_director_branches(p_token uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT jsonb_build_object(
    'valid', EXISTS (
      SELECT 1 FROM public.director_groups dg WHERE dg.public_token = p_token
    ),
    'branches', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'branch_name', COALESCE(NULLIF(btrim(dgs.branch_name), ''), s.name),
        'school_name', s.name,
        'city', s.city,
        'district', s.district,
        'state', s.state,
        'admission_token', saf.public_token
      ) ORDER BY COALESCE(dgs.branch_name, s.city, s.name), s.name)
      FROM public.director_groups dg
      JOIN public.director_group_schools dgs ON dgs.group_id = dg.id
      JOIN public.schools s ON s.id = dgs.school_id
      JOIN public.school_admission_forms saf
        ON saf.school_id = s.id AND saf.is_enabled = true
      JOIN public.academic_years ay
        ON ay.id = saf.academic_year_id AND ay.school_id = s.id
      WHERE dg.public_token = p_token
        AND COALESCE(s.status, 'active') <> 'suspended'
        AND ay.archived_at IS NULL
    ), '[]'::jsonb)
  );
$$;

REVOKE ALL ON FUNCTION public.director_dashboard() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.director_save_admission_form(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.director_academic_years(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.director_set_admission_form_enabled(uuid, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_public_director_branches(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.director_dashboard() TO authenticated;
GRANT EXECUTE ON FUNCTION public.director_save_admission_form(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.director_academic_years(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.director_set_admission_form_enabled(uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_director_branches(uuid) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

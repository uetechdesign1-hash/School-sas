CREATE TABLE IF NOT EXISTS public.school_admission_forms (
  school_id uuid PRIMARY KEY REFERENCES public.schools(id) ON DELETE CASCADE,
  public_token uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  academic_year_id uuid NOT NULL REFERENCES public.academic_years(id) ON DELETE RESTRICT,
  is_enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.admission_application_counters (
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  academic_year_id uuid NOT NULL REFERENCES public.academic_years(id) ON DELETE CASCADE,
  last_number integer NOT NULL CHECK (last_number > 0),
  PRIMARY KEY (school_id, academic_year_id)
);

CREATE TABLE IF NOT EXISTS public.admission_applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  academic_year_id uuid NOT NULL REFERENCES public.academic_years(id) ON DELETE RESTRICT,
  application_number text NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'confirmed', 'rejected')),
  first_name text NOT NULL,
  middle_name text,
  last_name text,
  date_of_birth date,
  gender text CHECK (gender IS NULL OR gender IN ('male', 'female', 'other')),
  class_id uuid NOT NULL REFERENCES public.classes(id) ON DELETE RESTRICT,
  father_name text,
  mother_name text,
  parent_phone text NOT NULL,
  emergency_contact text,
  address text,
  city text,
  state text,
  postal_code text,
  previous_school text,
  nationality text,
  medical_information text,
  notes text,
  decision_note text,
  student_id uuid REFERENCES public.students(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT admission_applications_school_year_number_unique
    UNIQUE (school_id, academic_year_id, application_number)
);

CREATE INDEX IF NOT EXISTS admission_applications_school_status_created_idx
  ON public.admission_applications (school_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS admission_applications_school_phone_idx
  ON public.admission_applications (school_id, parent_phone);

ALTER TABLE public.school_admission_forms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admission_application_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admission_applications ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.school_admission_forms FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.admission_application_counters FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.admission_applications FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.admission_applications TO authenticated;

DROP POLICY IF EXISTS admission_applications_admin_read ON public.admission_applications;
CREATE POLICY admission_applications_admin_read
  ON public.admission_applications
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.school_users su
      WHERE su.user_id = auth.uid()
        AND su.school_id = admission_applications.school_id
        AND su.is_active = true
        AND lower(su.role::text) IN ('owner', 'admin', 'principal', 'school_admin')
    )
  );

CREATE OR REPLACE FUNCTION public.get_public_admission_form(p_token uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_result jsonb;
BEGIN
  SELECT jsonb_build_object(
    'school', jsonb_build_object(
      'name', s.name,
      'logo_url', s.logo_url,
      'address', s.address,
      'city', s.city,
      'state', s.state,
      'postal_code', s.postal_code
    ),
    'academic_year', jsonb_build_object(
      'id', ay.id,
      'name', ay.name
    ),
    'classes', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id', c.id,
          'name', c.name,
          'sections', COALESCE((
            SELECT jsonb_agg(
              jsonb_build_object('id', sec.id, 'name', sec.name)
              ORDER BY sec.name
            )
            FROM public.sections sec
            WHERE sec.class_id = c.id
              AND sec.school_id = c.school_id
          ), '[]'::jsonb)
        )
        ORDER BY c.display_order, c.name
      )
      FROM public.classes c
      WHERE c.school_id = s.id
    ), '[]'::jsonb)
  )
  INTO v_result
  FROM public.school_admission_forms f
  JOIN public.schools s ON s.id = f.school_id
  JOIN public.academic_years ay
    ON ay.id = f.academic_year_id
   AND ay.school_id = f.school_id
  WHERE f.public_token = p_token
    AND f.is_enabled = true
    AND ay.archived_at IS NULL
    AND COALESCE(s.status, 'active') <> 'suspended';

  RETURN v_result;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_school_admission_form(p_school_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_result jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.school_users su
    WHERE su.user_id = auth.uid()
      AND su.school_id = p_school_id
      AND su.is_active = true
      AND lower(su.role::text) IN ('owner', 'admin', 'principal', 'school_admin')
  ) THEN
    RAISE EXCEPTION 'Only an active school administrator can manage admission forms.'
      USING ERRCODE = '42501';
  END IF;

  SELECT jsonb_build_object(
    'public_token', f.public_token,
    'academic_year_id', f.academic_year_id,
    'is_enabled', f.is_enabled,
    'academic_year_name', ay.name,
    'school', jsonb_build_object(
      'name', s.name,
      'logo_url', s.logo_url,
      'address', s.address,
      'city', s.city,
      'state', s.state,
      'postal_code', s.postal_code
    )
  )
  INTO v_result
  FROM public.school_admission_forms f
  JOIN public.academic_years ay
    ON ay.id = f.academic_year_id
   AND ay.school_id = f.school_id
  JOIN public.schools s ON s.id = f.school_id
  WHERE f.school_id = p_school_id;

  RETURN v_result;
END;
$function$;

CREATE OR REPLACE FUNCTION public.save_admission_form(
  p_school_id uuid,
  p_academic_year_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_result jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.school_users su
    WHERE su.user_id = auth.uid()
      AND su.school_id = p_school_id
      AND su.is_active = true
      AND lower(su.role::text) IN ('owner', 'admin', 'principal', 'school_admin')
  ) THEN
    RAISE EXCEPTION 'Only an active school administrator can manage admission forms.'
      USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.academic_years ay
    WHERE ay.id = p_academic_year_id
      AND ay.school_id = p_school_id
      AND ay.archived_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Select an active academic year for the admission form.';
  END IF;

  INSERT INTO public.school_admission_forms (school_id, academic_year_id, is_enabled)
  VALUES (p_school_id, p_academic_year_id, true)
  ON CONFLICT (school_id) DO UPDATE
    SET academic_year_id = EXCLUDED.academic_year_id,
        is_enabled = true,
        updated_at = now();

  SELECT public.get_school_admission_form(p_school_id) INTO v_result;
  RETURN v_result;
END;
$function$;

CREATE OR REPLACE FUNCTION public.set_admission_form_enabled(
  p_school_id uuid,
  p_is_enabled boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_result jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.school_users su
    WHERE su.user_id = auth.uid()
      AND su.school_id = p_school_id
      AND su.is_active = true
      AND lower(su.role::text) IN ('owner', 'admin', 'principal', 'school_admin')
  ) THEN
    RAISE EXCEPTION 'Only an active school administrator can manage admission forms.'
      USING ERRCODE = '42501';
  END IF;

  UPDATE public.school_admission_forms
  SET is_enabled = p_is_enabled,
      updated_at = now()
  WHERE school_id = p_school_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Generate an admission form link before changing its status.';
  END IF;

  SELECT public.get_school_admission_form(p_school_id) INTO v_result;
  RETURN v_result;
END;
$function$;

CREATE OR REPLACE FUNCTION public.submit_public_admission_application(
  p_token uuid,
  p_application jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_school_id uuid;
  v_academic_year_id uuid;
  v_year_name text;
  v_class_id uuid;
  v_serial integer;
  v_application_number text;
  v_application_id uuid;
  v_first_name text;
  v_parent_phone text;
BEGIN
  IF jsonb_typeof(p_application) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Application details are required.';
  END IF;

  SELECT f.school_id, f.academic_year_id, ay.name
  INTO v_school_id, v_academic_year_id, v_year_name
  FROM public.school_admission_forms f
  JOIN public.academic_years ay
    ON ay.id = f.academic_year_id
   AND ay.school_id = f.school_id
  JOIN public.schools s ON s.id = f.school_id
  WHERE f.public_token = p_token
    AND f.is_enabled = true
    AND ay.archived_at IS NULL
    AND COALESCE(s.status, 'active') <> 'suspended';

  IF v_school_id IS NULL THEN
    RAISE EXCEPTION 'This admission form is not available.';
  END IF;

  v_first_name := NULLIF(btrim(p_application->>'first_name'), '');
  v_parent_phone := NULLIF(btrim(p_application->>'parent_phone'), '');
  v_class_id := NULLIF(p_application->>'class_id', '')::uuid;

  IF v_first_name IS NULL OR length(v_first_name) > 100 THEN
    RAISE EXCEPTION 'Enter the child''s first name.';
  END IF;
  IF v_parent_phone IS NULL OR length(v_parent_phone) > 30 THEN
    RAISE EXCEPTION 'Enter a valid parent phone number.';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM (VALUES
      (p_application->>'middle_name', 100),
      (p_application->>'last_name', 100),
      (p_application->>'father_name', 150),
      (p_application->>'mother_name', 150),
      (p_application->>'emergency_contact', 30),
      (p_application->>'address', 300),
      (p_application->>'city', 100),
      (p_application->>'state', 100),
      (p_application->>'postal_code', 20),
      (p_application->>'previous_school', 200),
      (p_application->>'nationality', 100),
      (p_application->>'medical_information', 2000),
      (p_application->>'notes', 2000)
    ) AS submitted_fields(value, max_length)
    WHERE submitted_fields.value IS NOT NULL
      AND char_length(submitted_fields.value) > submitted_fields.max_length
  ) THEN
    RAISE EXCEPTION 'One or more application fields are too long.';
  END IF;
  IF v_class_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.classes c
    WHERE c.id = v_class_id AND c.school_id = v_school_id
  ) THEN
    RAISE EXCEPTION 'Select a class offered by this school.';
  END IF;
  IF NULLIF(p_application->>'gender', '') IS NOT NULL
    AND p_application->>'gender' NOT IN ('male', 'female', 'other') THEN
    RAISE EXCEPTION 'Select a valid gender.';
  END IF;

  INSERT INTO public.admission_application_counters AS counter (
    school_id, academic_year_id, last_number
  )
  VALUES (v_school_id, v_academic_year_id, 1)
  ON CONFLICT (school_id, academic_year_id) DO UPDATE
    SET last_number = counter.last_number + 1
  RETURNING last_number INTO v_serial;

  v_application_number := v_year_name || '/' || lpad(v_serial::text, 2, '0');

  INSERT INTO public.admission_applications (
    school_id, academic_year_id, application_number, first_name, middle_name,
    last_name, date_of_birth, gender, class_id, father_name, mother_name,
    parent_phone, emergency_contact, address, city, state, postal_code,
    previous_school, nationality, medical_information, notes
  )
  VALUES (
    v_school_id,
    v_academic_year_id,
    v_application_number,
    v_first_name,
    NULLIF(btrim(p_application->>'middle_name'), ''),
    NULLIF(btrim(p_application->>'last_name'), ''),
    NULLIF(p_application->>'date_of_birth', '')::date,
    NULLIF(p_application->>'gender', ''),
    v_class_id,
    NULLIF(btrim(p_application->>'father_name'), ''),
    NULLIF(btrim(p_application->>'mother_name'), ''),
    v_parent_phone,
    NULLIF(btrim(p_application->>'emergency_contact'), ''),
    NULLIF(btrim(p_application->>'address'), ''),
    NULLIF(btrim(p_application->>'city'), ''),
    NULLIF(btrim(p_application->>'state'), ''),
    NULLIF(btrim(p_application->>'postal_code'), ''),
    NULLIF(btrim(p_application->>'previous_school'), ''),
    NULLIF(btrim(p_application->>'nationality'), ''),
    NULLIF(btrim(p_application->>'medical_information'), ''),
    NULLIF(btrim(p_application->>'notes'), '')
  )
  RETURNING id INTO v_application_id;

  RETURN jsonb_build_object(
    'application_id', v_application_id,
    'application_number', v_application_number,
    'academic_year_name', v_year_name,
    'created_at', now()
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.confirm_admission_application(
  p_application_id uuid,
  p_class_id uuid,
  p_section_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_application public.admission_applications%ROWTYPE;
  v_student_id uuid;
BEGIN
  SELECT * INTO v_application
  FROM public.admission_applications
  WHERE id = p_application_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Admission application was not found.';
  END IF;

  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.school_users su
    WHERE su.user_id = auth.uid()
      AND su.school_id = v_application.school_id
      AND su.is_active = true
      AND lower(su.role::text) IN ('owner', 'admin', 'principal', 'school_admin')
  ) THEN
    RAISE EXCEPTION 'Only an active school administrator can confirm admissions.'
      USING ERRCODE = '42501';
  END IF;
  IF v_application.status <> 'pending' THEN
    RAISE EXCEPTION 'This application has already been reviewed.';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM public.sections sec
    JOIN public.classes c ON c.id = sec.class_id
    WHERE sec.id = p_section_id
      AND sec.class_id = p_class_id
      AND sec.school_id = v_application.school_id
      AND c.school_id = v_application.school_id
  ) THEN
    RAISE EXCEPTION 'Select a section belonging to the confirmed class.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.academic_years ay
    WHERE ay.id = v_application.academic_year_id
      AND ay.school_id = v_application.school_id
  ) THEN
    RAISE EXCEPTION 'The application academic year is no longer available.';
  END IF;

  INSERT INTO public.students (
    school_id, academic_year_id, admission_no, first_name, middle_name,
    last_name, date_of_birth, gender, class_id, section_id, admission_date,
    status, address, city, state, postal_code, notes, father_name,
    mother_name, parent_phone, previous_school, nationality, emergency_contact
  )
  VALUES (
    v_application.school_id,
    v_application.academic_year_id,
    v_application.application_number,
    v_application.first_name,
    v_application.middle_name,
    v_application.last_name,
    v_application.date_of_birth,
    v_application.gender,
    p_class_id,
    p_section_id,
    CURRENT_DATE,
    'active',
    v_application.address,
    v_application.city,
    v_application.state,
    v_application.postal_code,
    v_application.notes,
    v_application.father_name,
    v_application.mother_name,
    v_application.parent_phone,
    v_application.previous_school,
    v_application.nationality,
    v_application.emergency_contact
  )
  RETURNING id INTO v_student_id;

  IF v_application.medical_information IS NOT NULL THEN
    INSERT INTO public.student_medical_details (student_id, school_id, medical_information)
    VALUES (v_student_id, v_application.school_id, v_application.medical_information);
  END IF;

  INSERT INTO public.academic_enrollments (
    school_id, student_id, academic_year_id, class_id, section_id,
    enrollment_status, created_by, updated_by
  )
  VALUES (
    v_application.school_id, v_student_id, v_application.academic_year_id,
    p_class_id, p_section_id, 'active', auth.uid(), auth.uid()
  );

  UPDATE public.admission_applications
  SET status = 'confirmed',
      student_id = v_student_id,
      updated_at = now()
  WHERE id = v_application.id;

  RETURN jsonb_build_object(
    'application_id', v_application.id,
    'student_id', v_student_id,
    'application_number', v_application.application_number
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.reject_admission_application(
  p_application_id uuid,
  p_decision_note text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_school_id uuid;
BEGIN
  SELECT school_id INTO v_school_id
  FROM public.admission_applications
  WHERE id = p_application_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Admission application was not found.';
  END IF;

  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.school_users su
    WHERE su.user_id = auth.uid()
      AND su.school_id = v_school_id
      AND su.is_active = true
      AND lower(su.role::text) IN ('owner', 'admin', 'principal', 'school_admin')
  ) THEN
    RAISE EXCEPTION 'Only an active school administrator can review admissions.'
      USING ERRCODE = '42501';
  END IF;

  UPDATE public.admission_applications
  SET status = 'rejected',
      decision_note = NULLIF(btrim(p_decision_note), ''),
      updated_at = now()
  WHERE id = p_application_id
    AND status = 'pending';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This application has already been reviewed.';
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.get_public_admission_form(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_admission_form(uuid) TO anon, authenticated;

REVOKE ALL ON FUNCTION public.get_school_admission_form(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_school_admission_form(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.save_admission_form(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_admission_form(uuid, uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.set_admission_form_enabled(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_admission_form_enabled(uuid, boolean) TO authenticated;

REVOKE ALL ON FUNCTION public.submit_public_admission_application(uuid, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_public_admission_application(uuid, jsonb) TO anon, authenticated;

REVOKE ALL ON FUNCTION public.confirm_admission_application(uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_admission_application(uuid, uuid, uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.reject_admission_application(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reject_admission_application(uuid, text) TO authenticated;

NOTIFY pgrst, 'reload schema';

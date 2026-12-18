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
  v_student_class_id uuid;
  v_fee_result jsonb;
BEGIN
  SELECT *
  INTO v_application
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

  IF v_application.status = 'confirmed' AND v_application.student_id IS NOT NULL THEN
    SELECT s.class_id
    INTO v_student_class_id
    FROM public.students s
    WHERE s.id = v_application.student_id
      AND s.school_id = v_application.school_id
      AND s.academic_year_id = v_application.academic_year_id;

    IF v_student_class_id IS NOT NULL THEN
      v_fee_result := public.assign_admission_mandatory_fees(
        v_application.school_id,
        v_application.student_id,
        v_application.academic_year_id,
        v_student_class_id
      );
    ELSE
      v_fee_result := jsonb_build_object('bill_id', NULL, 'added_count', 0);
    END IF;

    RETURN jsonb_build_object(
      'application_id', v_application.id,
      'student_id', v_application.student_id,
      'application_number', v_application.application_number,
      'fee_bill_id', v_fee_result->'bill_id',
      'fees_assigned', COALESCE((v_fee_result->>'added_count')::integer, 0),
      'already_confirmed', true
    );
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
    SELECT 1
    FROM public.academic_years ay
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
    v_application.school_id, v_application.academic_year_id,
    v_application.application_number, v_application.first_name,
    v_application.middle_name, v_application.last_name,
    v_application.date_of_birth,
    v_application.gender::public.gender_type,
    p_class_id, p_section_id, current_date, 'active', v_application.address,
    v_application.city, v_application.state, v_application.postal_code,
    v_application.notes, v_application.father_name, v_application.mother_name,
    v_application.parent_phone, v_application.previous_school,
    v_application.nationality, v_application.emergency_contact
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

  v_fee_result := public.assign_admission_mandatory_fees(
    v_application.school_id,
    v_student_id,
    v_application.academic_year_id,
    p_class_id
  );

  UPDATE public.admission_applications
  SET status = 'confirmed',
      student_id = v_student_id,
      updated_at = now()
  WHERE id = v_application.id;

  RETURN jsonb_build_object(
    'application_id', v_application.id,
    'student_id', v_student_id,
    'application_number', v_application.application_number,
    'fee_bill_id', v_fee_result->'bill_id',
    'fees_assigned', COALESCE((v_fee_result->>'added_count')::integer, 0),
    'already_confirmed', false
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.confirm_admission_application(uuid, uuid, uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_admission_application(uuid, uuid, uuid)
  TO authenticated;

NOTIFY pgrst, 'reload schema';

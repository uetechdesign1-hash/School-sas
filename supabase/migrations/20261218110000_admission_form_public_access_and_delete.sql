CREATE OR REPLACE FUNCTION public.delete_admission_application(
  p_application_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_school_id uuid;
  v_student_id uuid;
  v_file_count integer := 0;
  v_prefix text;
BEGIN
  SELECT school_id, student_id
  INTO v_school_id, v_student_id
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
    RAISE EXCEPTION 'Only an active school administrator can delete applications.'
      USING ERRCODE = '42501';
  END IF;

  v_prefix := v_school_id::text || '/' || p_application_id::text || '/';

  DELETE FROM storage.objects
  WHERE bucket_id = 'admission-applications'
    AND left(name, length(v_prefix)) = v_prefix;
  GET DIAGNOSTICS v_file_count = ROW_COUNT;

  DELETE FROM public.admission_applications
  WHERE id = p_application_id
    AND school_id = v_school_id;

  RETURN jsonb_build_object(
    'application_id', p_application_id,
    'deleted_files', v_file_count,
    'student_id', v_student_id
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.delete_admission_application(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_admission_application(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';

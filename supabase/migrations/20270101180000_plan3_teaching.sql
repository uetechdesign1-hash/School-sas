-- Plan 3 records are independent of assignment rows: handovers never delete history.
CREATE TABLE public.plan3_teaching_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  academic_year_id uuid NOT NULL,
  class_id uuid NOT NULL,
  section_id uuid,
  student_id uuid,
  kind text NOT NULL CHECK (kind IN ('attendance', 'homework', 'marks', 'lesson_plan', 'message')),
  title text NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 200),
  body text NOT NULL CHECK (length(body) <= 5000),
  marks_obtained numeric(10,2),
  marks_max numeric(10,2),
  record_date date NOT NULL,
  published boolean NOT NULL DEFAULT false,
  author_id uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (kind NOT IN ('attendance', 'marks', 'message') OR student_id IS NOT NULL),
  CHECK (kind <> 'message' OR published),
  CHECK ((kind = 'marks' AND marks_obtained IS NOT NULL AND marks_max IS NOT NULL AND marks_max > 0 AND marks_obtained BETWEEN 0 AND marks_max)
    OR (kind <> 'marks' AND marks_obtained IS NULL AND marks_max IS NULL))
);

CREATE INDEX plan3_teaching_scope ON public.plan3_teaching_records
  (school_id, academic_year_id, class_id, section_id, student_id);
CREATE UNIQUE INDEX plan3_one_attendance_per_day ON public.plan3_teaching_records
  (school_id, academic_year_id, student_id, record_date) WHERE kind = 'attendance';
ALTER TABLE public.plan3_teaching_records ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.plan3_teaching_records FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.plan3_teaching_records TO service_role;

CREATE FUNCTION public.plan3_lock_teacher_scope(
  p_actor uuid, p_school uuid, p_year uuid, p_class uuid, p_section uuid
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_today date := (now() AT TIME ZONE 'UTC')::date;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.schools s WHERE s.id = p_school AND s.status::text = 'active'
      AND s.enabled_modules @> ARRAY['parent_portal']::text[]
      AND (s.expires_on IS NULL OR s.expires_on >= v_today)
      AND EXISTS (SELECT 1 FROM public.school_subscriptions sub WHERE sub.school_id = s.id
        AND sub.status::text = 'active' AND sub.started_on <= v_today AND sub.expires_on >= v_today)
  ) THEN RAISE EXCEPTION 'Parent Portal is not active for this school.' USING ERRCODE = '42501'; END IF;

  -- The assignment RPC takes an exclusive lock on the same class row.
  PERFORM 1 FROM public.classes WHERE id = p_class AND school_id = p_school FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Class not found.' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.staff st
    JOIN public.class_teacher_assignments a ON a.staff_id = st.id AND a.school_id = st.school_id
    JOIN public.school_users su ON su.user_id = st.user_id AND su.school_id = st.school_id
    WHERE st.user_id = p_actor AND st.school_id = p_school AND st.status::text = 'active'
      AND su.is_active = true AND lower(trim(su.role::text)) IN ('staff', 'teacher', 'employee')
      AND a.academic_year_id = p_year AND a.class_id = p_class
      AND a.section_id IS NOT DISTINCT FROM p_section AND a.unassigned_at IS NULL
  ) THEN RAISE EXCEPTION 'An active class teacher assignment is required.' USING ERRCODE = '42501'; END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.plan3_lock_teacher_scope(uuid,uuid,uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.plan3_teacher_read(
  p_actor uuid, p_school uuid, p_year uuid, p_class uuid, p_section uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_students jsonb; v_records jsonb;
BEGIN
  PERFORM public.plan3_lock_teacher_scope(p_actor, p_school, p_year, p_class, p_section);
  SELECT coalesce(jsonb_agg(to_jsonb(s) ORDER BY s.first_name, s.id), '[]'::jsonb) INTO v_students
  FROM (SELECT id, first_name, middle_name, last_name, admission_no FROM public.students
    WHERE school_id = p_school AND academic_year_id = p_year AND class_id = p_class
      AND section_id IS NOT DISTINCT FROM p_section) s;
  SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.created_at DESC, r.id), '[]'::jsonb) INTO v_records
  FROM public.plan3_teaching_records r WHERE r.school_id = p_school AND r.academic_year_id = p_year
    AND r.class_id = p_class AND r.section_id IS NOT DISTINCT FROM p_section
    AND (r.student_id IS NULL OR EXISTS (SELECT 1 FROM public.students s WHERE s.id = r.student_id
      AND s.school_id = p_school AND s.academic_year_id = p_year AND s.class_id = p_class
      AND s.section_id IS NOT DISTINCT FROM p_section));
  RETURN jsonb_build_object('students', v_students, 'records', v_records);
END;
$$;
REVOKE ALL ON FUNCTION public.plan3_teacher_read(uuid,uuid,uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.plan3_teacher_read(uuid,uuid,uuid,uuid,uuid) TO service_role;

CREATE FUNCTION public.plan3_teacher_write(
  p_actor uuid, p_school uuid, p_year uuid, p_class uuid, p_section uuid,
  p_id uuid, p_student uuid, p_kind text, p_title text, p_body text, p_date date, p_published boolean,
  p_marks_obtained numeric, p_marks_max numeric
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_id uuid;
BEGIN
  PERFORM public.plan3_lock_teacher_scope(p_actor, p_school, p_year, p_class, p_section);
  IF p_kind IS NULL OR p_kind NOT IN ('attendance','homework','marks','lesson_plan','message')
    OR p_title IS NULL OR length(trim(p_title)) NOT BETWEEN 1 AND 200
    OR p_body IS NULL OR length(p_body) > 5000 OR p_date IS NULL OR p_published IS NULL
    OR (p_kind IN ('attendance','marks','message') AND p_student IS NULL)
    OR (p_kind = 'message' AND NOT p_published)
    OR (p_kind = 'message' AND length(trim(p_body)) = 0)
    OR (p_kind = 'attendance' AND p_title NOT IN ('Present','Absent','Late','Excused'))
    OR (p_kind = 'marks' AND (p_marks_obtained IS NULL OR p_marks_max IS NULL OR p_marks_max <= 0
      OR p_marks_obtained < 0 OR p_marks_obtained > p_marks_max))
    OR (p_kind <> 'marks' AND (p_marks_obtained IS NOT NULL OR p_marks_max IS NOT NULL))
  THEN RAISE EXCEPTION 'Invalid teaching record.' USING ERRCODE = '22023'; END IF;
  IF p_student IS NOT NULL THEN
    PERFORM 1 FROM public.students WHERE id = p_student AND school_id = p_school
      AND academic_year_id = p_year AND class_id = p_class AND section_id IS NOT DISTINCT FROM p_section FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Student is not in this assignment.' USING ERRCODE = '42501'; END IF;
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.plan3_teaching_records
      (school_id, academic_year_id, class_id, section_id, student_id, kind, title, body, record_date, published, author_id, marks_obtained, marks_max)
    VALUES (p_school, p_year, p_class, p_section, p_student, p_kind, trim(p_title), p_body, p_date, p_published, p_actor, p_marks_obtained, p_marks_max)
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.plan3_teaching_records SET title = trim(p_title), body = p_body,
      record_date = p_date, published = p_published, marks_obtained = p_marks_obtained, marks_max = p_marks_max, updated_at = now()
    WHERE id = p_id AND school_id = p_school AND academic_year_id = p_year AND class_id = p_class
      AND section_id IS NOT DISTINCT FROM p_section AND student_id IS NOT DISTINCT FROM p_student
      AND kind = p_kind AND kind <> 'message' RETURNING id INTO v_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Record not found in this assignment.' USING ERRCODE = '42501'; END IF;
  END IF;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.plan3_teacher_write(uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,text,text,date,boolean,numeric,numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.plan3_teacher_write(uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,text,text,date,boolean,numeric,numeric) TO service_role;

CREATE TABLE public.plan3_publications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  student_id uuid,
  kind text NOT NULL CHECK (kind IN ('progress', 'schedule', 'circular', 'fee_reminder', 'event')),
  title text NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 200),
  body text NOT NULL CHECK (length(body) <= 5000),
  record_date date NOT NULL,
  published boolean NOT NULL DEFAULT false,
  author_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (kind NOT IN ('progress', 'fee_reminder') OR student_id IS NOT NULL)
);
CREATE INDEX plan3_publications_scope ON public.plan3_publications (school_id, student_id, published);
ALTER TABLE public.plan3_publications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.plan3_publications FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.plan3_publications TO service_role;

CREATE FUNCTION public.plan3_admin_write(
  p_actor uuid, p_school uuid, p_id uuid, p_student uuid, p_kind text,
  p_title text, p_body text, p_date date, p_published boolean
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_id uuid; v_today date := (now() AT TIME ZONE 'UTC')::date;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.user_profiles WHERE id = p_actor AND platform_role::text = 'super_admin' AND is_active = true)
    AND NOT EXISTS (SELECT 1 FROM public.school_users WHERE user_id = p_actor AND school_id = p_school
      AND is_active = true AND lower(trim(role::text)) IN ('owner','admin','principal','school_admin'))
  THEN RAISE EXCEPTION 'School administrator access required.' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.schools s WHERE s.id = p_school AND s.status::text = 'active'
    AND s.enabled_modules @> ARRAY['parent_portal']::text[] AND (s.expires_on IS NULL OR s.expires_on >= v_today)
    AND EXISTS (SELECT 1 FROM public.school_subscriptions sub WHERE sub.school_id = s.id
      AND sub.status::text = 'active' AND sub.started_on <= v_today AND sub.expires_on >= v_today))
  THEN RAISE EXCEPTION 'Parent Portal is not active.' USING ERRCODE = '42501'; END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('progress','schedule','circular','fee_reminder','event')
    OR p_title IS NULL OR length(trim(p_title)) NOT BETWEEN 1 AND 200
    OR p_body IS NULL OR length(p_body) > 5000 OR p_date IS NULL OR p_published IS NULL
    OR (p_kind IN ('progress','fee_reminder') AND p_student IS NULL)
  THEN RAISE EXCEPTION 'Invalid publication.' USING ERRCODE = '22023'; END IF;
  IF p_student IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.students WHERE id = p_student AND school_id = p_school)
  THEN RAISE EXCEPTION 'Student is not in this school.' USING ERRCODE = '42501'; END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.plan3_publications (school_id, student_id, kind, title, body, record_date, published, author_id)
    VALUES (p_school, p_student, p_kind, trim(p_title), p_body, p_date, p_published, p_actor)
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.plan3_publications SET title = trim(p_title), body = p_body, record_date = p_date,
      published = p_published, updated_at = now()
    WHERE id = p_id AND school_id = p_school AND student_id IS NOT DISTINCT FROM p_student AND kind = p_kind
    RETURNING id INTO v_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Publication not found.' USING ERRCODE = '42501'; END IF;
  END IF;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.plan3_admin_write(uuid,uuid,uuid,uuid,text,text,text,date,boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.plan3_admin_write(uuid,uuid,uuid,uuid,text,text,text,date,boolean) TO service_role;

CREATE FUNCTION public.plan3_parent_message(p_actor uuid, p_student uuid, p_title text, p_body text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_student public.students%ROWTYPE; v_id uuid; v_today date := (now() AT TIME ZONE 'UTC')::date;
BEGIN
  IF p_title IS NULL OR length(trim(p_title)) NOT BETWEEN 1 AND 200 OR p_body IS NULL OR length(trim(p_body)) NOT BETWEEN 1 AND 5000
  THEN RAISE EXCEPTION 'Invalid message.' USING ERRCODE = '22023'; END IF;
  SELECT s.* INTO v_student FROM public.students s
    JOIN public.parent_students ps ON ps.student_id = s.id
    JOIN public.parent_accounts pa ON pa.user_id = ps.parent_user_id
    WHERE s.id = p_student AND ps.parent_user_id = p_actor AND pa.is_active = true AND pa.must_change_password = false
    FOR SHARE OF s;
  IF NOT FOUND THEN RAISE EXCEPTION 'Student access required.' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.schools s WHERE s.id = v_student.school_id AND s.status::text = 'active'
    AND s.enabled_modules @> ARRAY['parent_portal']::text[] AND (s.expires_on IS NULL OR s.expires_on >= v_today)
    AND EXISTS (SELECT 1 FROM public.school_subscriptions sub WHERE sub.school_id = s.id
      AND sub.status::text = 'active' AND sub.started_on <= v_today AND sub.expires_on >= v_today))
  THEN RAISE EXCEPTION 'Parent Portal is not active.' USING ERRCODE = '42501'; END IF;
  PERFORM 1 FROM public.classes WHERE id = v_student.class_id AND school_id = v_student.school_id FOR SHARE;
  IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM public.class_teacher_assignments a
    JOIN public.staff st ON st.id = a.staff_id AND st.school_id = a.school_id AND st.status::text = 'active'
    JOIN public.school_users su ON su.user_id = st.user_id AND su.school_id = st.school_id
      AND su.is_active = true AND lower(trim(su.role::text)) IN ('staff', 'teacher', 'employee')
    WHERE a.school_id = v_student.school_id AND a.academic_year_id = v_student.academic_year_id
      AND a.class_id = v_student.class_id AND a.section_id IS NOT DISTINCT FROM v_student.section_id AND a.unassigned_at IS NULL)
  THEN RAISE EXCEPTION 'No active class teacher.' USING ERRCODE = '42501'; END IF;
  INSERT INTO public.plan3_teaching_records
    (school_id, academic_year_id, class_id, section_id, student_id, kind, title, body, record_date, published, author_id)
  VALUES (v_student.school_id, v_student.academic_year_id, v_student.class_id, v_student.section_id,
    v_student.id, 'message', trim(p_title), p_body, v_today, true, p_actor) RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.plan3_parent_message(uuid,uuid,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.plan3_parent_message(uuid,uuid,text,text) TO service_role;

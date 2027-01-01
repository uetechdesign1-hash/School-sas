BEGIN;

CREATE TABLE public.class_teacher_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  academic_year_id uuid NOT NULL,
  class_id uuid NOT NULL,
  section_id uuid,
  staff_id uuid NOT NULL,
  academic_year_name text NOT NULL,
  class_name text NOT NULL,
  section_name text,
  staff_name text NOT NULL,
  assigned_by uuid NOT NULL,
  assigned_at timestamptz NOT NULL DEFAULT now(),
  unassigned_by uuid,
  unassigned_at timestamptz,
  unassignment_reason text,
  CHECK (unassigned_at IS NOT NULL OR (unassigned_by IS NULL AND unassignment_reason IS NULL))
);

CREATE UNIQUE INDEX class_teacher_one_active_whole_class
  ON public.class_teacher_assignments (school_id, academic_year_id, class_id)
  WHERE unassigned_at IS NULL AND section_id IS NULL;
CREATE UNIQUE INDEX class_teacher_one_active_section
  ON public.class_teacher_assignments (school_id, academic_year_id, class_id, section_id)
  WHERE unassigned_at IS NULL AND section_id IS NOT NULL;
CREATE INDEX class_teacher_staff_active
  ON public.class_teacher_assignments (school_id, staff_id, academic_year_id)
  WHERE unassigned_at IS NULL;

ALTER TABLE public.class_teacher_assignments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.class_teacher_assignments FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.class_teacher_assignments TO service_role;

CREATE TABLE public.class_teacher_assignment_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  academic_year_id uuid NOT NULL,
  class_id uuid NOT NULL,
  section_id uuid,
  staff_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.class_teacher_assignment_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.class_teacher_assignment_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.class_teacher_assignment_events TO authenticated;
GRANT SELECT, INSERT ON public.class_teacher_assignment_events TO service_role;

CREATE FUNCTION public.can_receive_class_teacher_event(
  p_school_id uuid, p_year_id uuid, p_class_id uuid, p_section_id uuid, p_staff_id uuid
) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.schools s
    WHERE s.id = p_school_id AND s.status::text = 'active'
      AND s.enabled_modules @> ARRAY['parent_portal']::text[]
      AND (s.expires_on IS NULL OR s.expires_on >= (now() AT TIME ZONE 'UTC')::date)
      AND EXISTS (
        SELECT 1 FROM public.school_subscriptions sub
        WHERE sub.school_id = s.id AND sub.status::text = 'active'
          AND sub.started_on <= (now() AT TIME ZONE 'UTC')::date
          AND sub.expires_on >= (now() AT TIME ZONE 'UTC')::date
      )
  ) AND (
    EXISTS (
      SELECT 1 FROM public.staff st
      JOIN public.school_users su ON su.user_id = st.user_id AND su.school_id = st.school_id
      WHERE st.id = p_staff_id AND st.school_id = p_school_id AND st.user_id = auth.uid()
        AND st.status::text = 'active' AND su.is_active = true
    )
    OR EXISTS (
      SELECT 1 FROM public.parent_accounts pa
      JOIN public.parent_students ps ON ps.parent_user_id = pa.user_id
      JOIN public.students st ON st.id = ps.student_id
      WHERE pa.user_id = auth.uid() AND pa.is_active = true
        AND st.school_id = p_school_id AND st.academic_year_id = p_year_id
        AND st.class_id = p_class_id AND st.section_id IS NOT DISTINCT FROM p_section_id
    )
  );
$$;
REVOKE ALL ON FUNCTION public.can_receive_class_teacher_event(uuid, uuid, uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_receive_class_teacher_event(uuid, uuid, uuid, uuid, uuid) TO authenticated;

CREATE POLICY class_teacher_event_recipient ON public.class_teacher_assignment_events
  FOR SELECT TO authenticated USING (
    public.can_receive_class_teacher_event(school_id, academic_year_id, class_id, section_id, staff_id)
  );

CREATE FUNCTION public.set_class_teacher_assignment(
  p_actor_id uuid, p_school_id uuid, p_year_id uuid, p_class_id uuid,
  p_section_id uuid, p_staff_id uuid, p_expected_assignment_id uuid, p_reason text
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  v_old public.class_teacher_assignments%ROWTYPE;
  v_new_id uuid;
  v_today date := (now() AT TIME ZONE 'UTC')::date;
  v_year_name text;
  v_class_name text;
  v_section_name text;
  v_staff_name text;
BEGIN
  IF p_actor_id IS NULL OR p_school_id IS NULL OR p_year_id IS NULL OR p_class_id IS NULL
     OR (p_reason IS NOT NULL AND length(p_reason) > 500) THEN
    RAISE EXCEPTION 'Invalid assignment request.' USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.user_profiles
    WHERE id = p_actor_id AND platform_role::text = 'super_admin' AND is_active = true
  ) AND NOT EXISTS (
    SELECT 1 FROM public.school_users
    WHERE user_id = p_actor_id AND school_id = p_school_id AND is_active = true
      AND lower(trim(role::text)) IN ('owner', 'admin', 'principal', 'school_admin')
  ) THEN
    RAISE EXCEPTION 'School administrator access required.' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.schools s
    WHERE s.id = p_school_id AND s.status::text = 'active'
      AND s.enabled_modules @> ARRAY['parent_portal']::text[]
      AND (s.expires_on IS NULL OR s.expires_on >= v_today)
      AND EXISTS (
        SELECT 1 FROM public.school_subscriptions sub
        WHERE sub.school_id = s.id AND sub.status::text = 'active'
          AND sub.started_on <= v_today AND sub.expires_on >= v_today
      )
  ) THEN
    RAISE EXCEPTION 'Parent Portal is not active for this school.' USING ERRCODE = '42501';
  END IF;

  SELECT name INTO v_year_name FROM public.academic_years
      WHERE id = p_year_id AND school_id = p_school_id AND archived_at IS NULL FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Academic year not found or archived.' USING ERRCODE = '22023';
  END IF;

  SELECT name INTO v_class_name FROM public.classes WHERE id = p_class_id AND school_id = p_school_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Class not found in this school.' USING ERRCODE = '22023'; END IF;
  IF p_section_id IS NOT NULL THEN
    SELECT name INTO v_section_name FROM public.sections
      WHERE id = p_section_id AND class_id = p_class_id AND school_id = p_school_id FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Section not found in this class.' USING ERRCODE = '22023'; END IF;
  END IF;

  SELECT * INTO v_old FROM public.class_teacher_assignments
    WHERE school_id = p_school_id AND academic_year_id = p_year_id AND class_id = p_class_id
      AND section_id IS NOT DISTINCT FROM p_section_id AND unassigned_at IS NULL
    FOR UPDATE;
  IF v_old.id IS DISTINCT FROM p_expected_assignment_id THEN
    RAISE EXCEPTION 'Assignment changed. Reload and try again.' USING ERRCODE = '40001';
  END IF;
  IF p_staff_id IS NULL AND v_old.id IS NULL THEN
    RAISE EXCEPTION 'There is no active assignment to remove.' USING ERRCODE = '22023';
  END IF;
  IF p_staff_id IS NOT NULL THEN
    SELECT trim(concat_ws(' ', first_name, middle_name, last_name)) INTO v_staff_name FROM public.staff
        WHERE id = p_staff_id AND school_id = p_school_id AND status::text = 'active' FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Choose an active staff member from this school.' USING ERRCODE = '22023';
    END IF;
    IF p_section_id IS NULL AND EXISTS (SELECT 1 FROM public.sections WHERE class_id = p_class_id AND school_id = p_school_id) THEN
      RAISE EXCEPTION 'Choose a section for a class with sections.' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.class_teacher_assignments
      WHERE school_id = p_school_id AND academic_year_id = p_year_id AND class_id = p_class_id
        AND unassigned_at IS NULL AND id IS DISTINCT FROM v_old.id
        AND (section_id IS NULL OR p_section_id IS NULL)
    ) THEN
      RAISE EXCEPTION 'Remove the conflicting whole-class assignment first.' USING ERRCODE = '23505';
    END IF;
    IF v_old.staff_id = p_staff_id THEN RETURN v_old.id; END IF;
  END IF;

  IF v_old.id IS NOT NULL THEN
    UPDATE public.class_teacher_assignments
      SET unassigned_at = now(), unassigned_by = p_actor_id, unassignment_reason = NULLIF(trim(p_reason), '')
      WHERE id = v_old.id;
    INSERT INTO public.class_teacher_assignment_events (school_id, academic_year_id, class_id, section_id, staff_id)
      VALUES (p_school_id, p_year_id, p_class_id, p_section_id, v_old.staff_id);
  END IF;
  IF p_staff_id IS NOT NULL THEN
    INSERT INTO public.class_teacher_assignments (school_id, academic_year_id, class_id, section_id, staff_id, assigned_by,
      academic_year_name, class_name, section_name, staff_name)
      VALUES (p_school_id, p_year_id, p_class_id, p_section_id, p_staff_id, p_actor_id,
        v_year_name, v_class_name, v_section_name, v_staff_name)
      RETURNING id INTO v_new_id;
    INSERT INTO public.class_teacher_assignment_events (school_id, academic_year_id, class_id, section_id, staff_id)
      VALUES (p_school_id, p_year_id, p_class_id, p_section_id, p_staff_id);
  END IF;
  RETURN v_new_id;
END;
$$;

REVOKE ALL ON FUNCTION public.set_class_teacher_assignment(uuid, uuid, uuid, uuid, uuid, uuid, uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_class_teacher_assignment(uuid, uuid, uuid, uuid, uuid, uuid, uuid, text)
  TO service_role;

CREATE FUNCTION public.close_whole_class_teacher_on_section_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  v_old public.class_teacher_assignments%ROWTYPE;
BEGIN
  FOR v_old IN
    SELECT * FROM public.class_teacher_assignments
    WHERE school_id = NEW.school_id AND class_id = NEW.class_id
      AND section_id IS NULL AND unassigned_at IS NULL
    FOR UPDATE
  LOOP
    UPDATE public.class_teacher_assignments
      SET unassigned_at = now(), unassigned_by = auth.uid(),
          unassignment_reason = 'Class was divided into sections.'
      WHERE id = v_old.id;
    INSERT INTO public.class_teacher_assignment_events (school_id, academic_year_id, class_id, section_id, staff_id)
      VALUES (v_old.school_id, v_old.academic_year_id, v_old.class_id, NULL, v_old.staff_id);
  END LOOP;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.close_whole_class_teacher_on_section_insert() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER close_whole_class_teacher_on_section_insert
  AFTER INSERT ON public.sections FOR EACH ROW
  EXECUTE FUNCTION public.close_whole_class_teacher_on_section_insert();

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    RAISE EXCEPTION 'Supabase Realtime publication is required for class teacher updates.';
  END IF;
  ALTER PUBLICATION supabase_realtime ADD TABLE public.class_teacher_assignment_events;
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;

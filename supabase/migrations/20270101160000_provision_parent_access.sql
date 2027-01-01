BEGIN;

CREATE OR REPLACE FUNCTION public.provision_parent_access(
  p_actor_id uuid,
  p_school_id uuid,
  p_parent_user_id uuid,
  p_mobile text,
  p_student_ids uuid[],
  p_new_account boolean
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_count integer;
  v_linked integer;
  v_today date := (now() AT TIME ZONE 'UTC')::date;
BEGIN
  IF p_actor_id IS NULL OR p_school_id IS NULL OR p_parent_user_id IS NULL
     OR p_mobile IS NULL OR p_mobile !~ '^[0-9]{10}$'
     OR p_new_account IS NULL OR p_student_ids IS NULL
     OR cardinality(p_student_ids) < 1 OR cardinality(p_student_ids) > 100
     OR array_position(p_student_ids, NULL::uuid) IS NOT NULL
     OR (SELECT count(DISTINCT id) FROM unnest(p_student_ids) AS id) <> cardinality(p_student_ids)
  THEN
    RAISE EXCEPTION 'Invalid parent provisioning request.' USING ERRCODE = '22023';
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

  SELECT count(*) INTO v_count FROM public.students
  WHERE school_id = p_school_id AND id = ANY(p_student_ids);
  IF v_count <> cardinality(p_student_ids) THEN
    RAISE EXCEPTION 'All students must belong to the selected school.' USING ERRCODE = '42501';
  END IF;

  IF p_new_account THEN
    INSERT INTO public.parent_accounts (user_id, mobile, must_change_password, is_active)
    VALUES (p_parent_user_id, p_mobile, true, true);
  ELSE
    PERFORM 1 FROM public.parent_accounts
    WHERE user_id = p_parent_user_id AND mobile = p_mobile AND is_active = true
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Parent account is inactive or no longer available.' USING ERRCODE = '42501';
    END IF;
  END IF;

  INSERT INTO public.parent_students (parent_user_id, student_id)
  SELECT p_parent_user_id, id FROM unnest(p_student_ids) AS id
  ON CONFLICT (parent_user_id, student_id) DO NOTHING;
  GET DIAGNOSTICS v_linked = ROW_COUNT;
  RETURN v_linked;
END;
$$;

REVOKE ALL ON FUNCTION public.provision_parent_access(uuid, uuid, uuid, text, uuid[], boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.provision_parent_access(uuid, uuid, uuid, text, uuid[], boolean)
  TO service_role;

COMMIT;

ALTER TABLE public.schools
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
  ADD COLUMN IF NOT EXISTS deleted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.director_groups
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

ALTER TABLE public.director_groups
  ALTER COLUMN director_user_id DROP NOT NULL,
  ALTER COLUMN created_by DROP NOT NULL;

ALTER TABLE public.director_groups
  DROP CONSTRAINT IF EXISTS director_groups_director_user_id_fkey,
  DROP CONSTRAINT IF EXISTS director_groups_director_user_id_key,
  DROP CONSTRAINT IF EXISTS director_groups_created_by_fkey,
  ADD CONSTRAINT director_groups_director_user_id_fkey
    FOREIGN KEY (director_user_id) REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD CONSTRAINT director_groups_created_by_fkey
    FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX IF NOT EXISTS director_groups_one_per_director
  ON public.director_groups (director_user_id)
  WHERE director_user_id IS NOT NULL;

ALTER TABLE public.director_group_schools
  ALTER COLUMN created_by DROP NOT NULL;
ALTER TABLE public.director_group_schools
  DROP CONSTRAINT IF EXISTS director_group_schools_created_by_fkey,
  ADD CONSTRAINT director_group_schools_created_by_fkey
    FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS public.scb_recycle_bin (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  record_type text NOT NULL CHECK (record_type IN ('school', 'director')),
  record_id uuid NOT NULL,
  group_id uuid,
  deleted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  deleted_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '30 days'),
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  UNIQUE (record_type, record_id)
);

CREATE INDEX IF NOT EXISTS scb_recycle_bin_expiry_idx
  ON public.scb_recycle_bin (expires_at);

ALTER TABLE public.scb_recycle_bin ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.scb_recycle_bin FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.scb_recycle_bin TO authenticated;

DROP POLICY IF EXISTS scb_recycle_bin_super_admin_select ON public.scb_recycle_bin;
CREATE POLICY scb_recycle_bin_super_admin_select
  ON public.scb_recycle_bin
  FOR SELECT TO authenticated
  USING (public.is_super_admin());

CREATE TABLE IF NOT EXISTS public.director_group_mous (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES public.director_groups(id) ON DELETE CASCADE,
  version integer NOT NULL CHECK (version >= 1),
  mou_number text NOT NULL UNIQUE,
  terms_version_id uuid NOT NULL REFERENCES public.mou_terms_versions(id),
  terms_version integer NOT NULL CHECK (terms_version >= 1),
  total_amount numeric(18,2) NOT NULL CHECK (total_amount >= 0),
  school_count integer NOT NULL CHECK (school_count >= 1),
  snapshot jsonb NOT NULL,
  content_hash text NOT NULL CHECK (content_hash ~ '^[0-9a-f]{64}$'),
  generated_by uuid NOT NULL REFERENCES auth.users(id),
  generated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (group_id, version)
);

CREATE INDEX IF NOT EXISTS director_group_mous_group_idx
  ON public.director_group_mous (group_id, version DESC);

CREATE TRIGGER director_group_mous_immutable
  BEFORE UPDATE OR DELETE ON public.director_group_mous
  FOR EACH ROW EXECUTE FUNCTION public.business_immutable_row();

ALTER TABLE public.director_group_mous ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.director_group_mous FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.director_group_mous TO authenticated;

DROP POLICY IF EXISTS director_group_mous_select ON public.director_group_mous;
CREATE POLICY director_group_mous_select
  ON public.director_group_mous
  FOR SELECT TO authenticated
  USING (
    public.is_super_admin()
    OR EXISTS (
      SELECT 1 FROM public.director_groups dg
      WHERE dg.id = director_group_mous.group_id
        AND dg.created_by = auth.uid()
        AND public.is_active_sales_rep()
        AND dg.deleted_at IS NULL
        AND NOT EXISTS (
          SELECT 1
          FROM public.director_group_schools dgs
          JOIN public.schools s ON s.id = dgs.school_id AND s.deleted_at IS NULL
          WHERE dgs.group_id = dg.id
            AND NOT public.rep_owns_school(dgs.school_id)
        )
    )
  );

CREATE OR REPLACE FUNCTION public.is_school_creator()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT auth.uid() IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM public.user_profiles up
      WHERE up.id = auth.uid()
        AND up.platform_role::text IN ('super_admin', 'sales_rep', 'school_director')
        AND up.is_active = true
    )
    AND (
      public.is_super_admin()
      OR public.is_active_sales_rep()
      OR EXISTS (
        SELECT 1 FROM public.director_groups dg
        WHERE dg.director_user_id = auth.uid() AND dg.deleted_at IS NULL
      )
    );
$$;

CREATE OR REPLACE FUNCTION public.business_require_creator()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_school_creator() THEN
    RAISE EXCEPTION 'An active Super Admin, Sales Representative, or School Director is required.'
      USING ERRCODE = '42501';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.schools_require_sale_workflow()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL
     AND NOT public.is_super_admin()
     AND (
       public.is_active_sales_rep()
       OR EXISTS (
         SELECT 1 FROM public.user_profiles up
         WHERE up.id = auth.uid()
           AND up.platform_role::text = 'school_director'
           AND up.is_active = true
       )
     )
     AND current_setting('app.school_sale_rpc', true) IS DISTINCT FROM 'on'
  THEN
    RAISE EXCEPTION 'Sales Representatives and Directors create schools only through the approved school workflow.'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.rep_owns_school(p_school_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT public.is_active_sales_rep()
    AND EXISTS (
      SELECT 1
      FROM public.school_sales_ownership o
      JOIN public.schools s ON s.id = o.school_id
      WHERE o.school_id = p_school_id
        AND o.current_rep_id = auth.uid()
        AND s.deleted_at IS NULL
    );
$$;

CREATE OR REPLACE FUNCTION public.business_sales_group_mou_access(p_group_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT public.is_active_sales_rep()
    AND EXISTS (
      SELECT 1 FROM public.director_groups dg
      WHERE dg.id = p_group_id
        AND dg.created_by = auth.uid()
        AND dg.deleted_at IS NULL
    )
    AND NOT EXISTS (
      SELECT 1
      FROM public.director_group_schools dgs
      JOIN public.schools s ON s.id = dgs.school_id AND s.deleted_at IS NULL
      WHERE dgs.group_id = p_group_id
        AND NOT public.rep_owns_school(dgs.school_id)
    );
$$;

REVOKE ALL ON FUNCTION public.business_sales_group_mou_access(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.business_sales_group_mou_access(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.business_school_is_active(p_school_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.schools s
    WHERE s.id = p_school_id AND s.deleted_at IS NULL AND NOT s.is_platform_internal
  );
$$;

REVOKE ALL ON FUNCTION public.business_school_is_active(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.business_school_is_active(uuid) TO authenticated;

DO $$
DECLARE
  v_table text;
  v_tables text[] := ARRAY[
    'school_subscriptions',
    'school_subscription_history',
    'billing_count_confirmations',
    'school_mous',
    'school_invoices',
    'school_payments',
    'payment_reversals',
    'school_sales_ownership',
    'school_sales_assignments'
  ];
BEGIN
  FOREACH v_table IN ARRAY v_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_table);
    EXECUTE format('DROP POLICY IF EXISTS business_active_school_guard ON public.%I', v_table);
    EXECUTE format(
      'CREATE POLICY business_active_school_guard ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING (public.business_school_is_active(school_id))',
      v_table
    );
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.business_require_school_access(p_school_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.schools s WHERE s.id = p_school_id AND s.deleted_at IS NULL
  ) OR NOT (
    public.is_super_admin()
    OR public.rep_owns_school(p_school_id)
    OR EXISTS (
      SELECT 1 FROM public.director_groups dg
      JOIN public.director_group_schools dgs ON dgs.group_id = dg.id
      WHERE dgs.school_id = p_school_id
        AND dg.director_user_id = auth.uid()
        AND dg.deleted_at IS NULL
        AND EXISTS (
          SELECT 1 FROM public.user_profiles up
          WHERE up.id = auth.uid()
            AND up.platform_role::text = 'school_director'
            AND up.is_active = true
        )
    )
  ) THEN
    RAISE EXCEPTION 'You do not have access to this active school.' USING ERRCODE = '42501';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.business_job_access(p_job public.business_provisioning_jobs)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;
  IF public.is_super_admin() THEN RETURN; END IF;
  IF p_job.job_type = 'school_owner'
     AND p_job.created_by = auth.uid()
     AND (
       public.rep_owns_school(p_job.subject_id)
       OR EXISTS (
         SELECT 1 FROM public.director_groups dg
         JOIN public.director_group_schools dgs ON dgs.group_id = dg.id
         JOIN public.schools s ON s.id = dgs.school_id
         WHERE dgs.school_id = p_job.subject_id
           AND dg.director_user_id = auth.uid()
           AND dg.deleted_at IS NULL
           AND s.deleted_at IS NULL
       )
     )
  THEN RETURN; END IF;
  RAISE EXCEPTION 'You do not have access to this provisioning job.' USING ERRCODE = '42501';
END;
$$;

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
    AND dg.deleted_at IS NULL
    AND up.is_active = true
    AND up.platform_role::text = 'school_director';
  IF v_group_id IS NULL THEN
    RAISE EXCEPTION 'Active School Director access is required.'
      USING ERRCODE = '42501';
  END IF;
  RETURN v_group_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.create_director_school(p jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_group_id uuid := public.director_require_group();
  v_key text := NULLIF(btrim(p ->> 'idempotency_key'), '');
  v_job public.business_provisioning_jobs%ROWTYPE;
  v_name text := NULLIF(btrim(p ->> 'school_name'), '');
  v_code text := upper(NULLIF(btrim(p ->> 'school_code'), ''));
  v_students integer := NULLIF(p ->> 'student_strength', '')::integer;
  v_staff integer := NULLIF(p ->> 'staff_strength', '')::integer;
  v_term integer := COALESCE(NULLIF(p ->> 'term_months', '')::integer, 12);
  v_start date := NULLIF(p ->> 'start_date', '')::date;
  v_end date;
  v_frequency text := p ->> 'billing_frequency';
  v_monthly_ok boolean := COALESCE((p ->> 'monthly_instalments_allowed')::boolean, false);
  v_terms text := NULLIF(btrim(p ->> 'payment_terms'), '');
  v_owner_email text := lower(btrim(COALESCE(p #>> '{owner,email}', '')));
  v_owner_name text := NULLIF(btrim(p #>> '{owner,name}'), '');
  v_owner_phone text := NULLIF(btrim(p #>> '{owner,phone}'), '');
  v_quote jsonb;
  v_school_id uuid;
  v_sub_id uuid;
  v_invoice_id uuid;
BEGIN
  IF v_key IS NULL THEN
    RAISE EXCEPTION 'An idempotency key is required.' USING ERRCODE = '23514';
  END IF;

  SELECT * INTO v_job FROM public.business_provisioning_jobs WHERE idempotency_key = v_key;
  IF FOUND THEN
    IF v_job.created_by IS DISTINCT FROM v_actor THEN
      RAISE EXCEPTION 'This idempotency key belongs to another account.' USING ERRCODE = '42501';
    END IF;
    RETURN jsonb_build_object('school_id', v_job.subject_id, 'job_id', v_job.id, 'idempotent', true);
  END IF;

  IF v_name IS NULL OR v_code IS NULL OR v_code !~ '^[A-Z0-9_-]{3,30}$' THEN
    RAISE EXCEPTION 'School name and a School ID (3-30 letters, numbers, - or _) are required.'
      USING ERRCODE = '23514';
  END IF;
  IF v_owner_name IS NULL
     OR v_owner_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
  THEN
    RAISE EXCEPTION 'A valid Principal name and email are required.' USING ERRCODE = '23514';
  END IF;
  IF v_students IS NULL OR v_students < 1 OR v_staff IS NULL OR v_staff < 0 THEN
    RAISE EXCEPTION 'Student strength (at least 1) and staff strength are required.'
      USING ERRCODE = '23514';
  END IF;
  IF v_start IS NULL OR v_terms IS NULL OR v_frequency NOT IN ('monthly', 'yearly') THEN
    RAISE EXCEPTION 'Start date, payment terms and a billing frequency are required.'
      USING ERRCODE = '23514';
  END IF;
  IF v_frequency = 'monthly' AND NOT v_monthly_ok THEN
    RAISE EXCEPTION 'Monthly billing requires the agreement to permit equal monthly instalments.'
      USING ERRCODE = '23514';
  END IF;
  IF COALESCE((p ->> 'sales_discussion_confirmed')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'Confirm that the plans, pricing, student strength and payment terms were discussed and agreed.'
      USING ERRCODE = '23514';
  END IF;
  IF p ->> 'negotiated_unit_price' IS NULL THEN
    RAISE EXCEPTION 'The agreed price must be entered explicitly.' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.schools s
    WHERE lower(s.code) = lower(v_code) OR lower(s.school_code) = lower(v_code)
  ) THEN
    RAISE EXCEPTION 'This School ID already exists.' USING ERRCODE = '23505';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.business_provisioning_jobs j
    WHERE j.job_type = 'sales_rep' AND j.target_email = v_owner_email
      AND j.status IN ('pending', 'auth_created', 'failed')
  ) OR EXISTS (
    SELECT 1 FROM public.user_profiles up
    WHERE up.email IS NOT NULL AND lower(up.email) = v_owner_email
      AND up.platform_role::text IN ('super_admin', 'sales_rep', 'school_director')
  ) THEN
    RAISE EXCEPTION 'This email already belongs to a platform account and cannot own a school.'
      USING ERRCODE = '23505';
  END IF;

  v_quote := public.quote_subscription(
    p ->> 'plan_code', v_students, (p ->> 'negotiated_unit_price')::numeric,
    COALESCE(NULLIF(p ->> 'discount_amount', '')::numeric, 0), v_term);
  v_end := (v_start + make_interval(months => v_term))::date - 1;

  PERFORM set_config('app.school_sale_rpc', 'on', true);
  INSERT INTO public.schools (
    name, code, school_code, email, phone, address, city, district, state, postal_code,
    contact_person, contact_phone, contact_email, principal_name, branch_count,
    staff_strength, plan_code, enabled_modules, student_limit, subscription_amount,
    subscription_payment_terms, sales_discussion_confirmed, starts_on, expires_on,
    status, created_by
  )
  VALUES (
    v_name, v_code, v_code,
    NULLIF(btrim(p ->> 'email'), ''), NULLIF(btrim(p ->> 'phone'), ''),
    NULLIF(btrim(p ->> 'address'), ''), NULLIF(btrim(p ->> 'city'), ''),
    NULLIF(btrim(p ->> 'district'), ''), NULLIF(btrim(p ->> 'state'), ''),
    NULLIF(btrim(p ->> 'postal_code'), ''), NULLIF(btrim(p ->> 'contact_person'), ''),
    NULLIF(btrim(p ->> 'contact_phone'), ''), NULLIF(btrim(p ->> 'email'), ''),
    NULLIF(btrim(p ->> 'principal_name'), ''), NULLIF(p ->> 'branch_count', '')::integer,
    v_staff, 'starter',
    ARRAY(SELECT jsonb_array_elements_text(v_quote -> 'enabled_modules')),
    v_students, (v_quote ->> 'total_amount')::numeric, v_terms, true, v_start, v_end,
    'active', v_actor
  )
  RETURNING id INTO v_school_id;
  PERFORM set_config('app.school_sale_rpc', 'off', true);

  INSERT INTO public.school_subscriptions (
    school_id, plan_code, status, amount, started_on, expires_on, student_limit,
    created_by, payment_terms, subscription_plan_id, enabled_modules, pricing_unit,
    estimated_student_count, billing_student_count, default_unit_price,
    negotiated_unit_price, discount_amount, contract_term_months, billing_frequency,
    monthly_instalments_allowed, special_conditions, price_outside_recommended_range,
    pricing_snapshot, agreement_version
  )
  VALUES (
    v_school_id, 'starter', 'active', (v_quote ->> 'total_amount')::numeric, v_start, v_end,
    v_students, v_actor, v_terms, (v_quote ->> 'plan_id')::uuid,
    ARRAY(SELECT jsonb_array_elements_text(v_quote -> 'enabled_modules')),
    v_quote ->> 'pricing_unit', v_students, v_students,
    (v_quote ->> 'default_unit_price')::numeric, (v_quote ->> 'negotiated_unit_price')::numeric,
    (v_quote ->> 'discount_amount')::numeric, v_term, v_frequency, v_monthly_ok,
    NULLIF(btrim(p ->> 'special_conditions'), ''),
    (v_quote ->> 'price_outside_recommended_range')::boolean, v_quote, 1
  )
  RETURNING id INTO v_sub_id;

  INSERT INTO public.school_subscription_history (
    school_id, subscription_id, agreement_version, change_type, snapshot, reason
  )
  VALUES (
    v_school_id, v_sub_id, 1, 'created',
    jsonb_build_object('quote', v_quote, 'payment_terms', v_terms,
                       'billing_frequency', v_frequency, 'start_date', v_start, 'end_date', v_end),
    'School created by its Director'
  );
  INSERT INTO public.school_sales_ownership (
    school_id, original_acquisition_rep_id, current_rep_id, acquired_by
  ) VALUES (v_school_id, NULL, NULL, v_actor);
  INSERT INTO public.school_sales_assignments (
    school_id, rep_user_id, previous_rep_user_id, assignment_type, reason, assigned_by
  ) VALUES (v_school_id, NULL, NULL, 'original_acquisition', 'Created directly by the Director', v_actor);
  INSERT INTO public.director_group_schools (group_id, school_id, branch_name, created_by)
  VALUES (v_group_id, v_school_id, v_name, v_actor);
  INSERT INTO public.business_provisioning_jobs (
    job_type, idempotency_key, subject_id, target_email, display_name, payload, created_by
  )
  VALUES (
    'school_owner', v_key, v_school_id, v_owner_email, v_owner_name,
    jsonb_build_object('phone', v_owner_phone, 'login_id', v_code), v_actor
  )
  RETURNING * INTO v_job;
  v_invoice_id := public.business_issue_invoice(v_sub_id, 1);
  PERFORM public.business_audit_write(
    'school_sale.created', 'schools', v_school_id, v_school_id, NULL,
    jsonb_build_object('subscription_id', v_sub_id, 'quote', v_quote,
                       'representative_id', NULL, 'director_group_id', v_group_id),
    jsonb_build_object('idempotency_key', v_key)
  );
  RETURN jsonb_build_object(
    'school_id', v_school_id, 'subscription_id', v_sub_id, 'invoice_id', v_invoice_id,
    'job_id', v_job.id, 'quote', v_quote, 'idempotent', false
  );
END;
$$;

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
        'student_count', (SELECT count(*) FROM public.students st WHERE st.school_id = s.id AND st.status = 'active'),
        'staff_count', (SELECT count(*) FROM public.staff sf WHERE sf.school_id = s.id AND sf.status = 'active'),
        'pending_admissions', (SELECT count(*) FROM public.admission_applications aa WHERE aa.school_id = s.id AND aa.status = 'pending'),
        'admission_enabled', COALESCE(saf.is_enabled, false),
        'admission_token', saf.public_token,
        'admission_academic_year_id', saf.academic_year_id,
        'admission_year_name', ay.name
      ) ORDER BY COALESCE(dgs.branch_name, s.city, s.name), s.name)
      FROM public.director_group_schools dgs
      JOIN public.schools s ON s.id = dgs.school_id AND s.deleted_at IS NULL
      LEFT JOIN public.school_admission_forms saf ON saf.school_id = s.id
      LEFT JOIN public.academic_years ay ON ay.id = saf.academic_year_id AND ay.school_id = s.id
      WHERE dgs.group_id = dg.id
    ), '[]'::jsonb)
  )
  INTO v_result
  FROM public.director_groups dg
  WHERE dg.id = v_group_id AND dg.deleted_at IS NULL;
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
    JOIN public.schools s ON s.id = dgs.school_id AND s.deleted_at IS NULL
    WHERE dgs.group_id = v_group_id AND dgs.school_id = p_school_id
  ) THEN
    RAISE EXCEPTION 'This school is not one of your active branches.'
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
    JOIN public.schools s ON s.id = dgs.school_id AND s.deleted_at IS NULL
    WHERE dgs.group_id = v_group_id AND dgs.school_id = p_school_id
  ) THEN
    RAISE EXCEPTION 'This school is not one of your active branches.'
      USING ERRCODE = '42501';
  END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'id', ay.id, 'name', ay.name, 'is_current', ay.is_current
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
    JOIN public.schools s ON s.id = dgs.school_id AND s.deleted_at IS NULL
    WHERE dgs.group_id = v_group_id AND dgs.school_id = p_school_id
  ) THEN
    RAISE EXCEPTION 'This school is not one of your active branches.'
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

CREATE OR REPLACE FUNCTION public.get_school_director_group(p_school_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  PERFORM public.business_require_school_access(p_school_id);
  RETURN (
    SELECT jsonb_build_object(
      'id', dg.id,
      'name', dg.name,
      'can_manage_mou', public.is_super_admin()
        OR public.business_sales_group_mou_access(dg.id)
    )
    FROM public.director_group_schools dgs
    JOIN public.director_groups dg ON dg.id = dgs.group_id
    WHERE dgs.school_id = p_school_id AND dg.deleted_at IS NULL
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.generate_director_group_mou(
  p_group_id uuid,
  p_place text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_group public.director_groups%ROWTYPE;
  v_terms public.mou_terms_versions%ROWTYPE;
  v_snapshot jsonb;
  v_schools jsonb;
  v_version integer;
  v_total numeric(18,2);
  v_count integer;
  v_row public.director_group_mous%ROWTYPE;
BEGIN
  SELECT * INTO v_group FROM public.director_groups
  WHERE id = p_group_id AND deleted_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Active school group not found.' USING ERRCODE = 'P0002'; END IF;
  IF NOT public.is_super_admin()
     AND NOT public.business_sales_group_mou_access(p_group_id)
  THEN
    RAISE EXCEPTION 'Only the Super Admin or the Sales Representative who manages every school in the group can create its Group MOU.'
      USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_terms FROM public.mou_terms_versions WHERE status = 'published';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Publish MOU terms before generating an MOU.' USING ERRCODE = '23514';
  END IF;

  SELECT count(*)::integer, COALESCE(sum(sub.amount), 0)::numeric(18,2),
         jsonb_agg(jsonb_build_object(
           'school', jsonb_build_object(
             'id', s.id, 'name', s.name, 'code', s.code,
             'address', s.address, 'city', s.city, 'district', s.district,
             'state', s.state, 'postal_code', s.postal_code,
             'contact_person', s.contact_person, 'contact_phone', s.contact_phone,
             'email', s.email, 'principal_name', s.principal_name
           ),
           'plan', jsonb_build_object(
             'code', pl.code, 'name', pl.name, 'enabled_modules', to_jsonb(sub.enabled_modules),
             'pricing_unit', sub.pricing_unit, 'student_count', sub.billing_student_count,
             'unit_price', sub.negotiated_unit_price, 'amount', sub.amount,
             'payment_terms', sub.payment_terms, 'billing_frequency', sub.billing_frequency,
             'start_date', sub.started_on, 'end_date', sub.expires_on
           )
         ) ORDER BY s.name)
    INTO v_count, v_total, v_schools
  FROM public.director_group_schools dgs
  JOIN public.schools s ON s.id = dgs.school_id AND s.deleted_at IS NULL
  JOIN public.school_subscriptions sub
    ON sub.school_id = s.id AND sub.status = 'active' AND sub.subscription_plan_id IS NOT NULL
  JOIN public.subscription_plans pl ON pl.id = sub.subscription_plan_id
  WHERE dgs.group_id = p_group_id;

  IF COALESCE(v_count, 0) = 0 THEN
    RAISE EXCEPTION 'Add at least one school with an active subscription to this group.'
      USING ERRCODE = '23514';
  END IF;
  SELECT COALESCE(max(version), 0) + 1 INTO v_version
  FROM public.director_group_mous WHERE group_id = p_group_id;

  v_snapshot := jsonb_build_object(
    'schema_version', 1,
    'document_label', 'GROUP MOU / CONSOLIDATED SCHOOL AGREEMENT',
    'version', v_version,
    'generated_at', now(),
    'place', COALESCE(NULLIF(btrim(p_place), ''), ''),
    'company', public.business_company_snapshot(true),
    'group', jsonb_build_object('id', v_group.id, 'name', v_group.name),
    'schools', v_schools,
    'school_count', v_count,
    'total_amount', v_total,
    'billing_model', 'Each school retains its own subscription, invoice and accounting records.',
    'terms', jsonb_build_object('terms_version_id', v_terms.id, 'version', v_terms.version,
                                'title', v_terms.title, 'content', v_terms.content)
  );

  INSERT INTO public.director_group_mous (
    group_id, version, mou_number, terms_version_id, terms_version,
    total_amount, school_count, snapshot, content_hash, generated_by
  )
  VALUES (
    p_group_id, v_version, public.next_business_number('mou'), v_terms.id, v_terms.version,
    v_total, v_count, v_snapshot,
    encode(sha256(convert_to(v_snapshot::text, 'UTF8')), 'hex'), auth.uid()
  )
  RETURNING * INTO v_row;

  RETURN jsonb_build_object(
    'id', v_row.id, 'group_id', v_row.group_id, 'version', v_row.version,
    'mou_number', v_row.mou_number, 'total_amount', v_row.total_amount,
    'school_count', v_row.school_count, 'generated_at', v_row.generated_at,
    'snapshot', v_row.snapshot
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.recycle_school(p_school_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_school public.schools%ROWTYPE;
  v_memberships jsonb;
  v_existing uuid;
BEGIN
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Super Admin access required.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_school FROM public.schools
  WHERE id = p_school_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Active school not found.' USING ERRCODE = 'P0002'; END IF;
  SELECT id INTO v_existing FROM public.scb_recycle_bin
  WHERE record_type = 'school' AND record_id = p_school_id;
  IF v_existing IS NOT NULL THEN
    RAISE EXCEPTION 'This school is already in the Recycle Bin.' USING ERRCODE = '23505';
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('user_id', user_id, 'is_active', is_active)), '[]'::jsonb)
  INTO v_memberships FROM public.school_users WHERE school_id = p_school_id;

  INSERT INTO public.scb_recycle_bin (record_type, record_id, deleted_by, details)
  VALUES ('school', p_school_id, auth.uid(),
          jsonb_build_object('school', to_jsonb(v_school), 'memberships', v_memberships));
  UPDATE public.schools SET deleted_at = now(), deleted_by = auth.uid() WHERE id = p_school_id;
  UPDATE public.school_users SET is_active = false WHERE school_id = p_school_id AND is_active;
  RETURN jsonb_build_object('success', true, 'school_id', p_school_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.recycle_director(p_director_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_group public.director_groups%ROWTYPE;
  v_school public.schools%ROWTYPE;
  v_memberships jsonb;
  v_school_ids uuid[] := ARRAY[]::uuid[];
BEGIN
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Super Admin access required.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_group FROM public.director_groups
  WHERE director_user_id = p_director_user_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Active Director account not found.' USING ERRCODE = 'P0002'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.scb_recycle_bin
    WHERE record_type = 'director' AND record_id = p_director_user_id
  ) THEN
    RAISE EXCEPTION 'This Director is already in the Recycle Bin.' USING ERRCODE = '23505';
  END IF;

  FOR v_school IN
    SELECT s.* FROM public.director_group_schools dgs
    JOIN public.schools s ON s.id = dgs.school_id
    WHERE dgs.group_id = v_group.id AND s.deleted_at IS NULL
    FOR UPDATE OF s
  LOOP
    SELECT COALESCE(jsonb_agg(jsonb_build_object('user_id', user_id, 'is_active', is_active)), '[]'::jsonb)
    INTO v_memberships FROM public.school_users WHERE school_id = v_school.id;
    INSERT INTO public.scb_recycle_bin (record_type, record_id, group_id, deleted_by, details)
    VALUES ('school', v_school.id, v_group.id, auth.uid(),
            jsonb_build_object('school', to_jsonb(v_school), 'memberships', v_memberships));
    UPDATE public.schools SET deleted_at = now(), deleted_by = auth.uid() WHERE id = v_school.id;
    UPDATE public.school_users SET is_active = false WHERE school_id = v_school.id AND is_active;
    v_school_ids := array_append(v_school_ids, v_school.id);
  END LOOP;

  INSERT INTO public.scb_recycle_bin (record_type, record_id, group_id, deleted_by, details)
  VALUES (
    'director', p_director_user_id, v_group.id, auth.uid(),
    jsonb_build_object('director_user_id', p_director_user_id,
                       'group', to_jsonb(v_group),
                       'school_ids', to_jsonb(v_school_ids))
  );
  UPDATE public.director_groups SET deleted_at = now() WHERE id = v_group.id;
  UPDATE public.user_profiles SET is_active = false WHERE id = p_director_user_id;
  RETURN jsonb_build_object('success', true, 'director_user_id', p_director_user_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.restore_scb_recycle_record(p_recycle_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_bin public.scb_recycle_bin%ROWTYPE;
BEGIN
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Super Admin access required.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_bin FROM public.scb_recycle_bin
  WHERE id = p_recycle_id AND expires_at > now() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Recycle entry not found or retention period expired.' USING ERRCODE = 'P0002'; END IF;

  IF v_bin.record_type = 'school' THEN
    UPDATE public.schools SET deleted_at = NULL, deleted_by = NULL WHERE id = v_bin.record_id;
    UPDATE public.school_users su SET is_active = COALESCE((m.value ->> 'is_active')::boolean, true)
    FROM jsonb_array_elements(v_bin.details -> 'memberships') AS m(value)
    WHERE su.school_id = v_bin.record_id AND su.user_id = (m.value ->> 'user_id')::uuid;
  ELSE
    UPDATE public.director_groups SET deleted_at = NULL WHERE id = v_bin.group_id;
    UPDATE public.user_profiles SET is_active = true WHERE id = v_bin.record_id;
    UPDATE public.schools s SET deleted_at = NULL, deleted_by = NULL
    WHERE s.id IN (
      SELECT value::uuid FROM jsonb_array_elements_text(v_bin.details -> 'school_ids')
    );
    UPDATE public.school_users su
    SET is_active = COALESCE((m.value ->> 'is_active')::boolean, true)
    FROM public.scb_recycle_bin school_bin
    CROSS JOIN LATERAL jsonb_array_elements(school_bin.details -> 'memberships') AS m(value)
    WHERE school_bin.record_type = 'school'
      AND school_bin.record_id = su.school_id
      AND su.school_id IN (
        SELECT value::uuid FROM jsonb_array_elements_text(v_bin.details -> 'school_ids')
      )
      AND su.user_id = (m.value ->> 'user_id')::uuid;
    DELETE FROM public.scb_recycle_bin
    WHERE record_type = 'school'
      AND record_id IN (
        SELECT value::uuid FROM jsonb_array_elements_text(v_bin.details -> 'school_ids')
      );
  END IF;

  DELETE FROM public.scb_recycle_bin WHERE id = p_recycle_id;
  RETURN jsonb_build_object('success', true, 'record_type', v_bin.record_type, 'record_id', v_bin.record_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.director_groups_super_admin_select()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT public.is_super_admin();
$$;

DROP POLICY IF EXISTS director_groups_owner_read ON public.director_groups;
CREATE POLICY director_groups_owner_read ON public.director_groups
  FOR SELECT TO authenticated
  USING (
    public.is_super_admin()
    OR (director_user_id = auth.uid() AND deleted_at IS NULL)
    OR (created_by = auth.uid() AND public.is_active_sales_rep() AND deleted_at IS NULL)
  );

DROP POLICY IF EXISTS director_group_schools_owner_read ON public.director_group_schools;
CREATE POLICY director_group_schools_owner_read ON public.director_group_schools
  FOR SELECT TO authenticated
  USING (
    public.is_super_admin()
    OR EXISTS (
      SELECT 1 FROM public.director_groups dg
      WHERE dg.id = director_group_schools.group_id
        AND dg.deleted_at IS NULL
        AND (dg.director_user_id = auth.uid()
             OR (dg.created_by = auth.uid() AND public.is_active_sales_rep()))
    )
  );

DROP POLICY IF EXISTS schools_recycle_bin_guard ON public.schools;
CREATE POLICY schools_recycle_bin_guard ON public.schools
  AS RESTRICTIVE
  FOR SELECT TO authenticated
  USING (deleted_at IS NULL OR public.is_super_admin());

DROP POLICY IF EXISTS director_group_schools_active_guard ON public.director_group_schools;
CREATE POLICY director_group_schools_active_guard ON public.director_group_schools
  AS RESTRICTIVE
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.schools s
    WHERE s.id = director_group_schools.school_id AND s.deleted_at IS NULL
  ));

CREATE OR REPLACE VIEW public.school_billing_summary
WITH (security_invoker = true) AS
SELECT
  s.id AS school_id,
  s.name AS school_name,
  sub.id AS subscription_id,
  pl.code AS plan_code,
  sub.status::text AS subscription_status,
  sub.billing_frequency,
  sub.billing_student_count,
  sub.negotiated_unit_price,
  sub.amount AS contract_amount,
  COALESCE(b.invoiced_amount, 0)::numeric(18,2) AS invoiced_amount,
  COALESCE(b.collected_amount, 0)::numeric(18,2) AS collected_amount,
  COALESCE(b.pending_verification_amount, 0)::numeric(18,2) AS pending_verification_amount,
  COALESCE(b.outstanding_amount, 0)::numeric(18,2) AS outstanding_amount,
  b.next_due_date
FROM public.schools s
JOIN public.school_subscriptions sub
  ON sub.school_id = s.id AND sub.status = 'active' AND sub.subscription_plan_id IS NOT NULL
JOIN public.subscription_plans pl ON pl.id = sub.subscription_plan_id
LEFT JOIN LATERAL (
  SELECT
    sum(ib.total_amount) FILTER (WHERE ib.invoice_status = 'issued') AS invoiced_amount,
    sum(ib.paid_amount) FILTER (WHERE ib.invoice_status = 'issued') AS collected_amount,
    sum(ib.pending_verification_amount) FILTER (WHERE ib.invoice_status = 'issued') AS pending_verification_amount,
    sum(ib.balance_amount) FILTER (WHERE ib.invoice_status = 'issued') AS outstanding_amount,
    min(ib.due_date) FILTER (WHERE ib.invoice_status = 'issued' AND ib.balance_amount > 0) AS next_due_date
  FROM public.school_invoice_balances ib WHERE ib.subscription_id = sub.id
) b ON true
WHERE NOT s.is_platform_internal AND s.deleted_at IS NULL;

CREATE OR REPLACE VIEW public.sales_rep_performance AS
WITH school_totals AS (
  SELECT
    o.school_id,
    o.original_acquisition_rep_id,
    o.current_rep_id,
    sub.status::text AS subscription_status,
    COALESCE(sub.amount, 0) AS contract_amount,
    COALESCE(inv.invoiced, 0) AS invoiced_amount,
    COALESCE(pay.collected, 0) AS collected_amount,
    COALESCE(pend.pending, 0) AS pending_amount
  FROM public.school_sales_ownership o
  JOIN public.schools s ON s.id = o.school_id
    AND NOT s.is_platform_internal AND s.deleted_at IS NULL
  LEFT JOIN public.school_subscriptions sub
    ON sub.school_id = o.school_id AND sub.status = 'active' AND sub.subscription_plan_id IS NOT NULL
  LEFT JOIN LATERAL (
    SELECT sum(i.total_amount) AS invoiced
    FROM public.school_invoices i WHERE i.school_id = o.school_id AND i.status = 'issued'
  ) inv ON true
  LEFT JOIN LATERAL (
    SELECT sum(p.amount - COALESCE(
             (SELECT sum(r.amount) FROM public.payment_reversals r WHERE r.payment_id = p.id), 0)) AS collected
    FROM public.school_payments p
    JOIN public.school_invoices i ON i.id = p.invoice_id AND i.status = 'issued'
    WHERE p.school_id = o.school_id AND p.status IN ('verified', 'reversed', 'refunded')
  ) pay ON true
  LEFT JOIN LATERAL (
    SELECT sum(p.amount) AS pending
    FROM public.school_payments p
    WHERE p.school_id = o.school_id AND p.status = 'pending_verification'
  ) pend ON true
)
SELECT
  sr.user_id AS rep_user_id,
  sr.full_name AS rep_name,
  sr.status AS rep_status,
  count(st.school_id) FILTER (WHERE st.original_acquisition_rep_id = sr.user_id) AS schools_brought,
  count(st.school_id) FILTER (WHERE st.current_rep_id = sr.user_id) AS schools_currently_owned,
  count(st.school_id) FILTER (
    WHERE st.original_acquisition_rep_id = sr.user_id AND st.subscription_status = 'active') AS active_schools,
  COALESCE(sum(st.contract_amount) FILTER (WHERE st.original_acquisition_rep_id = sr.user_id), 0)::numeric(18,2)
    AS total_contract_value,
  COALESCE(sum(st.invoiced_amount) FILTER (WHERE st.original_acquisition_rep_id = sr.user_id), 0)::numeric(18,2)
    AS total_invoiced,
  COALESCE(sum(st.collected_amount) FILTER (WHERE st.original_acquisition_rep_id = sr.user_id), 0)::numeric(18,2)
    AS total_collected,
  COALESCE(sum(st.pending_amount) FILTER (WHERE st.original_acquisition_rep_id = sr.user_id), 0)::numeric(18,2)
    AS pending_verification,
  COALESCE(sum(st.invoiced_amount - st.collected_amount)
    FILTER (WHERE st.original_acquisition_rep_id = sr.user_id), 0)::numeric(18,2) AS outstanding
FROM public.sales_representatives sr
LEFT JOIN school_totals st
  ON st.original_acquisition_rep_id = sr.user_id OR st.current_rep_id = sr.user_id
WHERE sr.user_id IS NOT NULL
  AND (public.is_super_admin() OR sr.user_id = auth.uid())
GROUP BY sr.user_id, sr.full_name, sr.status;

CREATE OR REPLACE VIEW public.business_monthly_collections
WITH (security_invoker = true) AS
SELECT month, sum(collected)::numeric(18,2) AS collected_amount,
       sum(refunded)::numeric(18,2) AS refunded_amount,
       (sum(collected) - sum(refunded))::numeric(18,2) AS net_amount
FROM (
  SELECT date_trunc('month', p.payment_date)::date AS month, p.amount AS collected, 0::numeric AS refunded
  FROM public.school_payments p
  JOIN public.schools s ON s.id = p.school_id AND s.deleted_at IS NULL
  WHERE p.status IN ('verified', 'reversed', 'refunded')
  UNION ALL
  SELECT date_trunc('month', r.reversal_date)::date, 0::numeric, r.amount
  FROM public.payment_reversals r
  JOIN public.schools s ON s.id = r.school_id AND s.deleted_at IS NULL
) t
GROUP BY month;

CREATE OR REPLACE VIEW public.subscription_plan_distribution
WITH (security_invoker = true) AS
SELECT pl.code AS plan_code, pl.name AS plan_name,
       count(*) AS subscription_count,
       COALESCE(sum(sub.amount), 0)::numeric(18,2) AS contract_value
FROM public.school_subscriptions sub
JOIN public.schools s ON s.id = sub.school_id AND s.deleted_at IS NULL
JOIN public.subscription_plans pl ON pl.id = sub.subscription_plan_id
WHERE sub.status = 'active'
GROUP BY pl.code, pl.name;

CREATE OR REPLACE FUNCTION public.get_public_director_branches(p_token uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT jsonb_build_object(
    'valid', EXISTS (
      SELECT 1 FROM public.director_groups dg
      WHERE dg.public_token = p_token AND dg.deleted_at IS NULL
    ),
    'branches', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'branch_name', COALESCE(NULLIF(btrim(dgs.branch_name), ''), s.name),
        'school_name', s.name, 'city', s.city, 'district', s.district,
        'state', s.state, 'admission_token', saf.public_token
      ) ORDER BY COALESCE(dgs.branch_name, s.city, s.name), s.name)
      FROM public.director_groups dg
      JOIN public.director_group_schools dgs ON dgs.group_id = dg.id
      JOIN public.schools s ON s.id = dgs.school_id AND s.deleted_at IS NULL
      JOIN public.school_admission_forms saf ON saf.school_id = s.id AND saf.is_enabled
      JOIN public.academic_years ay ON ay.id = saf.academic_year_id AND ay.school_id = s.id
      WHERE dg.public_token = p_token
        AND dg.deleted_at IS NULL
        AND COALESCE(s.status, 'active') <> 'suspended'
        AND ay.archived_at IS NULL
    ), '[]'::jsonb)
  );
$$;

REVOKE ALL ON FUNCTION public.get_school_director_group(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_school_director_group(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.create_director_school(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_director_school(jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.generate_director_group_mou(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.generate_director_group_mou(uuid, text) TO authenticated;
REVOKE ALL ON FUNCTION public.recycle_school(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.recycle_school(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.recycle_director(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.recycle_director(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.restore_scb_recycle_record(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.restore_scb_recycle_record(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.get_public_director_branches(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_director_branches(uuid) TO anon, authenticated;

DROP POLICY IF EXISTS director_group_mous_select ON public.director_group_mous;
CREATE POLICY director_group_mous_select
  ON public.director_group_mous
  FOR SELECT TO authenticated
  USING (
    public.is_super_admin()
    OR public.business_sales_group_mou_access(group_id)
  );

NOTIFY pgrst, 'reload schema';

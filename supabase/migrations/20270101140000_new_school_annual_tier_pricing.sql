-- New sales use annual school prices selected by student strength. Existing
-- subscriptions retain their recorded pricing unit and negotiated price.
CREATE FUNCTION public.annual_student_price_tiers()
RETURNS TABLE(min_students integer, max_students integer, plan1 integer, plan2 integer, plan3 integer, "both" integer, all_plans integer)
LANGUAGE sql IMMUTABLE
SET search_path = pg_catalog, public
AS $$
  VALUES
    (1, 200, 20000, 15000, 20000, 30000, 40000),
    (201, 300, 25000, 18000, 25000, 38000, 50000),
    (301, 400, 30000, 22000, 30000, 47000, 60000),
    (401, 700, 40000, 28000, 40000, 63000, 80000),
    (701, 1000, 50000, 35000, 50000, 80000, 100000),
    (1001, 1500, 65000, 45000, 65000, 105000, 130000),
    (1501, 2000, 80000, 55000, 80000, 130000, 160000),
    (2001, 3000, 100000, 70000, 100000, 165000, 200000);
$$;
REVOKE ALL ON FUNCTION public.annual_student_price_tiers() FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.get_annual_pricing()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT jsonb_build_object(
    'students', (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.min_students) FROM public.annual_student_price_tiers() t),
    'buses', (SELECT jsonb_agg(to_jsonb(b) ORDER BY b.min_buses) FROM (VALUES
      (1, 5, 5000), (6, 10, 10000), (11, 20, 18000), (21, 40, 30000)
    ) AS b(min_buses, max_buses, price))
  );
$$;
REVOKE ALL ON FUNCTION public.get_annual_pricing() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_annual_pricing() TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.quote_subscription(
  p_plan_code text,
  p_student_count integer,
  p_unit_price numeric DEFAULT NULL,
  p_discount numeric DEFAULT 0,
  p_term_months integer DEFAULT 12
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_plan public.subscription_plans%ROWTYPE;
  v_list numeric;
  v_unit numeric;
  v_discount numeric := round(COALESCE(p_discount, 0), 2);
  v_total numeric;
BEGIN
  PERFORM public.business_require_creator();
  SELECT * INTO v_plan FROM public.subscription_plans WHERE code = p_plan_code AND is_active;
  IF NOT FOUND OR p_plan_code NOT IN ('plan1', 'plan2', 'both') THEN
    RAISE EXCEPTION 'Select a valid, active subscription plan.' USING ERRCODE = '23514';
  END IF;
  IF p_student_count IS NULL OR p_student_count < 1 THEN
    RAISE EXCEPTION 'Student strength must be at least 1.' USING ERRCODE = '23514';
  END IF;

  SELECT CASE p_plan_code WHEN 'plan1' THEN t.plan1 WHEN 'plan2' THEN t.plan2 ELSE t."both" END
  INTO v_list
  FROM public.annual_student_price_tiers() t
  WHERE p_student_count <= t.max_students
  ORDER BY t.max_students
  LIMIT 1;

  IF v_list IS NULL AND p_unit_price IS NULL THEN
    RAISE EXCEPTION 'Above 3,000 students requires a custom annual quotation.' USING ERRCODE = '23514';
  END IF;
  v_unit := round(COALESCE(p_unit_price, v_list), 2);
  v_total := public.business_contract_amount('per_school_year', p_student_count, v_unit, p_term_months, v_discount);
  IF v_total IS NULL THEN
    RAISE EXCEPTION 'The price, discount or term is invalid (terms are whole years and the discount cannot exceed the gross amount).'
      USING ERRCODE = '23514';
  END IF;

  RETURN jsonb_build_object(
    'plan_id', v_plan.id, 'plan_code', v_plan.code, 'plan_name', v_plan.name,
    'enabled_modules', to_jsonb(v_plan.enabled_modules),
    'pricing_unit', 'per_school_year', 'pricing_basis', 'student_tier_annual',
    'default_unit_price', COALESCE(v_list, v_unit),
    'recommended_min_price', NULL, 'recommended_max_price', NULL,
    'negotiated_unit_price', v_unit, 'billing_units', 1,
    'term_months', p_term_months, 'contract_years', p_term_months / 12,
    'gross_amount', round(v_unit * (p_term_months / 12), 2),
    'discount_amount', v_discount, 'total_amount', v_total,
    'price_outside_recommended_range', false
  );
END;
$$;

-- Reject older clients rather than accepting their per-student price as an
-- annual price during rollout. The original function retains all its checks.
ALTER FUNCTION public.create_school_sale(jsonb) RENAME TO create_school_sale_before_annual_tiers;
REVOKE ALL ON FUNCTION public.create_school_sale_before_annual_tiers(jsonb) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.create_school_sale(p jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF p ->> 'pricing_basis' IS DISTINCT FROM 'student_tier_annual' THEN
    RAISE EXCEPTION 'Please refresh the school creation page to use the current annual pricing.' USING ERRCODE = '23514';
  END IF;
  IF NULLIF(btrim(p ->> 'payment_terms'), '') IS NOT NULL THEN
    p := jsonb_set(p, '{payment_terms}', to_jsonb((p ->> 'payment_terms') || E'\n\nPrices exclude applicable GST.'));
  END IF;
  RETURN public.create_school_sale_before_annual_tiers(p);
END;
$$;
REVOKE ALL ON FUNCTION public.create_school_sale(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_school_sale(jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';

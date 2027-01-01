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
        AND up.platform_role::text IN ('super_admin', 'sales_rep')
        AND up.is_active = true
    )
    AND (public.is_super_admin() OR public.is_active_sales_rep());
$$;

CREATE OR REPLACE FUNCTION public.business_require_creator()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_school_creator() THEN
    RAISE EXCEPTION 'An active Super Admin or Sales Representative is required.'
      USING ERRCODE = '42501';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.create_director_school(jsonb) FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';

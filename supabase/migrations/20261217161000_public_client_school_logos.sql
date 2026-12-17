CREATE OR REPLACE FUNCTION public.get_public_client_school_logos()
RETURNS TABLE (
  id uuid,
  school_name text,
  logo_url text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT l.id, l.school_name, l.logo_url
  FROM public.client_school_logos l
  WHERE l.is_active = true
  ORDER BY l.display_order, l.created_at, l.id;
$$;

REVOKE ALL ON FUNCTION public.get_public_client_school_logos() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_public_client_school_logos() TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

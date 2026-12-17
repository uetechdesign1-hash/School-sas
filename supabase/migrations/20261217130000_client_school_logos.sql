CREATE TABLE IF NOT EXISTS public.client_school_logos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_name text NOT NULL CHECK (char_length(btrim(school_name)) BETWEEN 1 AND 160),
  address text NOT NULL CHECK (char_length(btrim(address)) BETWEEN 1 AND 300),
  logo_url text NOT NULL CHECK (
    logo_url ~ '^https://res\.cloudinary\.com/[A-Za-z0-9_-]+/image/upload/'
  ),
  display_order integer NOT NULL DEFAULT 0 CHECK (display_order >= 0),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS client_school_logos_carousel_idx
  ON public.client_school_logos (is_active, display_order, created_at);

ALTER TABLE public.client_school_logos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.client_school_logos FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_client_school_logos()
RETURNS TABLE (
  id uuid,
  school_name text,
  address text,
  logo_url text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.school_users su
    WHERE su.user_id = auth.uid()
      AND su.is_active = true
  ) THEN
    RAISE EXCEPTION 'An active school account is required to view client school logos.'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT l.id, l.school_name, l.address, l.logo_url
  FROM public.client_school_logos l
  WHERE l.is_active = true
  ORDER BY l.display_order, l.created_at, l.id;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_client_school_logos_admin()
RETURNS TABLE (
  id uuid,
  school_name text,
  address text,
  logo_url text,
  display_order integer,
  is_active boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.user_profiles up
    WHERE up.id = auth.uid()
      AND up.platform_role = 'super_admin'
      AND up.is_active = true
  ) THEN
    RAISE EXCEPTION 'Only an active Super Administrator can manage client school logos.'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT l.id, l.school_name, l.address, l.logo_url, l.display_order, l.is_active
  FROM public.client_school_logos l
  ORDER BY l.display_order, l.created_at, l.id;
END;
$$;

CREATE OR REPLACE FUNCTION public.save_client_school_logo(
  p_id uuid,
  p_school_name text,
  p_address text,
  p_logo_url text,
  p_display_order integer,
  p_is_active boolean
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_id uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.user_profiles up
    WHERE up.id = auth.uid()
      AND up.platform_role = 'super_admin'
      AND up.is_active = true
  ) THEN
    RAISE EXCEPTION 'Only an active Super Administrator can manage client school logos.'
      USING ERRCODE = '42501';
  END IF;

  IF nullif(btrim(p_school_name), '') IS NULL
     OR char_length(btrim(p_school_name)) > 160 THEN
    RAISE EXCEPTION 'Enter a school name up to 160 characters.';
  END IF;
  IF nullif(btrim(p_address), '') IS NULL
     OR char_length(btrim(p_address)) > 300 THEN
    RAISE EXCEPTION 'Enter a school address up to 300 characters.';
  END IF;
  IF p_logo_url IS NULL OR p_logo_url !~ '^https://res\.cloudinary\.com/[A-Za-z0-9_-]+/image/upload/' THEN
    RAISE EXCEPTION 'The school logo must be hosted by Cloudinary.';
  END IF;
  IF p_display_order IS NULL OR p_display_order < 0 THEN
    RAISE EXCEPTION 'Display order cannot be negative.';
  END IF;

  IF p_id IS NULL THEN
    INSERT INTO public.client_school_logos (
      school_name, address, logo_url, display_order, is_active, updated_by
    )
    VALUES (
      btrim(p_school_name), btrim(p_address), p_logo_url,
      p_display_order, coalesce(p_is_active, true), auth.uid()
    )
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.client_school_logos
    SET school_name = btrim(p_school_name),
        address = btrim(p_address),
        logo_url = p_logo_url,
        display_order = p_display_order,
        is_active = coalesce(p_is_active, true),
        updated_at = now(),
        updated_by = auth.uid()
    WHERE id = p_id
    RETURNING id INTO v_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Client school logo was not found.';
    END IF;
  END IF;

  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_client_school_logo(p_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.user_profiles up
    WHERE up.id = auth.uid()
      AND up.platform_role = 'super_admin'
      AND up.is_active = true
  ) THEN
    RAISE EXCEPTION 'Only an active Super Administrator can manage client school logos.'
      USING ERRCODE = '42501';
  END IF;

  DELETE FROM public.client_school_logos
  WHERE id = p_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Client school logo was not found.';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.get_client_school_logos() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_client_school_logos_admin() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.save_client_school_logo(uuid, text, text, text, integer, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.delete_client_school_logo(uuid) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.get_client_school_logos() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_client_school_logos_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.save_client_school_logo(uuid, text, text, text, integer, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_client_school_logo(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
await db.exec(`
  CREATE ROLE anon;
  CREATE ROLE authenticated;
  CREATE SCHEMA auth;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
    AS $$ SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  CREATE TABLE public.user_profiles (id uuid PRIMARY KEY, platform_role text, is_active boolean);
  CREATE TABLE public.sales_representatives (user_id uuid, status text);
  CREATE FUNCTION public.is_super_admin() RETURNS boolean LANGUAGE sql STABLE AS $$
    SELECT EXISTS (SELECT 1 FROM public.user_profiles WHERE id = auth.uid() AND platform_role = 'super_admin')
  $$;
  CREATE FUNCTION public.is_active_sales_rep() RETURNS boolean LANGUAGE sql STABLE AS $$
    SELECT EXISTS (
      SELECT 1 FROM public.user_profiles up JOIN public.sales_representatives sr ON sr.user_id = up.id
      WHERE up.id = auth.uid() AND up.platform_role = 'sales_rep' AND up.is_active AND sr.status = 'active'
    )
  $$;
  CREATE FUNCTION public.create_director_school(jsonb) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;
  GRANT EXECUTE ON FUNCTION public.create_director_school(jsonb) TO authenticated;
  CREATE FUNCTION public.create_school_sale(jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER AS $$
  BEGIN
    PERFORM public.business_require_creator();
    RETURN '{"created": true}'::jsonb;
  END $$;
  GRANT USAGE ON SCHEMA public, auth TO authenticated;
`);
await db.exec(await readFile(new URL("../../supabase/migrations/20270101130000_restrict_school_creation.sql", import.meta.url), "utf8"));
const id = (n) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
await db.exec(`
  INSERT INTO user_profiles VALUES
    ('${id(1)}','school_director',true), ('${id(2)}','super_admin',true),
    ('${id(3)}','sales_rep',true), ('${id(4)}','sales_rep',true),
    ('${id(5)}','super_admin',false), ('${id(6)}','user',true);
  INSERT INTO sales_representatives VALUES ('${id(3)}','active'), ('${id(4)}','inactive');
  SET ROLE authenticated;
`);
async function as(n) {
  await db.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [id(n)]);
}
await as(1);
await assert.rejects(() => db.query("SELECT public.create_director_school('{}'::jsonb)"), /permission denied/);
await assert.rejects(() => db.query("SELECT public.create_school_sale('{}'::jsonb)"), /Super Admin or Sales/);
for (const n of [4, 5, 6]) {
  await as(n);
  await assert.rejects(() => db.query("SELECT public.create_school_sale('{}'::jsonb)"), /Super Admin or Sales/);
}
for (const n of [2, 3]) {
  await as(n);
  assert.equal((await db.query("SELECT public.create_school_sale('{}'::jsonb) AS result")).rows[0].result.created, true);
}
console.log("School creation permission SQL checks passed");
await db.close();

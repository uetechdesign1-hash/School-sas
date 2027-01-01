CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role BYPASSRLS;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
CREATE PUBLICATION supabase_realtime;
CREATE TABLE public.schools (id uuid PRIMARY KEY, status text, enabled_modules text[], expires_on date);
CREATE TABLE public.school_subscriptions (school_id uuid, status text, started_on date, expires_on date);
CREATE TABLE public.user_profiles (id uuid PRIMARY KEY, platform_role text, is_active boolean);
CREATE TABLE public.school_users (user_id uuid, school_id uuid, role text, is_active boolean);
CREATE TABLE public.academic_years (id uuid PRIMARY KEY, school_id uuid, name text, archived_at timestamptz);
CREATE TABLE public.classes (id uuid PRIMARY KEY, school_id uuid, name text);
CREATE TABLE public.sections (id uuid PRIMARY KEY, school_id uuid, class_id uuid, name text);
CREATE TABLE public.staff (id uuid PRIMARY KEY, school_id uuid, user_id uuid, status text, first_name text, middle_name text, last_name text);
CREATE TABLE public.parent_accounts (user_id uuid PRIMARY KEY, is_active boolean);
CREATE TABLE public.students (id uuid PRIMARY KEY, school_id uuid, academic_year_id uuid, class_id uuid, section_id uuid);
CREATE TABLE public.parent_students (parent_user_id uuid, student_id uuid);
CREATE TABLE public.student_attendance (id uuid PRIMARY KEY);
CREATE TABLE public.homework (id uuid PRIMARY KEY);
CREATE TABLE public.marks (id uuid PRIMARY KEY);
CREATE TABLE public.lesson_plans (id uuid PRIMARY KEY);
INSERT INTO public.schools VALUES ('00000000-0000-0000-0000-000000000001', 'active', ARRAY['parent_portal'], (now() AT TIME ZONE 'UTC')::date);
INSERT INTO public.school_subscriptions VALUES ('00000000-0000-0000-0000-000000000001', 'active', (now() AT TIME ZONE 'UTC')::date, (now() AT TIME ZONE 'UTC')::date);
INSERT INTO public.school_users VALUES
  ('00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000001', 'principal', true),
  ('00000000-0000-0000-0000-000000000011', '00000000-0000-0000-0000-000000000001', 'staff', true);
INSERT INTO public.academic_years VALUES ('00000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000001', 'Current', null);
INSERT INTO public.classes VALUES
  ('00000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000001', 'First'),
  ('00000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000001', 'Second');
INSERT INTO public.sections VALUES ('00000000-0000-0000-0000-000000000006', '00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000004', 'A');
INSERT INTO public.staff VALUES
  ('00000000-0000-0000-0000-000000000007', '00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000011', 'active', 'First', null, 'Teacher'),
  ('00000000-0000-0000-0000-000000000008', '00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000012', 'active', 'Second', null, 'Teacher');
INSERT INTO public.parent_accounts VALUES ('00000000-0000-0000-0000-000000000013', true);
INSERT INTO public.students VALUES ('00000000-0000-0000-0000-000000000014', '00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000006');
INSERT INTO public.parent_students VALUES ('00000000-0000-0000-0000-000000000013', '00000000-0000-0000-0000-000000000014');
INSERT INTO public.student_attendance VALUES ('00000000-0000-0000-0000-000000000020');
INSERT INTO public.homework VALUES ('00000000-0000-0000-0000-000000000020');
INSERT INTO public.marks VALUES ('00000000-0000-0000-0000-000000000020');
INSERT INTO public.lesson_plans VALUES ('00000000-0000-0000-0000-000000000020');

CREATE OR REPLACE FUNCTION public.seed_school_fee_salary_accounts()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  INSERT INTO public.accounts (
    school_id,
    code,
    name,
    account_type,
    is_system,
    is_active
  )
  VALUES
    (NEW.id, 'STUDENT_FEES', 'Student Fees', 'INCOME', true, true),
    (NEW.id, 'SALARY_EXPENSE', 'Salary Expense', 'EXPENSE', true, true)
  ON CONFLICT DO NOTHING;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.seed_school_fee_salary_accounts()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS schools_seed_fee_salary_accounts ON public.schools;
CREATE TRIGGER schools_seed_fee_salary_accounts
  AFTER INSERT ON public.schools
  FOR EACH ROW
  EXECUTE FUNCTION public.seed_school_fee_salary_accounts();

INSERT INTO public.accounts (
  school_id,
  code,
  name,
  account_type,
  is_system,
  is_active
)
SELECT schools.id, 'STUDENT_FEES', 'Student Fees', 'INCOME', true, true
FROM public.schools
WHERE NOT EXISTS (
  SELECT 1
  FROM public.accounts
  WHERE accounts.school_id = schools.id
    AND (
      accounts.code = 'STUDENT_FEES'
      OR (
        lower(accounts.account_type::text) = 'income'
        AND lower(accounts.name) IN (
          'student fees',
          'fee income',
          'student fee income',
          'fees income'
        )
      )
    )
)
ON CONFLICT DO NOTHING;

INSERT INTO public.accounts (
  school_id,
  code,
  name,
  account_type,
  is_system,
  is_active
)
SELECT schools.id, 'SALARY_EXPENSE', 'Salary Expense', 'EXPENSE', true, true
FROM public.schools
WHERE NOT EXISTS (
  SELECT 1
  FROM public.accounts
  WHERE accounts.school_id = schools.id
    AND (
      accounts.code = 'SALARY_EXPENSE'
      OR (
        lower(accounts.account_type::text) = 'expense'
        AND lower(accounts.name) = 'salary expense'
      )
    )
)
ON CONFLICT DO NOTHING;

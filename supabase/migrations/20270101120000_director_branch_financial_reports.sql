CREATE OR REPLACE FUNCTION public.director_branch_financial_report(
  p_school_id uuid,
  p_date date,
  p_academic_year_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_group_id uuid := public.director_require_group();
  v_school_name text;
  v_year public.academic_years%ROWTYPE;
  v_years jsonb;
  v_receipts jsonb;
  v_payments jsonb;
  v_income numeric := 0;
  v_expense numeric := 0;
BEGIN
  IF p_date IS NULL THEN
    RAISE EXCEPTION 'A report date is required.' USING ERRCODE = '22023';
  END IF;
  SELECT COALESCE(NULLIF(btrim(dgs.branch_name), ''), s.name)
    INTO v_school_name
  FROM public.director_group_schools dgs
  JOIN public.schools s ON s.id = dgs.school_id
  WHERE dgs.group_id = v_group_id AND s.id = p_school_id AND s.deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This school is not one of your active branches.' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', ay.id, 'name', ay.name, 'start_date', ay.start_date,
    'end_date', ay.end_date, 'is_current', ay.is_current
  ) ORDER BY ay.start_date DESC), '[]'::jsonb)
    INTO v_years
  FROM public.academic_years ay
  WHERE ay.school_id = p_school_id AND ay.start_date IS NOT NULL AND ay.end_date IS NOT NULL;

  IF p_academic_year_id IS NOT NULL THEN
    SELECT * INTO v_year FROM public.academic_years
    WHERE id = p_academic_year_id AND school_id = p_school_id
      AND start_date IS NOT NULL AND end_date IS NOT NULL;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Academic year not found for this school.' USING ERRCODE = '22023';
    END IF;
  ELSE
    SELECT * INTO v_year FROM public.academic_years
    WHERE school_id = p_school_id AND start_date IS NOT NULL AND end_date IS NOT NULL
    ORDER BY is_current DESC NULLS LAST, start_date DESC LIMIT 1;
  END IF;

  SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.sort_created_at DESC), '[]'::jsonb)
    INTO v_receipts
  FROM (
    SELECT fp.id, fp.receipt_number AS number, fp.payment_date AS date,
           COALESCE(je.description, 'Fee collection - ' || fp.receipt_number) AS description,
           fp.amount, 'Student fee'::text AS kind, fp.created_at AS sort_created_at
    FROM public.fee_payments fp
    LEFT JOIN LATERAL (
      SELECT j.description FROM public.journal_entries j
      WHERE j.school_id = p_school_id AND j.reference_type = 'fee_payment' AND j.reference_id = fp.id
      ORDER BY j.created_at DESC LIMIT 1
    ) je ON true
    WHERE fp.school_id = p_school_id AND fp.payment_date = p_date
    UNION ALL
    SELECT t.id, t.transaction_number, t.transaction_date, t.description,
           COALESCE((SELECT max(te.debit) FROM public.transaction_entries te WHERE te.transaction_id = t.id), 0),
           'Other income'::text, t.created_at
    FROM public.transactions t
    WHERE t.school_id = p_school_id AND t.transaction_date = p_date
      AND t.reference_type = 'accounting_receipt'
  ) r;

  SELECT COALESCE(jsonb_agg(to_jsonb(p) ORDER BY p.sort_created_at), '[]'::jsonb)
    INTO v_payments
  FROM (
    SELECT e.id, e.expense_date AS date, e.amount,
           COALESCE(NULLIF(btrim(e.description), ''), NULLIF(btrim(e.vendor_name), ''), 'Expense') AS description,
           'Expense'::text AS kind, e.created_at AS sort_created_at
    FROM public.expenses e WHERE e.school_id = p_school_id AND e.expense_date = p_date
    UNION ALL
    SELECT vp.id, vp.payment_date, vp.amount,
           COALESCE(NULLIF(btrim(vp.notes), ''), v.name, 'Vendor payment'),
           'Vendor payment'::text, vp.created_at
    FROM public.vendor_payments vp
    LEFT JOIN public.vendors v ON v.id = vp.vendor_id AND v.school_id = p_school_id
    WHERE vp.school_id = p_school_id AND vp.payment_date = p_date
  ) p;

  IF v_year.id IS NOT NULL THEN
    WITH income_postings AS (
      SELECT fp.payment_date AS date, fp.amount
      FROM public.fee_payments fp WHERE fp.school_id = p_school_id
      UNION ALL
      SELECT je.entry_date, COALESCE(jl.credit, 0) - COALESCE(jl.debit, 0)
      FROM public.journal_entries je
      JOIN public.journal_lines jl ON jl.journal_entry_id = je.id AND jl.school_id = p_school_id
      JOIN public.accounts a ON a.id = jl.account_id AND a.school_id = p_school_id
      WHERE je.school_id = p_school_id AND lower(a.account_type::text) = 'income'
        AND lower(COALESCE(je.reference_type, '')) <> 'fee_payment'
        AND lower(COALESCE(je.source_table, '')) <> 'fee_payments'
        AND NOT EXISTS (
          SELECT 1 FROM public.fee_payments fp
          WHERE fp.school_id = p_school_id AND (fp.id = je.reference_id OR fp.id = je.source_record_id)
        )
      UNION ALL
      SELECT t.transaction_date, COALESCE(te.credit, 0) - COALESCE(te.debit, 0)
      FROM public.transactions t
      JOIN public.transaction_entries te ON te.transaction_id = t.id AND te.school_id = p_school_id
      JOIN public.accounts a ON a.id = te.account_id AND a.school_id = p_school_id
      WHERE t.school_id = p_school_id AND lower(a.account_type::text) = 'income'
        AND NOT EXISTS (SELECT 1 FROM public.fee_payments fp WHERE fp.school_id = p_school_id AND fp.id = t.id)
        AND NOT EXISTS (SELECT 1 FROM public.journal_entries je WHERE je.school_id = p_school_id AND je.reference_id = t.id)
        AND NOT EXISTS (SELECT 1 FROM public.legacy_superseded_transactions st WHERE st.school_id = p_school_id AND st.transaction_id = t.id)
    )
    SELECT COALESCE(sum(amount), 0) INTO v_income
    FROM income_postings WHERE date BETWEEN v_year.start_date AND v_year.end_date;

    SELECT COALESCE(sum(amount), 0) INTO v_expense FROM (
      SELECT amount FROM public.expenses
      WHERE school_id = p_school_id AND expense_date BETWEEN v_year.start_date AND v_year.end_date
      UNION ALL
      SELECT amount FROM public.vendor_payments
      WHERE school_id = p_school_id AND payment_date BETWEEN v_year.start_date AND v_year.end_date
    ) payments;
  END IF;

  RETURN jsonb_build_object(
    'school_name', v_school_name, 'date', p_date, 'years', v_years,
    'selected_year_id', v_year.id, 'receipts', v_receipts, 'payments', v_payments,
    'annual_income', CASE WHEN v_year.id IS NOT NULL THEN v_income ELSE NULL END,
    'annual_expense', CASE WHEN v_year.id IS NOT NULL THEN v_expense ELSE NULL END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.director_branch_financial_report(uuid, date, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.director_branch_financial_report(uuid, date, uuid) TO authenticated;
NOTIFY pgrst, 'reload schema';

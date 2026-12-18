CREATE OR REPLACE FUNCTION public.assign_admission_mandatory_fees(
  p_school_id uuid,
  p_student_id uuid,
  p_academic_year_id uuid,
  p_class_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_structure public.fee_structures%ROWTYPE;
  v_item record;
  v_bill_id uuid;
  v_bill_number text;
  v_item_id uuid;
  v_added_count integer := 0;
  v_amount numeric(18, 2);
  v_multiplier numeric(4, 1);
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.school_users su
    WHERE su.user_id = auth.uid()
      AND su.school_id = p_school_id
      AND su.is_active = true
      AND lower(su.role::text) IN ('owner', 'admin', 'principal', 'school_admin')
  ) THEN
    RAISE EXCEPTION 'Only an active school administrator can assign admission fees.'
      USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.students s
    WHERE s.id = p_student_id
      AND s.school_id = p_school_id
      AND s.academic_year_id = p_academic_year_id
      AND s.class_id = p_class_id
  ) THEN
    RAISE EXCEPTION 'The admitted student placement could not be verified.';
  END IF;

  SELECT *
  INTO v_structure
  FROM public.fee_structures fs
  WHERE fs.school_id = p_school_id
    AND fs.academic_year_id = p_academic_year_id
    AND fs.class_id = p_class_id
    AND fs.active = true
  ORDER BY fs.created_at DESC
  LIMIT 1;

  IF NOT FOUND THEN
    SELECT *
    INTO v_structure
    FROM public.fee_structures fs
    WHERE fs.school_id = p_school_id
      AND fs.academic_year_id = p_academic_year_id
      AND fs.class_id IS NULL
      AND fs.active = true
    ORDER BY fs.created_at DESC
    LIMIT 1;
  END IF;

  IF NOT FOUND OR NOT EXISTS (
    SELECT 1
    FROM public.fee_structure_items fsi
    WHERE fsi.school_id = p_school_id
      AND fsi.fee_structure_id = v_structure.id
      AND fsi.mandatory = true
      AND fsi.amount > 0
  ) THEN
    RETURN jsonb_build_object('bill_id', NULL, 'added_count', 0);
  END IF;

  SELECT b.id
  INTO v_bill_id
  FROM public.fee_bills b
  WHERE b.school_id = p_school_id
    AND b.student_id = p_student_id
    AND b.academic_year_id = p_academic_year_id
    AND b.status <> 'cancelled'
  ORDER BY b.created_at
  LIMIT 1
  FOR UPDATE;

  IF v_bill_id IS NULL THEN
    v_bill_number := 'BILL-' ||
      to_char(current_date, 'YYYYMMDD') || '-' ||
      upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));

    INSERT INTO public.fee_bills (
      school_id, student_id, academic_year_id, bill_number, bill_date,
      due_date, status, subtotal, discount, late_fee, total_amount,
      paid_amount, balance_amount, notes, created_by
    )
    VALUES (
      p_school_id, p_student_id, p_academic_year_id, v_bill_number,
      current_date, NULL, 'unpaid', 0, 0, 0, 0, 0, 0,
      'Mandatory fees from ' || v_structure.name, auth.uid()
    )
    RETURNING id INTO v_bill_id;
  END IF;

  FOR v_item IN
    SELECT fsi.fee_category_id, fsi.amount, fsi.frequency,
      fc.name AS category_name
    FROM public.fee_structure_items fsi
    JOIN public.fee_categories fc
      ON fc.id = fsi.fee_category_id
     AND fc.school_id = fsi.school_id
    WHERE fsi.school_id = p_school_id
      AND fsi.fee_structure_id = v_structure.id
      AND fsi.mandatory = true
      AND fsi.amount > 0
  LOOP
    SELECT fbi.id
    INTO v_item_id
    FROM public.fee_bill_items fbi
    WHERE fbi.school_id = p_school_id
      AND fbi.bill_id = v_bill_id
      AND fbi.fee_structure_id = v_structure.id
      AND fbi.fee_category_id = v_item.fee_category_id
    ORDER BY fbi.created_at
    LIMIT 1
    FOR UPDATE;

    IF v_item_id IS NOT NULL THEN
      v_item_id := NULL;
      CONTINUE;
    END IF;

    v_multiplier := CASE v_item.frequency
      WHEN 'monthly' THEN 12
      WHEN 'quarterly' THEN 4
      WHEN 'half_yearly' THEN 2
      ELSE 1
    END;
    v_amount := round(v_item.amount * v_multiplier, 2);

    INSERT INTO public.fee_bill_items (
      school_id, bill_id, fee_structure_id, fee_category_id,
      description, fee_type, amount, discount, net_amount
    )
    VALUES (
      p_school_id, v_bill_id, v_structure.id, v_item.fee_category_id,
      v_item.category_name, v_item.frequency, v_amount, 0, v_amount
    );

    v_added_count := v_added_count + 1;
  END LOOP;

  IF v_added_count > 0 THEN
    PERFORM public.recalculate_fee_bill(v_bill_id);
  END IF;

  RETURN jsonb_build_object('bill_id', v_bill_id, 'added_count', v_added_count);
END;
$function$;

REVOKE ALL ON FUNCTION public.assign_admission_mandatory_fees(uuid, uuid, uuid, uuid)
  FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';

-- Receipt rows are authoritative for bills with recorded payments. Repair
-- legacy bill headers so pending-fee and carry-forward operations agree.
WITH payment_totals AS (
  SELECT
    school_id,
    bill_id,
    round(sum(coalesce(amount, 0)), 2) AS paid_amount
  FROM public.fee_payments
  WHERE bill_id IS NOT NULL
  GROUP BY school_id, bill_id
)
UPDATE public.fee_bills AS bill
SET
  paid_amount = payment_totals.paid_amount,
  balance_amount = greatest(
    round(coalesce(bill.total_amount, 0) - payment_totals.paid_amount, 2),
    0
  )
FROM payment_totals
WHERE bill.id = payment_totals.bill_id
  AND bill.school_id = payment_totals.school_id
  AND (
    bill.paid_amount IS DISTINCT FROM payment_totals.paid_amount
    OR bill.balance_amount IS DISTINCT FROM greatest(
      round(coalesce(bill.total_amount, 0) - payment_totals.paid_amount, 2),
      0
    )
  );

import type { SupabaseClient } from "@supabase/supabase-js";
import { pagedRead } from "@/lib/supabase/paged-read";

export async function loadFinancialStats(
  supabase: SupabaseClient,
  schoolId: string,
  monthStartDate: string,
  nextMonthStartDate: string,
  feesEnabled: boolean,
) {
  if (!feesEnabled) return { feeCollection: 0, expenses: 0 };

  const [paymentResult, expenseResult] = await Promise.all([
    pagedRead((from, to) =>
      supabase
        .from("fee_payments")
        .select("amount")
        .eq("school_id", schoolId)
        .gte("payment_date", monthStartDate)
        .lt("payment_date", nextMonthStartDate)
        .order("id", { ascending: true })
        .range(from, to),
    ),
    pagedRead((from, to) =>
      supabase
        .from("expenses")
        .select("amount")
        .eq("school_id", schoolId)
        .gte("expense_date", monthStartDate)
        .lt("expense_date", nextMonthStartDate)
        .order("id", { ascending: true })
        .range(from, to),
    ),
  ]);
  if (paymentResult.error) throw paymentResult.error;
  if (expenseResult.error) throw expenseResult.error;

  return {
    feeCollection: (paymentResult.data || []).reduce(
      (total, row) => total + Number(row.amount || 0),
      0,
    ),
    expenses: (expenseResult.data || []).reduce(
      (total, row) => total + Number(row.amount || 0),
      0,
    ),
  };
}

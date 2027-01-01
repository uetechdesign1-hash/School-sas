"use client";

import { useMemo } from "react";
import { createClient } from "@/lib/supabase/client";
import { Card, DataTable, ErrorBanner, LoadingBlock, PageHeader } from "@/components/business/ui";
import { useAsyncData } from "@/components/business/hooks";
import { annualPrice, strengthRange, type AnnualPricingData } from "@/lib/business/annual-pricing";
import { formatDate, formatInr, planLabel } from "@/lib/business/format";
import type { PlanPrice, PlanWithPrice } from "@/lib/business/types";

export function PlansPage() {
  const supabase = useMemo(() => createClient(), []);
  const { data, error, loading } = useAsyncData(async () => {
    const [plans, prices, pricing] = await Promise.all([
      supabase.from("subscription_plans").select("*").order("sort_order"),
      supabase.from("subscription_plan_prices").select("*").order("effective_from", { ascending: false }),
      supabase.rpc("get_annual_pricing"),
    ]);
    for (const result of [plans, prices, pricing]) if (result.error) throw result.error;
    return { plans: (plans.data ?? []) as PlanWithPrice[], prices: (prices.data ?? []) as PlanPrice[], pricing: pricing.data as AnnualPricingData };
  });
  if (loading && !data) return <LoadingBlock />;
  if (!data) return <ErrorBanner message={error} />;

  return (
    <>
      <PageHeader title="Subscription plans" description="New schools use annual prices based on student strength. Prices exclude applicable GST; negotiated prices remain available." />
      <ErrorBanner message={error} />
      <Card title="Annual prices for new schools">
        <DataTable rows={data.pricing.students} rowKey={(row) => String(row.min_students)} columns={[
          { header: "Students", cell: (row) => strengthRange(row.min_students, row.max_students) },
          { header: "Plan 1", cell: (row) => annualPrice(row.plan1) },
          { header: "Plan 2", cell: (row) => annualPrice(row.plan2) },
          { header: "Plan 1 + 2", cell: (row) => annualPrice(row.both) },
        ]} />
        <p className="mt-3 text-sm text-slate-600">Above 3,000 students: custom quotation. Plans 3 and 4 are coming later. Existing agreements retain their signed prices.</p>
      </Card>
      <Card title="Legacy price history" className="mt-6">
        <p className="mb-3 text-sm text-slate-600">These historic prices do not determine the new student-tier prices.</p>
        <DataTable rows={data.prices} rowKey={(row) => row.id} columns={[
          { header: "Plan", cell: (row) => planLabel(data.plans.find((plan) => plan.id === row.plan_id)?.code) },
          { header: "List price", cell: (row) => formatInr(row.default_price), align: "right" },
          { header: "From", cell: (row) => formatDate(row.effective_from) },
          { header: "To", cell: (row) => row.effective_to ? formatDate(row.effective_to) : "Legacy" },
        ]} />
      </Card>
    </>
  );
}

import { useMemo } from "react";
import { useAsyncData } from "@/components/business/hooks";
import { annualPrice, strengthRange, type AnnualPricingData } from "@/lib/business/annual-pricing";
import { createClient } from "@/lib/supabase/client";

export function AnnualPricing() {
  const supabase = useMemo(() => createClient(), []);
  const { data, error, loading } = useAsyncData(async () => {
    const result = await supabase.rpc("get_annual_pricing");
    if (result.error) throw result.error;
    return result.data as AnnualPricingData;
  });
  const plans = [
    { title: "Plan 1", name: "School Management + Accounting", details: "Students, classes, fees, attendance, expenses, reports and accounting.", status: "Available" },
    { title: "Plan 2", name: "Staff Management", details: "Staff records, attendance, salary, payroll and payslips.", status: "Available" },
    { title: "Plan 3", name: "Parent Communication App & Teaching Staff", details: "Parent communication and teaching staff.", status: "Coming later" },
    { title: "Plan 4", name: "Bus plan", details: "Pricing based on the number of buses.", status: "Coming later" },
  ];

  return (
    <section id="pricing" className="scroll-mt-24 bg-slate-50 px-5 py-20 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-7xl">
        <p className="text-sm font-bold uppercase tracking-widest text-indigo-600">Simple annual pricing</p>
        <h2 className="mt-3 text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">Plans that grow with your school</h2>
        <p className="mt-4 max-w-3xl text-slate-600">Prices are annual and exclude applicable GST. Plans 1 and 2 are available now; Plans 3 and 4 and bundles including Plan 3 are planned for later.</p>
        <div className="mt-8 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {plans.map((plan) => (
            <div key={plan.title} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between gap-2"><span className="font-bold text-indigo-700">{plan.title}</span><span className="rounded-full bg-indigo-50 px-2 py-1 text-xs font-semibold text-indigo-700">{plan.status}</span></div>
              <h3 className="mt-4 font-bold text-slate-900">{plan.name}</h3>
              <p className="mt-2 text-sm text-slate-600">{plan.details}</p>
            </div>
          ))}
        </div>
        {loading ? <p className="mt-8 text-slate-600">Loading prices...</p> : error || !data ? <p className="mt-8 text-red-700" role="alert">Prices are temporarily unavailable. Please contact us for a quotation.</p> : <>
        <div className="mt-10 overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
          <table className="w-full min-w-[700px] text-left text-sm">
            <caption className="px-5 py-4 text-left text-lg font-bold text-slate-900">Annual price by student strength</caption>
            <thead className="bg-indigo-950 text-white"><tr>{["Students", "Plan 1", "Plan 2", "Plan 3*", "Plan 1 + 2", "All 3 plans*"].map((label) => <th key={label} scope="col" className="px-5 py-3 font-semibold">{label}</th>)}</tr></thead>
            <tbody className="divide-y divide-slate-100">
              {data.students.map((row) => <tr key={row.min_students}><th scope="row" className="px-5 py-3 font-semibold">{strengthRange(row.min_students, row.max_students)}</th>{[row.plan1, row.plan2, row.plan3, row.both, row.all_plans].map((price, index) => <td key={index} className="px-5 py-3">{annualPrice(price)}</td>)}</tr>)}
              <tr><th scope="row" className="px-5 py-3">Above 3,000</th><td colSpan={5} className="px-5 py-3">Custom quotation</td></tr>
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-sm text-slate-500">* Plan 3 and the all-three bundle are coming later.</p>
        <div className="mt-8 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h3 className="text-xl font-bold">Plan 4 · Annual bus pricing <span className="text-sm font-medium text-indigo-600">(coming later)</span></h3>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {data.buses.map((row) => <div key={row.min_buses} className="rounded-xl bg-slate-50 p-4"><div className="text-sm text-slate-600">{strengthRange(row.min_buses, row.max_buses)} buses</div><div className="mt-1 text-lg font-bold">{annualPrice(row.price)}</div></div>)}
            <div className="rounded-xl bg-slate-50 p-4"><div className="text-sm text-slate-600">Above 40 buses</div><div className="mt-1 text-lg font-bold">Custom quote</div></div>
          </div>
        </div>
        </>}
        <a href="#contact" className="mt-8 inline-flex rounded-xl bg-indigo-600 px-5 py-3 font-semibold text-white hover:bg-indigo-700">Contact us for a quote</a>
      </div>
    </section>
  );
}

"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Card, DataTable, ErrorBanner, Field, LoadingBlock, PageHeader, buttonClass, inputClass } from "@/components/business/ui";
import { formatDate, formatInr } from "@/lib/business/format";
import { createClient } from "@/lib/supabase/client";

type Year = { id: string; name: string; start_date: string; end_date: string; is_current: boolean };
type Entry = { id: string; date: string; number?: string | null; description: string | null; kind: string; amount: number | string };
type Report = {
  school_name: string;
  years: Year[];
  selected_year_id: string | null;
  receipts: Entry[];
  payments: Entry[];
  annual_income: number | string | null;
  annual_expense: number | string | null;
};

function localToday() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export function DirectorBranchReport({ schoolId }: { schoolId: string }) {
  const supabase = useMemo(() => createClient(), []);
  const [date, setDate] = useState(localToday);
  const [yearId, setYearId] = useState("");
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setError("");
      try {
        const { data, error: resultError } = await supabase.rpc("director_branch_financial_report", {
          p_school_id: schoolId,
          p_date: date,
          p_academic_year_id: yearId || null,
        });
        if (resultError) throw new Error(resultError.message);
        if (!data || !Array.isArray(data.receipts) || !Array.isArray(data.payments) || !Array.isArray(data.years)) {
          throw new Error("The branch report could not be verified.");
        }
        if (active) setReport(data as Report);
      } catch (caught) {
        if (!active) return;
        setReport(null);
        setError(caught instanceof Error ? caught.message : "Unable to load the branch report.");
      } finally {
        if (active) setLoading(false);
      }
    }
    if (date) void load();
    return () => { active = false; };
  }, [date, schoolId, supabase, yearId]);

  const dailyIncome = report?.receipts.reduce((total, entry) => total + Number(entry.amount), 0) ?? 0;
  const dailyExpense = report?.payments.reduce((total, entry) => total + Number(entry.amount), 0) ?? 0;
  const selectedYear = report?.years.find((year) => year.id === report.selected_year_id);

  return (
    <>
      <PageHeader title={report?.school_name || "School branch report"} description="Read-only financial reports from this branch's school records." actions={<Link className={buttonClass("secondary")} href="/director">Back to branches</Link>} />
      <ErrorBanner message={error} />
      {!date ? <ErrorBanner message="Select a date to view the report." /> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Daily report date"><input className={inputClass} type="date" value={date} onChange={(event) => setDate(event.target.value)} required /></Field>
        <Field label="Academic year">
          <select className={inputClass} value={yearId || report?.selected_year_id || ""} onChange={(event) => setYearId(event.target.value)} disabled={!report?.years.length}>
            {!report?.years.length ? <option value="">No academic year available</option> : null}
            {report?.years.map((year) => <option key={year.id} value={year.id}>{year.name}{year.is_current ? " (current)" : ""}</option>)}
          </select>
        </Field>
      </div>
      {date && loading ? <LoadingBlock label="Loading branch report..." /> : null}
      {date && !loading && report ? (
        <div className="mt-6 space-y-6">
          <Card title={`Daily receipts and payments — ${formatDate(date)}`}>
            <div className="grid gap-4 sm:grid-cols-3">
              <Total label="Receipts" amount={dailyIncome} />
              <Total label="Payments / expenses" amount={dailyExpense} />
              <Total label="Net" amount={dailyIncome - dailyExpense} />
            </div>
          </Card>
          <Card title="Receipts">
            <DataTable rows={report.receipts} rowKey={(row) => `${row.kind}-${row.id}`} empty="No receipts recorded for this date." columns={[
              { header: "Receipt", cell: (row) => row.number || "-" },
              { header: "Type", cell: (row) => row.kind },
              { header: "Description", cell: (row) => row.description || "-" },
              { header: "Amount", cell: (row) => formatInr(row.amount), align: "right" },
            ]} />
          </Card>
          <Card title="Expenditure and vendor payments">
            <DataTable rows={report.payments} rowKey={(row) => `${row.kind}-${row.id}`} empty="No payments recorded for this date." columns={[
              { header: "Type", cell: (row) => row.kind },
              { header: "Description", cell: (row) => row.description || "-" },
              { header: "Amount", cell: (row) => formatInr(row.amount), align: "right" },
            ]} />
          </Card>
          <Card title="Academic year income and expenditure">
            {selectedYear && report.annual_income !== null && report.annual_expense !== null ? (
              <>
                <p className="mb-4 text-sm text-slate-500">{selectedYear.name}: {formatDate(selectedYear.start_date)} to {formatDate(selectedYear.end_date)}</p>
                <div className="grid gap-4 sm:grid-cols-3">
                  <Total label="Income" amount={Number(report.annual_income)} />
                  <Total label="Expenditure" amount={Number(report.annual_expense)} />
                  <Total label="Net" amount={Number(report.annual_income) - Number(report.annual_expense)} />
                </div>
                <p className="mt-4 text-xs text-slate-500">Income follows the school statistics report. Daily receipts may differ from accounting income.</p>
              </>
            ) : <p className="text-sm text-slate-500">This school has no academic year with dates configured.</p>}
          </Card>
        </div>
      ) : null}
    </>
  );
}

function Total({ label, amount }: { label: string; amount: number }) {
  return <div className="rounded-xl bg-slate-50 p-4"><p className="text-xs text-slate-500">{label}</p><p className="mt-1 text-lg font-semibold text-slate-900">{formatInr(amount)}</p></div>;
}

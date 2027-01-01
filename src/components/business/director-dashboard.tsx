"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Building2, ClipboardList, GraduationCap, Users } from "lucide-react";
import { StatCard } from "@/components/ui/stat-card";
import { Card, ErrorBanner, LoadingBlock, PageHeader, buttonClass } from "@/components/business/ui";
import { createClient } from "@/lib/supabase/client";

type Branch = {
  school_id: string;
  name: string;
  branch_name: string | null;
  city: string | null;
  district: string | null;
  state: string | null;
  status: string | null;
  student_count: number;
  staff_count: number;
  pending_admissions: number;
  admission_enabled: boolean;
  admission_token: string | null;
};

type Dashboard = {
  group: { id: string; name: string; public_token: string };
  branches: Branch[];
};

export function DirectorDashboard() {
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError("");
      const { data: result, error: resultError } = await createClient().rpc("director_dashboard");
      if (resultError) throw resultError;
      if (!result?.group || !Array.isArray(result.branches)) throw new Error("Director dashboard data could not be verified.");
      setData(result as Dashboard);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to load Director dashboard.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // Load data asynchronously so the loader owns its request lifecycle.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  async function copyGroupAdmissionLink() {
    if (!data) return;
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/director-admission/${data.group.public_token}`);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setError("Unable to copy the link. Select and copy the URL from your browser.");
    }
  }

  if (loading) return <LoadingBlock label="Loading Director dashboard..." />;
  if (!data) return <ErrorBanner message={error || "Unable to load Director dashboard."} />;

  const students = data.branches.reduce((total, branch) => total + Number(branch.student_count || 0), 0);
  const staff = data.branches.reduce((total, branch) => total + Number(branch.staff_count || 0), 0);
  const pending = data.branches.reduce((total, branch) => total + Number(branch.pending_admissions || 0), 0);

  return (
    <>
      <PageHeader title={`${data.group.name} dashboard`} description="A group-level overview of your linked school branches." actions={<div className="flex flex-wrap gap-2"><Link className={buttonClass("secondary")} href="/director/admissions">Manage online admissions</Link><Link className={buttonClass()} href="/director/schools/new">Create school</Link></div>} />
      <ErrorBanner message={error} />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard title="School branches" value={String(data.branches.length)} subtitle="Linked schools" icon={<Building2 className="h-5 w-5" />} />
        <StatCard title="Active students" value={String(students)} subtitle="Across all branches" icon={<GraduationCap className="h-5 w-5" />} />
        <StatCard title="Active staff" value={String(staff)} subtitle="Across all branches" icon={<Users className="h-5 w-5" />} />
        <StatCard title="Pending admissions" value={String(pending)} subtitle="Applications awaiting review" icon={<ClipboardList className="h-5 w-5" />} />
      </div>

      <Card className="mt-6" title="Parent admission link">
        <p className="text-sm text-slate-600">Share this single link with parents. It lists the branches that currently have online admissions enabled, so parents can choose their area and school.</p>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <code className="max-w-full break-all rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-700">{`/director-admission/${data.group.public_token}`}</code>
          <button type="button" className={buttonClass("secondary")} onClick={copyGroupAdmissionLink}>{copied ? "Copied" : "Copy link"}</button>
        </div>
      </Card>

      <div className="mt-6 space-y-4">
        <h2 className="text-lg font-semibold text-slate-900">Your school branches</h2>
        {data.branches.length === 0 ? (
          <Card><p className="text-sm text-slate-600">No branches are linked yet. Create your first school branch to get started.</p></Card>
        ) : data.branches.map((branch) => (
          <Card key={branch.school_id}>
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <h3 className="font-semibold text-slate-900">{branch.branch_name || branch.name}</h3>
                <p className="mt-1 text-sm text-slate-500">{[branch.city, branch.district, branch.state].filter(Boolean).join(", ") || "Location not set"}</p>
              </div>
              <span className={`rounded-full px-3 py-1 text-xs font-semibold ${branch.status === "suspended" ? "bg-red-100 text-red-700" : "bg-emerald-100 text-emerald-700"}`}>{branch.status || "active"}</span>
            </div>
            <dl className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
              <div><dt className="text-slate-500">Students</dt><dd className="mt-1 font-semibold text-slate-900">{branch.student_count}</dd></div>
              <div><dt className="text-slate-500">Staff</dt><dd className="mt-1 font-semibold text-slate-900">{branch.staff_count}</dd></div>
              <div><dt className="text-slate-500">Pending applications</dt><dd className="mt-1 font-semibold text-slate-900">{branch.pending_admissions}</dd></div>
              <div><dt className="text-slate-500">Online admission</dt><dd className="mt-1 font-semibold text-slate-900">{branch.admission_enabled ? "Enabled" : "Not set up"}</dd></div>
            </dl>
            <div className="mt-4 flex flex-wrap gap-2">
              <Link className={buttonClass("secondary")} href={`/director/schools/${branch.school_id}`}>View branch reports</Link>
              <Link className={buttonClass("secondary")} href={`/director/admissions?school=${branch.school_id}`}>Manage branch admission link</Link>
              {branch.admission_enabled && branch.admission_token ? <Link className={buttonClass("secondary")} href={`/admission-form/${branch.admission_token}`} target="_blank">Open public form</Link> : null}
            </div>
          </Card>
        ))}
      </div>
    </>
  );
}

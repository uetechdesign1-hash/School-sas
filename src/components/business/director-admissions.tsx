"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Card, ErrorBanner, Field, LoadingBlock, PageHeader, buttonClass, inputClass } from "@/components/business/ui";
import { createClient } from "@/lib/supabase/client";

type Branch = {
  school_id: string;
  name: string;
  branch_name: string | null;
  city: string | null;
  district: string | null;
  state: string | null;
  admission_enabled: boolean;
  admission_token: string | null;
  admission_academic_year_id: string | null;
  admission_year_name: string | null;
};

type AcademicYear = { id: string; name: string; is_current: boolean };
type Settings = { public_token: string; academic_year_id: string; academic_year_name: string; is_enabled: boolean };

export function DirectorAdmissions() {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [selectedSchoolId, setSelectedSchoolId] = useState("");
  const [years, setYears] = useState<AcademicYear[]>([]);
  const [yearId, setYearId] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const selectedBranch = branches.find((branch) => branch.school_id === selectedSchoolId) ?? null;
  const settings: Settings | null = selectedBranch?.admission_token
    ? {
        public_token: selectedBranch.admission_token,
        academic_year_id: selectedBranch.admission_academic_year_id ?? "",
        academic_year_name: selectedBranch.admission_year_name ?? "",
        is_enabled: selectedBranch.admission_enabled,
      }
    : null;

  const loadBranches = useCallback(async () => {
    try {
      setLoading(true);
      setError("");
      const { data, error: loadError } = await supabase.rpc("director_dashboard");
      if (loadError) throw loadError;
      if (!data?.group || !Array.isArray(data.branches)) throw new Error("Director branch access could not be verified.");
      const loaded = data.branches as Branch[];
      setBranches(loaded);
      setSelectedSchoolId((current) => current && loaded.some((branch) => branch.school_id === current) ? current : loaded[0]?.school_id ?? "");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to load branches.");
    } finally {
      setLoading(false);
    }
  }, [supabase]);

  useEffect(() => {
    // The loader sets loading state before and after the network request.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadBranches();
  }, [loadBranches]);

  useEffect(() => {
    let active = true;
    async function loadYears() {
      if (!selectedSchoolId) {
        setYears([]);
        setYearId("");
        return;
      }
      try {
        setError("");
        const { data, error: yearsError } = await supabase.rpc("director_academic_years", {
          p_school_id: selectedSchoolId,
        });
        if (yearsError) throw yearsError;
        const loaded = (Array.isArray(data) ? data : []) as AcademicYear[];
        if (!active) return;
        setYears(loaded);
        setYearId((current) => loaded.some((year) => year.id === current)
          ? current
          : loaded.some((year) => year.id === selectedBranch?.admission_academic_year_id)
            ? selectedBranch?.admission_academic_year_id ?? ""
          : loaded.find((year) => year.is_current)?.id ?? loaded[0]?.id ?? "");
      } catch (caught) {
        if (active) setError(caught instanceof Error ? caught.message : "Unable to load branch academic years.");
      }
    }
    void loadYears();
    return () => { active = false; };
  }, [selectedBranch?.admission_academic_year_id, selectedSchoolId, supabase]);

  async function saveLink() {
    if (!selectedBranch || !yearId) {
      setError(years.length ? "Select an academic year." : "Create an academic year in this branch before generating a link.");
      return;
    }
    try {
      setSaving(true);
      setError("");
      setNotice("");
      const { data, error: saveError } = await supabase.rpc("director_save_admission_form", {
        p_school_id: selectedBranch.school_id,
        p_academic_year_id: yearId,
      });
      if (saveError) throw saveError;
      const saved = data as Settings;
      if (!saved?.public_token) throw new Error("The admission link was not returned.");
      setBranches((current) => current.map((branch) => branch.school_id === selectedBranch.school_id
        ? {
            ...branch,
            admission_enabled: true,
            admission_token: saved.public_token,
            admission_academic_year_id: saved.academic_year_id,
            admission_year_name: saved.academic_year_name,
          }
        : branch));
      setNotice("Admission form link is ready for this branch.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to generate the branch admission link.");
    } finally {
      setSaving(false);
    }
  }

  async function toggleLink() {
    if (!selectedBranch || !settings) return;
    try {
      setSaving(true);
      setError("");
      setNotice("");
      const { data, error: toggleError } = await supabase.rpc("director_set_admission_form_enabled", {
        p_school_id: selectedBranch.school_id,
        p_is_enabled: !settings.is_enabled,
      });
      if (toggleError) throw toggleError;
      const updated = data as Settings;
      setBranches((current) => current.map((branch) => branch.school_id === selectedBranch.school_id
        ? {
            ...branch,
            admission_enabled: updated.is_enabled,
            admission_token: updated.public_token,
            admission_academic_year_id: updated.academic_year_id,
            admission_year_name: updated.academic_year_name,
          }
        : branch));
      setNotice(updated.is_enabled ? "The branch admission form is now enabled." : "The branch admission form is now disabled.");
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to update the admission link.");
    } finally {
      setSaving(false);
    }
  }

  async function copyLink() {
    if (!settings) return;
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/admission-form/${settings.public_token}`);
      setNotice("Branch admission link copied.");
      setError("");
    } catch {
      setError("Unable to copy the link. Open the public form and copy its address.");
    }
  }

  if (loading) return <LoadingBlock label="Loading branch admission settings..." />;

  return (
    <>
      <PageHeader title="Online admissions" description="Generate and manage an admission link for each school branch. Parents can choose their area through the group link on your dashboard." />
      <ErrorBanner message={error} />
      {notice ? <p role="status" className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</p> : null}
      <Card>
        {branches.length === 0 ? <p className="text-sm text-slate-600">There are no school branches linked to your Director account yet.</p> : (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="School branch" required>
              <select className={inputClass} value={selectedSchoolId} onChange={(event) => setSelectedSchoolId(event.target.value)}>
                {branches.map((branch) => <option key={branch.school_id} value={branch.school_id}>{branch.branch_name || branch.name}{branch.city ? ` — ${branch.city}` : ""}</option>)}
              </select>
            </Field>
            <Field label="Academic year" required>
              <select className={inputClass} value={yearId} onChange={(event) => setYearId(event.target.value)} disabled={!years.length}>
                <option value="">{years.length ? "Select academic year" : "No active academic years"}</option>
                {years.map((year) => <option key={year.id} value={year.id}>{year.name}{year.is_current ? " (Current)" : ""}</option>)}
              </select>
            </Field>
          </div>
        )}
        {selectedBranch ? (
          <div className="mt-5 border-t border-slate-100 pt-5">
            {settings ? (
              <>
                <p className="text-sm text-slate-600">Link for {selectedBranch.branch_name || selectedBranch.name}:</p>
                <code className="mt-2 block break-all rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-700">/admission-form/{settings.public_token}</code>
                <p className="mt-2 text-xs text-slate-500">Academic year: {settings.academic_year_name || years.find((year) => year.id === settings.academic_year_id)?.name || "Selected year"} · {settings.is_enabled ? "Enabled" : "Disabled"}</p>
                <div className="mt-4 flex flex-wrap gap-2">
                  <button type="button" className={buttonClass()} onClick={copyLink}>Copy branch link</button>
                  {yearId && yearId !== settings.academic_year_id ? <button type="button" className={buttonClass("secondary")} onClick={saveLink} disabled={saving}>{saving ? "Updating..." : "Update academic year"}</button> : null}
                  <button type="button" className={buttonClass("secondary")} onClick={toggleLink} disabled={saving}>{settings.is_enabled ? "Disable link" : "Enable link"}</button>
                  {settings.is_enabled ? <a className={buttonClass("secondary")} href={`/admission-form/${settings.public_token}`} target="_blank" rel="noreferrer">Preview form</a> : null}
                </div>
              </>
            ) : (
              <button type="button" className={buttonClass()} onClick={saveLink} disabled={saving || !yearId}>{saving ? "Generating..." : "Generate admission link"}</button>
            )}
          </div>
        ) : null}
      </Card>
    </>
  );
}

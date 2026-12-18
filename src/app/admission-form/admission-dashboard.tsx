"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  CheckCircle2,
  Clipboard,
  Download,
  FileText,
  Link2,
  Search,
  Trash2,
  XCircle,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { pagedRead } from "@/lib/supabase/paged-read";
import { loadReceiptLogoDataUrl } from "@/lib/fees/generateReceipt";
import { createApplicationPdf } from "./admission-pdf";
import type {
  AdmissionApplication,
  AdmissionFormClass,
} from "./types";
import { admissionErrorMessage, fullName } from "./types";

type AcademicYear = {
  id: string;
  name: string;
  is_current: boolean;
};

type School = {
  name: string;
  logo_url: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
};

type AdmissionSettings = {
  public_token: string;
  academic_year_id: string;
  is_enabled: boolean;
  academic_year_name: string;
  school: School;
};

type Placement = {
  classId: string;
  sectionId: string;
};

const buttonClass = "rounded-xl px-4 py-2.5 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-60";

export default function AdmissionDashboard() {
  const router = useRouter();
  const [schoolId, setSchoolId] = useState("");
  const [school, setSchool] = useState<School | null>(null);
  const [years, setYears] = useState<AcademicYear[]>([]);
  const [classes, setClasses] = useState<AdmissionFormClass[]>([]);
  const [applications, setApplications] = useState<AdmissionApplication[]>([]);
  const [settings, setSettings] = useState<AdmissionSettings | null>(null);
  const [selectedYearId, setSelectedYearId] = useState("");
  const [placements, setPlacements] = useState<Record<string, Placement>>({});
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("pending");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      setError("");
      const supabase = createClient();
      const { data: { user }, error: userError } = await supabase.auth.getUser();
      if (userError) throw userError;
      if (!user) {
        router.replace("/login");
        return;
      }

      const { data: memberships, error: membershipError } = await supabase
        .from("school_users")
        .select("school_id, is_active")
        .eq("user_id", user.id)
        .eq("is_active", true)
        .limit(1);
      if (membershipError) throw membershipError;
      const resolvedSchoolId = memberships?.[0]?.school_id;
      if (!resolvedSchoolId) throw new Error("Your account is not assigned to a school.");
      setSchoolId(resolvedSchoolId);

      const [yearsResult, classesResult, sectionsResult, schoolResult, settingsResult, applicationsResult] = await Promise.all([
        supabase
          .from("academic_years")
          .select("id, name, is_current")
          .eq("school_id", resolvedSchoolId)
          .is("archived_at", null)
          .order("start_date", { ascending: false }),
        supabase
          .from("classes")
          .select("id, name, display_order")
          .eq("school_id", resolvedSchoolId)
          .order("display_order", { ascending: true })
          .order("name", { ascending: true }),
        supabase
          .from("sections")
          .select("id, class_id, name")
          .eq("school_id", resolvedSchoolId)
          .order("name", { ascending: true }),
        supabase
          .from("schools")
          .select("name, logo_url, address, city, state, postal_code")
          .eq("id", resolvedSchoolId)
          .single(),
        supabase.rpc("get_school_admission_form", { p_school_id: resolvedSchoolId }),
        pagedRead<AdmissionApplication>((from, to) =>
          supabase
            .from("admission_applications")
            .select("*")
            .eq("school_id", resolvedSchoolId)
            .order("created_at", { ascending: false })
            .range(from, to),
        ),
      ]);

      for (const result of [yearsResult, classesResult, sectionsResult, schoolResult, settingsResult, applicationsResult]) {
        if (result.error) throw result.error;
      }

      const loadedYears = (yearsResult.data || []) as AcademicYear[];
      const loadedClasses = (classesResult.data || []) as Array<{ id: string; name: string }>;
      const loadedSections = (sectionsResult.data || []) as Array<{ id: string; class_id: string; name: string }>;
      const loadedSchool = schoolResult.data as School;
      const loadedSettings = settingsResult.data as AdmissionSettings | null;
      const loadedApplications = applicationsResult.data;

      setYears(loadedYears);
      setSchool(loadedSchool);
      setSettings(loadedSettings);
      setSelectedYearId(
        loadedSettings?.academic_year_id ||
        loadedYears.find((year) => year.is_current)?.id ||
        loadedYears[0]?.id ||
        "",
      );
      setClasses(loadedClasses.map((schoolClass) => ({
        ...schoolClass,
        sections: loadedSections
          .filter((section) => section.class_id === schoolClass.id)
          .map(({ id, name }) => ({ id, name })),
      })));
      setApplications(loadedApplications);
      setPlacements(Object.fromEntries(loadedApplications.map((application) => [
        application.id,
        { classId: application.class_id, sectionId: "" },
      ])));
    } catch (loadError) {
      console.error("ADMISSION DASHBOARD LOAD ERROR:", loadError);
      setError(loadError instanceof Error ? loadError.message : "Unable to load admission applications.");
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    // Load asynchronously because the dashboard data depends on the active school membership.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadData();
  }, [loadData]);

  const visibleApplications = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase();
    return applications.filter((application) => {
      if (statusFilter !== "all" && application.status !== statusFilter) return false;
      if (!needle) return true;
      return [
        application.application_number,
        fullName(application),
        application.parent_phone,
        application.father_name,
        application.mother_name,
        application.emergency_contact,
        application.previous_school,
      ].filter((value): value is string => Boolean(value))
        .some((value) => value.toLocaleLowerCase().includes(needle));
    });
  }, [applications, search, statusFilter]);

  async function saveForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!schoolId || !selectedYearId) {
      setError("Create an academic year before generating an admission form link.");
      return;
    }
    try {
      setSaving(true);
      setError("");
      setNotice("");
      const { data, error: saveError } = await createClient().rpc("save_admission_form", {
        p_school_id: schoolId,
        p_academic_year_id: selectedYearId,
      });
      if (saveError) throw saveError;
      if (!data?.public_token) throw new Error("The admission link was not returned.");
      setSettings(data as AdmissionSettings);
      setNotice("Admission form link is ready.");
    } catch (saveError) {
      console.error("SAVE ADMISSION FORM ERROR:", saveError);
      setError(saveError instanceof Error ? saveError.message : "Unable to save the admission form.");
    } finally {
      setSaving(false);
    }
  }

  async function toggleLink() {
    if (!schoolId || !settings) return;
    try {
      setSaving(true);
      setError("");
      setNotice("");
      const { data, error: toggleError } = await createClient().rpc("set_admission_form_enabled", {
        p_school_id: schoolId,
        p_is_enabled: !settings.is_enabled,
      });
      if (toggleError) throw toggleError;
      setSettings(data as AdmissionSettings);
      setNotice(settings.is_enabled ? "The public link is now disabled." : "The public link is now enabled.");
    } catch (toggleError) {
      console.error("UPDATE ADMISSION LINK ERROR:", toggleError);
      setError(toggleError instanceof Error ? toggleError.message : "Unable to update the admission link.");
    } finally {
      setSaving(false);
    }
  }

  async function copyLink() {
    if (!settings) return;
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/admission-form/${settings.public_token}`);
      setNotice("Link copied. Add it to the school website.");
      setError("");
    } catch (copyError) {
      console.error("COPY ADMISSION LINK ERROR:", copyError);
      setError("Unable to copy the link. Select and copy the link text instead.");
    }
  }

  async function confirmApplication(application: AdmissionApplication) {
    const placement = placements[application.id];
    if (application.status === "pending" && (!placement?.classId || !placement.sectionId)) {
      setError("Select the confirmed class and section first.");
      return;
    }
    try {
      setSaving(true);
      setError("");
      setNotice("");
      const { data, error: confirmError } = await createClient().rpc("confirm_admission_application", {
        p_application_id: application.id,
        p_class_id: application.status === "pending" ? placement.classId : application.class_id,
        p_section_id: application.status === "pending" ? placement.sectionId : null,
      });
      if (confirmError) throw confirmError;
      let studentId = typeof data?.student_id === "string" ? data.student_id : "";
      if (!studentId) {
        const { data: savedApplication, error: lookupError } = await createClient()
          .from("admission_applications")
          .select("student_id")
          .eq("id", application.id)
          .eq("school_id", schoolId)
          .eq("status", "confirmed")
          .maybeSingle();
        if (lookupError) throw lookupError;
        studentId = savedApplication?.student_id || "";
      }
      if (!studentId) {
        throw new Error("The confirmation request completed, but the student record could not be found. Refresh applications before retrying.");
      }
      router.push(`/dashboard/students/${studentId}`);
    } catch (confirmError) {
      console.error("CONFIRM ADMISSION APPLICATION ERROR:", confirmError);
      setError(admissionErrorMessage(confirmError, "Unable to confirm this application."));
    } finally {
      setSaving(false);
    }
  }

  async function rejectApplication(application: AdmissionApplication) {
    if (!window.confirm(`Reject application ${application.application_number}?`)) return;
    try {
      setSaving(true);
      setError("");
      setNotice("");
      const { error: rejectError } = await createClient().rpc("reject_admission_application", {
        p_application_id: application.id,
        p_decision_note: null,
      });
      if (rejectError) throw rejectError;
      setNotice(`${application.application_number} was rejected.`);
      await loadData();
    } catch (rejectError) {
      console.error("REJECT ADMISSION APPLICATION ERROR:", rejectError);
      setError(rejectError instanceof Error ? rejectError.message : "Unable to reject this application.");
    } finally {
      setSaving(false);
    }
  }

  async function deleteApplication(application: AdmissionApplication) {
    const confirmedStudentMessage = application.student_id
      ? "\n\nThe confirmed student record will not be deleted."
      : "";
    if (!window.confirm(
      `Permanently delete application ${application.application_number} for ${fullName(application)}? This cannot be undone.${confirmedStudentMessage}`,
    )) return;

    try {
      setSaving(true);
      setError("");
      setNotice("");
      const { error: deleteError } = await createClient().rpc("delete_admission_application", {
        p_application_id: application.id,
      });
      if (deleteError) throw deleteError;
      setApplications((current) => current.filter((item) => item.id !== application.id));
      setNotice(
        application.student_id
          ? `Application ${application.application_number} deleted. The student record remains.`
          : `Application ${application.application_number} deleted.`,
      );
    } catch (deleteError) {
      console.error("DELETE ADMISSION APPLICATION ERROR:", deleteError);
      setError(deleteError instanceof Error ? deleteError.message : "Unable to delete this application.");
    } finally {
      setSaving(false);
    }
  }

  async function downloadApplication(application: AdmissionApplication) {
    if (!school) return;
    try {
      setError("");
      const logo = await loadReceiptLogoDataUrl(school.logo_url);
      if (school.logo_url && !logo) {
        throw new Error("The school logo could not be loaded. Please try again.");
      }
      const schoolClass = classes.find((item) => item.id === application.class_id);
      createApplicationPdf(application, school, yearName(application.academic_year_id), schoolClass?.name || "", logo)
        .save(`Admission-Application-${application.application_number.replace(/[^a-zA-Z0-9-]/g, "-")}.pdf`);
    } catch (pdfError) {
      console.error("ADMISSION APPLICATION PDF ERROR:", pdfError);
      setError(pdfError instanceof Error ? pdfError.message : "Unable to create the application PDF.");
    }
  }

  function yearName(yearId: string) {
    const knownYear = years.find((year) => year.id === yearId)?.name;
    if (knownYear) return knownYear;
    const applicationNumber = applications.find((application) => application.academic_year_id === yearId)?.application_number;
    if (applicationNumber) {
      const separator = applicationNumber.lastIndexOf("/");
      if (separator > 0) return applicationNumber.slice(0, separator);
    }
    return settings?.academic_year_name || "";
  }

  function changePlacement(applicationId: string, key: keyof Placement, value: string) {
    setPlacements((current) => ({
      ...current,
      [applicationId]: {
        ...current[applicationId],
        [key]: value,
        ...(key === "classId" ? { sectionId: "" } : {}),
      },
    }));
  }

  const publicLink = settings ? `/admission-form/${settings.public_token}` : "";

  return (
    <main className="space-y-6 p-4 md:p-6">
      <header>
        <h1 className="text-2xl font-bold text-slate-900">Admission Forms</h1>
        <p className="mt-1 text-sm text-slate-600">Share an online application link, print applications, and confirm approved admissions.</p>
      </header>

      {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</div>}
      {notice && <div role="status" className="rounded-xl border border-green-200 bg-green-50 p-4 text-sm text-green-800">{notice}</div>}

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
        <div className="flex items-start gap-3">
          <div className="rounded-xl bg-blue-50 p-2 text-blue-700"><Link2 size={20} /></div>
          <div><h2 className="font-bold text-slate-900">Public admission link</h2><p className="mt-1 text-sm text-slate-600">Choose the academic year for new applications. The public form only collects applications; it does not create students until staff confirms them.</p></div>
        </div>
        <form onSubmit={saveForm} className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-end">
          <label className="block flex-1 text-sm font-medium text-slate-700">Academic year
            <select value={selectedYearId} onChange={(event) => setSelectedYearId(event.target.value)} disabled={saving || loading} required className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm">
              <option value="">Select academic year</option>
              {years.map((year) => <option key={year.id} value={year.id}>{year.name}{year.is_current ? " (Current)" : ""}</option>)}
            </select>
          </label>
          <button type="submit" disabled={saving || loading || years.length === 0} className={`${buttonClass} bg-blue-700 text-white hover:bg-blue-800`}>{saving ? "Saving…" : settings ? "Save academic year" : "Generate link"}</button>
        </form>
        {settings && (
          <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Share this link</p><p className="mt-1 break-all text-sm font-medium text-slate-800">{publicLink}</p><p className={`mt-2 text-xs font-semibold ${settings.is_enabled ? "text-green-700" : "text-amber-700"}`}>{settings.is_enabled ? "Link is active" : "Link is disabled"} · {settings.academic_year_name}</p></div>
              <div className="flex gap-2">
                <button type="button" onClick={() => void copyLink()} className={`${buttonClass} border border-slate-300 bg-white text-slate-700`}><Clipboard className="mr-2 inline" size={16} />Copy link</button>
                <button type="button" disabled={saving} onClick={() => void toggleLink()} className={`${buttonClass} ${settings.is_enabled ? "border border-amber-300 bg-white text-amber-800" : "bg-green-700 text-white"}`}>{settings.is_enabled ? "Disable link" : "Enable link"}</button>
              </div>
            </div>
          </div>
        )}
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div><h2 className="font-bold text-slate-900">Applications</h2><p className="mt-1 text-sm text-slate-600">Search by child name, parent phone, or application number.</p></div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <label className="relative block"><Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Name, phone, application no." className="w-full rounded-xl border border-slate-300 py-2.5 pl-9 pr-3 text-sm sm:w-72" /></label>
            <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} className="rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm"><option value="pending">Pending</option><option value="confirmed">Confirmed</option><option value="rejected">Rejected</option><option value="all">All applications</option></select>
          </div>
        </div>
        {loading ? <p className="mt-6 text-sm text-slate-500">Loading applications…</p> : visibleApplications.length === 0 ? <p className="mt-6 rounded-xl bg-slate-50 p-5 text-sm text-slate-600">No matching applications.</p> : (
          <div className="mt-5 space-y-4">
            {visibleApplications.map((application) => {
              const placement = placements[application.id] || { classId: application.class_id, sectionId: "" };
              const selectedClass = classes.find((item) => item.id === placement.classId);
              return (
                <article key={application.id} className="rounded-xl border border-slate-200 p-4 sm:p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div><p className="text-xs font-semibold uppercase tracking-wide text-blue-700">{application.application_number} · {yearName(application.academic_year_id)}</p><h3 className="mt-1 text-lg font-bold text-slate-900">{fullName(application)}</h3><p className="mt-1 text-sm text-slate-600">Parent phone: <a className="font-medium text-blue-700" href={`tel:${application.parent_phone}`}>{application.parent_phone}</a></p><p className="mt-1 text-sm text-slate-600">Requested class: {classes.find((item) => item.id === application.class_id)?.name || "—"} · Received {new Date(application.created_at).toLocaleDateString()}</p></div>
                    <StatusBadge status={application.status} />
                  </div>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <button type="button" onClick={() => void downloadApplication(application)} className={`${buttonClass} border border-slate-300 bg-white text-slate-700`}><Download className="mr-2 inline" size={16} />Print application</button>
                    <button type="button" disabled={saving} onClick={() => void deleteApplication(application)} className={`${buttonClass} border border-red-200 bg-white text-red-700 hover:bg-red-50`}><Trash2 className="mr-2 inline" size={16} />Delete application</button>
                    {application.status === "pending" && (
                      <>
                        <select aria-label={`Confirmed class for ${application.application_number}`} value={placement.classId} onChange={(event) => changePlacement(application.id, "classId", event.target.value)} className="rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm"><option value="">Select class</option>{classes.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
                        <select aria-label={`Confirmed section for ${application.application_number}`} value={placement.sectionId} onChange={(event) => changePlacement(application.id, "sectionId", event.target.value)} className="rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm"><option value="">Select section</option>{selectedClass?.sections.map((section) => <option key={section.id} value={section.id}>{section.name}</option>)}</select>
                        <button type="button" disabled={saving} onClick={() => void confirmApplication(application)} className={`${buttonClass} bg-green-700 text-white hover:bg-green-800`}><CheckCircle2 className="mr-2 inline" size={16} />Confirm admission</button>
                        <button type="button" disabled={saving} onClick={() => void rejectApplication(application)} className={`${buttonClass} border border-red-200 bg-white text-red-700 hover:bg-red-50`}><XCircle className="mr-2 inline" size={16} />Reject</button>
                      </>
                    )}
                    {application.student_id && <a href={`/dashboard/students/${application.student_id}`} className={`${buttonClass} border border-slate-300 bg-white text-slate-700`}><FileText className="mr-2 inline" size={16} />View student</a>}
                    {application.status === "confirmed" && application.student_id && (
                      <button type="button" disabled={saving} onClick={() => void confirmApplication(application)} className={`${buttonClass} bg-blue-700 text-white hover:bg-blue-800`}>
                        <CheckCircle2 className="mr-2 inline" size={16} />Open student &amp; verify fees
                      </button>
                    )}
                  </div>
                  {application.decision_note && <p className="mt-3 text-sm text-slate-600">Decision note: {application.decision_note}</p>}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </main>
  );
}

function StatusBadge({ status }: { status: AdmissionApplication["status"] }) {
  const colors = {
    pending: "bg-amber-50 text-amber-800",
    confirmed: "bg-green-50 text-green-800",
    rejected: "bg-red-50 text-red-800",
  };
  return <span className={`rounded-full px-3 py-1 text-xs font-bold capitalize ${colors[status]}`}>{status}</span>;
}

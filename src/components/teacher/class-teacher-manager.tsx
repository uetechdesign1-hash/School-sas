"use client";

import { useEffect, useState } from "react";

type Year = { id: string; name: string; is_current: boolean; archived_at: string | null };
type Class = { id: string; name: string };
type Section = { id: string; class_id: string; name: string };
type Staff = { id: string; first_name: string; middle_name: string | null; last_name: string | null; status: string };
type Assignment = {
  id: string; academic_year_id: string; class_id: string; section_id: string | null; staff_id: string;
  academic_year_name: string; class_name: string; section_name: string | null; staff_name: string;
  assigned_by: string; assigned_at: string; unassigned_by: string | null; unassigned_at: string | null; unassignment_reason: string | null;
};
type Data = { years: Year[]; classes: Class[]; sections: Section[]; staff: Staff[]; assignments: Assignment[] };

export function ClassTeacherManager({ schoolId }: { schoolId: string }) {
  const [access, setAccess] = useState<{ schoolId: string; allowed: boolean; error?: string } | null>(null);
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<Data | null>(null);
  const [yearId, setYearId] = useState("");
  const [classId, setClassId] = useState("");
  const [sectionId, setSectionId] = useState("");
  const [staffId, setStaffId] = useState("");
  const [reason, setReason] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  useEffect(() => {
    let active = true;
    async function check() {
      try {
        const response = await fetch(`/api/admin/class-teachers?schoolId=${encodeURIComponent(schoolId)}&check=1`, { cache: "no-store" });
        if (response.status === 403) {
          if (active) setAccess({ schoolId, allowed: false });
        } else if (!response.ok) {
          throw new Error("Unable to verify class teacher access.");
        } else if (active) setAccess({ schoolId, allowed: true });
      } catch (error) {
        if (active) setAccess({ schoolId, allowed: false, error: error instanceof Error ? error.message : "Unable to verify class teacher access." });
      }
    }
    void check();
    return () => { active = false; };
  }, [schoolId]);

  async function load() {
    const response = await fetch(`/api/admin/class-teachers?schoolId=${encodeURIComponent(schoolId)}`, { cache: "no-store" });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Unable to load assignments.");
    setData(result);
    setYearId((current) => current || result.years.find((year: Year) => year.is_current)?.id || "");
  }

  async function openDialog() {
    setOpen(true);
    setError("");
    setLoading(true);
    try { await load(); }
    catch (error) { setError(error instanceof Error ? error.message : "Unable to load assignments."); }
    finally { setLoading(false); }
  }

  const sections = data?.sections.filter((section) => section.class_id === classId) ?? [];
  const wholeClassAssignment = data?.assignments.find((item) =>
    item.academic_year_id === yearId && item.class_id === classId && item.section_id === null && !item.unassigned_at);
  const active = data?.assignments.find((item) =>
    item.academic_year_id === yearId && item.class_id === classId && item.section_id === (sectionId || null) && !item.unassigned_at);
  const selectedSectionValid = sections.length === 0 || !!sectionId || !!wholeClassAssignment;

  async function update(remove: boolean) {
    if (!yearId || !classId || !selectedSectionValid || (!remove && !staffId) || (remove && !active)) return;
    setLoading(true);
    setError("");
    setSuccess("");
    try {
      const response = await fetch("/api/admin/class-teachers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          schoolId, yearId, classId, sectionId: sectionId || null, staffId: remove ? null : staffId,
          expectedAssignmentId: active?.id ?? null, reason,
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Unable to update assignment.");
      await load();
      setReason("");
      setStaffId("");
      setSuccess(remove ? "Assignment removed; history retained." : "Assignment saved.");
    } catch (error) {
      setError(error instanceof Error ? error.message : "Unable to update assignment.");
    } finally { setLoading(false); }
  }

  const staffName = (id: string) => {
    const person = data?.staff.find((item) => item.id === id);
    return person ? [person.first_name, person.middle_name, person.last_name].filter(Boolean).join(" ") : id;
  };
  const history = data?.assignments.filter((item) => (!yearId || item.academic_year_id === yearId) &&
    (!classId || (item.class_id === classId && item.section_id === (sectionId || null)))) ?? [];
  const yearArchived = !!data?.years.find((year) => year.id === yearId)?.archived_at;

  if (access?.schoolId !== schoolId || !access.allowed) {
    return access?.schoolId === schoolId && access.error ? <p role="alert" className="text-sm text-red-700">{access.error}</p> : null;
  }

  return (
    <>
      <button type="button" onClick={() => void openDialog()} className="rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white">
        Class Teacher Assignment
      </button>
      {open && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
        <div role="dialog" aria-modal="true" aria-labelledby="teacher-assignment-title" className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white p-6 shadow-xl">
          <h2 id="teacher-assignment-title" className="text-xl font-bold">Class Teacher Assignment</h2>
          <p className="mt-1 text-sm text-slate-600">One active teacher per section, or per class without sections. A teacher can hold multiple assignments.</p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <label className="text-sm font-medium">Academic year
              <select value={yearId} onChange={(event) => setYearId(event.target.value)} className="mt-1 block w-full rounded border p-2">
                <option value="">All years (select year to assign)</option>
                {data?.years.map((year) => <option key={year.id} value={year.id}>{year.name}{year.is_current ? " (current)" : ""}{year.archived_at ? " (archived)" : ""}</option>)}
              </select>
            </label>
            <label className="text-sm font-medium">Class
              <select value={classId} onChange={(event) => { setClassId(event.target.value); setSectionId(""); }} className="mt-1 block w-full rounded border p-2">
                <option value="">Select class</option>
                {data?.classes.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
            {sections.length > 0 && <label className="text-sm font-medium">Section
              <select value={sectionId} onChange={(event) => setSectionId(event.target.value)} className="mt-1 block w-full rounded border p-2">
                <option value="">{wholeClassAssignment ? "Whole class (remove before assigning sections)" : "Select section"}</option>
                {sections.map((section) => <option key={section.id} value={section.id}>{section.name}</option>)}
              </select>
            </label>}
            <label className="text-sm font-medium">Teacher
              <select value={staffId} onChange={(event) => setStaffId(event.target.value)} className="mt-1 block w-full rounded border p-2">
                <option value="">Select active staff</option>
                {data?.staff.filter((item) => item.status === "active").map((item) => <option key={item.id} value={item.id}>{staffName(item.id)}</option>)}
              </select>
            </label>
          </div>
          {active && <p className="mt-3 text-sm">
            Current assignment: <strong>{data?.staff.some((item) => item.id === active.staff_id) ? staffName(active.staff_id) : active.staff_name}</strong>
            {!data?.staff.some((item) => item.id === active.staff_id && item.status === "active") && " (teacher inactive or removed; reassign or remove)"}
          </p>}
          <label className="mt-3 block text-sm font-medium">Reason for change or removal (optional)
            <input maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} className="mt-1 block w-full rounded border p-2" />
          </label>
          {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
          {success && <p role="status" className="mt-3 text-sm text-green-700">{success}</p>}
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" disabled={loading || yearArchived || !yearId || !classId || !selectedSectionValid || !staffId} onClick={() => void update(false)} className="rounded bg-indigo-600 px-4 py-2 text-sm text-white disabled:opacity-50">{active ? "Change teacher" : "Assign teacher"}</button>
            <button type="button" disabled={loading || yearArchived || !active} onClick={() => void update(true)} className="rounded border px-4 py-2 text-sm disabled:opacity-50">Remove assignment</button>
            <button type="button" disabled={loading} onClick={() => setOpen(false)} className="rounded border px-4 py-2 text-sm">Close</button>
          </div>
          {data && <section className="mt-6">
            <h3 className="font-semibold">Assignment history</h3>
            {history.length === 0 ? <p className="mt-2 text-sm text-slate-600">No assignments yet.</p> :
              <ul className="mt-2 space-y-2 text-sm">{history.map((item) => <li key={item.id} className="rounded border p-2">
                <strong>{item.staff_name}</strong> — {item.class_name}{item.section_name ? ` / ${item.section_name}` : ""}, {item.academic_year_name} — {item.unassigned_at ? "Closed" : "Active"}<br />
                Assigned {new Date(item.assigned_at).toLocaleString()} by {item.assigned_by}
                {item.unassigned_at && <>; ended {new Date(item.unassigned_at).toLocaleString()} by {item.unassigned_by || "system"}{item.unassignment_reason ? ` — ${item.unassignment_reason}` : ""}</>}
              </li>)}</ul>}
          </section>}
        </div>
      </div>}
    </>
  );
}

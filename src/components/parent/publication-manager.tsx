"use client";

import { useState, type FormEvent } from "react";

type Kind = "progress" | "schedule" | "circular" | "fee_reminder" | "event";
type Student = { id: string; first_name: string; middle_name: string | null; last_name: string | null; admission_no: string | null };
type Publication = { id: string; student_id: string | null; kind: Kind; title: string; body: string; record_date: string; published: boolean };
const labels: Record<Kind, string> = { progress: "Progress report", schedule: "Schedule", circular: "Circular", fee_reminder: "Fee reminder", event: "Holiday / event" };

export function PublicationManager({ schoolId }: { schoolId: string }) {
  const [open, setOpen] = useState(false);
  const [students, setStudents] = useState<Student[]>([]);
  const [items, setItems] = useState<Publication[]>([]);
  const [id, setId] = useState<string | null>(null);
  const [kind, setKind] = useState<Kind>("circular");
  const [studentId, setStudentId] = useState("");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [published, setPublished] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loaded, setLoaded] = useState(false);

  async function load() {
    const response = await fetch(`/api/admin/plan3-publications?schoolId=${encodeURIComponent(schoolId)}`, { cache: "no-store" });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Unable to load publications.");
    setStudents(result.students);
    setItems(result.publications);
    setLoaded(true);
  }
  async function show() {
    setOpen(true);
    setBusy(true);
    setError("");
    setLoaded(false);
    setStudents([]);
    setItems([]);
    try { await load(); }
    catch (error) { setError(error instanceof Error ? error.message : "Unable to load publications."); }
    finally { setBusy(false); }
  }
  function reset(nextKind = kind) {
    setId(null); setKind(nextKind); setStudentId(""); setTitle(""); setBody(""); setPublished(false); setNotice("");
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/admin/plan3-publications", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ schoolId, id, studentId: studentId || null, kind, title, body, date, published }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Unable to save publication.");
      reset();
      await load();
      setNotice("Publication saved.");
    } catch (error) { setError(error instanceof Error ? error.message : "Unable to save publication."); }
    finally { setBusy(false); }
  }
  const studentName = (student: Student) => [student.first_name, student.middle_name, student.last_name].filter(Boolean).join(" ");
  return <>
    <button type="button" onClick={() => void show()} className="rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white">Parent Portal publications</button>
    {open && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="publication-title" className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white p-6">
        <h2 id="publication-title" className="text-xl font-bold">Parent Portal publications</h2>
        <p className="mt-1 text-sm text-slate-600">Progress reports and fee reminders are private to the selected student. Other items can be school-wide.</p>
        {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
        {error && !loaded && <button type="button" disabled={busy} onClick={() => void show()} className="mt-2 rounded border px-3 py-1 text-sm disabled:opacity-50">Try again</button>}
        {notice && <p role="status" className="mt-2 text-sm text-green-700">{notice}</p>}
        {loaded && <form onSubmit={submit} className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className="text-sm">Type<select disabled={busy || !!id} value={kind} onChange={(event) => reset(event.target.value as Kind)} className="mt-1 block w-full rounded border p-2">
            {Object.entries(labels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select></label>
          <label className="text-sm">Audience<select disabled={busy || !!id} required={kind === "progress" || kind === "fee_reminder"} value={studentId} onChange={(event) => setStudentId(event.target.value)} className="mt-1 block w-full rounded border p-2">
            <option value="">{kind === "progress" || kind === "fee_reminder" ? "Select student" : "All linked students in this school"}</option>
            {students.map((student) => <option key={student.id} value={student.id}>{studentName(student)}{student.admission_no ? ` (${student.admission_no})` : ""}</option>)}
          </select></label>
          <label className="text-sm">Title<input required maxLength={200} disabled={busy} value={title} onChange={(event) => setTitle(event.target.value)} className="mt-1 block w-full rounded border p-2" /></label>
          <label className="text-sm">Date<input required type="date" disabled={busy} value={date} onChange={(event) => setDate(event.target.value)} className="mt-1 block w-full rounded border p-2" /></label>
          <label className="text-sm sm:col-span-2">Details<textarea maxLength={5000} disabled={busy} value={body} onChange={(event) => setBody(event.target.value)} className="mt-1 block w-full rounded border p-2" /></label>
          <label className="text-sm"><input type="checkbox" disabled={busy} checked={published} onChange={(event) => setPublished(event.target.checked)} /> Publish to parent portal</label>
          <div className="flex gap-2 sm:col-span-2">
            <button disabled={busy} className="rounded bg-indigo-600 px-4 py-2 text-sm text-white disabled:opacity-50">{id ? "Save changes" : "Save publication"}</button>
            {id && <button type="button" disabled={busy} onClick={() => reset()} className="rounded border px-4 py-2 text-sm">Cancel editing</button>}
          </div>
        </form>}
        {loaded && <section className="mt-5"><h3 className="font-semibold">Publications</h3>
          {items.length === 0 ? <p className="text-sm text-slate-600">No publications yet.</p> : <ul className="mt-2 space-y-2">{items.map((item) => <li key={item.id} className="rounded border p-2 text-sm">
            <strong>{labels[item.kind]}: {item.title}</strong> — {item.record_date} — {item.published ? "Published" : "Draft"} — {item.student_id ? studentName(students.find((student) => student.id === item.student_id) ?? { id: "", first_name: "Student removed", middle_name: null, last_name: null, admission_no: null }) : "School-wide"}
            <button type="button" disabled={busy} onClick={() => { setId(item.id); setKind(item.kind); setStudentId(item.student_id ?? ""); setTitle(item.title); setBody(item.body); setDate(item.record_date); setPublished(item.published); }} className="ml-2 text-indigo-700 underline">Edit</button>
          </li>)}</ul>}
        </section>}
        <button type="button" disabled={busy} onClick={() => setOpen(false)} className="mt-4 rounded border px-4 py-2 text-sm">Close</button>
      </div>
    </div>}
  </>;
}

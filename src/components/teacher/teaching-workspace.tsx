"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";

type Student = { id: string; first_name: string; middle_name: string | null; last_name: string | null; admission_no: string | null };
type Kind = "attendance" | "homework" | "marks" | "lesson_plan" | "message";
type RecordItem = {
  id: string; student_id: string | null; kind: Kind; title: string; body: string; record_date: string;
  published: boolean; marks_obtained: number | null; marks_max: number | null;
};
type ClassScope = { schoolId: string; yearId: string; classId: string; sectionId: string | null };
const labels: Record<Kind, string> = { attendance: "Attendance", homework: "Homework", marks: "Exam marks", lesson_plan: "Lesson plan", message: "Message to parent" };

export function TeachingWorkspace({ schoolId, yearId, classId, sectionId }: ClassScope) {
  const [students, setStudents] = useState<Student[]>([]);
  const [records, setRecords] = useState<RecordItem[]>([]);
  const [kind, setKind] = useState<Kind>("attendance");
  const [studentId, setStudentId] = useState("");
  const [id, setId] = useState<string | null>(null);
  const [title, setTitle] = useState("Present");
  const [body, setBody] = useState("");
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [published, setPublished] = useState(false);
  const [marksObtained, setMarksObtained] = useState("");
  const [marksMax, setMarksMax] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    const params = new URLSearchParams({ schoolId, yearId, classId });
    if (sectionId) params.set("sectionId", sectionId);
    const response = await fetch(`/api/teacher/teaching?${params}`, { cache: "no-store" });
    const result = await response.json();
    if (response.status === 403) { setLoaded(false); setStudents([]); setRecords([]); }
    if (!response.ok) throw new Error(result.error || "Unable to load teaching records.");
    setStudents(result.students);
    setRecords(result.records);
    setLoaded(true);
  }, [schoolId, yearId, classId, sectionId]);
  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({ schoolId, yearId, classId });
    if (sectionId) params.set("sectionId", sectionId);
    void fetch(`/api/teacher/teaching?${params}`, { cache: "no-store" })
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Unable to load teaching records.");
        return result;
      })
      .then((result) => {
        if (!active) return;
        setStudents(result.students);
        setRecords(result.records);
        setLoaded(true);
      })
      .catch((error: unknown) => {
        if (active) setError(error instanceof Error ? error.message : "Unable to load teaching records.");
      });
    return () => { active = false; };
  }, [schoolId, yearId, classId, sectionId]);

  function reset(nextKind = kind) {
    setKind(nextKind);
    setId(null);
    setStudentId("");
    setTitle(nextKind === "attendance" ? "Present" : "");
    setBody("");
    setPublished(nextKind === "message");
    setMarksObtained("");
    setMarksMax("");
    setNotice("");
  }

  function edit(item: RecordItem) {
    setKind(item.kind);
    setId(item.id);
    setStudentId(item.student_id ?? "");
    setTitle(item.title);
    setBody(item.body);
    setDate(item.record_date);
    setPublished(item.published);
    setMarksObtained(item.marks_obtained === null ? "" : String(item.marks_obtained));
    setMarksMax(item.marks_max === null ? "" : String(item.marks_max));
    setNotice("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/teacher/teaching", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          schoolId, yearId, classId, sectionId, id, studentId: studentId || null, kind, title, body, date,
          published: kind === "message" || published,
          marksObtained: kind === "marks" ? Number(marksObtained) : null,
          marksMax: kind === "marks" ? Number(marksMax) : null,
        }),
      });
      const result = await response.json();
      if (response.status === 403) { setLoaded(false); setStudents([]); setRecords([]); }
      if (!response.ok) throw new Error(result.error || "Unable to save teaching record.");
      reset();
      await load();
      setNotice("Record saved.");
    } catch (error) {
      setError(error instanceof Error ? error.message : "Unable to save teaching record.");
    } finally { setBusy(false); }
  }

  const name = (student: Student) => [student.first_name, student.middle_name, student.last_name].filter(Boolean).join(" ");
  const needsStudent = ["attendance", "marks", "message"].includes(kind);
  return <section className="mt-4 rounded-xl border p-4">
    <h3 className="font-semibold">Teaching workspace</h3>
    {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
    {notice && <p role="status" className="mt-2 text-sm text-green-700">{notice}</p>}
    {loaded && <form onSubmit={submit} className="mt-3 grid gap-3 sm:grid-cols-2">
      <label className="text-sm">Activity<select disabled={busy} value={kind} onChange={(event) => reset(event.target.value as Kind)} className="mt-1 block w-full rounded border p-2">
        {Object.entries(labels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
      {(needsStudent || kind === "homework") && <label className="text-sm">Student<select disabled={busy || !!id} required={needsStudent} value={studentId} onChange={(event) => setStudentId(event.target.value)} className="mt-1 block w-full rounded border p-2">
        <option value="">{needsStudent ? "Select student" : "Entire assigned class/section"}</option>
        {students.map((student) => <option key={student.id} value={student.id}>{name(student)}{student.admission_no ? ` (${student.admission_no})` : ""}</option>)}
      </select></label>}
      <label className="text-sm">{kind === "attendance" ? "Status" : kind === "marks" ? "Exam and subject" : "Title"}
        {kind === "attendance" ? <select value={title} onChange={(event) => setTitle(event.target.value)} disabled={busy} className="mt-1 block w-full rounded border p-2">
          {["Present", "Absent", "Late", "Excused"].map((status) => <option key={status}>{status}</option>)}
        </select> : <input required maxLength={200} disabled={busy} value={title} onChange={(event) => setTitle(event.target.value)} className="mt-1 block w-full rounded border p-2" />}
      </label>
      <label className="text-sm">Date<input required type="date" disabled={busy} value={date} onChange={(event) => setDate(event.target.value)} className="mt-1 block w-full rounded border p-2" /></label>
      {kind === "marks" && <>
        <label className="text-sm">Marks obtained<input required min="0" step="0.01" type="number" disabled={busy} value={marksObtained} onChange={(event) => setMarksObtained(event.target.value)} className="mt-1 block w-full rounded border p-2" /></label>
        <label className="text-sm">Maximum marks<input required min="0.01" step="0.01" type="number" disabled={busy} value={marksMax} onChange={(event) => setMarksMax(event.target.value)} className="mt-1 block w-full rounded border p-2" /></label>
      </>}
      <label className="text-sm sm:col-span-2">Details<textarea required={kind === "message"} maxLength={5000} disabled={busy} value={body} onChange={(event) => setBody(event.target.value)} className="mt-1 block w-full rounded border p-2" /></label>
      {kind !== "message" && kind !== "lesson_plan" && <label className="text-sm"><input type="checkbox" disabled={busy} checked={published} onChange={(event) => setPublished(event.target.checked)} /> Publish to parent</label>}
      <div className="flex gap-2 sm:col-span-2">
        <button disabled={busy} className="rounded bg-indigo-600 px-4 py-2 text-sm text-white disabled:opacity-50">{id ? "Save changes" : "Save record"}</button>
        {id && <button type="button" disabled={busy} onClick={() => reset()} className="rounded border px-4 py-2 text-sm">Cancel editing</button>}
      </div>
    </form>}
    {loaded && <div className="mt-5">
      <h4 className="font-semibold">Records</h4>
      {records.length === 0 ? <p className="text-sm text-slate-600">No records yet.</p> : <ul className="mt-2 space-y-2">
        {records.map((item) => <li key={item.id} className="rounded border p-2 text-sm">
          <strong>{labels[item.kind]}: {item.title}</strong> — {item.record_date}{item.student_id ? ` — ${students.find((student) => student.id === item.student_id) ? name(students.find((student) => student.id === item.student_id)!) : "Student"}` : " — whole class"}
          {item.kind === "marks" && ` — ${item.marks_obtained}/${item.marks_max}`}{item.kind !== "lesson_plan" && ` — ${item.published ? "Published" : "Draft"}`}
          {item.body && <p className="whitespace-pre-wrap">{item.body}</p>}
          {item.kind !== "message" && <button type="button" disabled={busy} onClick={() => edit(item)} className="mt-1 text-indigo-700 underline">Edit</button>}
        </li>)}
      </ul>}
    </div>}
  </section>;
}

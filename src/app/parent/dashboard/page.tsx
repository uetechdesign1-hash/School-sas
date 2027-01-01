import { redirect } from "next/navigation";
import { getParentSessionAccess } from "@/lib/parent/server";
import { parseParentSelection, type ParentSelectionParams } from "@/lib/parent/selections";
import { ParentAssignmentUpdates } from "@/components/teacher/assignment-updates";
import { MessageTeacher } from "@/components/parent/message-teacher";
import { pagedRead } from "@/lib/supabase/paged-read";

type PortalItem = { id: string; kind: string; title: string; body: string; record_date: string; author_id?: string; marks_obtained?: number | null; marks_max?: number | null };

export default async function ParentDashboardPage({
  searchParams,
}: {
  searchParams: Promise<ParentSelectionParams>;
}) {
  const access = await getParentSessionAccess();
  if (!access) redirect("/login");

  const selection = parseParentSelection(await searchParams);
  if (!selection) redirect("/parent/dashboard");
  const { school, child } = selection;
  const selectedSchool = school
    ? access.schools.find((item) => item.id === school)
    : access.schools[0];
  if (!selectedSchool) redirect("/parent/dashboard");
  const students = access.students.filter((student) => student.school_id === selectedSchool.id);
  const selectedStudent = child ? students.find((student) => student.id === child) : students[0];
  if (!selectedStudent) {
    redirect(`/parent/dashboard?school=${encodeURIComponent(selectedSchool.id)}`);
  }
  if (access.account.must_change_password) {
    redirect(`/parent/change-password?school=${encodeURIComponent(selectedSchool.id)}`);
  }
  const [classes, sections] = await Promise.all([
    selectedStudent.class_id
      ? access.admin.from("classes").select("id,school_id,name").eq("id", selectedStudent.class_id).eq("school_id", selectedSchool.id)
      : Promise.resolve({ data: [], error: null }),
    selectedStudent.section_id
      ? access.admin.from("sections").select("id,school_id,name").eq("id", selectedStudent.section_id).eq("school_id", selectedSchool.id)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (classes.error) throw classes.error;
  if (sections.error) throw sections.error;

  let teacherName = "";
  if (selectedStudent.academic_year_id && selectedStudent.class_id) {
    const { data: year, error: yearError } = await access.admin.from("academic_years").select("id")
      .eq("school_id", selectedSchool.id).eq("id", selectedStudent.academic_year_id).eq("is_current", true).maybeSingle();
    if (yearError) throw yearError;
    if (year) {
      let query = access.admin.from("class_teacher_assignments").select("staff_id")
        .eq("school_id", selectedSchool.id).eq("academic_year_id", year.id)
        .eq("class_id", selectedStudent.class_id).is("unassigned_at", null);
      query = selectedStudent.section_id ? query.eq("section_id", selectedStudent.section_id) : query.is("section_id", null);
      const { data: assignment, error: assignmentError } = await query.maybeSingle();
      if (assignmentError) throw assignmentError;
      if (assignment) {
        const { data: teacher, error: teacherError } = await access.admin.from("staff")
          .select("first_name,middle_name,last_name,status").eq("school_id", selectedSchool.id)
          .eq("id", assignment.staff_id).maybeSingle();
        if (teacherError) throw teacherError;
        if (teacher?.status === "active") {
          teacherName = [teacher.first_name, teacher.middle_name, teacher.last_name].filter(Boolean).join(" ");
        }
      }
    }
  }
  const studentName = (student: typeof selectedStudent) =>
    [student.first_name, student.middle_name, student.last_name].filter(Boolean).join(" ");

  const [personal, homework, schoolPublications, personalPublications] = await Promise.all([
    pagedRead((from, to) => access.admin.from("plan3_teaching_records").select("id,kind,title,body,record_date,author_id,marks_obtained,marks_max")
      .eq("school_id", selectedSchool.id).eq("student_id", selectedStudent.id).eq("published", true)
      .in("kind", ["attendance", "homework", "marks", "message"]).order("record_date", { ascending: false }).order("id").range(from, to)),
    selectedStudent.academic_year_id && selectedStudent.class_id
      ? pagedRead((from, to) => {
        let query = access.admin.from("plan3_teaching_records").select("id,kind,title,body,record_date,author_id,marks_obtained,marks_max")
          .eq("school_id", selectedSchool.id).eq("academic_year_id", selectedStudent.academic_year_id)
          .eq("class_id", selectedStudent.class_id).is("student_id", null).eq("published", true).eq("kind", "homework");
        query = selectedStudent.section_id ? query.eq("section_id", selectedStudent.section_id) : query.is("section_id", null);
        return query.order("record_date", { ascending: false }).order("id").range(from, to);
      }) : Promise.resolve({ data: [], error: null }),
    pagedRead((from, to) => access.admin.from("plan3_publications").select("id,kind,title,body,record_date")
      .eq("school_id", selectedSchool.id).is("student_id", null).eq("published", true)
      .order("record_date", { ascending: false }).order("id").range(from, to)),
    pagedRead((from, to) => access.admin.from("plan3_publications").select("id,kind,title,body,record_date")
      .eq("school_id", selectedSchool.id).eq("student_id", selectedStudent.id).eq("published", true)
      .order("record_date", { ascending: false }).order("id").range(from, to)),
  ]);
  for (const result of [personal, homework, schoolPublications, personalPublications]) if (result.error) throw result.error;
  const entries: PortalItem[] = [...personal.data, ...homework.data, ...schoolPublications.data, ...personalPublications.data];
  const features = [
    { label: "Attendance", kinds: ["attendance"] }, { label: "Homework", kinds: ["homework"] },
    { label: "Exam marks", kinds: ["marks"] }, { label: "Progress reports and schedules", kinds: ["progress", "schedule"] },
    { label: "Circulars", kinds: ["circular"] }, { label: "Fee reminders", kinds: ["fee_reminder"] },
    { label: "Holidays and events", kinds: ["event"] }, { label: "Messages", kinds: ["message"] },
  ];

  return (
    <div className="mx-auto max-w-5xl px-4 py-10">
      <h1 className="text-3xl font-bold text-slate-900">Parent Dashboard</h1>
      <p className="mt-2 text-slate-600">Your linked students and school updates.</p>
      <ParentAssignmentUpdates schoolId={selectedSchool.id} />
      {(access.schools.length > 1 || students.length > 1) && (
        <div className="mt-6 flex flex-wrap gap-4">
          {access.schools.length > 1 && (
            <form action="/parent/dashboard" className="flex items-end gap-2">
              <label className="text-sm font-medium text-slate-700">
                School
                <select name="school" defaultValue={selectedSchool.id} className="mt-1 block rounded-lg border border-slate-300 bg-white p-2">
                  {access.schools.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                </select>
              </label>
              <button className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white">View school</button>
            </form>
          )}
          {students.length > 1 && (
            <form action="/parent/dashboard" className="flex items-end gap-2">
              <input type="hidden" name="school" value={selectedSchool.id} />
              <label className="text-sm font-medium text-slate-700">
                Child
                <select name="child" defaultValue={selectedStudent.id} className="mt-1 block rounded-lg border border-slate-300 bg-white p-2">
                  {students.map((student) => <option key={student.id} value={student.id}>{studentName(student)}</option>)}
                </select>
              </label>
              <button className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white">View child</button>
            </form>
          )}
        </div>
      )}
      <section className="mt-8 rounded-2xl bg-white p-6 shadow-sm">
        <h2 className="text-lg font-semibold text-slate-900">{studentName(selectedStudent)}</h2>
        <p className="mt-1 text-sm text-slate-600">{selectedSchool.name}</p>
        <p className="mt-3 text-sm text-slate-600">Class: {classes.data?.[0]?.name || "—"} · Section: {sections.data?.[0]?.name || "—"}</p>
        <p className="mt-1 text-sm text-slate-600">Admission number: {selectedStudent.admission_no || "—"}</p>
        <p className="mt-1 text-sm text-slate-600">Class teacher: {teacherName || "Not assigned"}</p>
      </section>
      <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {features.map((feature) => (
          <section key={feature.label} className="rounded-2xl border border-slate-200 bg-white p-6">
            <h2 className="font-semibold text-slate-900">{feature.label}</h2>
            {entries.filter((item) => feature.kinds.includes(item.kind)).length === 0
              ? <p className="mt-2 text-sm text-slate-500">No published items.</p>
              : <ul className="mt-2 space-y-3 text-sm">{entries.filter((item) => feature.kinds.includes(item.kind)).map((item) => <li key={item.id}>
                <strong>{item.title}</strong> — {item.record_date}
                {item.kind === "message" && (item.author_id === access.account.user_id ? " — You" : " — Class teacher or linked parent")}
                {item.kind === "marks" && ` — ${item.marks_obtained}/${item.marks_max}`}
                {item.body && <p className="whitespace-pre-wrap">{item.body}</p>}
              </li>)}</ul>}
            {feature.label === "Messages" && <MessageTeacher key={selectedStudent.id} studentId={selectedStudent.id} />}
          </section>
        ))}
      </div>
    </div>
  );
}

import "server-only";

import type { getParentSessionAccess } from "@/lib/parent/server";
import { pagedRead } from "@/lib/supabase/paged-read";

type ParentAccess = NonNullable<Awaited<ReturnType<typeof getParentSessionAccess>>>;
type Student = ParentAccess["students"][number];

export type ParentFeedItem = {
  id: string;
  kind: string;
  title: string;
  body: string;
  record_date: string;
  author_id?: string;
  marks_obtained?: number | null;
  marks_max?: number | null;
};

export async function loadParentFeed(access: ParentAccess, schoolId: string, student: Student): Promise<ParentFeedItem[]> {
  const [personal, homework, schoolPublications, personalPublications] = await Promise.all([
    pagedRead((from, to) => access.admin.from("plan3_teaching_records").select("id,kind,title,body,record_date,author_id,marks_obtained,marks_max")
      .eq("school_id", schoolId).eq("student_id", student.id).eq("published", true)
      .in("kind", ["attendance", "homework", "marks", "message"]).order("record_date", { ascending: false }).order("id").range(from, to)),
    student.academic_year_id && student.class_id
      ? pagedRead((from, to) => {
        let query = access.admin.from("plan3_teaching_records").select("id,kind,title,body,record_date,author_id,marks_obtained,marks_max")
          .eq("school_id", schoolId).eq("academic_year_id", student.academic_year_id)
          .eq("class_id", student.class_id).is("student_id", null).eq("published", true).eq("kind", "homework");
        query = student.section_id ? query.eq("section_id", student.section_id) : query.is("section_id", null);
        return query.order("record_date", { ascending: false }).order("id").range(from, to);
      }) : Promise.resolve({ data: [], error: null }),
    pagedRead((from, to) => access.admin.from("plan3_publications").select("id,kind,title,body,record_date")
      .eq("school_id", schoolId).is("student_id", null).eq("published", true)
      .order("record_date", { ascending: false }).order("id").range(from, to)),
    pagedRead((from, to) => access.admin.from("plan3_publications").select("id,kind,title,body,record_date")
      .eq("school_id", schoolId).eq("student_id", student.id).eq("published", true)
      .order("record_date", { ascending: false }).order("id").range(from, to)),
  ]);
  for (const result of [personal, homework, schoolPublications, personalPublications]) if (result.error) throw result.error;
  return [...personal.data, ...homework.data, ...schoolPublications.data, ...personalPublications.data];
}

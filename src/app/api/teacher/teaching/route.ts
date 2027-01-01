import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createParentAdmin } from "@/lib/parent/server";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const kinds = ["attendance", "homework", "marks", "lesson_plan", "message"];

function json(body: object, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

function validId(value: unknown): value is string {
  return typeof value === "string" && uuid.test(value);
}

function rpcFailure(error: { code?: string }) {
  if (error.code === "42501") return json({ error: "You no longer have access to this class, or Plan 3 is inactive." }, 403);
  if (["22023", "22007", "22008", "22003"].includes(error.code ?? "")) return json({ error: "Invalid teaching record." }, 400);
  if (error.code === "23505") return json({ error: "An attendance record already exists for that student and date. Edit the existing record." }, 409);
  console.error("TEACHING ERROR:", error);
  return json({ error: "Unable to load or save teaching records." }, 500);
}

async function actor() {
  const client = await createClient();
  const { data: { user }, error } = await client.auth.getUser();
  return error ? null : user;
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const schoolId = params.get("schoolId");
  const yearId = params.get("yearId");
  const classId = params.get("classId");
  const sectionId = params.get("sectionId") || null;
  if (!validId(schoolId) || !validId(yearId) || !validId(classId) || (sectionId !== null && !validId(sectionId))) {
    return json({ error: "Invalid class selection." }, 400);
  }
  try {
    const user = await actor();
    if (!user) return json({ error: "Please sign in again." }, 401);
    const { data, error } = await createParentAdmin().rpc("plan3_teacher_read", {
      p_actor: user.id, p_school: schoolId, p_year: yearId, p_class: classId, p_section: sectionId,
    });
    if (error) return rpcFailure(error);
    return json(data);
  } catch (error) {
    console.error("TEACHING READ ERROR:", error);
    return json({ error: "Unable to load teaching records." }, 500);
  }
}

export async function POST(request: Request) {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return json({ error: "JSON is required." }, 415);
  let input: Record<string, unknown>;
  try {
    const body: unknown = await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Invalid body");
    input = body as Record<string, unknown>;
  } catch {
    return json({ error: "Invalid request body." }, 400);
  }
  const { schoolId, yearId, classId, sectionId, id, studentId, kind, title, body, date, published, marksObtained, marksMax } = input;
  if (!validId(schoolId) || !validId(yearId) || !validId(classId) ||
      (sectionId !== null && !validId(sectionId)) || (id !== null && !validId(id)) ||
      (studentId !== null && !validId(studentId)) || typeof kind !== "string" || !kinds.includes(kind) ||
      typeof title !== "string" || !title.trim() || title.length > 200 ||
      typeof body !== "string" || body.length > 5000 || typeof date !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date) || typeof published !== "boolean" ||
      (kind === "marks" ? typeof marksObtained !== "number" || !Number.isFinite(marksObtained) ||
        typeof marksMax !== "number" || !Number.isFinite(marksMax) || marksMax <= 0 ||
        marksObtained < 0 || marksObtained > marksMax || marksMax > 99999999.99 : marksObtained !== null || marksMax !== null)) {
    return json({ error: "Invalid teaching record." }, 400);
  }
  try {
    const user = await actor();
    if (!user) return json({ error: "Please sign in again." }, 401);
    const { data, error } = await createParentAdmin().rpc("plan3_teacher_write", {
      p_actor: user.id, p_school: schoolId, p_year: yearId, p_class: classId, p_section: sectionId,
      p_id: id, p_student: studentId, p_kind: kind, p_title: title, p_body: body,
      p_date: date, p_published: published, p_marks_obtained: marksObtained, p_marks_max: marksMax,
    });
    if (error) return rpcFailure(error);
    return json({ id: data });
  } catch (error) {
    console.error("TEACHING WRITE ERROR:", error);
    return json({ error: "Unable to save teaching records." }, 500);
  }
}

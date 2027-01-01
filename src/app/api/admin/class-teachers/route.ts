import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createParentAdmin, PARENT_PLAN_ERROR } from "@/lib/parent/server";
import { parentPortalAccessIssue } from "@/lib/parent/eligibility";
import { pagedRead } from "@/lib/supabase/paged-read";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class AccessError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

function json(body: object, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

function failure(error: unknown) {
  if (error instanceof AccessError) return json({ error: error.message }, error.status);
  console.error("CLASS TEACHER ERROR:", error);
  return json({ error: "Unable to load or update class teacher assignments." }, 500);
}

async function authorize(schoolId: string, mode: "admin" | "staff") {
  if (!uuid.test(schoolId)) throw new AccessError("A valid school is required.", 400);
  const client = await createClient();
  const { data: { user }, error: userError } = await client.auth.getUser();
  if (userError || !user) throw new AccessError("Please sign in again.", 401);
  const admin = createParentAdmin();
  const [profile, membership, school, subscriptions] = await Promise.all([
    admin.from("user_profiles").select("platform_role,is_active").eq("id", user.id).maybeSingle(),
    admin.from("school_users").select("role").eq("user_id", user.id).eq("school_id", schoolId).eq("is_active", true),
    admin.from("schools").select("status,enabled_modules,expires_on").eq("id", schoolId).maybeSingle(),
    admin.from("school_subscriptions").select("status,started_on,expires_on").eq("school_id", schoolId),
  ]);
  if (profile.error) throw profile.error;
  if (membership.error) throw membership.error;
  if (school.error) throw school.error;
  if (subscriptions.error) throw subscriptions.error;
  const isAdmin = profile.data?.platform_role === "super_admin" && profile.data.is_active === true ||
    (membership.data ?? []).some(({ role }) => ["owner", "admin", "principal", "school_admin"].includes(String(role ?? "").trim().toLowerCase()));
  if (mode === "admin" && !isAdmin) throw new AccessError("School administrator access required.", 403);
  if (mode === "staff" && !(membership.data ?? []).some(({ role }) =>
    ["staff", "teacher", "employee"].includes(String(role ?? "").trim().toLowerCase()))) {
    throw new AccessError("Active staff access required.", 403);
  }
  const issue = school.data ? parentPortalAccessIssue(school.data, subscriptions.data ?? [], new Date().toISOString().slice(0, 10)) : PARENT_PLAN_ERROR;
  if (issue) throw new AccessError(mode === "admin" ? issue : PARENT_PLAN_ERROR, 403);
  return { admin, actorId: user.id };
}

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const schoolId = url.searchParams.get("schoolId") ?? "";
    const mode = url.searchParams.get("mine") === "1" ? "staff" : "admin";
    const { admin, actorId } = await authorize(schoolId, mode);
    if (url.searchParams.get("check") === "1" && mode === "admin") return json({ ok: true });
    if (mode === "staff") {
      const { data: staff, error: staffError } = await admin.from("staff").select("id,status")
        .eq("school_id", schoolId).eq("user_id", actorId).maybeSingle();
      if (staffError) throw staffError;
      if (!staff || staff.status !== "active") throw new AccessError("Active staff access required.", 403);
      const { data: year, error: yearError } = await admin.from("academic_years").select("id,name")
        .eq("school_id", schoolId).eq("is_current", true).maybeSingle();
      if (yearError) throw yearError;
      if (!year) return json({ assignments: [] });
      const { data, error } = await pagedRead((from, to) => admin.from("class_teacher_assignments")
        .select("id,class_id,section_id,class_name,section_name")
        .eq("school_id", schoolId).eq("academic_year_id", year.id)
        .eq("staff_id", staff.id).is("unassigned_at", null).order("id").range(from, to));
      if (error) throw error;
      return json({ year, assignments: data ?? [] });
    }

    const [years, classes, sections, staff, assignments] = await Promise.all([
      pagedRead((from, to) => admin.from("academic_years").select("id,name,is_current,archived_at").eq("school_id", schoolId).order("id").range(from, to)),
      pagedRead((from, to) => admin.from("classes").select("id,name").eq("school_id", schoolId).order("id").range(from, to)),
      pagedRead((from, to) => admin.from("sections").select("id,class_id,name").eq("school_id", schoolId).order("id").range(from, to)),
      pagedRead((from, to) => admin.from("staff").select("id,first_name,middle_name,last_name,status").eq("school_id", schoolId).eq("status", "active").order("id").range(from, to)),
      pagedRead((from, to) => admin.from("class_teacher_assignments").select("id,academic_year_id,class_id,section_id,staff_id,academic_year_name,class_name,section_name,staff_name,assigned_by,assigned_at,unassigned_by,unassigned_at,unassignment_reason").eq("school_id", schoolId).order("assigned_at", { ascending: false }).order("id").range(from, to)),
    ]);
    for (const result of [years, classes, sections, staff, assignments]) if (result.error) throw result.error;
    return json({ years: years.data, classes: classes.data, sections: sections.data, staff: staff.data, assignments: assignments.data });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: Request) {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return json({ error: "JSON is required." }, 415);
  }
  let input: Record<string, unknown>;
  try {
    const body: unknown = await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Invalid body");
    input = body as Record<string, unknown>;
  } catch {
    return json({ error: "Invalid request body." }, 400);
  }
  const { schoolId, yearId, classId, sectionId, staffId, expectedAssignmentId, reason } = input;
  if (typeof schoolId !== "string" || !uuid.test(schoolId) ||
      typeof yearId !== "string" || !uuid.test(yearId) ||
      typeof classId !== "string" || !uuid.test(classId) ||
      (sectionId !== null && (typeof sectionId !== "string" || !uuid.test(sectionId))) ||
      (staffId !== null && (typeof staffId !== "string" || !uuid.test(staffId))) ||
      (expectedAssignmentId !== null && (typeof expectedAssignmentId !== "string" || !uuid.test(expectedAssignmentId))) ||
      (reason != null && (typeof reason !== "string" || reason.length > 500))) {
    return json({ error: "Provide valid assignment details." }, 400);
  }
  try {
    const { admin, actorId } = await authorize(schoolId, "admin");
    const { data, error } = await admin.rpc("set_class_teacher_assignment", {
      p_actor_id: actorId, p_school_id: schoolId, p_year_id: yearId, p_class_id: classId,
      p_section_id: sectionId, p_staff_id: staffId, p_expected_assignment_id: expectedAssignmentId, p_reason: reason ?? null,
    });
    if (error) {
      if (error.code === "42501") return json({ error: error.message }, 403);
      if (error.code === "22023") return json({ error: error.message }, 400);
      if (error.code === "40001") return json({ code: error.code, error: "Assignment changed. Reload the latest assignments and try again." }, 409);
      if (error.code === "23505") return json({ code: error.code, error: "Assignment conflicts with another assignment. Reload the latest assignments and review the class." }, 409);
      throw error;
    }
    return json({ ok: true, assignmentId: data });
  } catch (error) {
    return failure(error);
  }
}

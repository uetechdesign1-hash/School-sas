import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createParentAdmin } from "@/lib/parent/server";
import { parentPortalAccessIssue } from "@/lib/parent/eligibility";
import { pagedRead } from "@/lib/supabase/paged-read";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const kinds = ["progress", "schedule", "circular", "fee_reminder", "event"];
const validId = (value: unknown): value is string => typeof value === "string" && uuid.test(value);
const json = (body: object, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

class AccessError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

function failure(error: unknown, fallback: string) {
  if (error instanceof AccessError) return json({ error: error.message }, error.status);
  console.error("PLAN 3 PUBLICATIONS ERROR:", error);
  return json({ error: fallback }, 500);
}

async function authorize(schoolId: string) {
  const client = await createClient();
  const { data: { user }, error } = await client.auth.getUser();
  if (error || !user) throw new AccessError("Your session has expired. Please sign in again.", 401);
  const admin = createParentAdmin();
  const [profile, membership, school, subscriptions] = await Promise.all([
    admin.from("user_profiles").select("platform_role,is_active").eq("id", user.id).maybeSingle(),
    admin.from("school_users").select("role").eq("user_id", user.id).eq("school_id", schoolId).eq("is_active", true),
    admin.from("schools").select("status,enabled_modules,expires_on").eq("id", schoolId).maybeSingle(),
    admin.from("school_subscriptions").select("status,started_on,expires_on").eq("school_id", schoolId),
  ]);
  for (const result of [profile, membership, school, subscriptions]) if (result.error) throw result.error;
  const permitted = profile.data?.platform_role === "super_admin" && profile.data.is_active === true ||
    (membership.data ?? []).some(({ role }) => ["owner", "admin", "principal", "school_admin"].includes(String(role ?? "").trim().toLowerCase()));
  if (!permitted) throw new AccessError("An active school administrator or principal account is required for this school.", 403);
  if (!school.data) throw new AccessError("School not found.", 404);
  const issue = parentPortalAccessIssue(school.data, subscriptions.data ?? [], new Date().toISOString().slice(0, 10));
  if (issue) throw new AccessError(issue, 403);
  return { admin, actor: user.id };
}

export async function GET(request: Request) {
  const schoolId = new URL(request.url).searchParams.get("schoolId");
  if (!validId(schoolId)) return json({ error: "Invalid school." }, 400);
  try {
    const access = await authorize(schoolId);
    const [students, publications] = await Promise.all([
      pagedRead((from, to) => access.admin.from("students").select("id,first_name,middle_name,last_name,admission_no").eq("school_id", schoolId).order("id").range(from, to)),
      pagedRead((from, to) => access.admin.from("plan3_publications").select("*").eq("school_id", schoolId).order("created_at", { ascending: false }).order("id").range(from, to)),
    ]);
    if (students.error) throw students.error;
    if (publications.error) throw publications.error;
    return json({ students: students.data, publications: publications.data });
  } catch (error) {
    return failure(error, "Unable to load publications.");
  }
}

export async function POST(request: Request) {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return json({ error: "JSON is required." }, 415);
  let input: Record<string, unknown>;
  try {
    const value: unknown = await request.json();
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid body");
    input = value as Record<string, unknown>;
  } catch { return json({ error: "Invalid request body." }, 400); }
  const { schoolId, id, studentId, kind, title, body, date, published } = input;
  if (!validId(schoolId) || (id !== null && !validId(id)) || (studentId !== null && !validId(studentId)) ||
    typeof kind !== "string" || !kinds.includes(kind) || typeof title !== "string" || !title.trim() || title.length > 200 ||
    typeof body !== "string" || body.length > 5000 || typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    typeof published !== "boolean" || (["progress", "fee_reminder"].includes(kind) && !studentId)) {
    return json({ error: "Invalid publication." }, 400);
  }
  try {
    const access = await authorize(schoolId);
    const { data, error } = await access.admin.rpc("plan3_admin_write", {
      p_actor: access.actor, p_school: schoolId, p_id: id, p_student: studentId, p_kind: kind,
      p_title: title, p_body: body, p_date: date, p_published: published,
    });
    if (error?.code === "42501") return json({ error: "School or student access denied." }, 403);
    if (["22023", "22007", "22008"].includes(error?.code ?? "")) return json({ error: "Invalid publication." }, 400);
    if (error) throw error;
    return json({ id: data });
  } catch (error) {
    return failure(error, "Unable to save publication.");
  }
}

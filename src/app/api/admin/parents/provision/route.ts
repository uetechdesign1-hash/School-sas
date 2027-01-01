import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { hasParentPortalAccess, normalizeParentMobile } from "@/lib/parent/eligibility";
import { createParentAdmin, PARENT_PLAN_ERROR } from "@/lib/parent/server";
import { pagedRead } from "@/lib/supabase/paged-read";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class ProvisionError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

function json(body: object, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

function failure(error: unknown) {
  if (error instanceof ProvisionError) return json({ error: error.message }, error.status);
  console.error("PARENT PROVISIONING ERROR:", error);
  return json({ error: "Unable to verify or provision parent access. Please try again." }, 500);
}

async function authorize(request: Request, schoolId: string) {
  if (!uuid.test(schoolId)) throw new ProvisionError("A valid school is required.", 400);
  const token = request.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token) throw new ProvisionError("Please sign in again.", 401);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error("Supabase server configuration is missing.");

  const auth = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data: { user }, error: authError } = await auth.auth.getUser(token);
  if (authError || !user) throw new ProvisionError("Please sign in again.", 401);

  const admin = createParentAdmin();
  const [profile, memberships] = await Promise.all([
    admin.from("user_profiles").select("platform_role,is_active").eq("id", user.id).maybeSingle(),
    admin.from("school_users").select("role").eq("user_id", user.id)
      .eq("school_id", schoolId).eq("is_active", true),
  ]);
  if (profile.error) throw profile.error;
  if (memberships.error) throw memberships.error;
  const superAdmin = profile.data?.platform_role === "super_admin" && profile.data.is_active === true;
  const schoolAdmin = (memberships.data ?? []).some(({ role }) =>
    ["owner", "admin", "principal", "school_admin"].includes(String(role ?? "").trim().toLowerCase())
  );
  if (!superAdmin && !schoolAdmin) throw new ProvisionError("School administrator access required.", 403);

  const [school, subscriptions] = await Promise.all([
    admin.from("schools").select("id,status,enabled_modules,expires_on").eq("id", schoolId).maybeSingle(),
    admin.from("school_subscriptions").select("status,started_on,expires_on").eq("school_id", schoolId),
  ]);
  if (school.error) throw school.error;
  if (subscriptions.error) throw subscriptions.error;
  if (!school.data || !hasParentPortalAccess(
    school.data, subscriptions.data ?? [], new Date().toISOString().slice(0, 10),
  )) throw new ProvisionError(PARENT_PLAN_ERROR, 403);
  return { admin, actorId: user.id };
}

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const schoolId = url.searchParams.get("schoolId") ?? "";
    const { admin } = await authorize(request, schoolId);
    if (url.searchParams.get("students") !== "1") return json({ ok: true });

    const { data, error } = await pagedRead((from, to) => admin.from("students")
      .select("id,first_name,middle_name,last_name,admission_no")
      .eq("school_id", schoolId).order("first_name").order("id").range(from, to));
    if (error) throw error;
    return json({ ok: true, students: data });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: Request) {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return json({ error: "JSON is required." }, 415);
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Invalid request body." }, 400);
  }
  if (!body || typeof body !== "object") return json({ error: "Invalid request body." }, 400);
  const input = body as Record<string, unknown>;
  const schoolId = typeof input.schoolId === "string" ? input.schoolId : "";
  const mobile = typeof input.mobile === "string" ? normalizeParentMobile(input.mobile) : "";
  const password = typeof input.tempPassword === "string" ? input.tempPassword : "";
  const studentIds = input.studentIds;
  if (mobile.length !== 10 || !Array.isArray(studentIds) || studentIds.length < 1 ||
      studentIds.length > 100 || studentIds.some((id) => typeof id !== "string" || !uuid.test(id)) ||
      new Set(studentIds).size !== studentIds.length) {
    return json({ error: "Provide a valid mobile number and verified students." }, 400);
  }
  if ((input.tempPassword !== undefined && typeof input.tempPassword !== "string") ||
      (password.length > 0 && password.length < 8)) {
    return json({ error: "A temporary password must be at least 8 characters." }, 400);
  }

  let createdUserId: string | null = null;
  try {
    const { admin, actorId } = await authorize(request, schoolId);
    const { data: students, error: studentError } = await admin.from("students")
      .select("id").eq("school_id", schoolId).in("id", studentIds);
    if (studentError) throw studentError;
    if (students?.length !== studentIds.length) {
      throw new ProvisionError("All selected students must belong to this school.", 403);
    }

    const { data: account, error: accountError } = await admin.from("parent_accounts")
      .select("user_id,is_active").eq("mobile", mobile).maybeSingle();
    if (accountError) throw accountError;
    if (account && !account.is_active) {
      throw new ProvisionError("This parent account is inactive. Contact a Super Admin.", 403);
    }
    if (!account && password.length < 8) {
      throw new ProvisionError("A temporary password of at least 8 characters is required for a new parent account.", 400);
    }

    let userId = account?.user_id;
    if (account) {
      const { data: identity, error: identityError } = await admin.auth.admin.getUserById(userId);
      if (identityError || !identity.user?.email) throw identityError || new Error("Parent login is unavailable.");
    } else {
      const { data: identity, error: createError } = await admin.auth.admin.createUser({
        email: `parent-${randomUUID()}@login.schoolerp.local`,
        password,
        email_confirm: true,
        user_metadata: { account_type: "parent" },
      });
      if (createError || !identity.user) throw createError || new Error("Parent login creation failed.");
      userId = identity.user.id;
      createdUserId = userId;
    }

    const { data: linkedCount, error: linkError } = await admin.rpc("provision_parent_access", {
      p_actor_id: actorId,
      p_school_id: schoolId,
      p_parent_user_id: userId,
      p_mobile: mobile,
      p_student_ids: studentIds,
      p_new_account: !account,
    });
    if (linkError) throw linkError;
    return json({ ok: true, created: !account, linkedCount });
  } catch (error) {
    if (createdUserId) {
      console.error("PARENT PROVISIONING INCOMPLETE; AUTH USER MAY REQUIRE CLEANUP:", createdUserId, error);
      return json({
        error: "Provisioning could not be confirmed. Ask a Super Admin to check the database account and student links using the recovery reference before Auth cleanup or retry.",
        recoveryUserId: createdUserId,
      }, 500);
    }
    return failure(error);
  }
}

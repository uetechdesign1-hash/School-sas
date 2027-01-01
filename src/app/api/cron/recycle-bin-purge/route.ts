import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const SCHOOL_TABLES = [
  "audit_logs",
  "accounting_audit_log",
  "accounting_events",
  "opening_balances",
  "journal_lines",
  "journal_entries",
  "fiscal_years",
  "accounts",
  "fee_payment_allocations",
  "fee_payments",
  "fee_concessions",
  "fee_carry_forwards",
  "fee_bill_items",
  "fee_bills",
  "fee_categories",
  "students",
  "staff",
  "sections",
  "classes",
  "academic_years",
  "school_users",
  "library_transactions",
  "library_books",
  "attendance",
  "teacher_attendance",
  "expenses",
  "expense_categories",
  "payroll_items",
  "payroll_runs",
  "salary_slips",
  "leave_requests",
  "bill_payment_allocations",
  "vendor_payments",
  "vendor_purchases",
  "vendors",
  "inventory_transactions",
  "inventory_items",
  "purchase_returns",
  "purchase_orders",
  "transactions",
  "documents",
  "messages_read",
  "messages",
  "notice_read",
  "notice",
  "exam_results",
  "student_attendance",
  "staff_attendance_timings",
  "school_admission_forms",
  "school_subscriptions",
] as const;

type DbValue = string | number | boolean | null;
type DbRow = Record<string, DbValue>;
type DbTable = {
  Row: DbRow;
  Insert: Partial<DbRow>;
  Update: Partial<DbRow>;
  Relationships: [];
};
type Database = {
  public: {
    Tables: Record<string, DbTable>;
    Views: Record<string, { Row: DbRow; Relationships: [] }>;
    Functions: {
      cleanup_school_business_records: { Args: { p_school_id: string }; Returns: unknown };
    };
    Enums: Record<string, string>;
    CompositeTypes: Record<string, unknown>;
  };
};
type AdminClient = SupabaseClient<Database>;

function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status });
}

function authorized(request: Request) {
  const secret = process.env.CRON_SECRET;
  const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!secret || token.length !== secret.length) return false;
  return timingSafeEqual(Buffer.from(token), Buffer.from(secret));
}

function isMissingTable(error: { code?: string; message?: string }, table: string) {
  return (
    (error.code === "42P01" && error.message?.includes(`"${table}"`)) ||
    (error.code === "PGRST205" && error.message?.includes(`public.${table}`))
  );
}

async function purgeSchool(admin: AdminClient, schoolId: string) {
  const { data: school, error: schoolError } = await admin
    .from("schools")
    .select("id,code,school_code,deleted_at")
    .eq("id", schoolId)
    .maybeSingle();
  if (schoolError) throw schoolError;
  if (!school || !school.deleted_at) throw new Error(`School ${schoolId} is missing or not archived.`);

  const linkedUsers = new Set<string>();
  const [{ data: memberships, error: membershipError }, { data: staff, error: staffError }] = await Promise.all([
    admin.from("school_users").select("user_id").eq("school_id", schoolId),
    admin.from("staff").select("user_id").eq("school_id", schoolId),
  ]);
  if (membershipError) throw membershipError;
  if (staffError) throw staffError;
  for (const row of memberships ?? []) if (typeof row.user_id === "string") linkedUsers.add(row.user_id);
  for (const row of staff ?? []) if (typeof row.user_id === "string") linkedUsers.add(row.user_id);

  const schoolCode = String(school.school_code || school.code || "").trim();
  if (schoolCode) {
    const { data: loginProfiles, error: profilesError } = await admin
      .from("user_profiles")
      .select("id")
      .ilike("login_id", schoolCode);
    if (profilesError) throw profilesError;
    for (const row of loginProfiles ?? []) if (typeof row.id === "string") linkedUsers.add(row.id);
  }

  const bucket = admin.storage.from("admission-applications");
  const { data: entries, error: storageListError } = await bucket.list(schoolId, { limit: 1000 });
  if (storageListError) throw new Error(`Unable to list retained school files: ${storageListError.message}`);
  const objectPaths: string[] = [];
  for (const entry of entries ?? []) {
    const path = `${schoolId}/${entry.name}`;
    if (entry.id) {
      objectPaths.push(path);
      continue;
    }
    const { data: nested, error: nestedError } = await bucket.list(path, { limit: 1000 });
    if (nestedError) throw new Error(`Unable to list retained school files: ${nestedError.message}`);
    for (const file of nested ?? []) {
      if (file.id) objectPaths.push(`${path}/${file.name}`);
    }
  }
  if (objectPaths.length) {
    const { error: storageDeleteError } = await bucket.remove(objectPaths);
    if (storageDeleteError) throw new Error(`Unable to purge school files: ${storageDeleteError.message}`);
  }

  const { error: businessCleanupError } = await admin.rpc("cleanup_school_business_records", {
    p_school_id: schoolId,
  });
  if (businessCleanupError) throw new Error(`Business cleanup failed for ${schoolId}: ${businessCleanupError.message}`);

  const { error: jobCleanupError } = await admin
    .from("business_provisioning_jobs")
    .delete()
    .eq("job_type", "school_owner")
    .eq("subject_id", schoolId);
  if (jobCleanupError) throw new Error(`Unable to remove school owner provisioning jobs: ${jobCleanupError.message}`);

  for (const table of SCHOOL_TABLES) {
    const { error } = await admin.from(table).delete().eq("school_id", schoolId);
    if (error && !isMissingTable(error, table)) {
      throw new Error(`Unable to clean ${table} for school ${schoolId}: ${error.message}`);
    }
  }

  if (schoolCode) {
    const { error } = await admin.from("user_profiles").delete().eq("login_id", schoolCode);
    if (error) throw error;
  }

  for (const userId of linkedUsers) {
    const [{ data: otherMembership, error: otherMembershipError }, { data: otherStaff, error: otherStaffError }] = await Promise.all([
      admin.from("school_users").select("school_id").eq("user_id", userId).limit(1).maybeSingle(),
      admin.from("staff").select("school_id").eq("user_id", userId).limit(1).maybeSingle(),
    ]);
    if (otherMembershipError) throw otherMembershipError;
    if (otherStaffError) throw otherStaffError;
    if (otherMembership || otherStaff) continue;

    const { error: userProfileError } = await admin.from("user_profiles").delete().eq("id", userId);
    if (userProfileError) throw userProfileError;
    const { error: profileError } = await admin.from("profiles").delete().eq("id", userId);
    if (profileError) throw profileError;
    const { error: authError } = await admin.auth.admin.deleteUser(userId);
    if (authError && authError.status !== 404) throw authError;
  }

  const { error: schoolDeleteError } = await admin.from("schools").delete().eq("id", schoolId);
  if (schoolDeleteError) throw schoolDeleteError;
  const { error: recycleDeleteError } = await admin
    .from("scb_recycle_bin")
    .delete()
    .eq("record_type", "school")
    .eq("record_id", schoolId);
  if (recycleDeleteError) throw recycleDeleteError;
}

async function purgeDirector(
  admin: AdminClient,
  record: { id: string; record_id: string; group_id: string | null },
) {
  if (record.group_id) {
    const { count, error } = await admin
      .from("director_group_schools")
      .select("school_id", { count: "exact", head: true })
      .eq("group_id", record.group_id);
    if (error) throw error;
    if (count) throw new Error(`Director group ${record.group_id} still has school links.`);
  }

  const { error: profileError } = await admin.from("user_profiles").delete().eq("id", record.record_id);
  if (profileError) throw profileError;
  const { error: legacyProfileError } = await admin.from("profiles").delete().eq("id", record.record_id);
  if (legacyProfileError) throw legacyProfileError;
  const { error: authError } = await admin.auth.admin.deleteUser(record.record_id);
  if (authError && authError.status !== 404) throw authError;
  const { error: recycleError } = await admin.from("scb_recycle_bin").delete().eq("id", record.id);
  if (recycleError) throw recycleError;
}

async function purgeExpired(request: Request) {
  if (!authorized(request)) return json({ success: false, error: "Unauthorized cron request." }, 401);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return json({ success: false, error: "Supabase server configuration is missing." }, 503);
  const admin = createClient<Database>(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data: records, error } = await admin
    .from("scb_recycle_bin")
    .select("id,record_type,record_id,group_id")
    .lte("expires_at", new Date().toISOString())
    .order("record_type", { ascending: false })
    .order("deleted_at", { ascending: true });
  if (error) return json({ success: false, error: error.message }, 500);

  const failures: { id: string; error: string }[] = [];
  let purged = 0;
  for (const record of records ?? []) {
    const recycleId = typeof record.id === "string" ? record.id : "unknown";
    try {
      if (record.record_type === "school") {
        if (typeof record.record_id !== "string") throw new Error("School recycle entry has an invalid ID.");
        await purgeSchool(admin, record.record_id);
      } else {
        if (typeof record.record_id !== "string") throw new Error("Director recycle entry has an invalid ID.");
        await purgeDirector(admin, {
          id: recycleId,
          record_id: record.record_id,
          group_id: typeof record.group_id === "string" ? record.group_id : null,
        });
      }
      purged += 1;
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : String(caught);
      failures.push({ id: recycleId, error: message });
      console.error("RECYCLE BIN PURGE ITEM FAILED:", { recordId: recycleId, message });
    }
  }

  return json({ success: failures.length === 0, purged, failures }, failures.length ? 500 : 200);
}

export async function GET(request: Request) {
  return purgeExpired(request);
}

export async function POST(request: Request) {
  return purgeExpired(request);
}

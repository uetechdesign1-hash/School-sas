import "server-only";

import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { hasParentPortalAccess } from "./eligibility";

export const PARENT_PLAN_ERROR =
  "Parent Portal is available exclusively for schools subscribed to Plan 3.";

export function createParentAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Supabase server configuration is missing.");
  return createSupabaseClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

export async function getParentAccess(userId: string) {
  const admin = createParentAdmin();
  const { data: account, error: accountError } = await admin
    .from("parent_accounts")
    .select("user_id,must_change_password,is_active")
    .eq("user_id", userId)
    .maybeSingle();
  if (accountError) throw accountError;
  if (!account || !account.is_active) return null;

  const { data: links, error: linksError } = await admin
    .from("parent_students")
    .select("student_id")
    .eq("parent_user_id", userId);
  if (linksError) throw linksError;
  const studentIds = (links ?? []).map((link) => link.student_id);
  if (!studentIds.length) return null;

  const { data: students, error: studentsError } = await admin
    .from("students")
    .select("id,school_id,first_name,middle_name,last_name,admission_no,class_id,section_id,academic_year_id")
    .in("id", studentIds);
  if (studentsError) throw studentsError;
  const schoolIds: string[] = [...new Set((students ?? []).map((student) => String(student.school_id)))];
  if (!schoolIds.length) return null;

  const [schoolsResult, subscriptionsResult] = await Promise.all([
    admin.from("schools").select("id,name,status,enabled_modules,expires_on").in("id", schoolIds),
    admin.from("school_subscriptions").select("school_id,status,started_on,expires_on").in("school_id", schoolIds),
  ]);
  if (schoolsResult.error) throw schoolsResult.error;
  if (subscriptionsResult.error) throw subscriptionsResult.error;

  const today = new Date().toISOString().slice(0, 10);
  const eligibleSchools = (schoolsResult.data ?? []).filter((school) =>
    hasParentPortalAccess(
      school,
      (subscriptionsResult.data ?? []).filter((subscription) => subscription.school_id === school.id),
      today,
    )
  );
  const eligibleIds = new Set(eligibleSchools.map((school) => school.id));
  const eligibleStudents = (students ?? []).filter((student) => eligibleIds.has(student.school_id));
  if (!eligibleStudents.length) return null;

  return { admin, account, students: eligibleStudents, schools: eligibleSchools };
}

export async function getParentSessionAccess() {
  const supabase = await createClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return null;
  return getParentAccess(user.id);
}

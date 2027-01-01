import { NextResponse } from "next/server";
import { requireSuperAdmin, SuperAdminAuthError } from "@/lib/auth/super-admin";

export const dynamic = "force-dynamic";

function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status });
}

export async function GET(request: Request) {
  try {
    const { admin } = await requireSuperAdmin(request);
    const { data: records, error } = await admin
      .from("scb_recycle_bin")
      .select("id,record_type,record_id,group_id,deleted_at,expires_at,details")
      .order("deleted_at", { ascending: false });
    if (error) throw error;

    const schoolIds = (records ?? []).filter((row) => row.record_type === "school").map((row) => row.record_id);
    const directorIds = (records ?? []).filter((row) => row.record_type === "director").map((row) => row.record_id);
    const groupIds = [...new Set((records ?? []).map((row) => row.group_id).filter((id): id is string => Boolean(id)))];
    const [schoolsResult, directorsResult, groupsResult] = await Promise.all([
      schoolIds.length
        ? admin.from("schools").select("id,name,code,school_code").in("id", schoolIds)
        : Promise.resolve({ data: [], error: null }),
      directorIds.length
        ? admin.from("user_profiles").select("id,full_name,email").in("id", directorIds)
        : Promise.resolve({ data: [], error: null }),
      groupIds.length
        ? admin.from("director_groups").select("id,name").in("id", groupIds)
        : Promise.resolve({ data: [], error: null }),
    ]);
    for (const result of [schoolsResult, directorsResult, groupsResult]) {
      if (result.error) throw result.error;
    }

    const schoolById = new Map((schoolsResult.data ?? []).map((row) => [row.id, row]));
    const directorById = new Map((directorsResult.data ?? []).map((row) => [row.id, row]));
    const groupById = new Map((groupsResult.data ?? []).map((row) => [row.id, row]));
    return json({
      success: true,
      records: (records ?? []).map((row) => ({
        id: row.id,
        record_type: row.record_type,
        record_id: row.record_id,
        deleted_at: row.deleted_at,
        expires_at: row.expires_at,
        expired: new Date(row.expires_at).getTime() <= Date.now(),
        school: schoolById.get(row.record_id) ?? null,
        director: directorById.get(row.record_id) ?? null,
        group: row.group_id ? groupById.get(row.group_id) ?? null : null,
      })),
    });
  } catch (error) {
    if (error instanceof SuperAdminAuthError) return json({ success: false, error: error.message }, error.status);
    console.error("RECYCLE BIN LOAD ERROR:", error);
    return json({ success: false, error: error instanceof Error ? error.message : "Unable to load the Recycle Bin." }, 500);
  }
}

export async function POST(request: Request) {
  try {
    const { admin, authenticated } = await requireSuperAdmin(request);
    const body = await request.json().catch(() => ({}));
    const recycleId = typeof body.recycleId === "string" ? body.recycleId : "";
    if (!recycleId) return json({ success: false, error: "Recycle entry is required." }, 400);

    const { data: record, error: recordError } = await admin
      .from("scb_recycle_bin")
      .select("id,record_type,record_id")
      .eq("id", recycleId)
      .maybeSingle();
    if (recordError) throw recordError;
    if (!record) return json({ success: false, error: "Recycle entry not found." }, 404);

    if (record.record_type === "director") {
      const { error: unbanError } = await admin.auth.admin.updateUserById(record.record_id, {
        ban_duration: "none",
      });
      if (unbanError) throw unbanError;
    }

    const { error: restoreError } = await authenticated.rpc("restore_scb_recycle_record", {
      p_recycle_id: recycleId,
    });
    if (restoreError) {
      if (record.record_type === "director") {
        const { error: banError } = await admin.auth.admin.updateUserById(record.record_id, {
          ban_duration: "876000h",
        });
        if (banError) console.error("DIRECTOR RESTORE ROLLBACK ERROR:", banError);
      }
      return json({ success: false, error: restoreError.message }, 400);
    }
    return json({ success: true, message: `${record.record_type === "school" ? "School" : "Director and group schools"} restored.` });
  } catch (error) {
    if (error instanceof SuperAdminAuthError) return json({ success: false, error: error.message }, error.status);
    console.error("RECYCLE BIN RESTORE ERROR:", error);
    return json({ success: false, error: error instanceof Error ? error.message : "Unable to restore the record." }, 500);
  }
}

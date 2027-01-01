import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { requireSuperAdmin, SuperAdminAuthError } from "@/lib/auth/super-admin";

export const dynamic = "force-dynamic";

function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status });
}

export async function POST(request: Request) {
  try {
    const { admin, authenticated } = await requireSuperAdmin(request);
    const body = await request.json().catch(() => ({}));
    const action = typeof body.action === "string" ? body.action : "";
    const directorUserId = typeof body.directorUserId === "string" ? body.directorUserId : "";
    const groupId = typeof body.groupId === "string" ? body.groupId : "";

    if (action === "reset_password") {
      if (!directorUserId) return json({ success: false, error: "Director account is required." }, 400);
      const { data: group, error: groupError } = await admin
        .from("director_groups")
        .select("id")
        .eq("director_user_id", directorUserId)
        .is("deleted_at", null)
        .maybeSingle();
      if (groupError) throw groupError;
      if (!group) return json({ success: false, error: "Active Director account not found." }, 404);

      const temporaryPassword = randomBytes(18).toString("base64url");
      const { error: passwordError } = await admin.auth.admin.updateUserById(directorUserId, {
        password: temporaryPassword,
      });
      if (passwordError) throw passwordError;
      return json({ success: true, temporaryPassword });
    }

    if (action === "delete" || action === "delete_group") {
      if (!directorUserId) return json({ success: false, error: "Director account is required." }, 400);
      if (action === "delete_group" && !groupId) {
        return json({ success: false, error: "School group is required." }, 400);
      }
      if (action === "delete_group") {
        const { data: group, error: groupError } = await admin
          .from("director_groups")
          .select("id,director_user_id")
          .eq("id", groupId)
          .maybeSingle();
        if (groupError) throw groupError;
        if (!group || group.director_user_id !== directorUserId) {
          return json({ success: false, error: "The Director group was not found." }, 404);
        }
      }

      const { error: recycleError } = await authenticated.rpc("recycle_director", {
        p_director_user_id: directorUserId,
      });
      if (recycleError) throw recycleError;
      const { data: recycled, error: binError } = await admin
        .from("scb_recycle_bin")
        .select("id")
        .eq("record_type", "director")
        .eq("record_id", directorUserId)
        .single();
      if (binError) throw binError;

      const { error: banError } = await admin.auth.admin.updateUserById(directorUserId, {
        ban_duration: "876000h",
      });
      if (banError) {
        const { error: restoreError } = await authenticated.rpc("restore_scb_recycle_record", {
          p_recycle_id: recycled.id,
        });
        if (restoreError) console.error("DIRECTOR RECYCLE ROLLBACK ERROR:", restoreError);
        throw banError;
      }
      return json({
        success: true,
        message: "Director and all active schools in the group were moved to the 30-day Recycle Bin.",
      });
    }

    return json({ success: false, error: "Unknown action." }, 400);
  } catch (error) {
    if (error instanceof SuperAdminAuthError) return json({ success: false, error: error.message }, error.status);
    console.error("DIRECTOR MANAGEMENT ERROR:", error);
    return json({ success: false, error: error instanceof Error ? error.message : "Unable to manage the Director." }, 500);
  }
}

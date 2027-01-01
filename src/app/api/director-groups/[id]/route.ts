import { NextResponse } from "next/server";
import { requireSchoolCreator, SuperAdminAuthError } from "@/lib/auth/super-admin";

export const dynamic = "force-dynamic";

function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { admin, user, profile, authenticated } = await requireSchoolCreator(request);
    const { id } = await context.params;
    const body = await request.json().catch(() => ({}));
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name) return json({ success: false, error: "Group name is required." }, 400);

    if (profile?.platform_role === "sales_rep") {
      const { data: activeRep, error: roleError } = await authenticated.rpc("is_active_sales_rep");
      if (roleError) throw roleError;
      if (activeRep !== true) return json({ success: false, error: "An active Sales Representative is required." }, 403);
    }

    const { data: group, error: groupError } = await admin
      .from("director_groups")
      .select("id,created_by,director_user_id")
      .eq("id", id)
      .is("deleted_at", null)
      .maybeSingle();
    if (groupError) throw groupError;
    if (!group) return json({ success: false, error: "Active school group not found." }, 404);
    if (profile?.platform_role === "school_director" && group.director_user_id !== user.id) {
      return json({ success: false, error: "You cannot manage another Director group." }, 403);
    }
    if (profile?.platform_role === "sales_rep" && group.created_by !== user.id) {
      return json({ success: false, error: "You cannot manage this school group." }, 403);
    }

    const { error: updateError } = await admin
      .from("director_groups")
      .update({ name })
      .eq("id", id)
      .is("deleted_at", null);
    if (updateError) throw updateError;
    return json({ success: true, name });
  } catch (error) {
    if (error instanceof SuperAdminAuthError) return json({ success: false, error: error.message }, error.status);
    console.error("DIRECTOR GROUP UPDATE ERROR:", error);
    return json({ success: false, error: error instanceof Error ? error.message : "Unable to update the school group." }, 500);
  }
}

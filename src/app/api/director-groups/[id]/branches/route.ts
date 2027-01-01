import { NextResponse } from "next/server";
import {
  requireSchoolCreator,
  SuperAdminAuthError,
} from "@/lib/auth/super-admin";

export const dynamic = "force-dynamic";

function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status });
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { admin, user, profile } = await requireSchoolCreator(request);
    const { id: groupId } = await context.params;
    const body = await request.json().catch(() => ({}));
    const schoolId = typeof body.schoolId === "string" ? body.schoolId.trim() : "";
    const branchName = typeof body.branchName === "string" ? body.branchName.trim() : "";

    if (!schoolId) return json({ success: false, error: "Select a school branch." }, 400);

    const { data: group, error: groupError } = await admin
      .from("director_groups")
      .select("id,created_by,director_user_id")
      .eq("id", groupId)
      .is("deleted_at", null)
      .maybeSingle();
    if (groupError) throw groupError;
    if (!group) return json({ success: false, error: "Director group was not found." }, 404);
    if (profile?.platform_role === "school_director" && group.director_user_id !== user.id) {
      return json({ success: false, error: "You cannot manage another Director group." }, 403);
    }
    if (profile?.platform_role === "sales_rep" && group.created_by !== user.id) {
      return json({ success: false, error: "You cannot manage this Director group." }, 403);
    }

    const { data: school, error: schoolError } = await admin
      .from("schools")
      .select("id")
      .eq("id", schoolId)
      .is("deleted_at", null)
      .maybeSingle();
    if (schoolError) throw schoolError;
    if (!school) return json({ success: false, error: "School was not found." }, 404);

    if (profile?.platform_role === "sales_rep") {
      const { data: ownership, error: ownershipError } = await admin
        .from("school_sales_ownership")
        .select("school_id,current_rep_id")
        .eq("school_id", schoolId)
        .maybeSingle();
      if (ownershipError) throw ownershipError;
      if (ownership?.current_rep_id !== user.id) {
        return json({ success: false, error: "You may only link schools currently assigned to you." }, 403);
      }
    }

    const { error: insertError } = await admin.from("director_group_schools").upsert(
      {
        group_id: groupId,
        school_id: schoolId,
        branch_name: branchName || null,
        created_by: user.id,
      },
      { onConflict: "group_id,school_id", ignoreDuplicates: true },
    );
    if (insertError) {
      if (insertError.code === "23505") {
        return json({ success: false, error: "This school is already linked to a Director group." }, 409);
      }
      throw insertError;
    }
    return json({ success: true });
  } catch (error) {
    if (error instanceof SuperAdminAuthError) {
      return json({ success: false, error: error.message }, error.status);
    }
    console.error("DIRECTOR BRANCH LINK ERROR:", error);
    return json(
      { success: false, error: error instanceof Error ? error.message : "Unable to link the school branch." },
      500,
    );
  }
}

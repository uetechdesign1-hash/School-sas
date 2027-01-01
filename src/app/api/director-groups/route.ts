import { NextResponse } from "next/server";
import {
  requireSchoolCreator,
  SuperAdminAuthError,
} from "@/lib/auth/super-admin";

export const dynamic = "force-dynamic";

function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status });
}

export async function GET(request: Request) {
  try {
    const { admin, user, profile } = await requireSchoolCreator(request);
    let query = admin
      .from("director_groups")
      .select("id,name,director_user_id,created_by,created_at,public_token")
      .is("deleted_at", null)
      .order("created_at", { ascending: false });
    if (profile?.platform_role === "school_director") {
      query = query.eq("director_user_id", user.id);
    } else if (profile?.platform_role === "sales_rep") {
      query = query.eq("created_by", user.id);
    }

    const { data: groups, error } = await query;
    if (error) throw error;

    const directorIds = [...new Set((groups ?? []).flatMap((group) => group.director_user_id ? [group.director_user_id] : []))];
    const { data: directors, error: directorsError } = directorIds.length
      ? await admin.from("user_profiles").select("id,full_name,email,phone,is_active").in("id", directorIds)
      : { data: [], error: null };
    if (directorsError) throw directorsError;

    const ids = (groups ?? []).map((group) => group.id);
    const { data: links, error: linksError } = ids.length
      ? await admin
          .from("director_group_schools")
          .select("group_id,school_id,branch_name")
          .in("group_id", ids)
      : { data: [], error: null };
    if (linksError) throw linksError;

    let visibleLinks = links ?? [];
    if (profile?.platform_role === "sales_rep" && visibleLinks.length) {
      const { data: ownership, error: ownershipError } = await admin
        .from("school_sales_ownership")
        .select("school_id")
        .eq("current_rep_id", user.id)
        .in("school_id", visibleLinks.map((link) => link.school_id));
      if (ownershipError) throw ownershipError;
      const visibleSchoolIds = new Set((ownership ?? []).map((row) => row.school_id));
      visibleLinks = visibleLinks.filter((link) => visibleSchoolIds.has(link.school_id));
    }

    const schoolIds = [...new Set(visibleLinks.map((link) => link.school_id))];
    const { data: schools, error: schoolsError } = schoolIds.length
      ? await admin
          .from("schools")
          .select("id,name,city,district,state")
          .in("id", schoolIds)
          .is("deleted_at", null)
      : { data: [], error: null };
    if (schoolsError) throw schoolsError;

    const schoolById = new Map((schools ?? []).map((school) => [school.id, school]));
    return json({
      success: true,
      groups: (groups ?? []).map((group) => ({
        ...group,
        director: (directors ?? []).find((director) => director.id === group.director_user_id) ?? null,
        branches: visibleLinks
          .filter((link) => link.group_id === group.id)
          .map((link) => ({
            ...link,
            school: schoolById.get(link.school_id) ?? null,
          }))
          .filter((link) => link.school !== null),
      })),
    });
  } catch (error) {
    if (error instanceof SuperAdminAuthError) {
      return json({ success: false, error: error.message }, error.status);
    }
    console.error("DIRECTOR GROUPS LOOKUP ERROR:", error);
    return json(
      { success: false, error: error instanceof Error ? error.message : "Unable to load Director groups." },
      500,
    );
  }
}

export async function POST(request: Request) {
  let cleanupCreatedUser: (() => Promise<void>) | null = null;
  try {
    const { admin, user, profile } = await requireSchoolCreator(request);
    if (profile?.platform_role !== "super_admin") {
      return json({ success: false, error: "Only Super Admin can create Director accounts." }, 403);
    }
    const body = await request.json().catch(() => ({}));
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const directorName = typeof body.directorName === "string" ? body.directorName.trim() : "";
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const phone = typeof body.phone === "string" ? body.phone.trim() : "";
    const password = typeof body.password === "string" ? body.password : "";

    if (!name || !directorName) {
      return json({ success: false, error: "Group name and Director name are required." }, 400);
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return json({ success: false, error: "Enter a valid Director email address." }, 400);
    }
    if (!/^\+?[\d ()-]+$/.test(phone) || !/^\d{7,15}$/.test(phone.replace(/\D/g, ""))) {
      return json({ success: false, error: "Enter a valid Director mobile number (7 to 15 digits)." }, 400);
    }
    if (password.length < 8) {
      return json({ success: false, error: "The Director password must contain at least 8 characters." }, 400);
    }

    const { data: created, error: createError } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: directorName, account_type: "school_director" },
    });
    if (createError || !created.user) {
      return json(
        { success: false, error: createError?.message || "Unable to create the Director account." },
        409,
      );
    }
    const createdUserId = created.user.id;
    cleanupCreatedUser = async () => {
      const { error: profileError } = await admin.from("user_profiles").delete().eq("id", createdUserId);
      const { error: legacyProfileError } = await admin.from("profiles").delete().eq("id", createdUserId);
      const { error: deleteUserError } = await admin.auth.admin.deleteUser(createdUserId);
      if (profileError) console.error("DIRECTOR PROFILE CLEANUP ERROR:", profileError);
      if (legacyProfileError) console.error("DIRECTOR LEGACY PROFILE CLEANUP ERROR:", legacyProfileError);
      if (deleteUserError) throw deleteUserError;
    };

    const { error: profileError } = await admin.from("user_profiles").upsert(
      {
        id: createdUserId,
        full_name: directorName,
        email,
        phone,
        platform_role: "school_director",
        is_active: true,
      },
      { onConflict: "id" },
    );
    if (profileError) throw new Error(`Unable to save the Director profile: ${profileError.message}`);

    const { data: group, error: groupError } = await admin
      .from("director_groups")
      .insert({
        name,
        director_user_id: createdUserId,
        created_by: user.id,
      })
      .select("id,name,director_user_id,public_token")
      .single();
    if (groupError || !group) {
      throw new Error(groupError?.message || "Unable to create the Director group.");
    }

    return json({
      success: true,
      group,
      message: `Director account created. Share the login details securely with ${directorName}.`,
    }, 201);
  } catch (error) {
    if (cleanupCreatedUser) {
      try {
        await cleanupCreatedUser();
      } catch (cleanupError) {
        console.error("DIRECTOR ACCOUNT CLEANUP ERROR:", cleanupError);
      }
    }
    if (error instanceof SuperAdminAuthError) {
      return json({ success: false, error: error.message }, error.status);
    }
    console.error("DIRECTOR GROUP CREATE ERROR:", error);
    return json(
      { success: false, error: error instanceof Error ? error.message : "Unable to create Director group." },
      500,
    );
  }
}

import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getParentAccess, PARENT_PLAN_ERROR } from "@/lib/parent/server";

export async function POST(request: Request) {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return NextResponse.json({ error: "JSON is required." }, { status: 415 });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }
  if (!body || typeof body !== "object" || !("password" in body) ||
      typeof body.password !== "string" || body.password.length < 8) {
    return NextResponse.json({ error: "Use a password of at least 8 characters." }, { status: 400 });
  }

  try {
    const supabase = await createClient();
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError || !user) return NextResponse.json({ error: "Please sign in." }, { status: 401 });
    const access = await getParentAccess(user.id);
    if (!access) return NextResponse.json({ error: PARENT_PLAN_ERROR }, { status: 403 });

    const { error: passwordError } = await supabase.auth.updateUser({ password: body.password });
    if (passwordError) {
      return NextResponse.json({ error: passwordError.message }, { status: 400 });
    }
    const { data: updatedAccount, error: updateError } = await access.admin.from("parent_accounts")
      .update({ must_change_password: false }).eq("user_id", user.id).eq("is_active", true)
      .select("user_id").maybeSingle();
    if (updateError || !updatedAccount) {
      console.error("PARENT PASSWORD FLAG UPDATE ERROR:", updateError || "Parent account unavailable.");
      return NextResponse.json({
        error: "Your password changed, but account setup could not be completed. Sign in with your new password and try again.",
      }, { status: 500 });
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("PARENT PASSWORD CHANGE ERROR:", error);
    return NextResponse.json({ error: "Unable to complete the password change. Please try again." }, { status: 500 });
  }
}

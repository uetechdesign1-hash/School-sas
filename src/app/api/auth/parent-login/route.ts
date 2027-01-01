import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { normalizeParentMobile } from "@/lib/parent/eligibility";
import { createParentAdmin, getParentAccess, PARENT_PLAN_ERROR } from "@/lib/parent/server";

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
  if (!body || typeof body !== "object" || !("mobile" in body) || !("password" in body) ||
      typeof body.mobile !== "string" || typeof body.password !== "string") {
    return NextResponse.json({ error: "Mobile and password are required." }, { status: 400 });
  }
  const mobile = normalizeParentMobile(body.mobile);
  if (mobile.length !== 10 || !body.password) {
    return NextResponse.json({ error: "Enter a valid mobile number and password." }, { status: 400 });
  }
  const schoolId = "schoolId" in body ? body.schoolId : undefined;
  if (schoolId !== undefined && (typeof schoolId !== "string" || !schoolId)) {
    return NextResponse.json({ error: "Select a valid school." }, { status: 400 });
  }

  try {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    if (!url || !key) throw new Error("Supabase server configuration is missing.");
    const admin = createParentAdmin();
    const { data: account, error: accountError } = await admin
      .from("parent_accounts").select("user_id,is_active").eq("mobile", mobile).maybeSingle();
    if (accountError) throw accountError;
    const invalid = () => NextResponse.json(
      { error: "Unable to sign in. Please verify your mobile number and password." },
      { status: 401 },
    );
    if (!account?.is_active) return invalid();

    const { data: identity, error: identityError } = await admin.auth.admin.getUserById(account.user_id);
    if (identityError) throw identityError;
    if (!identity.user?.email) return invalid();
    const auth = createClient(url, key, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data, error: signInError } = await auth.auth.signInWithPassword({
      email: identity.user.email,
      password: body.password,
    });
    if (signInError) {
      if (signInError.status === 400 || signInError.status === 422) return invalid();
      console.error("PARENT AUTH SERVICE ERROR:", signInError);
      return NextResponse.json(
        { error: "Unable to sign in right now. Please try again." },
        { status: signInError.status === 429 ? 429 : 503 },
      );
    }
    if (!data.session || data.user?.id !== account.user_id) return invalid();

    const access = await getParentAccess(account.user_id);
    if (!access) return NextResponse.json({ error: PARENT_PLAN_ERROR }, { status: 403 });
    if (schoolId && !access.schools.some((school) => school.id === schoolId)) {
      return NextResponse.json({ error: PARENT_PLAN_ERROR }, { status: 403 });
    }
    if (access.schools.length > 1 && !schoolId) {
      return NextResponse.json({
        requiresSchoolSelection: true,
        schools: access.schools.map(({ id, name }) => ({ id, name })),
      });
    }

    const cookieStore = await cookies();
    const sessionClient = createServerClient(url, key, {
      cookies: {
        getAll: () => cookieStore.getAll(),
        setAll: (values) => values.forEach(({ name, value, options }) => cookieStore.set(name, value, options)),
      },
    });
    const { error: sessionError } = await sessionClient.auth.setSession({
      access_token: data.session.access_token,
      refresh_token: data.session.refresh_token,
    });
    if (sessionError) throw sessionError;
    return NextResponse.json({ ok: true, mustChangePassword: access.account.must_change_password });
  } catch (error) {
    console.error("PARENT LOGIN ERROR:", error);
    return NextResponse.json({ error: "Unable to sign in right now. Please try again." }, { status: 500 });
  }
}

import { NextResponse } from "next/server";
import { getParentSessionAccess } from "@/lib/parent/server";
import { loadParentFeed } from "@/lib/parent/feed";

const json = (body: object, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const schoolId = params.get("schoolId");
  const studentId = params.get("studentId");
  if (!schoolId || !studentId) return json({ error: "Select a school and student." }, 400);
  try {
    const access = await getParentSessionAccess();
    if (!access) return json({ error: "Parent sign-in and an eligible linked student are required." }, 401);
    if (access.account.must_change_password) return json({ error: "Change your password before accessing the parent portal." }, 403);
    const school = access.schools.find((item) => item.id === schoolId);
    const student = access.students.find((item) => item.id === studentId && item.school_id === schoolId);
    if (!school || !student) return json({ error: "School or student access denied." }, 403);
    const items = await loadParentFeed(access, school.id, student);
    const entries = items.map(({ author_id, ...item }) => ({
      ...item,
      ...(item.kind === "message" ? { sender: author_id === access.account.user_id ? "you" : "teacher_or_linked_parent" } : {}),
    }));
    return json({ schoolId, studentId, entries });
  } catch (error) {
    console.error("PARENT FEED ERROR:", error);
    return json({ error: "Unable to load the parent feed." }, 500);
  }
}

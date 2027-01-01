import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createParentAdmin } from "@/lib/parent/server";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const json = (body: object, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return json({ error: "JSON is required." }, 415);
  let input: Record<string, unknown>;
  try {
    const value: unknown = await request.json();
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid body");
    input = value as Record<string, unknown>;
  } catch { return json({ error: "Invalid request body." }, 400); }
  const { studentId, title, body } = input;
  if (typeof studentId !== "string" || !uuid.test(studentId) || typeof title !== "string" || !title.trim() || title.length > 200 ||
    typeof body !== "string" || !body.trim() || body.length > 5000) return json({ error: "Invalid message." }, 400);
  try {
    const client = await createClient();
    const { data: { user }, error: authError } = await client.auth.getUser();
    if (authError || !user) return json({ error: "Please sign in again." }, 401);
    const { data, error } = await createParentAdmin().rpc("plan3_parent_message", {
      p_actor: user.id, p_student: studentId, p_title: title, p_body: body,
    });
    if (error?.code === "42501") return json({ error: "Student access or an active class teacher is required." }, 403);
    if (error?.code === "22023") return json({ error: "Invalid message." }, 400);
    if (error) throw error;
    return json({ id: data });
  } catch (error) {
    console.error("PARENT MESSAGE ERROR:", error);
    return json({ error: "Unable to send message." }, 500);
  }
}

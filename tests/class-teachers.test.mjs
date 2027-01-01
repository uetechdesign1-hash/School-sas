import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const fake = (source) => `data:text/javascript,${encodeURIComponent(source)}`;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") return { url: fake("export {};"), shortCircuit: true };
    if (specifier === "@supabase/supabase-js") return { url: fake("export const createClient = () => globalThis.teacherTest.admin;"), shortCircuit: true };
    if (specifier === "@supabase/ssr") return { url: fake("export const createServerClient = () => globalThis.teacherTest.client;"), shortCircuit: true };
    if (specifier === "next/headers") return { url: fake("export const cookies = async () => ({ getAll: () => [], set: () => {} });"), shortCircuit: true };
    if (specifier === "next/server") return nextResolve("next/server.js", context);
    if (specifier === "./eligibility" && context.parentURL.endsWith("/parent/server.ts")) {
      return nextResolve(new URL("../src/lib/parent/eligibility.ts", import.meta.url).href, context);
    }
    if (specifier.startsWith("@/")) return nextResolve(new URL(`../src/${specifier.slice(2)}.ts`, import.meta.url).href, context);
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.endsWith("/api/admin/class-teachers/route.ts")) {
      return { format: "module", source: ts.transpileModule(readFileSync(new URL(url), "utf8"), {
        compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
      }).outputText, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const { GET, POST } = await import("../src/app/api/admin/class-teachers/route.ts");
const school = "00000000-0000-0000-0000-000000000001";
const year = "00000000-0000-0000-0000-000000000002";
const classId = "00000000-0000-0000-0000-000000000003";
const section = "00000000-0000-0000-0000-000000000004";
const teacher = "00000000-0000-0000-0000-000000000005";
const assignment = "00000000-0000-0000-0000-000000000006";

function fixture() {
  const today = new Date().toISOString().slice(0, 10);
  const tables = {
    user_profiles: [{ id: "actor", platform_role: null, is_active: true }],
    school_users: [{ user_id: "actor", school_id: school, role: "principal", is_active: true }],
    schools: [{ id: school, status: "active", enabled_modules: ["parent_portal"], expires_on: today }],
    school_subscriptions: [{ school_id: school, status: "active", started_on: today, expires_on: today }],
    academic_years: [{ id: year, school_id: school, name: "Current", is_current: true }],
    classes: [{ id: classId, school_id: school, name: "Class 1" }],
    sections: [{ id: section, school_id: school, class_id: classId, name: "A" }],
    staff: [{ id: teacher, school_id: school, user_id: "actor", status: "active" }],
    class_teacher_assignments: [{ id: assignment, school_id: school, academic_year_id: year, class_id: classId, section_id: section, staff_id: teacher, unassigned_at: null }],
  };
  const state = { tables, user: { id: "actor" }, calls: [], rpcError: null };
  class Query {
    constructor(name) { this.name = name; this.filters = []; }
    select() { return this; }
    eq(key, value) { this.filters.push((row) => row[key] === value); return this; }
    is(key, value) { this.filters.push((row) => (row[key] ?? null) === value); return this; }
    order() { return this; }
    range() { return this; }
    result() { return { data: tables[this.name].filter((row) => this.filters.every((filter) => filter(row))), error: null }; }
    async maybeSingle() { const result = this.result(); return { ...result, data: result.data[0] ?? null }; }
    then(resolve, reject) { return Promise.resolve(this.result()).then(resolve, reject); }
  }
  globalThis.teacherTest = {
    client: { auth: { getUser: async () => ({ data: { user: state.user }, error: null }) } },
    admin: {
      from: (name) => new Query(name),
      rpc: async (name, args) => { state.calls.push({ name, args }); return { data: assignment, error: state.rpcError }; },
    },
  };
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.test";
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "public-key";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-key";
  return state;
}

function request(overrides = {}) {
  return new Request("https://example.test/api/admin/class-teachers", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ schoolId: school, yearId: year, classId, sectionId: section, staffId: teacher, expectedAssignmentId: assignment, reason: "Handover", ...overrides }),
  });
}

test("assignment changes require active authorization and Plan 3 entitlement", async () => {
  const state = fixture();
  state.user = null;
  assert.equal((await POST(request())).status, 401);
  state.user = { id: "actor" };
  state.tables.school_users[0].role = "teacher";
  assert.equal((await POST(request())).status, 403);
  state.tables.school_users[0].role = "principal";
  for (const modules of [["fees"], ["payroll"], ["fees", "payroll"]]) {
    state.tables.schools[0].enabled_modules = modules;
    assert.equal((await POST(request())).status, 403);
  }
  state.tables.schools[0].enabled_modules = ["parent_portal"];
  state.tables.school_subscriptions[0].expires_on = "2000-01-01";
  assert.equal((await POST(request())).status, 403);
  assert.equal(state.calls.length, 0);
});

test("passes optimistic handover details to the service-only database function", async () => {
  const state = fixture();
  assert.equal((await POST(request())).status, 200);
  assert.deepEqual(state.calls[0], { name: "set_class_teacher_assignment", args: {
    p_actor_id: "actor", p_school_id: school, p_year_id: year, p_class_id: classId,
    p_section_id: section, p_staff_id: teacher, p_expected_assignment_id: assignment, p_reason: "Handover",
  } });
  state.rpcError = { code: "40001", message: "Assignment changed. Reload and try again." };
  assert.equal((await POST(request())).status, 409);
  state.rpcError = { code: "22023", message: "Section not found in this class." };
  assert.equal((await POST(request())).status, 400);
});

test("staff can request only their own active assignments", async () => {
  const state = fixture();
  state.tables.school_users[0].role = "staff";
  state.tables.class_teacher_assignments.push(
    { ...state.tables.class_teacher_assignments[0], id: "other", staff_id: "another-teacher" },
    { ...state.tables.class_teacher_assignments[0], id: "closed", unassigned_at: "2027-01-01" },
  );
  let response = await GET(new Request(`https://example.test/api/admin/class-teachers?schoolId=${school}&mine=1`));
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).assignments.map((row) => row.id), [assignment]);
  response = await GET(new Request(`https://example.test/api/admin/class-teachers?schoolId=${school}`));
  assert.equal(response.status, 403);
  state.tables.staff[0].status = "resigned";
  response = await GET(new Request(`https://example.test/api/admin/class-teachers?schoolId=${school}&mine=1`));
  assert.equal(response.status, 403);
});

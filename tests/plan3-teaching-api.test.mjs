import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const fake = (source) => `data:text/javascript,${encodeURIComponent(source)}`;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@/lib/supabase/server") return { url: fake("export const createClient = async () => globalThis.plan3Test.client;"), shortCircuit: true };
    if (specifier === "@/lib/parent/server") return { url: fake("export const createParentAdmin = () => globalThis.plan3Test.admin;"), shortCircuit: true };
    if (specifier === "next/server") return nextResolve("next/server.js", context);
    if (specifier.startsWith("@/")) return nextResolve(new URL(`../src/${specifier.slice(2)}.ts`, import.meta.url).href, context);
    return nextResolve(specifier, context);
  },
});
const teacher = await import("../src/app/api/teacher/teaching/route.ts");
const parent = await import("../src/app/api/parent/messages/route.ts");
const adminApi = await import("../src/app/api/admin/plan3-publications/route.ts");
const id = (n) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const school = id(1), year = id(2), classId = id(3), section = id(4), student = id(5), actor = id(6);

function fixture() {
  const today = new Date().toISOString().slice(0, 10);
  const state = {
    user: { id: actor }, calls: [], rpcError: null,
    tables: {
      user_profiles: [{ platform_role: null, is_active: true }],
      school_users: [{ role: "principal", user_id: actor, school_id: school, is_active: true }],
      schools: [{ id: school, status: "active", enabled_modules: ["parent_portal"], expires_on: today }],
      school_subscriptions: [{ school_id: school, status: "active", started_on: today, expires_on: today }],
      students: [], plan3_publications: [],
    },
  };
  class Query {
    constructor(name) { this.name = name; this.filters = []; }
    select() { return this; }
    eq(key, value) { this.filters.push((row) => row[key] === value); return this; }
    order() { return this; }
    range(from, to) { this.bounds = [from, to]; return this; }
    result() {
      let data = state.tables[this.name].filter((row) => this.filters.every((filter) => filter(row)));
      if (this.bounds) data = data.slice(this.bounds[0], this.bounds[1] + 1);
      return { data, error: null };
    }
    async maybeSingle() { const result = this.result(); return { ...result, data: result.data[0] ?? null }; }
    then(resolve, reject) { return Promise.resolve(this.result()).then(resolve, reject); }
  }
  state.tables.user_profiles[0].id = actor;
  globalThis.plan3Test = {
    client: { auth: { getUser: async () => ({ data: { user: state.user }, error: null }) } },
    admin: {
      from: (name) => new Query(name),
      rpc: async (name, args) => { state.calls.push({ name, args }); return { data: { students: [], records: [] }, error: state.rpcError }; },
    },
  };
  return state;
}

function post(url, body) {
  return new Request(`https://example.test${url}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
}
const record = {
  schoolId: school, yearId: year, classId, sectionId: section, id: null, studentId: student,
  kind: "marks", title: "Maths", body: "", date: "2027-01-01", published: true, marksObtained: 8, marksMax: 10,
};

test("teacher reads and writes pass authenticated actor and exact scope to service-only checks", async () => {
  const state = fixture();
  let response = await teacher.GET(new Request(`https://example.test/api/teacher/teaching?schoolId=${school}&yearId=${year}&classId=${classId}&sectionId=${section}`));
  assert.equal(response.status, 200);
  assert.deepEqual(state.calls[0], { name: "plan3_teacher_read", args: { p_actor: actor, p_school: school, p_year: year, p_class: classId, p_section: section } });
  state.rpcError = { code: "42501", message: "assignment removed" };
  response = await teacher.POST(post("/api/teacher/teaching", { ...record, actor: id(99) }));
  assert.equal(response.status, 403);
  assert.equal(state.calls[1].args.p_actor, actor);
  assert.equal(state.calls[1].args.p_student, student);
  response = await teacher.POST(post("/api/teacher/teaching", { ...record, marksObtained: 11 }));
  assert.equal(response.status, 400);
  assert.equal(state.calls.length, 2);
  state.user = null;
  assert.equal((await teacher.POST(post("/api/teacher/teaching", record))).status, 401);
});

test("parent messaging uses the signed-in user and denies unlinked students", async () => {
  const state = fixture();
  state.rpcError = { code: "42501" };
  const response = await parent.POST(post("/api/parent/messages", { studentId: student, title: "Hello", body: "Question", actor: id(99) }));
  assert.equal(response.status, 403);
  assert.deepEqual(state.calls[0], { name: "plan3_parent_message", args: { p_actor: actor, p_student: student, p_title: "Hello", p_body: "Question" } });
});

test("duplicate attendance returns a clear conflict and updates pass the record ID", async () => {
  const state = fixture();
  state.rpcError = { code: "23505" };
  const attendance = { ...record, kind: "attendance", title: "Present", marksObtained: null, marksMax: null };
  const conflict = await teacher.POST(post("/api/teacher/teaching", attendance));
  assert.equal(conflict.status, 409);
  assert.match((await conflict.json()).error, /already exists.*Edit the existing record/i);
  state.rpcError = null;
  const response = await teacher.POST(post("/api/teacher/teaching", { ...attendance, id: id(7) }));
  assert.equal(response.status, 200);
  assert.equal(state.calls.at(-1).args.p_id, id(7));
});

test("publication access rejects Plan 1 and Plan 2 schools before reading data", async () => {
  const state = fixture();
  for (const modules of [["fees"], ["payroll"], ["fees", "payroll"]]) {
    state.tables.schools[0].enabled_modules = modules;
    assert.equal((await adminApi.GET(new Request(`https://example.test/api/admin/plan3-publications?schoolId=${school}`))).status, 403);
  }
  assert.equal(state.calls.length, 0);
  state.tables.schools[0].enabled_modules = ["parent_portal"];
  assert.equal((await adminApi.GET(new Request(`https://example.test/api/admin/plan3-publications?schoolId=${school}`))).status, 200);
  state.tables.school_subscriptions[0].expires_on = "2000-01-01";
  assert.equal((await adminApi.GET(new Request(`https://example.test/api/admin/plan3-publications?schoolId=${school}`))).status, 403);
});

test("publication access explains the failed authorization or subscription requirement", async () => {
  const state = fixture();
  const request = () => new Request(`https://example.test/api/admin/plan3-publications?schoolId=${school}`);
  state.user = null;
  let response = await adminApi.GET(request());
  assert.equal(response.status, 401);
  assert.match((await response.json()).error, /sign in again/i);
  state.user = { id: actor };
  state.tables.school_users[0].role = "teacher";
  state.tables.schools[0].enabled_modules = ["fees"];
  response = await adminApi.GET(request());
  assert.equal(response.status, 403);
  assert.match((await response.json()).error, /administrator or principal/i);
  state.tables.school_users[0].role = "principal";
  state.tables.schools[0].enabled_modules = ["parent_portal"];
  state.tables.schools[0].status = "trial";
  response = await adminApi.GET(request());
  assert.match((await response.json()).error, /school is not active/i);
  state.tables.schools[0].status = "active";
  state.tables.schools[0].enabled_modules = ["fees"];
  response = await adminApi.GET(request());
  assert.match((await response.json()).error, /not enabled/i);
  state.tables.schools[0].enabled_modules = ["parent_portal"];
  state.tables.schools[0].expires_on = "2000-01-01";
  response = await adminApi.GET(request());
  assert.match((await response.json()).error, /access has expired/i);
  state.tables.schools[0].expires_on = new Date().toISOString().slice(0, 10);
  state.tables.school_subscriptions = [];
  response = await adminApi.GET(request());
  assert.equal(response.status, 403);
  assert.match((await response.json()).error, /subscription dates and status/i);
  state.tables.school_subscriptions.push({ school_id: school, status: "active", started_on: "2000-01-01", expires_on: new Date().toISOString().slice(0, 10) });
  assert.equal((await adminApi.GET(request())).status, 200);
});

test("publication writes enforce subscription and preserve administrator authorization", async () => {
  const state = fixture();
  const publication = { schoolId: school, id: null, studentId: null, kind: "circular", title: "Notice", body: "", date: "2027-01-01", published: true };
  state.tables.school_subscriptions[0].status = "expired";
  let response = await adminApi.POST(post("/api/admin/plan3-publications", publication));
  assert.equal(response.status, 403);
  assert.match((await response.json()).error, /subscription dates and status/i);
  assert.equal(state.calls.length, 0);
  state.tables.school_subscriptions[0].status = "active";
  response = await adminApi.POST(post("/api/admin/plan3-publications", publication));
  assert.equal(response.status, 200);
  assert.equal(state.calls[0].name, "plan3_admin_write");
  assert.equal(state.calls[0].args.p_actor, actor);
});

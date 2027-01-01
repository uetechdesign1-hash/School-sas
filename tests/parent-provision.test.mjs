import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const fake = (source) => `data:text/javascript,${encodeURIComponent(source)}`;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") return { url: fake("export {};"), shortCircuit: true };
    if (specifier === "@supabase/supabase-js") return {
      url: fake("export const createClient = (...args) => globalThis.provisionTest.createClient(...args);"),
      shortCircuit: true,
    };
    if (specifier === "next/server") return nextResolve("next/server.js", context);
    if (specifier === "next/headers") return {
      url: fake("export const cookies = async () => ({ getAll: () => [], set: () => {} });"),
      shortCircuit: true,
    };
    if (specifier === "@supabase/ssr") return {
      url: fake("export const createServerClient = () => ({});"), shortCircuit: true,
    };
    if (specifier === "./eligibility" && context.parentURL.endsWith("/parent/server.ts")) {
      return nextResolve(new URL("../src/lib/parent/eligibility.ts", import.meta.url).href, context);
    }
    if (specifier.startsWith("@/")) {
      return nextResolve(new URL(`../src/${specifier.slice(2)}.ts`, import.meta.url).href, context);
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.endsWith("/api/admin/parents/provision/route.ts")) {
      return {
        format: "module",
        source: ts.transpileModule(readFileSync(new URL(url), "utf8"), {
          compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
        }).outputText,
        shortCircuit: true,
      };
    }
    return nextLoad(url, context);
  },
});

const { GET, POST } = await import("../src/app/api/admin/parents/provision/route.ts");
const school = "00000000-0000-0000-0000-000000000001";
const otherSchool = "00000000-0000-0000-0000-000000000002";
const child = "00000000-0000-0000-0000-000000000003";
const sibling = "00000000-0000-0000-0000-000000000004";
const outsider = "00000000-0000-0000-0000-000000000005";
const parent = "00000000-0000-0000-0000-000000000006";

function fixture() {
  const today = new Date().toISOString().slice(0, 10);
  const tables = {
    user_profiles: [{ id: "actor", platform_role: null, is_active: true }],
    school_users: [{ user_id: "actor", school_id: school, role: "admin", is_active: true }],
    schools: [{ id: school, status: "active", enabled_modules: ["parent_portal"], expires_on: today }],
    school_subscriptions: [{ school_id: school, status: "active", started_on: today, expires_on: today }],
    students: [
      { id: child, school_id: school },
      { id: sibling, school_id: school },
      { id: outsider, school_id: otherSchool },
    ],
    parent_accounts: [],
    parent_students: [],
  };
  const state = { tables, created: [], calls: [], signedIn: true, failRpc: false };
  class Query {
    constructor(name) { this.name = name; this.filters = []; }
    select() { return this; }
    eq(key, value) { this.filters.push((row) => row[key] === value); return this; }
    in(key, values) { this.filters.push((row) => values.includes(row[key])); return this; }
    order() { return this; }
    range() { return this; }
    result() { return { data: tables[this.name].filter((row) => this.filters.every((f) => f(row))), error: null }; }
    async maybeSingle() { const result = this.result(); return { ...result, data: result.data[0] ?? null }; }
    then(resolve, reject) { return Promise.resolve(this.result()).then(resolve, reject); }
  }
  const admin = {
    from: (name) => new Query(name),
    auth: { admin: {
      getUserById: async () => ({ data: { user: { id: parent, email: "parent@example.test" } }, error: null }),
      createUser: async (args) => { state.created.push(args); return { data: { user: { id: parent } }, error: null }; },
    } },
    rpc: async (name, args) => {
      state.calls.push({ name, args });
      if (state.failRpc) return { data: null, error: new Error("database failure") };
      let linkedCount = 0;
      for (const studentId of args.p_student_ids) {
        if (!tables.parent_students.some((link) => link.parent_user_id === args.p_parent_user_id && link.student_id === studentId)) {
          tables.parent_students.push({ parent_user_id: args.p_parent_user_id, student_id: studentId });
          linkedCount++;
        }
      }
      return { data: linkedCount, error: null };
    },
  };
  globalThis.provisionTest = {
    createClient: (_url, key) => key === "service-key" ? admin : {
      auth: { getUser: async (token) => ({ data: { user: state.signedIn && token === "valid" ? { id: "actor" } : null }, error: null }) },
    },
  };
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.test";
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "public-key";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-key";
  return state;
}

function request(overrides = {}, token = "valid") {
  return new Request("https://example.test/api/admin/parents/provision", {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ schoolId: school, mobile: "+91 98765 43210", studentIds: [child], tempPassword: "temporary-pass", ...overrides }),
  });
}

test("requires authentication and an active school administrator", async () => {
  const state = fixture();
  assert.equal((await POST(request({}, ""))).status, 401);
  state.tables.school_users[0].role = "teacher";
  assert.equal((await POST(request())).status, 403);
  state.tables.school_users[0].is_active = false;
  state.tables.user_profiles[0].platform_role = "super_admin";
  assert.equal((await POST(request())).status, 200);
});

test("accepts only active authorized school roles or an active super admin", async () => {
  const state = fixture();
  for (const role of ["owner", "admin", "principal", "school_admin"]) {
    state.tables.school_users[0].role = role;
    assert.equal((await POST(request())).status, 200);
  }
  state.tables.school_users[0].is_active = false;
  assert.equal((await POST(request())).status, 403);
  state.tables.user_profiles[0].platform_role = "super_admin";
  state.tables.user_profiles[0].is_active = false;
  assert.equal((await POST(request())).status, 403);
  state.tables.user_profiles[0].is_active = true;
  assert.equal((await POST(request())).status, 200);
});

test("rejects expired or missing Plan 3 and students from another school", async () => {
  const state = fixture();
  state.tables.schools[0].expires_on = "2000-01-01";
  assert.equal((await POST(request())).status, 403);
  state.tables.schools[0].expires_on = null;
  state.tables.schools[0].enabled_modules = ["fees"];
  assert.equal((await POST(request())).status, 403);
  state.tables.schools[0].enabled_modules = ["parent_portal"];
  state.tables.school_subscriptions[0].expires_on = "2000-01-01";
  assert.equal((await POST(request())).status, 403);
  state.tables.school_subscriptions[0].expires_on = new Date().toISOString().slice(0, 10);
  assert.equal((await POST(request({ studentIds: [child, outsider] }))).status, 403);
  assert.equal(state.created.length, 0);
});

test("rejects invalid mobile numbers and empty or duplicate student selections", async () => {
  const state = fixture();
  for (const overrides of [
    { mobile: "123" },
    { studentIds: [] },
    { studentIds: [child, child] },
  ]) {
    assert.equal((await POST(request(overrides))).status, 400);
  }
  assert.equal(state.created.length, 0);
  assert.equal(state.calls.length, 0);
});

test("creates a dedicated account and links explicitly selected siblings through the RPC", async () => {
  const state = fixture();
  const response = await POST(request({ studentIds: [child, sibling] }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, created: true, linkedCount: 2 });
  assert.match(state.created[0].email, /^parent-.*@login\.schoolerp\.local$/);
  assert.equal(state.created[0].password, "temporary-pass");
  assert.deepEqual(state.calls[0], { name: "provision_parent_access", args: {
    p_actor_id: "actor", p_school_id: school, p_parent_user_id: parent,
    p_mobile: "9876543210", p_student_ids: [child, sibling], p_new_account: true,
  } });
});

test("reuses an existing multi-school parent without changing its credentials or other links", async () => {
  const state = fixture();
  const existing = { user_id: parent, mobile: "9876543210", is_active: true, must_change_password: false };
  state.tables.parent_accounts.push(existing);
  state.tables.parent_students.push({ parent_user_id: parent, student_id: outsider });
  const response = await POST(request({ tempPassword: "" }));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).created, false);
  assert.equal(state.created.length, 0);
  assert.deepEqual(state.tables.parent_accounts[0], {
    user_id: parent, mobile: "9876543210", is_active: true, must_change_password: false,
  });
  assert.deepEqual(state.tables.parent_students, [
    { parent_user_id: parent, student_id: outsider },
    { parent_user_id: parent, student_id: child },
  ]);
  assert.deepEqual(state.calls[0].args, {
    p_actor_id: "actor", p_school_id: school, p_parent_user_id: parent,
    p_mobile: "9876543210", p_student_ids: [child], p_new_account: false,
  });
});

test("rejects inactive accounts without creating a user or adding links", async () => {
  const state = fixture();
  state.tables.parent_accounts.push({ user_id: parent, mobile: "9876543210", is_active: false });
  assert.equal((await POST(request())).status, 403);
  assert.equal(state.created.length, 0);
  assert.equal(state.calls.length, 0);
});

test("Plan 1 and Plan 2 schools cannot provision parent access", async () => {
  const state = fixture();
  for (const modules of [["fees"], ["payroll"], ["fees", "payroll"]]) {
    state.tables.schools[0].enabled_modules = modules;
    assert.equal((await POST(request())).status, 403);
  }
  assert.equal(state.created.length, 0);
  assert.equal(state.calls.length, 0);
});

test("validates supplied temporary passwords and requires one for new accounts", async () => {
  const state = fixture();
  assert.equal((await POST(request({ tempPassword: "" }))).status, 400);
  state.tables.parent_accounts.push({ user_id: parent, mobile: "9876543210", is_active: true });
  assert.equal((await POST(request({ tempPassword: "short" }))).status, 400);
  assert.equal((await POST(request({ tempPassword: {} }))).status, 400);
  assert.equal((await POST(request({ tempPassword: "" }))).status, 200);
  assert.equal(state.created.length, 0);
});

test("returns a recovery reference for uncertain linking", async () => {
  const state = fixture();
  state.failRpc = true;
  const response = await POST(request());
  assert.equal(response.status, 500);
  const result = await response.json();
  assert.equal(result.recoveryUserId, parent);
  assert.match(result.error, /database account and student links.*before Auth cleanup or retry/);
});

test("student picker requires authorization and is restricted to the selected school", async () => {
  fixture();
  const response = await GET(new Request(`https://example.test/api/admin/parents/provision?schoolId=${school}&students=1`, {
    headers: { authorization: "Bearer valid" },
  }));
  assert.deepEqual((await response.json()).students.map((row) => row.id), [child, sibling]);
});

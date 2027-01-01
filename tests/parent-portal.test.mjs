import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const fakeModule = (source) => `data:text/javascript,${encodeURIComponent(source)}`;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") return { url: fakeModule("export {};"), shortCircuit: true };
    if (specifier === "@supabase/supabase-js") return {
      url: fakeModule("export const createClient = (...args) => globalThis.parentTest.createClient(...args);"), shortCircuit: true,
    };
    if (specifier === "@supabase/ssr") return {
      url: fakeModule("export const createServerClient = (...args) => globalThis.parentTest.createServerClient(...args);"), shortCircuit: true,
    };
    if (specifier === "next/headers") return {
      url: fakeModule("export const cookies = async () => ({ getAll: () => [], set: () => {} });"), shortCircuit: true,
    };
    if (specifier === "next/server") return nextResolve("next/server.js", context);
    if (specifier === "next/navigation") return {
      url: fakeModule("export function redirect(path) { throw new Error('redirect:' + path); } export function useRouter() { return {}; }"), shortCircuit: true,
    };
    if (specifier === "@/components/teacher/assignment-updates") return {
      url: fakeModule("export function ParentAssignmentUpdates() { return null; }"), shortCircuit: true,
    };
    if (specifier === "@/components/parent/message-teacher") return {
      url: fakeModule("export function MessageTeacher() { return null; }"), shortCircuit: true,
    };
    if (specifier === "./eligibility" && context.parentURL.endsWith("/parent/server.ts")) {
      return nextResolve(new URL("../src/lib/parent/eligibility.ts", import.meta.url).href, context);
    }
    if (specifier === "./password-form" && context.parentURL.endsWith("/parent/change-password/page.tsx")) {
      return nextResolve(new URL("../src/app/parent/change-password/password-form.tsx", import.meta.url).href, context);
    }
    if (specifier.startsWith("@/")) {
      return nextResolve(new URL(`../src/${specifier.slice(2)}.ts`, import.meta.url).href, context);
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.endsWith("/src/app/parent/dashboard/page.tsx") ||
        url.endsWith("/src/app/parent/change-password/page.tsx") ||
        url.endsWith("/src/app/parent/change-password/password-form.tsx")) {
      return {
        format: "module",
        source: ts.transpileModule(readFileSync(new URL(url), "utf8"), {
          compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext },
        }).outputText,
        shortCircuit: true,
      };
    }
    return nextLoad(url, context);
  },
});

const { POST } = await import("../src/app/api/auth/parent-login/route.ts");
const { POST: changePassword } = await import("../src/app/api/auth/parent-change-password/route.ts");
const { getParentAccess } = await import("../src/lib/parent/server.ts");
const { hasParentPortalAccess, normalizeParentMobile } = await import("../src/lib/parent/eligibility.ts");
const { isModuleRouteAllowed } = await import("../src/lib/school-context/module-routes.ts");
const { canAccessSchoolPath, parseEnabledModules } = await import("../src/lib/modules.ts");
const { default: ParentDashboard } = await import("../src/app/parent/dashboard/page.tsx");
const { GET: getParentFeed } = await import("../src/app/api/parent/feed/route.ts");
const { default: ParentChangePassword } = await import("../src/app/parent/change-password/page.tsx");

function fixture() {
  const today = new Date().toISOString().slice(0, 10);
  const tables = {
    parent_accounts: [{ user_id: "parent", mobile: "9876543210", is_active: true, must_change_password: true }],
    parent_students: [
      { parent_user_id: "parent", student_id: "one" },
      { parent_user_id: "parent", student_id: "two" },
      { parent_user_id: "other", student_id: "three" },
    ],
    students: [
      { id: "one", school_id: "eligible", first_name: "One" },
      { id: "two", school_id: "expired", first_name: "Two" },
      { id: "three", school_id: "eligible", first_name: "Other" },
    ],
    schools: [
      { id: "eligible", name: "First School", status: "active", enabled_modules: ["parent_portal"], expires_on: today },
      { id: "expired", name: "Second School", status: "active", enabled_modules: ["parent_portal"], expires_on: "2000-01-01" },
    ],
    school_subscriptions: [
      { school_id: "eligible", status: "active", started_on: "2000-01-01", expires_on: today },
      { school_id: "expired", status: "active", started_on: "2000-01-01", expires_on: today },
    ],
    plan3_teaching_records: [],
    plan3_publications: [],
  };
  let savedSession = null;
  let validPassword = true;
  let failTable = null;
  let passwordChanged = false;
  let failPasswordChange = false;
  let failFlagUpdate = false;
  let authStatus = 400;
  let signedIn = true;
  class Query {
    constructor(name) { this.name = name; this.filters = []; }
    select() { return this; }
    update(values) { this.values = values; return this; }
    eq(key, value) { this.filters.push((row) => row[key] === value); return this; }
    is(key, value) { this.filters.push((row) => (row[key] ?? null) === value); return this; }
    in(key, values) { this.filters.push((row) => values.includes(row[key])); return this; }
    order() { return this; }
    range(from, to) { this.bounds = [from, to]; return this; }
    result() {
      if (this.name === failTable) return { data: null, error: new Error("database unavailable") };
      if (this.values && failFlagUpdate) return { data: null, error: new Error("update unavailable") };
      let rows = tables[this.name].filter((row) => this.filters.every((filter) => filter(row)));
      if (this.bounds) rows = rows.slice(this.bounds[0], this.bounds[1] + 1);
      if (this.values) rows.forEach((row) => Object.assign(row, this.values));
      return { data: rows, error: null };
    }
    async maybeSingle() { const result = this.result(); return { ...result, data: result.data?.[0] ?? null }; }
    then(resolve, reject) { return Promise.resolve(this.result()).then(resolve, reject); }
  }
  const admin = {
    from: (name) => new Query(name),
    auth: { admin: { getUserById: async () => ({ data: { user: { email: "parent@example.test" } }, error: null }) } },
  };
  const auth = {
    auth: { signInWithPassword: async ({ password }) => validPassword && password === "correct"
      ? { data: { user: { id: "parent" }, session: { access_token: "access", refresh_token: "refresh" } }, error: null }
      : { data: {}, error: Object.assign(new Error("invalid credentials"), { status: authStatus }) } },
  };
  globalThis.parentTest = {
    createClient: (_url, key) => key === "service-key" ? admin : auth,
    createServerClient: () => ({ auth: {
      setSession: async (session) => { savedSession = session; return { error: null }; },
      getUser: async () => ({ data: { user: signedIn ? { id: "parent" } : null }, error: null }),
      updateUser: async () => {
        if (failPasswordChange) return { error: new Error("password rejected") };
        passwordChanged = true;
        return { error: null };
      },
    } }),
  };
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.test";
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "public-key";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-key";
  return {
    tables,
    get session() { return savedSession; },
    get passwordChanged() { return passwordChanged; },
    set validPassword(value) { validPassword = value; },
    set failTable(value) { failTable = value; },
    set failPasswordChange(value) { failPasswordChange = value; },
    set failFlagUpdate(value) { failFlagUpdate = value; },
    set authStatus(value) { authStatus = value; },
    set signedIn(value) { signedIn = value; },
  };
}

function request(mobile = "+91 98765 43210", password = "correct", schoolId) {
  return new Request("https://example.test/api/auth/parent-login", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mobile, password, schoolId }),
  });
}

function activateSecondSchool(state) {
  state.tables.schools[1].expires_on = new Date().toISOString().slice(0, 10);
}

function dashboard(query = {}) {
  return ParentDashboard({ searchParams: Promise.resolve(query) });
}

test("Plan 3 route mapping requires its own module and leaves other plans unchanged", () => {
  for (const modules of [[], ["fees"], ["payroll"], ["fees", "payroll"]]) {
    assert.equal(isModuleRouteAllowed("/parent/dashboard", modules), false);
    assert.equal(canAccessSchoolPath(modules, "/parent/dashboard"), false);
  }
  assert.equal(isModuleRouteAllowed("/parent/dashboard", ["parent_portal"]), true);
  assert.deepEqual(parseEnabledModules(["payroll", "parent_portal", "fees"]), ["fees", "payroll", "parent_portal"]);
  assert.equal(isModuleRouteAllowed("/parenting", ["fees"]), true);
  assert.equal(isModuleRouteAllowed("/dashboard/staff/home", ["parent_portal"]), true);
  assert.equal(isModuleRouteAllowed("/dashboard/staff/home", ["payroll"]), true);
  assert.equal(isModuleRouteAllowed("/dashboard/staff/home", ["fees"]), false);
  assert.equal(isModuleRouteAllowed("/dashboard/staff/attendance", ["parent_portal"]), false);
  assert.equal(canAccessSchoolPath(["parent_portal"], "/dashboard/staff/home"), true);
});

test("entitlement requires an active school and current active subscription", () => {
  const school = { status: "active", enabled_modules: ["parent_portal"], expires_on: "2027-01-01" };
  const subscription = { status: "active", started_on: "2027-01-01", expires_on: "2027-01-01" };
  assert.equal(hasParentPortalAccess(school, [subscription], "2027-01-01"), true);
  assert.equal(hasParentPortalAccess({ ...school, status: "suspended" }, [subscription], "2027-01-01"), false);
  assert.equal(hasParentPortalAccess({ ...school, enabled_modules: ["fees"] }, [subscription], "2027-01-01"), false);
  assert.equal(hasParentPortalAccess(school, [{ ...subscription, expires_on: "2026-12-31" }], "2027-01-01"), false);
  assert.equal(hasParentPortalAccess(school, [{ ...subscription, started_on: "2027-01-02" }], "2027-01-01"), false);
  assert.equal(hasParentPortalAccess(school, [{ ...subscription, status: "cancelled" }], "2027-01-01"), false);
  assert.equal(normalizeParentMobile("+91 98765-43210"), "9876543210");
});

test("login issues a session only after credentials and linked-school entitlement are verified", async () => {
  const state = fixture();
  const response = await POST(request());
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, mustChangePassword: true });
  assert.deepEqual(state.session, { access_token: "access", refresh_token: "refresh" });
  const access = await getParentAccess("parent");
  assert.deepEqual(access.students.map((student) => student.id), ["one"]);
});

test("invalid passwords and non-entitled schools never receive a session", async () => {
  const state = fixture();
  let response = await POST(request("9876543210", "wrong"));
  assert.equal(response.status, 401);
  assert.equal(state.session, null);
  state.tables.schools[0].enabled_modules = ["fees"];
  response = await POST(request());
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, "Parent Portal is available exclusively for schools subscribed to Plan 3.");
  assert.equal(state.session, null);
});

test("a parent without student links cannot receive a session", async () => {
  const state = fixture();
  state.tables.parent_students = [];
  const response = await POST(request());
  assert.equal(response.status, 403);
  assert.equal(response.headers.get("set-cookie"), null);
  assert.equal(state.session, null);
});

test("school selection is returned only after authentication and before session creation", async () => {
  const state = fixture();
  activateSecondSchool(state);
  let response = await POST(request("9876543210", "wrong"));
  assert.equal(response.status, 401);
  assert.equal(state.session, null);

  response = await POST(request());
  assert.deepEqual(await response.json(), {
    requiresSchoolSelection: true,
    schools: [
      { id: "eligible", name: "First School" },
      { id: "expired", name: "Second School" },
    ],
  });
  assert.equal(response.headers.get("set-cookie"), null);
  assert.equal(state.session, null);

  response = await POST(request("9876543210", "correct", "expired"));
  assert.deepEqual(await response.json(), { ok: true, mustChangePassword: true });
  assert.deepEqual(state.session, { access_token: "access", refresh_token: "refresh" });
});

test("school selection rejects unlinked and newly expired schools without issuing a session", async () => {
  const state = fixture();
  activateSecondSchool(state);
  let response = await POST(request("9876543210", "correct", "unlinked"));
  assert.equal(response.status, 403);
  assert.equal(state.session, null);
  response = await POST(request());
  assert.equal((await response.json()).requiresSchoolSelection, true);
  assert.equal(state.session, null);
  state.tables.school_subscriptions[1].expires_on = "2000-01-01";
  response = await POST(request("9876543210", "correct", "expired"));
  assert.equal(response.status, 403);
  assert.equal(state.session, null);
});

test("database errors fail closed and malformed mobile numbers are rejected", async () => {
  const state = fixture();
  assert.equal((await POST(request("123"))).status, 400);
  state.failTable = "school_subscriptions";
  assert.equal((await POST(request())).status, 500);
  assert.equal(state.session, null);
});

test("password changes require an entitled parent and clear the first-login flag only on success", async () => {
  const state = fixture();
  const makeRequest = () => new Request("https://example.test/api/auth/parent-change-password", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "new-password" }),
  });
  state.signedIn = false;
  assert.equal((await changePassword(makeRequest())).status, 401);
  state.signedIn = true;
  state.failPasswordChange = true;
  assert.equal((await changePassword(makeRequest())).status, 400);
  assert.equal(state.tables.parent_accounts[0].must_change_password, true);
  state.failPasswordChange = false;
  state.tables.schools[0].enabled_modules = ["fees"];
  assert.equal((await changePassword(makeRequest())).status, 403);
  assert.equal(state.passwordChanged, false);
  state.tables.schools[0].enabled_modules = ["parent_portal"];
  state.failFlagUpdate = true;
  const partial = await changePassword(makeRequest());
  assert.equal(partial.status, 500);
  assert.match((await partial.json()).error, /password changed/);
  assert.equal(state.tables.parent_accounts[0].must_change_password, true);
  state.failFlagUpdate = false;
  assert.equal((await changePassword(makeRequest())).status, 200);
  assert.equal(state.passwordChanged, true);
  assert.equal(state.tables.parent_accounts[0].must_change_password, false);
});

test("login rejects non-JSON requests and surfaces auth throttling", async () => {
  const state = fixture();
  const nonJson = new Request("https://example.test/api/auth/parent-login", {
    method: "POST", headers: { "content-type": "text/plain" }, body: "{}",
  });
  assert.equal((await POST(nonJson)).status, 415);
  state.validPassword = false;
  state.authStatus = 429;
  assert.equal((await POST(request())).status, 429);
  assert.equal(state.session, null);
});

test("dashboard enforces first-login password changes and displays only eligible linked students", async () => {
  const state = fixture();
  await assert.rejects(dashboard(), /redirect:\/parent\/change-password/);
  state.tables.parent_accounts[0].must_change_password = false;
  const html = renderToStaticMarkup(await dashboard());
  assert.match(html, />One</);
  assert.doesNotMatch(html, />Two</);
  assert.doesNotMatch(html, />Other</);
  state.tables.schools[0].status = "suspended";
  await assert.rejects(dashboard(), /redirect:\/login/);
});

test("dashboard switches only between linked children in eligible schools", async () => {
  const state = fixture();
  activateSecondSchool(state);
  state.tables.parent_accounts[0].must_change_password = false;
  state.tables.students.push({ id: "sibling", school_id: "eligible", first_name: "Sibling" });
  state.tables.parent_students.push({ parent_user_id: "parent", student_id: "sibling" });

  let html = renderToStaticMarkup(await dashboard({ school: "eligible", child: "sibling" }));
  assert.match(html, /View school/);
  assert.match(html, /View child/);
  assert.match(html, /<h2[^>]*>Sibling<\/h2>/);
  assert.doesNotMatch(html, />Two</);
  assert.doesNotMatch(html, />Other</);

  html = renderToStaticMarkup(await dashboard({ school: "expired" }));
  assert.match(html, /<h2[^>]*>Two<\/h2>/);
  assert.doesNotMatch(html, />Sibling</);
  await assert.rejects(dashboard({ school: "unlinked" }), /redirect:\/parent\/dashboard$/);
  await assert.rejects(dashboard({ school: "eligible", child: "three" }), /redirect:\/parent\/dashboard\?school=eligible$/);
  state.tables.schools[1].status = "suspended";
  await assert.rejects(dashboard({ school: "expired" }), /redirect:\/parent\/dashboard$/);
});

test("first-login password page preserves only a currently eligible school", async () => {
  const state = fixture();
  activateSecondSchool(state);
  await assert.rejects(dashboard({ school: "expired" }), /redirect:\/parent\/change-password\?school=expired$/);
  const page = await ParentChangePassword({ searchParams: Promise.resolve({ school: "expired" }) });
  assert.equal(page.props.children[2].props.schoolId, "expired");
  state.tables.schools[1].status = "suspended";
  await assert.rejects(
    ParentChangePassword({ searchParams: Promise.resolve({ school: "expired" }) }),
    /redirect:\/parent\/change-password$/,
  );
});

test("parent pages reject unowned and conflicting school or student identifiers", async () => {
  const state = fixture();
  activateSecondSchool(state);
  state.tables.parent_accounts[0].must_change_password = false;
  const valid = renderToStaticMarkup(await dashboard({ schoolId: "eligible", studentId: "one" }));
  assert.match(valid, /<h2[^>]*>One<\/h2>/);
  await assert.rejects(dashboard({ schoolId: "eligible", studentId: "three" }), /redirect:\/parent\/dashboard\?school=eligible$/);
  await assert.rejects(dashboard({ school: "eligible", schoolId: "expired" }), /redirect:\/parent\/dashboard$/);
  const change = (params) => ParentChangePassword({ searchParams: Promise.resolve(params) });
  assert.equal((await change({ schoolId: "eligible", studentId: "one" })).props.children[2].props.schoolId, "eligible");
  await assert.rejects(change({ schoolId: "eligible", studentId: "three" }), /redirect:\/parent\/change-password$/);
  await assert.rejects(change({ school: "eligible", child: "two" }), /redirect:\/parent\/change-password$/);
  await assert.rejects(change({ schoolId: "unlinked" }), /redirect:\/parent\/change-password$/);
  state.tables.schools[0].status = "suspended";
  await assert.rejects(change({ studentId: "one" }), /redirect:\/parent\/change-password$/);
});

test("parent dashboard shows the currently assigned teacher for its linked child's current year", async () => {
  const state = fixture();
  state.tables.parent_accounts[0].must_change_password = false;
  Object.assign(state.tables.students[0], { academic_year_id: "year", class_id: "class", section_id: "section" });
  state.tables.academic_years = [{ id: "year", school_id: "eligible", is_current: true }];
  state.tables.classes = [{ id: "class", school_id: "eligible", name: "Class 1" }];
  state.tables.sections = [{ id: "section", school_id: "eligible", name: "A" }];
  state.tables.staff = [{ id: "teacher", school_id: "eligible", first_name: "Priya", last_name: "Shah", status: "active" }];
  state.tables.class_teacher_assignments = [{
    school_id: "eligible", academic_year_id: "year", class_id: "class", section_id: "section", staff_id: "teacher", unassigned_at: null,
  }];
  assert.match(renderToStaticMarkup(await dashboard()), /Class teacher: Priya Shah/);
  state.tables.class_teacher_assignments[0].unassigned_at = "2027-01-01";
  assert.match(renderToStaticMarkup(await dashboard()), /Class teacher: Not assigned/);
});

test("dashboard shows only published records for the selected linked student and their class", async () => {
  const state = fixture();
  state.tables.parent_accounts[0].must_change_password = false;
  Object.assign(state.tables.students[0], { academic_year_id: "year", class_id: "class", section_id: "section" });
  state.tables.academic_years = [{ id: "year", school_id: "eligible", is_current: true }];
  state.tables.classes = [{ id: "class", school_id: "eligible", name: "Class 1" }];
  state.tables.sections = [{ id: "section", school_id: "eligible", name: "A" }];
  state.tables.class_teacher_assignments = [];
  const common = { school_id: "eligible", academic_year_id: "year", class_id: "class", section_id: "section", record_date: "2027-01-01", body: "" };
  state.tables.plan3_teaching_records = [
    { ...common, id: "own", student_id: "one", kind: "marks", title: "Own marks", published: true, marks_obtained: 8, marks_max: 10 },
    { ...common, id: "draft", student_id: "one", kind: "marks", title: "Draft marks", published: false },
    { ...common, id: "other", student_id: "three", kind: "message", title: "Other child secret", published: true },
    { ...common, id: "homework", student_id: null, kind: "homework", title: "Class homework", published: true },
    { ...common, id: "other-section", section_id: "other", student_id: null, kind: "homework", title: "Other section homework", published: true },
    { ...common, id: "plan", student_id: null, kind: "lesson_plan", title: "Private lesson plan", published: true },
  ];
  state.tables.plan3_publications = [
    { id: "circular", school_id: "eligible", student_id: null, kind: "circular", title: "School circular", published: true, record_date: "2027-01-01" },
    { id: "own-progress", school_id: "eligible", student_id: "one", kind: "progress", title: "Own progress", published: true, record_date: "2027-01-01" },
    { id: "other-fee", school_id: "eligible", student_id: "three", kind: "fee_reminder", title: "Other fee secret", published: true, record_date: "2027-01-01" },
    { id: "draft-event", school_id: "eligible", student_id: null, kind: "event", title: "Draft event", published: false, record_date: "2027-01-01" },
    { id: "other-school", school_id: "expired", student_id: null, kind: "circular", title: "Other school circular", published: true, record_date: "2027-01-01" },
  ];
  const html = renderToStaticMarkup(await dashboard({ child: "one" }));
  for (const visible of ["Own marks", "Class homework", "School circular", "Own progress", "8/10"]) assert.match(html, new RegExp(visible));
  for (const hidden of ["Draft marks", "Other child secret", "Other section homework", "Private lesson plan", "Other fee secret", "Draft event", "Other school circular"]) {
    assert.doesNotMatch(html, new RegExp(hidden));
  }
  const response = await getParentFeed(new Request("https://example.test/api/parent/feed?schoolId=eligible&studentId=one"));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const feed = await response.json();
  assert.deepEqual(feed.entries.map((item) => item.title).sort(), ["Class homework", "Own marks", "Own progress", "School circular"]);
  assert.ok(feed.entries.every((item) => !("author_id" in item)));
});

test("parent feed rejects password changes pending, unlinked students, and non-Plan 3 schools", async () => {
  const state = fixture();
  const request = (schoolId, studentId) => new Request(`https://example.test/api/parent/feed?schoolId=${schoolId}&studentId=${studentId}`);
  assert.equal((await getParentFeed(request("eligible", "one"))).status, 403);
  state.tables.parent_accounts[0].must_change_password = false;
  assert.equal((await getParentFeed(request("eligible", "three"))).status, 403);
  assert.equal((await getParentFeed(request("expired", "two"))).status, 403);
  for (const modules of [["fees"], ["payroll"], ["fees", "payroll"]]) {
    state.tables.schools[0].enabled_modules = modules;
    assert.equal((await getParentFeed(request("eligible", "one"))).status, 401);
  }
  state.signedIn = false;
  assert.equal((await getParentFeed(request("eligible", "one"))).status, 401);
});

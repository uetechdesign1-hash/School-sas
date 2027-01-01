import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const mockSupabase = `data:text/javascript,${encodeURIComponent(
  "export const createClient = () => globalThis.directorCreateClients.shift();",
)}`;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@supabase/supabase-js") return { url: mockSupabase, shortCircuit: true };
    if (specifier.startsWith("@/")) {
      return { url: new URL(`../src/${specifier.slice(2)}.ts`, import.meta.url).href, shortCircuit: true };
    }
    if (specifier === "next/server") return nextResolve("next/server.js", context);
    return nextResolve(specifier, context);
  },
});

const { POST } = await import("../src/app/api/director-groups/route.ts");
const valid = {
  name: "School Group",
  directorName: "Director",
  email: "DIRECTOR@example.test",
  phone: "+91 98765 43210",
  password: "example-password",
};

function setup(role = "super_admin") {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://school.test";
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "test-public-key";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
  const calls = { authCreates: [], profiles: [], groups: [] };
  const authClient = {
    auth: { getUser: async () => ({ data: { user: { id: "actor" } }, error: null }) },
    from() {
      const query = {
        select() { return query; },
        eq() { return query; },
        maybeSingle: async () => ({ data: { platform_role: role, is_active: true }, error: null }),
      };
      return query;
    },
  };
  const admin = {
    auth: { admin: { createUser: async (value) => {
      calls.authCreates.push(value);
      return { data: { user: { id: "director-1" } }, error: null };
    } } },
    from(table) {
      const query = {
        async upsert(value) { calls.profiles.push(value); return { error: null }; },
        insert(value) { calls.groups.push(value); return query; },
        select() { return query; },
        async single() { return { data: { id: "group-1" }, error: null }; },
      };
      assert.ok(["user_profiles", "director_groups"].includes(table));
      return query;
    },
  };
  globalThis.directorCreateClients = [authClient, {}, admin];
  return calls;
}

function request(body) {
  return new Request("https://school.test/api/director-groups", {
    method: "POST",
    headers: { authorization: "Bearer token", "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("Director creation saves the chosen password in Auth and mobile in the profile", async () => {
  const calls = setup();
  const response = await POST(request(valid));
  assert.equal(response.status, 201);
  assert.equal(calls.authCreates[0].password, valid.password);
  assert.equal(calls.authCreates[0].email, "director@example.test");
  assert.equal(calls.profiles[0].phone, valid.phone);
  assert.equal(calls.profiles[0].platform_role, "school_director");
  assert.equal("password" in calls.profiles[0], false);
  assert.equal(JSON.stringify(await response.json()).includes(valid.password), false);
  assert.equal(calls.groups[0].director_user_id, "director-1");
});

test("invalid passwords and mobile numbers do not create an account", async () => {
  for (const body of [{ ...valid, password: "short" }, { ...valid, phone: "abc" }, { ...valid, phone: "" }]) {
    const calls = setup();
    assert.equal((await POST(request(body))).status, 400);
    assert.deepEqual(calls.authCreates, []);
  }
});

test("non-admin users cannot create Director accounts", async () => {
  const calls = setup("sales_rep");
  assert.equal((await POST(request(valid))).status, 403);
  assert.deepEqual(calls.authCreates, []);
});

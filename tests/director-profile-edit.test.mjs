import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const mockSupabase = `data:text/javascript,${encodeURIComponent(
  "export const createClient = () => globalThis.directorTestClients.shift();",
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

const { POST } = await import("../src/app/api/super-admin/directors/manage/route.ts");

function setup({ role = "super_admin", group = true, director = true } = {}) {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://school.test";
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "test-public-key";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
  const updates = [];
  const profile = { id: "director-1", full_name: "Director", email: "director@example.test", phone: null };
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
    from(table) {
      const filters = {};
      let update;
      const query = {
        select() { return query; },
        eq(key, value) { filters[key] = value; return query; },
        is(key, value) { filters[key] = value; return query; },
        update(value) { update = value; return query; },
        async maybeSingle() {
          if (table === "director_groups") {
            assert.deepEqual(filters, { director_user_id: "director-1", deleted_at: null });
            return { data: group ? { id: "group-1" } : null, error: null };
          }
          assert.equal(table, "user_profiles");
          assert.deepEqual(filters, { id: "director-1", platform_role: "school_director" });
          if (!director) return { data: null, error: null };
          if (update) updates.push(update);
          return { data: { ...profile, ...update }, error: null };
        },
      };
      return query;
    },
  };
  globalThis.directorTestClients = [authClient, {}, admin];
  return updates;
}

function request(body) {
  return new Request("https://school.test/api/super-admin/directors/manage", {
    method: "POST",
    headers: { authorization: "Bearer token", "content-type": "application/json" },
    body: JSON.stringify({ directorUserId: "director-1", ...body }),
  });
}

test("Super Admin can read and update a Director's name and mobile", async () => {
  let updates = setup();
  let response = await POST(request({ action: "get_profile" }));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).director.full_name, "Director");
  assert.deepEqual(updates, []);

  updates = setup();
  response = await POST(request({ action: "update_profile", fullName: "  New Name  ", phone: " +91 98765 43210 " }));
  assert.equal(response.status, 200);
  assert.deepEqual(updates, [{ full_name: "New Name", phone: "+91 98765 43210" }]);
});

test("invalid inputs and missing or archived Directors cannot be updated", async () => {
  for (const body of [
    { fullName: " ", phone: "" },
    { fullName: "Director", phone: "not a phone" },
  ]) {
    const updates = setup();
    const response = await POST(request({ action: "update_profile", ...body }));
    assert.equal(response.status, 400);
    assert.deepEqual(updates, []);
  }
  for (const options of [{ group: false }, { director: false }]) {
    const updates = setup(options);
    const response = await POST(request({ action: "update_profile", fullName: "Director", phone: "" }));
    assert.equal(response.status, 404);
    assert.deepEqual(updates, []);
  }
});

test("Sales cannot read or change Director profiles through the Super Admin API", async () => {
  const updates = setup({ role: "sales_rep" });
  const response = await POST(request({ action: "update_profile", fullName: "Director", phone: "" }));
  assert.equal(response.status, 403);
  assert.deepEqual(updates, []);
});

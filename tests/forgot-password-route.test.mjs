import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const fake = (source) => `data:text/javascript,${encodeURIComponent(source)}`;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@supabase/supabase-js") return {
      url: fake("export const createClient = (...args) => globalThis.resetRouteTest.createClient(...args);"),
      shortCircuit: true,
    };
    if (specifier === "next/server") return nextResolve("next/server.js", context);
    if (specifier === "@/lib/auth/public-origin") {
      return nextResolve(new URL("../src/lib/auth/public-origin.ts", import.meta.url).href, context);
    }
    return nextResolve(specifier, context);
  },
});
process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.test";
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "test-public-key";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
const { POST } = await import("../src/app/api/auth/forgot-password/route.ts");

test("both recovery paths send the canonical production redirect", async () => {
  const saved = process.env.NODE_ENV;
  const sent = [];
  const staffClient = {
    from: (table) => ({
      select() { return this; },
      eq() { return this; },
      async maybeSingle() {
        return { data: table === "schools" ? { id: "school" } : { user_id: "staff" }, error: null };
      },
    }),
    auth: { admin: { getUserById: async () => ({ data: { user: { email: "staff@example.test" } }, error: null }) } },
  };
  globalThis.resetRouteTest = {
    createClient: (_url, key) => key === "test-service-key" ? staffClient : {
      auth: { resetPasswordForEmail: async (email, options) => {
        sent.push({ email, options });
        return { error: null };
      } },
    },
  };
  try {
    process.env.NODE_ENV = "production";
    for (const body of [
      { email: " STAFF@example.test ", verification_type: "email" },
      { phone: "9876543210", school_code: "S001" },
    ]) {
      const request = new Request("http://localhost:3000/api/auth/forgot-password", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
      });
      assert.equal((await POST(request)).status, 200);
    }
    assert.deepEqual(sent, [
      { email: "staff@example.test", options: { redirectTo: "https://scbcloud.in/auth/update-password" } },
      { email: "staff@example.test", options: { redirectTo: "https://scbcloud.in/auth/update-password" } },
    ]);
  } finally {
    if (saved === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = saved;
  }
});

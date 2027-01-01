import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const mock = `data:text/javascript,${encodeURIComponent(
  "export const createClient = (...args) => globalThis.recoveryTest.createClient(...args);",
)}`;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@supabase/supabase-js") return { url: mock, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});

const { createRecoverySession } = await import("../src/lib/auth/recovery-session.ts");

test("recovery and invitation links create isolated sessions for the emailed user", async () => {
  const calls = [];
  const client = { auth: { setSession: async (tokens) => {
    calls.push(tokens);
    return { data: { session: {} }, error: null };
  } } };
  globalThis.recoveryTest = { createClient: (...args) => { calls.push(args); return client; } };
  for (const type of ["recovery", "invite"]) {
    assert.equal(await createRecoverySession(`#access_token=access&refresh_token=refresh&type=${type}`, "https://example.test", "key"), client);
  }
  assert.deepEqual(calls[0][2].auth, {
    flowType: "implicit", persistSession: false, autoRefreshToken: false, detectSessionInUrl: false,
  });
  assert.deepEqual(calls[1], { access_token: "access", refresh_token: "refresh" });
});

test("invalid or expired links cannot initialize a recovery session", async () => {
  let created = 0;
  globalThis.recoveryTest = { createClient: () => {
    created++;
    return { auth: { setSession: async () => ({ data: { session: null }, error: new Error("expired") }) } };
  } };
  for (const hash of ["", "#access_token=a&refresh_token=b&type=signup", "#access_token=a&type=recovery"]) {
    await assert.rejects(createRecoverySession(hash, "https://example.test", "key"), /invalid or expired/i);
  }
  assert.equal(created, 0);
  await assert.rejects(createRecoverySession("#access_token=a&refresh_token=b&type=recovery", "https://example.test", "key"), /invalid or expired/i);
});

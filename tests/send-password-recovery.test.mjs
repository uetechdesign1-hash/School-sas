import assert from "node:assert/strict";
import test from "node:test";
import { sendPasswordRecoveryEmail } from "../src/lib/auth/send-password-recovery.ts";

test("administrator recovery emails use the server recovery flow", async () => {
  const previous = globalThis.fetch;
  try {
    let request;
    globalThis.fetch = async (...args) => {
      request = args;
      return Response.json({ success: true });
    };
    await sendPasswordRecoveryEmail("staff@example.test");
    assert.equal(request[0], "/api/auth/forgot-password");
    assert.deepEqual(JSON.parse(request[1].body), { email: "staff@example.test", verification_type: "email" });
    globalThis.fetch = async () => Response.json({ fallback: true, message: "Email unavailable." });
    await assert.rejects(sendPasswordRecoveryEmail("staff@example.test"), /Email unavailable/);
  } finally {
    globalThis.fetch = previous;
  }
});

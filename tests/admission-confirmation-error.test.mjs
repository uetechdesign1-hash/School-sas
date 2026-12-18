import assert from "node:assert/strict";
import test from "node:test";
import { admissionErrorMessage } from "../src/app/admission-form/types.ts";

test("admission confirmation displays Supabase database error details", () => {
  assert.equal(
    admissionErrorMessage({
      message: "insert failed",
      details: "admission number already exists",
      hint: "choose a different number",
      code: "23505",
    }, "generic error"),
    "insert failed — admission number already exists — choose a different number — Code: 23505",
  );
});

test("admission confirmation retains fallbacks for unstructured errors", () => {
  assert.equal(admissionErrorMessage(null, "generic error"), "generic error");
  assert.equal(admissionErrorMessage(new Error("network error"), "generic error"), "network error");
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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

test("admission confirmation casts the submitted gender to the student enum", () => {
  const migration = readFileSync(
    new URL("../supabase/migrations/20261218130000_cast_admission_gender_enum.sql", import.meta.url),
    "utf8",
  );
  assert.match(migration, /v_application\.gender::public\.gender_type/);
});

test("admission fee assignment does not depend on the optional structure item column", () => {
  const migration = readFileSync(
    new URL("../supabase/migrations/20261218140000_avoid_optional_fee_structure_item_column.sql", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(migration, /fee_structure_item_id/);
  assert.match(migration, /fee_structure_id = v_structure\.id/);
  assert.match(migration, /fee_category_id = v_item\.fee_category_id/);
});

test("admission confirmation creates enrollment without requiring fee assignment", () => {
  const migration = readFileSync(
    new URL("../supabase/migrations/20261218150000_confirm_admission_without_fee_assignment.sql", import.meta.url),
    "utf8",
  );
  assert.match(migration, /INSERT INTO public\.students/);
  assert.match(migration, /INSERT INTO public\.academic_enrollments/);
  assert.doesNotMatch(migration, /assign_admission_mandatory_fees/);
  assert.match(migration, /v_application\.gender::public\.gender_type/);
});

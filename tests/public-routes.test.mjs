import assert from "node:assert/strict";
import test from "node:test";
import { isPublicPath } from "../src/lib/auth/public-path.ts";

test("public admission application links do not require school login", () => {
  assert.equal(isPublicPath("/admission-form/93cd5d14-6c8c-498d-a966-f7ed99b8246f"), true);
  assert.equal(isPublicPath("/admission-form"), true);
  assert.equal(isPublicPath("/dashboard/admission-form"), false);
  assert.equal(isPublicPath("/admission-form-extra/anything"), false);
});

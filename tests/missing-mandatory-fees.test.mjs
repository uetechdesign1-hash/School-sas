import assert from "node:assert/strict";
import test from "node:test";
import {
  calculateFeeReportRowTotals,
  calculateMissingMandatoryFees,
} from "../src/lib/fees/missing-mandatory-fees.ts";

const structures = [
  { id: "global", academic_year_id: "year", class_id: null, active: true },
  { id: "class-a", academic_year_id: "year", class_id: "a", active: true },
  { id: "inactive", academic_year_id: "year", class_id: "b", active: false },
];

const items = [
  {
    fee_structure_id: "global",
    fee_category_id: "global-fee",
    amount: 500,
    frequency: "monthly",
    mandatory: true,
  },
  {
    fee_structure_id: "class-a",
    fee_category_id: "tuition",
    amount: 12000,
    frequency: "annual",
    mandatory: true,
  },
  {
    fee_structure_id: "class-a",
    fee_category_id: "bus",
    amount: 1000,
    frequency: "monthly",
    mandatory: true,
  },
  {
    fee_structure_id: "class-a",
    fee_category_id: "optional",
    amount: 3000,
    frequency: "annual",
    mandatory: false,
  },
  {
    fee_structure_id: "inactive",
    fee_category_id: "inactive-fee",
    amount: 10000,
    frequency: "annual",
    mandatory: true,
  },
];

test("counts unbilled mandatory fees using the class structure and annual frequency", () => {
  assert.equal(
    calculateMissingMandatoryFees("year", "a", structures, items, new Set()),
    24000,
  );
});

test("does not charge already-assigned categories or optional fees", () => {
  assert.equal(
    calculateMissingMandatoryFees(
      "year",
      "a",
      structures,
      items,
      new Set(["tuition"]),
    ),
    12000,
  );
});

test("uses the global structure only when no class structure exists", () => {
  assert.equal(
    calculateMissingMandatoryFees("year", "c", structures, items, new Set()),
    6000,
  );
  assert.equal(
    calculateMissingMandatoryFees("year", "b", structures, items, new Set()),
    6000,
  );
});

test("active students include missing mandatory fees in pending", () => {
  const missingForPreviouslyEnrolledStudent = calculateMissingMandatoryFees(
    "year",
    "a",
    structures,
    items,
    new Set(["tuition"]),
  );
  const totals = calculateFeeReportRowTotals(
    12000,
    1000,
    2000,
    missingForPreviouslyEnrolledStudent,
    true,
  );

  assert.equal(totals.assigned, 25000);
  assert.equal(totals.pending, 22000);
});

test("discontinued students show zero pending regardless of old bill balance", () => {
  const totals = calculateFeeReportRowTotals(12000, 1000, 2000, 0, false);

  assert.equal(totals.assigned, 13000);
  assert.equal(totals.pending, 0);
});

import assert from "node:assert/strict";
import test from "node:test";
import {
  calculateCarriedForwardAmount,
  isCarryForwardFromEarlierAcademicYear,
  summarizeAcademicYearFeeTotals,
  summarizeStudentFees,
  sumStudentPaymentsForYear,
} from "../src/lib/fees/student-fee-summary.ts";

test("includes carried-forward pending, excludes cancelled bills and inactive students", () => {
  const result = summarizeStudentFees(
    [
      { id: "paid", student_id: "active", status: "unpaid", total_amount: 100, paid_amount: 20, balance_amount: 80 },
      { id: "forward", student_id: "active", status: "carried_forward", total_amount: 50, paid_amount: 0, balance_amount: 50 },
      { id: "cancelled", student_id: "active", status: "cancelled", total_amount: 30, paid_amount: 30, balance_amount: 0 },
      { id: "inactive", student_id: "inactive", status: "unpaid", total_amount: 40, paid_amount: 10, balance_amount: 30 },
    ],
    [
      { bill_id: "paid", amount: 25 },
      { bill_id: "cancelled", amount: 30 },
    ],
    new Set(["active"]),
  );

  assert.equal(result.assigned, 190);
  assert.equal(result.collected, 35);
  assert.equal(result.pending, 125);
  assert.deepEqual(result.billIds, new Set(["paid", "forward", "inactive"]));
  assert.equal(result.outstandingByBillId.get("paid"), 75);
  assert.equal(result.pendingByStudent.get("active"), 125);
  assert.equal(result.pendingByStudent.get("inactive") || 0, 0);
});

test("reconciles pending fee from receipts when the stored bill balance is stale", () => {
  const result = summarizeStudentFees(
    [
      {
        id: "last-year-bill",
        student_id: "student",
        total_amount: 13000,
        paid_amount: 4000,
        balance_amount: 0,
      },
    ],
    [{ bill_id: "last-year-bill", amount: 4000 }],
    new Set(["student"]),
  );

  assert.equal(result.assigned, 13000);
  assert.equal(result.collected, 4000);
  assert.equal(result.pending, 9000);
  assert.equal(result.outstandingByBillId.get("last-year-bill"), 9000);
});

test("pending matches gross assigned minus receipts and concessions", () => {
  const grossAssigned = 10000;
  const concession = 1000;
  const result = summarizeStudentFees(
    [
      {
        id: "bill",
        student_id: "student",
        total_amount: grossAssigned - concession,
        paid_amount: 2000,
        balance_amount: 0,
      },
    ],
    [{ bill_id: "bill", amount: 2000 }],
    new Set(["student"]),
  );

  assert.equal(result.pending, grossAssigned - 2000 - concession);
});

test("uses bill paid totals only for bills without receipt records", () => {
  const result = summarizeStudentFees(
    [
      {
        id: "legacy-bill",
        student_id: "student",
        total_amount: 100,
        paid_amount: 20,
        balance_amount: 0,
      },
      {
        id: "receipt-bill",
        student_id: "student",
        total_amount: 50,
        paid_amount: 0,
        balance_amount: 50,
      },
    ],
    [{ bill_id: "receipt-bill", amount: 10 }],
    new Set(["student"]),
  );

  assert.equal(result.assigned, 150);
  assert.equal(result.collected, 30);
  assert.equal(result.pending, 120);
});

test("falls back to bill paid totals when no payment record exists", () => {
  const result = summarizeStudentFees(
    [
      { id: "one", student_id: "a", total_amount: 10.1, paid_amount: 5.1, balance_amount: 5 },
      { id: "two", student_id: "a", total_amount: 10.2, paid_amount: 2.2, balance_amount: 8 },
    ],
    [],
    new Set(["a"]),
  );

  assert.equal(result.collected, 7.3);
  assert.equal(result.pending, 13);
});

test("reconciles carried-forward amount against actual source-bill payments", () => {
  const amount = calculateCarriedForwardAmount(
    [
      {
        source_bill_id: "old-bill",
        target_bill_id: "current-bill",
        amount: 18500,
        status: "applied",
      },
    ],
    [
      {
        id: "old-bill",
        student_id: "student",
        total_amount: 18500,
        paid_amount: 0,
        balance_amount: 18500,
      },
    ],
    [{ bill_id: "old-bill", amount: 1000 }],
    [
      {
        id: "old-fee-line",
        bill_id: "current-bill",
        description: "Tuition Fee - 2025-2026",
        net_amount: 18500,
      },
    ],
  );

  assert.equal(amount, 17500);
});

test("reconciles new-year receipts that are only partly allocated to carried-fee lines", () => {
  const amount = calculateCarriedForwardAmount(
    [
      {
        source_bill_id: "old-bill",
        target_bill_id: "current-bill",
        amount: 18500,
        status: "applied",
      },
    ],
    [
      {
        id: "old-bill",
        student_id: "student",
        total_amount: 18500,
        paid_amount: 0,
        balance_amount: 18500,
      },
    ],
    [{ bill_id: "current-bill", amount: 9000 }],
    [
      {
        id: "old-fee-line",
        bill_id: "current-bill",
        description: "Tuition Fee - 2025-2026",
        net_amount: 18500,
      },
    ],
    [{ fee_bill_item_id: "old-fee-line", amount: 3000 }],
  );

  assert.equal(amount, 9500);
});

test("ignores carry-forwards whose source bill is missing or cancelled", () => {
  const amount = calculateCarriedForwardAmount(
    [
      { source_bill_id: "missing-bill", amount: 5000, status: "pending" },
      { source_bill_id: "cancelled-bill", amount: 3000, status: "pending" },
    ],
    [
      {
        id: "cancelled-bill",
        student_id: "student",
        status: "cancelled",
        total_amount: 3000,
        paid_amount: 0,
        balance_amount: 3000,
      },
    ],
    [],
  );

  assert.equal(amount, 0);
});

test("counts only fee payments for shown students within the selected academic year", () => {
  const amount = sumStudentPaymentsForYear(
    [
      { student_id: "shown", payment_date: "2026-04-01", amount: 500 },
      { student_id: "shown", payment_date: "2027-03-31", amount: 200 },
      { student_id: "shown", payment_date: "2027-04-01", amount: 100 },
      { student_id: "other", payment_date: "2026-05-01", amount: 900 },
      { student_id: "shown", payment_date: null, amount: 300 },
    ],
    new Set(["shown"]),
    { start_date: "2026-04-01", end_date: "2027-03-31" },
  );

  assert.equal(amount, 700);
});

test("counts carry-forward only when its source year is verified as earlier", () => {
  const years = [
    { id: "current", start_date: "2026-04-01" },
    { id: "previous", start_date: "2025-04-01" },
  ];

  assert.equal(
    isCarryForwardFromEarlierAcademicYear("previous", "current", years),
    true,
  );
  assert.equal(
    isCarryForwardFromEarlierAcademicYear("current", "current", years),
    false,
  );
  assert.equal(
    isCarryForwardFromEarlierAcademicYear("unknown", "current", years),
    false,
  );
});

test("keeps old fees pending before assignment and includes them once assigned", () => {
  const beforeAssignment = summarizeAcademicYearFeeTotals({
    assigned: 0,
    expectedFeesWithoutBills: 0,
    concession: 0,
    collected: 0,
    pending: 0,
    oldFee: 1000,
    unappliedOldFee: 1000,
  });
  assert.deepEqual(beforeAssignment, {
    overall: 0,
    collected: 0,
    pending: 1000,
    oldFee: 1000,
    concession: 0,
  });

  const afterAssignment = summarizeAcademicYearFeeTotals({
    assigned: 13000,
    expectedFeesWithoutBills: 0,
    concession: 0,
    collected: 0,
    pending: 13000,
    oldFee: 1000,
    unappliedOldFee: 0,
  });
  assert.deepEqual(afterAssignment, {
    overall: 13000,
    collected: 0,
    pending: 13000,
    oldFee: 1000,
    concession: 0,
  });
});

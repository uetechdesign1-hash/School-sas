import assert from "node:assert/strict";
import test from "node:test";
import {
  buildIncomePostings,
  isStudentFeeIncome,
} from "../src/lib/accounting/income-postings.ts";

test("classifies fee income by account code before its display name", () => {
  assert.equal(
    isStudentFeeIncome({ code: "STUDENT_FEES", name: "Tuition Revenue" }),
    true,
  );
  assert.equal(
    isStudentFeeIncome({ code: "OTHER_INCOME", name: "Late Fee Income" }),
    false,
  );
  assert.equal(
    isStudentFeeIncome({ code: null, name: "Student Fee Collection" }),
    true,
  );
});

test("nets journal income and adds only legacy income not already journaled", () => {
  const postings = buildIncomePostings(
    [
      { id: "fees", name: "Student Fees", account_type: "income" },
      { id: "cash", name: "Cash", account_type: "asset" },
    ],
    [
      { id: "journal", entry_date: "2026-04-04", reference_id: "represented" },
    ],
    [
      { journal_entry_id: "journal", account_id: "fees", debit: 10, credit: 100 },
      { journal_entry_id: "journal", account_id: "cash", debit: 100, credit: 0 },
    ],
    [],
    [
      { id: "represented", transaction_date: "2026-04-04" },
      { id: "legacy", transaction_date: "2026-04-05" },
      { id: "superseded", transaction_date: "2026-04-06" },
    ],
    [
      { transaction_id: "represented", account_id: "fees", debit: 0, credit: 100 },
      { transaction_id: "legacy", account_id: "fees", debit: 5, credit: 45 },
      { transaction_id: "superseded", account_id: "fees", debit: 0, credit: 200 },
    ],
    new Set(["superseded"]),
  );

  assert.deepEqual(
    postings.map(({ date, amount }) => ({ date, amount })),
    [
      { date: "2026-04-04", amount: 90 },
      { date: "2026-04-05", amount: 40 },
    ],
  );
});

test("reports fee receipts once using payment records when their journals are stale", () => {
  const postings = buildIncomePostings(
    [
      { id: "fees", name: "Student Fees", account_type: "income" },
      { id: "cash", name: "Cash", account_type: "asset" },
    ],
    [
      {
        id: "fee-journal",
        entry_date: "2026-04-04",
        reference_id: "payment",
        reference_type: "fee_payment",
        source_table: "fee_payments",
        source_record_id: "payment",
      },
    ],
    [
      { journal_entry_id: "fee-journal", account_id: "fees", debit: 0, credit: 50 },
      { journal_entry_id: "fee-journal", account_id: "cash", debit: 50, credit: 0 },
    ],
    [{ id: "payment", payment_date: "2026-04-05", amount: "75.00" }],
    [],
    [],
    new Set(),
  );

  assert.deepEqual(
    postings.map(({ accountName, entryId, date, amount }) => ({
      accountName,
      entryId,
      date,
      amount,
    })),
    [
      {
        accountName: "Student Fees",
        entryId: "payment",
        date: "2026-04-05",
        amount: 75,
      },
    ],
  );
});

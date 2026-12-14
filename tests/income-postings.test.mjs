import assert from "node:assert/strict";
import test from "node:test";
import { buildIncomePostings } from "../src/lib/accounting/income-postings.ts";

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

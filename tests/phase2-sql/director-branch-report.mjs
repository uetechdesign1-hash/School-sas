import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
await db.exec(`
  CREATE ROLE anon;
  CREATE ROLE authenticated;
  CREATE SCHEMA auth;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
    AS $$ SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  CREATE TABLE public.user_profiles (id uuid PRIMARY KEY, platform_role text, is_active boolean);
  CREATE TABLE public.director_groups (id uuid PRIMARY KEY, director_user_id uuid, deleted_at timestamptz);
  CREATE TABLE public.schools (id uuid PRIMARY KEY, name text, deleted_at timestamptz);
  CREATE TABLE public.director_group_schools (group_id uuid, school_id uuid, branch_name text);
  CREATE TABLE public.academic_years (id uuid PRIMARY KEY, school_id uuid, name text, start_date date, end_date date, is_current boolean);
  CREATE TABLE public.fee_payments (id uuid PRIMARY KEY, school_id uuid, receipt_number text, payment_date date, amount numeric, created_at timestamptz);
  CREATE TABLE public.journal_entries (id uuid PRIMARY KEY, school_id uuid, entry_date date, description text, reference_type text, reference_id uuid, source_table text, source_record_id uuid, created_at timestamptz);
  CREATE TABLE public.journal_lines (journal_entry_id uuid, school_id uuid, account_id uuid, debit numeric, credit numeric);
  CREATE TABLE public.accounts (id uuid PRIMARY KEY, school_id uuid, account_type text);
  CREATE TABLE public.transactions (id uuid PRIMARY KEY, school_id uuid, transaction_number text, transaction_date date, description text, reference_type text, created_at timestamptz);
  CREATE TABLE public.transaction_entries (transaction_id uuid, school_id uuid, account_id uuid, debit numeric, credit numeric);
  CREATE TABLE public.expenses (id uuid PRIMARY KEY, school_id uuid, expense_date date, amount numeric, description text, vendor_name text, created_at timestamptz);
  CREATE TABLE public.vendor_payments (id uuid PRIMARY KEY, school_id uuid, payment_date date, amount numeric, notes text, vendor_id uuid, created_at timestamptz);
  CREATE TABLE public.vendors (id uuid PRIMARY KEY, school_id uuid, name text);
  CREATE TABLE public.legacy_superseded_transactions (transaction_id uuid, school_id uuid);
`);
const existingMigration = await readFile(new URL("../../supabase/migrations/20270101100000_groups_mous_recycle_bin.sql", import.meta.url), "utf8");
const directorAccess = existingMigration.match(/CREATE OR REPLACE FUNCTION public\.director_require_group\(\)[\s\S]*?\n\$\$;/);
assert.ok(directorAccess, "existing Director group access function is present");
await db.exec(directorAccess[0]);
await db.exec(await readFile(new URL("../../supabase/migrations/20270101120000_director_branch_financial_reports.sql", import.meta.url), "utf8"));
const id = (number) => `00000000-0000-0000-0000-${String(number).padStart(12, "0")}`;
const [director, group, school, other, year, otherYear, account, fee, journal, receipt, legacy, excluded, vendor] =
  Array.from({ length: 13 }, (_, index) => id(index + 1));
const asset = id(16);
await db.exec(`
  INSERT INTO user_profiles VALUES ('${director}', 'school_director', true);
  INSERT INTO director_groups VALUES ('${group}', '${director}', null);
  INSERT INTO schools VALUES ('${school}', 'Main School', null), ('${other}', 'Other School', null);
  INSERT INTO director_group_schools VALUES ('${group}', '${school}', 'Main Branch');
  INSERT INTO academic_years VALUES ('${year}', '${school}', '2026-27', '2026-04-01', '2027-03-31', true),
    ('${otherYear}', '${other}', 'Other', '2026-04-01', '2027-03-31', true);
  INSERT INTO accounts VALUES ('${account}', '${school}', 'income'), ('${asset}', '${school}', 'asset');
  INSERT INTO fee_payments VALUES ('${fee}', '${school}', 'F-1', '2027-01-02', 100, now());
  INSERT INTO journal_entries VALUES
    ('${journal}', '${school}', '2027-01-02', 'Fee', 'fee_payment', '${fee}', 'fee_payments', '${fee}', now());
  INSERT INTO journal_lines VALUES ('${journal}', '${school}', '${account}', 0, 100);
  INSERT INTO transactions VALUES
    ('${receipt}', '${school}', 'R-1', '2027-01-02', 'Donation', 'accounting_receipt', now()),
    ('${legacy}', '${school}', 'R-2', '2026-06-02', 'Legacy', 'accounting_receipt', now()),
    ('${excluded}', '${school}', 'R-3', '2026-07-02', 'Superseded', 'accounting_receipt', now());
  INSERT INTO transaction_entries VALUES
    ('${receipt}', '${school}', '${account}', 0, 50), ('${receipt}', '${school}', '${asset}', 50, 0),
    ('${legacy}', '${school}', '${account}', 0, 20), ('${legacy}', '${school}', '${asset}', 20, 0),
    ('${excluded}', '${school}', '${account}', 0, 200), ('${excluded}', '${school}', '${asset}', 200, 0);
  INSERT INTO legacy_superseded_transactions VALUES ('${excluded}', '${school}');
  INSERT INTO expenses VALUES ('${id(14)}', '${school}', '2027-01-02', 30, 'Supplies', null, now());
  INSERT INTO vendors VALUES ('${vendor}', '${school}', 'Vendor A');
  INSERT INTO vendor_payments VALUES ('${id(15)}', '${school}', '2027-01-02', 10, null, '${vendor}', now());
  SELECT set_config('request.jwt.claim.sub', '${director}', false);
  SET ROLE authenticated;
`);

async function report(schoolId, date, yearId = null) {
  return (await db.query("SELECT public.director_branch_financial_report($1, $2, $3) AS result", [schoolId, date, yearId])).rows[0].result;
}

const result = await report(school, "2027-01-02", year);
assert.equal(result.school_name, "Main Branch");
assert.equal(result.receipts.length, 2);
assert.equal(result.receipts.reduce((sum, row) => sum + Number(row.amount), 0), 150);
assert.equal(result.payments.reduce((sum, row) => sum + Number(row.amount), 0), 40);
assert.equal(Number(result.annual_income), 170);
assert.equal(Number(result.annual_expense), 40);
assert.equal((await report(school, "2027-01-03", year)).receipts.length, 0);
await assert.rejects(() => report(other, "2027-01-02"), /not one of your active branches/);
await assert.rejects(() => report(school, "2027-01-02", otherYear), /Academic year not found/);
await db.exec("RESET ROLE");
await db.exec(`UPDATE schools SET deleted_at = now() WHERE id = '${school}'`);
await db.exec("SET ROLE authenticated");
await assert.rejects(() => report(school, "2027-01-02", year), /not one of your active branches/);
await db.exec("RESET ROLE");
await db.exec(`UPDATE schools SET deleted_at = null WHERE id = '${school}'`);
await db.exec(`UPDATE user_profiles SET is_active = false WHERE id = '${director}'`);
await db.exec("SET ROLE authenticated");
await assert.rejects(() => report(school, "2027-01-02", year), /Active School Director access is required/);
await db.exec("RESET ROLE; SET ROLE anon");
await assert.rejects(() => report(school, "2027-01-02", year), /permission denied/);
console.log("Director branch report SQL checks passed");
await db.close();

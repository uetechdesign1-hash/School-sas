import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadDb } from "./load.mjs";

const db = await loadDb();
for (const path of [
  "../../docs/phase-2-step-1-sales-rep-enum.sql",
  "../../docs/phase-2-supabase-sql-editor.sql",
]) await db.exec(readFileSync(new URL(path, import.meta.url), "utf8"));

const admin = "00000000-0000-0000-0000-0000000000a1";
await db.exec(`
  insert into auth.users(id,email) values ('${admin}','admin@co.test');
  insert into public.user_profiles(id,full_name,platform_role) values ('${admin}','Admin','super_admin');
  update public.company_settings set legal_company_name='SCB Test', registered_address='Address', authorized_signatory_name='Signatory' where id;
  select set_config('request.jwt.claim.sub','${admin}',false), set_config('request.jwt.claim.role','authenticated',false);
`);
const sale = {
  school_name: "School", school_code: "OLD1", start_date: "2026-06-01",
  contact_person: "Contact", contact_phone: "123", student_strength: 300, staff_strength: 20,
  plan_code: "both", negotiated_unit_price: 60, discount_amount: 0, term_months: 12,
  billing_frequency: "yearly", payment_terms: "Annual in advance", sales_discussion_confirmed: true,
  idempotency_key: "old-sale", owner: { name: "Owner", email: "old@school.test" },
};
const query = async (sql, params = []) => (await db.query(sql, params)).rows[0];
const old = (await query("select public.create_school_sale($1::jsonb) r", [JSON.stringify(sale)])).r;
assert.equal(old.quote.total_amount, 18000);
await db.exec(readFileSync(new URL("../../supabase/migrations/20270101140000_new_school_annual_tier_pricing.sql", import.meta.url), "utf8"));
await db.exec("SET ROLE anon");
const catalogue = (await query("select public.get_annual_pricing() r")).r;
assert.equal(catalogue.students.length, 8);
assert.deepEqual(catalogue.students.map((tier) => [tier.plan3, tier.all_plans]), [[20000, 40000], [25000, 50000], [30000, 60000], [40000, 80000], [50000, 100000], [65000, 130000], [80000, 160000], [100000, 200000]]);
assert.deepEqual(catalogue.buses.map((tier) => tier.price), [5000, 10000, 18000, 30000]);
await assert.rejects(() => query("select * from public.annual_student_price_tiers()"), /permission denied/);
await db.exec("RESET ROLE; SET ROLE authenticated");
await assert.rejects(() => query("select public.create_school_sale_before_annual_tiers($1::jsonb)", [JSON.stringify(sale)]), /permission denied/);
const tiers = [
  [1, 200, 20000, 15000, 30000], [201, 300, 25000, 18000, 38000],
  [301, 400, 30000, 22000, 47000], [401, 700, 40000, 28000, 63000],
  [701, 1000, 50000, 35000, 80000], [1001, 1500, 65000, 45000, 105000],
  [1501, 2000, 80000, 55000, 130000], [2001, 3000, 100000, 70000, 165000],
];
for (const [low, high, ...prices] of tiers) {
  for (const count of [low, high]) {
    for (const [index, code] of ["plan1", "plan2", "both"].entries()) {
      const { r } = await query("select public.quote_subscription($1,$2) r", [code, count]);
      assert.equal(r.total_amount, prices[index], `${code} ${count}`);
      assert.equal(r.pricing_unit, "per_school_year");
    }
  }
}
await assert.rejects(() => query("select public.quote_subscription('plan1',3001)"), /custom annual quotation/i);
assert.equal((await query("select public.quote_subscription('plan1',3001,123456,1000,24) r")).r.total_amount, 245912);
await assert.rejects(() => query("select public.create_school_sale($1::jsonb)", [JSON.stringify(sale)]), /refresh/);
const newSale = { ...sale, school_code: "NEW1", idempotency_key: "new-sale", owner: { name: "Owner", email: "new@school.test" }, pricing_basis: "student_tier_annual", negotiated_unit_price: 38000 };
const created = (await query("select public.create_school_sale($1::jsonb) r", [JSON.stringify(newSale)])).r;
assert.equal(created.quote.total_amount, 38000);
const subscription = await query("select pricing_unit, amount::numeric, payment_terms from public.school_subscriptions where id=$1", [created.subscription_id]);
assert.equal(subscription.pricing_unit, "per_school_year");
assert.match(subscription.payment_terms, /exclude applicable GST/);
const oldSub = await query("select pricing_unit, amount::numeric from public.school_subscriptions where id=$1", [old.subscription_id]);
assert.equal(oldSub.pricing_unit, "per_student");
assert.equal(Number(oldSub.amount), 18000);
const initial = await query("select public.generate_initial_mou($1) r", [created.school_id]);
assert.equal(initial.r.total_amount, 38000);
const mou = await query("select snapshot from public.school_mous where id=$1", [initial.r.mou_id]);
assert.match(mou.snapshot.commercial.payment_terms, /exclude applicable GST/);
const confirmation = await query("select public.request_billing_count_confirmation($1, 701) r", [created.school_id]);
assert.equal(confirmation.r.revised_amount, 38000);
console.log("Annual pricing, legacy contracts, MOU and tier boundaries passed.");
await db.close();

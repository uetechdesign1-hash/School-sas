-- Repair and maintain Other Income accounting across the legacy transaction
-- rows and the canonical journal used by Cash Book and Bank Book.
-- Legacy transaction rows remain for compatibility, but a transaction that
-- already has a canonical journal must only be presented from that journal.

create or replace function public.sync_accounting_receipt_journal_metadata()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
begin
  if new.reference_type is distinct from 'accounting_receipt' then
    return new;
  end if;

  if auth.uid() is not null and not exists (
    select 1
    from public.school_users su
    where su.school_id = new.school_id
      and su.user_id = auth.uid()
      and su.is_active
  ) then
    raise exception 'Not an active member of this school.' using errcode = '42501';
  end if;

  update public.journal_entries je
  set entry_date = new.transaction_date,
      description = new.description,
      updated_at = now()
  where je.school_id = new.school_id
    and je.reference_type = 'accounting_receipt'
    and (je.reference_id::text = new.id::text or je.source_record_id = new.id);

  return new;
end;
$function$;

create or replace function public.sync_accounting_receipt_journal_lines()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_transaction_id uuid;
  v_school_id uuid;
begin
  if tg_op = 'DELETE' then
    v_transaction_id := old.transaction_id;
    v_school_id := old.school_id;
  else
    v_transaction_id := new.transaction_id;
    v_school_id := new.school_id;
  end if;

  if auth.uid() is not null and not exists (
    select 1
    from public.school_users su
    where su.school_id = v_school_id
      and su.user_id = auth.uid()
      and su.is_active
  ) then
    raise exception 'Not an active member of this school.' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.transactions t
    where t.id = v_transaction_id
      and t.school_id = v_school_id
      and t.reference_type = 'accounting_receipt'
  ) then
    return coalesce(new, old);
  end if;

  -- Replace each linked canonical journal's lines from the complete legacy
  -- transaction entry set. This also repairs older journals left stale by edits.
  delete from public.journal_lines jl
  using public.journal_entries je
  where jl.journal_entry_id = je.id
    and jl.school_id = v_school_id
    and je.school_id = v_school_id
    and je.reference_type = 'accounting_receipt'
    and (je.reference_id::text = v_transaction_id::text
      or je.source_record_id = v_transaction_id);

  insert into public.journal_lines (
    school_id, fiscal_year_id, journal_entry_id, account_id,
    debit, credit, description
  )
  select
    te.school_id,
    je.fiscal_year_id,
    je.id,
    te.account_id,
    coalesce(te.debit, 0),
    coalesce(te.credit, 0),
    coalesce(te.description, t.description)
  from public.transactions t
  join public.journal_entries je
    on je.school_id = t.school_id
   and je.reference_type = 'accounting_receipt'
   and (je.reference_id::text = t.id::text or je.source_record_id = t.id)
  join public.transaction_entries te
    on te.school_id = t.school_id
   and te.transaction_id = t.id
  where t.id = v_transaction_id
    and t.school_id = v_school_id;

  return coalesce(new, old);
end;
$function$;

drop trigger if exists sync_accounting_receipt_journal_metadata on public.transactions;
create trigger sync_accounting_receipt_journal_metadata
after update of transaction_date, description, reference_type
on public.transactions
for each row
execute function public.sync_accounting_receipt_journal_metadata();

drop trigger if exists sync_accounting_receipt_journal_lines on public.transaction_entries;
create trigger sync_accounting_receipt_journal_lines
after insert or update or delete
on public.transaction_entries
for each row
execute function public.sync_accounting_receipt_journal_lines();

-- Backfill canonical Other Income journals from their current legacy source
-- rows so historical edits (e.g. 15,500 changed to 15,000) display correctly.
update public.journal_entries je
set entry_date = t.transaction_date,
    description = t.description,
    updated_at = now()
from public.transactions t
where je.school_id = t.school_id
  and je.reference_type = 'accounting_receipt'
  and (je.reference_id::text = t.id::text or je.source_record_id = t.id)
  and t.reference_type = 'accounting_receipt';

delete from public.journal_lines jl
using public.journal_entries je, public.transactions t
where jl.journal_entry_id = je.id
  and jl.school_id = je.school_id
  and je.school_id = t.school_id
  and je.reference_type = 'accounting_receipt'
  and (je.reference_id::text = t.id::text or je.source_record_id = t.id)
  and t.reference_type = 'accounting_receipt';

insert into public.journal_lines (
  school_id, fiscal_year_id, journal_entry_id, account_id,
  debit, credit, description
)
select
  t.school_id,
  je.fiscal_year_id,
  je.id,
  te.account_id,
  coalesce(te.debit, 0),
  coalesce(te.credit, 0),
  coalesce(te.description, t.description)
from public.transactions t
join public.journal_entries je
  on je.school_id = t.school_id
 and je.reference_type = 'accounting_receipt'
 and (je.reference_id::text = t.id::text or je.source_record_id = t.id)
join public.transaction_entries te
  on te.school_id = t.school_id
 and te.transaction_id = t.id
where t.reference_type = 'accounting_receipt';

-- Keep the view shape/grants intact, but never show a legacy transaction if
-- any canonical journal already represents it. Previously the OR predicate
-- allowed all non-manual transactions through, producing a second book row.
create or replace view public.cash_book as
select
  je.id as journal_entry_id, je.school_id, je.id as entry_id, je.entry_date,
  je.entry_type, je.reference_type, je.reference_id, je.description as entry_description,
  jl.id as journal_line_id, a.id as account_id, a.code as account_code,
  a.name as account_name, jl.debit::numeric as debit, jl.credit::numeric as credit,
  jl.debit::numeric as cash_in, jl.credit::numeric as cash_out,
  null::numeric as bank_in, null::numeric as bank_out, jl.description as line_description,
  jl.created_at, vp.id as vendor_payment_id,
  coalesce(bp.bill_number, rb.bill_number) as vendor_bill_number,
  vp.reference_number as vendor_payment_ref, v.name as vendor_name, v.id as vendor_id,
  pr.id as purchase_return_id, pr.return_number as purchase_return_number
from public.journal_entries je
join public.journal_lines jl on jl.journal_entry_id = je.id and jl.school_id = je.school_id
join public.accounts a on a.id = jl.account_id and a.school_id = je.school_id
left join public.vendor_payments vp on vp.id = je.reference_id and vp.school_id = je.school_id and je.reference_type = 'vendor_payment'
left join public.purchase_returns pr on pr.id = je.reference_id and pr.school_id = je.school_id and je.reference_type = 'purchase_return_refund'
left join public.purchase_bills rb on rb.id = pr.bill_id and rb.school_id = pr.school_id
left join lateral (
  select pb.bill_number
  from public.bill_payment_allocations al
  join public.purchase_bills pb on pb.id = al.bill_id and pb.school_id = al.school_id
  where al.payment_id = vp.id and al.school_id = vp.school_id
  order by pb.bill_date, pb.created_at limit 1
) bp on true
left join public.vendors v on v.school_id = je.school_id and v.id = coalesce(vp.vendor_id, pr.vendor_id)
where a.account_type = 'cash' and a.is_active = true
union all
select
  t.id, t.school_id, t.id, t.transaction_date, t.transaction_type::text,
  t.reference_type, t.reference_id, t.description, te.id, a.id, a.code, a.name,
  te.debit::numeric, te.credit::numeric, te.debit::numeric, te.credit::numeric,
  null::numeric, null::numeric, te.description, te.created_at, null::uuid,
  null::text, null::text, null::text, null::uuid, null::uuid, null::text
from public.transactions t
join public.transaction_entries te on te.transaction_id = t.id and te.school_id = t.school_id
join public.accounts a on a.id = te.account_id and a.school_id = t.school_id
where a.account_type = 'cash' and a.is_active = true
  and not exists (
    select 1 from public.journal_entries linked
    where linked.school_id = t.school_id
      and (linked.source_record_id = t.id or linked.reference_id::text = t.id::text)
  );

create or replace view public.bank_book as
select
  je.id as journal_entry_id, je.school_id, je.id as entry_id, je.entry_date,
  je.entry_type, je.reference_type, je.reference_id, je.description as entry_description,
  jl.id as journal_line_id, a.id as account_id, a.code as account_code,
  a.name as account_name, jl.debit::numeric as debit, jl.credit::numeric as credit,
  null::numeric as cash_in, null::numeric as cash_out,
  jl.debit::numeric as bank_in, jl.credit::numeric as bank_out, jl.description as line_description,
  jl.created_at, vp.id as vendor_payment_id,
  coalesce(bp.bill_number, rb.bill_number) as vendor_bill_number,
  vp.reference_number as vendor_payment_ref, v.name as vendor_name, v.id as vendor_id,
  pr.id as purchase_return_id, pr.return_number as purchase_return_number
from public.journal_entries je
join public.journal_lines jl on jl.journal_entry_id = je.id and jl.school_id = je.school_id
join public.accounts a on a.id = jl.account_id and a.school_id = je.school_id
left join public.vendor_payments vp on vp.id = je.reference_id and vp.school_id = je.school_id and je.reference_type = 'vendor_payment'
left join public.purchase_returns pr on pr.id = je.reference_id and pr.school_id = je.school_id and je.reference_type = 'purchase_return_refund'
left join public.purchase_bills rb on rb.id = pr.bill_id and rb.school_id = pr.school_id
left join lateral (
  select pb.bill_number
  from public.bill_payment_allocations al
  join public.purchase_bills pb on pb.id = al.bill_id and pb.school_id = al.school_id
  where al.payment_id = vp.id and al.school_id = vp.school_id
  order by pb.bill_date, pb.created_at limit 1
) bp on true
left join public.vendors v on v.school_id = je.school_id and v.id = coalesce(vp.vendor_id, pr.vendor_id)
where a.account_type = 'bank' and a.is_active = true
union all
select
  t.id, t.school_id, t.id, t.transaction_date, t.transaction_type::text,
  t.reference_type, t.reference_id, t.description, te.id, a.id, a.code, a.name,
  te.debit::numeric, te.credit::numeric, null::numeric, null::numeric,
  te.debit::numeric, te.credit::numeric, te.description, te.created_at, null::uuid,
  null::text, null::text, null::text, null::uuid, null::uuid, null::text
from public.transactions t
join public.transaction_entries te on te.transaction_id = t.id and te.school_id = t.school_id
join public.accounts a on a.id = te.account_id and a.school_id = t.school_id
where a.account_type = 'bank' and a.is_active = true
  and not exists (
    select 1 from public.journal_entries linked
    where linked.school_id = t.school_id
      and (linked.source_record_id = t.id or linked.reference_id::text = t.id::text)
  );

notify pgrst, 'reload schema';

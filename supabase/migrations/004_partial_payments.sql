-- Tution X — Flexible / Partial Fee Payment Support (Non-destructive additive migration)
-- Preserves all existing fee_records, fee_payments, and RLS policies cleanly.

do $$
declare
  c_name text;
begin
  select con.conname into c_name
  from pg_constraint con
  join pg_class rel on rel.oid = con.conrelid
  join pg_namespace nsp on nsp.oid = rel.relnamespace
  where nsp.nspname = 'public'
    and rel.relname = 'fee_records'
    and con.contype = 'c'
    and pg_get_constraintdef(con.oid) ilike '%status%';

  if c_name is not null then
    execute format('alter table public.fee_records drop constraint %I', c_name);
  end if;
end $$;

alter table public.fee_records
  add constraint fee_records_status_check
  check (status in ('pending', 'partially_paid', 'overdue', 'paid', 'refunded'));

alter table public.fee_records
  add column if not exists razorpay_qr_id text,
  add column if not exists qr_close_by bigint;

create index if not exists idx_fee_payments_fee_id on public.fee_payments(fee_id, paid_at desc);

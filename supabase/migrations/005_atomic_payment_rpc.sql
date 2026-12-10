-- Tution X — Atomic PostgreSQL Payment & Refund Settlement RPCs
-- Non-destructive migration adding row-locked transactional settlement
-- so concurrent serverless instances cannot double-settle or overpay fees.

-- Ensure fee_records status constraint supports partially_paid (safe if 004 was already run)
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

create index if not exists idx_fee_payments_fee_id on public.fee_payments(fee_id, paid_at desc);

create or replace function public.settle_fee_payment(
  p_fee_id text,
  p_payment_id text,
  p_amount_paise integer,
  p_method text,
  p_status text,
  p_receipt_number text,
  p_paid_date date,
  p_paid_at timestamptz default now(),
  p_razorpay_order_id text default null,
  p_razorpay_payment_id text default null,
  p_reference text default null,
  p_source text default null,
  p_recorded_by uuid default null,
  p_currency text default 'INR'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_fee public.fee_records%rowtype;
  v_existing_pay public.fee_payments%rowtype;
  v_sum_net_paid integer;
  v_paid_paise integer;
  v_outstanding_paise integer;
  v_new_paid_paise integer;
  v_remaining_paise integer;
  v_next_status text;
  v_now timestamptz := coalesce(p_paid_at, now());
begin
  if p_fee_id is null or btrim(p_fee_id) = '' or p_payment_id is null or btrim(p_payment_id) = '' then
    return jsonb_build_object(
      'ok', false,
      'http_status', 400,
      'code', 'invalid-argument',
      'error', 'Valid fee and payment identifiers are required.'
    );
  end if;

  if upper(coalesce(p_currency, 'INR')) <> 'INR' then
    return jsonb_build_object(
      'ok', false,
      'http_status', 400,
      'code', 'failed-precondition',
      'error', 'Unsupported payment currency.'
    );
  end if;

  if p_status not in ('captured', 'recorded') then
    return jsonb_build_object(
      'ok', false,
      'http_status', 400,
      'code', 'failed-precondition',
      'error', 'Only captured or recorded payments can settle fees.'
    );
  end if;

  if p_amount_paise is null or p_amount_paise < 100 then
    return jsonb_build_object(
      'ok', false,
      'http_status', 400,
      'code', 'invalid-argument',
      'error', 'Payment amount must be at least Rs 1 (100 paise).'
    );
  end if;

  -- Lock parent fee row exclusively so concurrent Vercel instances serialize per fee_id.
  select * into v_fee
  from public.fee_records
  where id = btrim(p_fee_id)
  for update;

  if not found then
    return jsonb_build_object(
      'ok', false,
      'http_status', 404,
      'code', 'not-found',
      'error', 'Fee record not found.'
    );
  end if;

  -- Recompute authoritative paid and remaining balance inside the locked transaction.
  select coalesce(sum(greatest(0, amount_paise - coalesce(refunded_paise, 0))), 0)::integer
  into v_sum_net_paid
  from public.fee_payments
  where fee_id = v_fee.id
    and status in ('captured', 'recorded');

  v_paid_paise := least(v_fee.amount_paise, greatest(coalesce(v_fee.paid_paise, 0), v_sum_net_paid));
  v_outstanding_paise := case
    when v_fee.status in ('paid', 'refunded') then 0
    else greatest(0, v_fee.amount_paise - v_paid_paise)
  end;

  -- Idempotency check AFTER FOR UPDATE lock acquisition.
  select * into v_existing_pay
  from public.fee_payments
  where id = btrim(p_payment_id);

  if found then
    if v_existing_pay.fee_id <> v_fee.id then
      return jsonb_build_object(
        'ok', false,
        'http_status', 409,
        'code', 'already-exists',
        'error', 'Payment ID already belongs to a different fee record.'
      );
    end if;

    return jsonb_build_object(
      'ok', true,
      'already_paid', true,
      'payment_id', v_existing_pay.id,
      'receipt_number', v_existing_pay.receipt_number,
      'student_uid', v_fee.student_uid,
      'title', v_fee.title,
      'amount_paise', v_existing_pay.amount_paise,
      'paid_paise', v_paid_paise,
      'remaining_paise', v_outstanding_paise,
      'fee_status', v_fee.status
    );
  end if;

  if v_fee.status in ('paid', 'refunded') or v_outstanding_paise <= 0 then
    return jsonb_build_object(
      'ok', false,
      'http_status', 409,
      'code', 'already-exists',
      'error', 'This fee record is already settled.'
    );
  end if;

  if p_amount_paise > v_outstanding_paise then
    return jsonb_build_object(
      'ok', false,
      'http_status', 409,
      'code', 'failed-precondition',
      'error', format(
        'Captured amount (Rs %s) exceeds remaining balance (Rs %s).',
        trim(to_char(p_amount_paise::numeric / 100.0, 'FM999999990.##')),
        trim(to_char(v_outstanding_paise::numeric / 100.0, 'FM999999990.##'))
      )
    );
  end if;

  v_new_paid_paise := v_paid_paise + p_amount_paise;
  v_remaining_paise := greatest(0, v_fee.amount_paise - v_new_paid_paise);
  v_next_status := case when v_remaining_paise = 0 then 'paid' else 'partially_paid' end;

  insert into public.fee_payments (
    id, fee_id, student_uid, student_name, class_id, title,
    amount_paise, currency, method, reference,
    razorpay_order_id, razorpay_payment_id, receipt_number,
    status, source, recorded_by, paid_date, paid_at
  ) values (
    btrim(p_payment_id),
    v_fee.id,
    v_fee.student_uid,
    coalesce(v_fee.student_name, ''),
    v_fee.class_id,
    coalesce(v_fee.title, ''),
    p_amount_paise,
    upper(coalesce(p_currency, 'INR')),
    p_method,
    nullif(btrim(coalesce(p_reference, '')), ''),
    p_razorpay_order_id,
    p_razorpay_payment_id,
    p_receipt_number,
    p_status,
    p_source,
    p_recorded_by,
    p_paid_date,
    v_now
  );

  update public.fee_records
  set
    status = v_next_status,
    paid_paise = v_new_paid_paise,
    razorpay_order_id = coalesce(p_razorpay_order_id, razorpay_order_id),
    payment_id = btrim(p_payment_id),
    payment_method = p_method,
    receipt_number = p_receipt_number,
    paid_date = p_paid_date,
    paid_at = v_now
  where id = v_fee.id;

  return jsonb_build_object(
    'ok', true,
    'already_paid', false,
    'payment_id', btrim(p_payment_id),
    'receipt_number', p_receipt_number,
    'student_uid', v_fee.student_uid,
    'title', v_fee.title,
    'amount_paise', p_amount_paise,
    'paid_paise', v_new_paid_paise,
    'remaining_paise', v_remaining_paise,
    'fee_status', v_next_status
  );
end;
$$;

create or replace function public.apply_fee_refund(
  p_refund_id text,
  p_payment_id text,
  p_amount_paise integer default null,
  p_processed_at timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pay public.fee_payments%rowtype;
  v_fee public.fee_records%rowtype;
  v_cur_ref public.fee_refunds%rowtype;
  v_refund_amt integer;
  v_new_pay_ref integer;
  v_pay_ref_status text;
  v_net_paid integer := 0;
  v_total_fee_ref integer;
  v_fee_ref_status text;
  v_fee_status text;
  v_now timestamptz := coalesce(p_processed_at, now());
begin
  if p_refund_id is null or btrim(p_refund_id) = '' or p_payment_id is null or btrim(p_payment_id) = '' then
    return jsonb_build_object('ok', false, 'http_status', 400, 'code', 'invalid-argument', 'error', 'Missing refund identifiers.');
  end if;

  select * into v_pay from public.fee_payments where id = btrim(p_payment_id);
  if not found then
    return jsonb_build_object('ok', false, 'http_status', 404, 'code', 'not-found', 'error', 'Payment not found.');
  end if;

  -- Lock fee_records -> fee_payments in the same order as settle_fee_payment to prevent deadlocks.
  if v_pay.fee_id is not null then
    select * into v_fee from public.fee_records where id = v_pay.fee_id for update;
  end if;

  select * into v_pay from public.fee_payments where id = btrim(p_payment_id) for update;
  select * into v_cur_ref from public.fee_refunds where id = btrim(p_refund_id) for update;

  if found and v_cur_ref.applied_to_totals then
    return jsonb_build_object(
      'ok', true,
      'refund_status', 'processed',
      'already_processed', true,
      'refund_amount_paise', v_cur_ref.amount_paise,
      'student_uid', v_pay.student_uid,
      'title', v_pay.title
    );
  end if;

  v_refund_amt := coalesce(nullif(p_amount_paise, 0), v_pay.amount_paise);
  if v_refund_amt <= 0 then
    return jsonb_build_object('ok', false, 'http_status', 400, 'code', 'invalid-argument', 'error', 'Refund amount must be positive.');
  end if;

  v_new_pay_ref := least(v_pay.amount_paise, coalesce(v_pay.refunded_paise, 0) + v_refund_amt);
  v_pay_ref_status := case when v_new_pay_ref >= v_pay.amount_paise then 'full' else 'partial' end;

  insert into public.fee_refunds (
    id, payment_id, fee_id, student_uid, student_name, class_id,
    amount_paise, status, applied_to_totals, processed_at
  ) values (
    btrim(p_refund_id),
    v_pay.id,
    v_pay.fee_id,
    v_pay.student_uid,
    coalesce(v_pay.student_name, ''),
    v_pay.class_id,
    v_refund_amt,
    'processed',
    true,
    v_now
  )
  on conflict (id) do update set
    amount_paise = excluded.amount_paise,
    status = 'processed',
    applied_to_totals = true,
    processed_at = v_now;

  update public.fee_payments
  set
    refunded_paise = v_new_pay_ref,
    refund_status = v_pay_ref_status,
    latest_refund_id = btrim(p_refund_id)
  where id = v_pay.id;

  if v_pay.fee_id is not null and v_fee.id is not null then
    select coalesce(sum(greatest(0, amount_paise - coalesce(refunded_paise, 0))), 0)::integer
    into v_net_paid
    from public.fee_payments
    where fee_id = v_pay.fee_id
      and status in ('captured', 'recorded');

    v_total_fee_ref := least(v_fee.amount_paise, coalesce(v_fee.refunded_paise, 0) + v_refund_amt);
    v_fee_ref_status := case
      when v_net_paid = 0 and v_pay_ref_status = 'full' then 'full'
      else 'partial'
    end;
    v_fee_status := case
      when v_net_paid = 0 and v_pay_ref_status = 'full' then 'refunded'
      when v_net_paid > 0 and v_net_paid < v_fee.amount_paise then 'partially_paid'
      when v_net_paid >= v_fee.amount_paise then 'paid'
      else v_fee.status
    end;

    update public.fee_records
    set
      paid_paise = v_net_paid,
      refunded_paise = v_total_fee_ref,
      refund_status = v_fee_ref_status,
      status = v_fee_status
    where id = v_pay.fee_id;
  end if;

  return jsonb_build_object(
    'ok', true,
    'refund_status', 'processed',
    'already_processed', false,
    'refund_amount_paise', v_refund_amt,
    'student_uid', v_pay.student_uid,
    'title', v_pay.title,
    'paid_paise', v_net_paid,
    'fee_status', v_fee_status
  );
end;
$$;

revoke all on function public.settle_fee_payment(
  text, text, integer, text, text, text, date, timestamptz, text, text, text, text, uuid, text
) from public, anon, authenticated;

grant execute on function public.settle_fee_payment(
  text, text, integer, text, text, text, date, timestamptz, text, text, text, text, uuid, text
) to service_role;

revoke all on function public.apply_fee_refund(
  text, text, integer, timestamptz
) from public, anon, authenticated;

grant execute on function public.apply_fee_refund(
  text, text, integer, timestamptz
) to service_role;

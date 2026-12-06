-- PROPOSED ONLY. Server-only, sandbox checkout persistence.
-- Caller authorizes the guest against the quote before invoking these functions.
-- No customer-facing RPC or actual Stripe requests are made here.
alter table purehome_private.quote_payment_plans
  add column if not exists version integer not null default 1 check(version between 1 and 1000);

create table if not exists purehome_private.checkout_reservations (
  plan_id uuid not null references purehome_private.quote_payment_plans(id),
  stage text not null check(stage in ('deposit','balance')),
  version integer not null check(version between 1 and 1000),
  idempotency_key text not null unique,
  amount_cents bigint not null check(amount_cents between 100 and 10000000),
  session_id text unique check(session_id ~ '^cs_test_[A-Za-z0-9]+$'),
  created_at timestamptz not null default now(),
  primary key(plan_id,stage,version)
);
alter table purehome_private.checkout_reservations enable row level security;
revoke all on purehome_private.checkout_reservations from public,anon,authenticated,service_role;

-- Owner requests the balance AFTER verified deposit and completion, before
-- the customer opens a checkout session. Replaces the older combined request.
create or replace function purehome_private.mark_balance_due(p_plan_id uuid)
returns void language plpgsql security definer set search_path='' as $$
declare v_plan purehome_private.quote_payment_plans%rowtype;
begin
 select * into v_plan from purehome_private.quote_payment_plans where id=p_plan_id for update;
 if not found then raise exception 'Payment plan not found'; end if;
 if v_plan.state='awaiting_balance' then return; end if;
 if v_plan.state<>'cleaning_completed' or v_plan.cleaning_completed_at is null
    or v_plan.deposit_paid_at is null or v_plan.balance_checkout_session_id is not null then
   raise exception 'Balance cannot be requested before cleaning is completed';
 end if;
 update purehome_private.quote_payment_plans set state='awaiting_balance',updated_at=pg_catalog.now() where id=p_plan_id;
end;
$$;

create or replace function purehome_private.reserve_staged_checkout(
 p_plan_id uuid,p_stage text,p_version integer,p_key text,p_amount_cents bigint
)
returns table(idempotency_key text,session_id text)
language plpgsql security definer set search_path='' as $$
declare
 v_plan purehome_private.quote_payment_plans%rowtype;
 v_res purehome_private.checkout_reservations%rowtype;
 v_amount bigint;
begin
 if p_plan_id is null or p_stage is null or p_stage not in ('deposit','balance')
    or p_version is null or p_version not between 1 and 1000 or p_amount_cents is null
    or p_key is distinct from ('purehome:'||p_plan_id::text||':'||p_stage||':v'||p_version::text) then
   raise exception 'Invalid checkout reservation';
 end if;
 select * into v_plan from purehome_private.quote_payment_plans where id=p_plan_id for update;
 if not found or v_plan.version<>p_version or v_plan.state<>('awaiting_'||p_stage) then
   raise exception 'Payment stage is not due';
 end if;
 v_amount:=case when p_stage='deposit' then v_plan.deposit_cents else v_plan.balance_cents end;
 if p_amount_cents<>v_amount or v_amount<100 then raise exception 'Payment amount mismatch'; end if;
 select * into v_res from purehome_private.checkout_reservations r
 where r.plan_id=p_plan_id and r.stage=p_stage and r.version=p_version;
 if found then
   if v_res.idempotency_key<>p_key or v_res.amount_cents<>p_amount_cents then raise exception 'Reservation mismatch'; end if;
   -- Stop automatic re-creation before the provider idempotency retention window.
   if v_res.session_id is null and v_res.created_at<pg_catalog.now()-interval '20 hours' then
     raise exception 'Checkout requires reconciliation';
   end if;
   return query select v_res.idempotency_key,v_res.session_id;
   return;
 end if;
 if (p_stage='deposit' and v_plan.deposit_checkout_session_id is not null)
    or (p_stage='balance' and v_plan.balance_checkout_session_id is not null) then
   raise exception 'Checkout requires reconciliation';
 end if;
 insert into purehome_private.checkout_reservations(plan_id,stage,version,idempotency_key,amount_cents)
 values(p_plan_id,p_stage,p_version,p_key,p_amount_cents);
 return query select p_key,null::text;
end;
$$;

create or replace function purehome_private.persist_staged_checkout(
 p_plan_id uuid,p_stage text,p_version integer,p_key text,p_session_id text
)
returns boolean language plpgsql security definer set search_path='' as $$
declare
 v_plan purehome_private.quote_payment_plans%rowtype;
 v_res purehome_private.checkout_reservations%rowtype;
begin
 if p_session_id is null or p_session_id !~ '^cs_test_[A-Za-z0-9]+$'
    or p_stage is null or p_stage not in ('deposit','balance') or p_key is null then
   raise exception 'Invalid checkout session';
 end if;
 select * into v_plan from purehome_private.quote_payment_plans where id=p_plan_id for update;
 if not found or v_plan.version is distinct from p_version or v_plan.state<>('awaiting_'||p_stage) then
   raise exception 'Payment stage is not due';
 end if;
 select * into v_res from purehome_private.checkout_reservations r
 where r.plan_id=p_plan_id and r.stage=p_stage and r.version=p_version;
 if not found or v_res.idempotency_key<>p_key then raise exception 'Reservation mismatch'; end if;
 if v_res.session_id is not null and v_res.session_id<>p_session_id then raise exception 'Reservation already has a checkout'; end if;
 if (p_stage='deposit' and v_plan.deposit_checkout_session_id is not null and v_plan.deposit_checkout_session_id<>p_session_id)
    or (p_stage='balance' and v_plan.balance_checkout_session_id is not null and v_plan.balance_checkout_session_id<>p_session_id) then
   raise exception 'Payment plan already has a checkout';
 end if;
 -- The unique reservation session_id prevents reuse in another plan or stage.
 update purehome_private.checkout_reservations r set session_id=p_session_id
 where r.plan_id=p_plan_id and r.stage=p_stage and r.version=p_version;
 if p_stage='deposit' then
   update purehome_private.quote_payment_plans set deposit_checkout_session_id=p_session_id,updated_at=pg_catalog.now() where id=p_plan_id;
 else
   update purehome_private.quote_payment_plans set balance_checkout_session_id=p_session_id,updated_at=pg_catalog.now() where id=p_plan_id;
 end if;
 return true;
end;
$$;

revoke all on function purehome_private.mark_balance_due(uuid) from public,anon,authenticated;
revoke all on function purehome_private.reserve_staged_checkout(uuid,text,integer,text,bigint) from public,anon,authenticated;
revoke all on function purehome_private.persist_staged_checkout(uuid,text,integer,text,text) from public,anon,authenticated;
grant execute on function purehome_private.mark_balance_due(uuid) to service_role;
grant execute on function purehome_private.reserve_staged_checkout(uuid,text,integer,text,bigint) to service_role;
grant execute on function purehome_private.persist_staged_checkout(uuid,text,integer,text,text) to service_role;
-- Retire the older combined request for the server role once reservation support is installed.
revoke execute on function purehome_private.mark_balance_requested(uuid,text) from service_role;

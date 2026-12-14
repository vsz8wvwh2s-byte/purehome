-- PROPOSED isolated staging schema. The owner-authenticated backend must
-- populate offers from trusted quotes, never from a guest-supplied amount.
create table purehome_private.guest_quote_offers (
 quote_id uuid primary key,
 revision integer not null check(revision between 1 and 1000),
 total_cents bigint not null check(total_cents between 334 and 10000000),
 acceptance_hash text not null unique check(acceptance_hash ~ '^[0-9a-f]{64}$'),
 expires_at timestamptz not null,
 accepted_at timestamptz,
 access_hash text unique check(access_hash ~ '^[0-9a-f]{64}$'),
 access_expires_at timestamptz,
 plan_id uuid unique references purehome_private.quote_payment_plans(id),
 check ((accepted_at is null and access_hash is null and access_expires_at is null and plan_id is null)
 or (accepted_at is not null and access_hash is not null and access_expires_at is not null and plan_id is not null))
);
alter table purehome_private.guest_quote_offers enable row level security;
revoke all on purehome_private.guest_quote_offers from public,anon,authenticated,service_role;

-- Authenticated owner action: a newer revision replaces an unaccepted offer;
-- a same-revision reissue may rotate the link but must preserve the amount.
create or replace function purehome_private.issue_guest_offer(
 p_quote_id uuid,p_revision integer,p_total_cents bigint,p_acceptance_hash text
) returns boolean language plpgsql security definer set search_path='' as $$
begin
 if p_quote_id is null or p_revision is null or p_total_cents is null
    or p_acceptance_hash is null then return false; end if;
 insert into purehome_private.guest_quote_offers as q(quote_id,revision,total_cents,acceptance_hash,expires_at)
 values(p_quote_id,p_revision,p_total_cents,p_acceptance_hash,pg_catalog.clock_timestamp()+interval '24 hours')
 on conflict(quote_id) do update set revision=excluded.revision,total_cents=excluded.total_cents,
 acceptance_hash=excluded.acceptance_hash,expires_at=excluded.expires_at
 where q.accepted_at is null and (excluded.revision>q.revision
   or (excluded.revision=q.revision and excluded.total_cents=q.total_cents));
 return found;
end;
$$;

-- One atomic transaction consumes the link, locks the revision and creates
-- exactly one plan at the accepted amount, plus a separate hash-only grant.
create or replace function purehome_private.accept_guest_offer(
 p_acceptance_hash text,p_revision integer,p_total_cents bigint,p_access_hash text
) returns boolean language plpgsql security definer set search_path='' as $$
declare v_offer purehome_private.guest_quote_offers%rowtype; v_plan_id uuid;
begin
 if p_acceptance_hash is null or p_access_hash is null or p_access_hash=p_acceptance_hash
    or p_access_hash !~ '^[0-9a-f]{64}$' or p_revision is null or p_total_cents is null then return false; end if;
 select * into v_offer from purehome_private.guest_quote_offers
 where acceptance_hash=p_acceptance_hash for update;
 if not found or v_offer.accepted_at is not null or v_offer.expires_at<=pg_catalog.clock_timestamp()
    or v_offer.revision<>p_revision or v_offer.total_cents<>p_total_cents then return false; end if;
 insert into purehome_private.quote_payment_plans(quote_request_id,quote_total_cents,version)
 values(v_offer.quote_id,v_offer.total_cents,v_offer.revision) returning id into v_plan_id;
 update purehome_private.guest_quote_offers set accepted_at=pg_catalog.clock_timestamp(),
 access_hash=p_access_hash,access_expires_at=pg_catalog.clock_timestamp()+interval '30 days',plan_id=v_plan_id
 where quote_id=v_offer.quote_id;
 return true;
end;
$$;

-- Only a minimal payment summary is returned; no customer details or tokens.
create or replace function purehome_private.guest_payment_plan(p_access_hash text)
returns table(plan_id uuid,version integer,quote_total_cents bigint,state text)
language sql security definer set search_path='' as $$
 select p.id,p.version,p.quote_total_cents,p.state
 from purehome_private.guest_quote_offers g join purehome_private.quote_payment_plans p on p.id=g.plan_id
 where g.access_hash=p_access_hash and g.accepted_at is not null and g.access_expires_at>pg_catalog.clock_timestamp()
$$;

-- Enforce access at reservation time, not only when the plan was first read.
create or replace function purehome_private.reserve_guest_checkout(
 p_access_hash text,p_plan_id uuid,p_stage text,p_version integer,p_key text,p_amount_cents bigint
) returns table(idempotency_key text,session_id text)
language plpgsql security definer set search_path='' as $$
begin
 perform 1 from purehome_private.guest_quote_offers where access_hash=p_access_hash
   and plan_id=p_plan_id and accepted_at is not null and access_expires_at>pg_catalog.clock_timestamp() for update;
 if not found then raise exception 'Guest access unavailable'; end if;
 return query select r.idempotency_key,r.session_id from purehome_private.reserve_staged_checkout(
 p_plan_id,p_stage,p_version,p_key,p_amount_cents) r;
end;
$$;

revoke all on function purehome_private.issue_guest_offer(uuid,integer,bigint,text) from public,anon,authenticated;
revoke all on function purehome_private.accept_guest_offer(text,integer,bigint,text) from public,anon,authenticated;
revoke all on function purehome_private.guest_payment_plan(text) from public,anon,authenticated;
revoke all on function purehome_private.reserve_guest_checkout(text,uuid,text,integer,text,bigint) from public,anon,authenticated;
grant execute on function purehome_private.issue_guest_offer(uuid,integer,bigint,text) to service_role;
grant execute on function purehome_private.accept_guest_offer(text,integer,bigint,text) to service_role;
grant execute on function purehome_private.guest_payment_plan(text) to service_role;
grant execute on function purehome_private.reserve_guest_checkout(text,uuid,text,integer,text,bigint) to service_role;

-- Viewing the offer does not consume its acceptance link.
create or replace function purehome_private.preview_guest_offer(p_acceptance_hash text)
returns table(revision integer,total_cents bigint)
language sql security definer set search_path='' as $$
 select g.revision,g.total_cents from purehome_private.guest_quote_offers g
 where g.acceptance_hash=p_acceptance_hash and g.accepted_at is null
 and g.expires_at>pg_catalog.clock_timestamp()
$$;
revoke all on function purehome_private.preview_guest_offer(text) from public,anon,authenticated;
grant execute on function purehome_private.preview_guest_offer(text) to service_role;

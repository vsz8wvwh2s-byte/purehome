-- PROPOSED: for an isolated staging project ONLY.
-- auth.sessions is Supabase-managed; never create or modify it in hosted DBs.
-- The CI-only fixture provides a minimal mock of that table.
-- Admin provisioning is deliberately separate from the application runtime.
-- Dedicated NOLOGIN group role, granted only to an isolated backend DB login
-- that has no service_role membership or other application privileges.
create role purehome_staged_owner_api nologin noinherit nobypassrls;
grant usage on schema purehome_private to purehome_staged_owner_api;
create table purehome_private.staging_owner_accounts (
 owner_id uuid primary key,
 active boolean not null default true
);
create table purehome_private.staging_owner_quote_grants (
 quote_id uuid primary key,
 owner_id uuid not null references purehome_private.staging_owner_accounts(owner_id) on delete cascade
);
create index staging_owner_quote_grants_owner_idx on purehome_private.staging_owner_quote_grants(owner_id);
alter table purehome_private.staging_owner_accounts enable row level security;
alter table purehome_private.staging_owner_quote_grants enable row level security;
revoke all on purehome_private.staging_owner_accounts,purehome_private.staging_owner_quote_grants from public,anon,authenticated,service_role,purehome_staged_owner_api;

-- The verified owner and session identifiers come only from the trusted server.
-- Lock all authorization rows in the same transaction as the quote operation.
-- A revocation/sign-out that commits first therefore blocks the mutation.
create or replace function purehome_private.require_staged_owner(
 p_owner_id uuid,p_session_id uuid,p_quote_id uuid
) returns void language plpgsql security definer set search_path='' as $$
begin
 perform 1 from purehome_private.staging_owner_accounts a
 join purehome_private.staging_owner_quote_grants g on g.owner_id=a.owner_id
 join auth.sessions s on s.user_id=a.owner_id
 where a.active and a.owner_id=p_owner_id and g.quote_id=p_quote_id
 and s.id=p_session_id and (s.not_after is null or s.not_after>pg_catalog.clock_timestamp())
 for share of a,g,s;
 if not found then raise exception 'Owner quote unavailable'; end if;
end;
$$;

create or replace function purehome_private.authorized_owner_summary(
 p_owner_id uuid,p_session_id uuid,p_quote_id uuid
) returns table(quote_id uuid,revision integer,total_cents bigint,state text)
language plpgsql security definer set search_path='' as $$
begin
 perform purehome_private.require_staged_owner(p_owner_id,p_session_id,p_quote_id);
 return query select * from purehome_private.owner_offer_summary(p_quote_id);
end;
$$;

create or replace function purehome_private.authorized_owner_issue(
 p_owner_id uuid,p_session_id uuid,p_quote_id uuid,p_revision integer,p_total_cents bigint,p_token_hash text
) returns boolean language plpgsql security definer set search_path='' as $$
begin
 perform purehome_private.require_staged_owner(p_owner_id,p_session_id,p_quote_id);
 return purehome_private.issue_guest_offer(p_quote_id,p_revision,p_total_cents,p_token_hash);
end;
$$;

create or replace function purehome_private.authorized_owner_transition(
 p_owner_id uuid,p_session_id uuid,p_quote_id uuid,p_action text
) returns table(quote_id uuid,revision integer,total_cents bigint,state text)
language plpgsql security definer set search_path='' as $$
begin
 perform purehome_private.require_staged_owner(p_owner_id,p_session_id,p_quote_id);
 perform purehome_private.owner_transition_offer(p_quote_id,p_action);
 return query select * from purehome_private.owner_offer_summary(p_quote_id);
end;
$$;

revoke all on function purehome_private.require_staged_owner(uuid,uuid,uuid) from public,anon,authenticated,service_role,purehome_staged_owner_api;
revoke all on function purehome_private.authorized_owner_summary(uuid,uuid,uuid) from public,anon,authenticated,service_role;
revoke all on function purehome_private.authorized_owner_issue(uuid,uuid,uuid,integer,bigint,text) from public,anon,authenticated,service_role;
revoke all on function purehome_private.authorized_owner_transition(uuid,uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function purehome_private.authorized_owner_summary(uuid,uuid,uuid) to purehome_staged_owner_api;
grant execute on function purehome_private.authorized_owner_issue(uuid,uuid,uuid,integer,bigint,text) to purehome_staged_owner_api;
grant execute on function purehome_private.authorized_owner_transition(uuid,uuid,uuid,text) to purehome_staged_owner_api;

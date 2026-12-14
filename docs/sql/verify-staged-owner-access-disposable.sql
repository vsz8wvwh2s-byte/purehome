-- CI fixture only: verifies authorization + the payment state machine under
-- separate owner API and service role grants, with synthetic identities and no Stripe.
begin;
insert into purehome_private.staging_owner_accounts(owner_id)
 values ('11111111-1111-4111-8111-111111111111'),('22222222-2222-4222-8222-222222222222');
insert into purehome_private.staging_owner_quote_grants(quote_id,owner_id)
 values ('33333333-3333-4333-8333-333333333333','11111111-1111-4111-8111-111111111111');
insert into auth.sessions(id,user_id,not_after) values
 ('44444444-4444-4444-8444-444444444444','11111111-1111-4111-8111-111111111111',null),
 ('55555555-5555-4555-8555-555555555555','22222222-2222-4222-8222-222222222222',null),
 ('66666666-6666-4666-8666-666666666666','11111111-1111-4111-8111-111111111111',now()-interval '1 day');

do $$
begin
 if has_table_privilege('anon','purehome_private.staging_owner_accounts','SELECT')
 or has_table_privilege('authenticated','purehome_private.staging_owner_quote_grants','INSERT')
 or has_table_privilege('service_role','purehome_private.staging_owner_quote_grants','INSERT')
 or has_function_privilege('anon','purehome_private.authorized_owner_issue(uuid,uuid,uuid,integer,bigint,text)','EXECUTE')
 or has_function_privilege('authenticated','purehome_private.authorized_owner_transition(uuid,uuid,uuid,text)','EXECUTE')
 or has_function_privilege('purehome_staged_owner_api','purehome_private.require_staged_owner(uuid,uuid,uuid)','EXECUTE')
 or has_function_privilege('purehome_staged_owner_api','purehome_private.issue_guest_offer(uuid,integer,bigint,text)','EXECUTE')
 or has_function_privilege('purehome_staged_owner_api','purehome_private.apply_verified_checkout_event(text,text,text,bigint,text)','EXECUTE')
 or has_table_privilege('purehome_staged_owner_api','purehome_private.staging_owner_quote_grants','SELECT')
 or has_function_privilege('service_role','purehome_private.authorized_owner_issue(uuid,uuid,uuid,integer,bigint,text)','EXECUTE')
 then raise exception 'Owner access exposed'; end if;
end $$;

set local role purehome_staged_owner_api;
do $$
declare
 o uuid:='11111111-1111-4111-8111-111111111111';
 other_owner uuid:='22222222-2222-4222-8222-222222222222';
 q uuid:='33333333-3333-4333-8333-333333333333';
 s uuid:='44444444-4444-4444-8444-444444444444';
 other_session uuid:='55555555-5555-4555-8555-555555555555';
 expired_session uuid:='66666666-6666-4666-8666-666666666666';
 v_summary record;
begin
 begin
  perform purehome_private.authorized_owner_issue(o,s,gen_random_uuid(),1,25000,repeat('1',64));
  raise exception 'Unregistered quote permitted';
 exception when others then if sqlerrm<>'Owner quote unavailable' then raise; end if; end;
 begin
  perform purehome_private.authorized_owner_issue(other_owner,other_session,q,1,25000,repeat('1',64));
  raise exception 'Cross-owner quote permitted';
 exception when others then if sqlerrm<>'Owner quote unavailable' then raise; end if; end;
 begin
  perform purehome_private.authorized_owner_issue(o,other_session,q,1,25000,repeat('1',64));
  raise exception 'Cross-owner session permitted';
 exception when others then if sqlerrm<>'Owner quote unavailable' then raise; end if; end;
 begin
  perform purehome_private.authorized_owner_issue(o,expired_session,q,1,25000,repeat('1',64));
  raise exception 'Expired session permitted';
 exception when others then if sqlerrm<>'Owner quote unavailable' then raise; end if; end;
 if not purehome_private.authorized_owner_issue(o,s,q,1,25000,repeat('1',64)) then raise exception 'Authorized issue failed'; end if;
 select * into v_summary from purehome_private.authorized_owner_summary(o,s,q);
 if v_summary.state is distinct from 'quoted' or v_summary.total_cents is distinct from 25000 then raise exception 'Owner summary incorrect'; end if;
end $$;
reset role;
set local role service_role;
do $$
begin
 if not purehome_private.accept_guest_offer(repeat('1',64),1,25000,repeat('2',64)) then raise exception 'Guest accept failed'; end if;
end $$;
reset role;
set local role purehome_staged_owner_api;
do $$
declare
 o uuid:='11111111-1111-4111-8111-111111111111';
 q uuid:='33333333-3333-4333-8333-333333333333';
 s uuid:='44444444-4444-4444-8444-444444444444';
begin
 begin
  perform purehome_private.authorized_owner_transition(o,s,q,'complete');
  raise exception 'Unpaid completion permitted';
 exception when others then if sqlerrm<>'Cannot complete cleaning before verified deposit payment' then raise; end if; end;
end $$;
reset role;
set local role service_role;
do $$
declare v_plan uuid;
begin
 select plan_id into v_plan from purehome_private.guest_payment_plan(repeat('2',64));
 perform * from purehome_private.reserve_staged_checkout(v_plan,'deposit',1,'purehome:'||v_plan::text||':deposit:v1',7500);
 perform purehome_private.persist_staged_checkout(v_plan,'deposit',1,'purehome:'||v_plan::text||':deposit:v1','cs_test_authOwnerDeposit');
 perform * from purehome_private.apply_verified_checkout_event('evt_authOwnerDeposit','checkout.session.completed','cs_test_authOwnerDeposit',7500,'usd');
end $$;
reset role;
set local role purehome_staged_owner_api;
do $$
declare
 o uuid:='11111111-1111-4111-8111-111111111111';
 q uuid:='33333333-3333-4333-8333-333333333333';
 s uuid:='44444444-4444-4444-8444-444444444444';
 v_summary record;
begin
 select * into v_summary from purehome_private.authorized_owner_transition(o,s,q,'complete');
 if v_summary.state is distinct from 'cleaning_completed' then raise exception 'Owner completion failed'; end if;
 select * into v_summary from purehome_private.authorized_owner_transition(o,s,q,'request_balance');
 if v_summary.state is distinct from 'awaiting_balance' then raise exception 'Owner balance request failed'; end if;
end $$;
reset role;

-- Simulate a revoked user session and owner being disabled by an administrator.
delete from auth.sessions where id='44444444-4444-4444-8444-444444444444';
update purehome_private.staging_owner_accounts set active=false where owner_id='22222222-2222-4222-8222-222222222222';
insert into purehome_private.staging_owner_quote_grants(quote_id,owner_id)
 values ('77777777-7777-4777-8777-777777777777','22222222-2222-4222-8222-222222222222');
set local role purehome_staged_owner_api;
do $$
begin
 begin
  perform purehome_private.authorized_owner_summary('11111111-1111-4111-8111-111111111111','44444444-4444-4444-8444-444444444444','33333333-3333-4333-8333-333333333333');
  raise exception 'Revoked session permitted';
 exception when others then if sqlerrm<>'Owner quote unavailable' then raise; end if; end;
 begin
  perform purehome_private.authorized_owner_issue('22222222-2222-4222-8222-222222222222','55555555-5555-4555-8555-555555555555','77777777-7777-4777-8777-777777777777',1,25000,repeat('3',64));
  raise exception 'Inactive owner permitted';
 exception when others then if sqlerrm<>'Owner quote unavailable' then raise; end if; end;
end $$;
reset role;
rollback;

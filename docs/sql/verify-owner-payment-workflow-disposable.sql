begin;
do $$
declare
 q uuid:=gen_random_uuid(); token_hash text:=repeat('f',64); grant_hash text:=repeat('9',64);
 v_summary record; v_plan uuid;
begin
 if not purehome_private.issue_guest_offer(q,1,22501,token_hash) then raise exception 'Owner issue failed'; end if;
 select * into v_summary from purehome_private.owner_offer_summary(q);
 if v_summary.state<>'quoted' or v_summary.total_cents<>22501 then raise exception 'Owner quote summary failed'; end if;
 begin
   perform purehome_private.owner_transition_offer(q,'complete');
   raise exception 'Completed unaccepted quote';
 exception when others then if sqlerrm<>'Accepted quote required' then raise; end if; end;
 if not purehome_private.accept_guest_offer(token_hash,1,22501,grant_hash) then raise exception 'Acceptance failed'; end if;
 select * into v_summary from purehome_private.owner_offer_summary(q);
 if v_summary.state<>'awaiting_deposit' then raise exception 'Owner deposit summary failed'; end if;
 begin
   perform purehome_private.owner_transition_offer(q,'complete');
   raise exception 'Completed unpaid quote';
 exception when others then if sqlerrm<>'Cannot complete cleaning before verified deposit payment' then raise; end if; end;
 begin
   perform purehome_private.owner_transition_offer(q,'mark_paid');
   raise exception 'Unauthorized payment state';
 exception when others then if sqlerrm<>'Invalid owner action' then raise; end if; end;
 select plan_id into v_plan from purehome_private.guest_payment_plan(grant_hash);
 perform * from purehome_private.reserve_staged_checkout(v_plan,'deposit',1,'purehome:'||v_plan::text||':deposit:v1',6750);
 perform purehome_private.persist_staged_checkout(v_plan,'deposit',1,'purehome:'||v_plan::text||':deposit:v1','cs_test_ownerDeposit');
 perform * from purehome_private.apply_verified_checkout_event('evt_ownerDeposit','checkout.session.completed','cs_test_ownerDeposit',6750,'usd');
 perform purehome_private.owner_transition_offer(q,'complete');
 perform purehome_private.owner_transition_offer(q,'request_balance');
 perform purehome_private.owner_transition_offer(q,'request_balance');
 select * into v_summary from purehome_private.owner_offer_summary(q);
 if v_summary.state<>'awaiting_balance' then raise exception 'Owner balance state failed'; end if;
 if has_function_privilege('anon','purehome_private.owner_offer_summary(uuid)','EXECUTE')
    or has_function_privilege('authenticated','purehome_private.owner_transition_offer(uuid,text)','EXECUTE') then raise exception 'Owner access exposed'; end if;
end $$;
rollback;

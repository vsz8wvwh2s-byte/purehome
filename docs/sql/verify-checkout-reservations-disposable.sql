-- Disposable PostgreSQL fixture; no real sessions or customer information.
begin;
do $$
declare
 v_id uuid:=gen_random_uuid();
 v_other uuid:=gen_random_uuid();
 v_key text:='purehome:'||v_id::text||':deposit:v1';
 v_other_key text:='purehome:'||v_other::text||':deposit:v1';
 v_balance_key text:='purehome:'||v_id::text||':balance:v1';
 v_res record;
 v_result record;
begin
 insert into purehome_private.quote_payment_plans(id,quote_request_id,quote_total_cents)
 values(v_id,gen_random_uuid(),20000),(v_other,gen_random_uuid(),20000);
 begin
   perform purehome_private.mark_balance_due(v_id);
   raise exception 'Premature balance accepted';
 exception when others then
   if sqlerrm<>'Balance cannot be requested before cleaning is completed' then raise; end if;
 end;
 select * into v_res from purehome_private.reserve_staged_checkout(v_id,'deposit',1,v_key,6000);
 if v_res.idempotency_key<>v_key or v_res.session_id is not null then raise exception 'Initial reservation failed'; end if;
 perform purehome_private.persist_staged_checkout(v_id,'deposit',1,v_key,'cs_test_reservedDeposit');
 select * into v_res from purehome_private.reserve_staged_checkout(v_id,'deposit',1,v_key,6000);
 if v_res.session_id is distinct from 'cs_test_reservedDeposit' then raise exception 'Retry lost session'; end if;
 begin
   perform purehome_private.persist_staged_checkout(v_id,'deposit',1,v_key,'cs_test_wrongDeposit');
   raise exception 'Replacement checkout accepted';
 exception when others then
   if sqlerrm<>'Reservation already has a checkout' then raise; end if;
 end;
 perform * from purehome_private.reserve_staged_checkout(v_other,'deposit',1,v_other_key,6000);
 begin
   perform purehome_private.persist_staged_checkout(v_other,'deposit',1,v_other_key,'cs_test_reservedDeposit');
   raise exception 'Cross-plan session reuse accepted';
 exception when unique_violation then null;
 end;
 update purehome_private.checkout_reservations set created_at=now()-interval '21 hours' where plan_id=v_other;
 begin
   perform * from purehome_private.reserve_staged_checkout(v_other,'deposit',1,v_other_key,6000);
   raise exception 'Unsafe retry accepted after cutoff';
 exception when others then
   if sqlerrm<>'Checkout requires reconciliation' then raise; end if;
 end;
 select * into v_result from purehome_private.apply_verified_checkout_event('evt_reservedDeposit','checkout.session.completed','cs_test_reservedDeposit',6000,'usd');
 if v_result.payment_state<>'deposit_paid' then raise exception 'Deposit was not recorded'; end if;
 perform * from purehome_private.mark_cleaning_completed(v_id);
 perform purehome_private.mark_balance_due(v_id);
 perform * from purehome_private.reserve_staged_checkout(v_id,'balance',1,v_balance_key,14000);
 perform purehome_private.persist_staged_checkout(v_id,'balance',1,v_balance_key,'cs_test_reservedBalance');
 select * into v_result from purehome_private.apply_verified_checkout_event('evt_reservedBalance','checkout.session.completed','cs_test_reservedBalance',14000,'usd');
 if v_result.payment_state<>'paid_in_full' then raise exception 'Balance was not recorded'; end if;
 if has_function_privilege('anon','purehome_private.reserve_staged_checkout(uuid,text,integer,text,bigint)','EXECUTE')
    or has_function_privilege('authenticated','purehome_private.persist_staged_checkout(uuid,text,integer,text,text)','EXECUTE')
    or has_function_privilege('service_role','purehome_private.mark_balance_requested(uuid,text)','EXECUTE') then
   raise exception 'Unsafe checkout permission';
 end if;
end $$;
rollback;

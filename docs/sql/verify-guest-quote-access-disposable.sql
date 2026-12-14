-- Isolated PostgreSQL fixtures only.
begin;
do $$
declare
 q1 uuid:=gen_random_uuid(); q2 uuid:=gen_random_uuid();
 old_hash text:=repeat('a',64); new_hash text:=repeat('b',64);
 second_hash text:=repeat('c',64); grant_hash text:=repeat('d',64);
 other_grant text:=repeat('e',64); v_plan record; other_plan record; v_key text;
begin
 if not purehome_private.issue_guest_offer(q1,1,20000,old_hash) then raise exception 'Issue failed'; end if;
 if not purehome_private.issue_guest_offer(q1,2,22000,new_hash) then raise exception 'Revision failed'; end if;
 if purehome_private.issue_guest_offer(q1,1,20000,old_hash) then raise exception 'Stale revision accepted'; end if;
 if exists(select 1 from purehome_private.preview_guest_offer(old_hash)) then raise exception 'Stale preview accepted'; end if;
 if not exists(select 1 from purehome_private.preview_guest_offer(new_hash) where revision=2 and total_cents=22000) then raise exception 'Valid preview missing'; end if;
 if purehome_private.accept_guest_offer(old_hash,1,20000,grant_hash) then raise exception 'Old link accepted'; end if;
 if purehome_private.accept_guest_offer(new_hash,2,22001,grant_hash) then raise exception 'Tampered amount accepted'; end if;
 if purehome_private.accept_guest_offer(new_hash,1,22000,grant_hash) then raise exception 'Wrong revision accepted'; end if;
 if not purehome_private.accept_guest_offer(new_hash,2,22000,grant_hash) then raise exception 'Valid acceptance failed'; end if;
 if exists(select 1 from purehome_private.preview_guest_offer(new_hash)) then raise exception 'Consumed preview accepted'; end if;
 if purehome_private.accept_guest_offer(new_hash,2,22000,other_grant) then raise exception 'Duplicate acceptance succeeded'; end if;
 if purehome_private.issue_guest_offer(q1,3,23000,old_hash) then raise exception 'Accepted quote modified'; end if;
 select * into v_plan from purehome_private.guest_payment_plan(grant_hash);
 if not found or v_plan.quote_total_cents<>22000 or v_plan.version<>2 or v_plan.state<>'awaiting_deposit' then raise exception 'Plan mismatch'; end if;
 if exists(select 1 from purehome_private.guest_payment_plan(new_hash)) then raise exception 'Acceptance token granted payment access'; end if;
 if not purehome_private.issue_guest_offer(q2,1,20000,second_hash) then raise exception 'Second issue failed'; end if;
 update purehome_private.guest_quote_offers set expires_at=now()-interval '1 hour' where quote_id=q2;
 if exists(select 1 from purehome_private.preview_guest_offer(second_hash)) then raise exception 'Expired preview accepted'; end if;
 if purehome_private.accept_guest_offer(second_hash,1,20000,other_grant) then raise exception 'Expired offer accepted'; end if;
 if not purehome_private.issue_guest_offer(q2,1,20000,second_hash) then raise exception 'Reissue failed'; end if;
 if not purehome_private.accept_guest_offer(second_hash,1,20000,other_grant) then raise exception 'Second acceptance failed'; end if;
 select * into other_plan from purehome_private.guest_payment_plan(other_grant);
 v_key:='purehome:'||v_plan.plan_id::text||':deposit:v2';
 begin
  perform * from purehome_private.reserve_guest_checkout(other_grant,v_plan.plan_id,'deposit',2,v_key,6600);
  raise exception 'Cross-quote reservation accepted';
 exception when others then
  if sqlerrm<>'Guest access unavailable' then raise; end if;
 end;
 perform * from purehome_private.reserve_guest_checkout(grant_hash,v_plan.plan_id,'deposit',2,v_key,6600);
 update purehome_private.guest_quote_offers set access_expires_at=now()-interval '1 hour' where quote_id=q1;
 if exists(select 1 from purehome_private.guest_payment_plan(grant_hash)) then raise exception 'Expired access grant accepted'; end if;
 begin
  perform * from purehome_private.reserve_guest_checkout(grant_hash,v_plan.plan_id,'deposit',2,v_key,6600);
  raise exception 'Expired reservation allowed';
 exception when others then
  if sqlerrm<>'Guest access unavailable' then raise; end if;
 end;
 if has_function_privilege('anon','purehome_private.preview_guest_offer(text)','EXECUTE')
    or has_function_privilege('anon','purehome_private.accept_guest_offer(text,integer,bigint,text)','EXECUTE')
    or has_function_privilege('authenticated','purehome_private.guest_payment_plan(text)','EXECUTE')
    or has_table_privilege('service_role','purehome_private.guest_quote_offers','SELECT') then
  raise exception 'Unsafe guest quote permissions';
 end if;
end $$;
rollback;

-- Isolated staging only. The server must independently authenticate the owner
-- and authorize this quote before calling either function. No browser grants.
create or replace function purehome_private.owner_offer_summary(p_quote_id uuid)
returns table(quote_id uuid,revision integer,total_cents bigint,state text)
language sql security definer set search_path='' as $$
 select g.quote_id,g.revision,g.total_cents,
 case when p.id is not null then p.state
      when g.expires_at<=pg_catalog.clock_timestamp() then 'expired'
      else 'quoted' end
 from purehome_private.guest_quote_offers g
 left join purehome_private.quote_payment_plans p on p.id=g.plan_id
 where g.quote_id=p_quote_id
$$;

-- Resolve the plan internally; the caller cannot supply an unrelated plan ID.
-- Only the two owner lifecycle actions are allowed. No action marks a
-- payment as paid: that remains the verified webhook's responsibility.
create or replace function purehome_private.owner_transition_offer(p_quote_id uuid,p_action text)
returns boolean language plpgsql security definer set search_path='' as $$
declare v_plan_id uuid;
begin
 if p_action is null or p_action not in ('complete','request_balance') then
  raise exception 'Invalid owner action';
 end if;
 select plan_id into v_plan_id from purehome_private.guest_quote_offers where quote_id=p_quote_id for update;
 if not found or v_plan_id is null then raise exception 'Accepted quote required'; end if;
 if p_action='complete' then
  perform * from purehome_private.mark_cleaning_completed(v_plan_id);
 else
  perform purehome_private.mark_balance_due(v_plan_id);
 end if;
 return true;
end;
$$;
revoke all on function purehome_private.owner_offer_summary(uuid) from public,anon,authenticated;
revoke all on function purehome_private.owner_transition_offer(uuid,text) from public,anon,authenticated;
grant execute on function purehome_private.owner_offer_summary(uuid) to service_role;
grant execute on function purehome_private.owner_transition_offer(uuid,text) to service_role;

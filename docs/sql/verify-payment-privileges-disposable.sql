-- Disposable test database only; these assertions must run as an administrator.
do $$
declare
 role_name text;
begin
 foreach role_name in array array['anon','authenticated'] loop
   if has_schema_privilege(role_name,'purehome_private','USAGE')
      or has_table_privilege(role_name,'purehome_private.quote_payment_plans','SELECT,INSERT,UPDATE,DELETE')
      or has_table_privilege(role_name,'purehome_private.stripe_webhook_events','SELECT,INSERT,UPDATE,DELETE')
      or has_function_privilege(role_name,'purehome_private.apply_verified_checkout_event(text,text,text,bigint,text)','EXECUTE')
      or has_function_privilege(role_name,'purehome_private.mark_cleaning_completed(uuid)','EXECUTE')
      or has_function_privilege(role_name,'purehome_private.mark_balance_requested(uuid,text)','EXECUTE') then
     raise exception 'Browser role has private payment access: %', role_name;
   end if;
 end loop;
 if not has_schema_privilege('service_role','purehome_private','USAGE')
    or not has_function_privilege('service_role','purehome_private.apply_verified_checkout_event(text,text,text,bigint,text)','EXECUTE')
    or not has_function_privilege('service_role','purehome_private.mark_cleaning_completed(uuid)','EXECUTE')
    or not has_function_privilege('service_role','purehome_private.mark_balance_requested(uuid,text)','EXECUTE') then
   raise exception 'Trusted service role cannot invoke required functions';
 end if;
end $$;

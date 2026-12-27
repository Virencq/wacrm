-- Preserve the shared call transaction and record the actual browser caller.
begin;
create or replace function public.agentsos_call_v1(a uuid,body jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare result jsonb; replay boolean; payload jsonb; dialer uuid;
begin
 perform pg_advisory_xact_lock(hashtextextended('customer-master:'||a::text,0));
 perform pg_advisory_xact_lock(hashtextextended('agentsos:'||a::text,0));
 select exists(select 1 from public.call_logs where account_id=a and provider='agentsos' and provider_call_id=body->>'event_id') into replay;
 result:=public.agentsos_call_v1_internal_079(a,body);
 if not replay and coalesce(body->>'status','completed')='completed'
    and body->>'stage' in ('new','qualified','note') and not coalesce((result->>'phone_opted_out')::boolean,false) then
   payload:=coalesce(body->'customer_capture','{}'::jsonb);
   -- Legacy integrations can still populate a draft without new keys.
   if payload='{}'::jsonb then
     payload:=jsonb_build_object(
       'customer',jsonb_strip_nulls(jsonb_build_object('customer_name',nullif(trim(body->>'company'),''))),
       'contact',jsonb_strip_nulls(jsonb_build_object('full_name',nullif(trim(body->>'name'),''),'email_id',nullif(trim(body->>'email'),''))),
       'address',jsonb_strip_nulls(jsonb_build_object('city',nullif(trim(body->>'city'),''))));
   end if;
   if body->>'stage' in ('new','qualified') or
      coalesce(payload->'customer','{}')<>'{}'::jsonb or coalesce(payload->'contact','{}')<>'{}'::jsonb or coalesce(payload->'address','{}')<>'{}'::jsonb then
     perform public.capture_customer_draft(a,(result->>'contact_id')::uuid,payload,false);
   end if;
 end if;
 -- Attribute only new manual calls with an authenticated account member, never the current lead assignee.
 if not replay and body->>'dialed_by' is not null and body->>'deal_id' is not null then
   select id into dialer from public.profiles where account_id=a and user_id=(body->>'dialed_by')::uuid
     and account_role in ('agent','owner','admin');
   if dialer is not null then
     result:=result || jsonb_build_object('dialed_by',dialer);
     update public.call_logs set metadata=result
       where account_id=a and provider='agentsos' and provider_call_id=body->>'event_id';
   end if;
 end if;
 return result;
end $$;
revoke all on function public.agentsos_call_v1(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.agentsos_call_v1(uuid,jsonb) to service_role;

notify pgrst,'reload schema';
commit;

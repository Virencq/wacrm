-- Run in a test database after migration 062. All fixtures roll back.
begin;
do $$
declare
  tenant uuid;
  first_result jsonb;
  second_result jsonb;
  event jsonb;
  tel text := '+15550109999';
begin
  select account_id into strict tenant from public.pipelines where name='Sales Pipeline' order by id limit 1;
  if exists (select 1 from public.contacts where account_id=tenant and phone_normalized=substr(tel,2))
    then raise exception 'Choose an unused fixture number'; end if;
  event := jsonb_build_object('event_id',gen_random_uuid()::text,'phone',tel,'stage','new',
    'summary','Test enquiry','started_at',now(),'follow_up',now()+interval '24 hours',
    'link','http://localhost:3005/workflow/1/run/1');
  first_result := public.agentsos_call_v1(tenant,event);
  if first_result is distinct from public.agentsos_call_v1(tenant,event) or first_result->>'deal_id' is null
    then raise exception 'Retry failed'; end if;
  second_result := public.agentsos_call_v1(tenant,event||jsonb_build_object('event_id',gen_random_uuid()::text,'stage','qualified'));
  if first_result->>'deal_id' is distinct from second_result->>'deal_id'
    then raise exception 'Repeated call duplicated the deal'; end if;
  if (select count(*) from public.contact_notes where account_id=tenant and contact_id=(first_result->>'contact_id')::uuid)<>2
    then raise exception 'Note count mismatch'; end if;
  if not exists (select 1 from public.deals d join public.pipeline_stages s on s.id=d.stage_id
     where d.id=(first_result->>'deal_id')::uuid and lower(s.name)='qualified' and d.follow_up_at is not null and d.assigned_to is not null)
    then raise exception 'Stage, assignment or reminder missing'; end if;
end $$;
rollback;

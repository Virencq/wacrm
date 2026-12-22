-- Transactional smoke test for migrations 061–082 on a fresh Supabase test DB.
-- One statement for supabase db query; a private exception rolls back fixtures.
do $$
declare
  owner_user uuid:=gen_random_uuid(); agent_user uuid:=gen_random_uuid(); other_user uuid:=gen_random_uuid();
  quote_key uuid:=gen_random_uuid();
  tenant uuid; other_tenant uuid; rep uuid; pipeline uuid; deal uuid; contact uuid; second_contact uuid; master_id uuid; hyd_contact uuid; raj_contact uuid; duplicate_contact uuid; hyd_master uuid; raj_master uuid; duplicate_master uuid;
  due timestamptz:=now()+interval '1 day';
  rescheduled timestamptz:=now()+interval '2 days';
  event jsonb; first_result jsonb; result jsonb; snapshot jsonb;
  failure_context text;
  tel text:='+15550109999'; suppressed text:='+15550108888';
begin
  begin
    -- Exercise the real registration trigger with one-time activation receipts.
    insert into public.agentos_activations(email,company,token_hash,expires_at)
      select u::text||'@sales-test.invalid','Test workspace',
        encode(sha256(convert_to(replace(u::text,'-','')||repeat('a',11),'UTF8')),'hex'),
        now()+interval '10 minutes'
      from unnest(array[owner_user,agent_user,other_user]) as u;
    insert into auth.users(id,email,raw_user_meta_data) values
      (owner_user,owner_user||'@sales-test.invalid',jsonb_build_object('full_name','Test owner','wacrm_token',replace(owner_user::text,'-','')||repeat('a',11))),
      (agent_user,agent_user||'@sales-test.invalid',jsonb_build_object('full_name','Test agent','wacrm_token',replace(agent_user::text,'-','')||repeat('a',11))),
      (other_user,other_user||'@sales-test.invalid',jsonb_build_object('full_name','Other owner','wacrm_token',replace(other_user::text,'-','')||repeat('a',11)));
    select account_id into strict tenant from public.profiles where user_id=owner_user;
    select account_id into strict other_tenant from public.profiles where user_id=other_user;
    update public.profiles set account_id=tenant,account_role='agent'
      where user_id=agent_user returning id into rep;
    insert into public.pipelines(account_id,user_id,name) values(tenant,owner_user,'Sales Pipeline') returning id into pipeline;
    insert into public.pipeline_stages(pipeline_id,name,position) values(pipeline,'New Lead',0),(pipeline,'Qualified',1);
    event:=jsonb_build_object('event_id',repeat('a',64),'phone',tel,'stage','new','summary','Initial call',
      'started_at',now(),'follow_up',due,'link','http://localhost:3005/workflow/1/run/1',
      'customer_capture','{"customer":{"customer_name":"Example Hospital"},"contact":{"designation":"Buyer"},"address":{"city":"Bhiwani","state":"Haryana"}}'::jsonb);
    first_result:=public.agentsos_call_v1(tenant,event);
    deal:=(first_result->>'deal_id')::uuid;
    contact:=(first_result->>'contact_id')::uuid;
    if deal is null or (first_result->>'assigned_to')::uuid is distinct from rep
       or first_result is distinct from public.agentsos_call_v1(tenant,event) then
      raise exception 'Call retry/assignment failed';
    end if;
    if not exists(select 1 from public.erp_customer_contacts l join public.erp_customers c
      on c.id=l.customer_id and c.account_id=l.account_id
      join public.erp_customer_addresses loc on loc.customer_id=c.id and loc.account_id=c.account_id
      where l.contact_id=contact and c.erpnext_customer_id is null and c.customer_name='Example Hospital'
        and l.fields->>'designation'='Buyer' and loc.fields->>'city'='Bhiwani') then
      raise exception 'Call did not populate ERPNext-compatible draft';
    end if;
    perform public.agentsos_call_v1(tenant,event||jsonb_build_object('customer_capture',
      '{"customer":{"customer_name":"Wrong replay"},"address":{"city":"Wrong city"}}'::jsonb));
    if not exists(select 1 from public.erp_customer_contacts l join public.erp_customers c on c.id=l.customer_id
      where l.contact_id=contact and c.customer_name='Example Hospital') then raise exception 'Replay changed draft'; end if;
    if jsonb_array_length(public.agentsos_contact_context(tenant,tel)->'open_deals')<>1
      or public.agentsos_contact_context(other_tenant,tel)->'contact' is distinct from 'null'::jsonb then
      raise exception 'Context missing or leaked across accounts';
    end if;

    -- Explicit owner-approved master links must preserve the original contact
    -- while allowing two people to select the same ERPNext Customer.
    insert into public.contacts(account_id,user_id,phone,name)
      values(tenant,owner_user,'+15550107777','Second buyer') returning id into second_contact;
    master_id:=public.import_erp_customer(tenant,owner_user,contact,null,
      '{"name":"ERP-TEST","customer_name":"Test hospital","gstin":"fixture","customer_primary_address":"Billing"}',
      '{"name":"Buyer","first_name":"Buyer"}',
      '[{"name":"Billing","city":"Bhiwani"}]',false,(select customer_id from public.erp_customer_contacts where account_id=tenant and contact_id=contact));
    if public.import_erp_customer(tenant,owner_user,second_contact,null,
      '{"name":"ERP-TEST","customer_name":"Test hospital","gstin":"fixture","customer_primary_address":"Billing"}',
      null,'[{"name":"Shipping","city":"Delhi"}]') is distinct from master_id
      or (select count(*) from public.erp_customer_contacts where account_id=tenant)<>2
      or (select count(*) from public.erp_customers where account_id=tenant and merged_into is null)<>1
      or (select count(*) from public.erp_customer_addresses where account_id=tenant and customer_id=master_id)<>2 then
      raise exception 'Customer master did not reuse customer and retain addresses';
    end if;
    begin
      perform public.import_erp_customer(other_tenant,other_user,contact,null,
        '{"name":"ERP-TEST","customer_name":"Foreign"}',null,'[]');
      raise exception 'Cross-tenant contact link accepted';
    exception when insufficient_privilege then null; end;
    begin
      perform public.import_erp_customer(tenant,agent_user,contact,'ERP-TEST',
        '{"name":"ERP-OTHER","customer_name":"Foreign"}',null,'[]');
      raise exception 'Agent changed verified link';
    exception when insufficient_privilege then null; end;
        -- Identically named companies in different locations are independent.
    insert into public.contacts(account_id,user_id,phone,name) values(tenant,owner_user,'+15550106661','Hyderabad buyer') returning id into hyd_contact;
    insert into public.contacts(account_id,user_id,phone,name) values(tenant,owner_user,'+15550106662','Rajasthan buyer') returning id into raj_contact;
    insert into public.contacts(account_id,user_id,phone,name) values(tenant,owner_user,'+15550106663','Hyderabad second buyer') returning id into duplicate_contact;
    hyd_master:=public.save_customer_draft(tenant,owner_user,hyd_contact,'{"customer":{"customer_name":"Sunrise Hospital"},"address":{"city":"Hyderabad","state":"Telangana"}}',null);
    raj_master:=public.save_customer_draft(tenant,owner_user,raj_contact,'{"customer":{"customer_name":"Sunrise Hospital"},"address":{"city":"Jaipur","state":"Rajasthan"}}',null);
    duplicate_master:=public.save_customer_draft(tenant,owner_user,duplicate_contact,'{"customer":{"customer_name":"Sunrise Hospital"},"address":{"city":"Hyderabad","state":"Telangana"}}',null);
    if hyd_master=raj_master or duplicate_master=hyd_master then raise exception 'Company name auto-merged'; end if;
    begin
      perform public.merge_customer_drafts(tenant,agent_user,duplicate_master,hyd_master);
      raise exception 'Agent merged customer';
    exception when insufficient_privilege then null; end;
    perform public.merge_customer_drafts(tenant,owner_user,duplicate_master,hyd_master);
    if (select customer_id from public.erp_customer_contacts where contact_id=duplicate_contact) is distinct from hyd_master
      or (select customer_id from public.erp_customer_contacts where contact_id=raj_contact) is distinct from raj_master
      or (select merged_into from public.erp_customers where id=duplicate_master) is distinct from hyd_master
      or not exists(select 1 from public.contacts where id=duplicate_contact and phone='+15550106663') then
      raise exception 'Manual merge lost location separation or phone identity';
    end if;
    begin
      perform public.merge_customer_drafts(tenant,owner_user,master_id,hyd_master);
      raise exception 'Verified customer was merged';
    exception when insufficient_privilege then null; end;
        insert into public.quotation_requests(id,account_id,deal_id,contact_id,customer,author,author_name,revision,state,offer)
      values(quote_key,tenant,deal,contact,'Test customer',agent_user,'Sales agent',1,'issuing',
      '{"gross":14000000,"total":13440000}'::jsonb);
    perform public.finish_quotation(tenant,quote_key,'TEST-1',current_date+15);
    if (select follow_up_at from public.deals where id=deal) is distinct from due then
      raise exception 'Quote overwrote earlier callback';
    end if;
    perform set_config('request.jwt.claim.sub',owner_user::text,true);
    set local role authenticated;
    -- Keep the original assignment for the remaining checks.
    begin
      if public.sales_handoff(tenant,agent_user) is distinct from '{"deals":1,"chats":0}'::jsonb then
        raise exception 'Incorrect handoff preview';
      end if;
      begin
        perform public.sales_handoff(tenant,agent_user,other_user,false,1,0);
        raise exception 'Foreign recipient accepted';
      exception when insufficient_privilege then null; end;
      begin
        perform public.sales_handoff(tenant,agent_user,owner_user,false,2,0);
        raise exception 'Stale counts accepted' using errcode='ZX003';
      exception when sqlstate 'P0001' then
        if sqlerrm <> 'Refresh handoff preview' then raise; end if;
      end;
      perform public.sales_handoff(tenant,agent_user,owner_user,false,1,0);
      if not exists(select from public.deals d join public.profiles p on d.assigned_to=p.id
          where d.id=deal and p.user_id=owner_user and d.follow_up_at=due) then
        raise exception 'Handoff lost assignment or follow-up';
      end if;
      raise exception 'Undo transfer' using errcode='ZX002';
    exception when sqlstate 'ZX002' then null; end;
    insert into public.sales_targets(account_id,profile_id,daily_followups,daily_won_inr)
      values(tenant,rep,8,100000);
    snapshot:=public.quotation_summary(7);
    if (snapshot->'staff'->0->>'net')::numeric is distinct from 134400::numeric then
      raise exception 'Incorrect issued quotation value';
    end if;
    snapshot:=public.owner_brief(7);
    if snapshot->'reps'->0->>'daily_followups' is distinct from '8' then
      raise exception 'Owner target not reflected in brief';
    end if;
    reset role;
    perform set_config('request.jwt.claim.sub',agent_user::text,true);
    -- Exercise PostgREST's database role, not the privileged fixture owner.
    set local role authenticated;
    begin
      perform public.owner_brief(7);
      raise exception 'Employee accessed owner brief';
    exception when insufficient_privilege then null; end;
    if exists(select 1 from public.sales_targets where account_id=tenant) then
      raise exception 'Employee read team targets';
    end if;
    if not exists(select 1 from public.deals where id=deal)
       or not exists(select 1 from public.call_logs where contact_id=contact) then
      raise exception 'Assigned employee cannot read own sales work';
    end if;
    if not exists(select 1 from public.quotation_requests where id=quote_key) then
      raise exception 'Assigned employee could not access quote';
    end if;
    begin
      update public.quotation_requests set state='issued' where id=quote_key;
      raise exception 'Agent altered quotation state';
    exception when insufficient_privilege then null; end;
    snapshot:=public.my_sales_queue('unrated',0);
    if snapshot->>'queue_total' is distinct from '1' then raise exception 'New deal missing from unrated queue'; end if;
    if snapshot->'queue'->0->'customer_context'->>'customer_name' is distinct from 'Test hospital'
      or snapshot->'queue'->0->'customer_context'->>'city' is distinct from 'Bhiwani'
      or snapshot->'queue'->0->>'quotation_state' is distinct from 'issued'
      or snapshot->'queue'->0->>'enquiry_notes' is distinct from 'Initial call'
      or snapshot->'queue'->0->'customer_context' ? 'gstin' then
      raise exception 'Employee lead card context missing or leaked fiscal data';
    end if;

    if snapshot->'queue'->0->'last_issued_quote'->>'total_paise' is distinct from '13440000'
      or snapshot->'queue'->0->'latest_call'->>'summary' is distinct from 'Initial call'
      or snapshot->'target'->>'daily_followups' is distinct from '8'
      or snapshot->>'new' is distinct from '1'
      or snapshot->>'quoted' is distinct from '1'
      or snapshot->>'approval' is distinct from '0'
      or public.my_sales_queue('quoted',0)->>'queue_total' is distinct from '1'
      or public.my_sales_queue('new',0)->>'queue_total' is distinct from '1' then
      raise exception 'Sales execution queue counts, quote details, call or own target incorrect';
    end if;
    update public.deals set lead_temperature='hot' where id=deal;
    snapshot:=public.my_sales_queue('hot',0);
    if snapshot->'queue'->0->>'id' is distinct from deal::text or snapshot->>'unrated' is distinct from '0' then
      raise exception 'Temperature filter mismatch';
    end if;
    if not exists(select from public.contacts where id=contact) then raise exception 'Assigned customer missing'; end if;
    if public.crm_erp_customer(contact) is distinct from 'ERP-TEST'
      or public.crm_erp_customer(second_contact) is not null
      or public.crm_customer_preview(second_contact) is not null
      or exists(select from public.erp_customers)
      or exists(select from public.erp_customer_contacts)
      or exists(select from public.erp_customer_addresses) then
      raise exception 'Agent customer master scope incorrect';
    end if;
    update public.contacts set phone='+15550001000' where id=contact;
    if found then raise exception 'Agent changed contact number'; end if;
    begin
      update public.deals set status='lost' where id=deal;
      raise exception 'Agent skipped owner review';
    exception when insufficient_privilege then null; end;
    perform public.request_loss(deal,'Price',null);
    if exists(select from public.loss_reviews) or exists(select from public.protection_events) then
      raise exception 'Agent saw owner-only protection data';
    end if;
    reset role;
    perform set_config('request.jwt.claim.sub',owner_user::text,true);
    set local role authenticated;
    perform public.resolve_loss((select id from public.loss_reviews where deal_id=deal),false);
    if not exists(select from public.deals where id=deal and status='open') then raise exception 'Dismissal closed deal'; end if;
    reset role;
    perform set_config('request.jwt.claim.sub',agent_user::text,true);
    set local role authenticated;
    delete from public.contacts where id=contact;
    if found then raise exception 'Agent deleted customer'; end if;
    delete from public.deals where id=deal;
    if found then raise exception 'Agent deleted deal'; end if;
    begin
      update public.deals set assigned_to=null where id=deal;
      raise exception 'Agent changed assignment';
    exception when insufficient_privilege then null; end;
    reset role;
    update public.deals set assigned_to=(select id from public.profiles where user_id=owner_user) where id=deal;
    set local role authenticated;
    if exists(select 1 from public.contacts where id=contact)
       or exists(select 1 from public.deals where id=deal)
       or exists(select 1 from public.call_logs where contact_id=contact) then
      raise exception 'Reassignment leaked deal or call history';
    end if;
    if public.crm_erp_customer(contact) is not null then raise exception 'Reassigned customer master leaked'; end if;
    if exists(select 1 from public.quotation_requests where id=quote_key) then
      raise exception 'Reassigned quotation leaked';
    end if;
    if public.my_sales_queue('hot',0)->>'open' is distinct from '0' then
      raise exception 'Reassigned deal stayed in employee queue';
    end if;
    update public.deals set title='Denied' where id=deal;
    if found then raise exception 'Employee updated reassigned deal'; end if;
    reset role;
    update public.deals set assigned_to=rep where id=deal;
    perform public.sales_follow_up_action(deal,due,'complete','Sent specifications',rescheduled);
    snapshot:=public.sales_workspace(7,'all',0);
    if (snapshot->>'open')::int<>1 or (snapshot->'team'->0->>'completed')::int<>1 then
      raise exception 'Employee follow-up metrics not credited';
    end if;
    begin
    perform public.sales_follow_up_action(deal,due,'complete','stale browser action',null);
      raise exception 'Stale browser action was accepted';
    exception when serialization_failure then null; end;

    perform set_config('request.jwt.claim.sub','',true);
    result:=public.agentsos_call_v1(tenant,event||jsonb_build_object(
      'event_id',repeat('b',64),'stage','note','follow_up_deal_id',deal,'expected_follow_up_at',due,'follow_up',null));
    if (result->>'follow_up_applied')::boolean then raise exception 'AI overwrote an employee reschedule'; end if;
    result:=public.agentsos_call_v1(tenant,event||jsonb_build_object(
      'event_id',repeat('c',64),'stage','note','follow_up_deal_id',deal,'expected_follow_up_at',rescheduled,'follow_up',null));
    if not (result->>'follow_up_applied')::boolean or
      (select follow_up_at from public.deals where id=deal) is not null then raise exception 'Matching callback did not complete'; end if;

    perform public.agentsos_call_v1(tenant,event||jsonb_build_object('event_id',repeat('d',64),'stage','opt_out'));
    result:=public.agentsos_call_v1(tenant,event||jsonb_build_object('event_id',repeat('e',64),'stage','qualified'));
    if not (result->>'phone_opted_out')::boolean or result->'deal_id' is distinct from 'null'::jsonb then
      raise exception 'Late call resurrected opted-out opportunity';
    end if;

    -- A suppression survives deletion and recreation of a contact.
    insert into public.contacts(account_id,user_id,phone,name) values(tenant,owner_user,suppressed,'Opt-out fixture') returning id into contact;
    perform set_config('request.jwt.claim.sub',agent_user::text,true);
    begin
      perform public.sales_phone_opt_out(contact);
      raise exception 'Agent opted out an unassigned contact';
    exception when insufficient_privilege then null; end;
    perform set_config('request.jwt.claim.sub',owner_user::text,true);
    perform public.sales_phone_opt_out(contact);
    delete from public.contacts where id=contact;
    if not (public.agentsos_contact_context(tenant,suppressed)->>'phone_opted_out')::boolean then
      raise exception 'Deleted contact lost phone suppression';
    end if;
    insert into public.contacts(account_id,user_id,phone,name) values(tenant,owner_user,suppressed,'Re-import fixture') returning id into contact;
    if (select phone_opted_out_at from public.contacts where id=contact) is null then
      raise exception 'Reimport ignored suppression ledger';
    end if;

    perform set_config('request.jwt.claim.sub',other_user::text,true);
    if (public.sales_workspace(7,'all',0)->>'open')::int<>0 then raise exception 'Cross-account dashboard leak'; end if;
    begin
      perform public.sales_follow_up_action(deal,null,'reschedule','foreign access',due);
      raise exception 'Foreign account edited reminder';
    exception when insufficient_privilege then null; end;
    raise exception 'Roll back test fixtures' using errcode='ZX001';
  exception when sqlstate 'ZX001' then
    raise notice 'sales workspace functional checks passed';
  when others then
    get stacked diagnostics failure_context = PG_EXCEPTION_CONTEXT;
    raise exception 'Sales verification failed [%]: % | %', SQLSTATE, SQLERRM, failure_context;
  end;
end $$;

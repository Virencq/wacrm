begin;
-- Preview and move live sales work. Deals use profile IDs, inbox uses auth user IDs.
create or replace function public.sales_handoff(
  p_account uuid, p_source uuid, p_recipient uuid default null,
  p_remove boolean default false, p_expected_deals integer default null,
  p_expected_chats integer default null
) returns jsonb language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare
  source_id uuid;
  recipient_id uuid;
  n_deals integer;
  n_chats integer;
begin
  if auth.uid() is null or not exists (select from public.profiles
      where user_id=auth.uid() and account_id=p_account and account_role in ('owner','admin')) then
    raise exception 'Manager required' using errcode='42501';
  end if;
  perform 1 from public.profiles where account_id=p_account
    and user_id in (auth.uid(),p_source,p_recipient) order by user_id for update;
  if not exists (select from public.profiles where user_id=auth.uid() and account_id=p_account
      and account_role in ('owner','admin')) then
    raise exception 'Manager required' using errcode='42501';
  end if;
  select id into source_id from public.profiles where account_id=p_account
    and user_id=p_source and account_role in ('admin','agent');
  if source_id is null or p_source=auth.uid() or p_source=p_recipient then
    raise exception 'Invalid source' using errcode='42501';
  end if;
  if p_recipient is null then
    if p_remove then raise exception 'Recipient required' using errcode='22023'; end if;
    select count(*) into n_deals from public.deals
      where account_id=p_account and assigned_to=source_id and status='open';
    select count(*) into n_chats from public.conversations
      where account_id=p_account and assigned_agent_id=p_source and status in ('open','pending');
  else
    select id into recipient_id from public.profiles where account_id=p_account
      and user_id=p_recipient and account_role in ('owner','admin','agent');
    if recipient_id is null then raise exception 'Invalid recipient' using errcode='42501'; end if;
    update public.deals set assigned_to=recipient_id where account_id=p_account
      and assigned_to=source_id and status='open';
    get diagnostics n_deals = row_count;
    update public.conversations set assigned_agent_id=p_recipient where account_id=p_account
      and assigned_agent_id=p_source and status in ('open','pending');
    get diagnostics n_chats = row_count;
    if n_deals is distinct from p_expected_deals or n_chats is distinct from p_expected_chats
        or n_deals+n_chats=0 then
      raise exception 'Refresh handoff preview' using errcode='P0001';
    end if;
    if p_remove then perform public.remove_account_member(p_source); end if;
  end if;
  return jsonb_build_object('deals',n_deals,'chats',n_chats);
end $$;
revoke all on function public.sales_handoff(uuid,uuid,uuid,boolean,integer,integer) from public,anon;
grant execute on function public.sales_handoff(uuid,uuid,uuid,boolean,integer,integer) to authenticated;
notify pgrst,'reload schema';
commit;

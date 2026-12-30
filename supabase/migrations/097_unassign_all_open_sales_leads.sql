begin;
-- Scope is always explicitly selected and verified against the authenticated owner.
create or replace function public.unassign_all_open_sales_leads(p_account_id uuid)
returns integer language plpgsql security definer
set search_path = pg_catalog, public, pg_temp as $$
declare affected integer;
begin
  if auth.uid() is null or not exists (
    select 1 from public.profiles
    where user_id = auth.uid() and account_id = p_account_id and account_role = 'owner'
  ) then
    raise exception 'Only the account owner can remove assignments' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('agentsos:' || p_account_id::text, 0));
  update public.deals
    set assigned_to = null, updated_at = now()
    where account_id = p_account_id and status = 'open' and assigned_to is not null;
  get diagnostics affected = row_count;
  return affected;
end;
$$;
revoke all on function public.unassign_all_open_sales_leads(uuid) from public, anon;
grant execute on function public.unassign_all_open_sales_leads(uuid) to authenticated;
notify pgrst, 'reload schema';
commit;

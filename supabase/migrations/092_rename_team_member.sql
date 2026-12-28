-- Owner-only personal display-name changes. Login email, role, account and assignments stay intact.
begin;
create or replace function public.rename_team_member(
  p_account_id uuid, p_user_id uuid, p_full_name text
) returns text
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  new_name text := btrim(p_full_name);
  saved_name text;
begin
  perform 1 from public.profiles
    where user_id = auth.uid() and account_id = p_account_id and account_role = 'owner'
    for share;
  if not found then
    raise exception 'Only the account owner can change team member names' using errcode = '42501';
  end if;
  if new_name is null or length(new_name) not between 1 and 100 or new_name ~ '[[:cntrl:]]' then
    raise exception 'Enter a name between 1 and 100 characters without line breaks' using errcode = '22023';
  end if;
  update public.profiles set full_name = new_name
    where account_id = p_account_id and user_id = p_user_id
    returning full_name into saved_name;
  if not found then
    raise exception 'Team member not found in this account' using errcode = '22023';
  end if;
  return saved_name;
end;
$$;
revoke all on function public.rename_team_member(uuid,uuid,text) from public, anon;
grant execute on function public.rename_team_member(uuid,uuid,text) to authenticated;
notify pgrst, 'reload schema';
commit;

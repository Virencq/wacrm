begin;
-- Workspace profile reads are protected by the existing RLS policies.
do $$
begin
  if not (select relrowsecurity from pg_class where oid='public.profiles'::regclass) then
    raise exception 'Enable row level security on profiles before granting access';
  end if;
end $$;
grant select on public.profiles to authenticated;
notify pgrst,'reload schema';
commit;

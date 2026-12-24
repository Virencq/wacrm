-- Resolve only the authenticated employee's own endpoint and assigned open deal.
BEGIN;
CREATE OR REPLACE FUNCTION public.softphone_call_context(p_deal uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT jsonb_build_object('account_id',p.account_id,'user_id',p.user_id,
   'deal_id',d.id,'contact_id',c.id,'endpoint',s.endpoint,'phone',c.phone)
 FROM public.profiles p
 JOIN public.member_softphones s ON s.account_id=p.account_id AND s.user_id=p.user_id
 JOIN public.deals d ON d.account_id=p.account_id AND d.id=p_deal AND d.assigned_to=p.id
 JOIN public.contacts c ON c.account_id=d.account_id AND c.id=d.contact_id
 WHERE p.user_id=auth.uid() AND p.account_role IN ('agent','owner')
 AND d.status='open' AND c.phone_opted_out_at IS NULL AND c.phone IS NOT NULL;
$$;
REVOKE ALL ON FUNCTION public.softphone_call_context(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.softphone_call_context(uuid) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;

-- Owner-managed SIP endpoint mapping; no credentials are stored.
CREATE TABLE IF NOT EXISTS public.member_softphones (
 account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 endpoint text NOT NULL CHECK (endpoint ~ '^[A-Za-z0-9_-]{1,128}$'),
 PRIMARY KEY (account_id,user_id),
 UNIQUE (account_id,endpoint)
);
ALTER TABLE public.member_softphones ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.member_softphones FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.member_softphones TO authenticated;
CREATE POLICY member_softphones_owner ON public.member_softphones FOR ALL TO authenticated
USING (EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id=auth.uid() AND p.account_id=member_softphones.account_id AND p.account_role='owner'))
WITH CHECK (EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id=auth.uid() AND p.account_id=member_softphones.account_id AND p.account_role='owner')
AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id=member_softphones.user_id AND p.account_id=member_softphones.account_id AND p.account_role IN ('owner','agent')));
-- Remove assignments on membership change, including employee offboarding.
CREATE OR REPLACE FUNCTION public.clear_member_softphone() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF OLD.account_id IS DISTINCT FROM NEW.account_id OR NEW.account_role NOT IN ('owner','agent') THEN
  DELETE FROM public.member_softphones WHERE account_id=OLD.account_id AND user_id=OLD.user_id;
 END IF;
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.clear_member_softphone() FROM PUBLIC;
CREATE TRIGGER clear_member_softphone AFTER UPDATE OF account_id,account_role ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.clear_member_softphone();

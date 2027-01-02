-- Direct Meta Business App Coexistence. Existing rows stay in API-only mode.
ALTER TABLE public.whatsapp_config
  ADD COLUMN IF NOT EXISTS coexistence boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS coexistence_signup_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS coexistence_contacts_at timestamptz,
  ADD COLUMN IF NOT EXISTS coexistence_history_at timestamptz,
  ADD COLUMN IF NOT EXISTS coexistence_contacts_request_id text,
  ADD COLUMN IF NOT EXISTS coexistence_history_request_id text,
  ADD COLUMN IF NOT EXISTS coexistence_history_progress integer,
  ADD COLUMN IF NOT EXISTS coexistence_history_declined boolean NOT NULL DEFAULT false;

-- OAuth sessions are server-only and bound to the initiating admin and tenant.
-- Unused tokens can be discarded without touching the existing config.
CREATE TABLE IF NOT EXISTS public.whatsapp_coexistence_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '30 minutes',
  status text NOT NULL DEFAULT 'started' CHECK (status IN ('started','exchanging','verified','activating')),
  phone_number_id text,
  waba_id text,
  display_phone text,
  encrypted_token text
);
ALTER TABLE public.whatsapp_coexistence_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.whatsapp_coexistence_sessions FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.whatsapp_coexistence_sessions TO service_role;

-- A single transaction installs only a new config and consumes the session.
-- Unique account/phone constraints also handle races with manual setup.
CREATE OR REPLACE FUNCTION public.activate_whatsapp_coexistence(p_session_id uuid, p_account_id uuid, p_user_id uuid, p_verify_token text)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE s public.whatsapp_coexistence_sessions%ROWTYPE; result_id uuid;
BEGIN
  SELECT * INTO STRICT s FROM public.whatsapp_coexistence_sessions
   WHERE id=p_session_id AND account_id=p_account_id AND user_id=p_user_id
     AND status='activating' AND expires_at > now() FOR UPDATE;
  INSERT INTO public.whatsapp_config (account_id,user_id,phone_number_id,waba_id,access_token,verify_token,status,connected_at,registered_at,subscribed_apps_at,coexistence,coexistence_signup_started_at)
  VALUES (s.account_id,s.user_id,s.phone_number_id,s.waba_id,s.encrypted_token,p_verify_token,'connected',now(),now(),now(),true,s.created_at)
  RETURNING id INTO result_id;
  DELETE FROM public.whatsapp_coexistence_sessions WHERE id=s.id;
  RETURN result_id;
END; $$;
REVOKE ALL ON FUNCTION public.activate_whatsapp_coexistence(uuid,uuid,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.activate_whatsapp_coexistence(uuid,uuid,uuid,text) TO service_role;

-- Historical imports must never open the Cloud API 24-hour service window.
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS coexistence_source text
  CHECK (coexistence_source IN ('history','phone_echo'));
CREATE OR REPLACE FUNCTION public.track_conversation_message_times()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.coexistence_source = 'history' THEN RETURN NULL; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.sender_type = 'customer' THEN
      UPDATE conversations SET last_inbound_at = GREATEST(COALESCE(last_inbound_at, NEW.created_at), NEW.created_at)
      WHERE id = NEW.conversation_id;
    ELSIF (NEW.sender_type = 'agent' OR NEW.ai_generated) AND NEW.status IS DISTINCT FROM 'failed' THEN
      UPDATE conversations SET last_reply_at = GREATEST(COALESCE(last_reply_at, NEW.created_at), NEW.created_at)
      WHERE id = NEW.conversation_id;
    END IF;
  ELSIF NEW.status = 'failed' AND OLD.status IS DISTINCT FROM 'failed' AND (NEW.sender_type = 'agent' OR NEW.ai_generated) THEN
    UPDATE conversations SET last_reply_at = (SELECT max(m.created_at) FROM messages m
       WHERE m.conversation_id=NEW.conversation_id AND (m.sender_type='agent' OR m.ai_generated)
       AND m.status <> 'failed' AND m.coexistence_source IS DISTINCT FROM 'history')
    WHERE id=NEW.conversation_id;
  END IF;
  RETURN NULL;
END; $$;

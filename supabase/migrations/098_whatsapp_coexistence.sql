ALTER TABLE public.whatsapp_config
  ADD COLUMN IF NOT EXISTS connection_mode text NOT NULL DEFAULT 'cloud_api',
  ADD COLUMN IF NOT EXISTS coexistence_contacts_request_id text,
  ADD COLUMN IF NOT EXISTS coexistence_history_request_id text;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'whatsapp_config_connection_mode_check') THEN
    ALTER TABLE public.whatsapp_config ADD CONSTRAINT whatsapp_config_connection_mode_check
      CHECK (connection_mode IN ('cloud_api', 'coexistence'));
  END IF;
END $$;

ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS is_historical boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.track_conversation_message_times()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.is_historical THEN RETURN NULL; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.sender_type = 'customer' THEN
      UPDATE conversations
      SET last_inbound_at = GREATEST(COALESCE(last_inbound_at, NEW.created_at), NEW.created_at)
      WHERE id = NEW.conversation_id;
    ELSIF (NEW.sender_type = 'agent' OR NEW.ai_generated) AND NEW.status IS DISTINCT FROM 'failed' THEN
      UPDATE conversations
      SET last_reply_at = GREATEST(COALESCE(last_reply_at, NEW.created_at), NEW.created_at)
      WHERE id = NEW.conversation_id;
    END IF;
  ELSIF NEW.status = 'failed' AND OLD.status IS DISTINCT FROM 'failed'
    AND (NEW.sender_type = 'agent' OR NEW.ai_generated) THEN
    UPDATE conversations SET last_reply_at = (
      SELECT max(m.created_at) FROM messages m
      WHERE m.conversation_id = NEW.conversation_id AND (m.sender_type = 'agent' OR m.ai_generated)
        AND m.status <> 'failed' AND NOT m.is_historical
    ) WHERE id = NEW.conversation_id;
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.track_conversation_message_times() FROM PUBLIC, anon, authenticated;

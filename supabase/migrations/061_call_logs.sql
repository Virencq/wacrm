-- Call outcome records created by trusted voice-agent integrations.
-- The public API uses the service role and always filters by account_id.
CREATE TABLE IF NOT EXISTS call_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  provider TEXT NOT NULL DEFAULT 'external',
  provider_call_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('completed', 'no_answer', 'busy', 'failed', 'cancelled')),
  outcome TEXT,
  summary TEXT,
  transcript TEXT,
  duration_seconds INTEGER NOT NULL DEFAULT 0 CHECK (duration_seconds >= 0 AND duration_seconds <= 86400),
  started_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT call_logs_provider_id_unique UNIQUE (account_id, provider, provider_call_id)
);

CREATE INDEX IF NOT EXISTS idx_call_logs_account_created
  ON call_logs (account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_call_logs_contact_created
  ON call_logs (contact_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_call_logs_account_status
  ON call_logs (account_id, status);

ALTER TABLE call_logs ENABLE ROW LEVEL SECURITY;
-- No client-side policies: call records are written/read through the
-- account-scoped public API using the server-only service-role client.

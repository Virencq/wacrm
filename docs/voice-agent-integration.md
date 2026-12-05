# Voice-agent integration

WACRM exposes account-scoped endpoints for an external AI/GSM calling worker. The worker owns dialling, call scheduling, daily call caps, retry policy and telephony-provider control. WACRM stores the contact and call outcome for the sales team.

## API key

In WACRM, open Settings → API Keys and create a key with only the required scopes:
- \`calls:write\` — required to save call results.
- \`calls:read\` — optional, to retrieve call history.
- \`contacts:read\` / \`contacts:write\` — optional contact operations.

Store the key in the worker's server-side environment. Never embed it in browser JavaScript, Excel files, logs or source control. Revoke it if exposed.

## Save a call outcome

POST a record to \`/api/v1/calls\` after a call attempt:

    curl -X POST https://crm.example.com/api/v1/calls ^
      -H "Authorization: Bearer wacrm_live_REDACTED" ^
      -H "Content-Type: application/json" ^
      -d "{\"phone\":\"+919876543210\",\"contact_name\":\"Amit\",\"company\":\"ABC Hospital\",\"provider\":\"gsm-gateway-1\",\"provider_call_id\":\"call-2026-00001\",\"status\":\"completed\",\"outcome\":\"interested\",\"summary\":\"Asked for OT table quotation; follow up on Monday.\",\"duration_seconds\":184,\"started_at\":\"2026-12-04T10:15:00+05:30\",\"ended_at\":\"2026-12-04T10:18:04+05:30\"}"

The endpoint finds or creates the contact, stores status/outcome/summary/optional transcript/duration/timestamps, and adds a contact note when an outcome or summary is supplied. Repeated callbacks with the same account + provider + provider_call_id are idempotent.

Allowed statuses: \`completed\`, \`no_answer\`, \`busy\`, \`failed\`, \`cancelled\`. Outcome is free text; standardize values such as \`interested\`, \`not_interested\`, \`callback_requested\`, \`qualified\`, \`wrong_number\` and \`do_not_call\` in the calling worker.

## Read call records

    curl "https://crm.example.com/api/v1/calls?limit=50&status=completed" ^
      -H "Authorization: Bearer wacrm_live_REDACTED"

Optional filters: \`status\` and \`contact_id\`. Maximum page size is 100.

## Responsibility boundary

This API records outcomes; it does not place calls. The voice-agent platform must enforce the user's daily cap and schedule, observe local calling hours and consent requirements, manage the GSM modem/dialer, and avoid retrying opt-outs or \`do_not_call\` results. Use a durable queue and callback reconciliation in the voice-agent platform, not a browser timer.

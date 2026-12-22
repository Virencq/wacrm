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

## AgentsOS sales integration (migrations 061–063)

Use the **sales** endpoint for AgentsOS results, not both call endpoints.
`/api/v1/calls` remains available for other voice integrations; posting the
same physical call to both endpoints with different IDs creates two records.

### Setup

1. Apply migrations **061, 062, 063** in order (before deploying the updated
   application). Migration 063 preserves existing records and backfills
   historical AgentsOS recording links and phone opt-outs.
2. In Pipelines, make sure there is exactly one **Sales Pipeline** with
   uniquely named **New Lead** and **Qualified** stages. Other stages may
   be configured normally.
3. Make one WACRM API key for AgentsOS: `contacts:read`, `contacts:write`,
   `calls:read`, `calls:write`, `deals:read`, `deals:write`. Only
   server-side AgentsOS should store the key. Existing API keys require
   the new read scope for the new read endpoints.
4. Verify `GET /api/v1/me` and `GET /api/v1/calls/sales` return 200.
   The sales readiness check verifies the required migration and stages.

### Before a call: WACRM → AgentsOS

- `GET /api/v1/contacts?limit=100` — existing paginated customer list
  (includes `phone_opted_out_at` after migration 063).
- `GET /api/v1/deals?due=true&limit=100` — open, due CRM opportunities with
  a callable number and no recorded phone opt-out. Follow the returned
  `meta.next_cursor` until null. Without `due=true`, returns open deals
  (including opt-outs) with their customer information. Optional
  `contact_id=<uuid>` narrows the list. Requires deals:read + contacts:read.
- `GET /api/v1/calls/context?phone=%2B919123456789` — contact,
  `phone_opted_out`, up to 50 open sales opportunities (stage, assignment,
  current reminder, notes), and latest call summary with signed-in call link.
  Requires deals:read + contacts:read + calls:read.

Check the context again immediately before outbound dialling. Do **not** call
an opted-out number; an unknown contact or false opt-out flag is not proof of
consent. Fail closed on unavailable context. AgentsOS owns campaign selection,
consent validation, local calling rules, retries and deduplication of multiple
open opportunities for a single phone.

### After a call: AgentsOS → WACRM

POST `/api/v1/calls/sales` with the existing 062 payload, e.g.:

```json
{
  "account_id": "<account UUID from /api/v1/me>",
  "event_id": "<stable 64 lowercase hex characters per call/run>",
  "phone": "+919123456789",
  "stage": "qualified",
  "summary": "Hospital requires an electric OT table. Send brochure.",
  "name": "Amit",
  "company": "Example Hospital",
  "product": "Electric OT table",
  "started_at": "2026-12-17T10:15:00+05:30",
  "ended_at": "2026-12-17T10:18:04+05:30",
  "duration_seconds": 184,
  "status": "completed",
  "follow_up": "2026-12-18T11:00:00+05:30",
  "link": "https://agent.example.com/workflow/12/run/456"
}
```

Stages: `new`, `qualified`, `note`, `opt_out`. Qualifying calls create
or advance one open opportunity in Sales Pipeline, assign an available
account sales member (agents preferred; fewest open deals first) and preserve
an already scheduled reminder. Existing closed opportunities are not reopened.
The callback writes a contact note and call log atomically. The optional status,
duration and end time add accurate call attempt details; use `note` for a
non-completed attempt. A failed/non-completed attempt may omit its signed-in
run link. A completed result requires the original signed-in run link;
never send recording credentials, bearer tokens, or signed media URLs.

Retry with exactly the same event ID and payload on transient failures.
Do not regenerate event IDs. For `opt_out`, the CRM retains the phone
suppression even if the contact is later deleted or imported again. The
API does not approve subsequent opt-in; require a reviewed consent process.

#### Optional: complete an exact scheduled callback

If AgentsOS actually performed an existing CRM reminder, send a completed
`stage: "note"` event with:

- `follow_up_deal_id`: the deal ID obtained from the read endpoint.
- `expected_follow_up_at`: the exact timestamp returned by WACRM (including
  fractional seconds and timezone; do not round it).
- `follow_up`: the next requested date, or null if no next reminder is needed.

The transaction records the call and applies the reminder completion only if
that open opportunity still belongs to the same contact/account and the
expected date matches its current date. The response's
`follow_up_applied` tells AgentsOS whether it was applied. A false flag is
not a failed delivery: do not retry with a new event ID or overwrite the
employee's newer schedule. Events processed before migration 063 may not
include this flag.

### Owner and employee workflow

The Dashboard's sales command centre uses existing deals as the sole
opportunities and follow-up records. Owners/admins see account-wide totals,
unassigned and unscheduled leads, overdue work, employee performance and
recent changes. Agents see their assigned queue; use **Complete** to record
an outcome or **Schedule/Reschedule** with a reason and date. Editing the
existing deal remains available; an edit alone is not counted as completed
work. Account members can see CRM call summaries via Contacts → Calls,
which also provides the opt-out control. Viewers cannot access the call tab.

No duplicate dialler, telephony campaign, audio archive, quotations, orders,
invoices, payments or accounting module is introduced. AgentsOS owns the
telephone conversations, recordings and transcripts; ERPNext owns quotations,
orders, deliveries, invoices, receivables and accounting. WACRM deal value is
an opportunity estimate, and won deal counts are not accounting revenue.
The read endpoints are ready for the AgentsOS worker to consume; its
deployment/configuration must be updated and validated separately.

### Structured customer capture (migration 079)

The existing `POST /api/v1/calls/sales` request can optionally contain a
`customer_capture` object with ERPNext field names. Example addition to a
completed, relevant sales event:

```json
{
  "customer_capture": {
    "customer": {
      "customer_name": "Sunrise Hospital",
      "customer_type": "Company"
    },
    "contact": {
      "full_name": "Dr Sharma",
      "designation": "Surgeon"
    },
    "address": {
      "city": "Hyderabad",
      "state": "Telangana"
    }
  }
}
```

Extract only explicitly stated or confirmed values from the caller's turns.
Omit uncertain or missing fields, and do not guess tax or commercial values.
The original event's phone number remains authoritative; a number extracted
from the conversation cannot replace it. Product and enquiry stay in the
existing opportunity fields. Legacy `company`, `name`, `email`, and optional
`city`/`state` also populate drafts. Unknown/malformed optional enrichment
fields are ignored rather than preventing call receipt. The server validates
allowed field names, protects verified ERPNext records and fills only empty
draft fields. Repeated call event IDs cannot apply a second enrichment; the
existing call transaction and follow-up rules remain in force. No automatic
matching is performed between two companies, even with identical names.
Manual adjustments and confirmed duplicate merge are owner-only.

Deploy migration 079 before the updated WACRM server. The readiness endpoint
advertises `customer_capture`; the sender can retain its legacy payload.

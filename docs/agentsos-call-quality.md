# AgentOS call-quality upgrade

Apply migration 074 after the existing migration chain (through 073), on a
backed-up staging database first. The established calls/sales API and event
identity remain unchanged. Older AgentOS clients continue to work. New AgentOS
clients send optional deal_title and lead_temperature. Existing manual titles
and ratings are kept, except the generic auto-created Phone enquiry title may
be upgraded. Existing reminders are preserved; a new deal uses the explicit
timezone-qualified callback timestamp when supplied by AgentOS.

Recording links are still sign-in-only deep links. Configure the AgentOS user
portal to the reachable HTTPS frontend origin (not a backend-only tunnel or
localhost on another employee's computer). Do not put passwords, API keys or
public access tokens on recording links. Owner SSO does not authorize agents.
For employees, use the private server relay described below. Do not give employees
owner accounts to circumvent this limitation.

Smoke test:
- make a new quotation call; verify delivery 200 with a single deal and note;
- retry the same event; verify no duplicate deal or note;
- verify the assigned agent sees the deal, other agent cannot access it, and
  another account cannot retrieve it;
- verify an explicit opt-out cannot create a fresh sales reminder;
- check signed-in recording playback from the employee's actual device and
  verify unauthenticated/foreign-account access is denied.

## Employee playback (private server relay)

The sales queue and deal details now show Recording and Transcript links. The
server validates the signed-in user, current role, tenant, contact and exact
deal assignment before each request. Managers retain their AgentOS hyperlink
as a fallback. The relay uses the trusted call_logs receipt, never the editable
deal link, and AgentOS verifies the receipt against its own delivered outbox.
No employee AgentOS account or direct signed-storage link is required.

Set WACRM_MEDIA_SECRET to the same independent 64-character random lowercase
hex secret in both server environments. Set AGENTOS_MEDIA_ORIGIN in WACRM to
the trusted AgentOS backend origin, e.g. http://127.0.0.1:8000 on the same PC
(not localhost:3005). Restart the services after setting these variables.
HTTPS is required for remote backend origins. Never expose this secret to the
browser. No additional database migration is needed for this media feature.

Test: the assigned agent plays Run 39 from the linked deal, another agent and
another account receive no media, anonymous requests fail, and reassigning the
deal revokes the former agent's next request. The owner should retain access.
The relay serves the latest completed delivered call, not a full call history.
Playback is capped at 32 MiB for mixed audio and 1 MiB for transcript;
range seeking and download prevention are not supported.

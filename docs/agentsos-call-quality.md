# AgentOS call-quality upgrade

Apply migration 073 after the existing migration chain (through 072), on a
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
A separate employee media entitlement mechanism is needed if employees do
not already have appropriately scoped AgentOS accounts. Do not give employees
owner accounts to circumvent this limitation.

Smoke test:
- make a new quotation call; verify delivery 200 with a single deal and note;
- retry the same event; verify no duplicate deal or note;
- verify the assigned agent sees the deal, other agent cannot access it, and
  another account cannot retrieve it;
- verify an explicit opt-out cannot create a fresh sales reminder;
- check signed-in recording playback from the employee's actual device and
  verify unauthenticated/foreign-account access is denied.

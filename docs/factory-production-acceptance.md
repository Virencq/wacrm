# Factory CRM production acceptance

## Deployment
- Platform administration listens on port 3001; preserve existing CRM port. Verify port availability, enforce server-side administrator authorization and prevent administrative routes from being exposed through the employee application. A separate port alone is not a security boundary.
- Preserve current PostgreSQL data, migrations, authentication and RLS. Audit Supabase dependencies before replacing any component; require migration rehearsal, backup and rollback.

## Owner and employees
- Owner sees workspace-wide pipeline, employee activity, overdue and unassigned leads, targets and actual commercial figures. Employees see their assigned sales work; enforce authorization server-side, including direct API access. Configurable team size (initially three).
- Acceptance: test owner and three employee accounts, reassignment, direct object access, follow-up completion, audit history and cross-workspace isolation.

## AgentsOS integration
- Manual Android SIP softphone calls initially. No browser dialer or click-to-call requirement.
- AgentsOS owns telephony, recordings and transcription. Verify Plivo SIP recording and callback support with actual inbound and outbound calls before claiming readiness.
- Map verified provider endpoint identity to CRM employee; never infer employee from shared caller ID. Unknown identity goes to review. Use stable provider call identifiers for idempotent delivery; verify callback authentication and retry behavior. Preserve newer employee edits. Restrict recording access and provide appropriate recording notices.
- WACRM owns customer identity, leads, assignments and follow-ups. Use existing calls/sales and context contracts; extend compatibly after inspecting both repositories. Test duplicate callbacks, unknown customers, failed delivery and concurrent calls.

## ERPNext
- ERPNext owns quotations, orders, invoices and payments. WACRM displays linked commercial status and owner metrics; do not duplicate accounting. Verify document identity, permissions, currency and synchronization freshness.

## Release gates
- Windows startup and Linux production deployment; port conflict checks, health checks, restart and backup/restore rehearsal.
- Run typecheck, lint, unit and integration tests, production build, migration tests and live three-employee acceptance. Do not mark a phase complete until its tests pass.

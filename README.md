# WACRM

[![CI](https://github.com/Virencq/wacrm/actions/workflows/ci.yml/badge.svg)](https://github.com/Virencq/wacrm/actions/workflows/ci.yml)

WACRM is a WhatsApp CRM for managing customer conversations, contacts, sales pipelines, broadcasts, automations and AI-assisted replies.

It is built with Next.js, React, TypeScript and Supabase. The application can run natively on Windows; Supabase Cloud provides the database and backend services.

## Core features

- **Shared WhatsApp inbox** — manage conversations, assignments, statuses and internal notes.
- **Contacts** — tags, custom fields, Excel (.xlsx) import and duplicate handling.
- **Sales pipelines** — manage deals in a Kanban workflow.
- **Broadcasts** — send Meta-approved WhatsApp templates and track delivery.
- **Automations** — visual workflows triggered by messages, contacts, keywords and schedules.
- **AI assistance** — draft replies, optional auto-replies, human handoff and a searchable knowledge base.
- **Team access** — one login, an Owner dashboard and an Agent workspace. Existing Admin and Viewer memberships keep their permissions. New invitations are for Agents.
- **Public API** — scoped API keys for integrations and automation.
- **MCP server** — connect supported AI clients through the Model Context Protocol.
- **Sales command centre** — owner-wide and employee-specific follow-up queues, assignments and recorded activity.
- **AgentsOS integration** — account-scoped CRM context and opportunities, idempotent call results, follow-up reconciliation and signed-in recording links. AgentsOS owns calls; ERPNext owns commercial transactions.

## Technology

- Next.js App Router, React and TypeScript
- Supabase: PostgreSQL, Auth, Storage, Realtime and Row Level Security
- Meta WhatsApp Cloud API
- Tailwind CSS

## Quick start

Requirements: Node.js 22.12.0 or newer, npm, and a Supabase project.

```powershell
git clone https://github.com/Virencq/wacrm.git
cd wacrm
Copy-Item .env.local.example .env.local
npm ci
```

Edit `.env.local` and configure the Supabase URL, public key, service-role key, encryption key and Meta App Secret. Do not commit this file or expose server-side secrets to browser code.

Apply the Supabase migrations (including 061 through 080 for AgentsOS, the sales command centre and ERPNext customer master) **before** starting the updated application:

```powershell
npx supabase login
npx supabase link --project-ref YOUR_PROJECT_REF
npx supabase db push
```

Start the development server:

```powershell
npm run dev
```

Open http://localhost:3000.

## Company Protection

Apply [071](supabase/migrations/071_company_protection.sql) after 070 before starting the updated app. Run [the rollback checks](supabase/ci/verify-sales-workspace.sql) on a disposable migrated Supabase database. Verify with two agents and an owner. Reassign both the last open deal and any assigned chat, then check the previous agent loses access to customer details. Past deals and linked call history can remain visible to their assigned employee. Owners and existing admins retain management permissions. Review old admin memberships before rollout.

- **Dashboard → Company Protection** shows the oldest 25 pending loss requests and latest 30 events. Agents request a loss with a reason. Approving closes the open deal if the assignment still matches. Dismissing leaves it unchanged. The dashboard refreshes every minute. Events include account changes, transfers, deal outcomes, customer phone changes and WhatsApp flags. They do not cover all reads or exports.
- **Overdue returns** default to off. With pg_cron enabled, the owner can choose 24, 48, 72 or 168 hours after a missed follow-up. Every 15 minutes up to 200 open agent deals return to their owner across workspaces. This includes existing overdue deals. Requests awaiting review from the assigned agent are skipped. The agent's open or pending chat moves when they have no other open deal for that customer. Turning this off stops future returns for this workspace.
- Agents can see customers through open deals or open/pending chats assigned to them. Managers handle contact creation, Excel import, identity edits and broadcasts. Thread history follows chat assignment. An unassigned thread can be used by an agent with an open deal. Closing a chat-only assignment removes customer detail access. Use owner-controlled ERPNext quotes for payment details.
- The dashboard send route blocks recognizable payment strings and flags likely Indian mobile numbers for owner review. These indicators can be mistaken. They do not inspect attachment contents, QR images, other apps or integration traffic. Assigned information can still be copied. Do not use a flag alone to infer misconduct.
- **Settings → Team members → Transfer work** moves active deals and chats. Select removal to end workspace membership. Verify counts and any remaining unassigned work. Revoke external access separately (Plivo, email, AgentOS, ERPNext and company devices), rotate any shared credentials and review existing sessions. Preserve the employee's auth record to keep historical references.

## Sales handoff

Apply [migration 068](supabase/migrations/068_sales_handoff.sql) after 067. Under **Settings → Team members**, an owner or admin can choose **Transfer work** beside another agent or admin. Review the counts and select an agent, admin or owner in this workspace. The transfer moves all currently open deals and open or pending chats. Deal ratings and follow-up dates stay in place. Closed deals retain their historical assignees.

**Also remove this member** is off by default. When selected, removal and transfer run in one transaction. The normal removal process clears residual chat assignments, including closed chats. If counts change, reopen the preview. The separate removal action remains available for immediate access revocation and leaves outstanding assignments unassigned. Use a test database for the rollback checks in `supabase/ci/verify-sales-workspace.sql`.

## ERPNext customer master

Owners can link several WACRM contacts to the same ERPNext Customer, mirror verified contact and address fields, and refresh approved links while preserving WhatsApp and sales history. Apply migrations 078–079 and see [customer master setup](docs/erpnext-customer-master.md). ERPNext remains authoritative for the verified commercial master. Local drafts are populated from relevant calls; identical company names stay separate unless the owner explicitly merges drafts.

## Quotations

Use **My leads → Quote** to start from a deal or **Quotes → General price list** to look up a selling price. Owners review exceptions on the CRM dashboard. See [ERPNext quotation setup and pricing policy](docs/quotations.md) before enabling submission. This integration can create submitted documents in ERPNext.

## Factory sales monitoring

For remote access follow the [single-host Cloudflare setup](docs/cloudflare.md).

On Windows, follow the [upgrade and startup steps](docs/windows-setup.md). Sign in at http://localhost:3000/dashboard. Owners open **Daily report & targets** from the dashboard.

Only one WACRM server is needed. Before switching, stop the previous launcher and any separately started monitoring process. Existing accounts and sales data are unchanged.

Employees sign in on port 3000 and land on **My leads**. Only their assigned open deals appear. Apply migration 080 for requirement-first cards with recorded enquiry, customer location and quotation state. Due follow-ups come first, then later today (IST), unscheduled leads and future appointments. Hot leads take priority within each of the first three groups. Future appointments stay chronological.

Select a rating next to a name after speaking with the buyer. Use Hot for a quote or buying decision, Warm for active comparison, Cold for no current plan. New and existing leads start as Not rated. Rating and follow-up dates are independent. Use Schedule follow-up to enter a note and date, Record outcome to complete an appointment, or Deal to mark it won or lost. The phone number is for manual calling and is hidden on opted-out cards.

The [daily owner report](docs/owner-brief.md) uses migration 065 and includes targets, deal risks, loss analysis and optional read-only ERPNext figures. Refresh for updated results. Manual softphone calls only appear in the AgentsOS count after synchronization. Wins count CRM deals, not ERPNext payments. Run `node --test scripts/*.test.mjs` for local access tests. See [production acceptance](docs/factory-production-acceptance.md) for live checks.

## Native Windows setup

For a production-style Windows 10/11 installation using PowerShell and Supabase Cloud, follow [docs/windows-setup.md](./docs/windows-setup.md). This setup does not require Docker or WSL.

The Windows start script binds to localhost by default. Configure a secure HTTPS reverse proxy or tunnel before enabling remote access or Meta webhooks. Do not expose port 3000 directly to the public internet.

## Documentation

- [Native Windows setup](./docs/windows-setup.md)
- [Public REST API](./docs/public-api.md)
- [AI voice-agent integration](./docs/voice-agent-integration.md)
- [MCP server](./docs/mcp.md)
- [WhatsApp connection troubleshooting](./docs/whatsapp-connection-troubleshooting.md)
- [Multiple WhatsApp Business Accounts](./docs/multi-waba.md)
- [Authentication emails](./docs/auth-emails.md)

## Development checks

```powershell
npm run lint
npm run typecheck
npm test
npm run build
```

## Security

Apply migration 064 before onboarding employees. In the browser, agents can work on their own deals and see calls linked to those deals. Owners and admins manage assignments, unassigned work, unlinked call records and deletion of contacts and deals. Viewers no longer have direct deal access. Apply 071 for assigned contact, note and inbox access and the owner review queue. Keep service-role credentials and integration API keys off employee machines. Test permissions with real accounts after migration.

Remote monitoring limits password submissions to five per verified Access email per 15 minutes per process. Successful login clears the counter. Enforce MFA at the identity provider and configure rate limits in Supabase Auth for the main CRM.


Never commit `.env.local`, API keys, service-role credentials, WhatsApp tokens or encryption keys. Report security vulnerabilities privately through [GitHub Security Advisories](https://github.com/Virencq/wacrm/security/advisories/new).

## License

This repository is distributed under the MIT License. See [LICENSE](./LICENSE).

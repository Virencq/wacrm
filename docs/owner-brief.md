# Factory morning review

Run migrations through 065 on a staging copy before upgrading the server. Back up the database and verify that a separate restore opens before applying the production migration. Restart the factory launcher with the build flag. The employee dashboard stays on 3000. Use port 3001 locally or the [Access-protected owner site](cloudflare.md) from a phone.

## Morning routine

1. Review the first ten deals needing attention. The total counts each open deal once when it is overdue, unassigned, or has no follow-up date and no deal update in seven days. Follow phone opt-outs. Use **Open WACRM** to reassign work or schedule a follow-up.
2. Under **Team**, set each agent's recurring daily targets for completed follow-ups and INR value won. Zero clears a target. Only owners can save targets. Today starts at midnight in India. Refresh the page for updates. No digest is sent outside WACRM.
3. Under **Results**, compare the selected rolling period. Win rate is wins divided by wins plus losses. Open deals are excluded. Current assignees receive deal credit. The employee who completed the follow-up receives activity credit. Scores use CRM records, not collected revenue. AgentsOS calls are counted across the workspace because the shared calling number does not identify a salesperson.
4. Select a loss reason before marking a deal lost. The competitor field is optional. Historical losses without reasons appear as Unrecorded.
5. Under **Collections**, review the ten customers with the highest overdue amounts. Confirm balances in ERPNext before contacting customers.

## ERPNext connection

Optional, owner only. Use a dedicated read-only ERPNext API user with access to the correct company and all its Quotations, Sales Invoices and Payment Entries. Restricted record visibility may understate totals. In the factory server's private .env.local, set these values and restart. Never use a NEXT_PUBLIC prefix or commit credentials.

```dotenv
WACRM_ERP_ACCOUNT_ID=replace-with-wacrm-account-uuid
WACRM_ERP_URL=https://erp.neway.asia
WACRM_ERP_COMPANY="replace with exact ERPNext company"
WACRM_ERP_KEY=replace-locally
WACRM_ERP_SECRET=replace-locally
```

Use the workspace account ID, not the owner's profile ID. Verify the example hostname before entering credentials. Use a separate deployment for another company. No data is written back. Requests use HTTPS, reject redirects and time out after five seconds. Results reaching 5,000 records per list are treated as unavailable.

- Quotes use submitted records dated in the selected Indian calendar days, including today. Ordered means the quotation currently has status Ordered. Partial orders are excluded from the numerator.
- Receipts are submitted customer Receive payment entries in the same period, including advances. They exclude refunds and other payment mechanisms. Mixed receiving currencies or a failed payment query show Unavailable.
- Outstanding is the sum of positive submitted invoice balances across all dates. Past due uses invoice due dates before today. These gross balances exclude credits and unapplied payments. Mixed invoice currencies disable the financial panel. Reconcile against ERPNext before relying on the report.

## Verification

Run `node --test scripts/*.test.mjs` and `npm test`. Run the migration workflow in a disposable Supabase environment. Verify target writes as an owner, denial as an agent, two separate workspaces, and one known quotation, receipt and overdue invoice against ERPNext. Test actual phone access via Cloudflare and confirm the sales account cannot view the owner site.

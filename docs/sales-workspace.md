# Sales workspace

Agents see Today’s work, WhatsApp, My customers and Quotations in the main menu. Today’s work includes follow-ups; the existing /follow-ups route remains available for bookmarks. The assigned lead queue shows workload counts, a date or rating filter, and a recommended next lead. Migration 080 makes the customer requirement the main headline rather than their phone number; when no specific title is recorded it highlights the original enquiry text for confirmation. The next line shows known company, buyer, designation, city/state and phone, followed by the deal stage, latest quotation state and last follow-up. Quotation status reflects ERPNext request issuance, not whether the PDF was sent. Missing details are not invented; agents can open the full enquiry and deal editor. Calling, WhatsApp, quotations and outcome recording remain visible. Use Record outcome to schedule a next step or open the existing quotation/deal editor after saving. Order confirmed and Not interested do not automatically change deal status. Detailed personal activity is expandable. The WhatsApp button on a lead opens its authorized conversation. A call button opens the AgentsOS phone panel when the customer has not opted out. At call end the queue refreshes without opening an outcome form. AgentsOS delivers available recording, transcript and call details asynchronously; the employee can still choose Record outcome or Schedule follow-up explicitly. The queue also refreshes periodically while visible.

Free-form messages sent through the dashboard add the agent name and workspace name as a signature. Approved WhatsApp templates remain unchanged. Other integrations retain their existing sending behavior.

Owners and admins can see Team performance on the dashboard. Counts use IST. Replies count agent messages, waiting chats count conversations awaiting a reply, and calls count completed call records with the agent's user ID. Quotes count issued requests by author. Wins count distinct deals marked won by the actor. Flags count recorded payment blocks and phone-number indicators. Unattributed manual calls and AgentOS calls recorded against another user cannot be credited to the agent automatically.

Apply migrations through 080 (including 073 after 072). Verify with two agent accounts and an owner in a test workspace. Check chat assignment, signed text, templates, opt-outs and daily counts before production use. Existing protections from migration 071 remain in effect.

## Regression checks for the agent workspace

- Confirm product title is the headline on mobile and desktop, generic phone enquiries show the recorded enquiry, same-name customers in different cities show the correct location, and the latest quote state and follow-up appear without expanding the card.
- Sign in as each of two employees. Verify that the lead cards, enquiry notes, chat and quotation links expose only assigned customer records; verify the owner dashboard remains intact.
- Check due today vs overdue across midnight IST; check all date and temperature filters and more than 25 leads.
- Record No answer, Interested, Quotation requested and Negotiation; confirm future date is required and the note is persisted. Verify quotation redirects only after a successful save. Verify Order confirmed and Not interested open the existing deal editor without automatically changing deal status.
- Confirm unscheduled leads can be scheduled, phone opt-outs suppress calling, and the existing direct follow-ups route still loads with the due filter.
- Expand More sales activity; if it is unavailable, verify migration 073 is applied and inspect the browser console RPC error code. An unavailable activity count does not prove that any specific migration is missing.

## Sales execution dashboard (migration 082)

Apply migration 082 after 081. The assigned queue now displays exact whole-queue counts for today's new open deals, hot leads, due follow-ups, previous-day overdue tasks, future callbacks today, latest-revision issued quotations and quotes needing attention (pending, issuing or review). Each count opens the corresponding server-side filter. Counts overlap and are not additive. Older deployments still render the original queue without the new metrics.

Cards show the last issued quotation total before GST (not a unit price), validity, latest completed deal-linked call summary, last recorded activity and a rule-based recommended action. A pending revision does not overwrite the last issued amount. Customer type is shown when captured by the customer master. Quantity and requested purchase timeline remain in recorded enquiry text; neither is guessed. The existing ERPNext catalogue, WhatsApp quick replies, approval workflow and deal editor are reused.

Agents can view their own configured daily follow-up and won-deal INR targets. Won deal value is CRM deal value, not invoiced revenue. All deal, call and quotation reads retain assignment and tenant RLS; target access is a no-argument caller-scoped function, not direct team-target access. Verify the migration smoke test and test the mobile layout with an agent account before deploying.

## Compact dashboard refinement

The sales cards show missing company/city, stronger rating colours, and request-based next-step suggestions. Recorded quote requests never bypass owner approval or opt-outs. Recording and transcript buttons use the existing assignment-authorized media endpoint; the signed-in AgentOS link remains under more actions. Media still requires the configured AgentOS media integration.

The owner command centre shows open/hot/due/unassigned counts, team period performance, and existing quotation totals/pending approvals before the queue; advanced workspace tools are expandable. The sidebar displays the stored account name for both roles. Owners can change that name in Settings → Members; no installation-specific company name is hard-coded.

Company Protection reads loss reviews and then the referenced deals separately under existing RLS instead of relying on a cached PostgREST relationship. On failure the owner sees the affected read and database error code rather than a claim that migration 071 is necessarily missing. Verify the deployed migration and schema cache if errors persist. This refinement introduces no database migration beyond the already-required migration 082.

### Browser phone gateway

For browser calls, `WACRM_SOFTPHONE_ORIGIN` identifies the server-to-server AgentsOS API. If this is a loopback address or differs from the browser-facing hostname, set `WACRM_SOFTPHONE_PUBLIC_ORIGIN` to the exact public HTTPS origin configured as `PLIVO_SOFTPHONE_PUBLIC_ORIGIN` in AgentsOS. For example, the API can remain `http://127.0.0.1:8000` while the browser gateway is `https://agentos.justlast.in`. The browser session response must match the configured gateway origin and session path before WACRM releases the one-time session token. Restart WACRM after changing its environment.

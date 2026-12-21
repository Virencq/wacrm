# Sales workspace

Agents see Today’s work, WhatsApp, My customers and Quotations in the main menu. Today’s work includes follow-ups; the existing /follow-ups route remains available for bookmarks. The assigned lead queue shows workload counts, a date or rating filter, enquiry notes where accessible, and a recommended next lead. Use Record outcome to schedule a next step or open the existing quotation/deal editor after saving. Order confirmed and Not interested do not automatically change deal status. Detailed personal activity is expandable. The WhatsApp button on a lead opens its authorized conversation. A call button opens the device dialer when the customer has not opted out. Desktop users can continue using the displayed number with their softphone.

Free-form messages sent through the dashboard add the agent name and workspace name as a signature. Approved WhatsApp templates remain unchanged. Other integrations retain their existing sending behavior.

Owners and admins can see Team performance on the dashboard. Counts use IST. Replies count agent messages, waiting chats count conversations awaiting a reply, and calls count completed call records with the agent's user ID. Quotes count issued requests by author. Wins count distinct deals marked won by the actor. Flags count recorded payment blocks and phone-number indicators. Unattributed manual calls and AgentOS calls recorded against another user cannot be credited to the agent automatically.

Apply migration 073 after 072. Verify with two agent accounts and an owner in a test workspace. Check chat assignment, signed text, templates, opt-outs and daily counts before production use. Existing protections from migration 071 remain in effect.

## Regression checks for the agent workspace

- Sign in as each of two employees. Verify that the lead cards, enquiry notes, chat and quotation links expose only assigned customer records; verify the owner dashboard remains intact.
- Check due today vs overdue across midnight IST; check all date and temperature filters and more than 25 leads.
- Record No answer, Interested, Quotation requested and Negotiation; confirm future date is required and the note is persisted. Verify quotation redirects only after a successful save. Verify Order confirmed and Not interested open the existing deal editor without automatically changing deal status.
- Confirm unscheduled leads can be scheduled, phone opt-outs suppress calling, and the existing direct follow-ups route still loads with the due filter.
- Expand More sales activity; if it is unavailable, verify migration 073 is applied and inspect the browser console RPC error code. An unavailable activity count does not prove that any specific migration is missing.

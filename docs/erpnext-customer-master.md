# ERPNext customer master (migration 078)

ERPNext is authoritative for approved commercial customer details. WACRM
retains its existing contact UUIDs, phone/WhatsApp identities, opt-outs,
conversations, activities, deals and quotations. A new ERPNext customer
mirror is unique by workspace and ERPNext document name. One CRM contact
has one selected commercial customer for now; multiple contacts may share
that customer, and it may have multiple linked addresses.

## Setup

Test on a disposable database and ERPNext test site first. Apply all
migrations through 078 before starting WACRM. Existing quotations can still
resolve the legacy `Customer.custom_wacrm_contact_id` when no new link exists.
Do not remove that custom field until the owner has verified every link.
New links supersede the old lookup and always recheck that the precise
ERPNext customer is active when quoting.

The existing `WACRM_ERP_ACCOUNT_ID` and HTTPS `WACRM_ERP_URL` bind this
integration to a single intended ERPNext site and workspace. Configure a
separate restricted **read-only** ERPNext API user for Customer, Contact and
Address (recommended):

```dotenv
WACRM_CUSTOMER_KEY=server-only-key
WACRM_CUSTOMER_SECRET=server-only-secret
```

If both are omitted, the existing quotation credential is used; it must
have the required read privileges. Never expose credentials to employees
or commit them. No ERPNext write permission is required. ERPNext Customer
masters can be shared by selling companies; scope the ERPNext API user's
Customer permissions to the intended customers.

## Owner workflow

1. Open a WACRM contact → **ERP customer**.
2. Search the ERPNext customer name or ID. Choose the correct active record.
3. Optionally enter the exact ERPNext Contact ID for the same person and
   additional ERPNext Address IDs (one per line). The Customer's primary
   address is imported automatically. Contact and Address dynamic links are
   checked against the selected Customer. If a contact cannot be verified,
   no snapshot is saved. No name or phone is guessed.
4. Select **Link & synchronize**. The owner can link another WACRM contact
   to that same Customer without creating another Customer. Existing
   WhatsApp and telephone identities are never overwritten.
5. Refresh the approved link manually, or opening the tab after 24 hours
   refreshes it automatically. Last successful timestamps are displayed;
   failed reads preserve the previous snapshot. Additional addresses
   imported earlier are retained as timestamped snapshots; newly added
   non-primary ERP addresses need their exact IDs entered. To remove a stale local
   address snapshot, edit the existing link and omit its ID; this never deletes
   an ERPNext Address. ERP document renames and reassignment require owner review.
6. Issue quotations via the existing flow. New links are resolved from
   assigned contacts; the same ERPNext Customer can be used for each.
   Changing a pending quote's customer requires rejection and revision.

## Field contract and limits

Mirrored fields use ERPNext fieldnames and values as supplied by the live
document (not labels, inferred GST data or WACRM-specific spellings).
`erp_customers.fields`, `erp_customer_contacts.fields` and
`erp_customer_addresses.fields` contain explicitly allowlisted snapshots.
The allowlist is in `src/lib/customers/erp-master.ts` and includes Customer,
Contact and Address identity, classification, tax/GST/PAN, pricing/payment
defaults, primary links, contact phone/email child rows, and address type,
postal and primary/shipping flags. Frappe/India Compliance versions may
omit fields or use additional custom fields. Missing fields are not
invented; compare your live DocTypes and extend the allowlist deliberately
if required.

New enquiries remain unqualified phone-based CRM contacts until the owner
links a live Customer. No automatic ERPNext Customer creation, modification,
deletion, merging, two-way GST editing or broad background polling is
enabled. Update master data in ERPNext, then synchronize. ERPNext continues
to calculate taxes and own commercial documents. No finance or customer
master browse access is granted to agents. A narrowly scoped RPC lets
quotations resolve an assigned contact's chosen customer ID.

## Acceptance on your ERPNext installation

- Compare the actual Customer, Contact and Address fields, including the
  installed GST/PAN extensions, with the allowlists.
- Link two contacts to one test hospital and two addresses. Confirm just
  one mirror entry, two contact links, unchanged timeline and phone IDs.
- Try unrelated Contact/Address, disabled Customer, missing permissions,
  bad credentials, immutable history and failed refresh.
- With two agent accounts and an owner, verify assigned quotes resolve
  correctly, unassigned lookup returns null and financial fields are
  owner-only. Test a pending quote after relinking and verify outgoing PDF
  customer and billing address in ERPNext.
- Verify existing contact-only links continue to resolve and gradually
  migrate them to the new master.

Run `npm test` and `npm run typecheck`, plus the sales verification SQL on
a disposable database, before enabling the integration in production.

## Customer drafts and manual duplicate handling (migration 079)

Migration 079 adopts the same data model before ERPNext verification:
Customer may have a local UUID with no ERPNext document name; Contact
remains the telephone-specific record; Address has its own local UUID until
verified. Existing contacts with a recorded company are backfilled as
separate drafts unless already linked. New relevant completed AgentsOS calls
create/enrich a draft transactionally. Existing call receipt idempotency,
contact IDs, phone numbers and conversation history are retained.

**No name-based matching.** Sunrise Hospital in Hyderabad and Sunrise
Hospital in Jaipur remain distinct even if the names match exactly.
Owners can open Contacts → ERP customer, review or edit draft fields, and
expand **Manually merge a duplicate**. Search for the desired destination,
review city/state and local or ERPNext ID, and explicitly confirm. Merge moves
customer links, not people or conversation histories. The archived source
retains its fields and original address snapshots; conflicting values on
the destination are not automatically overwritten. Draft-to-draft merges
retain each contact's address. Drafts may merge into a verified Customer,
but no unverified draft values are written into ERPNext. Two different
verified ERPNext customer IDs cannot be merged here. Reconcile those in
ERPNext first. There is no one-click undo; check the destination before merging.

Owners can also explicitly link a draft to an existing verified ERPNext
Customer. All the draft's linked people then point to that master; captured
person information stays unverified unless the corresponding ERPNext Contact
is provided. Agents can see only a nonfinancial summary for assigned phones.
Draft creation in ERPNext itself still requires the owner's commercial process.

AgentsOS can send `customer_capture` as described in
[voice-agent integration](voice-agent-integration.md). Legacy company/name/email
fields are already used; richer transcript extraction requires the sender
to populate this object. No speculative extraction from old call summaries
is performed. Automated capture fills draft blanks only, never changes
verified master data or caller phone identity, and does not merge companies.

# Neway quotations

## Sales workflow

1. From **My leads**, choose **Quotes** for the searchable general price list, or **Quote** next to an assigned opportunity to prepare an offer. Existing contacts must be linked to ERPNext before issuing.
2. Start at list price. Add all products and accessories, check quantities and choose a discount only when requested. The preview shows INR before GST.
3. Review and confirm. A standard eligible quote goes to ERPNext immediately. Exceptions wait for the owner. The internal discount reason is never included in the ERPNext customer terms.
4. Open quotation history to download the submitted ERPNext PDF. Verify recipient, prices, GST, validity, freight and terms before sharing it manually. WACRM does not send a WhatsApp message automatically.
5. A successful issue sets a follow-up in 48 hours unless an earlier reminder exists, the contact opted out by phone, or the deal is no longer open and linked to that customer.

| Request | Result |
|---|---|
| 0 to 2% inclusive | Standard issue |
| Above 2% through 4% | Reason required |
| Above 4% or above a lower item limit | Owner approval |
| Credit, special terms, customization, free accessories, freight concessions or special pricing | Owner approval and printed exception text |
| Below the item floor | Blocked, including for the owner. Review ERPNext pricing first. |

The discount applies uniformly to the quote. Round each unit price to paise before multiplying by the quantity. Special terms are printed text. They do not create credit schedules, free stock lines or freight adjustments in ERPNext. Use the ERPNext commercial review process for any accounting or inventory changes. The owner should reject terms that require such changes before issuing through WACRM.

## Owner

Use **Quotations and approvals → Needs attention** in the CRM. Port 3001 links to this page and reports pre-tax discounts on the latest issued revision per deal in the selected period. Sign in to the CRM separately if needed. Only the workspace owner can approve or reject. A rejection requires a reason. A fresh request on the deal creates a new revision. ERPNext assigns a new number. Issuing a revision does not cancel the previous ERPNext document. Handle superseded documents in ERPNext.

## Configure on a test site first

Apply migrations through 067, restart the updated server, and use a test ERPNext company. Existing reporting keys remain read-only. Provide a separate restricted server credential for reading Item Price, Customer and Quotation, and for creating, submitting and printing quotations. Do not grant sales staff access to this credential or the confidential pricing fields. Configure the ERPNext user for only the intended company and price list.

Set the following on the factory server in .env.local. Replace all examples. The first three settings are shared with the owner report. Never commit secrets.

```dotenv
WACRM_ERP_ACCOUNT_ID=your-workspace-uuid
WACRM_ERP_URL=https://erp.neway.asia
WACRM_ERP_COMPANY="exact ERPNext company"
WACRM_ERP_PRICE_LIST="General Selling"
WACRM_QUOTE_KEY=server-only-key
WACRM_QUOTE_SECRET=server-only-secret
WACRM_QUOTE_FORMAT="approved GST print format"
WACRM_QUOTE_TERMS="approved standard quotation terms"
```

Configure the following ERPNext custom fields with access restricted to the owner and integration account.

| DocType | Field | Purpose |
|---|---|---|
| Item Price | custom_wacrm_max_discount | Percent from 0 to 4. Set 4 for normal items. Zero requires approval for any discount. |
| Item Price | custom_wacrm_floor | Confidential positive INR unit floor before tax, no more than the list price. |
| Customer | custom_wacrm_contact_id | Unique Data field matching the WACRM contact UUID. |
| Quotation | custom_wacrm_id | Unique Data field for the WACRM request UUID. Readable through the integration API. |

Use one active general INR selling rate per item, with a UOM and no customer or batch-specific price. Keep the configured price list within 500 rows. ERPNext must supply tax lines through its configured defaults and preserve the quoted prices and terms. The validity date is the Indian issue date plus 15 days. Confirm the tax calculation, addresses, GSTIN, HSN, numbering series, bank details and printed terms against your approved format in ERPNext. WACRM checks that tax rows exist, not the legal accuracy of the tax configuration.

## Failure handling and acceptance

A draft mismatch or uncertain response puts a hold on further revisions. In **Needs attention**, search ERPNext by the request UUID. **Check submission** verifies the matching submitted document without creating another one. Review unresolved drafts in ERPNext. **Close failed request** requires a reason and an absence check. If a server crash leaves a request issuing without a matching document, have a database administrator investigate before changing state. Never blindly retry submission.

Test two agents and an owner. Check list, 2%, 2.01%, 4%, 4.01%, a stricter product cap, a blocked floor, rejection and revision, reassignment, earlier callbacks, a duplicate click and a simulated lost response. Compare one submitted PDF and the owner discount totals with ERPNext before enabling production credentials.

# Direct Meta WhatsApp Business app coexistence (opt-in preview)

This is a separate onboarding route, not a replacement for a working API-only
number or a solution-provider account. Your existing phone, chats, CRM data,
and stored configuration are unchanged by default. A number already registered
only for Cloud API (including an API-only Plivo number) is **not** the input to
this onboarding flow. Use a separate test workspace and eligible WhatsApp
Business app number. Do not deregister a working number or delete a provider.

## Meta prerequisites

Follow Meta's [onboarding WhatsApp Business app users guide](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users/).
Use your own eligible Meta app, approved business/Tech Provider or Solution
Partner setup as applicable, Advanced Access/App Review for the required
permissions, and a valid Facebook Login for Business configuration for WhatsApp
Embedded Signup. The app and configuration IDs are not WABA or phone IDs.
Code cannot grant developer access, bypass Meta restrictions, or make an
ineligible number eligible. Approval must be obtained through Meta.

1. Configure the official JavaScript SDK for your HTTPS website origin
   (allowed domains and redirect settings in Meta). Configure Embedded Signup
   for WhatsApp Business app onboarding with session info version 3.
2. Set the app's WhatsApp webhook callback to
   `https://YOUR-WACRM-HOST/api/whatsapp/webhook`, with the server-side verify
   token below. Subscribe to `messages`, `history`, `smb_message_echoes`,
   `smb_app_state_sync`, and `account_update` as applicable. Leave other
   existing webhook fields enabled. The app-specific signing secret must match.
3. Back up phone chats before trying this. Use the latest WhatsApp Business
   app on the phone, and follow Meta's instructions in the signup window.
   Coexistence can affect linked devices and app features. Meta controls
   eligibility, rate limits, history availability and import consent.

## WACRM setup

Apply SQL migrations 098 and 099 in order to a disposable Supabase workspace
first. They add coexistence fields, short-lived service-role-only signup state,
history tagging, and additional workspace data-loss guards. Do not run destructive
database resets. Keep the current database backup and existing encryption key.

Set these variables **on the server only** in `.env.local`:
```dotenv
META_COEXISTENCE_ENABLED=false
META_APP_ID=<your own approved Meta app ID>
META_COEXISTENCE_CONFIG_ID=<Embedded Signup configuration ID>
META_COEXISTENCE_APP_SECRET=<same app's secret>
META_COEXISTENCE_VERIFY_TOKEN=<random webhook verification token>
META_COEXISTENCE_GRAPH_VERSION=v27.0
# add the exact coexistence app secret to your existing comma-separated list:
META_APP_SECRET=<existing secret>,<coexistence app secret>
```
Preserve existing secrets and ENCRYPTION_KEY. No tokens in the browser, git,
screenshots or support messages. Set the flag to true only for the intended
test deployment; use the Graph version supported by your app. Restart WACRM.
In Settings → WhatsApp, choose **Keep your WhatsApp Business number**,
**Prepare Meta signup**, then **Connect existing WhatsApp Business number**.
Enter the phone through Meta's Business app onboarding flow. After the code is
exchanged on the server and the WABA/phone permissions and coexistence mode are
verified, review the displayed number. Activate explicitly. An existing config
(even disconnected) is never overwritten by this screen.

## Verification, consent and rollback

- Test coexistence connection first; this checks Meta phone metadata, not
  message delivery. Verify a synthetic inbound message and one app-originated
  outbound message appear exactly once in the CRM, then a CRM reply reaches the
  phone. Do not test with real customers.
- Contacts and chat history are optional separate actions. Only ask once within
  the 24-hour window (conservatively measured from signup start). Confirm history
  sharing on the phone. Meta may return a request ID but this is not completion.
  History is passive; it never starts an AI reply, flow, automation, notification
  or API customer-service window. Contact removals do not delete CRM records.
- Import covers supported one-to-one messages received from Meta. Group chats,
  unsupported history edits/revocations, older media placeholders and complete
  media recovery are not implemented. Imported media is not copied to a public
  bucket. Large real-world history batches and live cross-device behavior remain
  to be tested; a progress percentage is Meta's reported value, not proof of
  complete import. Phone contact import requires explicit consent.
- Before activation, discard local signup state. If Meta already completed
  onboarding in the popup, local discard alone does not disconnect it: use
  WhatsApp Business → Settings → Account → Business Platform → Disconnect
  Account. After activation, disconnect there first. The signed lifecycle
  callback marks the config disconnected and removes usable stored credentials.
  Only then use the ordinary local reset in settings if desired. The reset
  never deregisters a phone or deletes chat data. Do not disable the feature
  until disconnection is confirmed; disabling it alone is not remote rollback.
- Never register/deregister with the API-only registration endpoints for a
  coexistence number. This flow does neither. Keep the old working provider
  unchanged until direct Meta acceptance is proven on the separate number.

## Test commands

From the existing WACRM checkout (Windows or Linux):
```sh
git pull --ff-only origin main
npm ci
npm test
npm run typecheck
npm run build
```
The focused suites simulate Meta and the database; they do not use real
credentials, call Meta or send messages. The optional isolated database fixture
`supabase/tests/coexistence-isolated.mjs` runs with
`@electric-sql/pglite` installed in a separate temporary test directory;
copy the fixture and the 098 migration into the same relative structure there.
It verifies rerunnable SQL, service-role permissions, tenant isolation, uniqueness
and passive history/session timestamps. It is not a full hosted Supabase migration
rehearsal. Native Windows, actual app approval, real SDK login, actual webhook
delivery, and historical import volume remain acceptance tests.

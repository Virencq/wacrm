# Connect an existing WhatsApp Business App number

This integration uses Meta Embedded Signup and Cloud API coexistence. The
Business App and supported linked devices can continue using the same number.
Meta determines eligibility. WACRM does not store or scrape a Web session.

## Requirements

- An updated WhatsApp Business App and access to the phone.
- A Meta Solution Partner or Tech Provider setup with the necessary app
  permissions and Embedded Signup configuration. See [Meta's requirements](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users).
- A public HTTPS WACRM webhook and the matching Meta app secret.
- Apply migration 098 before deploying this version.

## Server configuration

Set META_APP_ID, META_APP_SECRET, META_EMBEDDED_SIGNUP_CONFIG_ID and
META_WEBHOOK_VERIFY_TOKEN in the server environment. Use the same Meta app
for signup and webhook signature verification. Enable WhatsApp Business App
onboarding in the signup configuration. Configure allowed domains and
redirects for the actual WACRM origin.

Configure the callback as `https://YOUR_HOST/api/whatsapp/webhook` with the
same verify token. Subscribe the app to the WhatsApp Messaging account fields
`messages`, `smb_message_echoes`, `smb_app_state_sync`, `history` and
`account_update`. Check Meta's dashboard for current subscription requirements.
Keep app secrets and tokens out of client code.

## Connect

1. Open Settings → WhatsApp → Connect existing Business number.
2. Complete Meta's signup in the browser and on the Android Business App.
   Existing WACRM configuration is replaced only after confirmation.
3. Verify incoming messages and phone-sent replies in the shared inbox.
4. Once webhook subscriptions are active, request contacts and optionally
   shared history in the same settings panel. Meta allows each request once,
   within 24 hours of onboarding. The business must consent to history sharing.
   A request ID means acceptance, and does not guarantee history was shared.

History excludes groups and may be incomplete. Meta limits historical media
availability. Historical messages do not trigger automations or open the
24-hour customer service window. API sends remain subject to Meta pricing,
templates and customer service rules. Use Meta's dashboard and WACRM logs to
investigate failed deliveries. An uncertain one-time sync is left pending for
operator review to avoid repeating an accepted request.

## References

- [Meta coexistence onboarding](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users)
- [Meta message echoes](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/smb_message_echoes)
- Implementation references: [pocha/whatsapp-coexistence](https://github.com/pocha/whatsapp-coexistence) and [cph-embedded-signup](https://github.com/centralprojecthub-ai/cph-embedded-signup). WACRM uses its existing Next.js and Supabase architecture.

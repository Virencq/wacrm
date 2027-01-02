# Gupshup connectivity preview and rollback

**Default: off.** This standalone probe is for validating the callback URL
only; it does not switch WhatsApp providers, save customer messages, send
WhatsApp messages, or alter Meta credentials. No migration is required.

## Local preparation (Windows PowerShell)

From the existing WACRM folder, stop the server, back up the local environment
file privately, and pull the repository.

```powershell
Copy-Item .env.local ".env.local.before-gupshup"
git pull --ff-only origin main
$bytes = New-Object byte[] 32
$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
$rng.GetBytes($bytes)
$rng.Dispose()
$secret = -join ($bytes | ForEach-Object { $_.ToString('x2') })
$secret
```

Keep the generated secret private; never commit it or send it through chat.
Set the following **once** in `.env.local` (replace example placeholders):

```dotenv
GUPSHUP_WEBHOOK_MODE=probe
GUPSHUP_APP_ID=<Gupshup app UUID from the application's Settings>
GUPSHUP_WABA_ID=<WABA/PMA ID shown for that app>
GUPSHUP_WEBHOOK_SECRET=<generated 64 hex character secret>
```

The Gupshup App ID is not the customer ID, Meta phone number ID, or WABA ID.
Use the WABA/PMA ID that Gupshup reports for this specific app in its callback.
Restart the existing WACRM server using its normal start/build procedure.

## Test reachability

The new URL is the existing public WACRM origin with
`/api/whatsapp/gupshup/webhook` appended, e.g.
`https://admin-crm.neway.asia/api/whatsapp/gupshup/webhook` if that is the
active origin. First verify that the URL returns HTTP 200 in a signed-out
browser, not a login screen, 404, or tunnel error. HTTP 200 from GET proves
reachability only.

The supported callback format is **Meta format (v3)** with header
`x-wacrm-gupshup-secret` set to the private generated secret.
A correctly authenticated, matching V3 platform connectivity-check gets
an empty HTTP 200 response. Invalid credentials get 401; malformed JSON
gets 400; oversized bodies get 413. All other authenticated events get
503 because this preview must not acknowledge customer messages it
does not process.

**Do not subscribe live Message, Enqueued, Failed, Sent, Delivered, or
Read events yet.** If Gupshup requires those subscriptions to save a
webhook, leave the live callback unchanged until the full provider
adapter is ready. The documented connectivity event occurs independently
of subscriptions. Actual Gupshup reachability is unverified until tested
against the deployed URL.

## Rollback (one setting)

Set `GUPSHUP_WEBHOOK_MODE=off` in the environment and restart. The endpoint
will return 404. Remove only a newly added Gupshup probe subscription if
you created one, leaving any existing live subscriptions unchanged.
No Meta configuration, contacts, conversation history, or database needs
restoration. If reverting source is desired, use `git revert <commit>`
rather than a destructive reset.

## Remaining provider work

The Meta permanent access token field is for Meta Graph API tokens, not
Gupshup credentials. Gupshup's self-serve API documentation still advertises
a v1 message endpoint while its new account-model guide requires v2 or v3.
Confirm the actual self-serve v3 session/template send endpoints and
authentication applicable to this app before routing real customer
messages. Do not use partner-only endpoints or marketing-only endpoints
as general message transport. Full provider selection, sends, media,
templates, message status correlation, inbound persistence and acceptance
testing remain pending. Existing Meta functionality is unchanged.

Official references:
- https://docs.gupshup.io/docs/platform-webhook-event-connectivity-check
- https://docs.gupshup.io/docs/what-is-a-webhook
- https://docs.gupshup.io/docs/cats
- https://support.gupshup.io/hc/en-us/articles/62513779009689-Phone-number-onboarding-with-new-WhatsApp-account-model

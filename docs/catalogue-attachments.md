# Catalogue attachments

The owner keeps the Drive folder link in the sales command centre and selects
Manual, AI assisted, or Automatic. Existing installations default to Manual.
Agents open WhatsApp → paperclip → Catalogue & images. A live Drive index
includes supported PDFs, JPG/PNG images and MP4 videos in nested folders.
Search and send one file at a time; AI assisted suggestions require confirmation.

## Deployment

1. Apply Supabase migration 096 after 095 (e.g. linked project: `npx supabase db push --linked`).
2. Enable Google Drive API in your Google Cloud project. Create a server API key
   restricted to Google Drive API and, if possible, the WACRM server's IP.
   Set `GOOGLE_DRIVE_CATALOGUE_API_KEY` in WACRM's server environment and restart.
3. Use a dedicated link-accessible folder containing **only** material intended
   for public customer distribution. This implementation does not support
   private Google Drive OAuth/service-account files or shortcuts. The existing
   public chat-media bucket stores sent copies so WhatsApp can retrieve them.
4. Configure WACRM's existing AI provider and enable AI auto-reply for automatic
   WhatsApp responses. For AgentOS automatic call delivery, the existing sales
   API key also needs `messages:send`; without it the request is recorded for
   agent approval. Both AI and browser calls use the existing sales sync.
5. Test a single catalogue in Manual mode, then Assisted, then Automatic.

Free-form media is blocked without a customer WhatsApp message in the preceding
24 hours, including after phone calls. Use an approved template manually to
reopen a conversation. No template is selected or sent automatically. Call
requests are added to the WhatsApp picker when labelled caller transcript
contains an explicit request. Mixed/unlabelled transcripts do not authorise
automatic sends. No named product or ambiguous AI result means manual selection.
Automatic matching additionally requires concrete filename words in the request.

A per-account / conversation / file / version delivery ledger holds ambiguous
attempts for review; it intentionally does not automatically resend, even if a
network timeout occurs. An operator with database access can review
`sales_catalogue_deliveries` and the corresponding WhatsApp thread. An updated
file version may be sent again. The existing conversation records successful
messages. No folder data is imported into new customer accounts.

Limitations: live indexing is bounded at 40 folders and 50 pages; file-size
limits are 5 MiB images and 16 MiB PDF/video. The file index is refreshed on
each picker request rather than a scheduled job. Call catalogue processing
is best-effort after the existing receipt and does not affect call status.

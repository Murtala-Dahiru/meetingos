# Email and integrations

A service without credentials is off, and the interface says so. All names below are settings; see `.env.example`.

| Service | Settings | State on 24 December 2026 |
|---|---|---|
| Supabase | `SUPABASE_*`, `NEXT_PUBLIC_SUPABASE_*`, `DATABASE_URL`, `DIRECT_URL` | Works, tested |
| LiveKit | `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | Works against a server on the same computer. No public server yet |
| Own mail (Resend) | `MAIL_API_KEY`, `MAIL_FROM` | Code tested against a stand-in. No account, nothing ever delivered |
| Gmail, Outlook | `GMAIL_*`, `OUTLOOK_*` | Code tested against stand-ins, never the real service |
| Google, Outlook calendars | `GOOGLE_CALENDAR_*`, `OUTLOOK_CALENDAR_*` | Same |
| Address books | `GOOGLE_CONTACTS_*`, `OUTLOOK_CONTACTS_*` | Same |
| Zoom | `ZOOM_*` | Same |
| Push messages | `VAPID_*` | Never tried with a real push service |
| AI | `AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL` | No provider |

## Two kinds of outgoing mail

1. **Account mail** (confirm an address, reset a password) is sent by Supabase Auth. Its built-in mailer sends a few messages an hour and isn't meant for production: set your own SMTP server in Supabase.
2. **MeetingOS's own mail** (invitations to an organization, calendar invitations and booking news when the host has no mailbox, security notices) goes through Resend. If it isn't set up, the person inviting gets the link to share, and nothing claims that mail was sent.

Mail you write in the Inbox goes out through your own connected mailbox.

## Before the first real message

1. Choose the sending domain, and verify it at Resend and at the SMTP server used by Supabase.
2. Publish the SPF and DKIM records they give you, and a DMARC record. Start with `p=none` and reports, then tighten.
3. Send every kind to test mailboxes at Gmail, Outlook and one more, and check that SPF, DKIM and DMARC say `pass`.
4. Watch bounces and complaints.

None of this can be checked yet: there is no domain.

## Connecting providers

Register these redirect addresses, each after `APP_URL`:

| | Google | Microsoft |
|---|---|---|
| Mail | `/api/inbox/oauth/gmail/callback` | `/api/inbox/oauth/outlook/callback` |
| Calendar | `/api/calendar/oauth/google/callback` | `/api/calendar/oauth/outlook/callback` |
| Contacts | `/api/people/address-books/google/callback` | `/api/people/address-books/outlook/callback` |

Zoom: `/api/conferencing/zoom/callback` and `/api/webhooks/zoom`. LiveKit webhooks: `/api/meetings/livekit-webhook`.

Google reviews apps that read mail (`gmail.modify` is a restricted scope), which includes an outside security assessment and can take weeks. Start early.

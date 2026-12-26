# Production service setup

What each outside service needs before MeetingOS can use it, in the order that helps most. Prices and rules were read on 26 December 2026; check them on the provider's page before you agree to anything.

The site is `https://meetingos-dusky.vercel.app`, called **SITE** below. If you move to your own domain, change `APP_URL` on Vercel, the Supabase URL settings and **every** address registered at a provider.

## Contents

1. [Overview](#overview)
2. [Entering a setting on Vercel](#entering-a-setting-on-vercel)
3. [Background jobs](#1-background-jobs-cron_secret) · [Video](#2-video-livekit-cloud) · [Google](#3-google-gmail-calendar-contacts) · [Microsoft](#4-microsoft-outlook-calendar-contacts) · [Supabase](#5-supabase) · [Email from MeetingOS](#6-email-from-meetingos-resend) · [AI](#7-ai) · [Browser notifications](#8-browser-notifications) · [Zoom](#9-zoom) · [Alarm and support address](#10-alarm-and-support-address)
4. [Checking everything at once](#checking-everything-at-once)
5. [Secrets the app makes itself](#the-encryption-key)

## Overview

State on the production site, 26 December 2026.

| Service | Purpose | Code | Account | Credentials (exact names) | At the provider | Cost | Approval | State |
|---|---|---|---|---|---|---|---|---|
| Supabase | Database, sign-in, files, live updates | Complete | Exists | `SUPABASE_*`, `NEXT_PUBLIC_SUPABASE_*`, `DATABASE_URL`, `DIRECT_URL` | Email and URL settings | Your current plan | None | Works |
| Vercel | Hosting | Complete | Exists | Set by Vercel | None | Hobby is for non-commercial use only; Pro is about $20 a month | None | Works |
| Background jobs | Mail sync, scheduled sending, reminders, missed calls | Complete | None needed | `CRON_SECRET` | Scheduler in Supabase | Free | None | **Missing** |
| LiveKit | Sound, picture, screen sharing | Complete | **To create** | `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | Webhook | Free for 5,000 participant minutes a month | None | **Missing** |
| Gmail | Mail in the Inbox | Complete, except draft mirroring | **To create** | `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET` | Consent screen, redirect address | API free; yearly outside assessment for public use | Google verification for public use | **Missing** |
| Outlook | Mail in the Inbox | Complete, except draft mirroring | **To create** | `OUTLOOK_CLIENT_ID`, `OUTLOOK_CLIENT_SECRET` | App registration, permissions | Free | Admin consent in many companies | **Missing** |
| Google and Outlook calendars, contacts | Calendar sync, address books | Complete | Same apps as mail | Same, or `GOOGLE_CALENDAR_*`, `OUTLOOK_CALENDAR_*`, `GOOGLE_CONTACTS_*`, `OUTLOOK_CONTACTS_*` | More redirect addresses and permissions | Free | As for mail | **Missing** |
| Gmail push | New mail within seconds instead of minutes | Complete | Same Google project | `GMAIL_PUBSUB_TOPIC`, `GMAIL_PUSH_AUDIENCE`, `GMAIL_PUSH_SERVICE_ACCOUNT` | Pub/Sub | Check Google's page | None | Optional, missing |
| Resend | Invitations, booking news, security notices | Complete | To create, needs a domain | `MAIL_API_KEY`, `MAIL_FROM` | Domain records | Free up to 100 a day | None | **Missing** |
| AI provider | Summaries, answers, writing help | Complete | To create | `AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL` | None | Per use | None | **Missing** |
| Web push | Notifications while MeetingOS is closed | Complete | None needed | `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | None | Free | None | Missing |
| Zoom | Zoom links for meetings | Complete | To create | `ZOOM_CLIENT_ID`, `ZOOM_CLIENT_SECRET`, `ZOOM_WEBHOOK_SECRET` | Redirect address, events | Free app | Zoom review for users outside your account | Optional, missing |
| Alarm | Tells a person about new errors | Complete | A chat room with incoming webhooks | `ALERT_WEBHOOK_URL` | None | Free | None | Missing |
| Server transcription | Transcripts of recordings | **Not implemented**: a place for it exists, no provider | – | – | – | – | – | Not implemented |
| Meeting recording by the server | Recording without a host's browser | **Not implemented** | – | – | – | – | – | Not implemented |
| Payments | – | Not implemented, no plans are sold | – | – | – | – | – | Not needed |

"Complete" means written and tested against stand-ins. Only Supabase, Vercel and a LiveKit server on one computer have really been used. No Google, Microsoft, Zoom, Resend, AI or push service has ever answered this app.

## Entering a setting on Vercel

1. Open <https://vercel.com>, your MeetingOS project, **Settings → Environment Variables**.
2. Enter the name exactly as written here, and the value without quotes or spaces around it.
3. Under environments, choose **Production** only, unless the section says otherwise. Mark keys and secrets as **Sensitive**.
4. **Deployments → the newest → Redeploy.** A setting has no effect on a deployment that already exists, and `LIVEKIT_URL` is also read while the app is built.

| Environment | Rule |
|---|---|
| Development | In `.env` on your computer, which git ignores. Use separate test credentials |
| Preview | Leave provider settings out. Preview addresses change with every branch, so providers refuse to send people back to them, and a preview shares the database it is given |
| Production | On Vercel, for Production only |

Never put a value in a file that is committed, in a message, or in a name beginning with `NEXT_PUBLIC_`: the repository is public, and those names are sent to every browser.

---

## 1. Background jobs (`CRON_SECRET`)

**Why.** Nothing calls MeetingOS while nobody has it open. Without this, connected mailboxes don't sync, scheduled messages wait and reminders come late. It also opens the [service check](#checking-everything-at-once), so do it first.

| | |
|---|---|
| Provider, account | None. Your Supabase project is the clock |
| Redirect address, permissions, webhook | None |
| Environment | Production on Vercel, and the same value in `.env` on your computer |
| Cost, approval | None |

1. Make a value:

   ```powershell
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```
2. Enter it as `CRON_SECRET` on Vercel and in `.env`. Redeploy.
3. See what the scheduler would do, then switch it on:

   ```powershell
   node scripts/db/schedule-jobs.mjs https://meetingos-dusky.vercel.app
   ```
   ```powershell
   node scripts/db/schedule-jobs.mjs https://meetingos-dusky.vercel.app --apply
   ```

**Test.** After two minutes, `node scripts/db/schedule-jobs.mjs --status` shows answers with 200.

**Replace.** New value on Vercel and in `.env`, redeploy, `--apply` again. Between the two, jobs are refused. **Stop:** `--remove`.

## 2. Video (LiveKit Cloud)

**Why.** Browsers can't hold a meeting without a server that passes on sound and picture. Production has none, so joining says "Video isn't set up on this server yet". LiveKit Cloud is recommended: the app already speaks LiveKit, the service includes relays (TURN) for people behind company firewalls, and Vercel can't run a media server itself.

| | |
|---|---|
| Website | <https://cloud.livekit.io> |
| Create | An account and one project, for example `meetingos-production` |
| Settings | `LIVEKIT_URL` (begins with `wss://`), `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` |
| Redirect address, scopes | None. The app makes a pass for one person and one room, valid for 10 minutes |
| Webhook | `https://meetingos-dusky.vercel.app/api/meetings/livekit-webhook` |
| Environment | Production. For development use a second project or a local server |
| Cost | Build, free: 5,000 participant minutes a month, 100 connections at once. Ship: $50 a month with 150,000 minutes. Four people for one hour use 240 minutes |
| Approval | None |

1. Create the project. Choose no paid plan; the free one is enough to begin.
2. **Settings → Keys → Create key.** Copy the address, key and secret. The secret is shown once.
3. **Settings → Webhooks → Create.** Enter the address above, and choose **the same key** for signing. With another key MeetingOS refuses the messages, and people who close their browser stay listed as present.
4. Enter the three settings on Vercel and redeploy.

Without the webhook, calls work, but who is present and when a meeting ended is wrong.

**Test.**
1. The [service check](#checking-everything-at-once) says `WORKS Video`.
2. Start a meeting on a computer, open its link on a phone **using mobile data, not your Wi-Fi**, and join as a guest.
3. Check both ways: hear, see, mute, camera off and on, share a screen, chat, leave, end for everybody.

**Replace.** Create a second key, change key and secret on Vercel, choose the new key for the webhook, redeploy, then delete the old key. **Revoke at once:** delete the key; running calls may continue until their pass is renewed.

## 3. Google (Gmail, Calendar, Contacts)

**Why.** Only Google can let somebody read and send their Gmail here. MeetingOS never sees the Google password.

| | |
|---|---|
| Website | <https://console.cloud.google.com> |
| Create | A project, an OAuth consent screen, one OAuth client of the type **Web application** |
| Settings | `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`. Calendar and contacts use them too, unless `GOOGLE_CALENDAR_CLIENT_ID`, `GOOGLE_CALENDAR_CLIENT_SECRET`, `GOOGLE_CONTACTS_CLIENT_ID`, `GOOGLE_CONTACTS_CLIENT_SECRET` name others |
| Environment | Production. For development, a second client with `http://localhost:3000` addresses |
| Cost | The APIs are free. The yearly assessment below isn't, and is done by an outside company |

**Redirect addresses**, all three, exactly:

```
https://meetingos-dusky.vercel.app/api/inbox/oauth/gmail/callback
https://meetingos-dusky.vercel.app/api/calendar/oauth/google/callback
https://meetingos-dusky.vercel.app/api/people/address-books/google/callback
```

**Permissions.** Each is asked for only when somebody connects that part.

| Part | Scope | Why no smaller one |
|---|---|---|
| Mail | `openid email profile`, `https://www.googleapis.com/auth/gmail.modify` | Reading, sending, labels, read state, archive and trash. It can't delete anything for good. Google classes it as *restricted* |
| Calendar | `https://www.googleapis.com/auth/calendar.events`, `https://www.googleapis.com/auth/calendar.calendarlist.readonly` | Events in both directions, and the list to choose from |
| Contacts | `https://www.googleapis.com/auth/contacts.readonly` | Read only |

1. Create a project. **APIs & Services → Library:** enable **Gmail API**, **Google Calendar API** and **People API**.
2. **OAuth consent screen** (Google Auth Platform): name, support address, audience **External**. Add the scopes above. Leave it in **Testing** and add your own address, and those of your testers, as test users.
3. **Clients → Create client → Web application.** Enter the three addresses under *Authorized redirect URIs*. Copy ID and secret.
4. Enter both on Vercel and redeploy.

**Limits while in Testing:** only the listed people can connect, at most 100, and their connection ends **after 7 days**. MeetingOS then asks them to connect again. That is Google's rule, not a fault.

**Before the public may use it:** Google's verification. It wants a domain you have proven to own (a `vercel.app` address isn't one), a finished privacy notice that includes Google's Limited Use rules, a video of the app, and because of `gmail.modify` a security assessment that is repeated every year. Plan for weeks. A Google Workspace company that uses it only for itself can choose the audience **Internal** and needs none of this.

**Faster new mail (optional).** Without it the scheduler checks about every two minutes.
1. Enable **Cloud Pub/Sub API**. Create a topic. Give `gmail-api-push@system.gserviceaccount.com` the role *Pub/Sub Publisher* on it.
2. Create a service account for signing. Create a **push** subscription to `https://meetingos-dusky.vercel.app/api/inbox/webhooks/gmail`, with authentication on, that service account, and an audience of your choice, for example the same address.
3. Set `GMAIL_PUBSUB_TOPIC` (`projects/<project>/topics/<name>`), `GMAIL_PUSH_AUDIENCE` and `GMAIL_PUSH_SERVICE_ACCOUNT` (its email address).

Google Calendar needs no webhook setup: the app registers it for each calendar.

**Test.** Service check, then **Inbox → Connect Gmail** with a test user. Wait for the import, send a message to an address at another provider with a file attached, answer it there, and see the answer arrive. Mark one read and archive one here, and look for both in Gmail.

**Replace.** Add a second secret to the client, change it on Vercel, redeploy, then disable the old one. Connections stay. **Revoke:** delete the client. One person can revoke at <https://myaccount.google.com/connections>, or with *Disconnect* in MeetingOS.

## 4. Microsoft (Outlook, Calendar, Contacts)

**Why.** The same for Outlook.com and Microsoft 365, through Microsoft Graph.

| | |
|---|---|
| Website | <https://entra.microsoft.com> → **App registrations** |
| Create | One registration. Account types: **Accounts in any organizational directory and personal Microsoft accounts** |
| Settings | `OUTLOOK_CLIENT_ID` (*Application (client) ID*), `OUTLOOK_CLIENT_SECRET` (the **Value** of the secret, not its ID). Others for calendar or contacts: `OUTLOOK_CALENDAR_CLIENT_ID`, `OUTLOOK_CALENDAR_CLIENT_SECRET`, `OUTLOOK_CONTACTS_CLIENT_ID`, `OUTLOOK_CONTACTS_CLIENT_SECRET` |
| Webhook | Nothing to enter. The app registers `/api/inbox/webhooks/outlook` and `/api/calendar/webhooks/outlook` for each connection |
| Environment | Production. A second registration for development |
| Cost | Free |

**Redirect addresses**, platform **Web**:

```
https://meetingos-dusky.vercel.app/api/inbox/oauth/outlook/callback
https://meetingos-dusky.vercel.app/api/calendar/oauth/outlook/callback
https://meetingos-dusky.vercel.app/api/people/address-books/outlook/callback
```

**Permissions**, all *Microsoft Graph → Delegated*:

| Part | Permissions |
|---|---|
| All | `openid`, `email`, `profile`, `offline_access`, `User.Read` |
| Mail | `Mail.ReadWrite`, `Mail.Send` |
| Calendar | `Calendars.ReadWrite` |
| Contacts | `Contacts.Read` |

Choose no *Application* permissions: they would reach every mailbox of a company.

1. **New registration** with the account types above and the first redirect address. Add the others under **Authentication**.
2. **API permissions → Add**, as in the table.
3. **Certificates & secrets → New client secret.** Copy its value at once, and put the day it expires in your calendar: on that day every Outlook connection stops.
4. Enter both on Vercel and redeploy.

**Approval.** Personal accounts can agree themselves. In many companies an administrator has to allow the app; Microsoft then shows "Need admin approval", and MeetingOS can't change that. Publisher verification is free and makes it easier. It needs a Microsoft AI Cloud Partner Program account, a registration made with a work account, and your own domain.

**Test.** As for Gmail, once with an Outlook.com address and once with a work account. Send a file over 3 MB as well: it takes another path.

**Replace.** Add a new secret, change it on Vercel, redeploy, delete the old one. Connections stay. **Revoke:** delete the registration. People can remove the app at <https://account.live.com/consent/Manage> or <https://myapps.microsoft.com>.

## 5. Supabase

**Why.** Database, sign-in, files and live updates. It works; these settings decide whether strangers can register.

| | |
|---|---|
| Website | <https://supabase.com/dashboard>, your existing project |
| Settings | `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `SUPABASE_JWKS_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `DATABASE_URL` (port 6543), `DIRECT_URL` (port 5432). All are in place |
| Environment | Production today. Development and preview should get a project of their own |
| Cost | Your plan. Check there whether it includes daily backups and whether an unused project is paused |

1. **Authentication → URL Configuration.** Site URL: SITE. Redirect URLs: `https://meetingos-dusky.vercel.app/auth/callback**`.
2. **Confirmation emails.** The built-in mailer sends **2 messages an hour** for the whole project and isn't meant for production. Either switch **Confirm email** off for now ([what that means](../SECURITY.md#addresses-nobody-confirmed)), or enter your own SMTP server under **Authentication → Emails → SMTP Settings**. With Resend: host `smtp.resend.com`, port `465`, user `resend`, password an API key. Then raise the limit under **Rate Limits**.

**Test.** Register with an address you don't use yet, reset its password, and follow both links.

**Replace.** `SUPABASE_SECRET_KEY`: create a second secret key under **Project Settings → API Keys**, change it on Vercel and in `.env`, redeploy, delete the old one. Database password: **Project Settings → Database**, then change both addresses at once; until the new deployment runs, the site is down.

## 6. Email from MeetingOS (Resend)

**Why.** Invitations to an organization, booking news for guests, security notices. Without it people share links themselves, and the app says so. Mail written in the Inbox goes out through the person's own mailbox instead.

| | |
|---|---|
| Website | <https://resend.com> |
| Create | An account, and a domain **you own**. `vercel.app` can't be used |
| Settings | `MAIL_API_KEY`, `MAIL_FROM` (for example `MeetingOS <hello@yourdomain.com>`) |
| Redirect address, scopes, webhook | None. Give the key **Sending access** only, for this domain |
| Environment | Production |
| Cost | Free up to 3,000 a month and 100 a day; Pro from $20 a month. The domain costs extra at a registrar |
| Approval | None |

1. **Domains → Add**, enter the DNS records it shows (SPF, DKIM), add a DMARC record beginning with `p=none`, and wait for *Verified*.
2. Create the key, set both names on Vercel, redeploy.

**Test.** Service check, then invite an address at Gmail and one at Outlook to an organization. In the received message, SPF, DKIM and DMARC should say `pass`.

**Replace.** Create a new key, change it on Vercel, redeploy, delete the old one.

## 7. AI

**Why.** Summaries, answers, briefings and writing help. Everything else works without it.

| | |
|---|---|
| Website | Any provider with the chat completions interface. The code was written for <https://z.ai> |
| Settings | `AI_BASE_URL` (for example `https://api.z.ai/api/paas/v4`), `AI_API_KEY`, `AI_MODEL`, and `AI_DAILY_BUDGET`, requests for each person and day, 200 if empty |
| Redirect address, scopes, webhook | None |
| Environment | Production |
| Cost | Per use. Set a spending limit at the provider first |
| Approval | None. But the text of mail and meetings is sent to the provider: read its terms, and name it in the privacy notice |

**Test.** Open a meeting with notes and ask for a summary; check that it only says what the notes say.

**Replace.** New key, change it on Vercel, redeploy, delete the old one.

## 8. Browser notifications

**Why.** Calls and messages while MeetingOS is closed. No account is needed: you make a pair of keys.

```powershell
npx web-push generate-vapid-keys
```

Set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` (`mailto:` and an address you read) for Production, and redeploy. It needs [background jobs](#1-background-jobs-cron_secret). Free, no approval.

**Test.** Switch notifications on under **Settings → Notifications**, close the tab, and let somebody write to you.

**Replace.** Only if the private key got out: everybody has to switch notifications on again.

## 9. Zoom

**Why.** Only for people who want Zoom links instead of MeetingOS's own rooms.

| | |
|---|---|
| Website | <https://marketplace.zoom.us> → **Develop → Build App → General App**, user-managed |
| Settings | `ZOOM_CLIENT_ID`, `ZOOM_CLIENT_SECRET`, `ZOOM_WEBHOOK_SECRET` (*Secret Token*) |
| Redirect address | `https://meetingos-dusky.vercel.app/api/conferencing/zoom/callback` |
| Webhook | `https://meetingos-dusky.vercel.app/api/webhooks/zoom`, also for deauthorization |
| Scopes | `meeting:write:meeting`, `meeting:update:meeting`, `meeting:delete:meeting`, `user:read:user` |
| Environment | Production credentials of the app for Production, its development credentials for `.env` |
| Cost | The app is free |
| Approval | Until Zoom has reviewed the app, only people in your own Zoom account can connect |

**Test.** Connect Zoom in the settings, make an event with a Zoom link, move it, delete it, and look in Zoom each time.

**Replace.** Regenerate the secret in the app's page, change it on Vercel, redeploy. Between the two, connecting and renewing fail.

## 10. Alarm and support address

- `ALERT_WEBHOOK_URL`: the incoming webhook of a chat room (Slack, for example). Every new kind of server error is posted there without personal data. To replace it, create a new one and delete the old.
- `SUPPORT_EMAIL`: shown to everybody on the support page. Use an address made for this, not a private one.

Production only, free, no approval.

---

## The encryption key

`APP_ENCRYPTION_KEY` locks the access to connected mailboxes and calendars in the database. It is set. Keep a second copy in a password manager. **Don't replace it as a routine:** what was locked with the old one can't be read any more, and everybody has to connect again. If it got out, replace it, and also replace the client secrets of Google, Microsoft and Zoom.

## Checking everything at once

With `CRON_SECRET` in `.env`:

```powershell
node scripts/check-services.mjs https://meetingos-dusky.vercel.app
```

| Word | Meaning |
|---|---|
| `WORKS` | The provider accepted the credentials just now |
| `SET` | They are there, but can't be tried without a person |
| `FAILS` | They are there, and were refused, or nobody answered |
| `MISSING` | Which names to set |

It shows names, never values. It proves that credentials are right, **not** that sound arrives or mail is delivered: for that, do the test in each section.

## Sources

- LiveKit: [prices](https://livekit.com/pricing), [webhooks](https://docs.livekit.io/home/server/webhooks/)
- Google: [user data policy](https://developers.google.com/workspace/workspace-api-user-data-developer-policy), [when tokens end](https://developers.google.com/identity/protocols/oauth2), [testing and audience](https://support.google.com/cloud/answer/15549945), [verification](https://support.google.com/cloud/answer/13463817)
- Microsoft: [publisher verification](https://learn.microsoft.com/en-us/entra/identity-platform/publisher-verification-overview), [consent in companies](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/configure-risk-based-step-up-consent), [large attachments](https://learn.microsoft.com/en-us/graph/outlook-large-attachments)
- [Resend prices](https://resend.com/pricing), [Supabase and your own SMTP](https://supabase.com/docs/guides/auth/auth-smtp), [Vercel fair use](https://vercel.com/docs/limits/fair-use-guidelines)

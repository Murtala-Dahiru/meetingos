# Release notes

## 0.1.3, 26 December 2026: mail and outside services

**Needs a migration first:** `20261226120000_mail_files_labels`.

**New**
- Files can be added to a message: button, drag and drop, up to 18 MB together.
- Gmail's labels and Outlook's categories: seen, filtered by, set and removed.
- A search can look for older mail at the provider.
- With several mailboxes, each row names the one it belongs to, and a new message starts from the mailbox you are looking at.
- `/api/health/services` and `scripts/check-services.mjs` ask each provider whether it accepts the settings.
- [Setup of every outside service](docs/PRODUCTION-SERVICE-SETUP.md).

**Repaired**
- Outlook refused files over 3 MB, and Gmail got large files in a form it may refuse.
- Mail to oneself only appeared under Sent.
- Large attachments could exceed Vercel's limit when opened.
- A refusal by the video server is now logged as an error.

**Still off on the hosted site:** video, Gmail, Outlook, background jobs, AI, outgoing mail. Each waits for an account only the owner can create.

## 0.1.2, 25 December 2026: checks on the hosted app

**Repaired**
- The AI provider could only be set in a file on the server's disk, which Vercel doesn't have, so AI could never be switched on there. Now `AI_BASE_URL`, `AI_API_KEY` and `AI_MODEL` do it.

**New**
- `scripts/db/schedule-jobs.mjs` lets Supabase call the background jobs every minute. Not switched on yet: it needs `CRON_SECRET`.
- `scripts/e2e/hosted-booking.mjs` checks public booking on the deployed site; `hosted.mjs` also sends a file and tries to open it as an outsider.

**Still off on the hosted site:** video (`LIVEKIT_*`), registration without a confirmation email, background jobs, AI, outgoing mail.

## 0.1.1, 25 December 2026: repair of the hosted app

**Why it failed**
- The code was deployed without its last five migrations. Every screen that reads one of the new tables crashed (Home, Calendar, People, profile settings, setup), and links to meetings couldn't be made. Run `npx prisma migrate deploy` before deploying.
- Registration waited for an email nobody sends yet ([setting](DEPLOYMENT.md#registration-without-confirmation-emails)).
- `APP_URL` on Vercel was `http://localhost:3000`, copied from a local `.env`. Confirmation, reset and invitation links led to the reader's own computer.
- When the state of the setup couldn't be read, the account counted as set up. That is how a refresh skipped it.
- "Try again" on error pages drew the same failure again without asking the server.
- The functions ran in Washington, the database in Ireland.

**Repaired**
- An unfinished setup can't be skipped by address or refresh; "Finish later" still works. If its state can't be read, the page says so and offers to try again.
- `/api/health` and the log say when the database is behind the code. Failures the app frame used to swallow are logged.
- Unconfirmed addresses open nothing meant for their owner ([rules](SECURITY.md#addresses-nobody-confirmed)).
- On Vercel a local `APP_URL` or `LIVEKIT_URL` is never used.
- Copying a link works in browsers without the clipboard interface, and if all fails the link is shown.
- Changes in a meeting reach people on other server instances.
- `scripts/e2e/hosted.mjs` walks through a deployed site as two people and a guest.

## 0.1.0, 24 December 2026: release candidate

First complete version, for a limited group. **Not a public launch**; see [the certification](docs/RELEASE-CERTIFICATION.md).

**New since the last commit**
- Inbox, Calendar, booking pages, Communicate with calls, Meetings with guests, People with one profile per person, Settings for people and organizations, Home, public site and setup.
- Eleven migrations. All only add tables, columns and indexes.

**Repaired in this release check**
- Security: addresses with `_` or `%` could match other people's meeting invitations; a denial-of-service fault in HTML cleaning; raw error text from two AI routes; no policy for scripts.
- One meeting could show different times on different pages when the account's time zone wasn't the device's. Every page and every time field now uses the account's.
- Invitations to an organization, calendar invitations without a mailbox, and security notices are now sent by email, once mail is set up.
- Scheduled jobs: one failing part no longer stops the others; AI memory refreshes; stuck jobs are released.
- Files of a deleted organization are removed. Uploads survive a short fault at the storage service.
- The Meetings page took 700 ms with 80,000 meetings, now 44 ms. The Calendar no longer jumps while it loads.
- Error pages, structured error log with alerts, warnings at start about missing settings, CI.

**Before you upgrade**
- Apply the migrations before starting this version.
- Signed-in and meeting pages now refuse scripts that aren't their own. A proxy that adds scripts to pages will break them.

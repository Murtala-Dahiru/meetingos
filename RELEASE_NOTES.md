# Release notes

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

# Security

## Reporting a problem

Don't open a public issue. Use GitHub's private report ("Security" → "Report a vulnerability") once it is switched on for this repository. No contact address is published yet.

## What protects what

| | |
|---|---|
| Passwords | Kept by Supabase Auth; MeetingOS never stores them |
| Sessions | HttpOnly cookies; checked on every request; can be ended from another device |
| Two-step sign-in | Authenticator app, optional for each person |
| Guessing | Limits for each address and each account on sign-in, reset, sign-up, booking and guest entry |
| Access | Checked on the server for every record; a visitor is refused by every private API route |
| Organizations | Checked in code, by database triggers and by RLS |
| Requests from other sites | SameSite=Lax cookies, which browsers leave out of writes started by other sites; Next.js also compares the origin on server actions |
| Scripts put into pages | Mail and rich text are cleaned; a content security policy with a number used once on signed-in and meeting pages |
| Guest links | Long random secrets, stored as a hash, replaceable, with an expiry |
| Files | Private buckets, access check, safe content types. Files for a message can only be uploaded with a permit for one draft of one's own |
| Connected accounts | Tokens encrypted at rest |
| Webhooks and jobs | Signature or secret, compared in constant time. `/api/health/services` needs the same secret and names settings, never values |
| Logs | No bodies, cookies, query strings or links; addresses and keys are blanked |

## Tests

`tests/unit/security.test.ts`, `tenancy.test.ts`, `launch-fixes.test.ts` and others; in a running app `scripts/e2e/tenancy.mjs`, `auth-isolation.mjs`, `infrastructure.mjs` and `direct-access.mjs`. Results are in [TESTING.md](TESTING.md). This was an internal review. **No outside penetration test has been done, and MeetingOS holds no security certification.**

## Found and repaired before this release

- **High:** a signed-in person whose address contained `_` or `%` could match meeting invitations of others. Addresses are now compared exactly. No existing account had such an address.
- **High:** a component that cleans HTML had a known denial-of-service fault. Replaced by a fixed version.
- Raw error text could reach the browser from two AI routes.
- There was no content security policy for scripts.

## Known gaps

- Public pages (landing, legal, support) are built ahead and allow inline scripts of their own; other sites' scripts are refused.
- Styles may be inline everywhere.
- Rate limits count in the database for sign-in, booking, guest entry and mail; on other routes within one server process.
- An organization can't require two-step sign-in or single sign-on.
- Three known faults remain in the command-line part of Prisma, a build tool that doesn't handle strangers' data. `scripts/check-audit.mjs` lists them and fails on any other.

## Secrets

Only in the host's settings, never in the repository. `npm run check:secrets` looks for them, and CI runs it. If one gets out: replace it at its provider first, then clean up. What each does is in [DEPLOYMENT.md](DEPLOYMENT.md).

## Addresses nobody confirmed

With "Confirm email" off in Supabase, somebody can register with an address that isn't theirs. Supabase still marks it as confirmed, so the app keeps its own record (`User.emailVerifiedAt`, `lib/server/address-proof.ts`). Only opening a link we mailed to the address sets it.

Until then the address opens nothing meant for its owner: no invitation to an organization, a conversation or a contact, no meeting or event somebody invited it to, no place among the people of a meeting. Meeting links and booking pages work, because the link itself is the key there. Changing the address takes the confirmation away again.

Registering with a taken address is refused in this mode, so somebody can find out that it is taken.

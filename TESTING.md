# Testing

| Command | Checks | Needs |
|---|---|---|
| `npm run typecheck`, `npm run lint` | Types, style | |
| `npm run test:pure` | Rules without a database, in seconds | |
| `npm test` | Everything else against real Postgres | `TEST_DATABASE_URL`, a throwaway database |
| `npm run check:secrets`, `npm run check:audit` | Secrets, known faults in dependencies | |
| `node scripts/db/verify-migrations.mjs` | An empty database from the migrations, RLS, rules | `VERIFY_DATABASE_URL` |

CI (`.github/workflows/ci.yml`) runs all of these and a production build. It never deploys and needs no secrets.

## In a running app

Never against real data. `node scripts/dev-isolated.mjs preview_<name> --push` makes a separate schema; `--drop` removes it. The scripts make throwaway accounts and delete them.

| Script in `scripts/e2e` | |
|---|---|
| `public-journeys.mjs` | Sign-up to password reset, invitations, booking, guests |
| `tenancy.mjs … --schema preview_<name>` | Two organizations trying to reach each other. Run it alone: others use up the sign-in limit |
| `auth-isolation.mjs`, `infrastructure.mjs`, `direct-access.mjs` | Sessions, visitors at every private route, Supabase directly |
| `people-unified.mjs`, `settings.mjs`, `settings-review.mjs`, `setup-screens.mjs` | People, settings, setup |
| `guest-meetings.mjs` | Real calls between browsers, with a local LiveKit or on the deployed site |
| `review.mjs` | Every page: WCAG 2.2 AA rules, sideways scrolling, broken pictures, page errors, screenshots |
| `hosted.mjs https://<site>` | The deployed site, after every deployment. It makes throwaway accounts and deletes them |
| `hosted-booking.mjs https://<site>` | Public booking on the deployed site: link, booking, double booking, moving, cancelling. One minute |
| `scripts/check-services.mjs https://<site>` | Whether each provider accepts the site's settings. Needs `CRON_SECRET` |
| `landing-speed.mjs` | Start page on a desktop and a slow phone |

Load, on a Postgres on the same computer only: `scripts/load/prepare.mjs`, `run.mjs` (requests), `pages.mjs` (time until a page is ready).

## Results, 24 December 2026

| Check | Result |
|---|---|
| Tests | 711 of 711 |
| Types, lint, production build | Clean |
| Secrets | 0 found, history included |
| Migrations and access rules | All passed; RLS on 128 of 128 tables |
| Public journeys | 50 of 50 |
| Tenancy | 57 of 57, 4 skipped (they need the `public` schema) |
| Infrastructure | 26 of 26; all 194 private API operations refuse visitors |
| Accounts apart from each other | 30 of 31; the one can't pass on a preview schema |
| People / settings | 40 of 40 / 52 of 52 |
| Guest meetings | 17 of 17 in a call (Chrome), 8 of 8 at the door (Edge) |
| Pages at 390 and 1440 pixels, app also at 820 | No WCAG finding, no sideways scrolling, no page error |

**26 December 2026:** 735 of 735 tests; 17 migrations, RLS on 129 of 129 tables; real calls with a local LiveKit 26 of 26 (15 in the room, 3 ending, 8 at the door).

Automatic WCAG rules find only part of the problems. No screen reader user has tried the app, and neither have Safari, an iPhone or a real Android phone.

The tests, types, lint, migrations and production build were also run from a clean clone without any settings file, the way CI does.

One check of the microphone level passed in one run and failed in the next, with Chrome's simulated microphone.

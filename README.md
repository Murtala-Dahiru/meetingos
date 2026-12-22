# MeetingOS

**The professional communication and meeting operating system.**

MeetingOS unifies professional communication, meetings, scheduling, AI intelligence, and
relationship context into one seamless workspace. The connecting idea is **Conversation
Continuity**: everything you learn in one interaction is carried into the next.

This repository contains **Phase 1 — the complete product foundation**:

- The public marketing website (`/`)
- The authentication experience (`/sign-in`, `/sign-up`, `/forgot-password`,
  `/reset-password`, `/verify-email`)
- A six-step guided onboarding flow (`/onboarding`)
- The authenticated application shell (persistent sidebar, ⌘K command palette,
  notifications, quick create, workspace switcher, mobile navigation)
- Designed route foundations for all eight product modules
- A reusable, token-driven design system (~30 production-quality components)

Module business logic (live data, video engine, integrations, AI) intentionally ships in
later phases — every screen states honestly what exists today and what is coming.

## Stack

| Layer      | Choice                                              |
| ---------- | --------------------------------------------------- |
| Framework  | [Next.js 16](https://nextjs.org) (App Router, Turbopack) |
| Language   | TypeScript (strict, `noUncheckedIndexedAccess`)     |
| UI         | React 19, Tailwind CSS 4 (CSS-first tokens), Radix UI primitives |
| Icons      | lucide-react                                        |
| Command UI | cmdk                                                |
| Styling    | class-variance-authority + tailwind-merge           |
| Font       | Inter (`next/font/google`)                          |

## Getting started

```bash
npm install
npm run dev        # http://localhost:3000
```

Quality gates:

```bash
npm run typecheck  # tsc --noEmit (strict)
npm run lint       # ESLint 9 flat config (next/core-web-vitals + typescript)
npm run build      # production build (also type-checks)
npm start          # serve the production build
```

## Project structure

```
src/
├── app/                     # App Router routes (see docs/ARCHITECTURE.md)
│   ├── (marketing)/         # Public website — landing page
│   ├── (auth)/              # Split-screen auth screens
│   ├── onboarding/          # Six-step wizard
│   └── (app)/               # Authenticated shell + all module routes
├── components/
│   ├── ui/                  # Design system primitives (button, dialog, …)
│   ├── marketing/           # Landing sections and product previews
│   ├── auth/                # Auth forms and shared auth chrome
│   ├── onboarding/          # Wizard + step components
│   ├── app/                 # App shell (sidebar, topbar, command menu, …)
│   ├── modules/             # Per-module page views
│   ├── settings/            # Settings views
│   └── shared/              # Logo and other cross-surface pieces
└── lib/                     # Routes, config, validation, preferences, auth boundary
docs/
├── ARCHITECTURE.md          # Route map, component inventory, design tokens
└── PHASE-1-REPORT.md        # Delivery report: verification results, limitations
scripts/                     # QA helper scripts (screenshots, functional checks)
```

## The eight modules

| Module                        | Route                    |
| ----------------------------- | ------------------------ |
| Home & Today                  | `/home`                  |
| Universal Inbox               | `/inbox`                 |
| Calendar & Scheduling         | `/calendar`              |
| Meetings & Video              | `/meetings`              |
| Meeting Workspace (contextual)| `/meetings/[id]`         |
| AI Intelligence & Memory      | `/memory`                |
| People & Relationships        | `/people`                |
| Organization & Settings       | `/settings/*`            |

## Honest-by-design notes

- **No fake data.** Module shells use designed empty states that explain what will arrive —
  nothing on an app screen pretends to be live information.
- **Auth boundary.** `src/lib/auth.ts` defines the `AuthGateway` interface with an explicit
  not-configured implementation; the auth screens show a truthful preview notice instead of
  faking sessions. Wire a real backend by swapping that export.
- **Local persistence.** Onboarding drafts, workspace preferences, notification choices, and
  the sidebar state persist to `localStorage` on this device — clearly labeled in the UI —
  until backend services ship.
- **Integrations are planned, not claimed.** Gmail, Outlook, Google Calendar, Zoom, Google
  Meet, Microsoft Teams, and Slack are labeled "Planned" everywhere they appear.

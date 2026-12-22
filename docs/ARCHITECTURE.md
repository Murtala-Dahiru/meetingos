# MeetingOS Architecture — Phase 1

This document maps everything in the foundation: routes, components, design tokens, state,
and the conventions that keep the product coherent as the eight modules gain business logic.

---

## 1. Route map

All routes live in the App Router under `src/app/`. Three route groups keep surfaces isolated:
`(marketing)` (public site), `(auth)` (authentication), and `(app)` (authenticated shell).
Onboarding sits outside the groups as its own full-screen flow.

| Route                        | Group        | Rendering | Purpose |
| ---------------------------- | ------------ | --------- | ------- |
| `/`                          | (marketing)  | Static    | Landing page — 13 sections from hero to FAQ |
| `/sign-in`                   | (auth)       | Static    | Sign-in form (validation, password toggle, remember-me) |
| `/sign-up`                   | (auth)       | Static    | Account creation form (live password rules) |
| `/forgot-password`           | (auth)       | Static    | Request a reset link |
| `/reset-password`            | (auth)       | Dynamic   | Set a new password; requires `?token=`, otherwise renders an honest invalid-link state |
| `/verify-email`              | (auth)       | Dynamic   | Email verification notice; accepts `?email=` for context |
| `/onboarding`                | —            | Static    | Six-step wizard (see §5) |
| `/home`                      | (app)        | Static    | Home & Today — greeting, quick actions, Today/Follow-ups empty states, context panel |
| `/inbox`                     | (app)        | Static    | Universal Inbox — All/Email/Chat scopes with integration-disconnected states |
| `/calendar`                  | (app)        | Static    | Calendar & Scheduling — live month grid respecting week-start preference |
| `/meetings`                  | (app)        | Static    | Meetings & Video — Upcoming/Past/Recordings scopes |
| `/meetings/[id]`             | (app)        | Dynamic   | **Meeting Workspace** (contextual): `/meetings/preview` renders the interactive preview; any other id renders a "meeting not found" state |
| `/memory`                    | (app)        | Static    | AI Intelligence & Memory — search + empty state + content preview |
| `/people`                    | (app)        | Static    | People & Relationships — search + empty state |
| `/settings`                  | (app)        | Static    | Settings overview (section cards; "Overview" nav item active) |
| `/settings/profile`          | (app)        | Static    | Personal profile form (persisted locally) |
| `/settings/appearance`       | (app)        | Static    | Time format + week start (apply instantly) |
| `/settings/notifications`    | (app)        | Static    | Four notification switches (persisted locally) |
| `/settings/organization`     | (app)        | Static    | Organization name/type + danger zone |
| `/settings/members`          | (app)        | Static    | Member table (empty) + invite dialog with validation |
| `/settings/integrations`     | (app)        | Static    | Planned integration cards + first-party card |
| `/settings/security`         | (app)        | Static    | Password / 2FA / sessions cards with honest "arrives with backend" states |
| `/_not-found`                | —            | Static    | Branded 404 with working links |
| `/icon.svg`                  | —            | Static    | Favicon (the MeetingOS mark) |

Special files: `(app)/loading.tsx` (skeleton page), `(app)/error.tsx` (error boundary with
retry). The app shell mounts a global `⌘K`/`Ctrl+K` listener for the command palette.

---

## 2. Directory layout

```
src/
├── app/                          # Routes (see §1)
├── components/
│   ├── ui/                       # Design system primitives (§3)
│   ├── marketing/
│   │   ├── section.tsx           # SectionShell / SectionHeading rhythm
│   │   ├── site-header.tsx       # Sticky nav + mobile drawer
│   │   ├── site-footer.tsx       # Link columns (only real targets)
│   │   ├── previews/             # workspace-preview.tsx — hero product mock
│   │   └── sections/             # 13 landing sections
│   ├── auth/                     # AuthShell, AuthNotice, PasswordInput, 5 forms/views
│   ├── onboarding/               # onboarding-wizard.tsx + steps/ (6)
│   ├── app/                      # App shell (§4)
│   ├── modules/                  # Module page views (home, inbox, calendar, meetings,
│   │                             #   meeting-workspace, memory, people)
│   ├── settings/                 # settings-nav + 7 section views
│   └── shared/                   # logo.tsx (LogoMark + Logo, light/dark tones)
└── lib/
    ├── routes.ts                 # Single source of truth for every route
    ├── config.ts                 # Module metadata, integrations, settings sections,
    │                             #   shared option lists (roles, timezones, org types)
    ├── validation.ts             # Form validators (email, password, name, join code…)
    ├── auth.ts                   # AuthGateway interface + not-configured implementation
    ├── preferences.tsx           # PreferencesProvider (workspace preferences)
    ├── use-local-state.ts        # localStorage-backed state hook
    ├── date.ts                   # Calendar math (month matrix, weekday labels)
    └── utils.ts                  # cn(), getInitials(), humanizeSlug()
```

---

## 3. Design system (`components/ui`)

Every primitive consumes the semantic tokens in `globals.css` — no hard-coded colors,
radii, or shadows in component code.

| Component | Notes |
| --- | --- |
| `button.tsx` | 5 variants (primary/secondary/outline/ghost/destructive), 6 sizes, `loading` state |
| `input.tsx` | Input (leading icon + trailing slot), Textarea, shared `inputControlClass` |
| `field.tsx` | Label + description + error wired via htmlFor / aria-describedby / aria-invalid; clones the control |
| `select.tsx` | Radix Select — trigger, content, item with check, label, separator |
| `combobox.tsx` | Popover + cmdk combobox with search and check marks |
| `checkbox.tsx` | Checkbox + CheckboxLabel (clickable label, description) |
| `radio-group.tsx` | RadioGroup, RadioGroupItem, RadioCard (selectable card) |
| `segmented.tsx` | SegmentedControl on Radix RadioGroup (full keyboard support) |
| `switch.tsx` | Switch + SwitchRow (title + description) |
| `tabs.tsx` | Underline tabs with animated active indicator |
| `card.tsx` | Card / CardHeader / CardTitle / CardDescription / CardContent / CardFooter |
| `table.tsx` | Table, TableHeader, TableBody, TableRow, TableHead, TableCell |
| `badge.tsx` | 7 tones × 2 sizes |
| `status-indicator.tsx` | Dot + label, optional pulse |
| `tooltip.tsx` | Convenience `<Tooltip content>` wrapper (dark inverse pill) |
| `popover.tsx` | Radix Popover content |
| `dropdown-menu.tsx` | Items, labels, separators, checkbox items, destructive variant, shortcuts |
| `dialog.tsx` | Overlay + content, header/title/description/footer, optional close |
| `confirm-dialog.tsx` | Composed confirmation with default/danger tones |
| `drawer.tsx` | Side sheet (left/right) with header/body/footer |
| `command.tsx` | cmdk palette primitives + `CommandDialog` (global ⌘K) |
| `toast.tsx` | ToastProvider + `useToast()` — 4 variants, swipe-to-dismiss |
| `avatar.tsx` | Avatar (initials fallback, 5 sizes) + AvatarGroup |
| `breadcrumbs.tsx` | Data-driven; mobile shows only the current page |
| `skeleton.tsx` | Loading placeholder |
| `empty-state.tsx` | Icon + title + description + actions, 3 sizes |
| `error-state.tsx` | ErrorState (with retry) and PermissionDenied presets |
| `integration-disconnected.tsx` | "Not connected / Planned" card used by Inbox, onboarding, settings |
| `file-upload.tsx` | Real click + drag-and-drop with local file list and remove |
| `date-time.tsx` | Native date/time controls styled to the system |
| `accordion.tsx` | Animated disclosure used by the FAQ |
| `kbd.tsx`, `separator.tsx` | Small utilities |

Conventions inside `ui/`: classes merged with `cn()` (tailwind-merge resolves conflicts),
variants via `class-variance-authority`, one shared focus treatment
(`focus-visible:ring-*` brand ring with offset), and Radix primitives for anything with
overlay/focus-trap semantics.

---

## 4. Application shell

`components/app/app-shell.tsx` composes:

- **Sidebar** — workspace switcher, search entry (⌘K), six module nav items, user menu,
  collapse toggle. Expanded (256px) / collapsed (68px icon rail with tooltips) / hidden on
  mobile. Tablet (768–1023px) always renders the compact rail; the user's collapse choice
  persists via `useLocalState("meetingos:sidebar-collapsed")`.
- **Topbar** — breadcrumbs derived from the pathname (`app-breadcrumbs.tsx`), search
  (mobile), notifications popover (honest empty state), quick-create menu (routes to module
  surfaces, badged "Soon"), avatar menu.
- **MobileNav** — left drawer with the full navigation.
- **CommandMenu** — ⌘K palette: navigation, settings, and actions groups.

---

## 5. Onboarding wizard

`/onboarding` is a six-step state machine (`onboarding-wizard.tsx`):

1. Welcome 2. Personal profile 3. Create or join an organization 4. Preferences
5. Connections (skippable) 6. Summary → **Enter the workspace**

- Progress persists to `localStorage` (`meetingos:onboarding-draft:v1`); returning visitors
  resume where they left off (with a "Resumed from your last visit" note).
- Completed steps are clickable to go back; Back is always available.
- Finishing writes profile/workspace/preferences through `PreferencesProvider`, clears the
  draft, shows a success toast, and routes to `/home`.

## 6. State model

| Concern | Where | Key |
| --- | --- | --- |
| Profile, workspace, time format, week start | `PreferencesProvider` | `meetingos:preferences:v1` |
| Onboarding draft | wizard component | `meetingos:onboarding-draft:v1` |
| Sidebar collapse | `useLocalState` | `meetingos:sidebar-collapsed` |
| Notification choices | `useLocalState` | `meetingos:notification-prefs` |

`PreferencesProvider` mounts in the `(app)` layout and the onboarding layout — both read the
same storage key, so onboarding changes are visible in the shell immediately. All
localStorage hydration happens after mount (SSR-safe), with targeted lint suppressions
documented inline.

## 7. Design tokens (`src/app/globals.css`)

Single Tailwind 4 `@theme` block, retunable in one place:

- **Brand** — `brand-50…950` refined indigo; `brand-600` is the primary accent.
- **Surfaces & ink** — `background`, `surface`, `surface-strong`, `foreground`,
  `muted-foreground`, `subtle-foreground`, `border`, `border-strong`.
- **Inverse** — `inverse`, `inverse-foreground`, `inverse-muted-foreground` for tooltips,
  the meeting stage, and dark overlays.
- **Status** — `success/warning/danger/info` × `50/100/200/600/700`.
- **Type** — Inter via `next/font`; display scale `display-sm…xl` with tightened tracking.
- **Radius** — `sm .375rem → 3xl 1.25rem` (one degree rounder than defaults).
- **Shadows** — five layered, low-opacity stacks (`xs…xl`).
- **Motion** — `--ease-emphasized` plus named animations (`fade-in`, `zoom-in`,
  `slide-in-right`, accordion, …); a global `prefers-reduced-motion` guard disables them.

## 8. Authentication boundary

`src/lib/auth.ts` defines:

```ts
interface AuthGateway {
  signIn(input): Promise<AuthResult>;
  signUp(input): Promise<AuthResult>;
  requestPasswordReset(email): Promise<AuthResult>;
  resetPassword(input): Promise<AuthResult>;
  resendVerification(email): Promise<AuthResult>;
}
```

The exported `authGateway` is the not-configured implementation: every method resolves
`{ ok: false, code: "not-configured" }`, and the screens render `AUTH_NOT_CONFIGURED_NOTICE`
plus a link to preview the workspace. **To connect a backend, implement the interface and
swap the export — no screen code changes.** `previewLatency()` adds a brief, clearly
commented delay so loading states are observable in the preview; delete it when the gateway
does real network work. No secrets ever ship in client code.

# MeetingOS design system

Source of truth: `src/app/globals.css` (tokens), `src/components/ui/*` (primitives),
`src/components/app/*` (shell). Components use semantic tokens. The only fixed
colours belong to surfaces that are dark in both themes: the meeting room, the
sign-in panel and the landing page's "During" section.

## 1. Principles

1. **The next thing first.** Each page has one focal panel or statement: the day on Home, the next meeting on Meetings, what came out of it on a finished meeting. Everything else is a flat section with a hairline heading.
2. **Colour means something.** Cobalt is action, selection and intelligence. Warm red-orange (`live`) is a meeting that is running or starts within ten minutes, and nothing else.
3. **Say it in a sentence.** Prefer "2 commitments are overdue" with a link over a row of tiles or pills.
4. **Boxes for objects only.** A form, a dialog or one meeting may have a border. Lists and page sections may not.
5. **Real data only.** No invented counts, ratings or activity. Empty states say what is true and offer the next step.

## 2. Colour

| Token | Light | Dark | Use |
|---|---|---|---|
| `chrome` | `#edeff4` | `#090a0d` | Title bar and module rail |
| `background` | `#ffffff` | `#13151a` | Page, panels, inputs |
| `surface` | `#f6f7f9` | `#0c0e12` | Quiet wells (day ribbon, panel footers) |
| `surface-strong` | `#eceef2` | `#1f222a` | Hover and selected rows |
| `elevated` | `#ffffff` | `#1a1d24` | Menus, dialogs, sheets |
| `foreground` | `#14161c` | `#eceef2` | Text |
| `muted-foreground` | `#4c515d` | `#a7abb8` | Secondary text |
| `subtle-foreground` | `#626875` | `#8d92a0` | Metadata, placeholders. Never add opacity: it drops below 4.5:1 |
| `border` / `border-strong` | `#e4e6ec` / `#cdd1da` | `#242832` / `#363b47` | Dividers / control edges |
| `ink` | `#14161c` | `#ededef` | Primary button |
| `brand-600` | `#3451dc` | `#4762ea` | Fills and icons |
| `brand-700` | `#2a41bb` | `#a6b8ff` | **Accent text.** `brand-600` text fails contrast in dark |
| `live-600` | `#c8451a` | `#c84d22` | Live or about to start |

Status ramps: `success`, `warning`, `danger`, `info`. In both themes 50/100 is a
tinted fill, 200 a tinted border, 500/600 a solid fill, 700/800 readable text.

**Personal colour.** `Avatar` gives each name one quiet hue (`hueOf(name)`), so a
person looks the same in the room, the inbox and a meeting record. In People, a
colour chosen by the user wins.

**Theme mechanics.** `html.dark` is set before first paint by an inline script
in `src/app/layout.tsx` from `localStorage["meetingos:theme"]` (`light | dark | system`).
`useTheme()` (`src/lib/theme.ts`) reads/changes it; changes suppress transitions
for one frame. Marketing pages wrap in `.force-light` (art-directed in light).
The `dark:` Tailwind variant is class-based and ignores `.force-light` subtrees.

## 3. Type

One family, **Hanken Grotesk**, for interface and headlines. **Geist Mono** only for
keys, codes and links. Both load through `next/font`. Sentence case everywhere.

| Token | Size / line | Use |
|---|---|---|
| `text-2xs` | 11/16 | Counters and calendar labels only |
| `text-caption` | 12/16 | Metadata |
| `text-body` | 14/20 | Interface text |
| `text-subtitle` | 16/22 | Section headings (`SectionTitle`) |
| `text-title-3` / `-2` / `-1` | 20/28, 24/32, 28/36 | Page and object titles |
| Marketing | 34 to 96 | Weight 600, tracking -0.035 to -0.05em |

`cn()` uses an extended `tailwind-merge` that knows these sizes (`src/lib/utils.ts`).

## 4. Shape, space, motion

- 4px grid. Controls 32px (toolbars), 36px (default), 40 to 48px (large). Phone targets 44px.
- Radius: 7px small, 9px controls, 11 to 15px panels. Shadows only on things that float and on marketing product pictures.
- 150ms for colour, 200 to 240ms for panels. `prefers-reduced-motion` is honoured.
- Icons: `lucide-react` only, stroke 1.6 to 1.8, `aria-hidden`; the button carries the label.

## 5. Shell

- `AppShell`: title bar (48px), `AppRail` (80px, icon pill plus label, unread badge), content sheet. `--chrome-h` is the height full-height views subtract; on phones also subtract the 56px tab bar.
- `UpNext`: the next meeting in the title bar on every page. From ten minutes before it turns `live` and offers Join. Data: `GET /api/shell` (read-only).
- Phones: title bar plus bottom tabs. The meeting room is immersive (no shell).

## 6. Components

| Component | Notes |
|---|---|
| `Button` | `primary` (ink), `accent` (cobalt), `live`, `secondary`, `outline`, `ghost`, `destructive`; `loading` |
| `SectionTitle` | Heading, count and actions over a hairline. Default way to divide a page |
| `Badge` | Status that must be scanned in a list. Not for plain facts |
| `SegmentedControl` / `Tabs` | Same data, another view / another part of the page |
| `Input` | Use `leadingIcon`, never an absolutely positioned icon |
| `Avatar`, `AvatarGroup`, `PersonMark` | Personal hue |
| `DayRibbon` | The day to scale; a list on phones |
| `ProductShot` | A real product picture on the marketing site; cropped on phones to stay readable |

**Meeting room.** Status at left, five personal controls centred, panels and Leave at
right, all labelled from 1024px. A device that is off is red with a struck icon; an
open panel is white. The current agenda topic is always in the header.

## 7. Accessibility

- WCAG 2.2 A/AA rules run with the project's own `axe-core`. Exempt: the experimental "label in name" rule where the extra text is decorative (avatar initials, "Ctrl K") or an event's name adds its date.
- Accessible names contain the visible words, so voice control works.
- Visible focus on everything; Escape closes; skip link in the shell.

## 8. Product pictures

`public/product/*.png` (2880x1800) and `src/app/opengraph-image.png` are captures of the
running product with sample data; the "Demo Mode" badge is hidden for the picture. To
renew: start a `preview_<name>` server with Demo Mode, then run
`node scripts/e2e/product-pictures.mjs http://localhost:<port> preview_<name> <folder>`.
It makes a day of sample work (`sample-day.mjs`) and captures every picture at 1440x900,
scale 2. The room needs LiveKit; everybody has the camera off, because no real or
generated faces are used.

#!/usr/bin/env python3
"""Build the self-contained MeetingOS product-tour HTML page.

Reads screenshots from /tmp/tour, embeds them as base64 JPEGs, and writes a
single-file, dependency-free tour page (plus copies of the original PNGs) to
download/meetingos-phase1/.
"""

import base64
import io
import shutil
from pathlib import Path

from PIL import Image

TOUR_DIR = Path("/tmp/tour")
OUT_DIR = Path("/home/z/my-project/download/meetingos-phase1")
SCREENSHOTS_DIR = OUT_DIR / "screenshots"
OUT_FILE = OUT_DIR / "product-tour.html"
JPEG_QUALITY = 78

# ─── Tour content ────────────────────────────────────────────────────────────

D = "Desktop · 1440"
T = "Tablet · 834"
M = "Mobile · 390"

SECTIONS = [
    {
        "id": "website",
        "nav": "Website",
        "title": "Public website",
        "intro": "A conversion-focused marketing site: honest copy, a hero preview built from real UI components, and every claim labeled truthfully — integrations are “Planned”, pricing is “Preliminary”, and no invented social proof anywhere.",
        "shots": [
            ("web-hero", "Hero & product preview", "Value proposition, Get Started / Explore CTAs, and a faithful miniature of the app built from the actual design system.", D),
            ("web-problem", "The problem", "Four pains of fragmented professional communication — five tools per topic, meetings without memory, scheduling ping-pong, relationships as rows.", D),
            ("web-product", "Eight modules, one system", "Every card is a real, working route into the product.", D),
            ("web-inbox", "Universal Inbox showcase", "One triage queue for Gmail, Outlook, and Slack — with AI summaries and self-resurfacing follow-ups.", D),
            ("web-meetings", "Native video meetings showcase", "First-party video with agenda, notes, and transcript docked beside the stage.", D),
            ("web-memory", "AI Intelligence & Memory showcase", "Meeting recaps, action items, and relationship context — with a clear “never trains our models” commitment.", D),
            ("web-continuity", "Conversation Continuity", "The signature idea: before, during, and after — context compounds instead of resetting.", D),
            ("web-integrations", "Integrations — planned vs. first-party", "Seven clearly-labeled planned connections beside the native, no-connection-required capabilities.", D),
            ("web-security", "Security & privacy", "Six design principles — and no certification claims that haven’t been earned.", D),
            ("web-how", "How MeetingOS works", "Four steps from first login to full memory.", D),
            ("web-pricing", "Pricing — preliminary", "Three draft tiers, explicitly marked “plans under review, nothing is charged in this preview.”", D),
            ("web-faq", "FAQ", "Honest answers, including the questions other products hedge.", D),
            ("web-footer", "Footer", "Only links that actually resolve.", D),
        ],
    },
    {
        "id": "auth",
        "nav": "Authentication",
        "title": "Authentication",
        "intro": "The complete interface — validation, password visibility toggles, loading and error states. No backend is connected yet, so submissions end in a truthful “authentication isn’t connected” notice instead of a fake success.",
        "shots": [
            ("auth-signin", "Sign in", "Email/password validation, remember-me, and an honest preview notice after submit.", D),
            ("auth-signup", "Create account", "Live password rules and an optional launch-updates opt-in.", D),
            ("auth-forgot", "Forgot password", "Request a reset link.", D),
            ("auth-reset", "Reset password — valid link", "Token-aware with confirmation validation.", D),
            ("auth-reset-invalid", "Reset password — invalid link", "A designed recovery state when the token is missing.", D),
            ("auth-verify", "Email verification", "Context-aware verification notice with resend.", D),
        ],
    },
    {
        "id": "onboarding",
        "nav": "Onboarding",
        "title": "Onboarding",
        "intro": "A six-step guided setup — under two minutes, fully resumable, and skippable. Progress persists on the device; completed steps are clickable to go back.",
        "shots": [
            ("onboarding-1", "Step 1 — Welcome", "What’s coming, with a skip option for the impatient.", D),
            ("onboarding-2", "Step 2 — Personal profile", "Name, email, role, and auto-detected time zone.", D),
            ("onboarding-3", "Step 3 — Organization", "Create an organization or join with an invite code.", D),
            ("onboarding-4", "Step 4 — Preferences", "Time format and start of week, applied instantly across the app.", D),
            ("onboarding-5", "Step 5 — Connections", "All integrations clearly “Planned” — this step is entirely optional.", D),
            ("onboarding-6", "Step 6 — Summary", "A recap of everything chosen, then straight into the workspace.", D),
        ],
    },
    {
        "id": "workspace",
        "nav": "Workspace",
        "title": "Workspace & modules",
        "intro": "The authenticated shell: collapsible sidebar, ⌘K global search, quick create, notifications, and a designed home for every module. Empty states say what will arrive — nothing pretends to be live data.",
        "shots": [
            ("app-home", "Home & Today", "Personalized greeting, quick actions, Today and Follow-ups surfaces, and a contextual right panel.", D),
            ("app-user-menu", "Account menu", "Profile, preferences, workspace settings, and honest “coming soon” entries.", D),
            ("app-notifications", "Notifications", "A designed all-caught-up state.", D),
            ("app-command", "Global search — ⌘K", "A command palette that filters and navigates by keyboard.", D),
            ("app-home-collapsed", "Collapsible sidebar", "A 68px icon rail with tooltips; the choice persists.", D),
            ("app-inbox", "Universal Inbox — All", "The unified triage surface.", D),
            ("app-inbox-email", "Universal Inbox — Email", "Per-channel integration states, honestly labeled.", D),
            ("app-calendar", "Calendar & Scheduling", "A live month grid that respects the week-start preference.", D),
            ("app-meetings", "Meetings & Video", "Upcoming / past / recordings scopes.", D),
            ("app-workspace", "Meeting Workspace", "The contextual in-meeting experience — stage, participants, notes, and working mic/camera toggles.", D),
            ("app-memory", "AI Intelligence & Memory", "Searchable memory with a privacy commitment built in.", D),
            ("app-people", "People & Relationships", "Context for every person you meet with.", D),
        ],
    },
    {
        "id": "settings",
        "nav": "Settings",
        "title": "Organization & Settings",
        "intro": "Seven settings sections — the ones that can work locally (profile, appearance, notifications, organization) really do; the ones that need a backend say so.",
        "shots": [
            ("settings-overview", "Overview", "Quick access to every section, with the current one highlighted in the rail.", D),
            ("settings-profile", "Profile", "Edits persist on this device and flow into the shell immediately.", D),
            ("settings-integrations", "Integrations", "Planned connections plus the first-party capabilities card.", D),
            ("settings-members", "Members", "The roster surface with an invite action.", D),
            ("settings-invite", "Invite a member", "A real dialog with real validation and an honest delivery note.", D),
        ],
    },
    {
        "id": "tablet",
        "nav": "Tablet",
        "title": "Tablet",
        "intro": "At 768–1023px the sidebar automatically becomes the compact rail — no shrunken desktop.",
        "shots": [
            ("tablet-home", "Home on tablet", "Compact navigation, full content.", T),
            ("tablet-calendar", "Calendar on tablet", "The month grid adapts its cell heights.", T),
        ],
    },
    {
        "id": "mobile",
        "nav": "Mobile",
        "title": "Mobile",
        "intro": "At 390px: compact navigation, touch-friendly controls, and zero horizontal overflow — verified at every width.",
        "shots": [
            ("mobile-landing", "Landing page", "The hero holds up on a phone.", M),
            ("mobile-signin", "Sign in", "Auth flows are single-column and thumb-friendly.", M),
            ("mobile-home", "Home & Today", "Quick actions stack into a tidy grid.", M),
            ("mobile-nav", "Navigation drawer", "The full sidebar experience, one tap away.", M),
            ("mobile-workspace", "Meeting Workspace", "Stage above, tabs below — no cramped controls.", M),
        ],
    },
]

CSS = """
:root{--brand:#4f46e5;--brand-strong:#4338ca;--brand-soft:#eef2ff;--ink:#0f172a;--muted:#475569;--subtle:#64748b;--border:#e2e8f0;--surface:#f8fafc;--radius:14px}
*{box-sizing:border-box;margin:0;padding:0}
html{scroll-behavior:smooth}
body{font-family:Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;color:var(--ink);background:var(--surface);-webkit-font-smoothing:antialiased;line-height:1.5}
a{color:inherit;text-decoration:none}
.wrap{max-width:1120px;margin:0 auto;padding:0 24px}
/* Header */
.topbar{position:sticky;top:0;z-index:40;background:rgba(255,255,255,.88);backdrop-filter:blur(10px);border-bottom:1px solid var(--border)}
.topbar .wrap{display:flex;align-items:center;gap:20px;height:60px}
.brand{display:flex;align-items:center;gap:10px;font-weight:600;font-size:15px;letter-spacing:-.01em}
.brand .os{color:var(--brand)}
.topnav{display:flex;gap:2px;overflow-x:auto;scrollbar-width:none}
.topnav::-webkit-scrollbar{display:none}
.topnav a{font-size:13px;font-weight:500;color:var(--muted);padding:7px 11px;border-radius:8px;white-space:nowrap}
.topnav a:hover{background:#f1f5f9;color:var(--ink)}
/* Hero */
.hero{padding:72px 0 48px;text-align:center}
.hero .badge{display:inline-flex;align-items:center;gap:8px;font-size:12px;font-weight:600;color:var(--brand);background:var(--brand-soft);border:1px solid #e0e7ff;border-radius:999px;padding:5px 14px}
.hero h1{font-size:clamp(32px,5vw,52px);line-height:1.06;letter-spacing:-.03em;font-weight:600;margin-top:22px}
.hero h1 em{font-style:normal;color:var(--brand)}
.hero p{max-width:640px;margin:18px auto 0;color:var(--muted);font-size:17px}
.chips{display:flex;flex-wrap:wrap;gap:8px;justify-content:center;margin-top:26px}
.chips span{font-size:12.5px;font-weight:500;color:var(--muted);background:#fff;border:1px solid var(--border);border-radius:999px;padding:6px 13px}
.run{max-width:560px;margin:34px auto 0;background:#0f172a;color:#e2e8f0;border-radius:12px;padding:18px 22px;text-align:left;font-size:13px}
.run b{color:#fff;display:block;margin-bottom:8px;font-size:12px;text-transform:uppercase;letter-spacing:.08em;color:#94a3b8}
.run code{display:block;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;color:#a5b4fc;padding:2px 0}
.run .c{color:#64748b}
/* Sections */
section.block{padding:56px 0 8px;scroll-margin-top:76px}
.shead{max-width:760px}
.shead .eyebrow{font-size:12px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:var(--brand)}
.shead h2{font-size:clamp(24px,3vw,32px);letter-spacing:-.02em;font-weight:600;margin-top:10px}
.shead p{color:var(--muted);margin-top:10px;font-size:15px}
/* Cards */
.shots{display:flex;flex-direction:column;gap:30px;margin:36px 0 64px}
figure.shot{background:#fff;border:1px solid var(--border);border-radius:var(--radius);overflow:hidden;box-shadow:0 1px 2px rgba(15,23,42,.05)}
.shot header{display:flex;align-items:center;gap:12px;padding:15px 20px;border-bottom:1px solid var(--border);flex-wrap:wrap}
.shot h3{font-size:14.5px;font-weight:600;letter-spacing:-.01em}
.shot .vp{margin-left:auto;font-size:11px;font-weight:600;color:var(--subtle);background:var(--surface);border:1px solid var(--border);border-radius:999px;padding:3px 10px;white-space:nowrap}
.shot figcaption{padding:12px 20px 0;color:var(--muted);font-size:13.5px}
.shot .imgbox{padding:14px}
.shot img{display:block;width:100%;height:auto;border:1px solid var(--border);border-radius:9px;cursor:zoom-in;transition:box-shadow .15s}
.shot img:hover{box-shadow:0 8px 24px rgba(15,23,42,.12)}
.row{display:flex;flex-wrap:wrap;gap:30px}
.row figure.shot{flex:1 1 300px;max-width:420px;margin:0 auto}
/* Lightbox */
.lb{position:fixed;inset:0;z-index:100;background:rgba(15,23,42,.82);display:none;align-items:flex-start;justify-content:center;padding:28px;cursor:zoom-out;overflow:auto}
.lb.open{display:flex}
.lb img{max-width:100%;max-height:calc(100vh - 56px);border-radius:10px;box-shadow:0 24px 64px rgba(0,0,0,.4)}
.lb .hint{position:fixed;bottom:18px;left:50%;transform:translateX(-50%);color:#cbd5e1;font-size:12px;background:rgba(15,23,42,.7);padding:6px 14px;border-radius:999px}
/* Footer */
footer{border-top:1px solid var(--border);background:#fff;padding:36px 0 48px;color:var(--subtle);font-size:13px;text-align:center}
footer b{color:var(--ink)}
@media (max-width:640px){.hero{padding:48px 0 32px}.topbar .wrap{gap:10px}}
"""

JS = """
(function(){
  var lb=document.createElement('div');lb.className='lb';lb.setAttribute('role','dialog');lb.setAttribute('aria-label','Screenshot viewer');lb.setAttribute('aria-modal','true');lb.setAttribute('aria-hidden','true');
  var img=document.createElement('img');img.alt='Screenshot, enlarged';
  var hint=document.createElement('div');hint.className='hint';hint.textContent='Click anywhere or press Esc to close';
  lb.appendChild(img);lb.appendChild(hint);document.body.appendChild(lb);
  function close(){lb.classList.remove('open');lb.setAttribute('aria-hidden','true');document.body.style.overflow='';}
  function open(src){img.src=src;lb.classList.add('open');lb.setAttribute('aria-hidden','false');document.body.style.overflow='hidden';}
  lb.addEventListener('click',close);
  document.addEventListener('keydown',function(e){if(e.key==='Escape'&&lb.classList.contains('open'))close();});
  document.querySelectorAll('.shot img').forEach(function(el){
    el.addEventListener('click',function(){open(el.getAttribute('data-full')||el.src);});
  });
})();
"""

LOGO_SVG = (
    '<svg width="28" height="28" viewBox="0 0 32 32" fill="none" aria-hidden="true">'
    '<rect width="32" height="32" rx="8" fill="#4F46E5"/>'
    '<path d="M10.8 22v-8.2a2.6 2.6 0 0 1 5.2 0V22M16 13.8a2.6 2.6 0 0 1 5.2 0V22" '
    'stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>'
)


def embed_image(path: Path) -> str:
    """Return a data URI for the screenshot as an optimized JPEG."""
    image = Image.open(path).convert("RGB")
    buffer = io.BytesIO()
    image.save(buffer, format="JPEG", quality=JPEG_QUALITY, optimize=True)
    encoded = base64.b64encode(buffer.getvalue()).decode("ascii")
    return f"data:image/jpeg;base64,{encoded}"


def build() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    SCREENSHOTS_DIR.mkdir(parents=True, exist_ok=True)

    nav_links = "".join(
        f'<a href="#{section["id"]}">{section["nav"]}</a>' for section in SECTIONS
    )

    section_html = []
    total_shots = 0
    total_bytes = 0

    for section in SECTIONS:
        # Mobile/tablet rows use a horizontal card layout; desktop stays full-width.
        use_row = section["id"] in ("tablet", "mobile")
        cards = []
        for file, title, caption, viewport in section["shots"]:
            src = TOUR_DIR / f"{file}.png"
            if not src.exists():
                raise SystemExit(f"Missing screenshot: {src}")
            uri = embed_image(src)
            total_shots += 1
            total_bytes += len(uri)
            # Also keep the lossless original next to the tour.
            shutil.copy2(src, SCREENSHOTS_DIR / f"{file}.png")
            cards.append(
                "<figure class='shot'>"
                f"<header><h3>{title}</h3><span class='vp'>{viewport}</span></header>"
                f"<figcaption>{caption}</figcaption>"
                f"<div class='imgbox'><img loading='lazy' src='{uri}' alt='{title} — MeetingOS screenshot'></div>"
                "</figure>"
            )
        inner = f"<div class='row'>{''.join(cards)}</div>" if use_row else f"<div class='shots'>{''.join(cards)}</div>"
        section_html.append(
            f"<section class='block wrap' id='{section['id']}'>"
            f"<div class='shead'><p class='eyebrow'>{section['nav']}</p>"
            f"<h2>{section['title']}</h2><p>{section['intro']}</p></div>"
            f"{inner}</section>"
        )

    html = f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>MeetingOS — Product Tour · Phase 1</title>
<meta name="description" content="A guided visual tour of the MeetingOS Phase 1 product foundation — every screen captured from the production build.">
<style>{CSS}</style>
</head>
<body>
<div class='topbar'><div class='wrap'>
<div class='brand'>{LOGO_SVG}<span>Meeting<span class='os'>OS</span></span></div>
<nav class='topnav' aria-label='Tour sections'>{nav_links}</nav>
</div></div>

<header class='hero wrap'>
<span class='badge'>Phase 1 · Product foundation</span>
<h1>See the <em>MeetingOS</em> platform</h1>
<p>A guided tour of every surface — the public website, the authentication experience, onboarding,
the workspace shell, all eight modules, settings, and the responsive layouts. Every screenshot
below is captured from the real production build.</p>
<div class='chips'>
<span>24 routes</span><span>33 design-system components</span><span>Next.js 16</span>
<span>React 19</span><span>TypeScript strict</span><span>Tailwind CSS 4</span><span>{total_shots} screens</span>
</div>
<div class='run'>
<b>Run it live</b>
<code>npm install</code>
<code>npm run dev <span class='c'># → http://localhost:3000</span></code>
<code class='c'># or: npm run build &amp;&amp; npm start</code>
</div>
</header>

{''.join(section_html)}

<footer><div class='wrap'>
<p><b>MeetingOS — Phase 1 foundation.</b> Module business logic, the authentication backend, and
third-party integrations ship in later phases; every screen states honestly what exists today.</p>
<p style='margin-top:10px'>Captured from the production build · {total_shots} screens ·
docs in the repository: README.md, docs/ARCHITECTURE.md, docs/PHASE-1-REPORT.md</p>
</div></footer>

<script>{JS}</script>
</body>
</html>"""

    OUT_FILE.write_text(html, encoding="utf-8")
    size_mb = OUT_FILE.stat().st_size / (1024 * 1024)
    print(f"Wrote {OUT_FILE}")
    print(f"  sections: {len(SECTIONS)}, screenshots embedded: {total_shots}")
    print(f"  embedded image data: {total_bytes / (1024 * 1024):.1f} MB, file size: {size_mb:.1f} MB")
    print(f"  lossless originals copied to: {SCREENSHOTS_DIR}")


if __name__ == "__main__":
    build()

#!/usr/bin/env python3
"""Inspect captured DOM fragments: print structural landmarks for assembly design."""
import json, re, sys
from pathlib import Path

LIVE = Path("/tmp/live")

def load(name: str) -> str:
    raw = LIVE.joinpath(f"{name}.json").read_text().strip()
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        return raw

def find(html: str, pattern: str, n=1, ctx=260):
    out = []
    for m in re.finditer(pattern, html, re.S):
        s = max(0, m.start() - 20)
        out.append(html[s:m.end() + ctx])
        if len(out) >= n:
            break
    return out or ["(no match)"]

which = sys.argv[1] if len(sys.argv) > 1 else "shell"
if which == "shell":
    h = load("shell-home")
    print("== LEN", len(h))
    print("== aside classes:", find(h, r'<aside[^>]*>')[0][:400])
    print("\n== topbar header:", find(h, r'<header[^>]*>')[0][:500])
    print("\n== breadcrumbs:", find(h, r'<nav aria-label="Breadcrumb".{0,900}?</nav>')[:1][0][:900])
    print("\n== nav items (first 2):")
    for frag in find(h, r'<a [^>]*href="/home"[^>]*>.*?</a>', 2, 300): print(frag[:400], "\n--")
    print("\n== user menu trigger:", find(h, r'aria-label="Account menu for [^"]*"')[0][:420])
    print("\n== workspace switcher:", find(h, r'aria-label="Workspace: [^"]*"')[0][:420])
    print("\n== search button:", find(h, r'aria-label="Search MeetingOS"')[0][:300])
    print("\n== collapse button:", find(h, r'aria-label="Collapse sidebar"')[0][:300])
    print("\n== main id:", find(h, r'<main[^>]*>')[0][:120])
elif which == "landing":
    h = load("landing")
    print("== LEN", len(h))
    print("== header nav links:", find(h, r'<nav aria-label="Marketing".{0,700}?</nav>')[:1][0][:700])
    print("\n== first section id:", find(h, r'id="[a-z-]+"')[0][:120])
    print("\n== ids on page:", sorted(set(re.findall(r'id="([a-z-]+)"', h))))
    print("\n== hero CTA links:", find(h, r'href="/sign-up"[^>]*>', 3, 60))
elif which == "palette":
    h = load("palette-open")
    parts = h.split("<!--MOS-SPLIT-->")
    print("parts:", len(parts))
    for p in parts:
        print("== part head:", p[:260].replace("\n", " "))
    d = parts[-1] if len(parts) > 1 else parts[0]
    print("\n== input:", find(d, r'<input[^>]*>')[0][:300])
    print("\n== first cmdk item:", find(d, r'role="option"[^>]*>')[0][:340])
    print("\n== group headings:", find(d, r'cmdk-group-heading[^>]*>[^<]*<', 3, 40))
elif which == "select":
    h = load("select-open")
    parts = h.split("<!--MOS-SPLIT-->")
    print("parts:", len(parts))
    s = parts[-1]
    print("== wrapper:", s[:200])
    print("\n== content:", find(s, r'<div[^>]*role="listbox"[^>]*>')[0][:300])
    print("\n== first item:", find(s, r'role="option"[^>]*>.*?</div>', 1, 200)[0][:400])
elif which == "signin":
    h = load("signin")
    print("== LEN", len(h))
    print("== checkbox (checked):", find(h, r'<button[^>]*role="checkbox"[^>]*>.*?</button>')[0][:420])
    print("\n== password toggle:", find(h, r'aria-label="(Show|Hide) password"')[0][:200])
    print("\n== auth layout left panel:", find(h, r'<div[^>]*class="[^"]*hidden[^"]*lg:[^"]*"')[0][:300])
elif which == "home":
    h = load("home")
    print("== LEN", len(h))
    print("== page header:", h[:500])
elif which == "aside-col":
    h = load("aside-collapsed")
    print("== LEN", len(h))
    print("== aside:", h[:400])
    print("\n== nav item collapsed:", find(h, r'<a [^>]*href="/home"[^>]*>.*?</a>', 1, 300)[0][:400])
elif which == "toast":
    h = load("toast-live")
    print(h[:800])
elif which == "notice":
    h = load("signin-notice")
    print("== notice:", find(h, r'role="status"')[0][:500])
    print("\n== button after submit:", find(h, r'type="submit"[^>]*>.{0,120}', 1, 120)[0][:260])
elif which == "css":
    css = LIVE.joinpath("app.css").read_text()
    print("== @font-face blocks:")
    for m in re.finditer(r'/\* (\w[\w-]*) \*/\s*@font-face\s*\{[^}]*\}', css):
        block = m.group(0)
        fam = re.search(r"font-family:([^;]+);", block).group(1)
        weight = re.search(r"font-weight:([^;]+);", block).group(1)
        url = re.search(r"url\(([^)]+)\)", block).group(1)
        print(f"  subset={m.group(1):12s} family={fam.strip():28s} weight={weight.strip():8s} file={url.split('/')[-1]}")
    print("\n== total css len:", len(css))
    print("\n== animation keyframes present:", re.findall(r'@keyframes ([\w-]+)', css))
elif which == "faq":
    h = load("faq-open")
    print("== open item:", find(h, r'data-state="open"')[0][:500])
    print("\n== closed trigger:", find(h, r'data-state="closed"[^>]*>')[0][:300])

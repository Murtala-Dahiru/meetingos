#!/usr/bin/env python3
"""Assemble the single-file MeetingOS live app.

Combines the captured production DOM (real markup), the compiled Tailwind CSS
with embedded Inter fonts, and the vanilla-JS interaction layer into one
self-contained HTML file that runs from anywhere with zero install.
"""

import base64
import json
import re
import sys
from pathlib import Path
from urllib.parse import quote

LIVE = Path("/tmp/live")
JS_PATH = Path("/home/z/my-project/scripts/live-app.js")
OUT = Path("/home/z/my-project/download/meetingos-live-app.html")

# ─────────────────────────────────────────────────────── loaders

def load(name: str) -> str:
    raw = LIVE.joinpath(f"{name}.json").read_text().strip()
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        return raw

def balanced(html: str, start_pattern: str, tag: str) -> str:
    """Extract the full element (with nested same-tag children) for a start pattern."""
    m = re.search(start_pattern, html)
    if not m:
        raise SystemExit(f"balanced(): no match for {start_pattern!r}")
    i = m.start()
    open_re = re.compile(rf"<{tag}\b")
    close_re = re.compile(rf"</{tag}>")
    depth = 0
    pos = i
    while True:
        nxt_open = open_re.search(html, pos)
        nxt_close = close_re.search(html, pos)
        if not nxt_close:
            raise SystemExit(f"balanced(): unbalanced {tag} for {start_pattern!r}")
        if nxt_open and nxt_open.start() < nxt_close.start():
            depth += 1
            pos = nxt_open.end()
        else:
            depth -= 1
            pos = nxt_close.end()
            if depth == 0:
                return html[i:pos]

def svg_of(container: str, needle: str = "<svg") -> str:
    m = re.search(rf"<svg[^>]*{needle[len('<svg'):] if needle != '<svg' else ''}.*?</svg>", container, re.S) if needle != "<svg" else re.search(r"<svg.*?</svg>", container, re.S)
    if not m:
        raise SystemExit(f"svg_of: no svg in container starting {container[:80]!r}")
    return m.group(0)

def strip_scripts(html: str) -> str:
    html = re.sub(r"<script\b.*?</script>", "", html, flags=re.S)
    html = re.sub(r"<next-route-announcer\b.*?</next-route-announcer>", "", html, flags=re.S)
    return html

# ─────────────────────────────────────────────────────── CSS + fonts

def build_css() -> str:
    css = (LIVE / "app.css").read_text()
    urls = sorted(set(re.findall(r"url\(\.\./media/([^)]+)\)", css)))
    for name in urls:
        data = LIVE.joinpath("fonts", name).read_bytes()
        b64 = base64.b64encode(data).decode("ascii")
        css = css.replace(f"url(../media/{name})", f"url(data:font/woff2;base64,{b64})")
    remaining = re.findall(r"url\((?!data:)[^)]*\)", css)
    if remaining:
        raise SystemExit(f"css still references external assets: {remaining}")
    return css

# ─────────────────────────────────────────────────────── fragments

def build_fragments() -> dict:
    shell = load("shell-home")
    f = {}
    m = re.search(r'<a href="#main-content".*?</a>', shell, re.S)
    f["skipLink"] = m.group(0)
    f["asideExpanded"] = balanced(shell, r"<aside\b", "aside")
    f["asideCollapsed"] = strip_scripts(load("aside-collapsed"))
    f["header"] = balanced(shell, r"<header\b", "header")

    # toast viewport (empty) + item templates per variant
    ol = balanced(load("toast-live"), r"<ol\b", "ol")
    f["toastViewport"] = re.sub(r"<li\b.*?</li>", "", ol, flags=re.S)
    f["toastInfo"] = balanced(load("toast-live"), r"<li\b", "li")
    f["toastSuccess"] = balanced(load("toast-success"), r"<li\b", "li")

    # auth notice: generic (children swapped for a <!--LINK--> marker)
    notice = balanced(load("signin-notice"), r'<div[^>]*role="status"', "div")
    notice, n = re.subn(r'<div class="mt-2 font-medium">.*?</div>', "<!--LINK-->", notice, flags=re.S)
    if n != 1:
        raise SystemExit(f"notice children replace count = {n}")
    f["notice"] = notice

    # checkbox "checked" indicator (svg inside a span)
    box = balanced(load("signin"), r'<button[^>]*role="checkbox"', "button")
    m = re.search(r'<span[^>]*class="flex items-center justify-center text-white".*?</span>', box, re.S)
    f["checkboxCheck"] = m.group(0)

    # icons
    signin = load("signin")
    eye_btn = balanced(signin, r'<button[^>]*aria-label="Show password"', "button")
    f["eye"] = svg_of(eye_btn)
    f["eyeOff"] = svg_of(load("eyeoff"))
    spr = load("root-settings-profile")
    m = re.search(r'<svg[^>]*lucide-chevron-right.*?</svg>', spr, re.S)
    f["chevron"] = m.group(0)

    ws = load("workspace")
    wsc = load("ws-camoff")
    mic_btn = balanced(ws, r'<button[^>]*aria-label="Mute microphone"', "button")
    f["mic"] = svg_of(mic_btn)
    m = re.search(r"<svg[^>]*lucide-mic-off.*?</svg>", ws, re.S)
    f["micOff"] = re.sub(r'class="[^"]*"', 'class="lucide lucide-mic-off size-4.5"', m.group(0))
    cam_btn = balanced(ws, r'<button[^>]*aria-label="Turn camera off"', "button")
    f["video"] = svg_of(cam_btn)
    cam_btn_off = balanced(wsc, r'<button[^>]*aria-label="Turn camera on"', "button")
    f["videoOff"] = svg_of(cam_btn_off)

    # first participant tile innerHTML, camera on/off variants
    def tile(src):
        t = balanced(src, r'<div[^>]*aspect-video', "div")
        inner = re.match(r"<div[^>]*>(.*)</div>$", t, re.S)
        return inner.group(1)
    f["tileOn"] = tile(ws)
    f["tileOff"] = tile(wsc)

    # hand-built lucide icons (paths from lucide; classes as used by the app)
    f["check"] = ('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" '
                  'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" '
                  'class="lucide lucide-check size-3.5 text-brand-600" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>')
    f["loader"] = ('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" '
                   'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" '
                   'class="lucide lucide-loader-circle animate-spin" aria-hidden="true">'
                   '<path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>')
    return f

# ─────────────────────────────────────────────────────── templates

ROOT_TEMPLATES = {
    "landing": "landing", "signin": "signin", "signup": "signup", "forgot": "forgot",
    "reset-invalid": "reset-invalid", "reset-valid": "reset-valid", "verify": "verify",
    "onb-0": "onb-0", "onb-1": "onb-1", "onb-2": "onb-2", "onb-3": "onb-3",
    "onb-4": "onb-4", "onb-5": "onb-5",
}
MAIN_TEMPLATES = {
    "home": "home", "inbox": "inbox", "inbox-email": "inbox-email", "inbox-chat": "inbox-chat",
    "calendar": "calendar", "meetings": "meetings", "meetings-past": "meetings-past",
    "meetings-recordings": "meetings-recordings", "workspace": "workspace",
    "ws-chat": "ws-chat", "ws-notes": "ws-notes", "ws-transcript": "ws-transcript",
    "ws-camoff": "ws-camoff", "memory": "memory", "people": "people",
    "settings-overview": "settings-overview", "settings-profile": "settings-profile",
    "settings-appearance": "settings-appearance", "settings-notifications": "settings-notifications",
    "settings-organization": "settings-organization", "settings-members": "settings-members",
    "settings-integrations": "settings-integrations", "settings-security": "settings-security",
}
MENU_TEMPLATES = {"notif": "notif-open", "usermenu": "usermenu-open", "quickcreate": "quickcreate-open", "wsmenu": "wsmenu-open"}
DIALOG_TEMPLATES = {"palette": "palette-open", "palette-empty": "palette-empty", "invite": "invite-open", "leave": "leave-open", "mobilenav": "mobilenav-open", "marketingmenu": "marketingmenu-open"}

def emit_template(name: str, html: str) -> str:
    # drop baked value attributes from capture-time form fills (inputs render empty)
    html = re.sub(r'(<input\b[^>]*?)\s+value="[^"]*"', r"\1", html)
    return f'<template id="t-{name}">{html}</template>'

def build_templates() -> list:
    out = []
    for name, src in ROOT_TEMPLATES.items():
        out.append(emit_template(name, strip_scripts(load(src))))
    for name, src in MAIN_TEMPLATES.items():
        out.append(emit_template(name, strip_scripts(load(src))))
    for name, src in MENU_TEMPLATES.items():
        # popper wrapper: strip the captured inline positioning
        html = load(src).split("<!--MOS-SPLIT-->")[0]
        html = re.sub(r'(<div[^>]*data-radix-popper-content-wrapper[^>]*)\s+style="[^"]*"', r"\1", html)
        out.append(emit_template(name, html))
    for name, src in DIALOG_TEMPLATES.items():
        parts = load(src).split("<!--MOS-SPLIT-->")
        out.append(emit_template(name, "".join(strip_scripts(p) for p in parts)))
    for i in range(6):
        out.append(emit_template(f"faq-item-{i}", load(f"faq-item-{i}")))
    # select popper: wrapper with positioning stripped and all items removed
    sel = load("select-open").split("<!--MOS-SPLIT-->")[0]
    sel = re.sub(r'(<div[^>]*data-radix-popper-content-wrapper[^>]*)\s+style="[^"]*"', r"\1", sel)
    sel = re.sub(r'<div[^>]*role="option".*?</div>', "", sel, flags=re.S)
    out.append(emit_template("selectwrapper", sel))
    return out

# ─────────────────────────────────────────────────────── assembly

def main() -> None:
    css = build_css()
    frags = build_fragments()
    templates = build_templates()
    js = JS_PATH.read_text()

    # favicon: logo mark from the sidebar
    m = re.search(r'<svg[^>]*viewBox="0 0 32 32".*?</svg>', frags["asideExpanded"], re.S)
    favicon = "data:image/svg+xml," + quote(m.group(0), safe="~()*!.'/:;=,$#&+")

    mos = json.dumps(frags, separators=(",", ":"))
    # keep the JSON safe inside <script>
    mos = mos.replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026")
    js = js.replace("</script", "<\\/script")

    extra_css = (
        "html{scroll-behavior:smooth}\n"
        ".mos-hidden{display:none!important}\n"
        "@media (min-width:768px) and (max-width:1023px){.mos-collapse-btn{display:none!important}}\n"
    )

    html = (
        '<!doctype html>\n<html lang="en" class="_0bjUvq_variable">\n<head>\n'
        '<meta charset="utf-8">\n'
        '<meta name="viewport" content="width=device-width, initial-scale=1">\n'
        "<title>MeetingOS</title>\n"
        f'<link rel="icon" href="{favicon}">\n'
        f"<style>{css}</style>\n<style>{extra_css}</style>\n"
        "</head>\n<body>\n"
        '<div id="mos-app"></div>\n'
        "<script>window.MOS = " + mos + ";</script>\n"
        + "\n".join(templates) + "\n"
        f"<script>\n{js}\n</script>\n"
        "</body>\n</html>\n"
    )

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(html, encoding="utf-8")
    size = OUT.stat().st_size / (1024 * 1024)
    print(f"Wrote {OUT}")
    print(f"  size: {size:.2f} MB, templates: {len(templates)}, css: {len(css) // 1024} KB (fonts embedded)")
    for k, v in frags.items():
        print(f"  frag {k:14s} {len(v):6d} ch")

if __name__ == "__main__":
    main()

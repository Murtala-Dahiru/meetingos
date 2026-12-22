#!/bin/bash
# MeetingOS live-app capture: real DOM of every route + interactive state.
# Output: /tmp/live/*.json (JSON-encoded strings from agent-browser eval).
set -u
BASE=http://localhost:3100
OUT=/tmp/live
rm -rf "$OUT" && mkdir -p "$OUT"

dump() { # $1=name  $2=js expr
  agent-browser eval "$2" > "$OUT/$1.json" 2>/dev/null \
    && echo "ok: $1 ($(wc -c < "$OUT/$1.json") b)" || echo "FAIL: $1"
}
root() { dump "$1" "document.body.children[3].outerHTML"; }
maini() { dump "$1" "document.querySelector('main#main-content').innerHTML"; }
goto() { agent-browser open "$BASE$1" > /dev/null; sleep 1.4; }
portals() { dump "$1" "Array.from(document.body.children).filter(c => c.hasAttribute('data-radix-popper-content-wrapper') || (c.tagName==='DIV' && String(c.className).startsWith('fixed'))).map(c => c.outerHTML).join('\\n<!--MOS-SPLIT-->\\n')"; }

echo "=== BASE ROUTES (root dumps) ==="
goto "/";                        root landing
goto "/sign-in";                 root signin
goto "/sign-up";                 root signup
goto "/forgot-password";         root forgot
goto "/reset-password";          root reset-invalid
goto "/reset-password?token=preview"; root reset-valid
goto "/verify-email?email=maya%40acme.co"; root verify
goto "/onboarding";              root onb-0

echo "=== APP ROUTES (main dumps + home shell) ==="
goto "/home";                    root shell-home
maini home
goto "/inbox";                   maini inbox
goto "/calendar";                maini calendar
goto "/meetings";                maini meetings
goto "/meetings/preview";        maini workspace
goto "/memory";                  maini memory
goto "/people";                  maini people
goto "/settings";                maini settings-overview
goto "/settings/profile";        maini settings-profile
goto "/settings/appearance";     maini settings-appearance
goto "/settings/notifications";  maini settings-notifications
goto "/settings/organization";   maini settings-organization
goto "/settings/members";        maini settings-members
goto "/settings/integrations";   maini settings-integrations
goto "/settings/security";       maini settings-security

echo "=== ONBOARDING STEPS ==="
goto "/onboarding"
agent-browser find role button click --name "Let's get started" > /dev/null 2>&1; sleep 0.6
agent-browser find label "Full name" fill "Maya Chen" > /dev/null 2>&1
agent-browser find label "Work email" fill "maya@acme.co" > /dev/null 2>&1
root onb-1
agent-browser find role button click --name "Continue" > /dev/null 2>&1; sleep 0.6
agent-browser find label "Organization name" fill "Acme, Inc." > /dev/null 2>&1
root onb-2
agent-browser find role button click --name "Continue" > /dev/null 2>&1; sleep 0.6
root onb-3
agent-browser find role button click --name "Continue" > /dev/null 2>&1; sleep 0.6
root onb-4
agent-browser find role button click --name "Continue without connecting" > /dev/null 2>&1; sleep 0.6
root onb-5

echo "=== SCOPE / TAB / TOGGLE STATES ==="
goto "/inbox"
agent-browser find role radio click --name "Email" > /dev/null 2>&1; sleep 0.4; maini inbox-email
agent-browser find role radio click --name "Chat" > /dev/null 2>&1; sleep 0.4; maini inbox-chat
goto "/meetings"
agent-browser find role radio click --name "Past" > /dev/null 2>&1; sleep 0.4; maini meetings-past
agent-browser find role radio click --name "Recordings" > /dev/null 2>&1; sleep 0.4; maini meetings-recordings
goto "/meetings/preview"
agent-browser find role tab click --name "Chat" > /dev/null 2>&1; sleep 0.4; maini ws-chat
agent-browser find role tab click --name "Notes" > /dev/null 2>&1; sleep 0.4; maini ws-notes
agent-browser find role tab click --name "Transcript" > /dev/null 2>&1; sleep 0.4; maini ws-transcript
goto "/meetings/preview"
agent-browser find role button click --name "Turn camera off" > /dev/null 2>&1; sleep 0.4; maini ws-camoff

echo "=== OVERLAYS ==="
goto "/home"
agent-browser press Control+k > /dev/null; sleep 0.5; portals palette-open
agent-browser press Escape > /dev/null; sleep 0.3
goto "/home"
agent-browser find role button click --name "Notifications" > /dev/null 2>&1; sleep 0.5; portals notif-open
agent-browser press Escape > /dev/null; sleep 0.3
goto "/home"
agent-browser find role button click --name "Account menu for You" > /dev/null 2>&1; sleep 0.5; portals usermenu-open
agent-browser press Escape > /dev/null; sleep 0.3
goto "/home"
agent-browser find role button click --name "Create new" > /dev/null 2>&1; sleep 0.5; portals quickcreate-open
agent-browser press Escape > /dev/null; sleep 0.3
goto "/home"
agent-browser find role button click --name "Workspace: Personal Workspace. Switch workspace." > /dev/null 2>&1; sleep 0.5; portals wsmenu-open
agent-browser press Escape > /dev/null; sleep 0.3
goto "/onboarding"
agent-browser find role button click --name "Let's get started" > /dev/null 2>&1; sleep 0.5
agent-browser eval "document.getElementById('onboarding-role').click()" > /dev/null 2>&1; sleep 0.5; portals select-open
agent-browser press Escape > /dev/null; sleep 0.3
goto "/settings/members"
agent-browser find role button click --name "Invite member" > /dev/null 2>&1; sleep 0.5; portals invite-open
agent-browser press Escape > /dev/null
goto "/meetings/preview"
agent-browser find role button click --name "Leave" > /dev/null 2>&1; sleep 0.5; portals leave-open
agent-browser press Escape > /dev/null

echo "=== SIDEBAR COLLAPSED ==="
goto "/home"
agent-browser find role button click --name "Collapse sidebar" > /dev/null 2>&1; sleep 0.5
dump aside-collapsed "document.querySelector('aside').outerHTML"

echo "=== TOAST (viewport + live item) ==="
goto "/calendar"
agent-browser find role button click --name "New event" > /dev/null 2>&1; sleep 0.6
dump toast-live "document.querySelector('[data-radix-toast-viewport]').outerHTML"

echo "=== MARKETING: FAQ OPEN + MOBILE MENUS ==="
goto "/"
agent-browser find role button click --name "What exactly is MeetingOS?" > /dev/null 2>&1; sleep 0.5
dump faq-open "document.getElementById('faq').outerHTML"
agent-browser set viewport 390 844 > /dev/null
goto "/home"
agent-browser find role button click --name "Open navigation" > /dev/null 2>&1; sleep 0.6; portals mobilenav-open
agent-browser press Escape > /dev/null; sleep 0.3
goto "/"
agent-browser find role button click --name "Open menu" > /dev/null 2>&1; sleep 0.6; portals marketingmenu-open
agent-browser set viewport 1440 900 > /dev/null

echo "=== AUTH NOTICE STATE ==="
goto "/sign-in"
agent-browser find label "Email" fill "maya@acme.co" > /dev/null 2>&1
agent-browser find label "Password" fill "preview123" > /dev/null 2>&1
agent-browser find role button click --name "Sign in" > /dev/null 2>&1
sleep 1.2
root signin-notice

echo "=== CLEANUP + ASSETS ==="
agent-browser eval "localStorage.clear()" > /dev/null 2>&1
agent-browser close > /dev/null 2>&1

CSS_URL=$(curl -s "$BASE/" | grep -o '/_next/static/css/[^"]*\.css' | head -1)
echo "css: $CSS_URL"
curl -s "$BASE$CSS_URL" -o "$OUT/app.css"
echo "css bytes: $(wc -c < "$OUT/app.css")"
grep -o 'url([^)]*)' "$OUT/app.css" | sort -u
mkdir -p "$OUT/fonts"
i=0
for u in $(grep -o 'url(/_next[^)]*)' "$OUT/app.css" | sed 's/^url(//;s/)$//' | sort -u); do
  i=$((i+1))
  curl -s "$BASE$u" -o "$OUT/fonts/$(basename "$u")"
done
ls -la "$OUT/fonts"
echo "=== DONE: $(ls "$OUT" | wc -l) files ==="

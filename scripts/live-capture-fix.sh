#!/bin/bash
# Fix-up capture: root dumps with robust selector + select/toast + CSS/fonts.
set -u
BASE=http://localhost:3100
OUT=/tmp/live
mkdir -p "$OUT"

ROOT='var kids=[...document.body.children]; var fs=kids.findIndex(c=>c.tagName==="SCRIPT"); var divs=kids.slice(0,fs).filter(c=>c.tagName==="DIV"); divs[divs.length-1].outerHTML'
dump() { agent-browser eval "$2" > "$OUT/$1.json" 2>/dev/null && echo "ok: $1 ($(wc -c < "$OUT/$1.json") b)" || echo "FAIL: $1"; }
root() { dump "$1" "$ROOT"; }
goto() { agent-browser open "$BASE$1" > /dev/null; sleep 1.4; }
portals() { dump "$1" "Array.from(document.body.children).filter(c => c.hasAttribute('data-radix-popper-content-wrapper') || (c.tagName==='DIV' && String(c.className).startsWith('fixed'))).map(c => c.outerHTML).join('\\n<!--MOS-SPLIT-->\\n')"; }

echo "=== ROOT DUMPS (redone) ==="
goto "/";                        root landing
goto "/sign-in";                 root signin
goto "/sign-up";                 root signup
goto "/forgot-password";         root forgot
goto "/reset-password";          root reset-invalid
goto "/reset-password?token=preview"; root reset-valid
goto "/verify-email?email=maya%40acme.co"; root verify
goto "/onboarding";              root onb-0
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
goto "/home";                    root shell-home

echo "=== SELECT OPEN ==="
goto "/onboarding"
agent-browser find role button click --name "Let's get started" > /dev/null 2>&1; sleep 0.6
agent-browser eval "document.getElementById('onboarding-role').click()" > /dev/null 2>&1; sleep 0.5
portals select-open
agent-browser press Escape > /dev/null; sleep 0.3

echo "=== TOAST ==="
goto "/calendar"
agent-browser find role button click --name "New event" > /dev/null 2>&1; sleep 0.8
dump toast-live "document.querySelector('ol').outerHTML"

echo "=== SIGN-IN NOTICE ==="
goto "/sign-in"
agent-browser find label "Email" fill "maya@acme.co" > /dev/null 2>&1
agent-browser find label "Password" fill "preview123" > /dev/null 2>&1
agent-browser find role button click --name "Sign in" > /dev/null 2>&1
sleep 1.2
root signin-notice

agent-browser eval "localStorage.clear()" > /dev/null 2>&1
agent-browser close > /dev/null 2>&1

echo "=== CSS + FONTS ==="
CSS_URL=$(curl -s "$BASE/" | grep -o '/_next/static/chunks/[^"]*\.css' | head -1)
echo "css: $CSS_URL"
curl -s "$BASE$CSS_URL" -o "$OUT/app.css"
echo "css bytes: $(wc -c < "$OUT/app.css")"
grep -o 'url([^)]*)' "$OUT/app.css" | sort -u
mkdir -p "$OUT/fonts"
for u in $(grep -o 'url(/_next[^)]*)' "$OUT/app.css" | sed 's/^url(//;s/)$//' | sort -u); do
  curl -s "$BASE$u" -o "$OUT/fonts/$(basename "$u")"
done
ls -la "$OUT/fonts"
echo "=== DONE ==="

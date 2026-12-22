#!/bin/bash
# Visual QA capture for MeetingOS (production server on :3100).
# Usage: bash /home/z/my-project/scripts/qa-capture.sh
set -u
BASE=http://localhost:3100
OUT=/tmp/render
AB="agent-browser"
mkdir -p "$OUT"

shot() { # shot <name> [full]
  if [ "${2:-}" = "full" ]; then
    $AB screenshot --full "$OUT/$1.png" > /dev/null
  else
    $AB screenshot "$OUT/$1.png" > /dev/null
  fi
  echo "shot: $1"
}
goto() { # goto <path>
  $AB open "$BASE$1" > /dev/null
  $AB wait --load networkidle > /dev/null 2>&1 || true
  sleep 0.4
}

echo "=== Desktop 1440x900 ==="
$AB set viewport 1440 900 > /dev/null

# Landing
goto "/"
shot landing-desktop full

# Auth screens
goto "/sign-in";                 shot auth-sign-in
goto "/sign-up";                 shot auth-sign-up
goto "/forgot-password";         shot auth-forgot
goto "/reset-password";          shot auth-reset-notoken
goto "/reset-password?token=abc123"; shot auth-reset-token
goto "/verify-email?email=maya%40acme.co"; shot auth-verify

# Onboarding — full walkthrough
goto "/onboarding";              shot onboarding-1
$AB find role button click --name "Let's get started" > /dev/null; sleep 0.4
shot onboarding-2
$AB find label "Full name" fill "Maya Chen" > /dev/null
$AB find role button click --name "Continue" > /dev/null; sleep 0.4
shot onboarding-3
$AB find label "Organization name" fill "Acme, Inc." > /dev/null
$AB find role button click --name "Continue" > /dev/null; sleep 0.4
$AB find role button click --name "Continue" > /dev/null; sleep 0.4
shot onboarding-5
$AB find role button click --name "Continue without connecting" > /dev/null; sleep 0.4
shot onboarding-6
$AB find role button click --name "Enter the workspace" > /dev/null
$AB wait --load networkidle > /dev/null 2>&1; sleep 0.8
shot onboarding-finished-home

# App module pages
goto "/home";                    shot app-home
goto "/inbox";                   shot app-inbox
goto "/inbox"
$AB find role radio click --name "Email" > /dev/null; sleep 0.4
shot app-inbox-email
goto "/calendar";                shot app-calendar
goto "/meetings";                shot app-meetings
goto "/meetings/preview";        shot app-meeting-workspace
goto "/memory";                  shot app-memory
goto "/people";                  shot app-people

# Settings
goto "/settings";                shot settings-overview
goto "/settings/profile";        shot settings-profile
goto "/settings/integrations";   shot settings-integrations
goto "/settings/members"
$AB find role button click --name "Invite member" > /dev/null; sleep 0.4
shot settings-members-invite

# Shell interactions
goto "/home"
$AB find role button click --name "Collapse sidebar" > /dev/null; sleep 0.4
shot app-home-collapsed
$AB find role button click --name "Expand sidebar" > /dev/null
$AB press Control+k > /dev/null; sleep 0.5
shot app-command-palette
$AB press Escape > /dev/null

echo "=== Tablet 834x1024 ==="
$AB set viewport 834 1024 > /dev/null
goto "/home";                    shot tablet-home
goto "/calendar";                shot tablet-calendar

echo "=== Mobile 390x844 ==="
$AB set viewport 390 844 > /dev/null
goto "/";                        shot mobile-landing-hero
goto "/home";                    shot mobile-home
$AB find role button click --name "Open navigation" > /dev/null; sleep 0.4
shot mobile-nav-drawer
$AB press Escape > /dev/null
goto "/sign-in";                 shot mobile-sign-in
goto "/meetings/preview";        shot mobile-meeting-workspace
goto "/calendar";                shot mobile-calendar

echo "=== Checks ==="
goto "/home"
echo -n "mobile-ish overflow check (scrollWidth at 390): "
$AB eval "Math.max(document.documentElement.scrollWidth, document.body.scrollWidth)"
$AB set viewport 390 844 > /dev/null; goto "/home"
echo -n "scrollWidth@390: "; $AB eval "document.documentElement.scrollWidth"
$AB set viewport 834 1024 > /dev/null; goto "/home"
echo -n "scrollWidth@834: "; $AB eval "document.documentElement.scrollWidth"
$AB set viewport 1440 900 > /dev/null; goto "/home"
echo -n "scrollWidth@1440: "; $AB eval "document.documentElement.scrollWidth"
echo "console errors:"; $AB errors
echo "=== DONE ==="
ls "$OUT" | wc -l

#!/bin/bash
# MeetingOS product-tour capture (production server on :3100).
# Captures every surface for the downloadable visual tour.
set -u
BASE=http://localhost:3100
OUT=/tmp/tour
AB="agent-browser"
rm -rf "$OUT" && mkdir -p "$OUT"

shot() { $AB screenshot "$OUT/$1.png" > /dev/null && echo "ok: $1" || echo "FAILED: $1"; }
goto() { $AB open "$BASE$1" > /dev/null; $AB wait --load networkidle > /dev/null 2>&1 || true; sleep 0.5; }

echo "=== WEBSITE (1440x1400) ==="
$AB set viewport 1440 1400 > /dev/null
goto "/";                       shot web-hero
goto "/#problem";               shot web-problem
goto "/#product";               shot web-product
goto "/#inbox";                 shot web-inbox
goto "/#meetings";              shot web-meetings
goto "/#memory";                shot web-memory
goto "/#continuity";            shot web-continuity
goto "/#integrations";          shot web-integrations
goto "/#security";              shot web-security
goto "/#how-it-works";          shot web-how
goto "/#pricing";               shot web-pricing
goto "/#faq"
$AB find role button click --name "What exactly is MeetingOS?" > /dev/null; sleep 0.5
shot web-faq
goto "/#how-it-works"; $AB eval "window.scrollTo(0, document.body.scrollHeight)" > /dev/null; sleep 0.5
shot web-footer

echo "=== AUTH (1440x900) ==="
$AB set viewport 1440 900 > /dev/null
goto "/sign-in";                          shot auth-signin
goto "/sign-up";                          shot auth-signup
goto "/forgot-password";                  shot auth-forgot
goto "/reset-password?token=preview-demo-token"; shot auth-reset
goto "/reset-password";                   shot auth-reset-invalid
goto "/verify-email?email=maya%40acme.co"; shot auth-verify

echo "=== ONBOARDING (1440x900) — full walkthrough ==="
goto "/onboarding";                       shot onboarding-1
$AB find role button click --name "Let's get started" > /dev/null; sleep 0.5
$AB find label "Full name" fill "Maya Chen" > /dev/null
$AB find label "Work email" fill "maya@acme.co" > /dev/null
shot onboarding-2
$AB find role button click --name "Continue" > /dev/null; sleep 0.5
$AB find label "Organization name" fill "Acme, Inc." > /dev/null
shot onboarding-3
$AB find role button click --name "Continue" > /dev/null; sleep 0.5
shot onboarding-4
$AB find role button click --name "Continue" > /dev/null; sleep 0.5
shot onboarding-5
$AB find role button click --name "Continue without connecting" > /dev/null; sleep 0.5
shot onboarding-6
$AB find role button click --name "Enter the workspace" > /dev/null
$AB wait --load networkidle > /dev/null 2>&1; sleep 1

echo "=== APP — modules & shell interactions (1440x900) ==="
goto "/home";                             shot app-home
$AB find role button click --name "Account menu for Maya Chen" > /dev/null; sleep 0.5
shot app-user-menu; $AB press Escape > /dev/null
goto "/home"
$AB find role button click --name "Notifications" > /dev/null; sleep 0.5
shot app-notifications; $AB press Escape > /dev/null
goto "/home"
$AB press Control+k > /dev/null; sleep 0.5
shot app-command; $AB press Escape > /dev/null
goto "/home"
$AB find role button click --name "Collapse sidebar" > /dev/null; sleep 0.5
shot app-home-collapsed
$AB find role button click --name "Expand sidebar" > /dev/null
goto "/inbox";                            shot app-inbox
$AB find role radio click --name "Email" > /dev/null; sleep 0.4
shot app-inbox-email
goto "/calendar";                         shot app-calendar
goto "/meetings";                         shot app-meetings
goto "/meetings/preview";                 shot app-workspace
goto "/memory";                           shot app-memory
goto "/people";                           shot app-people

echo "=== SETTINGS (1440x900) ==="
goto "/settings";                         shot settings-overview
goto "/settings/profile";                 shot settings-profile
goto "/settings/integrations";            shot settings-integrations
goto "/settings/members";                 shot settings-members
$AB find role button click --name "Invite member" > /dev/null; sleep 0.5
shot settings-invite
$AB press Escape > /dev/null

echo "=== TABLET (834x1024) ==="
$AB set viewport 834 1024 > /dev/null
goto "/home";                             shot tablet-home
goto "/calendar";                         shot tablet-calendar

echo "=== MOBILE (390x844) ==="
$AB set viewport 390 844 > /dev/null
goto "/";                                 shot mobile-landing
goto "/sign-in";                          shot mobile-signin
goto "/home";                             shot mobile-home
$AB find role button click --name "Open navigation" > /dev/null; sleep 0.5
shot mobile-nav
$AB press Escape > /dev/null
goto "/meetings/preview";                 shot mobile-workspace

echo "=== overflow check ==="
for w in 390 834 1440; do
  echo -n "scrollWidth@${w}: "; $AB eval "document.documentElement.scrollWidth"
done
echo "console errors:"; $AB errors
$AB close > /dev/null 2>&1
echo "=== CAPTURE DONE: $(ls "$OUT" | wc -l) files ==="

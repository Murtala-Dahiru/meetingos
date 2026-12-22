#!/bin/bash
# Click-through test of the single-file MeetingOS app (file:// URL).
set -u
APP="file:///home/z/my-project/download/meetingos-live-app.html"
AB="agent-browser"
OUT=/tmp/livetest
rm -rf "$OUT" && mkdir -p "$OUT"
FAILS=0

check() { # name, condition-js
  R=$($AB eval "$2" 2>/dev/null)
  if [ "$R" = "true" ]; then echo "PASS: $1"; else echo "FAIL: $1 -> $R"; FAILS=$((FAILS+1)); fi
}
gotohash() { $AB open "$APP#$1" > /dev/null; sleep 0.7; }
click() { $AB find role button click --name "$1" > /dev/null 2>&1 || $AB eval "var bs=[...document.querySelectorAll('button,a')].filter(b=>b.textContent.trim()==='$1'); bs.length&&bs[0].click(); ''" > /dev/null 2>&1; sleep 0.4; }

$AB set viewport 1440 900 > /dev/null
$AB open "$APP" > /dev/null; sleep 1.5
echo "== 1. landing =="
check "landing renders hero" "document.querySelector('h1') && document.querySelector('h1').textContent.length > 10"
check "font applied (Inter)" "getComputedStyle(document.body).fontFamily.indexOf('Inter') !== -1"
check "nav links intercepted" "location.hash === '#/' || location.hash === ''"
$AB screenshot "$OUT/01-landing.png" > /dev/null

echo "== 2. FAQ accordion =="
$AB eval "document.querySelectorAll('#faq h3 button')[1].click()" > /dev/null; sleep 0.4
check "FAQ item 2 opens" "document.querySelectorAll('#faq div.border-b')[1].getAttribute('data-state') === 'open'"
$AB eval "document.querySelectorAll('#faq h3 button')[3].click()" > /dev/null; sleep 0.4
check "FAQ single-open: item2 closed when item4 opens" "document.querySelectorAll('#faq div.border-b')[1].getAttribute('data-state') === 'closed' && document.querySelectorAll('#faq div.border-b')[3].getAttribute('data-state') === 'open'"

echo "== 3. sign-up: validation + notice =="
gotohash "/sign-up"
check "signup renders" "!!document.getElementById('sign-up-name')"
$AB find label "Full name" fill "A" > /dev/null 2>&1
$AB find label "Password" fill "short" > /dev/null 2>&1
click "Create account"
check "name error shows" "(document.getElementById('sign-up-name-error')||{}).textContent === 'Your name needs at least 2 characters.'"
check "password error shows" "(document.getElementById('sign-up-password-error')||{}).textContent === 'Use at least 8 characters.'"
$AB find label "Full name" fill "Maya Chen" > /dev/null 2>&1
$AB find label "Work email" fill "maya@acme.co" > /dev/null 2>&1
$AB find label "Password" fill "preview123" > /dev/null 2>&1
check "password rules live-check" "document.querySelector('form span.inline-flex').className.indexOf('text-success-700') !== -1"
click "Create account"
sleep 1
check "auth notice appears" "!!document.querySelector('[role=status]')"
$AB screenshot "$OUT/02-signup-notice.png" > /dev/null

echo "== 4. onboarding walkthrough =="
gotohash "/onboarding"
check "step 1 (welcome) renders" "document.body.textContent.indexOf('Welcome to MeetingOS') !== -1"
click "Let's get started"
check "step 2 (profile)" "!!document.getElementById('onboarding-name')"
$AB find label "Full name" fill "Maya Chen" > /dev/null 2>&1
$AB find label "Work email" fill "maya@acme.co" > /dev/null 2>&1
# role select
$AB eval "document.getElementById('onboarding-role').click()" > /dev/null; sleep 0.4
check "select listbox opens" "!!document.querySelector('[role=listbox]')"
$AB eval "[...document.querySelectorAll('[role=listbox] [role=option]')].find(o=>o.textContent.trim()==='Product').click()" > /dev/null; sleep 0.4
check "select value set" "document.getElementById('onboarding-role').textContent.indexOf('Product') !== -1"
click "Continue"
check "step 3 (organization)" "!!document.getElementById('onboarding-org-name')"
click "Continue"
check "org name error (empty)" "(document.getElementById('onboarding-org-name-error')||{}).textContent === 'Enter an organization name.'"
$AB find label "Organization name" fill "Acme, Inc." > /dev/null 2>&1
click "Continue"
check "step 4 (preferences)" "!!document.querySelector('[aria-label=\"Time format\"]')"
$AB eval "document.querySelector('[aria-label=\"Start of week\"] [role=radio][value=sunday]').click()" > /dev/null; sleep 0.4
check "week start segmented toggles" "document.querySelector('[aria-label=\"Start of week\"] [role=radio][value=sunday]').getAttribute('data-state') === 'checked'"
click "Continue"
check "step 5 (connections)" "document.body.textContent.indexOf('Connect your accounts') !== -1"
click "Continue without connecting"
check "step 6 (finish summary)" "document.body.textContent.indexOf('Your workspace is ready') !== -1"
check "summary shows org" "document.body.textContent.indexOf('Acme, Inc.') !== -1"
$AB screenshot "$OUT/03-onb-finish.png" > /dev/null
click "Enter the workspace"
sleep 1
check "navigated to /home" "location.hash === '#/home'"
check "greeting personalized" "document.querySelector('main h1').textContent.indexOf('Maya') !== -1"
check "sidebar shows workspace name" "document.body.textContent.indexOf('Acme, Inc.') !== -1"
check "welcome toast shown" "document.querySelectorAll('ol li').length > 0"
$AB screenshot "$OUT/04-home-personalized.png" > /dev/null

echo "== 5. resume + persistence =="
gotohash "/onboarding"
check "draft cleared after finish (fresh welcome)" "document.body.textContent.indexOf('A few quick questions') !== -1 && !document.getElementById('onboarding-name')"

echo "== 6. sidebar collapse =="
gotohash "/home"
click "Collapse sidebar"
check "aside collapsed (68px)" "document.querySelector('aside').className.indexOf('w-[68px]') !== -1"
$AB screenshot "$OUT/05-collapsed.png" > /dev/null
click "Expand sidebar"
check "aside expanded again" "document.querySelector('aside').className.indexOf('w-64') !== -1"
check "collapse persisted" "localStorage.getItem('meetingos:sidebar-collapsed') !== null"

echo "== 7. command palette =="
gotohash "/home"
$AB press Control+k > /dev/null; sleep 0.5
check "palette opens" "!!document.querySelector('[role=dialog]')"
$AB eval "var i=document.querySelector('[role=dialog] input'); i.value='memory'; i.dispatchEvent(new Event('input',{bubbles:true}))" > /dev/null; sleep 0.3
check "palette filters to Memory" "[...document.querySelectorAll('[cmdk-item]:not(.mos-hidden)')].length === 1"
$AB eval "var i=document.querySelector('[role=dialog] input'); i.value='zzz'; i.dispatchEvent(new Event('input',{bubbles:true}))" > /dev/null; sleep 0.3
check "palette empty state" "!document.querySelector('[cmdk-empty]').classList.contains('mos-hidden')"
$AB press Escape > /dev/null; sleep 0.3
check "palette closes" "!document.querySelector('[role=dialog]')"

echo "== 8. menus =="
gotohash "/home"
$AB eval "document.querySelector('button[aria-label^=\"Account menu for\"]').click()" > /dev/null; sleep 0.4
check "user menu opens with name" "document.body.textContent.indexOf('maya@acme.co') !== -1 && !!document.querySelector('[role=menu]')"
$AB eval "[...document.querySelectorAll('[role=menuitem]')].find(i=>i.textContent.trim().indexOf('Preferences')===0).click()" > /dev/null; sleep 0.5
check "menu navigates to appearance" "location.hash === '#/settings/appearance'"
gotohash "/home"
$AB eval "document.querySelector('button[aria-label=\"Create new\"]').click()" > /dev/null; sleep 0.4
check "quick create opens" "!!document.querySelector('[role=menu]')"
$AB eval "[...document.querySelectorAll('[role=menuitem]')].find(i=>i.textContent.trim().indexOf('New meeting')===0).click()" > /dev/null; sleep 0.6
check "navigates to workspace preview" "location.hash === '#/meetings/preview'"
gotohash "/home"
$AB eval "document.querySelector('button[aria-label=\"Notifications\"]').click()" > /dev/null; sleep 0.4
check "notifications popover" "document.body.textContent.indexOf('Nothing to catch up on') !== -1"
$AB press Escape > /dev/null

echo "== 9. inbox scopes + refresh =="
gotohash "/inbox"
check "inbox all state" "document.body.textContent.indexOf('Your inbox is ready and waiting') !== -1"
$AB eval "document.querySelector('[aria-label=\"Inbox scope\"] [role=radio][value=email]').click()" > /dev/null; sleep 0.6
check "email scope shows integrations" "document.body.textContent.indexOf('Bring Gmail conversations') !== -1"
check "email segmented state" "document.querySelector('[aria-label=\"Inbox scope\"] [role=radio][value=email]').getAttribute('data-state') === 'checked'"
click "Refresh"
sleep 1.2
check "refresh toast" "document.body.textContent.indexOf('No new messages') !== -1"

echo "== 10. calendar =="
gotohash "/calendar"
MONTH=$(date '+%B %Y')
check "current month label" "document.querySelector('p[aria-live]').textContent === '$MONTH'"
check "today highlighted" "!!document.querySelector('main .bg-brand-600')"
check "week starts sunday (pref from onboarding)" "document.querySelector('main .grid > div').textContent.trim() === 'Sun'"
$AB find role button click --name "Next month" > /dev/null 2>&1; sleep 0.3
NEXT=$(date -d "+1 month" '+%B %Y')
check "next month label" "document.querySelector('p[aria-live]').textContent === '$NEXT'"
$AB find role button click --name "Today" > /dev/null 2>&1; sleep 0.3
check "today button returns" "document.querySelector('p[aria-live]').textContent === '$MONTH'"

echo "== 11. meetings scopes =="
gotohash "/meetings"
$AB eval "document.querySelector('[aria-label=\"Meetings scope\"] [role=radio][value=past]').click()" > /dev/null; sleep 0.6
check "past scope" "document.body.textContent.indexOf('No past meetings') !== -1"

echo "== 12. workspace interactions =="
gotohash "/meetings/preview"
check "workspace renders" "document.body.textContent.indexOf('Product sync — roadmap review') !== -1"
$AB eval "document.querySelector('button[aria-label=\"Turn camera off\"]').click()" > /dev/null; sleep 0.3
check "camera off: tile shows Camera off" "document.querySelector('main .aspect-video').textContent.indexOf('Camera off') !== -1"
check "camera button state" "document.querySelector('button[aria-label=\"Turn camera on\"]').getAttribute('aria-pressed') === 'true'"
$AB eval "[...document.querySelectorAll('main [role=tab]')].find(t=>t.textContent.trim()==='Notes').click()" > /dev/null; sleep 0.4
check "notes tab shows textarea" "!!document.querySelector('textarea[aria-label=\"Shared meeting notes\"]')"
$AB eval "var t=document.querySelector('textarea[aria-label=\"Shared meeting notes\"]'); t.value='hello note'; t.dispatchEvent(new Event('input',{bubbles:true}))" > /dev/null; sleep 0.3
check "notes char count" "document.querySelector('textarea').parentElement.querySelector('p').textContent.indexOf('10 characters') !== -1"
$AB screenshot "$OUT/06-workspace-notes.png" > /dev/null
$AB eval "[...document.querySelectorAll('main [role=tab]')].find(t=>t.textContent.trim()==='Participants').click()" > /dev/null; sleep 0.3
check "participants tab back" "document.body.textContent.indexOf('Jordan Ellis') !== -1"
$AB eval "document.querySelector('button[aria-label=\"Share screen\"]').click()" > /dev/null; sleep 0.5
check "screen share toast" "document.body.textContent.indexOf('Screen share arrives with the Meetings module') !== -1"
click "Leave"
sleep 0.4
check "leave dialog opens" "document.body.textContent.indexOf('Leave the preview meeting?') !== -1"
$AB eval "[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Leave meeting').click()" > /dev/null; sleep 0.6
check "leave returns to meetings" "location.hash === '#/meetings'"
$AB screenshot "$OUT/07-meetings.png" > /dev/null

echo "== 13. memory + people search =="
gotohash "/memory"
$AB eval "var i=document.querySelector('input[aria-label=\"Search memory\"]'); i.value='roadmap'; i.dispatchEvent(new Event('input',{bubbles:true}))" > /dev/null; sleep 0.3
check "memory search state" "document.querySelector('main .text-sm.font-semibold').textContent.indexOf('roadmap') !== -1"
gotohash "/people"
$AB eval "var i=document.querySelector('input[aria-label=\"Search people\"]'); i.value='ada'; i.dispatchEvent(new Event('input',{bubbles:true}))" > /dev/null; sleep 0.3
check "people search state" "document.querySelector('main .text-sm.font-semibold').textContent.indexOf('ada') !== -1"

echo "== 14. settings =="
gotohash "/settings/profile"
check "profile prefilled" "document.getElementById('settings-profile-name').value === 'Maya Chen'"
$AB find label "Full name" fill "Maya Chen-Field" > /dev/null 2>&1
click "Save profile"
sleep 0.8
check "save toast + sidebar updated" "document.body.textContent.indexOf('Profile saved') !== -1 && document.body.textContent.indexOf('Maya Chen-Field') !== -1"
gotohash "/settings/appearance"
$AB eval "document.querySelector('[aria-label=\"Start of week\"] [role=radio][value=monday]').click()" > /dev/null; sleep 0.4
gotohash "/calendar"
check "calendar respects monday again" "document.querySelector('main .grid > div').textContent.trim() === 'Mon'"
gotohash "/settings/notifications"
$AB eval "[...document.querySelectorAll('button[role=switch]')].find(s=>s.id==='notification-weeklyDigest').click()" > /dev/null; sleep 0.3
check "switch toggles" "document.getElementById('notification-weeklyDigest').getAttribute('aria-checked') === 'true'"
gotohash "/settings/members"
click "Invite member"
sleep 0.4
check "invite dialog opens" "!!document.getElementById('invite-email')"
$AB eval "var i=document.getElementById('invite-email'); i.value='teammate@acme.co'; ''" > /dev/null
$AB eval "[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Send invite').click()" > /dev/null; sleep 1
check "invite flow completes with toast" "document.body.textContent.indexOf('Invite noted for this device') !== -1"

echo "== 15. auth pages =="
gotohash "/reset-password"
check "reset invalid state" "document.body.textContent.indexOf('This reset link is incomplete') !== -1"
gotohash "/reset-password?token=demo"
check "reset valid state" "!!document.getElementById('reset-password')"
gotohash "/verify-email"
check "verify generic text" "document.body.textContent.indexOf('We sent a verification link to your email address') !== -1"

echo "== 16. mobile (390px) =="
$AB set viewport 390 844 > /dev/null
gotohash "/home"
check "mobile: no horizontal overflow" "document.documentElement.scrollWidth <= 390"
click "Open navigation"
sleep 0.5
check "mobile drawer opens" "!!document.querySelector('[role=dialog]')"
$AB screenshot "$OUT/08-mobile-drawer.png" > /dev/null
$AB eval "[...document.querySelectorAll('a')].find(a=>a.getAttribute('href')==='/calendar').click()" > /dev/null; sleep 0.6
check "drawer nav works" "location.hash === '#/calendar'"
check "drawer closed after nav" "!document.querySelector('[role=dialog]')"
$AB screenshot "$OUT/09-mobile-calendar.png" > /dev/null
$AB set viewport 1440 900 > /dev/null

echo "== 17. tablet (834px) =="
$AB set viewport 834 1024 > /dev/null
gotohash "/home"
check "tablet: compact rail forced" "document.querySelector('aside').className.indexOf('w-[68px]') !== -1"
check "tablet: collapse button hidden" "getComputedStyle(document.querySelector('.mos-collapse-btn')).display === 'none'"
$AB set viewport 1440 900 > /dev/null

echo "== 18. console errors =="
echo -n "errors: "; $AB errors 2>/dev/null || echo "(none reported)"
echo ""
echo "================================"
echo "FAILURES: $FAILS"
ls "$OUT" | wc -l
$AB close > /dev/null 2>&1
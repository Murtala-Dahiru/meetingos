#!/bin/bash
# Phase 8 browser walkthrough — People & Relationships.
# Signs in as the demo user through the real form, walks the module, captures
# evidence, and verifies each screen's content in the DOM (printed as CHECK lines).
set -u
BASE=http://localhost:3000
OUT=/home/z/my-project/download
AB="agent-browser"
mkdir -p "$OUT"

shot() {
  if [ "${2:-}" = "full" ]; then
    $AB screenshot --full "$OUT/$1.png" > /dev/null
  else
    $AB screenshot "$OUT/$1.png" > /dev/null
  fi
  echo "shot: $1"
}
goto() {
  $AB open "$BASE$1" > /dev/null
  $AB wait --load networkidle > /dev/null 2>&1 || true
  sleep 0.8
}
verify() { # verify <label> <needle>
  if $AB eval "document.body.innerText.includes('$2')" > /dev/null 2>&1 && [ "$($AB eval "document.body.innerText.includes('$2')" 2>/dev/null)" = "true" ]; then
    echo "CHECK ok: $1"
  else
    echo "CHECK FAIL: $1 (needle: $2)"
  fi
}

echo "=== Sign in via the real form ==="
$AB set viewport 1440 900 > /dev/null
goto "/sign-in"
$AB type 'input[name=email], input[type=email]' "demo@meetingos.dev" > /dev/null
$AB type 'input[name=password], input[type=password]' "preview2026" > /dev/null
$AB click 'button[type=submit]' > /dev/null
sleep 3
echo "after sign-in: $($AB eval 'location.pathname' 2>/dev/null)"

echo "=== People module walkthrough ==="
goto "/people"
verify "overview header" "People & Relationships"
verify "overview stat strip" "Organizations"
verify "overview follow-ups section" "Pending follow-ups"
verify "real contact rendered" "Sarah Chen"
shot p8-01-people-overview full

goto "/people?tab=directory"
verify "directory cards" "Last contact"
verify "tags on cards" "Client"
shot p8-02-people-directory full

$AB type 'input[placeholder*="name, email"]' "sarah" > /dev/null
sleep 1.2
verify "search narrowed" "Sarah Chen"
$AB eval 'document.body.innerText.includes("Kenji Watanabe") ? "FAIL-kenji-still-visible" : "OK-filtered"' 2>/dev/null
shot p8-03-people-search full

# Open the first profile (Sarah Chen — Meridian).
$AB click 'a[href^="/people/"]' > /dev/null
$AB wait --load networkidle > /dev/null 2>&1 || true
sleep 1
verify "profile header" "CONTINUITY"
verify "profile title" "Director of Clinical Operations"
verify "identities section" "Identities"
verify "former affiliation" "former"
shot p8-04-contact-profile full

click_tab() { # click_tab <label> — native click via a11y snapshot ref
  local ref
  ref=$($AB snapshot 2>/dev/null | sed -n 's/.*tab "'"$1"'[^"]*" \[ref=\(e[0-9]*\)\].*/\1/p' | head -1)
  if [ -n "$ref" ]; then
    $AB click "@$ref" > /dev/null 2>&1
  fi
  sleep 1.5
}
click_tab "Activity"
verify "timeline events rendered" "Open source"
shot p8-05-relationship-timeline full

click_tab "Meetings"
verify "meetings tab (honest empty state for this identity)" "No meetings together yet"
shot p8-06-contact-meetings full

click_tab "Commitments"
verify "commitments tab" "I owe them"
shot p8-07-contact-commitments full

click_tab "Copilot"
verify "copilot tab" "prep brief"
shot p8-08-contact-copilot full

# David Park (Northwind) — meetings with Passport links + cross-identity actions.
goto "/people?tab=directory"
$AB type 'input[placeholder*="name, email"]' "david park" > /dev/null
sleep 1.2
$AB click 'a[href^="/people/"]' > /dev/null
$AB wait --load networkidle > /dev/null 2>&1 || true
sleep 1
click_tab "Meetings"
verify "northwind contact meetings show Passport links" "Open Passport"
shot p8-06b-contact-meetings-northwind full

goto "/people?tab=organizations"
verify "organizations cards" "Northwind Traders"
shot p8-09-organizations full

$AB click 'a[href^="/people/org/"]' > /dev/null
$AB wait --load networkidle > /dev/null 2>&1 || true
sleep 1
verify "org profile" "Upcoming meetings"
verify "org people" "People"
shot p8-10-organization-profile full

goto "/people?tab=duplicates"
verify "duplicates view" "Nothing merges automatically"
verify "duplicate pair shown" "Sarah"
shot p8-11-duplicates full

goto "/people/import"
verify "import wizard" "Choose a CSV file"
shot p8-12-import full

$AB set viewport 390 844 > /dev/null
goto "/people?tab=directory"
sleep 0.8
shot p8-13-people-mobile
$AB set viewport 1440 900 > /dev/null

echo "done"

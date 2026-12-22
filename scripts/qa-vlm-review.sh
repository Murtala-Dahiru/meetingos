#!/bin/bash
# Send MeetingOS QA screenshots to the vision model for visual defect review.
set -u
OUT=/tmp/render
REV=$OUT/reviews
mkdir -p "$REV"

PROMPT='You are a meticulous senior product designer reviewing screenshots of "MeetingOS", a premium light-themed enterprise SaaS web app (Linear/Notion-level polish is the bar: white/soft-neutral backgrounds, near-black text, indigo accent, restrained borders and shadows). For EACH image, in order, list ONLY concrete visual defects that are actually visible: overlapping or clipped elements, cut-off or truncated text, horizontal overflow, misalignment, inconsistent spacing or typography, illegible text, poor contrast, broken images or icons, unrendered placeholder areas, or awkward broken-looking gaps. Ignore stylistic taste, wording of copy, and the fact that lists may be empty by design (empty states are intentional). If an image has no visible defects, output exactly "IMG n: OK". Otherwise "IMG n: <numbered defects, each with its location>". Be precise and terse.'

batch() {
  name=$1; shift
  args=()
  for img in "$@"; do args+=(-i "$OUT/$img.png"); done
  if z-ai vision -p "$PROMPT" "${args[@]}" -o "$REV/$name.json" > /dev/null 2>&1; then
    echo "=== $name ==="
    node -e "
      const r = require('$REV/$name.json');
      const c = r?.choices?.[0]?.message?.content ?? r?.content ?? null;
      console.log(c ?? JSON.stringify(r).slice(0, 800));
    " 2>/dev/null || head -c 800 "$REV/$name.json"
    echo ""
  else
    echo "=== $name === VLM CALL FAILED"
  fi
}

batch landing-1   section-hero section-problem section-product
batch landing-2   section-inbox section-meetings section-memory
batch landing-3   section-continuity section-integrations section-security
batch landing-4   section-how-it-works section-pricing section-faq section-footer
batch auth-1      auth-sign-in auth-sign-up auth-forgot auth-verify
batch auth-2      auth-reset-notoken auth-reset-token onboarding-1 onboarding-2
batch onboarding  onboarding-3 onboarding-5 onboarding-6 onboarding-finished-home
batch app-1       app-home app-home-collapsed app-command-palette app-inbox
batch app-2       app-inbox-email app-calendar app-meetings app-meeting-workspace
batch app-3       app-memory app-people settings-overview settings-profile
batch settings    settings-integrations settings-members-invite
batch tablet      tablet-home tablet-calendar mobile-landing-hero mobile-home
batch mobile      mobile-nav-drawer mobile-sign-in mobile-meeting-workspace mobile-calendar
echo "ALL_REVIEWS_DONE"

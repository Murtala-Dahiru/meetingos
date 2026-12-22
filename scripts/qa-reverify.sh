#!/bin/bash
# Re-capture screens affected by QA fixes + re-run the failed auth-2 batch.
set -u
BASE=http://localhost:3100
OUT=/tmp/render
AB="agent-browser"
REV=$OUT/reviews

shot() { $AB screenshot "$OUT/$1.png" > /dev/null; echo "shot: $1"; }
goto() { $AB open "$BASE$1" > /dev/null; $AB wait --load networkidle > /dev/null 2>&1 || true; sleep 0.5; }

$AB set viewport 1440 900 > /dev/null

goto "/settings";              shot r-settings-overview
goto "/settings/integrations"; shot r-settings-integrations
goto "/settings/members"
$AB find role button click --name "Invite member" > /dev/null; sleep 0.5
shot r-settings-members-invite
$AB press Escape > /dev/null

goto "/home"
$AB press Control+k > /dev/null; sleep 0.5
shot r-command-palette
$AB press Escape > /dev/null

$AB set viewport 1440 1500 > /dev/null
goto "/#memory";               shot r-section-memory
$AB set viewport 1440 900 > /dev/null

$AB set viewport 390 844 > /dev/null
goto "/meetings/preview";      shot r-mobile-meeting-workspace
goto "/home";                  shot r-mobile-home
$AB set viewport 1440 900 > /dev/null

# Re-run the previously failed auth-2 batch
PROMPT='You are a meticulous senior product designer reviewing screenshots of "MeetingOS", a premium light-themed enterprise SaaS web app. For EACH image, in order, list ONLY concrete visual defects that are actually visible: overlapping or clipped elements, cut-off or truncated text, horizontal overflow, misalignment, inconsistent spacing or typography, illegible text, poor contrast, broken images or icons, unrendered areas. Ignore stylistic taste and intentional empty states. If an image has no visible defects, output exactly "IMG n: OK". Otherwise "IMG n: <numbered defects with location>". Terse.'
z-ai vision -p "$PROMPT" -i "$OUT/auth-reset-notoken.png" -i "$OUT/auth-reset-token.png" -i "$OUT/onboarding-1.png" -i "$OUT/onboarding-2.png" -o "$REV/auth-2.json" > /dev/null 2>&1
echo "=== auth-2 (re-run) ==="
node -e "const r=require('$REV/auth-2.json'); console.log(r?.choices?.[0]?.message?.content ?? JSON.stringify(r).slice(0,500))" 2>/dev/null || echo "auth-2 retry failed"

# Verify the fixes with focused VLM checks
VERIFY='You are verifying specific UI fixes on "MeetingOS", a light-themed SaaS. Answer each question tersely with YES/NO plus one short sentence.'
echo "=== verify: settings overview (expect: single header, Overview active in left nav) ==="
z-ai vision -p "$VERIFY Q1: Does the page show exactly ONE page heading reading 'Organization & Settings' (not duplicated)? Q2: In the left settings navigation, is an 'Overview' item visibly highlighted/active? Q3: Any overlapping or clipped elements?" -i "$OUT/r-settings-overview.png" -o "$REV/v1.json" > /dev/null 2>&1
node -e "const r=require('$REV/v1.json'); console.log(r?.choices?.[0]?.message?.content ?? 'FAILED')" 2>/dev/null

echo "=== verify: invite dialog (expect: placeholder 'teammate@company.com' fully readable, no dup copy) ==="
z-ai vision -p "$VERIFY Q1: In the 'Invite a member' dialog, is the email input placeholder 'teammate@company.com' fully readable and NOT clipped at the left edge? Q2: Is there any redundant duplicated paragraph text visible on the page behind the dialog? Q3: Any overlapping or broken-looking areas?" -i "$OUT/r-settings-members-invite.png" -o "$REV/v2.json" > /dev/null 2>&1
node -e "const r=require('$REV/v2.json'); console.log(r?.choices?.[0]?.message?.content ?? 'FAILED')" 2>/dev/null

echo "=== verify: mobile breadcrumb (expect: single current-page label, no 'Me…' truncation) ==="
z-ai vision -p "$VERIFY Q1: In the top bar, is the breadcrumb area readable WITHOUT words being cut to fragments like 'Me…'? Q2: Does the top bar look clean and usable on this mobile width?" -i "$OUT/r-mobile-meeting-workspace.png" -o "$REV/v3.json" > /dev/null 2>&1
node -e "const r=require('$REV/v3.json'); console.log(r?.choices?.[0]?.message?.content ?? 'FAILED')" 2>/dev/null

echo "=== verify: command palette bottom padding ==="
z-ai vision -p "$VERIFY Q1: In this command palette dialog, does the last list item have comfortable padding below it before the dialog's bottom rounded edge (not flush/cramped)? Q2: Any visual defects?" -i "$OUT/r-command-palette.png" -o "$REV/v4.json" > /dev/null 2>&1
node -e "const r=require('$REV/v4.json'); console.log(r?.choices?.[0]?.message?.content ?? 'FAILED')" 2>/dev/null

echo "=== verify: memory preview strikethrough contrast ==="
z-ai vision -p "$VERIFY Q1: In the 'AI recap' style preview card, is the completed (strikethrough) action item readable with acceptable contrast? Q2: Any illegible text in the card?" -i "$OUT/r-section-memory.png" -o "$REV/v5.json" > /dev/null 2>&1
node -e "const r=require('$REV/v5.json'); console.log(r?.choices?.[0]?.message?.content ?? 'FAILED')" 2>/dev/null

echo "ALL_REVERIFY_DONE"

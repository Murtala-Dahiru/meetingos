#!/bin/bash
# Functional + a11y verification for MeetingOS (text-based, no vision needed).
set -u
BASE=http://localhost:3100
AB="agent-browser"

echo "=========== 1. SIGN-IN A11Y SNAPSHOT ==========="
$AB set viewport 1440 900 > /dev/null
$AB open "$BASE/sign-in" > /dev/null
$AB wait --load networkidle > /dev/null 2>&1
$AB snapshot -i -c 2>&1 | head -30

echo ""
echo "=========== 2. KEYBOARD NAVIGATION + FOCUS RING ==========="
$AB open "$BASE/sign-in" > /dev/null
$AB wait --load networkidle > /dev/null 2>&1
for i in 1 2 3 4 5 6; do
  $AB press Tab > /dev/null
  echo -n "Tab#$i → "
  $AB eval "document.activeElement.tagName + ' id=' + (document.activeElement.id || '-') + ' | ring: ' + getComputedStyle(document.activeElement).boxShadow.slice(0, 60)"
done

echo ""
echo "=========== 3. FORM VALIDATION (empty submit) ==========="
$AB open "$BASE/sign-in" > /dev/null
$AB wait --load networkidle > /dev/null 2>&1
$AB find role button click --name "Sign in" > /dev/null
sleep 0.5
$AB eval "Array.from(document.querySelectorAll('[role=alert]')).map(e => e.textContent).join(' | ')"

echo ""
echo "=========== 4. INVALID EMAIL VALIDATION ==========="
$AB find label "Email" fill "not-an-email" > /dev/null
$AB find role button click --name "Sign in" > /dev/null
sleep 0.4
$AB eval "Array.from(document.querySelectorAll('[role=alert]')).map(e => e.textContent).join(' | ')"

echo ""
echo "=========== 5. TOAST AFTER SUBMIT (honest not-configured state) ==========="
$AB find label "Email" fill "maya@acme.co" > /dev/null
$AB find label "Password" fill "password1" > /dev/null
$AB find role button click --name "Sign in" > /dev/null
sleep 1.2
$AB eval "document.querySelector('[data-radix-collection-item], li[data-state], [role=status]')?.textContent?.slice(0,120) ?? Array.from(document.querySelectorAll('ol li, [role=status]')).map(e=>e.textContent.slice(0,80)).join(' || ')"

echo ""
echo "=========== 6. COMMAND PALETTE KEYBOARD FLOW ==========="
$AB open "$BASE/home" > /dev/null
$AB wait --load networkidle > /dev/null 2>&1
$AB press Control+k > /dev/null
sleep 0.5
echo -n "palette open, input focused: "
$AB eval "document.activeElement.tagName + ' placeholder=' + document.activeElement.getAttribute('placeholder')"
$AB type "cal" > /dev/null 2>/dev/null || $AB eval "(() => { const i = document.activeElement; i.value='cal'; i.dispatchEvent(new Event('input',{bubbles:true})); return 'typed' })()"
sleep 0.4
echo -n "visible items after filter 'cal': "
$AB eval "Array.from(document.querySelectorAll('[cmdk-item][aria-disabled=false], [cmdk-item]')).filter(e => e.offsetParent !== null).map(e => e.textContent.trim()).join(' | ')"
$AB press Enter > /dev/null
sleep 1
echo -n "after Enter → URL: "
$AB get url

echo ""
echo "=========== 7. TOAST ON PEOPLE IMPORT ==========="
$AB open "$BASE/people" > /dev/null
$AB wait --load networkidle > /dev/null 2>&1
$AB find role button click --name "Import contacts" > /dev/null
sleep 0.8
$AB eval "document.querySelector('[role=status]')?.textContent?.slice(0,100) ?? 'NO TOAST FOUND'"

echo ""
echo "=========== 8. MEETING WORKSPACE TOGGLES ==========="
$AB open "$BASE/meetings/preview" > /dev/null
$AB wait --load networkidle > /dev/null 2>&1
$AB find role button click --name "Mute microphone" > /dev/null
sleep 0.3
echo -n "mic muted state (aria-pressed): "
$AB eval "document.querySelector('button[aria-label*=icrophone]')?.getAttribute('aria-pressed')"
$AB find role button click --name "Leave" > /dev/null
sleep 0.4
echo -n "confirm dialog visible: "
$AB eval "!!document.querySelector('[role=alertdialog], [data-state=open] h2, [data-state=open] [id*=radix]')
 ? 'yes' : 'no'"
$AB find role button click --name "Leave meeting" > /dev/null
sleep 0.8
echo -n "after leave → URL: "
$AB get url

echo ""
echo "=========== 9. LINK INTEGRITY (landing nav + footer) ==========="
$AB open "$BASE/" > /dev/null
$AB wait --load networkidle > /dev/null 2>&1
$AB eval "Array.from(document.querySelectorAll('a')).map(a => a.getAttribute('href')).filter(h => h && !h.startsWith('http')).join(' ')"

echo ""
echo "=========== 10. PAGE TITLES ==========="
for p in / /sign-in /sign-up /onboarding /home /inbox /calendar /meetings /memory /people /settings /settings/profile; do
  $AB open "$BASE$p" > /dev/null
  $AB wait --load networkidle > /dev/null 2>&1
  echo -n "$p → "
  $AB get title
done
echo "=========== FUNCTIONAL QA DONE ==========="

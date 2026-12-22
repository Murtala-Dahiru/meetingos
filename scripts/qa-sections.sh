#!/bin/bash
# Capture per-section viewport screenshots of the landing page (1440x1500).
set -u
BASE=http://localhost:3100
OUT=/tmp/render
AB="agent-browser"
mkdir -p "$OUT"

$AB set viewport 1440 1500 > /dev/null

for sec in hero problem product inbox meetings memory continuity integrations security how-it-works pricing faq footer; do
  if [ "$sec" = "hero" ]; then
    $AB open "$BASE/" > /dev/null
  else
    $AB open "$BASE/#$sec" > /dev/null
  fi
  $AB wait --load networkidle > /dev/null 2>&1 || true
  sleep 0.6
  $AB screenshot "$OUT/section-$sec.png" > /dev/null
  echo "shot: section-$sec"
done
echo DONE

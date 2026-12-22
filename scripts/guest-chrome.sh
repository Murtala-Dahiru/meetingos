#!/usr/bin/env bash
# Launch the isolated guest Chrome (independent meeting client) as a daemon.
set -u
pkill -9 -f "remote-debugging-port=9224" 2>/dev/null || true
sleep 1
PROFILE=/tmp/guest-chrome-profile4
rm -rf "$PROFILE" && mkdir -p "$PROFILE"
setsid nohup "/home/z/.agent-browser/browsers/chrome-157.0.8103.78/chrome" \
  --headless=new --no-sandbox --disable-dev-shm-usage --disable-gpu \
  --use-fake-ui-for-media-stream --use-fake-device-for-media-stream \
  --user-data-dir="$PROFILE" --window-size=1280,800 \
  --remote-debugging-port=9224 about:blank > /home/z/my-project/logs/guest-chrome.log 2>&1 &
disown 2>/dev/null || true
for i in $(seq 1 20); do
  if curl -s -m 3 http://localhost:9224/json/version > /dev/null 2>&1; then
    echo "guest chrome UP on :9224"
    exit 0
  fi
  sleep 2
done
echo "guest chrome failed to start"; tail -5 /home/z/my-project/logs/guest-chrome.log; exit 1

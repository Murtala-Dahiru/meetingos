#!/usr/bin/env bash
# Start (or restart) the local LiveKit SFU daemon for MeetingOS meetings.
# Same detached-session approach as ensure-dev-server.sh so it survives
# turn boundaries. Idempotent: does nothing if :7880 already serves.
set -u
cd /home/z/my-project
if curl -s -m 3 -o /dev/null -w "%{http_code}" http://localhost:7880 2>/dev/null | grep -qE "200|404"; then
  echo "livekit already running on :7880 — nothing to do"; exit 0
fi
STALE=$(ss -lptnH 'sport = :7880' 2>/dev/null | grep -oP 'pid=\K[0-9]+' | sort -u)
if [ -n "$STALE" ]; then kill -9 $STALE 2>/dev/null || true; sleep 1; fi
: > logs/livekit.log
setsid nohup ./bin/livekit-server --config .livekit/config.yaml >> logs/livekit.log 2>&1 < /dev/null &
disown 2>/dev/null || true
for i in $(seq 1 30); do
  if curl -s -m 3 -o /dev/null http://localhost:7880 2>/dev/null; then echo "livekit UP on :7880 (after ~$((i*2))s)"; exit 0; fi
  sleep 2
done
echo "ERROR: livekit did not come up:"; tail -10 logs/livekit.log; exit 1

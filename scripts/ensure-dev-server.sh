#!/usr/bin/env bash
# Start (or restart) the MeetingOS dev server as a durable daemon.
#
# Processes started through the agent's shell die when a turn ends (SIGHUP/
# SIGTERM to the process group). A fully-detached session leader (setsid +
# nohup + redirected stdio) survives, like the platform's own agent-browser
# daemon does. This script is idempotent: if port 3000 already serves, it
# does nothing.
set -u
cd /home/z/my-project
mkdir -p logs

PORT_URL="http://localhost:3000/"

# --- Self-healing pre-flight ---------------------------------------------
# The sandbox can reset gitignored runtime state between sessions: .env can
# lose committed keys and db/ can be wiped entirely. Without this check the
# preview "looks" healthy (port 200) while every login fails. Recover before
# the port check so a running server with a wiped DB is healed too.

ENV_RESTORED=0
if ! grep -q "^LIVEKIT_URL=" .env 2>/dev/null \
   || ! grep -q "^APP_ENCRYPTION_KEY=" .env 2>/dev/null \
   || ! grep -q "^DEMO_MODE_ENABLED=" .env 2>/dev/null; then
  echo ".env lost committed keys — restoring from git"
  git restore .env 2>/dev/null || true
  ENV_RESTORED=1
fi

DB_STATE=$(python3 - << 'PY' 2>/dev/null
import sqlite3
try:
    con = sqlite3.connect("db/custom.db")
    n = con.execute("SELECT COUNT(*) FROM User WHERE email LIKE 'demo@%'").fetchone()[0]
    print("ok" if n > 0 else "no-demo-user")
except Exception:
    print("no-db")
PY
)
if [ "$DB_STATE" != "ok" ]; then
  echo "database needs recovery ($DB_STATE) — reseeding (migrations + demo user + dev mailbox)"
  npx tsx scripts/reseed-demo.ts >> logs/reseed.log 2>&1
fi

# The LiveKit SFU daemon dies with the sandbox — revive it alongside so the
# video rooms work after every recycle (not just the web tier).
if ! curl -s -m 2 -o /dev/null "http://localhost:7880/" 2>/dev/null; then
  echo "livekit SFU down - starting"
  mkdir -p logs
  bash scripts/ensure-livekit.sh >> logs/livekit-recovery.log 2>&1 || true
fi

# A server already running was started with the truncated env — restart it
# so the restored .env takes effect (the port logic below starts it fresh).
if [ "$ENV_RESTORED" = "1" ]; then
  STALE=$(ss -lptnH 'sport = :3000' 2>/dev/null | grep -oP 'pid=\K[0-9]+' | sort -u)
  if [ -n "$STALE" ]; then
    echo "restarting server to load the restored .env"
    kill $STALE 2>/dev/null; sleep 3; kill -9 $STALE 2>/dev/null || true
  fi
fi
# --------------------------------------------------------------------------

if curl -s -m 3 -o /dev/null -w "%{http_code}" "$PORT_URL" 2>/dev/null | grep -q "200"; then
  echo "dev server already running on :3000 — nothing to do"
  exit 0
fi

# Kill any stale holder of port 3000 (crashed half-listeners).
STALE=$(ss -lptnH 'sport = :3000' 2>/dev/null | grep -oP 'pid=\K[0-9]+' | sort -u)
if [ -n "$STALE" ]; then
  echo "killing stale pid(s): $STALE"
  kill $STALE 2>/dev/null
  sleep 2
  kill -9 $STALE 2>/dev/null || true
fi

# Launch as its own session, fully detached; logs to a file that survives.
: > logs/dev-server.log
setsid nohup npm run dev >> logs/dev-server.log 2>&1 < /dev/null &
LAUNCHED=$!
disown $LAUNCHED 2>/dev/null || true
echo "dev server launched (launcher pid $LAUNCHED), waiting for :3000..."

for i in $(seq 1 90); do
  CODE=$(curl -s -m 3 -o /dev/null -w "%{http_code}" "$PORT_URL" 2>/dev/null)
  if [ "$CODE" = "200" ]; then
    echo "dev server is UP on :3000 (after ~$((i*2))s)"
    exit 0
  fi
  sleep 2
done

echo "ERROR: dev server did not come up; last log lines:"
tail -20 logs/dev-server.log
exit 1

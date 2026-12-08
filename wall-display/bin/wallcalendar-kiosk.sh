#!/bin/bash
# Wall calendar kiosk: start (default) or stop.
# Settings: ~/.config/wallcalendar/config.env (see config.env.example)
. "$HOME/.config/wallcalendar/config.env"
URL="${HA_URL%/}/family-calendar/calendar"
HOSTPORT="${HA_URL#*://}"; HOSTPORT="${HOSTPORT%%/*}"
HOST="${HOSTPORT%%:*}"
case "$HOSTPORT" in
  *:*) PORT="${HOSTPORT##*:}" ;;
  *) case "$HA_URL" in https:*) PORT=443 ;; *) PORT=80 ;; esac ;;
esac
PIDF="${XDG_RUNTIME_DIR:-/tmp}/wallcalendar-kiosk.pid"

if [ "$1" = "stop" ]; then
  [ -f "$PIDF" ] && kill "$(cat "$PIDF")" 2>/dev/null
  rm -f "$PIDF"
  pkill -f -- "firefox --kiosk"
  exit 0
fi

# Already running? Do nothing.
if [ -f "$PIDF" ] && kill -0 "$(cat "$PIDF")" 2>/dev/null; then exit 0; fi
echo $$ > "$PIDF"

# Wait (up to ~2 min) for Home Assistant to answer.
for i in $(seq 1 60); do
  timeout 2 bash -c "</dev/tcp/$HOST/$PORT" 2>/dev/null && break
  sleep 2
done

# Keep Firefox fullscreen; reopen if it closes or crashes.
while true; do
  /snap/bin/firefox --kiosk "$URL"
  sleep 3
done

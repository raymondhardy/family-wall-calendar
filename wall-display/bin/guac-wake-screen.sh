#!/bin/bash
# While Guacamole is connected: wake the screen and keep it from blanking.
# (GNOME 50.1 can crash if the screen blanks while a remote session is active.)
INH=""
wake() {
  gdbus call --session --dest org.gnome.ScreenSaver --object-path /org/gnome/ScreenSaver \
    --method org.gnome.ScreenSaver.SetActive false >/dev/null 2>&1
}
hold() {
  if [ -z "$INH" ] || ! kill -0 "$INH" 2>/dev/null; then
    gnome-session-inhibit --inhibit idle --reason "Remote view (Guacamole)" sleep infinity >/dev/null 2>&1 &
    INH=$!
  fi
}
release() {
  [ -n "$INH" ] && kill "$INH" 2>/dev/null
  INH=""
}
trap release EXIT
until docker inspect guac-guacd-1 >/dev/null 2>&1; do sleep 5; done
docker logs -f --since 0s guac-guacd-1 2>&1 | while IFS= read -r line; do
  case "$line" in
    *"Creating new client"*) wake; hold ;;
    *"Last user of connection"*|*"Internal RDP client disconnected"*) release ;;
  esac
done

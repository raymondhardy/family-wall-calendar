#!/bin/bash
# Wakes the screen whenever the voice assistant makes a sound (the wake chime,
# an answer or an announcement). Many monitors only play sound while the
# screen is on, so a sleeping screen would otherwise mean a silent answer.
wake() {
  gdbus call --session --dest org.gnome.ScreenSaver --object-path /org/gnome/ScreenSaver \
    --method org.gnome.ScreenSaver.SetActive false >/dev/null 2>&1
}
container() {
  docker ps --format '{{.Names}} {{.Image}}' 2>/dev/null | awk '/linux-voice-assistant/ {print $1; exit}'
}
while true; do
  c="$(container)"
  if [ -z "$c" ]; then sleep 10; continue; fi
  docker logs -f --since 0s "$c" 2>&1 | while IFS= read -r line; do
    case "$line" in
      *"Playing "*) wake ;;
    esac
  done
  sleep 3   # the container restarted: follow the new one
done

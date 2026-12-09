#!/bin/bash
# Sets up the wall display on Ubuntu 26.04 with GNOME.
# Run it as the Linux user that will show the calendar:  bash wall-display/install.sh
# Safe to run again, to update or to change an answer. docs/setup.md lists what it does.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
die() { echo "Error: $*" >&2; exit 1; }
trap 'echo "Setup stopped at line $LINENO. Fix the problem above and run it again." >&2' ERR

[ "$(id -u)" -ne 0 ] || die "run this as the wall display's user, not as root or with sudo."
[ -f /etc/gdm3/custom.conf ] || die "this needs Ubuntu Desktop (GNOME with GDM)."
[ -n "${DBUS_SESSION_BUS_ADDRESS:-}" ] || die "run this from a terminal while signed in as $USER."

CONF="$HOME/.config/wallcalendar"
URL_RE='^https?://[A-Za-z0-9.-]+(:[0-9]+)?$'
HOST_RE='^[A-Za-z0-9.-]+$'

# ---- Questions (earlier answers are the defaults) ----
old() { { grep -s "^$1=" "$CONF/config.env" || true; } | tail -n 1 | cut -d= -f2-; }
def="$(old HA_URL)"; def="${def:-http://homeassistant.local:8123}"
while :; do
  read -rp "Home Assistant address [$def]: " HA_URL
  HA_URL="${HA_URL:-$def}"; HA_URL="${HA_URL%/}"
  [[ $HA_URL =~ $URL_RE ]] && break
  echo "It should look like http://homeassistant.local:8123"
done

def="$(old MUSIC_ASSISTANT_HOST)"
while :; do
  read -rp "Music Assistant host name or IP, or 'none' to skip [${def:-none}]: " MA_HOST
  MA_HOST="${MA_HOST:-$def}"
  [ "$MA_HOST" != none ] || MA_HOST=""
  [[ -z $MA_HOST || $MA_HOST =~ $HOST_RE ]] && break
  echo "Enter only the name or IP, such as homeassistant.local"
done

def="$(old VOICE)"; def="${def:-no}"
read -rp "Voice control with the wake word \"Hey wall calendar\" (needs a microphone)? [yes/no, Enter = $def]: " VOICE
VOICE="${VOICE:-$def}"; [[ $VOICE == [yY]* ]] && VOICE=yes || VOICE=no

keep=""; [ ! -s "$CONF/pin" ] || keep=" (Enter keeps the current one)"
while :; do
  read -rsp "PIN to exit the kiosk, 4 to 8 digits$keep: " PIN; echo
  [[ -z $PIN && -n $keep ]] && break
  [[ $PIN =~ ^[0-9]{4,8}$ ]] && break
  echo "Use 4 to 8 digits."
done

echo
echo "This PC will sign in as $USER automatically, never lock, and open the calendar full screen."
read -rp "Continue? [y/N] " ok
[[ $ok == [yY]* ]] || { echo "Nothing was changed."; exit 0; }

# ---- Packages ----
pkgs=(epiphany-browser ibus-typing-booster)
[ -z "$MA_HOST" ] || pkgs+=(squeezelite-pulseaudio)
[ "$VOICE" = no ] || docker compose version >/dev/null 2>&1 || pkgs+=(docker.io docker-compose-v2)
sudo apt-get update
sudo apt-get install -y "${pkgs[@]}"

# ---- Settings ----
mkdir -p "$CONF" ~/.local/bin ~/.config/systemd/user ~/.config/autostart ~/.local/share/applications
printf 'HA_URL=%s\nMUSIC_ASSISTANT_HOST=%s\nVOICE=%s\n' "$HA_URL" "$MA_HOST" "$VOICE" > "$CONF/config.env"
if [ -n "$PIN" ]; then
  (umask 077; printf '%s' "$PIN" > "$CONF/pin")
  chmod 600 "$CONF/pin"
fi

# ---- Kiosk and its services ----
install -m 755 bin/wallcalendar-kiosk.sh bin/kiosk-control.py ~/.local/bin/
sed "s|YOUR_USER_HOME|$HOME|" applications/wallcalendar-kiosk.desktop > ~/.config/autostart/wallcalendar-kiosk.desktop
sed "s|YOUR_USER_HOME|$HOME|" applications/wallcalendar.desktop > ~/.local/share/applications/wallcalendar.desktop
cp systemd/user/kiosk-control.service ~/.config/systemd/user/
[ -z "$MA_HOST" ] || cp systemd/user/squeezelite.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable kiosk-control
systemctl --user restart kiosk-control
if [ -n "$MA_HOST" ]; then
  # the package starts its own copy for the whole system; only ours should run
  sudo systemctl disable --now squeezelite 2>/dev/null || true
  systemctl --user enable squeezelite
  systemctl --user restart squeezelite
elif [ -f ~/.config/systemd/user/squeezelite.service ]; then
  systemctl --user disable --now squeezelite
fi

# ---- Voice control (runs in Docker; Home Assistant discovers it) ----
voice="$CONF/voice"
if [ "$VOICE" = yes ]; then
  mkdir -p "$voice"
  cp voice/compose.yml "$voice/"
  rm -rf "$voice/wakewords"; cp -r voice/wakewords "$voice/"
  wake=okay_nabu; [ ! -f voice/wakewords/openwakeword/hey_wall_calendar.tflite ] || wake=hey_wall_calendar
  cat > "$voice/.env" <<ENV
LVA_USER_ID=$(id -u)
LVA_USER_GROUP=$(id -g)
CLIENT_NAME="Wall calendar"
WAKE_MODEL="$wake"
LISTEN_DURING_WAKE_SOUND="1"
ENABLE_SENDSPIN_BRIDGE="0"
ENABLE_ENCRYPTION="1"
ENV
  sudo docker compose --project-directory "$voice" pull -q
  sudo docker compose --project-directory "$voice" up -d --remove-orphans
  # many monitors only play sound while the screen is on: wake it when the assistant speaks
  install -m 755 bin/voice-wake-screen.sh ~/.local/bin/
  cp systemd/user/voice-wake-screen.service ~/.config/systemd/user/
  systemctl --user daemon-reload
  systemctl --user enable voice-wake-screen
  systemctl --user restart voice-wake-screen
elif [ -f "$voice/compose.yml" ]; then
  sudo docker compose --project-directory "$voice" down
  systemctl --user disable --now voice-wake-screen 2>/dev/null || true
fi

# ---- Firefox: no first-run pages, pop-ups or password prompts ----
policy=/etc/firefox/policies/policies.json
if [ -f "$policy" ] && [ ! -f "$policy.before-wallcalendar" ] && ! cmp -s firefox/policies.json "$policy"; then
  sudo cp "$policy" "$policy.before-wallcalendar"
fi
sudo install -D -m 644 firefox/policies.json "$policy"

# ---- Screen: black after 2 minutes, never locks or sleeps, on-screen keyboard on ----
gsettings set org.gnome.desktop.session idle-delay 120
gsettings set org.gnome.desktop.screensaver lock-enabled false
gsettings set org.gnome.settings-daemon.plugins.power sleep-inactive-ac-type nothing
gsettings set org.gnome.desktop.a11y.applications screen-keyboard-enabled true

# ---- Keyboard tweaks (GNOME 50 only) ----
ext=family-osk@wallcalendar
if gnome-shell --version | grep -q ' 50\b'; then
  mkdir -p ~/.local/share/gnome-shell/extensions/$ext
  cp gnome-extension/* ~/.local/share/gnome-shell/extensions/$ext/
  list="$(gsettings get org.gnome.shell enabled-extensions)"
  case "$list" in
    *"'$ext'"*) ;;
    *"[]") gsettings set org.gnome.shell enabled-extensions "['$ext']" ;;
    *) gsettings set org.gnome.shell enabled-extensions "${list%]}, '$ext']" ;;
  esac
else
  echo "Skipped the keyboard tweaks: they need GNOME 50."
fi

# ---- Automatic login ----
gdm=/etc/gdm3/custom.conf
[ -f $gdm.before-wallcalendar ] || sudo cp $gdm $gdm.before-wallcalendar
grep -q '^\[daemon\]' $gdm || echo '[daemon]' | sudo tee -a $gdm >/dev/null
sudo sed -i -e '/^AutomaticLogin\(Enable\)\?[ =]/d' \
  -e "/^\[daemon\]/a AutomaticLoginEnable=True\nAutomaticLogin=$USER" $gdm

# ---- Restart the login screen if the desktop ever crashes ----
echo "KIOSK_USER=$USER" | sudo tee /etc/default/wallcalendar >/dev/null
sudo install -m 755 bin/kiosk-session-watchdog /usr/local/bin/
sudo install -m 644 systemd/system/kiosk-session-watchdog.{service,timer} /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable kiosk-session-watchdog.timer

echo
echo "Done. Restart this PC, then sign in to Home Assistant once as the 'Wall calendar' user."
if [ "$VOICE" = yes ]; then
  sleep 5
  echo "Voice: in Home Assistant open Settings > Devices & services and add the 'Wall calendar' devices it found."
  echo "When it asks for the microphone's encryption key, enter:"
  sudo docker compose --project-directory "$voice" exec -T satellite cat /app/configuration/encryption.key; echo
fi

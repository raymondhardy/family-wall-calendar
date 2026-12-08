#!/bin/bash
# Set the Guacamole web login for the wall display viewer.
# - You choose the web password (stored only as a SHA-256 hash).
# - The GNOME screen-sharing password is random; you never need it.
set -e
cd "$(dirname "$0")"
export XDG_RUNTIME_DIR=/run/user/$(id -u) DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/$(id -u)/bus

read -rp "Guacamole username [family]: " U; U=${U:-family}
while true; do
  read -rsp "New Guacamole password: " P1; echo
  read -rsp "Repeat password: " P2; echo
  [ -n "$P1" ] && [ "$P1" = "$P2" ] && break
  echo "Passwords were empty or didn't match, try again."
done
HASH=$(printf '%s' "$P1" | sha256sum | cut -d' ' -f1)
unset P1 P2

RDP_PW=$(openssl rand -base64 24 | tr -d '/+=' | cut -c1-24)
grdctl rdp set-credentials guac "$RDP_PW"

mkdir -p config
umask 077
cat > config/user-mapping.xml <<EOF
<user-mapping>
  <authorize username="$U" password="$HASH" encoding="sha256">
    <connection name="Wall calendar">
      <protocol>rdp</protocol>
      <param name="hostname">127.0.0.1</param>
      <param name="port">3389</param>
      <param name="username">guac</param>
      <param name="password">$RDP_PW</param>
      <param name="security">any</param>
      <param name="ignore-cert">true</param>
      <param name="disable-audio">true</param>
    </connection>
  </authorize>
</user-mapping>
EOF
chmod 644 config/user-mapping.xml   # container runs as a different user; folder itself is private
unset RDP_PW
systemctl --user restart gnome-remote-desktop.service
docker compose restart guacamole >/dev/null
echo "Done. Open http://$(hostname):8080 and sign in as '$U'."

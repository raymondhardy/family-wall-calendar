# Setup

You need a running Home Assistant. For the wall display you also need a small PC with a touchscreen.

## Part 1: Home Assistant

### 1. Connect the calendar

Follow Home Assistant's [Google Calendar guide](https://www.home-assistant.io/integrations/google/). Any other calendar integration works too.

### 2. Install the add-ons

From the Home Assistant Marketplace (HACS on older versions):

- [Daylight Calendar Card](https://github.com/superdingo101/daylight-calendar-card)
- [ChoreOps](https://github.com/ccpk1/ChoreOps). Restart Home Assistant, add the integration, and turn on kiosk mode in its options so the wall display can tick off chores.

For the Media tab, install the [Music Assistant](https://www.music-assistant.io/) app and integration, and add its RadioBrowser provider.

### 3. Create the lists

In **Settings > Devices & services**, add the **Local to-do** integration five times, with these names:

`Family`, `Habits`, `Shopping`, `Stores`, `Radio`

### 4. Copy the files

Copy the contents of these folders into your Home Assistant `config` folder:

| From | To |
|---|---|
| `home-assistant/www/` | `config/www/` |
| `home-assistant/custom_components/` | `config/custom_components/` |
| `home-assistant/themes/` | `config/themes/` |
| `home-assistant/packages/` | `config/packages/` |

In `packages/family_dashboard.yaml`, replace `LATITUDE,LONGITUDE` with your location, such as `41.88,-87.63`. Outside the US, delete the weather alerts block.

Merge this into `configuration.yaml`. If you already have a `homeassistant:` or `frontend:` section, add the lines there:

```yaml
homeassistant:
  packages: !include_dir_named packages
frontend:
  themes: !include_dir_merge_named themes
```

The weather sensors expect a weather entity called `weather.home`. If yours is named differently, change it in the package and the dashboard.

Check the configuration, then restart Home Assistant.

### 5. Add the cards

In **Settings > Dashboards > ⋮ > Resources**, add each of these as a JavaScript module:

```text
/local/family-chores-card.js?v=1
/local/family-habits-card.js?v=1
/local/family-shopping-card.js?v=1
/local/family-people-card.js?v=1
/local/family-media-card.js?v=1
/local/family-extras.js?v=1
/local/kiosk-exit-card.js?v=1
```

`family-people.js` is loaded by the other cards, so don't add it. After changing a card, raise its `?v=` number so browsers load the new version.

### 6. Create the dashboard

1. Add a new dashboard with the URL `family-calendar`.
2. Open its **Raw configuration editor** and paste in [`examples/dashboard.yaml`](../examples/dashboard.yaml).
3. Change the `calendar.*` names to yours.
4. For the Media tab, replace `YOUR_MUSIC_ASSISTANT_ENTRY_ID`. To find it, go to **Developer tools > Actions**, choose **Music Assistant: Search**, pick your Music Assistant instance, and switch to YAML mode. It is the `config_entry_id` value.
5. Open the **People** tab and add your family. Their chore lanes are created for you.

### 7. Create the wall display's user

In **Settings > People > Users**, add a user with the display name `Wall calendar`. Leave **Administrator** off and allow local network login only.

The name matters: `family-extras.js` uses it to turn on the kiosk features (screensaver, hidden sidebar, no search or Assist). To use another name, change `KIOSK_USER` in that file.

## Part 2: Wall display

These steps are for Ubuntu 26.04 with GNOME. Run them as the kiosk's Linux user, from the repository folder.

### 1. Install packages

```sh
sudo apt install epiphany-browser squeezelite-pulseaudio ibus-typing-booster
```

### 2. Add your settings

```sh
mkdir -p ~/.config/wallcalendar
cp wall-display/config.env.example ~/.config/wallcalendar/config.env
nano ~/.config/wallcalendar/config.env
```

Set `HA_URL` to the exact address the display should open. Then choose an exit PIN of up to 8 digits:

```sh
(umask 077; read -rsp "Exit PIN: " p; printf '%s' "$p" > ~/.config/wallcalendar/pin)
```

### 3. Install the kiosk

```sh
mkdir -p ~/.local/bin ~/.config/systemd/user ~/.config/autostart ~/.local/share/applications
install -m 755 wall-display/bin/wallcalendar-kiosk.sh wall-display/bin/kiosk-control.py ~/.local/bin/
cp wall-display/systemd/user/{kiosk-control,squeezelite}.service ~/.config/systemd/user/
sed "s/YOUR_USER/$USER/" wall-display/applications/wallcalendar-kiosk.desktop > ~/.config/autostart/wallcalendar-kiosk.desktop
sed "s/YOUR_USER/$USER/" wall-display/applications/wallcalendar.desktop > ~/.local/share/applications/wallcalendar.desktop
sudo install -D -m 644 wall-display/firefox/policies.json /etc/firefox/policies/policies.json
systemctl --user daemon-reload
systemctl --user enable --now kiosk-control squeezelite
```

Skip `squeezelite` if you don't use Music Assistant.

### 4. Keep the screen usable

Turn on **Automatic Login** in **Settings > System > Users**, then:

```sh
gsettings set org.gnome.desktop.session idle-delay 120
gsettings set org.gnome.desktop.screensaver lock-enabled false
gsettings set org.gnome.settings-daemon.plugins.power sleep-inactive-ac-type nothing
gsettings set org.gnome.desktop.a11y.applications screen-keyboard-enabled true
```

The screen goes black after two minutes. The tap that wakes it does not press anything.

### 5. Recover from desktop crashes

This restarts the login screen if the kiosk session disappears:

```sh
echo "KIOSK_USER=$USER" | sudo tee /etc/default/wallcalendar
sudo install -m 755 wall-display/bin/kiosk-session-watchdog /usr/local/bin/
sudo cp wall-display/systemd/system/kiosk-session-watchdog.* /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now kiosk-session-watchdog.timer
```

While it is on, logging out sends you straight back into the kiosk. Stop the timer before doing maintenance as another user.

### 6. Keyboard tweaks (GNOME 50)

Keeps the on-screen keyboard from jumping and turns off edge swipes:

```sh
mkdir -p ~/.local/share/gnome-shell/extensions/family-osk@wallcalendar
cp wall-display/gnome-extension/* ~/.local/share/gnome-shell/extensions/family-osk@wallcalendar/
```

Log out and back in, then run:

```sh
gnome-extensions enable family-osk@wallcalendar
```

For word suggestions, add **Typing Booster** as an input source in **Settings > Keyboard**.

### 7. Start it

Reboot. Firefox opens full screen. Sign in once as the `Wall calendar` user and choose to stay logged in.

## Part 3: Remote view (optional)

Guacamole shows the wall display in a browser on your home network. It connects through GNOME's built-in Remote Desktop.

1. Install Docker and let your user run it:

   ```sh
   sudo apt install docker.io docker-compose-v2
   sudo usermod -aG docker $USER
   ```

   Members of the `docker` group effectively have root access. Log out and back in afterwards.

2. Turn on **Desktop Sharing** and **Remote Control** in **Settings > System > Remote Desktop**.

3. Start Guacamole and choose a password:

   ```sh
   cp -r wall-display/guacamole ~/guac
   chmod 700 ~/guac
   cd ~/guac
   mkdir -p config
   docker compose up -d
   bash set-password.sh
   cd -
   ```

4. Block direct access to the remote desktop and Guacamole's helper:

   ```sh
   sudo ufw allow 22/tcp
   sudo ufw allow 8080/tcp
   sudo ufw deny 3389/tcp
   sudo ufw deny 4822/tcp
   sudo ufw enable
   ```

5. Install the helper that wakes the screen when you connect. Guacamole can't connect while the screen is off without it:

   ```sh
   install -m 755 wall-display/bin/guac-wake-screen.sh ~/.local/bin/
   cp wall-display/systemd/user/guac-wake-screen.service ~/.config/systemd/user/
   systemctl --user daemon-reload
   systemctl --user enable --now guac-wake-screen
   ```

Open `http://<wall-display>:8080`. The connection is not encrypted, so don't expose it to the internet.

**If it stops working after a reboot:** with automatic login, GNOME's password store stays locked, so Remote Desktop can't read its password. Open **Passwords and Keys**, set the **Login** keyring's password to blank, and install the unlock service:

```sh
cp wall-display/systemd/user/unlock-login-keyring.service ~/.config/systemd/user/
cp -r wall-display/systemd/user/gnome-remote-desktop.service.d ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable unlock-login-keyring
```

A blank keyring password means anything saved in it is stored unencrypted. Only do this on a PC used just for the wall display.

## Updating

Copy the changed files again, raise the `?v=` numbers, and restart Firefox on the wall display:

```sh
pkill -f "[f]irefox --kiosk"
```

## Keep private things out of Git

`.gitignore` covers `config.env`, `pin`, `user-mapping.xml`, `secrets.yaml` and `.storage/`. If you export your own dashboard, check it for names, locations and device names first.
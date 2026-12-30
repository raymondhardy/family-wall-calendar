# Setup

You need Home Assistant 2026.11 or newer. For the wall display you also need a small PC with a touchscreen.

## Part 1: Home Assistant

Everything here is done in the Home Assistant web page. There are no scripts to run and no YAML to edit.

### 1. Connect the calendar

Follow Home Assistant's [Google Calendar guide](https://www.home-assistant.io/integrations/google/). Any other calendar integration works too.

You also need a weather integration. Home Assistant normally sets one up for you.

### 2. Install from the Marketplace

This uses the Home Assistant Marketplace (HACS on older versions).

1. Install [Daylight Calendar Card](https://github.com/superdingo101/daylight-calendar-card). It draws the calendar.
2. Open **⋮ > Custom repositories**, paste `https://github.com/raymondhardy/family-wall-calendar`, choose the type **Integration**, and add it.
3. Find **Family Wall Calendar** and download it.
4. Restart Home Assistant.

These two are optional, and you can add them later:

- [ChoreOps](https://github.com/ccpk1/ChoreOps) for the Chores tab. After adding the integration, turn on **kiosk mode** in its general options. Without it, people can't get chore lanes.
- [Music Assistant](https://www.home-assistant.io/integrations/music_assistant/) for the Media tab. Add its RadioBrowser provider too.

<details>
<summary>No Marketplace? Copy one folder instead</summary>

Download this repository as a ZIP. Using the Samba or File editor app, copy `custom_components/family_sync` into your `config/custom_components` folder, then restart Home Assistant. Install Daylight Calendar Card by following its own instructions.

</details>

### 3. Add the integration

1. Go to **Settings > Devices & services > Add integration** and choose **Family Wall Calendar**.
2. Pick your weather entity.
3. Open the setup page from the notification that appears. It is also at `/family-setup`.
4. Tick the calendars to show and press **Set up**.
5. Open the dashboard's **People** tab and add your family.

If you add ChoreOps or Music Assistant later, open the setup page again. It adds the missing tab and leaves your other tabs alone.

### 4. Create the wall display's user

In **Settings > People > Users**, add a user with the display name `Wall calendar`. Leave **Administrator** off and allow local network login only.

The name matters: it turns on the kiosk features (screensaver, hidden sidebar, no search or Assist).

### What this adds to Home Assistant

| When | What |
|---|---|
| Adding the integration | The dashboard cards, the theme, weather sensors, and a sync that creates ChoreOps chore lanes for your family. In the US, also weather alert and tropical storm sensors. Voice commands for the calendar, chores and shopping list are added to Home Assistant's built-in voice assistant. |
| Pressing **Set up** | Five Local to-do lists (Family, Habits, Shopping, Stores, Radio) and a dashboard at `/family-calendar` |

It doesn't change `configuration.yaml` or your other dashboards. Removing the integration leaves the lists and the dashboard in place, and you can delete those yourself.

### Coming from the first version?

If you copied the files by hand, remove these before adding the integration, or the cards load twice:

- the `/local/family-*.js` and `/local/kiosk-exit-card.js` dashboard resources
- `packages/family_dashboard.yaml` and `themes/family.yaml`
- any `family_sync:` line in `configuration.yaml`
- after a restart, the leftover weather sensors (such as `sensor.outdoor_temperature`) in **Settings > Devices & services > Entities**, or the new ones get different names

Your lists and dashboard carry on working.

## Part 2: Wall display

On a PC with Ubuntu 26.04 Desktop, sign in as the user that will show the calendar. Open a terminal and run:

```sh
sudo apt install git
git clone https://github.com/raymondhardy/family-wall-calendar
bash family-wall-calendar/wall-display/install.sh
```

It asks for your Home Assistant address, your Music Assistant host (optional) and a PIN for leaving the kiosk. Restart the PC when it finishes. Firefox opens full screen: sign in once as the `Wall calendar` user and choose to stay logged in.

For word suggestions on the on-screen keyboard, add **Typing Booster** as an input source in **Settings > Keyboard**.

### What the installer changes

- Installs Epiphany (for pop-up websites), Typing Booster and, if you use Music Assistant, Squeezelite
- Starts the calendar full screen at sign-in, with a small local service that checks the exit PIN
- Signs this user in automatically and never locks the screen
- Turns the screen black after two minutes. The tap that wakes it doesn't press anything.
- Turns on the on-screen keyboard, with fixes for GNOME 50
- Sets Firefox policies that stop first-run pages, pop-ups and password prompts
- Restarts the login screen if the desktop crashes

The last one means that logging out sends you straight back into the kiosk. To do maintenance as another user, first run `sudo systemctl stop kiosk-session-watchdog.timer`.

Your original login and Firefox policy files are kept next to the new ones, ending in `.before-wallcalendar`.

### Voice control (optional)

Answer **yes** to the voice question in the installer. The wall display then listens for "Hey wall calendar" with its own microphone, works out what you said and answers through its speaker. All of it runs on the wall display PC, in Docker, and nothing leaves your network. Speech recognition needs about 4 GB of disk and a recent Intel or AMD processor. An Intel N95 answers in well under a second. Leave a short pause after "Hey wall calendar" so the start of your request isn't cut off. To also use "Okay Nabu", pick it as the second wake word on the **Wall calendar** device in Home Assistant.

When it finishes, open **Settings > Devices & services** in Home Assistant and add the three **Wall calendar** devices it found (the microphone, speech to text and voice). The microphone asks for an encryption key: the installer prints it at the end. Without the key nobody else on your network can listen in. Then open **Settings > Voice assistants**, pick your assistant and set **Speech-to-text** to the wall display's and **Text-to-speech** to Piper.

Things to say:

| | |
|---|---|
| Ask about the calendar | "What's the family schedule for Thursday?" · "Is there anything on Saturday?" · "What are we doing this weekend?" · "What does Sam have tomorrow?" · "When is the dentist appointment?" |
| Add to the calendar | "Mom has a doctor appointment Saturday at 2 PM" · "I need a family meeting tomorrow at 3" · "Schedule a playdate for Alex on Sunday at 2" · "Put piano lessons on the calendar every Tuesday at 4" · "Remind us about the school play on the 18th at 6 PM" |
| Change the calendar | "Move the family meeting to Friday at 6" · "Cancel the haircut" |
| Chores | "Sam finished the dishes" · "Sam did all his chores" · "Has Sam done his chores?" · "Who still has chores?" · "Mark trash done for Sam" |
| Habits | "Sam drank water" · "Sam drank 2 glasses of water" · "Alex brushed her teeth" · "Did Sam read today?" · "What habits are left?" |
| Wall display | "Wake up" · "Calendar" (shows the display without a spoken answer) |
| Shopping | "We need milk" · "We're out of coffee" · "Put paper towels on the Costco list" · "Add bread to Costco and milk to Aldi" · "We got the eggs" · "Clear the shopping list" · "What do we need from Costco?" |

While it listens and answers, the wall display shows a panel with what it's doing. To see what it heard and its answer as text too, add [Assist Chat Display](https://github.com/Thyraz/assist-chat-display) in **Settings > Marketplace** (**Add from link**). It's made by someone else; the panel picks it up by itself. Many monitors only play sound while the screen is on, so the installer also wakes the screen whenever the voice assistant speaks.

Say people's names as they are on the People tab. To use "Mom", "Dad", "Grandma" or a nickname, tap **Edit** on the People tab and fill in **Also called** for that person. It's stored in Home Assistant with their color.

These work from any Home Assistant voice device or the Assist button in the app too, along with Home Assistant's own commands ("turn off the kitchen lights", "set a timer for 10 minutes"). New events go to the first calendar on the dashboard that can take them. A time with no AM or PM before 8 counts as afternoon or evening. "Clear the shopping list" only removes items already checked off. You can start with "can you" or end with "please". Store names are matched by how they sound, since speech recognition often spells them oddly ("Cosco" for Costco, "VJs" for BJ's).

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

- **Home Assistant:** update Family Wall Calendar in the Marketplace and restart.
- **Open screens:** nothing to do. After the restart they show an **Update ready** button in the top bar. Tap it, or leave it: the wall display reloads itself while its screen is asleep, and other devices when the dashboard has been unused for five minutes.
- **Wall display PC scripts:** run `git -C family-wall-calendar pull`, then run the installer again and restart the PC. Press Enter to keep each earlier answer.

## Keep private things out of Git

`.gitignore` covers `config.env`, `pin`, `user-mapping.xml`, `secrets.yaml` and `.storage/`. If you export your own dashboard, check it for names, locations and device names first.

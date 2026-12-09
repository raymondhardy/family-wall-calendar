# Family wall calendar

A touchscreen on the wall that shows the family calendar, chores, habits, shopping lists, weather and music. It runs on Home Assistant and a small Linux PC.

![Week calendar](docs/screenshots/calendar.png)

*All screenshots use made-up people and events.*

## Why

Ready-made family displays often come with a subscription and keep your family's data in someone else's cloud. This one uses hardware you own. Chores, habits and lists stay on your Home Assistant, and the calendar is your normal Google Calendar, so phones stay in sync.

It is built for a kiosk: big touch targets, little scrolling, and nothing a child can tap that leaves the dashboard stuck.

## What it does

| Tab | What you get |
|---|---|
| Calendar | Shared Google Calendar with a color picker for each event |
| Chores | A lane for each person plus a shared lane where whoever did it taps their name |
| Habits | Morning/night or counted habits that reset daily, with streaks and a week view |
| Shopping | A list for each store |
| Weather | Current conditions, forecast, US weather alerts and tropical storms |
| Home | Your own lights, locks and thermostats, plus a PIN-protected button to exit the kiosk |
| Media | Internet radio on the wall display or other speakers |
| People | Add or remove family members and pick their colors |

**Voice:** ask Home Assistant's own voice assistant "what's on the calendar tomorrow?", "add dentist to the calendar on Friday at 3 PM", "what chores does Sam have?", "Sam finished the dishes" or "add milk to the Costco shopping list". It all runs locally, with no AI model. The wall display can listen for "Hey wall calendar" (see [setup](docs/setup.md#voice-control-optional)).

| | |
|---|---|
| ![Chores](docs/screenshots/chores.png) | ![Habits](docs/screenshots/habits.png) |
| ![One person's week](docs/screenshots/habits-week.png) | ![Shopping](docs/screenshots/shopping.png) |
| ![Media](docs/screenshots/media.png) | ![People](docs/screenshots/people.png) |

## How it fits together

```text
Google Calendar ──> Home Assistant ──> Wall display (Ubuntu + Firefox kiosk)
                    cards, lists,      touchscreen, speaker,
                    ChoreOps, music    optional remote view
```

People, habits, stores and favorite stations are ordinary Home Assistant to-do lists. That lets the wall display use a limited, non-admin account, and Home Assistant backups include everything.

## Hardware I used

| Part | Model |
|---|---|
| Home Assistant server | Beelink BT3 Pro mini PC (Intel Atom x5-Z8350, 4 GB RAM) running Home Assistant OS |
| Wall display PC | DreamQuest DQ05 Pro Plus mini PC (Intel N95, 512 GB SSD) running Ubuntu |
| Screen | Ultra-thin 1080p touchscreen, around 22 inches |

None of this is required. Home Assistant can run on anything it supports, and the kiosk scripts should work on any PC that runs Ubuntu with a USB touchscreen.

## Set it up

1. **Home Assistant:** add `https://github.com/raymondhardy/family-wall-calendar` as a custom repository (type Integration) in the Marketplace or HACS, and install it along with [Daylight Calendar Card](https://github.com/superdingo101/daylight-calendar-card). Restart, add the **Family Wall Calendar** integration, and its setup page builds the lists and dashboard for you.
2. **Wall display (optional):** run `wall-display/install.sh` on an Ubuntu PC with a touchscreen. Without one, use the dashboard on a tablet or phone.

[docs/setup.md](docs/setup.md) has the full steps and lists what each part changes.

## Good to know

- This is a home project shared as is. It was built on Home Assistant 2026.11, ChoreOps 1.6, Ubuntu 26.04 and GNOME 50. Updates to any of them can break parts of it.
- `family-extras.js` changes how the Daylight card picks event colors, and `family_sync` drives ChoreOps' settings screens. Those two are the most likely to break.
- Weather alerts are US only.
- Keep it on your home network. The wall display logs in automatically, so anyone standing at it can use the dashboard.

## License

MIT, except the GNOME extension (GPL-2.0-or-later). See [THIRD_PARTY.md](THIRD_PARTY.md).
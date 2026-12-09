# Licenses

The code in this repository is MIT licensed (see `LICENSE`), with these exceptions:

- `wall-display/gnome-extension/` is GPL-2.0-or-later, because GNOME Shell extensions run as part of GNOME Shell. The license text is in that folder.
- The "Hey wall calendar" wake word model in `wall-display/voice/wakewords/` is [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) (free for personal use, not for sale). It was trained with [openWakeWord](https://github.com/dscripka/openWakeWord)'s training code on synthetic speech from [piper-sample-generator](https://github.com/rhasspy/piper-sample-generator), room recordings from the [MIT Acoustical Reverberation Scene Statistics Survey](https://mcdermottlab.mit.edu/Reverb/IR_Survey.html), [AudioSet](https://research.google.com/audioset/) clips and openWakeWord's precomputed ACAV100M features. openWakeWord puts its own models under this license because some of that training data has unknown or restrictive licensing, and this model follows it.
- The icon outlines in `custom_components/family_sync/frontend/family-media-card.js` come from [Material Design Icons](https://github.com/Templarian/MaterialDesign) (Pictogrammers, [Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0)).

The projects below are installed separately. None of their code is included here.

| Project | Used for | License |
|---|---|---|
| [Home Assistant](https://github.com/home-assistant/core) | Everything runs on it | Apache-2.0 |
| [Daylight Calendar Card](https://github.com/superdingo101/daylight-calendar-card) | Calendar tab | MIT |
| [ChoreOps](https://github.com/ccpk1/ChoreOps) | Chores | GPL-3.0 |
| [Music Assistant](https://github.com/music-assistant/server) | Radio and speakers | Apache-2.0 |
| [Squeezelite](https://github.com/ralph-irving/squeezelite) | Makes the wall display a speaker | GPL-3.0 |
| [IBus Typing Booster](https://github.com/mike-fabian/ibus-typing-booster) | Word suggestions on the on-screen keyboard | GPL-3.0-or-later |
| [Linux Voice Assistant](https://github.com/OHF-Voice/linux-voice-assistant) | Wake word, microphone and speaker for voice control | Apache-2.0 |
| [Wyoming Faster Whisper](https://github.com/OHF-Voice/wyoming-faster-whisper) | Speech to text | MIT |
| [Wyoming Piper](https://github.com/OHF-Voice/wyoming-piper) | Spoken answers (voice `en_US-lessac-medium`, trained on the [Blizzard 2013 Lessac](https://www.cstr.ed.ac.uk/projects/blizzard/2013/lessac_blizzard2013/license.html) data) | MIT |
| [Apache Guacamole](https://guacamole.apache.org/) | Remote view in a browser | Apache-2.0 |

`family_sync` talks to ChoreOps through Home Assistant's own settings flow and contains no ChoreOps code.

Weather alerts come from the US National Weather Service and storm data from the National Hurricane Center. Both are public.
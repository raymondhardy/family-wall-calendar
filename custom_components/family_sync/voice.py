"""Voice commands for the family dashboard (Assist, fully local).

Adds sentences to Home Assistant's built-in conversation agent, so they work from
any voice satellite or the Assist dialog without an AI model:

  Calendar  "what's on the calendar today / tomorrow / this week / on Friday"
            "add dentist to the calendar on Friday at 3 pm"
  Chores    "what chores does Sam have" / "what chores are left"
            "Sam finished the dishes" / "mark dishes done for Sam"
  Shopping  "add milk to the shopping list" / "add milk to the Costco list"
            "what's on the shopping list"
  Display   "wake up" / "calendar" shows the wall display, without a spoken answer

Which calendars and lists are used comes from the Family dashboard itself.
"""

from __future__ import annotations

from datetime import date, datetime, time, timedelta
import difflib
import json
import logging
from pathlib import Path
import re
from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.util import dt as dt_util

from .const import SIGNAL_SHOW_DISPLAY

_LOGGER = logging.getLogger(__name__)

DASHBOARD_URL = "family-calendar"
DASHBOARD_FILE = "lovelace.family_calendar"
CHOREOPS_HELPER = "sensor.system_choreops_dashboard_helper"
FAMILY = "todo.family"
DONE_STATES = {"approved", "completed", "completed_by_other", "done", "claimed"}
HABITS = "todo.habits"
# Said instead of a name; used for events ("Mom has a dentist appointment Friday at 3").
ALIASES = {"mom": "Mom", "mommy": "Mom", "mum": "Mom", "dad": "Dad", "daddy": "Dad",
           "grandma": "Grandma", "grandpa": "Grandpa"}
ABBREVIATIONS = {"appt": "appointment", "appt.": "appointment", "dr": "doctor", "dr.": "doctor",
                 "mtg": "meeting", "doc": "doctor", "bday": "birthday", "b-day": "birthday"}
IRREGULAR = {"drank": "drink", "drunk": "drink", "took": "take", "taken": "take", "ate": "eat",
             "eaten": "eat", "did": "do", "done": "do", "made": "make", "fed": "feed", "read": "read",
             "went": "go", "gone": "go", "wrote": "write", "written": "write", "ran": "run",
             "swept": "sweep", "brought": "bring", "put": "put", "practiced": "practice",
             "practised": "practice", "washed": "wash", "brushed": "brush", "flossed": "floss",
             "vacuumed": "vacuum", "emptied": "empty", "tidied": "tidy", "studied": "study",
             "folded": "fold", "watered": "water", "walked": "walk", "cleaned": "clean",
             "finished": "finish", "completed": "complete", "meditated": "meditate"}
FILLER = {"the", "a", "an", "his", "her", "their", "my", "our", "some", "of", "today", "tonight",
          "just", "already", "now", "this", "morning", "evening", "all", "has", "have", "had", "is",
          "was", "glass", "glasses", "cup", "cups", "bottle", "bottles", "up", "out", "with", "and"}
ALL_CHORES = {"chores", "his chores", "her chores", "their chores", "all chores", "all his chores",
              "all her chores", "all their chores", "all of his chores", "all of her chores",
              "everything", "all of them", "all his work", "his jobs", "her jobs", "my chores"}

WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august",
          "september", "october", "november", "december"]
MONTH_RE = "|".join(MONTHS + [m[:3] for m in MONTHS] + ["sept"])
SMALL_NUMBERS = {w: i for i, w in enumerate(
    "zero one two three four five six seven eight nine ten eleven twelve".split())}

# ---------------------------------------------------------------- sentences
# Home Assistant runs every trigger that matches, so all sentences go into ONE trigger
# and the first match in the order below wins: specific sentences first, broad ones last.
CAL = "[the] [family] calendar"
_WD = "(monday|tuesday|wednesday|thursday|friday|saturday|sunday)[s]"
DAY = ("(today|tonight|tomorrow [morning|afternoon|evening|night]|the day after tomorrow|this weekend|"
       "next weekend|this week|next week|[on|this|next|on next|on this] " + _WD + "|(every|each) " + _WD + "|(every|each) (day|weekday)|"
       "on the {date}|on {date}|this (morning|afternoon|evening))")
AT = "[(at|from) {time}]"
# "Can you add milk to the shopping list please" works like "add milk to the shopping list".
POLITE = "[(can|could|would|will) you [please] [tell me] |please [tell me] |tell me |hey |okay |ok ]"
POLITE_RE = re.compile(
    r"^(?:(?:can|could|would|will) you (?:please )?(?:tell me )?|please (?:tell me )?|tell me |hey |okay |ok )+|,?\s+please$",
    re.I)
SENTENCES: list[tuple[str, list[str]]] = [
    ("display_wake", [
        "(wake up|wakeup|wake) [[the] (display|screen|calendar)]",
        "show [me] [the] (display|screen|dashboard)",
    ]),
    ("display_calendar", [
        "[the|my|our] [wall|family] (calendar|calender)",
        "(show|open|go to) [me] [the|my|our] [wall|family] (calendar|calender)",
    ]),
    ("shopping_list", [
        "(what's|whats) on [the|my|our] shopping list",
        "what is on [the|my|our] shopping list",
        "(what's|whats) on [the] {store} [shopping] list",
        "what is on [the] {store} [shopping] list",
        "what (do|does) (we|i) need [to buy|to get]",
        "what (do|does) (we|i) need [to buy|to get] (at|from) {store}",
    ]),
    ("shopping_clear", [
        "clear [the|my|our] shopping list",
        "(clear|remove|delete) [the] (checked|done|bought|completed) [off] items [from the shopping list]",
    ]),
    ("shopping_done", [
        "(take|cross|check) {item} off [the|my|our] shopping list",
        "(take|cross|check) {item} off [the] {store} shopping list",
        "(remove|delete) {item} from [the|my|our] shopping list",
        "(remove|delete) {item} from [the] {store} shopping list",
        "(we|i) (got|bought|picked up) {item}",
        "(we|i) have {item} now",
    ]),
    ("shopping_add", [
        "add {item} to [the|my|our] shopping list",
        "add {item} to [the] {store} shopping [list]",
        "add {item} to [the] {store} list",
        "add {item} to [the] shopping list (at|for) {store}",
        "(put|stick) {item} on [the|my|our] shopping list",
        "(put|stick) {item} on [the] {store} shopping list",
        "(we're out of|we are out of|we ran out of|we're low on|we are low on) {item}",
    ]),
    ("chores_list", [
        "what chores (does|do) {person} have [left] [today]",
        "what (are|is) {person}'s chores [today]",
        "what (are|is) {person}s chores [today]",
        "what chores are left for {person} [today]",
        "what chores are left [today]",
        "what chores (are there|do we have) [left] [today]",
        "(has|did) {person} (done|finished|do|finish) (his|her|their) chores [today]",
        "(is|are) {person} (done|finished) with (his|her|their) chores [today]",
        "who (still has|has|hasn't done their|has not done their) chores [left] [today]",
        "who still (needs|has) to do [their] chores [today]",
    ]),
    ("chores_done", [
        "mark [the] {chore} (done|finished|complete) for {person}",
    ]),
    ("habits_list", [
        "what habits (does|do) {person} have [left] [today]",
        "what (are|is) {person}'s habits [today]",
        "what habits are left for {person} [today]",
        "what habits are left [today]",
    ]),
    ("did", [
        "(did|has) {person} {activity}",
        "how (many|much) {activity} (has|did) {person} [had|have|drink|drank|done|do] [today]",
    ]),
    ("person_schedule", [
        "what (does|do) {person} have [going on|on|planned] " + DAY,
        "(what's|what is) on {person}'s (calendar|schedule) [" + DAY + "]",
        "(what's|what is) {person} doing " + DAY,
        "(does|is) {person} (have anything|busy) " + DAY,
    ]),
    ("calendar_when", [
        "when (is|was|are) [the|my|our] {details}",
        "when's [the|my|our] {details}",
    ]),
    ("calendar_cancel", [
        "(cancel|delete|remove) [the|my|our] {details} (from|on|off) " + CAL,
        "(cancel|delete) [the|my|our] {details}",
    ]),
    ("calendar_move", [
        "(move|change|reschedule|push) [the|my|our] {details} to " + DAY + " " + AT,
        "(move|change|reschedule|push) [the|my|our] {details} to {time}",
    ]),
    ("calendar_add", [
        "(add|put|schedule) {details} (to|on|in) " + CAL,
        "(add|put|schedule) {details} (to|on|in) " + CAL + " {when}",
        "(add|put) to " + CAL + " {details}",
        "(add|create|make) [a] calendar (event|entry) [for] {details}",
        "(add|put|schedule|book|plan|set up|make) {details} " + DAY + " " + AT,
        "(add|put|schedule|book|plan|set up|make) {details} (at|for) {time} " + DAY,
        "(schedule|book|plan|set up) (a|an) {details}",
        "remind (me|us) [to|about] {details}",
    ]),
    ("calendar_list", [
        "what's on " + CAL + " [{when}]",
        "what is on " + CAL + " [{when}]",
        "(read|tell me) " + CAL + " [{when}]",
        "(what's|what is|what are|tell me|read) [on] (the|our|my) [family] (schedule|plans|agenda) [{when}]",
        "(what's|what is) [on] [the] [family] (schedule|agenda) [{when}]",
        "(what's|what is) (happening|going on|on|planned) " + DAY,
        "what do we have [going on|planned] " + DAY,
        "what are we doing " + DAY,
        "(is there|do we have|have we got) anything [going on|planned|on] " + DAY,
        "(are we|am i) (busy|free) " + DAY,
    ]),
    ("need", [
        "(i|we) (need|want) to (schedule|book|plan|have) {details}",
        "(i|we) (need|have|have got|want) {details}",
    ]),
    # Last, so "add the dentist to the calendar" is never read as a store; when the
    # name isn't one of the stores, Home Assistant's own sentences get a turn.
    ("shopping_add_to_store", [
        "(add|put|stick) {item} (to|on) {store}",
    ]),
]


def register(hass: HomeAssistant) -> list:
    """Register the sentences; returns the unregister callbacks."""
    try:
        from homeassistant.components.conversation.agent_manager import get_agent_manager
    except ImportError:  # pragma: no cover
        _LOGGER.warning("Voice commands unavailable: conversation agent manager not found")
        return []
    handlers = {
        "display_wake": _display_wake,
        "display_calendar": _display_calendar,
        "calendar_list": _calendar_list,
        "person_schedule": _person_schedule,
        "calendar_when": _calendar_when,
        "calendar_add": _calendar_add,
        "calendar_cancel": _calendar_cancel,
        "calendar_move": _calendar_move,
        "need": _need,
        "chores_list": _chores_list,
        "chores_done": _chores_done,
        "habits_list": _habits_list,
        "did": _did,
        "shopping_add": _shopping_add,
        "shopping_done": _shopping_done,
        "shopping_clear": _shopping_clear,
        "shopping_list": _shopping_list,
        "shopping_add_to_store": _shopping_add_to_store,
    }
    mgr = get_agent_manager(hass)
    unsubs = []
    trigger_unsub: list = []
    current: list = [None]

    def build(names: list[str]) -> None:
        """(Re)register one trigger holding every sentence, in priority order.
        Sentences that start with a family member's name ("Sam finished the dishes",
        "Mom has a doctor appointment on Saturday at 2") come last and only use real
        names from the People list, so a name never catches sentences meant for something else."""
        order: list[tuple[str, Any]] = []
        alts = "|".join(n for n in names if re.fullmatch(r"[a-z][a-z' -]*", n))
        for key, sentences in SENTENCES:
            # With a People list, "{person}" only matches real names (and their other names),
            # so "did Sam drink water" can't be read as a person called "Sam drink".
            order += [(POLITE + (s.replace("{person}", f"({alts})") if alts else s) + " [please]", handlers[key])
                      for s in sentences]
        if alts:
            person = lambda h, s: _person(h, s, names)  # noqa: E731
            order += [(f"{POLITE}({alts}) {{rest}}", person), (f"{POLITE}({alts})'s {{rest}}", person)]
        by_template: dict[str, Any] = {}
        for text, handler in order:
            by_template.setdefault(text, handler)

        async def callback(user_input, result):
            template = getattr(getattr(result, "intent_sentence", None), "text", None)
            handler = by_template.get(template)
            if handler is None:
                _LOGGER.debug("No handler for sentence template %s", template)
                return None
            slots = {name: _clean(str(ent.value if isinstance(ent.value, str) else ent.text))
                     for name, ent in result.entities.items()}
            slots["_text"] = POLITE_RE.sub("", _clean(user_input.text))
            if "person" not in slots and template and "{person}" not in template:
                low = slots["_text"].lower()
                said = next((n for n in names if re.search(rf"\b{re.escape(n)}\b", low)), None)
                if said and any("{person}" in s for k, ss in SENTENCES for s in ss
                                if handlers[k] is handler):
                    slots["person"] = said
            try:
                return await handler(hass, slots)
            except Exception:  # noqa: BLE001 - always answer something
                _LOGGER.exception("Voice command failed: %s", user_input.text)
                return "Sorry, something went wrong."

        for u in trigger_unsub:
            u()
        trigger_unsub.clear()
        trigger_unsub.append(mgr.register_trigger(sentences=list(by_template), trigger_callback=callback))

    build([])

    async def refresh(*_args) -> None:
        names = sorted({n.lower() for n in await _people_names(hass)} | set(ALIASES), key=len, reverse=True)
        if names != current[0]:
            current[0] = names
            build(names)

    from homeassistant.helpers.event import async_track_state_change_event
    from homeassistant.helpers.start import async_at_started

    unsubs.append(async_at_started(hass, refresh))
    unsubs.append(async_track_state_change_event(hass, [FAMILY, CHOREOPS_HELPER], refresh))
    unsubs.append(lambda: [u() for u in trigger_unsub])
    return unsubs


def _clean(text: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[.?!,]+$", "", text.strip())).strip()


# ---------------------------------------------------------------- wall display
# An empty answer means nothing is spoken: the display lighting up is the answer.
async def _display_wake(hass: HomeAssistant, slots: dict) -> str:
    async_dispatcher_send(hass, SIGNAL_SHOW_DISPLAY, None)
    return ""


async def _display_calendar(hass: HomeAssistant, slots: dict) -> str:
    async_dispatcher_send(hass, SIGNAL_SHOW_DISPLAY, "calendar")
    return ""


# ---------------------------------------------------------------- dashboard config
async def _dashboard(hass: HomeAssistant) -> dict:
    try:
        from homeassistant.components.lovelace.const import LOVELACE_DATA

        dash = hass.data[LOVELACE_DATA].dashboards.get(DASHBOARD_URL)
        if dash:
            return await dash.async_load(False) or {}
    except Exception:  # noqa: BLE001 - fall back to the stored file
        _LOGGER.debug("Reading the dashboard through Lovelace failed", exc_info=True)
    path = Path(hass.config.path(".storage", DASHBOARD_FILE))

    def load():
        try:
            return json.loads(path.read_text(encoding="utf-8")).get("data", {}).get("config", {})
        except (OSError, ValueError):
            return {}

    return await hass.async_add_executor_job(load)


def _walk(node: Any):
    if isinstance(node, dict):
        yield node
        for v in node.values():
            yield from _walk(v)
    elif isinstance(node, list):
        for v in node:
            yield from _walk(v)


async def _calendars(hass: HomeAssistant) -> tuple[list[str], str | None]:
    """All calendars shown on the dashboard, and the one new events go to."""
    shown: list[str] = []
    readonly: set[str] = set()
    for card in _walk(await _dashboard(hass)):
        ents = card.get("entities")
        if isinstance(ents, list) and ents and all(isinstance(e, str) and e.startswith("calendar.") for e in ents):
            shown += [e for e in ents if e not in shown]
            readonly |= set(card.get("readonly_calendars") or [])
    if not shown:
        shown = [s.entity_id for s in hass.states.async_all("calendar")]

    def writable(eid: str) -> bool:
        st = hass.states.get(eid)
        return bool(st and (st.attributes.get("supported_features", 0) & 1)) and eid not in readonly

    target = next((e for e in shown if writable(e) and "choreops" not in e), None)
    return shown, target


async def _shopping_entities(hass: HomeAssistant) -> tuple[str, str]:
    for card in _walk(await _dashboard(hass)):
        if card.get("items_entity"):
            return card["items_entity"], card.get("stores_entity") or "todo.stores"
    return "todo.shopping", "todo.stores"


# ---------------------------------------------------------------- dates and times
def _parse_when(text: str, now: datetime) -> tuple[str, date | None, time | None, int]:
    """Pull a day and time out of free text. Returns (rest, day, time, span_days)."""
    t = " " + text.lower() + " "
    day: date | None = None
    at: time | None = None
    span = 1
    today = now.date()

    def cut(pattern: str) -> re.Match | None:
        nonlocal t
        m = re.search(pattern, t)
        if m:
            t = t[: m.start()] + " " + t[m.end():]
        return m

    if cut(r"\b(?:on )?the day after tomorrow\b"):
        day = today + timedelta(days=2)
    elif cut(r"\b(?:for )?tomorrow(?: morning| afternoon| evening| night)?\b"):
        day = today + timedelta(days=1)
    elif cut(r"\b(?:for )?(?:today|tonight|this (?:morning|afternoon|evening))\b"):
        day = today
    elif m := cut(r"\b(?:for |during |on )?(this|the|next) weekend\b"):
        sat = today + timedelta(days=(5 - today.weekday()) % 7)
        if today.weekday() == 6:  # Sunday: "this weekend" is today
            sat = today - timedelta(days=1)
        if m.group(1) == "next":
            sat += timedelta(days=7)
        day, span = max(sat, today), (sat + timedelta(days=2) - max(sat, today)).days
    elif cut(r"\b(?:for |during )?(?:this|the) week\b"):
        day, span = today, 7
    elif cut(r"\bnext week\b"):
        day, span = today + timedelta(days=7 - today.weekday()), 7
    elif m := cut(r"\b(?:on |for |this |next |on next |on this )*(" + "|".join(WEEKDAYS) + r")s?\b"):
        wd = WEEKDAYS.index(m.group(1))
        ahead = (wd - today.weekday()) % 7
        if ahead == 0 and "next" in m.group(0):
            ahead = 7
        day = today + timedelta(days=ahead)
    elif m := cut(r"\b(?:on )?(?:the )?(\d{1,2})(?:st|nd|rd|th)? of (" + MONTH_RE + r")\b") or \
            cut(r"\b(?:on )?(" + MONTH_RE + r")\.? (?:the )?(\d{1,2})(?:st|nd|rd|th)?\b"):
        a, b = m.group(1), m.group(2)
        num, mon = (a, b) if a.isdigit() else (b, a)
        month = next(i for i, name in enumerate(MONTHS, 1) if name.startswith(mon[:3]))
        day = date(today.year, month, int(num))
        if day < today:
            day = day.replace(year=today.year + 1)
    elif m := cut(r"\b(?:on )?the (\d{1,2})(?:st|nd|rd|th)\b"):
        n = int(m.group(1))
        day = today.replace(day=n) if n >= today.day else (today.replace(day=1) + timedelta(days=32)).replace(day=n)

    if cut(r"\b(?:at )?noon\b"):
        at = time(12, 0)
    elif cut(r"\b(?:at )?midnight\b"):
        at = time(0, 0)
    else:
        words = "|".join(SMALL_NUMBERS)
        pattern = (r"\b(?:at |from )?(\d{1,2}|" + words + r")(?::(\d{2})| (\d{2}|fifteen|thirty|forty[- ]five)(?= ?[ap]|\s))?"
                   r" ?(a\.? ?m\.?|p\.? ?m\.?|o'?clock|in the morning|in the afternoon|in the evening|at night)?(?=\s)")
        m = next((x for x in re.finditer(pattern, t)
                  if x.group(0).strip().startswith(("at ", "from ")) or x.group(4) or x.group(2)), None)
        if m:
            t = t[: m.start()] + " " + t[m.end():]
            h = int(m.group(1)) if m.group(1).isdigit() else SMALL_NUMBERS[m.group(1)]
            word_minutes = {"fifteen": 15, "thirty": 30, "forty five": 45, "forty-five": 45}
            raw_mi = m.group(2) or m.group(3) or "0"
            mi = word_minutes.get(raw_mi, int(raw_mi) if raw_mi.isdigit() else 0)
            suffix = (m.group(4) or "").replace(".", "").replace(" ", "")
            if suffix.startswith("p") or suffix in ("intheafternoon", "intheevening", "atnight"):
                if h < 12:
                    h += 12
            elif suffix.startswith("a") or suffix == "inthemorning":
                if h == 12:
                    h = 0
            elif h < 8:  # "at 3" or "at 7" means the afternoon or evening
                h += 12
            if 0 <= h < 24 and 0 <= mi < 60:
                at = time(h, mi)

    rest = re.sub(r"\s+", " ", t).strip()
    rest = re.sub(r"^(?:a |an )", "", rest)
    rest = re.sub(r"\b(?:on|at|for|to)$", "", rest).strip()
    return rest, day, at, span


def _say_time(at: time) -> str:
    h = at.hour % 12 or 12
    ampm = "AM" if at.hour < 12 else "PM"
    return f"{h} {ampm}" if at.minute == 0 else f"{h}:{at.minute:02d} {ampm}"


def _say_day(d: date, today: date) -> str:
    if d == today:
        return "today"
    if d == today + timedelta(days=1):
        return "tomorrow"
    if 0 < (d - today).days < 7:
        return WEEKDAYS[d.weekday()].capitalize()
    return f"{WEEKDAYS[d.weekday()].capitalize()}, {MONTHS[d.month - 1].capitalize()} {d.day}"


def _join(items: list[str]) -> str:
    return items[0] if len(items) == 1 else ", ".join(items[:-1]) + " and " + items[-1]


# ---------------------------------------------------------------- calendar
async def _calendar_list(hass: HomeAssistant, slots: dict) -> str:
    now = dt_util.now()
    _, day, _, span = _parse_when(slots.get("when") or slots.get("_text") or "today", now)
    day = day or now.date()
    start = dt_util.start_of_local_day(day)
    end = start + timedelta(days=span)
    shown, _ = await _calendars(hass)
    shown = [e for e in shown if "choreops" not in e]
    if not shown:
        return "There are no calendars on the dashboard yet."
    resp = await hass.services.async_call(
        "calendar", "get_events",
        {"entity_id": shown, "start_date_time": start.isoformat(), "end_date_time": end.isoformat()},
        blocking=True, return_response=True)
    events = []
    for data in (resp or {}).values():
        for ev in data.get("events", []):
            s = ev.get("start", "")
            all_day = len(s) == 10
            when = dt_util.start_of_local_day(date.fromisoformat(s)) if all_day else dt_util.as_local(dt_util.parse_datetime(s))
            events.append((when, all_day, ev.get("summary", "an event")))
    events.sort(key=lambda e: (e[0], not e[1]))
    said_text = (slots.get("when") or slots.get("_text") or "").lower()
    label = (_say_day(day, now.date()) if span == 1 else
             ("next weekend" if "next weekend" in said_text else "this weekend") if "weekend" in said_text else
             ("this week" if day == now.date() else "next week"))
    if not events:
        return f"Nothing on the calendar {label}."
    parts = []
    for when, all_day, summary in events[:8]:
        bit = summary if all_day else f"{summary} at {_say_time(when.time())}"
        if span > 1:
            bit += " " + _say_day(when.date(), now.date())
        parts.append(bit)
    more = f", and {len(events) - 8} more" if len(events) > 8 else ""
    return f"{label.capitalize()}: {_join(parts)}{more}."


REPEAT_RE = re.compile(r"\b(?:every|each)\s+(day|weekday|(?:mon|tues|wednes|thurs|fri|satur|sun)day)s?\b", re.I)


async def _calendar_add(hass: HomeAssistant, slots: dict) -> str:
    if slots.get("when"):
        text = f"{slots.get('details', '')} {slots['when']}"
    else:  # the day and time are somewhere in the sentence itself
        text = re.sub(r"^(?:add|put|schedule|book|plan|set up|make|remind (?:me|us)(?: to| about)?)\s+", "",
                      slots.get("_text", ""), flags=re.I)
        text = re.sub(r"\s+(?:to|on|in) (?:the )?(?:family )?calendar\b", "", text, flags=re.I)
    rrule = None
    rep = REPEAT_RE.search(text)
    if rep:
        word = rep.group(1).lower()
        if word == "day":
            rrule, text = "FREQ=DAILY", REPEAT_RE.sub("today", text, count=1)
        elif word == "weekday":
            rrule, text = "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", REPEAT_RE.sub("today", text, count=1)
        else:
            rrule, text = f"FREQ=WEEKLY;BYDAY={word[:2].upper()}", REPEAT_RE.sub(word, text, count=1)
    summary, day, at, _ = _parse_when(text, dt_util.now())
    if not (day or at) and not rrule:
        # "Put chips on Costco" names a store, not a day.
        m = re.match(r"^(.+?)\s+(?:to|on)\s+(?:the\s+)?(.+?)$", summary, re.I)
        if m:
            _, stores_eid = await _shopping_entities(hass)
            stores = [s.get("summary", "") for s in await _todo_items(hass, stores_eid)] if hass.states.get(stores_eid) else []
            if _match_store(m.group(2), stores):
                return await _shopping_add(hass, {"item": m.group(1), "store": m.group(2)})
    if not (day or at) and _text_starts(slots, "schedule", "book", "plan", "set up"):
        return "When is it?"
    # "a playdate for Alex" -> "Alex's playdate"
    owner = None
    m = re.search(r"\s+(?:for|with)\s+([a-z][a-z']*)$", summary, re.I)
    if m:
        owner = (await _people(hass)).get(m.group(1).lower())
        if owner:
            summary = summary[:m.start()]
    return await _add_event(hass, summary, day, at, owner=owner, explicit_day=bool(slots.get("when") or day),
                            rrule=rrule)


def _say_repeat(rrule: str, at: time | None) -> str:
    days = rrule.partition("BYDAY=")[2]
    names = {d[:2].upper(): d.title() for d in ("monday", "tuesday", "wednesday", "thursday", "friday",
                                                  "saturday", "sunday")}
    what = ("every day" if rrule == "FREQ=DAILY" else "every weekday" if "," in days
            else f"every {names.get(days, 'week')}")
    return f"{what} at {_say_time(at)}" if at else what


async def _add_event(hass: HomeAssistant, summary: str, day: date | None, at: time | None,
                     owner: str | None = None, explicit_day: bool = True, rrule: str | None = None) -> str:
    now = dt_util.now()
    summary = _tidy_summary(summary)
    if not summary:
        return "What should I call the event?"
    if owner:
        summary = f"{owner}'s {summary[0].lower() + summary[1:]}"
    summary = summary[0].upper() + summary[1:]
    _, target = await _calendars(hass)
    if not target:
        return "None of the dashboard calendars can take new events."
    day = day or now.date()
    if at:
        start = datetime.combine(day, at, tzinfo=dt_util.get_default_time_zone())
        if not explicit_day and start < now:
            start += timedelta(days=1)
        data = {"start_date_time": start.isoformat(), "end_date_time": (start + timedelta(hours=1)).isoformat()}
        said = f"{_say_day(start.date(), now.date())} at {_say_time(at)}"
    else:
        data = {"start_date": day.isoformat(), "end_date": (day + timedelta(days=1)).isoformat()}
        said = _say_day(day, now.date())
    if rrule:  # the create_event service can't repeat; the calendar entity itself can
        ent = _calendar_entity(hass, target)
        if ent is None:
            return "I couldn't reach that calendar."
        if at:
            if start < now:  # today's time has passed: start with the next one
                start += timedelta(days=7 if "BYDAY" in rrule and "," not in rrule else 1)
                while "," in rrule and start.weekday() > 4:
                    start += timedelta(days=1)
            event = {"dtstart": start, "dtend": start + timedelta(hours=1)}
        else:
            event = {"dtstart": day, "dtend": day + timedelta(days=1)}
        await ent.async_create_event(summary=summary, rrule=rrule, **event)
        ent.async_write_ha_state()
        return f"Added {summary}, {_say_repeat(rrule, at)}, starting {_say_day(event['dtstart'] if not at else start.date(), now.date())}."
    await hass.services.async_call("calendar", "create_event", {"entity_id": target, "summary": summary, **data},
                                   blocking=True)
    return f"Added {summary}, {said}."


# ---------------------------------------------------------------- chores
def _chore_people(hass: HomeAssistant) -> dict[str, list[dict]]:
    sys = hass.states.get(CHOREOPS_HELPER)
    out: dict[str, list[dict]] = {}
    for hid in (sys.attributes.get("user_dashboard_helpers") or {}).values() if sys else []:
        h = hass.states.get(hid)
        if not h:
            continue
        name = h.attributes.get("user_name") or hid
        chores = []
        for c in h.attributes.get("chores") or []:
            st = hass.states.get(c.get("eid", ""))
            a = st.attributes if st else {}
            chores.append({
                "name": c.get("name", ""),
                "state": st.state if st else c.get("state"),
                "due": a.get("due_date"),
                "freq": a.get("recurring_frequency") or "",
                "days": a.get("applicable_days") or [],
                "button": a.get("claim_button_eid") or a.get("approve_button_eid"),
            })
        out[name] = chores
    return out


def _match(name: str, options: list[str], cutoff: float = 0.6) -> str | None:
    low = {o.lower(): o for o in options}
    n = name.lower().strip()
    n = re.sub(r"^(?:the|my|our) ", "", n)
    if n in low:
        return low[n]
    for o in low:  # "dishes" matches "Do the dishes"
        if re.search(rf"\b{re.escape(n)}\b", o) or re.search(rf"\b{re.escape(o)}\b", n):
            return low[o]
    best = difflib.get_close_matches(n, list(low), n=1, cutoff=cutoff)
    return low[best[0]] if best else None


def _due_today(c: dict, today: date) -> bool:
    if c["days"] and WEEKDAYS[today.weekday()][:3] not in [d[:3].lower() for d in c["days"]]:
        return False
    if c["due"]:
        due = dt_util.parse_datetime(c["due"])
        if due and dt_util.as_local(due).date() > today and c["freq"] not in ("daily",):
            return False
    return True


async def _chores_list(hass: HomeAssistant, slots: dict) -> str:
    people = _chore_people(hass)
    if not people:
        return "Chores aren't set up yet."
    today = dt_util.now().date()
    who = slots.get("person")
    if who:
        who = (await _people(hass)).get(who.lower(), who)
    if who and who.lower() not in ("we", "us", "everyone", "everybody"):
        name = _match(who, list(people))
        if not name:
            known = who in (await _people(hass)).values()
            return f"{who} doesn't have chores yet." if known else f"I don't know anyone called {who}."
        left = [c["name"] for c in people[name] if c["state"] not in DONE_STATES and _due_today(c, today)]
        yes_no = _text_starts(slots, "has", "did", "is", "are")
        if left:
            return f"{'Not yet. ' if yes_no else ''}{name} has {_join(left)} left."
        return f"{'Yes, ' if yes_no else ''}{name} is all done for today."
    parts = []
    for name, chores in people.items():
        left = [c["name"] for c in chores if c["state"] not in DONE_STATES and _due_today(c, today)]
        if left:
            parts.append(f"{name}: {_join(left)}")
    return ("Still to do. " + ". ".join(parts) + ".") if parts else "All chores are done for today."


async def _chores_done(hass: HomeAssistant, slots: dict) -> str:
    people = _chore_people(hass)
    said = slots.get("person", "")
    name = _match((await _people(hass)).get(said.lower(), said), list(people))
    if not name:
        return f"I don't know anyone called {slots.get('person', '')}."
    chores = {c["name"]: c for c in people[name]}
    chore = _match(slots.get("chore", ""), list(chores), cutoff=0.5)
    if not chore:
        return f"I couldn't find {slots.get('chore', 'that chore')} in {name}'s chores."
    c = chores[chore]
    if c["state"] in DONE_STATES:
        return f"{chore} is already done."
    if not c["button"]:
        return f"I can't mark {chore} done from here."
    await hass.services.async_call("button", "press", {"entity_id": c["button"]}, blocking=True)
    return f"Nice job, {name}. {chore} is done."


# ---------------------------------------------------------------- shopping
async def _todo_items(hass: HomeAssistant, entity_id: str, status: str | None = None) -> list[dict]:
    data = {"entity_id": entity_id}
    if status:
        data["status"] = status
    resp = await hass.services.async_call("todo", "get_items", data, blocking=True, return_response=True)
    return (resp or {}).get(entity_id, {}).get("items", [])


def _store_key(name: str) -> str:
    """How a store name sounds, so speech recognition spellings still find it:
    "Vijay's", "VJs" and "B.J.'s" all become "bj"; "Max" and "Macs" both become "mak"."""
    n = name.lower()
    n = re.sub(r"'s\b|s$", "", n)
    for spoken, letter in (("bee", "b"), ("vee", "v"), ("dee", "d"), ("jay", "j"), ("kay", "k"), ("ay", "a")):
        n = re.sub(rf"\b{spoken}\b|{spoken}$", letter, n)
    n = re.sub(r"[^a-z]", "", n)
    n = n.replace("x", "k").replace("c", "k").replace("v", "b").replace("ph", "f")
    return re.sub(r"s$", "", n)


def _match_store(said: str, stores: list[str]) -> str | None:
    """A store from the Stores list, allowing for how speech recognition spells names."""
    if not said or not stores:
        return None
    if match := _match(said, stores):
        return match
    key = _store_key(re.sub(r"^(?:the|my|our) ", "", said.lower().strip()))
    if not key:
        return None
    scored = sorted(((difflib.SequenceMatcher(None, key, _store_key(s)).ratio(), s) for s in stores), reverse=True)
    best, store = scored[0]
    runner_up = scored[1][0] if len(scored) > 1 else 0.0
    # Store lists are short, so a clearly closest sound-alike is safe: "DJ's" is BJ, not Aldi.
    if best >= 0.75 or (best >= 0.5 and best - runner_up >= 0.15):
        return store
    return None


SPLIT_ADDS = re.compile(r"\s+and\s+(?=.+?\s(?:to|on)\s)", re.I)
ADD_PART = re.compile(r"^(?:add\s+|put\s+|stick\s+)?(.+?)\s+(?:to|on)\s+(?:the\s+|my\s+|our\s+)?(.+?)$", re.I)


async def _shopping_add(hass: HomeAssistant, slots: dict) -> str:
    # "Add pizza to the Costco list and cream cheese to Aldi" adds both.
    text = re.sub(r"^(?:add|put|stick)\s+", "", slots.get("_text", ""), flags=re.I)
    parts = [p for p in SPLIT_ADDS.split(text) if re.search(r"\s(?:to|on)\s", p)]
    if len(parts) > 1 and re.search(r"\s(?:to|on)\s", text.split(" and ")[0]):
        replies = []
        for part in parts:
            m = ADD_PART.match(part)
            if not m:
                continue
            store = re.sub(r"\s*(?:shopping\s*)?(?:list)?$", "", m.group(2), flags=re.I).strip()
            replies.append(await _shopping_add_one(hass, {"item": m.group(1), "store": store}))
        if replies:
            return " ".join(replies)
    return await _shopping_add_one(hass, slots)


async def _shopping_add_to_store(hass: HomeAssistant, slots: dict) -> str:
    """'Add bread to BJ's' (a store), or 'add batteries to the garage list' (another to-do list)."""
    _, stores_eid = await _shopping_entities(hass)
    stores = [s.get("summary", "") for s in await _todo_items(hass, stores_eid)] if hass.states.get(stores_eid) else []
    store = re.sub(r"\s*(?:shopping\s*)?(?:list)?$", "", slots.get("store", ""), flags=re.I).strip()
    if _match_store(store, stores):
        return await _shopping_add(hass, {**slots, "store": store})
    return await _add_to_other_list(hass, slots.get("item", ""), store)


async def _add_to_other_list(hass: HomeAssistant, item: str, name: str) -> str:
    """Add to any to-do list by its name, like Home Assistant's own 'add X to my Y list'."""
    lists = {s.attributes.get("friendly_name") or s.entity_id: s.entity_id for s in hass.states.async_all("todo")}
    match = _match(name, list(lists)) if name else None
    if not match:
        return f"There's no {name} list."
    item = re.sub(r"^(?:some|a|an|more) ", "", item).strip()
    if not item:
        return "What should I add?"
    item = item[0].upper() + item[1:]
    await hass.services.async_call("todo", "add_item", {"entity_id": lists[match], "item": item}, blocking=True)
    return f"Added {item} to the {match} list."


async def _shopping_add_one(hass: HomeAssistant, slots: dict) -> str:
    items_eid, stores_eid = await _shopping_entities(hass)
    if not hass.states.get(items_eid):
        return "The shopping list isn't set up yet."
    item = slots.get("item", "")
    item = re.sub(r"^(?:some|a|an|more) ", "", item).strip()
    if not item:
        return "What should I add?"
    item = item[0].upper() + item[1:]
    data = {"entity_id": items_eid, "item": item}
    said_store = ""
    store = slots.get("store", "")
    if store.lower() in ("my", "our", "the", "grocery", "shopping", ""):
        store = ""
    if store:
        stores = [s.get("summary", "") for s in await _todo_items(hass, stores_eid)] if hass.states.get(stores_eid) else []
        match = _match_store(store, stores)
        if not match:
            # "Add batteries to the garage list" goes to a to-do list called Garage.
            if "shopping" not in slots.get("_text", "").lower() and _match(store, [
                    s.attributes.get("friendly_name") or "" for s in hass.states.async_all("todo")]):
                return await _add_to_other_list(hass, slots.get("item", ""), store)
            return f"There's no {store} list. Add the store on the shopping page first."
        data["description"] = f"Store: {match}"
        said_store = f" for {match}"
    await hass.services.async_call("todo", "add_item", data, blocking=True)
    return f"Added {item} to the shopping list{said_store}."


async def _shopping_list(hass: HomeAssistant, slots: dict) -> str:
    items_eid, stores_eid = await _shopping_entities(hass)
    if not hass.states.get(items_eid):
        return "The shopping list isn't set up yet."
    items = await _todo_items(hass, items_eid, "needs_action")
    if store := slots.get("store"):
        def store_of(i):
            m = re.search(r"^\s*store:\s*(.+?)\s*$", i.get("description") or "", re.I | re.M)
            return m.group(1) if m else ""
        names = {store_of(i) for i in items if store_of(i)}
        if hass.states.get(stores_eid):
            names |= {s.get("summary", "") for s in await _todo_items(hass, stores_eid)}
        match = _match_store(store, sorted(n for n in names if n)) or store
        items = [i for i in items if store_of(i).lower() == match.lower()]
        where = f"the {match} list"
    else:
        where = "the shopping list"
    names = [i.get("summary", "") for i in items]
    if not names:
        return f"Nothing on {where}."
    more = f", and {len(names) - 10} more" if len(names) > 10 else ""
    return f"On {where}: {_join(names[:10])}{more}."


# ---------------------------------------------------------------- free-form sentences
def _text_starts(slots: dict, *words: str) -> bool:
    return slots.get("_text", "").lower().startswith(words)


def _tidy_summary(text: str) -> str:
    words = [ABBREVIATIONS.get(w.lower(), w) for w in text.split()]
    text = " ".join(words).strip(" ,.")
    text = re.sub(r"^(?:(?:a|an|the|to)\s+)+", "", text, flags=re.I)
    text = re.sub(r"\s+(?:on|at|for|to|from)$", "", text, flags=re.I)
    return text.strip()


async def _people(hass: HomeAssistant) -> dict[str, str]:
    """Every word that names a person -> their name. People can have other names
    ("Also: Mom") set on the People tab; "mom" and "dad" work as plain words otherwise."""
    out = {k: v for k, v in ALIASES.items()}
    for n in _chore_people(hass):
        out[n.lower()] = n
    if hass.states.get(FAMILY):
        for item in await _todo_items(hass, FAMILY):
            name = (item.get("summary") or "").strip()
            if not name:
                continue
            out[name.lower()] = name
            for alias in _field(item.get("description") or "", "Also").split(","):
                if alias.strip():
                    out[alias.strip().lower()] = name
    return out


async def _people_names(hass: HomeAssistant) -> list[str]:
    return list(await _people(hass))


async def _need(hass: HomeAssistant, slots: dict) -> str:
    """'I need a family meeting tomorrow at 3' is an event; 'we need milk' is shopping."""
    details = slots.get("details", "")
    summary, day, at, _ = _parse_when(details, dt_util.now())
    if day or at:
        return await _add_event(hass, summary, day, at, explicit_day=bool(day))
    if re.match(r"^(?:i|we) need\b", slots.get("_text", ""), re.I) and not re.match(r"^to\b", details, re.I):
        item = re.sub(r"^(?:some|more|a|an)\s+", "", details)
        m = re.match(r"^(.+?)\s+(?:from|at|for)\s+(.+)$", item, re.I)
        if m:
            _, stores_eid = await _shopping_entities(hass)
            stores = [s.get("summary", "") for s in await _todo_items(hass, stores_eid)] if hass.states.get(stores_eid) else []
            if _match_store(m.group(2), stores):
                return await _shopping_add(hass, {"item": m.group(1), "store": m.group(2)})
        return await _shopping_add(hass, {"item": item})
    return "When is it?"


def _lemma(word: str) -> str:
    w = word.lower().strip(".,!?'")
    if w in IRREGULAR:
        return IRREGULAR[w]
    if w.endswith("ied") and len(w) > 4:
        return w[:-3] + "y"
    if w.endswith("ed") and len(w) > 4:
        return w[:-2] if w[-3] != w[-4] else w[:-3]
    if w.endswith("s") and not w.endswith("ss") and len(w) > 3:
        return w[:-1]
    return w


def _words(text: str) -> list[str]:
    return [_lemma(w) for w in re.findall(r"[a-zA-Z']+", text) if w.lower() not in FILLER]


def _similarity(said: str, name: str) -> float:
    a, b = _words(said), _words(name)
    if not a or not b:
        return 0.0
    overlap = len(set(a) & set(b)) / len(set(b))
    ratio = difflib.SequenceMatcher(None, " ".join(a), " ".join(b)).ratio()
    return max(overlap, ratio)


async def _person(hass: HomeAssistant, slots: dict, names: list[str]) -> str:
    text = slots.get("_text", "")
    low = text.lower()
    said_name = next((n for n in names if re.match(rf"^{re.escape(n)}(?:'s)?\b", low)), "")
    rest = slots.get("rest", "")
    display = (await _people(hass)).get(said_name) or said_name.title()

    # An event: "Mom has a doctor appointment on Saturday at 2", "Sam needs to go to the dentist Friday"
    summary, day, at, _ = _parse_when(rest, dt_util.now())
    m = re.match(r"^(?:has got|has|have|got|is having|needs to go to|needs to|needs|is going to|"
                 r"goes to|has to go to|has to)\s+(.*)$", summary, re.I)
    if (day or at) and m:
        owner = None if re.match(r"^(?:needs to|has to)\b", summary, re.I) and "go to" not in summary.lower() else display
        what = m.group(1)
        if owner is None:
            what = f"{display}: {what}"
        return await _add_event(hass, what, day, at, owner=owner, explicit_day=bool(day))

    # Otherwise it's something they did: a chore or a habit.
    did = re.sub(r"\b(?:today|tonight|this morning|this evening|just now|already|just)\b", "", rest, flags=re.I)
    did = re.sub(r"^(?:has|have|is)\s+", "", did.strip(), flags=re.I).strip()
    chores = {p.lower(): c for p, c in _chore_people(hass).items()}.get(display.lower(), [])
    if re.sub(r"^(?:finished|did|completed|done with|is done with)\s+", "", did, flags=re.I).lower() in ALL_CHORES:
        return await _finish_all_chores(hass, display, chores)

    habits = [h for h in await _habits(hass) if h["who"].lower() == display.lower()]
    candidates = [(_similarity(did, c["name"]), "chore", c) for c in chores] + \
                 [(_similarity(did, h["name"]), "habit", h) for h in habits]
    candidates.sort(key=lambda x: -x[0])
    if not candidates or candidates[0][0] < 0.5:
        if m:  # "Sam has a dentist appointment" with no day or time
            return f"When is {display}'s {_tidy_summary(m.group(1))}?"
        if not chores and not habits:
            return f"I don't have chores or habits for {display}."
        return f"I couldn't find that in {display}'s chores or habits."
    _, kind, item = candidates[0]
    if kind == "chore":
        return await _press_chore(hass, display, item)
    return await _log_habit(hass, display, item, did)


async def _press_chore(hass: HomeAssistant, who: str, c: dict) -> str:
    if c["state"] in DONE_STATES:
        return f"{c['name']} is already done."
    if not c["button"]:
        return f"I can't mark {c['name']} done from here."
    await hass.services.async_call("button", "press", {"entity_id": c["button"]}, blocking=True)
    return f"Nice job, {who}. {c['name']} is done."


async def _finish_all_chores(hass: HomeAssistant, who: str, chores: list[dict]) -> str:
    today = dt_util.now().date()
    left = [c for c in chores if c["state"] not in DONE_STATES and _due_today(c, today) and c["button"]]
    if not left:
        return f"{who} has no chores left today."
    for c in left:
        await hass.services.async_call("button", "press", {"entity_id": c["button"]}, blocking=True)
    return f"Great job, {who}. Marked {_join([c['name'] for c in left])} done."


# ---------------------------------------------------------------- habits (same format as the Habits tab)
def _field(desc: str, key: str) -> str:
    m = re.search(rf"^\s*{key}:\s*(.*?)\s*$", desc or "", re.I | re.M)
    return m.group(1) if m else ""


async def _habits(hass: HomeAssistant) -> list[dict]:
    eid = HABITS
    for card in _walk(await _dashboard(hass)):
        if card.get("habits_entity"):
            eid = card["habits_entity"]
    if not hass.states.get(eid):
        return []
    today = dt_util.now().date().isoformat()
    out = []
    for item in await _todo_items(hass, eid):
        d = item.get("description") or ""
        count = int(_field(d, "Count") or 0) if _field(d, "Count").isdigit() else 0
        slots_ = [s.strip() for s in _field(d, "Slots").split(",") if s.strip()] or ["Morning"]
        done_date, _, prog = (_field(d, "Done") + "|").partition("|")
        prog = prog.rstrip("|").strip() if done_date.strip() == today else ""
        log = {}
        for e in _field(d, "Log").split():
            day_, _, frac = e.partition(":")
            n, _, t = frac.partition("/")
            if n.isdigit() and t.isdigit():
                log[day_] = (int(n), int(t))
        out.append({"entity": eid, "uid": item["uid"], "name": item.get("summary", ""), "who": _field(d, "Who"),
                    "count": count, "slots": slots_, "prog": prog, "log": log})
    return out


async def _log_habit(hass: HomeAssistant, who: str, h: dict, said: str) -> str:
    now = dt_util.now()
    today = now.date().isoformat()
    if h["count"]:
        done = int(h["prog"]) if h["prog"].isdigit() else 0
        m = re.search(r"\b(\d+|" + "|".join(SMALL_NUMBERS) + r")\b", said.lower())
        add = (int(m.group(1)) if m.group(1).isdigit() else SMALL_NUMBERS[m.group(1)]) if m else 1
        n = min(h["count"], done + max(add, 1))
        progress, total = str(n), h["count"]
        reply = f"{h['name']}: {n} of {h['count']} for {who} today."
    else:
        done = [s.strip() for s in h["prog"].split(",") if s.strip()]
        part = "Morning" if now.hour < 12 else "Night" if now.hour >= 17 else None
        todo = [s for s in h["slots"] if s not in done]
        if not todo:
            return f"{who} already did {h['name']} today."
        slot = part if part in todo else todo[0]
        done = [s for s in h["slots"] if s in done or s == slot]
        progress, n, total = ", ".join(done), len(done), len(h["slots"])
        when_said = {"Morning": "this morning", "Night": "tonight"}.get(slot, "today")
        reply = f"Got it, {who} did {h['name']} {when_said if len(h['slots']) > 1 else 'today'}."
    log = dict(h["log"])
    log[today] = (n, total)
    cutoff = (now.date() - timedelta(days=42)).isoformat()
    lines = [f"Who: {h['who']}", f"Count: {h['count']}" if h["count"] else f"Slots: {', '.join(h['slots'])}",
             f"Done: {today} | {progress}"]
    entries = [f"{d}:{a}/{b}" for d, (a, b) in sorted(log.items()) if d >= cutoff and a > 0]
    if entries:
        lines.append("Log: " + " ".join(entries))
    await hass.services.async_call("todo", "update_item",
                                   {"entity_id": h["entity"], "item": h["uid"], "description": "\n".join(lines)},
                                   blocking=True)
    return reply


# ---------------------------------------------------------------- more calendar
def _calendar_entity(hass: HomeAssistant, eid: str):
    comp = hass.data.get("calendar")
    return comp.get_entity(eid) if comp else None


async def _events(hass: HomeAssistant, start: datetime, end: datetime, writable_only: bool = False) -> list:
    """[(calendar entity, CalendarEvent)] from the dashboard calendars, soonest first."""
    shown, _ = await _calendars(hass)
    out = []
    for eid in shown:
        if "choreops" in eid:
            continue
        ent = _calendar_entity(hass, eid)
        if not ent:
            continue
        if writable_only and not (ent.supported_features or 0) & 2:
            continue
        try:
            out += [(ent, ev) for ev in await ent.async_get_events(hass, start, end)]
        except Exception:  # noqa: BLE001 - one broken calendar shouldn't stop the rest
            _LOGGER.debug("Reading %s failed", eid, exc_info=True)
    return sorted(out, key=lambda x: _ev_start(x[1]))


def _ev_start(ev) -> datetime:
    s = ev.start
    return dt_util.start_of_local_day(s) if not isinstance(s, datetime) else dt_util.as_local(s)


def _say_event_time(ev, today: date) -> str:
    start = _ev_start(ev)
    if not isinstance(ev.start, datetime):
        return _say_day(start.date(), today)
    return f"{_say_day(start.date(), today)} at {_say_time(start.time())}"


async def _find_event(hass: HomeAssistant, said: str, writable_only: bool = False):
    now = dt_util.now()
    said = _tidy_summary(re.sub(r"\b(?:appt|appointment)s?\b", "appointment", said, flags=re.I))
    best, best_score = None, 0.0
    for ent, ev in await _events(hass, now - timedelta(hours=2), now + timedelta(days=90), writable_only):
        score = _similarity(said, ev.summary or "")
        if score > best_score + 0.01:
            best, best_score = (ent, ev), score
    return best if best_score >= 0.6 else None


async def _calendar_when(hass: HomeAssistant, slots: dict) -> str:
    said = re.sub(r"\b(?:on the calendar|next|coming up)\b", "", slots.get("details", ""), flags=re.I).strip()
    found = await _find_event(hass, said)
    if not found:
        return f"I couldn't find {said} on the calendar in the next three months."
    return f"{found[1].summary} is {_say_event_time(found[1], dt_util.now().date())}."


async def _calendar_cancel(hass: HomeAssistant, slots: dict) -> str:
    found = await _find_event(hass, slots.get("details", ""), writable_only=True)
    if not found:
        return f"I couldn't find {slots.get('details', 'that')} on a calendar I can change."
    ent, ev = found
    when = _say_event_time(ev, dt_util.now().date())
    await ent.async_delete_event(ev.uid, recurrence_id=ev.recurrence_id)
    return f"Cancelled {ev.summary}, {when}."


async def _calendar_move(hass: HomeAssistant, slots: dict) -> str:
    found = await _find_event(hass, slots.get("details", ""), writable_only=True)
    if not found:
        return f"I couldn't find {slots.get('details', 'that')} on a calendar I can change."
    ent, ev = found
    if not (ent.supported_features or 0) & 4:
        return f"That calendar doesn't let me move events. Cancel it and add it again instead."
    text = re.sub(r"^.*?\bto\b", "", slots.get("_text", ""), count=1, flags=re.I)
    _, day, at, _ = _parse_when(text, dt_util.now())
    if not (day or at):
        return "When should I move it to?"
    old = _ev_start(ev)
    tz = dt_util.get_default_time_zone()
    if isinstance(ev.start, datetime):
        length = ev.end - ev.start
        start = datetime.combine(day or old.date(), at or old.time(), tzinfo=tz)
        new = {"dtstart": start, "dtend": start + length}
    elif at:
        start = datetime.combine(day or old.date(), at, tzinfo=tz)
        new = {"dtstart": start, "dtend": start + timedelta(hours=1)}
    else:
        length = ev.end - ev.start
        new = {"dtstart": day, "dtend": day + length}
    new["summary"] = ev.summary
    await ent.async_update_event(ev.uid, new, recurrence_id=ev.recurrence_id)
    s = new["dtstart"]
    today = dt_util.now().date()
    said = f"{_say_day(s.date(), today)} at {_say_time(s.time())}" if isinstance(s, datetime) else _say_day(s, today)
    return f"Moved {ev.summary} to {said}."


async def _person_schedule(hass: HomeAssistant, slots: dict) -> str:
    people = await _people(hass)
    said = slots.get("person", "")
    who = people.get(said.lower(), said.title())
    aliases = {k for k, v in people.items() if v == who} | {who.lower()}
    now = dt_util.now()
    _, day, _, span = _parse_when(slots.get("_text", ""), now)
    day = day or now.date()
    start = dt_util.start_of_local_day(day)
    events = [ev for _, ev in await _events(hass, start, start + timedelta(days=span))
              if any(re.search(rf"\b{re.escape(a)}\b", (ev.summary or "").lower()) for a in aliases)]
    label = _say_day(day, now.date()) if span == 1 else "this week"
    if not events:
        return f"Nothing on the calendar for {who} {label}."
    parts = [f"{ev.summary} {_say_event_time(ev, now.date())}" for ev in events[:6]]
    return f"{who}: {_join(parts)}."


# ---------------------------------------------------------------- habits and "did they"
async def _habits_list(hass: HomeAssistant, slots: dict) -> str:
    people = await _people(hass)
    said = slots.get("person")
    who = people.get(said.lower(), said) if said else None
    habits = await _habits(hass)
    if who:
        habits = [h for h in habits if h["who"].lower() == who.lower()]
        if not habits:
            return f"{who} doesn't have any habits yet."
    left = {}
    for h in habits:
        if not _habit_done(h):
            left.setdefault(h["who"], []).append(h["name"])
    if not left:
        return f"{who} has done all their habits today." if who else "Everyone has done their habits today."
    if who:
        return f"{who} still has {_join(left.get(who, []) or sum(left.values(), []))}."
    return "Still to do. " + ". ".join(f"{p}: {_join(n)}" for p, n in left.items()) + "."


def _habit_done(h: dict) -> bool:
    if h["count"]:
        return h["prog"].isdigit() and int(h["prog"]) >= h["count"]
    done = {s.strip() for s in h["prog"].split(",") if s.strip()}
    return all(s in done for s in h["slots"])


async def _did(hass: HomeAssistant, slots: dict) -> str:
    people = await _people(hass)
    said = slots.get("person", "")
    who = people.get(said.lower(), said.title())
    activity = slots.get("activity", "")
    chores = {p.lower(): c for p, c in _chore_people(hass).items()}.get(who.lower(), [])
    if re.sub(r"^(?:do|finish|done|finished)\s+", "", activity, flags=re.I).lower() in ALL_CHORES:
        today = dt_util.now().date()
        left = [c["name"] for c in chores if c["state"] not in DONE_STATES and _due_today(c, today)]
        return f"Not yet. {who} still has {_join(left)}." if left else f"Yes, {who} is done with chores today."
    habits = [h for h in await _habits(hass) if h["who"].lower() == who.lower()]
    cands = [(_similarity(activity, c["name"]), "chore", c) for c in chores] + \
            [(_similarity(activity, h["name"]), "habit", h) for h in habits]
    cands.sort(key=lambda x: -x[0])
    if not cands or cands[0][0] < 0.5:
        return f"I don't see that in {who}'s chores or habits."
    _, kind, item = cands[0]
    if kind == "chore":
        return f"Yes, {who} did {item['name']}." if item["state"] in DONE_STATES else f"Not yet, {item['name']} is still to do."
    if item["count"]:
        n = int(item["prog"]) if item["prog"].isdigit() else 0
        return f"{who} is at {n} of {item['count']} for {item['name']} today."
    done = [s for s in item["prog"].split(",") if s.strip()]
    if _habit_done(item):
        return f"Yes, {who} did {item['name']} today."
    return f"{who} did {item['name']} this {done[0].strip().lower()}, not yet tonight." if done else f"Not yet, {who} hasn't done {item['name']} today."


# ---------------------------------------------------------------- shopping: check off and clear
async def _shopping_done(hass: HomeAssistant, slots: dict) -> str:
    items_eid, _ = await _shopping_entities(hass)
    if not hass.states.get(items_eid):
        return "The shopping list isn't set up yet."
    said = re.sub(r"^(?:the|some|a|an|all the)\s+", "", slots.get("item", ""), flags=re.I)
    items = await _todo_items(hass, items_eid, "needs_action")
    name = _match(said, [i.get("summary", "") for i in items], cutoff=0.6)
    if not name:
        return f"{said[:1].upper() + said[1:]} isn't on the shopping list."
    uid = next(i["uid"] for i in items if i.get("summary") == name)
    await hass.services.async_call("todo", "update_item", {"entity_id": items_eid, "item": uid, "status": "completed"},
                                   blocking=True)
    return f"Checked off {name}."


async def _shopping_clear(hass: HomeAssistant, slots: dict) -> str:
    items_eid, _ = await _shopping_entities(hass)
    done = await _todo_items(hass, items_eid, "completed") if hass.states.get(items_eid) else []
    if not done:
        return "There's nothing checked off to clear."
    await hass.services.async_call("todo", "remove_completed_items", {"entity_id": items_eid}, blocking=True)
    return f"Cleared {len(done)} checked-off item{'s' if len(done) != 1 else ''}. Things still to buy stay on the list."

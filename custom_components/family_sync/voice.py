"""Voice commands for the family dashboard (Assist, fully local).

Adds sentences to Home Assistant's built-in conversation agent, so they work from
any voice satellite or the Assist dialog without an AI model:

  Calendar  "what's on the calendar today / tomorrow / this week / on Friday"
            "add dentist to the calendar on Friday at 3 pm"
  Chores    "what chores does Sam have" / "what chores are left"
            "Sam finished the dishes" / "mark dishes done for Sam"
  Shopping  "add milk to the shopping list" / "add milk to the Costco list"
            "what's on the shopping list"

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
from homeassistant.util import dt as dt_util

_LOGGER = logging.getLogger(__name__)

DASHBOARD_URL = "family-calendar"
DASHBOARD_FILE = "lovelace.family_calendar"
CHOREOPS_HELPER = "sensor.system_choreops_dashboard_helper"
FAMILY = "todo.family"
DONE_STATES = {"approved", "completed", "completed_by_other", "done", "claimed"}

WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august",
          "september", "october", "november", "december"]
MONTH_RE = "|".join(MONTHS + [m[:3] for m in MONTHS] + ["sept"])
SMALL_NUMBERS = {w: i for i, w in enumerate(
    "zero one two three four five six seven eight nine ten eleven twelve".split())}

# ---------------------------------------------------------------- sentences
CAL = "[the] [family] calendar"
SENTENCES: dict[str, list[str]] = {
    "calendar_list": [
        "what's on " + CAL + " [{when}]",
        "what is on " + CAL + " [{when}]",
        "what's happening {when}",
        "what is happening {when}",
        "what do we have [going on] {when}",
        "(read|tell me) " + CAL + " [{when}]",
    ],
    "calendar_add": [
        "(add|put|schedule) {details} (to|on|in) " + CAL,
        "(add|put|schedule) {details} (to|on|in) " + CAL + " {when}",
        "(add|put) to " + CAL + " {details}",
        "(add|create|make) [a] calendar (event|entry) [for] {details}",
    ],
    "chores_list": [
        "what chores (does|do) {person} have [left] [today]",
        "what (are|is) {person}'s chores [today]",
        "what (are|is) {person}s chores [today]",
        "what chores are left [today]",
        "what chores (are there|do we have) [left] [today]",
    ],
    "chores_done": [
        "{person} (finished|did|completed|has done|is done with) [the] {chore}",
        "mark [the] {chore} (done|finished|complete) for {person}",
        "{person} is (done|finished) with [the] {chore}",
    ],
    "shopping_add": [
        "add {item} to [the] shopping list",
        "add {item} to [my|our] shopping list",
        "add {item} to [the] {store} shopping list",
        "add {item} to [the] shopping list (at|for) {store}",
        "(we need|we're out of|we are out of) {item}",
    ],
    "shopping_list": [
        "what's on [the|my|our] shopping list",
        "what is on [the|my|our] shopping list",
        "what do we need [to buy]",
        "what's on [the] {store} shopping list",
        "what is on [the] {store} shopping list",
        "what do we need (at|from) {store}",
    ],
}


def register(hass: HomeAssistant) -> list:
    """Register the sentences; returns the unregister callbacks."""
    try:
        from homeassistant.components.conversation.agent_manager import get_agent_manager
    except ImportError:  # pragma: no cover
        _LOGGER.warning("Voice commands unavailable: conversation agent manager not found")
        return []
    handlers = {
        "calendar_list": _calendar_list,
        "calendar_add": _calendar_add,
        "chores_list": _chores_list,
        "chores_done": _chores_done,
        "shopping_add": _shopping_add,
        "shopping_list": _shopping_list,
    }
    mgr = get_agent_manager(hass)
    unsubs = []
    for key, sentences in SENTENCES.items():
        handler = handlers[key]

        async def callback(user_input, result, handler=handler):
            slots = {name: _clean(str(ent.value if isinstance(ent.value, str) else ent.text))
                     for name, ent in result.entities.items()}
            try:
                return await handler(hass, slots)
            except Exception:  # noqa: BLE001 - always answer something
                _LOGGER.exception("Voice command failed: %s", user_input.text)
                return "Sorry, something went wrong."

        unsubs.append(mgr.register_trigger(sentences=sentences, trigger_callback=callback))
    return unsubs


def _clean(text: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[.?!,]+$", "", text.strip())).strip()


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
    elif cut(r"\b(?:for |during )?(?:this|the) week(?:end)?\b"):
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
    _, day, _, span = _parse_when(slots.get("when", "today") or "today", now)
    day = day or now.date()
    start = dt_util.start_of_local_day(day)
    end = start + timedelta(days=span)
    if day == now.date():
        start = now if span == 1 else start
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
    label = _say_day(day, now.date()) if span == 1 else ("this week" if day == now.date() else "next week")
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


async def _calendar_add(hass: HomeAssistant, slots: dict) -> str:
    now = dt_util.now()
    text = " ".join(x for x in (slots.get("details", ""), slots.get("when", "")) if x)
    summary, day, at, _ = _parse_when(text, now)
    if not summary:
        return "What should I call the event?"
    summary = summary[0].upper() + summary[1:]
    _, target = await _calendars(hass)
    if not target:
        return "None of the dashboard calendars can take new events."
    day = day or now.date()
    if at:
        start = datetime.combine(day, at, tzinfo=dt_util.get_default_time_zone())
        if not slots.get("when") and day == now.date() and start < now:
            start += timedelta(days=1)
        data = {"start_date_time": start.isoformat(), "end_date_time": (start + timedelta(hours=1)).isoformat()}
        said = f"{_say_day(start.date(), now.date())} at {_say_time(at)}"
    else:
        data = {"start_date": day.isoformat(), "end_date": (day + timedelta(days=1)).isoformat()}
        said = _say_day(day, now.date())
    await hass.services.async_call("calendar", "create_event", {"entity_id": target, "summary": summary, **data},
                                   blocking=True)
    return f"Added {summary} {said}."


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
    if who and who.lower() not in ("we", "us", "everyone", "everybody"):
        name = _match(who, list(people))
        if not name:
            return f"I don't know anyone called {who}."
        left = [c["name"] for c in people[name] if c["state"] not in DONE_STATES and _due_today(c, today)]
        return f"{name} has {_join(left)} left." if left else f"{name} is all done for today."
    parts = []
    for name, chores in people.items():
        left = [c["name"] for c in chores if c["state"] not in DONE_STATES and _due_today(c, today)]
        if left:
            parts.append(f"{name}: {_join(left)}")
    return ("Still to do. " + ". ".join(parts) + ".") if parts else "All chores are done for today."


async def _chores_done(hass: HomeAssistant, slots: dict) -> str:
    people = _chore_people(hass)
    name = _match(slots.get("person", ""), list(people))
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


async def _shopping_add(hass: HomeAssistant, slots: dict) -> str:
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
    if store.lower() in ("my", "our", "the", "grocery", "shopping"):
        store = ""
    if store:
        stores = [s.get("summary", "") for s in await _todo_items(hass, stores_eid)] if hass.states.get(stores_eid) else []
        match = _match(store, stores)
        if not match:
            return f"There's no {store} list. Add the store on the shopping page first."
        data["description"] = f"Store: {match}"
        said_store = f" for {match}"
    await hass.services.async_call("todo", "add_item", data, blocking=True)
    return f"Added {item} to the shopping list{said_store}."


async def _shopping_list(hass: HomeAssistant, slots: dict) -> str:
    items_eid, _ = await _shopping_entities(hass)
    if not hass.states.get(items_eid):
        return "The shopping list isn't set up yet."
    items = await _todo_items(hass, items_eid, "needs_action")
    if store := slots.get("store"):
        def store_of(i):
            m = re.search(r"^\s*store:\s*(.+?)\s*$", i.get("description") or "", re.I | re.M)
            return m.group(1) if m else ""
        names = sorted({store_of(i) for i in items if store_of(i)})
        match = _match(store, names) or store
        items = [i for i in items if store_of(i).lower() == match.lower()]
        where = f"the {match} list"
    else:
        where = "the shopping list"
    names = [i.get("summary", "") for i in items]
    if not names:
        return f"Nothing on {where}."
    more = f", and {len(names) - 10} more" if len(names) > 10 else ""
    return f"On {where}: {_join(names[:10])}{more}."

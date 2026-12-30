"""Family Wall Calendar: loads the dashboard cards and keeps ChoreOps people in step
with the People tab (todo.family).

The People card marks a person "ChoreOps: pending" (add) or "ChoreOps: remove".
This integration finishes that inside Home Assistant by running ChoreOps' own
settings flow, so it works from any device (including non-admin users) without
storing an access token.
"""
from __future__ import annotations

import asyncio
import logging
import re
from datetime import timedelta
from pathlib import Path
from urllib.parse import urlparse

import aiohttp
from homeassistant.components import frontend, panel_custom, persistent_notification, websocket_api
from homeassistant.components.http import HomeAssistantView, StaticPathConfig
from homeassistant.components.lovelace.const import LOVELACE_DATA
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import EVENT_THEMES_UPDATED, Platform
from homeassistant.core import HomeAssistant, ServiceCall, callback
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.helpers.event import async_track_state_change_event, async_track_time_interval
from homeassistant.helpers.start import async_at_started
from homeassistant.loader import async_get_integration
from homeassistant.util.yaml import load_yaml

from . import voice
from .const import CONF_WEATHER, DOMAIN, SIGNAL_SHOW_DISPLAY

PLATFORMS = [Platform.SENSOR]
URL_PATH = "family-calendar"
NOTIFICATION = "family_sync_setup"
CARDS = (
    "family-extras", "family-chores-card", "family-habits-card", "family-shopping-card",
    "family-people-card", "family-media-card", "kiosk-exit-card",
)
FAMILY = "todo.family"
KIOSK_MODE_NOTIFICATION = "family_sync_choreops_kiosk_mode"
CHOREOPS_HELPER = "sensor.system_choreops_dashboard_helper"
_LOGGER = logging.getLogger(__name__)

RE_STATE = re.compile(r"^\s*choreops:\s*([a-z]+)\s*$", re.I | re.M)
RE_COLOR = re.compile(r"^\s*color:\s*(#[0-9a-f]{6})\s*$", re.I | re.M)


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    lock = asyncio.Lock()

    async def sync(*_args) -> None:
        if lock.locked():
            return
        async with lock:
            try:
                await _sync(hass)
                persistent_notification.async_dismiss(hass, KIOSK_MODE_NOTIFICATION)
            except KioskModeOff:
                persistent_notification.async_create(
                    hass,
                    "Turn on kiosk mode in ChoreOps: Settings > Devices & services > ChoreOps > Configure. "
                    "New people get their chore lanes within 15 minutes.",
                    "Chore lanes are waiting", KIOSK_MODE_NOTIFICATION,
                )
            except Exception:  # noqa: BLE001 - keep the timer alive
                _LOGGER.exception("ChoreOps sync failed")

    async def handle_service(call: ServiceCall) -> None:
        await sync()

    await _setup_frontend(hass, entry)
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)

    hass.services.async_register(DOMAIN, "sync_choreops", handle_service)
    entry.async_on_unload(lambda: hass.services.async_remove(DOMAIN, "sync_choreops"))
    # Safety net only; changes are handled immediately via the service call / list change.
    entry.async_on_unload(async_track_time_interval(hass, sync, timedelta(minutes=15)))
    entry.async_on_unload(async_track_state_change_event(hass, [FAMILY], sync))
    entry.async_on_unload(async_at_started(hass, sync))
    for unsub in voice.register(hass):
        entry.async_on_unload(unsub)

    if URL_PATH not in hass.data[LOVELACE_DATA].dashboards:
        persistent_notification.async_create(
            hass, "[Open the setup page](/family-setup) to choose your calendars and create the dashboard.",
            "Family Wall Calendar", NOTIFICATION,
        )
    return True


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    return await hass.config_entries.async_unload_platforms(entry, PLATFORMS)


async def _setup_frontend(hass: HomeAssistant, entry: ConfigEntry) -> None:
    """Serve and load the cards, add the setup page and the theme."""
    version = (await async_get_integration(hass, DOMAIN)).version
    base = f"/family_sync_files/{version}"  # new address for each version, so browsers never use old cards
    here = Path(__file__).parent
    if DOMAIN not in hass.data:  # web addresses can't be removed again, so register them once
        hass.data[DOMAIN] = True
        await hass.http.async_register_static_paths([StaticPathConfig(base, str(here / "frontend"), True)])
        hass.http.register_view(FrameableView(hass))

        @websocket_api.websocket_command({"type": "family_sync/version"})
        @callback
        def send_version(_hass, connection, msg) -> None:
            connection.send_result(msg["id"], {"version": str(version)})

        # Lets open screens notice an update after a restart (see family-extras.js)
        websocket_api.async_register_command(hass, send_version)

        @websocket_api.websocket_command({"type": "family_sync/display"})
        @callback
        def subscribe_display(_hass, connection, msg) -> None:
            @callback
            def show(view: str | None) -> None:
                connection.send_message(websocket_api.event_message(msg["id"], {"view": view}))

            connection.subscriptions[msg["id"]] = async_dispatcher_connect(hass, SIGNAL_SHOW_DISPLAY, show)
            connection.send_result(msg["id"])

        # Tells the wall display when someone says "wake up" or "calendar" (see voice.py)
        websocket_api.async_register_command(hass, subscribe_display)

    for card in CARDS:
        url = f"{base}/{card}.js"
        frontend.add_extra_js_url(hass, url)
        entry.async_on_unload(lambda url=url: frontend.remove_extra_js_url(hass, url))

    # Opened from the notification, or with Configure on the integration's page
    await panel_custom.async_register_panel(
        hass,
        frontend_url_path="family-setup",
        webcomponent_name="family-setup-panel",
        module_url=f"{base}/family-setup.js",
        require_admin=True,
        config_panel_domain=DOMAIN,
        config={"weather": entry.data[CONF_WEATHER]},
    )
    entry.async_on_unload(lambda: frontend.async_remove_panel(hass, "family-setup"))

    # Home Assistant has no official way for an integration to add a theme, so put it in
    # the loaded list, and again whenever themes are reloaded.
    theme = await hass.async_add_executor_job(load_yaml, str(here / "theme.yaml"))

    @callback
    def add_theme(_event=None) -> None:
        themes = hass.data.get("frontend_themes")
        if isinstance(themes, dict) and not theme.keys() <= themes.keys():
            hass.data["frontend_themes"] = {**themes, **theme}
            hass.bus.async_fire(EVENT_THEMES_UPDATED)

    add_theme()
    entry.async_on_unload(hass.bus.async_listen(EVENT_THEMES_UPDATED, add_theme))


class FrameableView(HomeAssistantView):
    """GET /api/family_sync/frameable?url=… -> {"frameable": bool}

    Tells the dashboard whether a site allows being shown inside the dashboard
    (no X-Frame-Options DENY/SAMEORIGIN and no restrictive CSP frame-ancestors).
    Browsers can't read these headers cross-origin, so Home Assistant checks.
    """

    url = "/api/family_sync/frameable"
    name = "api:family_sync:frameable"
    requires_auth = True

    def __init__(self, hass: HomeAssistant) -> None:
        self.hass = hass
        self._cache: dict[str, bool] = {}

    async def get(self, request):
        target = request.query.get("url", "")
        parsed = urlparse(target)
        if parsed.scheme not in ("http", "https") or not parsed.netloc:
            return self.json({"frameable": False, "reason": "bad url"})
        key = f"{parsed.scheme}://{parsed.netloc}{parsed.path}"
        if key in self._cache:
            return self.json({"frameable": self._cache[key], "cached": True})
        try:
            session = async_get_clientsession(self.hass)
            async with session.get(target, timeout=aiohttp.ClientTimeout(total=8), allow_redirects=True) as resp:
                xfo = resp.headers.get("X-Frame-Options", "").strip().lower()
                csp = resp.headers.get("Content-Security-Policy", "").lower()
        except Exception:  # noqa: BLE001 - unreachable: let the browser try the viewer
            return self.json({"frameable": True, "reason": "unchecked"})
        blocked = xfo in ("deny", "sameorigin") or xfo.startswith("allow-from")
        m = re.search(r"frame-ancestors([^;]*)", csp)
        if m and "*" not in m.group(1):
            blocked = True
        if len(self._cache) > 500:
            self._cache.clear()
        self._cache[key] = not blocked
        return self.json({"frameable": not blocked})


class KioskModeOff(Exception):
    """ChoreOps won't add people without a login until its kiosk mode is on."""


def _choreops_names(hass: HomeAssistant) -> list[str]:
    helper = hass.states.get(CHOREOPS_HELPER)
    if not helper:
        return []
    names = []
    for eid in (helper.attributes.get("user_dashboard_helpers") or {}).values():
        st = hass.states.get(eid)
        if st and st.attributes.get("user_name"):
            names.append(st.attributes["user_name"])
    return names


async def _run_flow(hass: HomeAssistant, steps: list[dict]) -> None:
    entries = hass.config_entries.async_entries("choreops")
    if not entries:
        raise RuntimeError("ChoreOps is not installed")
    mgr = hass.config_entries.options
    result = await mgr.async_init(entries[0].entry_id)
    flow_id = result["flow_id"]
    try:
        for data in steps:
            result = await mgr.async_configure(flow_id, data)
            if result.get("errors") == {"base": ""}:
                # ChoreOps' warning that people without their own login can't tick off chores
                raise KioskModeOff
            if result.get("errors"):
                raise RuntimeError(f"ChoreOps refused: {result['errors']}")
            if result.get("type") != "form":
                return
    finally:
        try:
            mgr.async_abort(flow_id)
        except Exception:  # noqa: BLE001 - flow may already be finished
            pass


async def _sync(hass: HomeAssistant) -> None:
    if not hass.states.get(FAMILY) or not hass.config_entries.async_entries("choreops"):
        return
    resp = await hass.services.async_call(
        "todo", "get_items", {"entity_id": FAMILY}, blocking=True, return_response=True
    )
    items = (resp or {}).get(FAMILY, {}).get("items", [])
    work = []
    for it in items:
        m = RE_STATE.search(it.get("description") or "")
        if m and m.group(1).lower() in ("pending", "remove"):
            work.append((it, m.group(1).lower()))
    if not work:
        return

    existing = {n.lower(): n for n in _choreops_names(hass)}
    for it, action in work:
        name = (it.get("summary") or "").strip()
        if not name:
            continue
        desc = it.get("description") or ""
        if action == "pending":
            if name.lower() not in existing:
                await _run_flow(hass, [
                    {"menu_selection": "manage_user"},
                    {"manage_action": "add"},
                    {
                        "section_identity_profile": {"name": name},
                        "section_system_usage": {
                            "can_be_assigned": True,
                            "enable_chore_workflow": True,
                            "enable_gamification": False,
                        },
                        "section_admin_approval": {},
                    },
                ])
                existing[name.lower()] = name
                _LOGGER.info("Added %s to ChoreOps", name)
            color = RE_COLOR.search(desc)
            also = re.search(r"^\s*also:\s*(.+?)\s*$", desc, re.I | re.M)
            new_desc = "\n".join(x for x in [f"Color: {color.group(1)}" if color else None, "ChoreOps: yes",
                                              f"Also: {also.group(1)}" if also else None] if x)
            await hass.services.async_call(
                "todo", "update_item", {"entity_id": FAMILY, "item": it["uid"], "description": new_desc}, blocking=True
            )
        else:  # remove
            actual = existing.get(name.lower())
            if actual:
                await _run_flow(hass, [
                    {"menu_selection": "manage_user"},
                    {"manage_action": "delete"},
                    {"entity_name": actual},
                    {},
                ])
                existing.pop(name.lower(), None)
                _LOGGER.info("Removed %s from ChoreOps", name)
            await hass.services.async_call(
                "todo", "remove_item", {"entity_id": FAMILY, "item": [it["uid"]]}, blocking=True
            )

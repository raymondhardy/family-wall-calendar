"""Family sync: keeps ChoreOps people in step with the People tab (todo.family).

The People card marks a person "ChoreOps: pending" (add) or "ChoreOps: remove".
This integration finishes that inside Home Assistant by running ChoreOps' own
settings flow, so it works from any device (including non-admin users) without
storing an access token.

Runs when the family list changes, every 15 minutes as a safety net, and on the
family_sync.sync_choreops service (the People card calls it right after a change).
"""
from __future__ import annotations

import asyncio
import logging
import re
from datetime import timedelta

from urllib.parse import urlparse

import aiohttp
from homeassistant.components.http import HomeAssistantView
from homeassistant.const import EVENT_HOMEASSISTANT_STARTED
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.core import HomeAssistant, ServiceCall
from homeassistant.helpers.event import async_track_state_change_event, async_track_time_interval
from homeassistant.helpers.typing import ConfigType

DOMAIN = "family_sync"
FAMILY = "todo.family"
CHOREOPS_HELPER = "sensor.system_choreops_dashboard_helper"
_LOGGER = logging.getLogger(__name__)

RE_STATE = re.compile(r"^\s*choreops:\s*([a-z]+)\s*$", re.I | re.M)
RE_COLOR = re.compile(r"^\s*color:\s*(#[0-9a-f]{6})\s*$", re.I | re.M)


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    lock = asyncio.Lock()

    async def sync(*_args) -> None:
        if lock.locked():
            return
        async with lock:
            try:
                await _sync(hass)
            except Exception:  # noqa: BLE001 - keep the timer alive
                _LOGGER.exception("ChoreOps sync failed")

    async def handle_service(call: ServiceCall) -> None:
        await sync()

    hass.services.async_register(DOMAIN, "sync_choreops", handle_service)
    hass.http.register_view(FrameableView(hass))
    # Safety net only; changes are handled immediately via the service call / list change.
    async_track_time_interval(hass, sync, timedelta(minutes=15))
    async_track_state_change_event(hass, [FAMILY], sync)
    hass.bus.async_listen_once(EVENT_HOMEASSISTANT_STARTED, sync)
    return True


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
            new_desc = "\n".join(x for x in [f"Color: {color.group(1)}" if color else None, "ChoreOps: yes"] if x)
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

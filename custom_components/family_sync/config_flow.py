"""Add the family dashboard from Settings > Devices & services."""
from __future__ import annotations

import voluptuous as vol
from homeassistant.config_entries import ConfigFlow
from homeassistant.helpers import selector

from .const import CONF_WEATHER, DOMAIN


class FamilyConfigFlow(ConfigFlow, domain=DOMAIN):
    VERSION = 1

    async def async_step_user(self, user_input=None):
        if user_input is not None:
            return self.async_create_entry(title="Family Wall Calendar", data=user_input)
        weather = self.hass.states.async_entity_ids("weather")
        key = vol.Required(CONF_WEATHER, default=weather[0]) if weather else vol.Required(CONF_WEATHER)
        schema = vol.Schema({key: selector.EntitySelector(selector.EntitySelectorConfig(domain="weather"))})
        return self.async_show_form(step_id="user", data_schema=schema)

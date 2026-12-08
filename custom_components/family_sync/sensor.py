"""Sensors for the Weather tab."""
from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from datetime import timedelta
import logging

import aiohttp
from homeassistant.components.sensor import SensorDeviceClass, SensorEntity, SensorStateClass
from homeassistant.const import PERCENTAGE, UnitOfSpeed, UnitOfTemperature
from homeassistant.core import callback
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.event import async_track_state_change_event
from homeassistant.helpers.update_coordinator import CoordinatorEntity, DataUpdateCoordinator, UpdateFailed
from homeassistant.util import dt as dt_util
from homeassistant.util.unit_conversion import SpeedConverter, TemperatureConverter

from .const import CONF_WEATHER

_LOGGER = logging.getLogger(__name__)
HEADERS = {"User-Agent": "home-assistant-family-dashboard"}
COMPASS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"]
F = UnitOfTemperature.FAHRENHEIT


def is_number(value) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def feels_like(a) -> float | None:
    """US National Weather Service wind chill / heat index."""
    if not is_number(a.get("temperature")):
        return None
    unit = a.get("temperature_unit", F)
    t = TemperatureConverter.convert(a["temperature"], unit, F)
    wind = a.get("wind_speed")
    v = SpeedConverter.convert(wind, a.get("wind_speed_unit", UnitOfSpeed.MILES_PER_HOUR), UnitOfSpeed.MILES_PER_HOUR) if is_number(wind) else 0
    rh = a.get("humidity")
    if t <= 50 and v > 3:
        t = 35.74 + 0.6215 * t - 35.75 * v**0.16 + 0.4275 * t * v**0.16
    elif t >= 80 and is_number(rh):
        t = (
            -42.379 + 2.04901523 * t + 10.14333127 * rh - 0.22475541 * t * rh
            - 0.00683783 * t * t - 0.05481717 * rh * rh + 0.00122874 * t * t * rh
            + 0.00085282 * t * rh * rh - 0.00000199 * t * t * rh * rh
        )
    return TemperatureConverter.convert(t, F, unit)


def attribute(name: str) -> Callable:
    return lambda a: a.get(name)


@dataclass(frozen=True)
class Reading:
    key: str
    name: str
    value: Callable
    unit: str | None = None  # a fixed unit...
    unit_attribute: str | None = None  # ...or the weather entity's own
    device_class: SensorDeviceClass | None = None
    icon: str | None = None
    digits: int = 0


TEMPERATURE = {"unit_attribute": "temperature_unit", "device_class": SensorDeviceClass.TEMPERATURE}
READINGS = (
    Reading("outdoor_temperature", "Outdoor temperature", attribute("temperature"), **TEMPERATURE),
    Reading("feels_like", "Feels like", feels_like, icon="mdi:thermometer-lines", **TEMPERATURE),
    Reading("dew_point", "Dew point", attribute("dew_point"), icon="mdi:water-thermometer-outline", **TEMPERATURE),
    Reading("wind", "Wind", attribute("wind_speed"), unit_attribute="wind_speed_unit", device_class=SensorDeviceClass.WIND_SPEED, icon="mdi:weather-windy"),
    Reading("outdoor_humidity", "Outdoor humidity", attribute("humidity"), unit=PERCENTAGE, device_class=SensorDeviceClass.HUMIDITY),
    Reading("barometric_pressure", "Barometric pressure", attribute("pressure"), unit_attribute="pressure_unit", device_class=SensorDeviceClass.ATMOSPHERIC_PRESSURE, digits=2),
    Reading("uv_index", "UV index", attribute("uv_index"), icon="mdi:sun-wireless-outline"),
    Reading("cloud_cover", "Cloud cover", attribute("cloud_coverage"), unit=PERCENTAGE, icon="mdi:weather-cloudy"),
)


async def async_setup_entry(hass, entry, async_add_entities) -> None:
    entities: list[SensorEntity] = [WeatherReading(entry.data[CONF_WEATHER], r) for r in READINGS]
    entities += [
        SunTime("sunrise", "Sunrise", "next_rising", "mdi:weather-sunset-up"),
        SunTime("sunset", "Sunset", "next_setting", "mdi:weather-sunset-down"),
    ]
    if hass.config.country == "US":
        entities += [
            # National Hurricane Center: Atlantic and Eastern Pacific
            Feed(Poller(hass, entry, "storms", lambda: "https://www.nhc.noaa.gov/CurrentStorms.json", 30, "activeStorms"),
                 "active_tropical_storms", "Active tropical storms", "mdi:weather-hurricane"),
            # National Weather Service: alerts near the home location (rounded to about a mile)
            Feed(Poller(hass, entry, "alerts", lambda: f"https://api.weather.gov/alerts/active?point={round(hass.config.latitude, 2)},{round(hass.config.longitude, 2)}", 5, "features"),
                 "weather_alerts", "Weather alerts", "mdi:alert-octagon-outline"),
        ]
        for feed in entities[-2:]:
            entry.async_create_background_task(hass, feed.coordinator.async_refresh(), f"family_sync {feed.coordinator.name}")
    async_add_entities(entities)


class FamilySensor(SensorEntity):
    _attr_should_poll = False

    def _identify(self, key: str, name: str, icon: str | None) -> None:
        # The dashboard refers to these entity ids
        self.entity_id = f"sensor.{key}"
        self._attr_unique_id = f"family_{key}"
        self._attr_name = name
        self._attr_icon = icon


class Follower(FamilySensor):
    """Follows the attributes of another entity."""

    _source: str

    async def async_added_to_hass(self) -> None:
        @callback
        def changed(_event) -> None:
            self._read()
            self.async_write_ha_state()

        self.async_on_remove(async_track_state_change_event(self.hass, [self._source], changed))
        self._read()

    def _read(self) -> None:
        state = self.hass.states.get(self._source)
        self._update(state.attributes if state else {})


class WeatherReading(Follower):
    _attr_state_class = SensorStateClass.MEASUREMENT

    def __init__(self, source: str, reading: Reading) -> None:
        self._source = source
        self._reading = reading
        self._identify(reading.key, reading.name, reading.icon)
        self._attr_device_class = reading.device_class
        self._attr_native_unit_of_measurement = reading.unit
        self._attr_suggested_display_precision = reading.digits

    def _update(self, a) -> None:
        value = self._reading.value(a)
        unit = a.get(self._reading.unit_attribute) if self._reading.unit_attribute else self._reading.unit
        self._attr_available = is_number(value) and (unit is not None or self._reading.unit_attribute is None)
        if not self._attr_available:
            return
        self._attr_native_unit_of_measurement = unit
        self._attr_native_value = round(value, self._reading.digits or None)
        if self._reading.key == "wind":
            b = a.get("wind_bearing")
            self._attr_extra_state_attributes = {
                "direction": f"from {COMPASS[int((b + 22.5) // 45) % 8]}" if is_number(b) else "calm"
            }


class SunTime(Follower):
    _source = "sun.sun"
    _attr_device_class = SensorDeviceClass.TIMESTAMP

    def __init__(self, key: str, name: str, source_attribute: str, icon: str) -> None:
        self._identify(key, name, icon)
        self._key = source_attribute

    def _update(self, a) -> None:
        self._attr_native_value = dt_util.parse_datetime(str(a.get(self._key)))


class Poller(DataUpdateCoordinator):
    """Fetches a public JSON feed and keeps one list from it."""

    def __init__(self, hass, entry, name: str, url: Callable[[], str], minutes: int, key: str) -> None:
        super().__init__(hass, _LOGGER, config_entry=entry, name=name, update_interval=timedelta(minutes=minutes))
        self._url = url
        self.key = key

    async def _async_update_data(self) -> list:
        try:
            async with async_get_clientsession(self.hass).get(
                self._url(), headers=HEADERS, timeout=aiohttp.ClientTimeout(total=20)
            ) as resp:
                resp.raise_for_status()
                return (await resp.json(content_type=None))[self.key]
        except (aiohttp.ClientError, TimeoutError, ValueError, KeyError) as err:
            raise UpdateFailed(f"{self.name}: {err}") from err


class Feed(CoordinatorEntity, FamilySensor):
    # Large lists: show them, but keep them out of the history database
    _unrecorded_attributes = frozenset({"activeStorms", "features"})

    def __init__(self, coordinator: Poller, key: str, name: str, icon: str) -> None:
        super().__init__(coordinator)
        self._identify(key, name, icon)

    @property
    def available(self) -> bool:
        return super().available and self.coordinator.data is not None

    @property
    def native_value(self) -> int:
        return len(self.coordinator.data)

    @property
    def extra_state_attributes(self) -> dict:
        return {self.coordinator.key: self.coordinator.data}

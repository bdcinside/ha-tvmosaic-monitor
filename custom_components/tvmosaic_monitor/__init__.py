"""TV Mosaic Monitor."""
from __future__ import annotations

import logging
from dataclasses import replace
from datetime import timedelta

from homeassistant.config_entries import ConfigEntry
from homeassistant.const import CONF_HOST, CONF_PORT, CONF_USERNAME, CONF_PASSWORD, Platform
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ConfigEntryAuthFailed
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator, UpdateFailed
from homeassistant.helpers.storage import Store

from .api import APIError, AuthError, TVMosaicClient
from .const import DOMAIN, UPDATE_INTERVAL
from .management import async_setup_management
from .guide import GuideManager
from .frontend import async_register_card

_LOGGER = logging.getLogger(__name__)
PLATFORMS = [Platform.SENSOR, Platform.BUTTON]


class TVMosaicCoordinator(DataUpdateCoordinator):
    def __init__(self, hass, entry, client):
        super().__init__(
            hass, _LOGGER, config_entry=entry, name=DOMAIN,
            update_interval=timedelta(seconds=UPDATE_INTERVAL),
        )
        self.client = client
        self.guide = GuideManager(client)
        self._epg_store = Store(hass, 1, f"{DOMAIN}.{entry.entry_id}.epg")
        self._stored_epg = None

    async def async_restore_epg(self):
        self.client.epg.restore(await self._epg_store.async_load())
        self._stored_epg = self.client.epg.stored()

    def _save_epg_state(self):
        data = self.client.epg.stored()
        if data != self._stored_epg:
            self._stored_epg = data
            self._epg_store.async_delay_save(self.client.epg.stored, 1)

    def publish_epg_feedback(self):
        self._save_epg_state()
        if self.data is not None:
            self.async_set_updated_data(replace(self.data, epg=self.client.epg.feedback()))

    async def _async_update_data(self):
        try:
            snapshot = await self.client.snapshot()
            self._save_epg_state()
            return replace(snapshot, epg=self.client.epg.feedback())
        except AuthError as exc:
            raise ConfigEntryAuthFailed(str(exc)) from exc
        except APIError as exc:
            raise UpdateFailed(str(exc)) from exc


async def async_setup(hass: HomeAssistant, config: dict) -> bool:
    await async_setup_management(hass)
    await async_register_card(hass)
    return True


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    data = entry.data
    client = TVMosaicClient(
        async_get_clientsession(hass), data[CONF_HOST], data[CONF_PORT],
        data.get(CONF_USERNAME, ""), data.get(CONF_PASSWORD, ""),
    )
    coordinator = TVMosaicCoordinator(hass, entry, client)
    await coordinator.async_restore_epg()
    await coordinator.async_config_entry_first_refresh()
    entry.runtime_data = coordinator
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    return True


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    store = hass.data.get(DOMAIN, {}).get("playback")
    caster = hass.data.get(DOMAIN, {}).get("cast")
    if caster:
        await caster.close_entry(entry.entry_id)
    if store:
        await store.close_entry(entry.entry_id)
    return await hass.config_entries.async_unload_platforms(entry, PLATFORMS)

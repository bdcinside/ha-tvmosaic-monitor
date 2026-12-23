"""Explicit EPG refresh button."""
from __future__ import annotations

import asyncio

from homeassistant.components.button import ButtonEntity
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.device_registry import DeviceInfo
from homeassistant.helpers.update_coordinator import CoordinatorEntity

from .api import APIError
from .const import DOMAIN


async def async_setup_entry(hass, entry, async_add_entities):
    async_add_entities([EPGRefreshButton(entry.runtime_data, entry.unique_id or entry.entry_id)])


class EPGRefreshButton(CoordinatorEntity, ButtonEntity):
    _attr_has_entity_name = True
    _attr_name = "Refresh EPG"
    _attr_translation_key = "refresh_epg"
    _attr_icon = "mdi:television-guide"

    def __init__(self, coordinator, identity):
        super().__init__(coordinator)
        server_id = f"{identity}:server"
        self._attr_unique_id = f"{server_id}:refresh_epg"
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, server_id)},
            name="TV Mosaic",
            manufacturer="DVBLogic",
            model="TV Mosaic CE",
        )
        self._press_lock = asyncio.Lock()

    async def async_press(self):
        if self._press_lock.locked():
            raise HomeAssistantError("EPG refresh is already being requested")
        async with self._press_lock:
            try:
                await self.coordinator.client.refresh_epg(self.coordinator.publish_epg_feedback)
            except APIError as exc:
                raise HomeAssistantError(f"TV Mosaic EPG refresh failed: {exc}") from exc
        # The server may continue EPG scanning after accepting this command.
        # Subsequent recording polls pick up any changes.
        await self.coordinator.async_request_refresh()

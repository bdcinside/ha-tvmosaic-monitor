"""Read-only server and tuner sensors."""
from __future__ import annotations

from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from typing import Callable

from homeassistant.components.sensor import SensorDeviceClass, SensorEntity, SensorEntityDescription, SensorStateClass
from homeassistant.core import callback
from homeassistant.helpers.device_registry import DeviceInfo
from homeassistant.helpers.update_coordinator import CoordinatorEntity

from .api import RECORDINGS_HORIZON_DAYS
from .const import DOMAIN


@dataclass(frozen=True, kw_only=True)
class Description(SensorEntityDescription):
    value: Callable
    attributes: Callable | None = None


def measurement(key, name, value, unit=None, icon=None, **kwargs):
    return Description(
        key=key, translation_key=key, name=name, value=value,
        native_unit_of_measurement=unit, icon=icon,
        state_class=SensorStateClass.MEASUREMENT, **kwargs,
    )


def count_channels(snapshot):
    if any(t.status == "streaming" and t.channels is None for t in snapshot.tuners):
        return None
    if any(t.status == "unknown" for t in snapshot.tuners):
        return None
    return sum(len(t.channels or ()) for t in snapshot.tuners)


def recording_attributes(snapshot):
    if snapshot.recordings is None:
        return None
    return {"recordings": [{k: v for k, v in asdict(r).items() if k != "details"} for r in snapshot.recordings], "days": RECORDINGS_HORIZON_DAYS}

EPG_STATUS_OPTIONS = [
    "not_observed", "requesting", "awaiting_scan", "scanning", "scan_finished",
    "scan_ended_unconfirmed", "completion_unconfirmed", "request_failed",
]
EPG_REQUEST_OPTIONS = ["not_requested", "requesting", "accepted", "failed", "unconfirmed"]


def timestamp_sensor(key, name, field):
    return Description(
        key=key, translation_key=key, name=name, device_class=SensorDeviceClass.TIMESTAMP,
        value=lambda s: datetime.fromtimestamp(value, timezone.utc) if (value := getattr(s.epg, field)) is not None else None,
    )


def epg_attributes(snapshot):
    names = {t.id: t.name for t in snapshot.tuners}
    return {"scanning_tuners": [names.get(i, i) for i in snapshot.epg.active_tuners]}


SERVER = (
    Description(key="version", translation_key="version", name="Version", value=lambda s: s.version),
    Description(key="epg_status", translation_key="epg_status", name="EPG status",
                device_class=SensorDeviceClass.ENUM, options=EPG_STATUS_OPTIONS,
                icon="mdi:television-guide", value=lambda s: s.epg.status, attributes=epg_attributes),
    Description(key="epg_request_result", translation_key="epg_request_result", name="EPG request result",
                device_class=SensorDeviceClass.ENUM, options=EPG_REQUEST_OPTIONS,
                icon="mdi:check-circle-outline", value=lambda s: s.epg.request_result),
    timestamp_sensor("epg_last_requested", "EPG last requested", "last_requested"),
    timestamp_sensor("epg_last_accepted", "EPG last accepted", "last_accepted"),
    timestamp_sensor("epg_last_started", "EPG last scan start", "last_started"),
    timestamp_sensor("epg_last_ended", "EPG last scan end", "last_ended"),
    timestamp_sensor("epg_last_finished", "EPG last confirmed scan finish", "last_finished"),
    measurement("epg_scanning_tuners", "EPG scanning tuners", lambda s: len(s.epg.active_tuners)),
    # Keep the original key/unique ID for existing dashboards after extending the window.
    Description(key="recordings_14d", translation_key="recordings_14d",
                name="Upcoming recordings 4 weeks", icon="mdi:calendar-clock",
                value=lambda s: None if s.recordings is None else len(s.recordings),
                attributes=recording_attributes),
    measurement("detected", "Detected tuners", lambda s: len(s.tuners), icon="mdi:satellite-variant"),
    measurement("configured", "Configured tuners", lambda s: sum(t.state == "active" for t in s.tuners)),
    measurement("streaming", "Streaming tuners", lambda s: sum(t.status == "streaming" for t in s.tuners)),
    measurement("channel_count", "Active channels", count_channels),
    measurement("disk_free", "Recording disk free", lambda s: None if s.avail_space is None else round(s.avail_space / 1048576, 2), "GiB", "mdi:harddisk"),
    measurement("disk_total", "Recording disk total", lambda s: None if s.total_space is None else round(s.total_space / 1048576, 2), "GiB", "mdi:harddisk"),
)


def channel_attributes(t):
    return {"channels": [asdict(c) for c in t.channels]} if t.channels is not None else None


TUNER = (
    Description(key="state", translation_key="state", name="Device state", value=lambda t: t.state),
    Description(key="status", translation_key="status", name="Activity", value=lambda t: t.status),
    Description(key="channels", translation_key="channels", name="Active channels",
                value=lambda t: len(t.channels) if t.channels is not None else None,
                attributes=channel_attributes),
    measurement("strength", "Signal strength", lambda t: t.aggregate("strength", "min"), "%", "mdi:signal"),
    measurement("quality", "Signal quality", lambda t: t.aggregate("quality", "min"), "%", "mdi:signal"),
    measurement("bitrate", "Bitrate", lambda t: t.aggregate("bitrate"), "kbit/s"),
    measurement("consumers", "Consumers", lambda t: t.aggregate("consumers")),
    Description(key="packets", translation_key="packets", name="Packets", value=lambda t: t.aggregate("packets")),
    Description(key="errors", translation_key="errors", name="Packet errors", value=lambda t: t.aggregate("errors")),
    Description(key="dscnt", translation_key="dscnt", name="Discontinuities", value=lambda t: t.aggregate("dscnt")),
    Description(key="lock", translation_key="lock", name="Signal lock",
                value=lambda t: {0: "unlocked", 1: "locked"}.get(t.aggregate("lock", "min"))),
)


async def async_setup_entry(hass, entry, async_add_entities):
    coordinator = entry.runtime_data
    identity = entry.unique_id or entry.entry_id
    async_add_entities([MonitorSensor(coordinator, identity, d) for d in SERVER])
    seen = set()

    @callback
    def add_tuners():
        new = []
        for tuner in coordinator.data.tuners:
            if tuner.id not in seen:
                seen.add(tuner.id)
                new.extend(MonitorSensor(coordinator, identity, d, tuner) for d in TUNER)
        if new:
            async_add_entities(new)

    add_tuners()
    entry.async_on_unload(coordinator.async_add_listener(add_tuners))


class MonitorSensor(CoordinatorEntity, SensorEntity):
    _attr_has_entity_name = True
    _unrecorded_attributes = frozenset({"recordings"})

    def __init__(self, coordinator, identity, description, tuner=None):
        super().__init__(coordinator)
        self.entity_description = description
        self.tuner_id = tuner.id if tuner else None
        server_id = f"{identity}:server"
        device_id = f"{identity}:tuner:{tuner.id}" if tuner else server_id
        self._attr_unique_id = f"{device_id}:{description.key}"
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, device_id)},
            name=tuner.name if tuner else "TV Mosaic",
            manufacturer="DVBLogic" if tuner is None else None,
            model="TV Mosaic CE" if tuner is None else None,
            via_device=(DOMAIN, server_id) if tuner else None,
            sw_version=coordinator.data.version if tuner is None else None,
        )

    @property
    def target(self):
        data = self.coordinator.data
        if data is None or self.tuner_id is None:
            return data
        return next((t for t in data.tuners if t.id == self.tuner_id), None)

    @property
    def available(self):
        return super().available and self.target is not None

    @property
    def native_value(self):
        target = self.target
        return None if target is None else self.entity_description.value(target)

    @property
    def extra_state_attributes(self):
        target = self.target
        attrs = self.entity_description.attributes
        return attrs(target) if attrs and target is not None else None

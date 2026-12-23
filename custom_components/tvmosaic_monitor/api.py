"""TV Mosaic monitoring XML API and explicit EPG refresh."""
from __future__ import annotations

import asyncio
from dataclasses import dataclass
import time
from xml.etree import ElementTree as ET

import aiohttp
from yarl import URL

NS = "http://www.dvblogic.com"
MAX_RESPONSE = 2 * 1024 * 1024
COMMANDS = {
    "get_server_info": "server_info",
    "get_devices": "devices",
    "get_device_status": "device_status",
    "get_recording_settings": "recording_settings",
    "get_recordings": "recordings",
    "get_schedules": "schedules",
    "get_channels": "channels",
    "force_epg_update": None,  # status-only reply
}
REQUEST_ROOTS = {
    "get_schedules": "schedules_request",
    "force_epg_update": "force_epg_update",
}
RECORDINGS_REFRESH_SECONDS = 300
RECORDINGS_HORIZON_DAYS = 28
RECORDINGS_HORIZON_SECONDS = RECORDINGS_HORIZON_DAYS * 24 * 60 * 60


class APIError(Exception):
    """Server or protocol error."""


class AuthError(APIError):
    """Authentication required or rejected."""


def parse_xml(raw: str) -> ET.Element:
    if "<!DOCTYPE" in raw.upper() or "<!ENTITY" in raw.upper():
        raise APIError("Unsupported XML declaration")
    try:
        root = ET.fromstring(raw)
    except ET.ParseError as exc:
        raise APIError("Invalid XML response") from exc
    for node in root.iter():
        node.tag = node.tag.rsplit("}", 1)[-1]
    return root


def parse_response(raw: str, expected: str | None) -> ET.Element:
    root = parse_xml(raw)
    if root.tag != "response":
        raise APIError("Unexpected response envelope")
    code = (root.findtext("status_code") or "").strip()
    if code == "2002":
        raise AuthError("Not authorized")
    if code != "0":
        raise APIError(f"TV Mosaic status code {code!r}")
    if expected is None:
        return root  # Command successful; no result payload required.
    result = root.find("xml_result")
    if result is None:
        raise APIError("Missing XML result")
    if len(result):
        payload = result[0]
    elif result.text and result.text.strip():
        payload = parse_xml(result.text.strip())
    else:
        raise APIError("Empty XML result")
    if payload.tag != expected:
        raise APIError(f"Unexpected result type {payload.tag!r}")
    return payload


def number(value: str | None) -> int | None:
    try:
        return int(value) if value is not None else None
    except ValueError:
        return None


@dataclass(frozen=True)
class Channel:
    id: str
    name: str
    lock: int | None
    strength: int | None
    quality: int | None
    consumers: int | None
    bitrate: int | None
    packets: int | None
    errors: int | None
    dscnt: int | None


@dataclass(frozen=True)
class Tuner:
    id: str
    name: str
    state: str
    status: str
    channels: tuple[Channel, ...] | None = None

    def aggregate(self, key: str, mode: str = "sum") -> int | None:
        if not self.channels:
            return None
        values = [getattr(channel, key) for channel in self.channels]
        if any(value is None for value in values):
            return None
        return min(values) if mode == "min" else sum(values)


@dataclass(frozen=True)
class Recording:
    id: str
    title: str
    channel: str
    start: int
    end: int
    post_roll_seconds: int | None
    recording_end: int | None
    margin_source: str


@dataclass(frozen=True)
class Snapshot:
    version: str | None
    install_id: str | None
    tuners: tuple[Tuner, ...]
    total_space: int | None
    avail_space: int | None
    recordings: tuple[Recording, ...] | None = None


def parse_tuners(root: ET.Element) -> tuple[Tuner, ...]:
    entries = {}
    for device in root.findall("device"):
        device_id = device.findtext("id") or device.get("id")
        if not device_id:
            continue
        entries[device_id] = Tuner(
            device_id,
            device.findtext("name") or device_id,
            device.findtext("state") or "unknown",
            device.findtext("status") or "unknown",
        )
    return tuple(entries.values())


def parse_detail(root: ET.Element, tuner: Tuner) -> Tuner:
    status = root.findtext("status") or tuner.status
    streaming = root.find("streaming")
    if streaming is None:
        channels = None if status == "streaming" else ()
    else:
        channels = tuple(
            Channel(
                item.get("id", ""), item.get("name", ""),
                *(number(item.get(key)) for key in
                  ("lock", "strength", "quality", "consumers", "bitrate",
                   "packets", "errors", "dscnt")),
            )
            for item in streaming.findall("channel")
        )
    return Tuner(tuner.id, tuner.name, tuner.state, status, channels)


def parse_recordings(
    recordings: ET.Element,
    schedules: ET.Element | None,
    channels: ET.Element | None,
    settings: ET.Element | None,
) -> tuple[Recording, ...]:
    """Resolve the timer program's nominal end and the rule-specific margin."""
    rules = {
        rule.findtext("schedule_id"): rule
        for rule in schedules.findall("schedule")
        if rule.findtext("schedule_id")
    } if schedules is not None else {}
    names = {}
    if channels is not None:
        for channel in channels.findall("channel"):
            name = channel.findtext("channel_name")
            if name:
                for key in ("channel_id", "channel_dvblink_id"):
                    if channel_id := channel.findtext(key):
                        names[channel_id] = name
    default = number(settings.findtext("after_margin")) if settings is not None else None
    parsed = {}
    for item in recordings.findall("recording"):
        rule = rules.get(item.findtext("schedule_id"))
        # Explicitly disabled rules are not upcoming recordings. The timer's
        # is_active flag refers to timer activity; do not filter future timers by it.
        if rule is not None and (rule.findtext("active") or "").strip().lower() in ("false", "0"):
            continue
        program = item.find("program")
        if program is None:
            raise APIError("Recording timer missing program information")
        start = number(program.findtext("start_time"))
        duration = number(program.findtext("duration"))
        if start is None or duration is None or start <= 0 or duration < 0:
            raise APIError("Recording timer has invalid start or duration")
        title = program.findtext("name")
        if not title and rule is not None:
            title = rule.findtext("manual/title")
        channel_id = item.findtext("channel_id") or ""
        margin, source = None, "unknown"
        if rule is not None:
            override = number(rule.findtext("margine_after"))
            if override is None:
                override = number(rule.findtext("margin_after"))
            if override is not None and override >= 0:
                margin, source = override, "schedule"
            elif (override is None or override == -1) and default is not None and default >= 0:
                margin, source = default, "default"
        elif not item.findtext("schedule_id") and default is not None and default >= 0:
            margin, source = default, "default"
        end = start + duration
        recording_id = item.findtext("recording_id") or f"{channel_id}:{start}:{title}"
        parsed[recording_id] = Recording(
            recording_id, title or "Unknown title",
            names.get(channel_id) or channel_id or "Unknown channel",
            start, end, margin, end + margin if margin is not None else None, source,
        )
    return tuple(sorted(parsed.values(), key=lambda r: (r.start, r.id)))


def upcoming_recordings(recordings: tuple[Recording, ...] | None, now: float) -> tuple[Recording, ...] | None:
    if recordings is None:
        return None
    return tuple(r for r in recordings if now <= r.start < now + RECORDINGS_HORIZON_SECONDS)


class TVMosaicClient:
    def __init__(self, session, host: str, port: int = 9270,
                 username: str = "", password: str = ""):
        self.session = session
        self.url = URL.build(scheme="http", host=host, port=port, path="/mobile/")
        self.auth = aiohttp.BasicAuth(username, password) if username else None
        self._recordings: tuple[Recording, ...] | None = None
        self._recordings_poll_at: float | None = None

    async def request(self, command: str, **fields: str) -> ET.Element:
        if command not in COMMANDS:
            raise APIError("Command not allowed")
        expected = COMMANDS[command]
        root = ET.Element(REQUEST_ROOTS.get(command, expected), xmlns=NS)
        for key, value in fields.items():
            ET.SubElement(root, key).text = value
        params = {
            "command": command,
            "xml_param": ET.tostring(root, encoding="unicode"),
        }
        try:
            async with self.session.post(
                self.url, data=params, auth=self.auth,
                timeout=aiohttp.ClientTimeout(total=20 if command == "force_epg_update" else 8), allow_redirects=False,
            ) as response:
                if response.status in (401, 403):
                    raise AuthError("HTTP authentication failed")
                if response.status != 200:
                    raise APIError(f"HTTP status {response.status}")
                chunks = bytearray()
                async for chunk in response.content.iter_chunked(65536):
                    chunks.extend(chunk)
                    if len(chunks) > MAX_RESPONSE:
                        raise APIError("XML response too large")
                return parse_response(chunks.decode("utf-8-sig"), expected)
        except (aiohttp.ClientError, asyncio.TimeoutError, UnicodeError) as exc:
            raise APIError("Connection or response failed") from exc

    async def refresh_epg(self) -> None:
        """Only called on an explicit button press, never by polling."""
        await self.request("force_epg_update")
        self._recordings_poll_at = None

    async def _optional_request(self, command: str) -> ET.Element | None:
        try:
            return await self.request(command)
        except AuthError:
            raise
        except APIError:
            return None

    async def _refresh_recordings(self, storage: ET.Element | None) -> None:
        # Keep the 30-second tuner poll independent of expensive timer queries.
        now = time.monotonic()
        if self._recordings_poll_at is not None and now - self._recordings_poll_at < RECORDINGS_REFRESH_SECONDS:
            return
        try:
            timers, schedules, channels = await asyncio.gather(
                self._optional_request("get_recordings"),
                self._optional_request("get_schedules"),
                self._optional_request("get_channels"),
            )
            self._recordings = (
                parse_recordings(timers, schedules, channels, storage)
                if timers is not None else None
            )
        except AuthError:
            raise
        except APIError:
            self._recordings = None
        self._recordings_poll_at = now

    async def snapshot(self) -> Snapshot:
        server, devices = await asyncio.gather(
            self.request("get_server_info"), self.request("get_devices")
        )
        tuners = parse_tuners(devices)

        async def detail(tuner: Tuner) -> Tuner:
            try:
                result = await self.request("get_device_status", device=tuner.id)
                return parse_detail(result, tuner)
            except AuthError:
                raise
            except APIError:
                return tuner  # State still known; detail sensors stay unknown.

        async def disk():
            try:
                return await self.request("get_recording_settings")
            except AuthError:
                raise
            except APIError:
                return None

        # Limit fan-out; sequential device requests also avoid overloading older servers.
        detailed = []
        for tuner in tuners:
            detailed.append(await detail(tuner))
        storage = await disk()
        await self._refresh_recordings(storage)
        return Snapshot(
            server.findtext("version"),
            server.findtext("install_id"),
            tuple(detailed),
            number(storage.findtext("total_space")) if storage is not None else None,
            number(storage.findtext("avail_space")) if storage is not None else None,
            upcoming_recordings(self._recordings, time.time()),
        )

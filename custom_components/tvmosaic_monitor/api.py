"""Read-only TV Mosaic XML API with namespace-independent parsing."""
from __future__ import annotations

import asyncio
from dataclasses import dataclass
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
}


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


def parse_response(raw: str, expected: str) -> ET.Element:
    root = parse_xml(raw)
    if root.tag != "response":
        raise APIError("Unexpected response envelope")
    code = root.findtext("status_code")
    if code == "2002":
        raise AuthError("Not authorized")
    if code != "0":
        raise APIError(f"TV Mosaic status code {code!r}")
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
class Snapshot:
    version: str | None
    install_id: str | None
    tuners: tuple[Tuner, ...]
    total_space: int | None
    avail_space: int | None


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


class TVMosaicClient:
    def __init__(self, session, host: str, port: int = 9270,
                 username: str = "", password: str = ""):
        self.session = session
        self.url = URL.build(scheme="http", host=host, port=port, path="/mobile/")
        self.auth = aiohttp.BasicAuth(username, password) if username else None

    async def request(self, command: str, **fields: str) -> ET.Element:
        if command not in COMMANDS:
            raise APIError("Command not allowed")
        expected = COMMANDS[command]
        root = ET.Element(expected, xmlns=NS)
        for key, value in fields.items():
            ET.SubElement(root, key).text = value
        params = {
            "command": command,
            "xml_param": ET.tostring(root, encoding="unicode"),
        }
        try:
            async with self.session.post(
                self.url, data=params, auth=self.auth,
                timeout=aiohttp.ClientTimeout(total=8), allow_redirects=False,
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
        return Snapshot(
            server.findtext("version"),
            server.findtext("install_id"),
            tuple(detailed),
            number(storage.findtext("total_space")) if storage is not None else None,
            number(storage.findtext("avail_space")) if storage is not None else None,
        )

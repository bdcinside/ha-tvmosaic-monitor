"""Scoped playback sessions, no arbitrary URL proxy or recording mutations."""
from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
import logging
import re
import secrets
import time
from xml.etree import ElementTree as ET

import aiohttp
from aiohttp import web
from yarl import URL

from .api import APIError, flag

_LOGGER = logging.getLogger(__name__)
IDLE = 120
MAX_LIFETIME = 12 * 3600
MAX_SESSIONS = 32
MAX_LINKS = 8192
MAX_PLAYLIST = 2 * 1024 * 1024
DIAGNOSTIC_SAMPLE = 4096
MAX_SAFE_BYTES = 2**53 - 1
PREFIX = "/api/tvmosaic_monitor/playback"


def local_url(client, value: str, *, origin=None) -> URL:
    """Only the configured TV Mosaic host, with no userinfo, redirects or arbitrary URL input."""
    try:
        if not isinstance(value, str) or not value.strip():
            raise ValueError
        url = URL(value)
        if not url.is_absolute():
            url = client.url.join(url)
        if (url.scheme not in ("http", "https") or url.host != client.url.host
                or url.user is not None or url.password is not None
                or url.fragment or not url.host):
            raise ValueError
        if origin is not None and url.origin() != origin:
            raise ValueError
        return url
    except (TypeError, ValueError):
        raise APIError("Unsupported media URL from TV Mosaic") from None


def _diagnostic_integer(value):
    value = str(value or "")
    if not re.fullmatch(r"\d{1,16}", value):
        return None
    result = int(value)
    return result if result <= MAX_SAFE_BYTES else None


def _diagnostic_range(value):
    """Return only a syntactically valid range, never arbitrary header text."""
    match = re.fullmatch(r"bytes (\d{1,16})-(\d{1,16})/(\d{1,16}|\*)", str(value or ""), re.I)
    if not match:
        return None
    start, end = (_diagnostic_integer(x) for x in match.group(1, 2))
    total = _diagnostic_integer(match.group(3))
    if start is None or end is None or end < start or (match.group(3) != "*" and (total is None or end >= total)):
        return None
    return start, end, total


def _diagnostic_token(value):
    value = str(value or "").split(";", 1)[0].strip().lower()
    return value if re.fullmatch(r"[a-z0-9!#$&^_.+\-/]{1,80}", value) else None


def detect_container(sample):
    """Conservative magic-byte detection on an initial uncompressed sample."""
    if len(sample) >= 12 and sample[4:8] == b"ftyp":
        return "MP4 / ISO-BMFF"
    if sample.startswith(b"\x1a\x45\xdf\xa3"):
        return "Matroska / WebM"
    if sample.startswith(b"\x00\x00\x01\xba"):
        return "MPEG-PS"
    for stride in (188, 192, 204):
        for offset in range(min(stride, max(0, len(sample) - 3 * stride))):
            if all(sample[offset + stride * i] == 0x47 for i in range(4)):
                return f"MPEG-TS ({stride} Byte)"
    return "Unbekannt"


async def _diagnostic_probe(client, upstream, method, byte_range=None):
    """HEAD or a bounded GET. Do not follow redirects or disclose raw URLs/headers."""
    report = {"method": method, "requested_range": None, "status": None,
              "content_type": None, "content_length": None, "content_range": None,
              "range_total": None, "accept_ranges": None, "transfer_encoding": None,
              "content_encoding": None, "sample_bytes": 0, "range_confirmed": None}
    headers = {"Accept-Encoding": "identity", "Cache-Control": "no-cache"}
    if byte_range is not None:
        start, end = byte_range
        report["requested_range"] = headers["Range"] = f"bytes={start}-{end}"
        report["range_confirmed"] = False
    sample = bytearray()
    auth = client.auth if upstream.origin() == client.url.origin() else None
    request = client.session.head if method == "HEAD" else client.session.get
    try:
        async with asyncio.timeout(7):
            async with request(upstream, headers=headers, auth=auth, allow_redirects=False,
                               timeout=aiohttp.ClientTimeout(total=7, connect=3, sock_read=3),
                               auto_decompress=False) as response:
                report["status"] = response.status
                for name in ("content_type", "accept_ranges", "transfer_encoding", "content_encoding"):
                    report[name] = _diagnostic_token(response.headers.get(name.replace("_", "-").title()))
                report["content_length"] = _diagnostic_integer(response.headers.get("Content-Length"))
                parsed = _diagnostic_range(response.headers.get("Content-Range"))
                if parsed:
                    first, last, total = parsed
                    report["content_range"] = f"bytes {first}-{last}/{total if total is not None else '*'}"
                    report["range_total"] = total
                elif response.status == 416:
                    unsatisfied = re.fullmatch(r"bytes \*/(\d{1,16})", str(response.headers.get("Content-Range") or ""), re.I)
                    total = _diagnostic_integer(unsatisfied.group(1)) if unsatisfied else None
                    if total is not None:
                        report["content_range"] = f"bytes */{total}"
                        report["range_total"] = total
                if method == "GET" and response.status in (200, 206):
                    # The server may ignore Range and send the entire recording.
                    # Only consume up to 4 KiB, then close the response promptly.
                    limit = min(DIAGNOSTIC_SAMPLE, end - start + 1)
                    while len(sample) < limit:
                        chunk = await response.content.read(limit - len(sample))
                        if not chunk:
                            break
                        sample.extend(chunk[:limit - len(sample)])
                    report["sample_bytes"] = len(sample)
                    if response.status == 206 and parsed:
                        first, last, _ = parsed
                        length = last - first + 1
                        report["range_confirmed"] = (first == start and last <= end and len(sample) == length and
                            report["content_length"] in (None, length))
    except asyncio.TimeoutError:
        report["error"] = "Zeitüberschreitung"
    except aiohttp.ClientError:
        report["error"] = "HTTP-Verbindung fehlgeschlagen"
    report["sample_bytes"] = len(sample)
    return report, bytes(sample)


@dataclass
class Session:
    client: object
    user_id: str
    entry_id: str
    token: str
    mode: str
    kind: str
    root: URL
    client_id: str | None = None
    object_id: str | None = None
    origin: URL = field(init=False)
    created: float = field(default_factory=time.monotonic)
    touched: float = field(default_factory=time.monotonic)
    links: dict = field(default_factory=dict)
    reverse: dict = field(default_factory=dict)
    closed: bool = False
    readers: int = 0
    cast_entity: str | None = None
    sync_enabled: bool = False
    sync_baseline: int | None = None
    sync_message: str | None = None
    external: bool = False
    title: str | None = None

    def __post_init__(self):
        self.origin = self.root.origin()

    def expired(self, now):
        return self.closed or now - self.created > MAX_LIFETIME or now - self.touched > IDLE

    def add_link(self, url: URL) -> str:
        checked = local_url(self.client, str(url), origin=self.origin)
        key = self.reverse.get(checked)
        if key is None:
            if len(self.links) >= MAX_LINKS:
                raise APIError("Stream link limit reached; restart playback")
            key = secrets.token_urlsafe(16)
            self.links[key] = checked
            self.reverse[checked] = key
        return f"{PREFIX}/{self.token}/{key}"


def rewrite_playlist(session: Session, upstream: URL, payload: str) -> str:
    """Rewrite only same-origin playlist members to unguessable registered paths."""
    if not payload.lstrip("\ufeff").startswith("#EXTM3U"):
        raise APIError("Invalid HLS playlist")
    def link(value):
        return session.add_link(upstream.join(URL(value)))
    lines = []
    for line in payload.splitlines():
        if line.startswith("#"):
            line = re.sub(r'URI="([^"]+)"', lambda m: 'URI="' + link(m.group(1)) + '"', line)
        elif line.strip():
            line = link(line.strip())
        lines.append(line)
    return "\n".join(lines) + "\n"


class PlaybackStore:
    def __init__(self):
        self.sessions: dict[str, Session] = {}
        self.lock = asyncio.Lock()
        self.resume_lock = asyncio.Lock()
        self.diagnostic_lock = asyncio.Lock()
        self.resume_owners: dict[tuple[str, str], str] = {}

    async def diagnose_recording(self, client, object_id):
        """One on-demand, read-only test of a known archived native recording."""
        row = client.archive_items.get(object_id)
        if row is None or row.state not in (2, 3) or not row.playback_url:
            raise APIError("Streamdiagnose nur für gespeicherte Aufnahmen mit Originalstream verfügbar.")
        upstream = local_url(client, row.playback_url)
        if self.diagnostic_lock.locked():
            raise APIError("Eine Streamdiagnose läuft bereits. Bitte kurz warten.")
        async with self.diagnostic_lock:
            head, _ = await _diagnostic_probe(client, upstream, "HEAD")
            prefix, sample = await _diagnostic_probe(client, upstream, "GET", (0, DIAGNOSTIC_SAMPLE - 1))
            sizes = []
            if head["status"] == 200 and head["content_length"] is not None:
                sizes.append(head["content_length"])
            if prefix["status"] == 200 and prefix["content_length"] is not None:
                sizes.append(prefix["content_length"])
            if prefix["status"] in (206, 416) and prefix["range_total"] is not None:
                sizes.append(prefix["range_total"])
            size = sizes[-1] if sizes else None
            if size is not None and size < len(sample):
                # Misleading HEAD (e.g. zero length) must not prevent a
                # nonzero request if the original stream delivered data.
                size = None
            probe = None
            same_sample = None
            # Ask for a small slice in the middle if size is known, otherwise
            # at a nonzero offset. Never tune a channel or allocate a relay.
            if size is None or size > 1:
                start = max(1, size // 2) if size is not None else 1024 * 1024
                end = start + DIAGNOSTIC_SAMPLE - 1
                if size is not None:
                    end = min(end, size - 1)
                probe, other = await _diagnostic_probe(client, upstream, "GET", (start, end))
                if probe["status"] in (206, 416) and probe["range_total"] is not None:
                    sizes.append(probe["range_total"])
                if sample and len(sample) == len(other):
                    same_sample = sample == other
            outcome = ("not_tested" if probe is None else
                       "confirmed" if probe["range_confirmed"] else
                       "ignored" if probe["status"] == 200 else "unconfirmed")
            # A provider header is not a verified format. Inspect only the
            # initial payload when returned with an identity encoding.
            container = (detect_container(sample) if prefix["content_encoding"] in (None, "identity") and
                         (prefix["status"] == 200 or prefix["range_confirmed"]) else "Unbekannt")
            return {"duration_seconds": row.duration_seconds,
                    "container": container, "reported_size_bytes": sizes[-1] if sizes else None,
                    "archive_size_value": row.size,
                    "size_conflict": len(set(sizes)) > 1 or any(n < len(sample) for n in sizes),
                    "nonzero_range": outcome, "same_sample": same_sample,
                    "probes": [head, prefix] + ([probe] if probe is not None else [])}

    async def open(self, client, user, entry, kind, object_id, mode, height=480, external=False):
        async with self.lock:
            await self.reap()
            if external:
                if mode != "native" or kind not in ("recording", "live"):
                    raise APIError("Externe Wiedergabe benötigt einen nativen TV- oder Archivstream.")
                for old in list(self.sessions.values()):
                    if old.external and old.user_id == user and old.entry_id == entry:
                        if old.readers and not old.closed:
                            raise APIError("Externer Stream läuft bereits. Bitte in VLC oder in Externe Streams stoppen.")
                        await self.close(old)
            if len(self.sessions) >= MAX_SESSIONS:
                raise APIError("Too many playback sessions")
            if kind == "live" and any(s.kind == "live" and s.entry_id == entry and s.client_id is not None
                                      for s in self.sessions.values() if s.user_id == user):
                raise APIError("Close the existing live playback before starting another")
            client_id = None
            title = None
            if kind in ("recording", "thumbnail"):
                row = client.archive_items.get(object_id)
                if row is None:
                    raise APIError("Recording not found; refresh the archive")
                title = row.title
                raw_url = row.thumbnail_url if kind == "thumbnail" else row.playback_url
                if not raw_url:
                    raise APIError("TV Mosaic supplied no media URL")
                if kind == "recording" and row.state not in (0, 2, 3):
                    raise APIError("Recording is not playable")
                url = local_url(client, raw_url)
                if kind == "recording" and mode == "transcoded":
                    # Match Kodi's GetRecordingURL; client_id is unique per playback.
                    width, bitrate = {480:(854, 1500),720:(1280, 3500),1080:(1920, 6500)}[height]
                    uid = secrets.token_hex(16)
                    url = url.update_query(transcoder="hls", client=uid, client_id=uid,
                                           width=str(width), height=str(height), bitrate=str(bitrate))
            elif kind == "live":
                channels = await client.request("get_channels")
                channel = next((c for c in channels.findall("channel")
                                if c.findtext("channel_dvblink_id") == object_id), None)
                if channel is None or channel.findtext("channel_type") != "0":
                    raise APIError("TV channel is no longer available")
                if flag(channel, "channel_child_lock") is True:
                    raise APIError("Locked channels cannot be opened here")
                title = channel.findtext("channel_name") or object_id
                # Use a unique client ID, never a shared Kodi/TVMosaic session ID.
                client_id = "ha" + secrets.token_hex(16)
                fields = dict(channel_dvblink_id=object_id, client_id=client_id,
                              stream_type="hls" if mode == "transcoded" else "raw_http")
                if mode == "transcoded":
                    width, bitrate = {480:(854, 1500),720:(1280, 3500),1080:(1920, 6500)}[height]
                    transcoder = ET.Element("transcoder")
                    for k,v in (("width",width),("height",height),("bitrate",bitrate)):
                        ET.SubElement(transcoder,k).text = str(v)
                    fields["transcoder"] = transcoder
                try:
                    reply = await client.request("play_channel", **fields)
                    if not reply.findtext("channel_handle"):
                        raise APIError("Live stream did not return a handle")
                    url = local_url(client, reply.findtext("url"))
                except (APIError, asyncio.CancelledError):
                    # Only this newly generated client, even if a request timed out.
                    try:
                        await client.request("stop_channel", client_id=client_id)
                    except APIError:
                        _LOGGER.warning("Unable to confirm cleanup of a newly requested live stream")
                    raise
            else:
                raise APIError("Invalid playback type")
            token = secrets.token_urlsafe(32)
            session = Session(client, user, entry, token, mode, kind, url, client_id, object_id, external=external, title=title)
            path = session.add_link(url)
            self.sessions[token] = session
            # The direct TV Mosaic URL never contains credentials; the dashboard relay is capability-bound.
            return {"session": token, "path": path, "url": str(url), "mode": mode,
                    **({"external_path": path + "/stream.ts",
                        "playlist_path": path + "/stream.m3u"}
                       if mode == "native" and kind in ("recording", "live") else {})}

    def owned(self, token, user, entry):
        session = self.sessions.get(token)
        if session is None or session.user_id != user or session.entry_id != entry or session.expired(time.monotonic()):
            raise APIError("Playback session expired or not owned by this account")
        return session

    def external_list(self, user, entry):
        now = time.monotonic()
        return [{"session": s.token, "kind": s.kind, "title": s.title or s.object_id,
                 "readers": s.readers, "idle_seconds": int(now - s.touched)}
                for s in self.sessions.values()
                if s.external and s.user_id == user and s.entry_id == entry and not s.expired(now)]

    def keepalive(self, token, user, entry):
        session = self.owned(token, user, entry)
        if not session.external:
            session.touched = time.monotonic()

    def _resume_key(self, session):
        return (session.entry_id, session.object_id)

    async def enable_resume(self, session):
        """One writer per recording; obtain a fresh baseline from TV Mosaic."""
        if session.kind != "recording":
            return
        row = session.client.archive_items.get(session.object_id)
        if row is None or row.state not in (2, 3):
            return
        async with self.resume_lock:
            key = self._resume_key(session)
            try:
                baseline = await session.client.resume_position(session.object_id, fresh=True)
            except APIError:
                baseline = None
            if session.closed or self.sessions.get(session.token) is not session:
                return
            session.sync_baseline = baseline
            owner = self.resume_owners.get(key)
            if owner and owner != session.token:
                session.sync_message = "Eine andere Wiedergabesitzung speichert bereits die Position."
            elif baseline is None:
                session.sync_message = "Gespeicherte Position nicht ermittelbar; automatische Speicherung aus."
            else:
                self.resume_owners[key] = session.token
                session.sync_enabled = True

    async def save_resume(self, session, position):
        """Don't overwrite changes made by Kodi or another tracked session."""
        async with self.resume_lock:
            key = self._resume_key(session)
            if (session.closed or not session.sync_enabled or
                    self.resume_owners.get(key) != session.token):
                raise APIError(session.sync_message or "Positionssynchronisation nicht aktiv")
            if type(position) is not int or not 1 <= position <= 86400:
                raise APIError("Invalid playback position")
            if position == session.sync_baseline:
                return position
            current = await session.client.resume_position(session.object_id, fresh=True)
            if current is None:
                raise APIError("Serverposition nicht ermittelbar; nichts überschrieben")
            if current != session.sync_baseline:
                session.sync_enabled = False
                session.sync_message = "Die Position wurde anderweitig verändert; automatische Speicherung beendet."
                self.resume_owners.pop(key, None)
                raise APIError(session.sync_message)
            await session.client.set_resume_position(session.object_id, position)
            session.sync_baseline = position
            return position

    async def manual_resume(self, client, entry, object_id, position=None, expected=None):
        """Explicit archive-only position edit, without a playback session."""
        async with self.resume_lock:
            row = client.archive_items.get(object_id)
            if row is None or row.state not in (2, 3):
                raise APIError("Nur gespeicherte Aufnahmen unterstützen eine manuelle Position.")
            current = await client.resume_position(object_id, fresh=True)
            if current is None:
                raise APIError("Gespeicherte Position nicht ermittelbar; nichts überschrieben.")
            if position is None:
                return current
            if (type(position) is not int or not 1 <= position <= 86400 or
                    (row.duration_seconds is not None and position > row.duration_seconds)):
                raise APIError("Position liegt außerhalb der Aufnahme.")
            if self.resume_owners.get((entry, object_id)) is not None:
                raise APIError("Eine andere Wiedergabesitzung speichert die Position. Bitte zuerst beenden.")
            if type(expected) is not int or expected != current:
                raise APIError("Die Position wurde anderweitig verändert. Bitte erneut laden und prüfen.")
            if position != current:
                await client.set_resume_position(object_id, position)
            return position

    def sync_info(self, session):
        return {"sync_enabled": session.sync_enabled,
                "resume_position": session.sync_baseline,
                "sync_message": session.sync_message}

    async def close(self, session):
        # Revoke the relay first; allow periodic cleanup to retry only our unique live client.
        # Serialize closure with ongoing resume writes. Never leave a stale owner.
        async with self.resume_lock:
            session.closed = True
            key = self._resume_key(session)
            if self.resume_owners.get(key) == session.token:
                self.resume_owners.pop(key, None)
            session.sync_enabled = False
        if session.client_id:
            try:
                await session.client.request("stop_channel", client_id=session.client_id)
            except APIError:
                _LOGGER.warning("TV Mosaic did not confirm stopping a playback client; cleanup will retry")
                raise
            session.client_id = None
        self.sessions.pop(session.token, None)

    async def reap(self):
        for session in list(self.sessions.values()):
            if session.expired(time.monotonic()):
                try:
                    await self.close(session)
                except APIError:
                    # Do not keep a failed cleanup forever; never target another client.
                    if time.monotonic() - session.created > MAX_LIFETIME:
                        self.sessions.pop(session.token, None)

    async def close_entry(self, entry_id):
        async with self.lock:
            for session in list(self.sessions.values()):
                if session.entry_id == entry_id:
                    try:
                        await self.close(session)
                    except APIError:
                        pass

    def lookup(self, token, key):
        session = self.sessions.get(token)
        if session is None or session.expired(time.monotonic()) or key not in session.links:
            raise web.HTTPNotFound()
        if not session.external:
            session.touched = time.monotonic()
        return session, session.links[key]


def cast_cors_headers(session):
    if not session.cast_entity:
        return {}
    return {"Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Methods": "GET, OPTIONS",
            "Access-Control-Allow-Headers": "Range, Content-Type",
            "Access-Control-Expose-Headers": "Content-Length, Content-Range, Accept-Ranges",
            "Access-Control-Max-Age": "300"}


def external_media(store, token, key):
    """Only allow the native root stream, not arbitrary playlist members or thumbnails."""
    session, upstream = store.lookup(token, key)
    if (session.kind not in ("live", "recording") or session.mode != "native"
            or upstream != session.root):
        raise web.HTTPNotFound()
    return session


def external_playlist(store, request, token, key):
    external_media(store, token, key)
    # The origin is the HTTP request to HA itself (including configured reverse
    # proxy scheme/host), not an arbitrary media URL supplied by the browser.
    try:
        origin = URL.build(scheme=request.scheme, authority=request.host)
        if origin.scheme not in ("http", "https") or not origin.host or origin.user is not None:
            raise ValueError
        url = str(origin.origin()) + f"{PREFIX}/{token}/{key}/stream.ts"
    except (ValueError, TypeError):
        raise web.HTTPBadRequest() from None
    return web.Response(text="#EXTM3U\n#EXTINF:-1,TV Mosaic\n" + url + "\n",
                        content_type="audio/x-mpegurl",
                        headers={"Cache-Control": "no-store",
                                 "Referrer-Policy": "no-referrer",
                                 "Content-Disposition": 'attachment; filename="TV-Mosaic.m3u"'})


async def serve_media(store, request, token, key, *, external=False):
    """Bearer capability is limited to this session and registered same-origin resources."""
    session, upstream = store.lookup(token, key)
    if external:
        external_media(store, token, key)
    if session.readers >= 8:
        raise web.HTTPTooManyRequests()
    headers = {"Accept-Encoding": "identity", "Cache-Control": "no-cache"}
    range_header = request.headers.get("Range")
    if range_header and re.fullmatch(r"bytes=\d*-\d*", range_header):
        headers["Range"] = range_header
    is_head = getattr(request, "method", "GET") == "HEAD"
    if is_head and session.kind == "live":
        return web.Response(headers={"Content-Type": "video/mp2t" if session.mode == "native" else "application/vnd.apple.mpegurl",
                                     "Cache-Control": "no-store"})
    session.readers += 1
    try:
        # Never pass the Home Assistant auth header or cookies to the upstream.
        auth = session.client.auth if upstream.origin() == session.client.url.origin() else None
        request_media = session.client.session.head if is_head else session.client.session.get
        async with request_media(
            upstream, headers=headers, auth=auth, allow_redirects=False,
            timeout=aiohttp.ClientTimeout(total=None, connect=10, sock_read=30),
            auto_decompress=False,
        ) as response:
            if is_head and response.status in (405, 501):
                return web.Response(headers={"Content-Type": "video/mp2t", "Cache-Control": "no-store"})
            if response.status not in (200, 206):
                raise web.HTTPBadGateway(text="TV Mosaic media unavailable")
            mime = response.headers.get("Content-Type","application/octet-stream").split(";")[0].lower()
            common = {"Cache-Control":"no-store", "X-Content-Type-Options":"nosniff",
                      "Content-Security-Policy":"sandbox; default-src 'none'", "Referrer-Policy":"no-referrer", **cast_cors_headers(session)}
            if is_head:
                common["Content-Type"] = "video/mp2t" if external and mime in ("application/octet-stream", "binary/octet-stream") else mime
                for header in ("Content-Range", "Content-Length", "Accept-Ranges"):
                    if header in response.headers:
                        common[header] = response.headers[header]
                return web.Response(status=response.status, headers=common)
            # Some servers return a playlist as octet-stream. read(n) may
            # produce less than n bytes, so finish the small signature first.
            prefix = await response.content.read(4096)
            while session.mode == "transcoded" and 0 < len(prefix) < 10:
                more = await response.content.read(10 - len(prefix))
                if not more:
                    break
                prefix += more
            playlist = (session.mode == "transcoded" and
                        (prefix.lstrip(b"\xef\xbb\xbf").startswith(b"#EXTM3U") or
                         mime in ("application/vnd.apple.mpegurl","application/x-mpegurl","audio/mpegurl") or
                         upstream.path.endswith(".m3u8")))
            if playlist:
                data = bytearray(prefix)
                async for chunk in response.content.iter_chunked(65536):
                    data.extend(chunk)
                    if len(data) > MAX_PLAYLIST:
                        raise web.HTTPBadGateway(text="Playlist too large")
                try:
                    rewritten = rewrite_playlist(session, upstream, data.decode("utf-8-sig"))
                except (APIError, UnicodeError, ValueError):
                    raise web.HTTPBadGateway(text="Unsupported TV Mosaic playlist") from None
                return web.Response(text=rewritten, content_type="application/vnd.apple.mpegurl", headers=common)
            if session.kind == "thumbnail":
                if mime not in ("image/jpeg","image/png","image/webp","image/gif"):
                    if prefix.startswith(b"\xff\xd8\xff"):
                        mime = "image/jpeg"
                    elif prefix.startswith(b"\x89PNG\r\n\x1a\n"):
                        mime = "image/png"
                    else:
                        raise web.HTTPBadGateway(text="Unsupported thumbnail")
                data=bytearray(prefix)
                async for chunk in response.content.iter_chunked(65536):
                    data.extend(chunk)
                    if len(data)>MAX_PLAYLIST:
                        raise web.HTTPBadGateway(text="Thumbnail too large")
                return web.Response(body=bytes(data),content_type=mime,headers=common)
            if not (mime.startswith(("video/","audio/")) or mime in ("application/octet-stream","binary/octet-stream")):
                raise web.HTTPBadGateway(text="Unsupported media type")
            if external and mime in ("application/octet-stream", "binary/octet-stream"):
                mime = "video/mp2t"
            common["Content-Type"] = mime
            for header in ("Content-Range","Content-Length","Accept-Ranges"):
                if header in response.headers:
                    common[header] = response.headers[header]
            output = web.StreamResponse(status=response.status, headers=common)
            await output.prepare(request)
            async def write_chunk(data):
                if session.external:
                    # An abandoned connection must not keep an upstream
                    # recording or live reader blocked in a socket write.
                    await asyncio.wait_for(output.write(data), timeout=IDLE)
                else:
                    await output.write(data)
                if data:
                    session.touched = time.monotonic()
            try:
                if not session.expired(time.monotonic()):
                    await write_chunk(prefix)
                async for chunk in response.content.iter_chunked(65536):
                    if session.closed or session.expired(time.monotonic()):
                        break
                    await write_chunk(chunk)
            except (ConnectionResetError, asyncio.CancelledError, asyncio.TimeoutError):
                output.force_close()
                return output
            await output.write_eof()
            return output
    except (aiohttp.ClientError, asyncio.TimeoutError):
        raise web.HTTPBadGateway(text="TV Mosaic media connection failed") from None
    finally:
        session.readers -= 1

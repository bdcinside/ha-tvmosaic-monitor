"""Server-owned Google Cast sessions. No browser keepalive or arbitrary player URLs."""
from __future__ import annotations

import asyncio
from dataclasses import dataclass
from datetime import datetime, timezone
import math
import time

from yarl import URL

from .api import APIError
from .playback import MAX_LIFETIME

ACTIVE_STATES = {"playing", "paused", "buffering"}
START_TIMEOUT = 60
SYNC_INTERVAL = 30


def playback_position(state):
    """HA's media position is a sampled value plus time elapsed while playing."""
    if state is None:
        return None
    attrs = state.attributes
    raw = attrs.get("media_position")
    if type(raw) not in (int, float) or not math.isfinite(raw) or raw < 0:
        return None
    value = float(raw)
    if state.state == "playing":
        try:
            stamp = attrs.get("media_position_updated_at")
            if isinstance(stamp, str):
                stamp = datetime.fromisoformat(stamp.replace("Z", "+00:00"))
            if stamp is not None and stamp.tzinfo is not None:
                elapsed = (datetime.now(timezone.utc) - stamp).total_seconds()
                if 0 <= elapsed <= MAX_LIFETIME:
                    value += elapsed
        except (ValueError, TypeError, AttributeError):
            pass
    duration = attrs.get("media_duration")
    if type(duration) in (int, float) and math.isfinite(duration) and duration > 0:
        value = min(value, duration)
    if not 0 <= value <= 86400:
        return None
    return int(value)


def reachable_cast_url(base, path):
    try:
        url = URL(base)
        host = url.host
        if (url.scheme not in ("http", "https") or not host or url.user or url.password or
                host.lower().endswith(".local") or host.lower() in ("localhost", "127.0.0.1", "::1", "0.0.0.0") or
                not path.startswith("/api/tvmosaic_monitor/playback/")):
            raise ValueError
        return str(url.with_path(path).with_query(None).with_fragment(None))
    except (ValueError, TypeError):
        raise APIError("Google Cast benötigt eine erreichbare interne HA-URL (IP-Adresse oder auflösbarer DNS-Name).") from None


@dataclass
class CastSession:
    session: object
    entity: str
    url: str
    title: str
    started: float
    resume_target: int | None = None
    seek_requested: float | None = None
    confirmed: bool = False
    last_position: int | None = None
    last_state: str | None = None
    last_save: float = 0
    last_sync_position: int | None = None
    note: str | None = None


class CastController:
    """Injected HA state/service adapters permit synthetic tests without HA."""
    def __init__(self, store, state_getter, entities, invoke, base_url, seek_flag=2,
                 pause_flag=1, volume_flag=4, stop_flag=4096):
        self.store = store
        self.state_getter = state_getter
        self.entities = entities
        self.invoke = invoke
        self.base_url = base_url
        self.seek_flag = seek_flag
        self.pause_flag = pause_flag
        self.volume_flag = volume_flag
        self.stop_flag = stop_flag
        self.active: dict[str, CastSession] = {}
        self.lock = asyncio.Lock()

    def matches(self, cast, state):
        return state is not None and state.attributes.get("media_content_id") == cast.url

    def feature(self, state, flag):
        return state is not None and bool(int(state.attributes.get("supported_features") or 0) & flag)

    async def command(self, entity, action, data, user):
        try:
            await asyncio.wait_for(self.invoke(entity, action, data, user), timeout=12)
        except Exception as exc:
            raise APIError("Google Cast: Steuerbefehl nicht bestätigt") from exc

    async def start(self, client, user, entry, entity, kind, object_id, title, height, resume, replace=False):
        async with self.lock:
            if entity not in self.entities():
                raise APIError("Kein Google-Cast-Mediaplayer ausgewählt")
            state = self.state_getter(entity)
            if state is None or state.state in ("unavailable", "unknown"):
                raise APIError("Google-Cast-Gerät nicht erreichbar")
            previous = self.active.get(entity)
            if (previous is not None or state.state in ACTIVE_STATES) and not replace:
                raise APIError("Der Fernseher spielt bereits etwas ab. Bitte die Übernahme ausdrücklich bestätigen.")
            # Validate the configured local URL before opening a live tuner.
            base = self.base_url()
            reachable_cast_url(base, "/api/tvmosaic_monitor/playback/check/check")
            if previous is not None:
                # Save only the last confirmed position of our own recording. Release
                # our previous tuner and resume ownership before opening another stream.
                if (self.matches(previous, state) and state.state in ("playing", "paused") and
                        previous.session.kind == "recording" and previous.resume_target is None):
                    previous.last_position = playback_position(state) or previous.last_position
                await self.finish(previous, stop=True)
            # For external/local content, request a new Cast LOAD directly. Never
            # send a separate stop command to unrelated content; a failed LOAD
            # should not proactively interrupt it.
            result = await self.store.open(client, user, entry, kind, object_id, "transcoded", height)
            session = self.store.owned(result["session"], user, entry)
            session.cast_entity = entity
            cast = CastSession(session, entity, reachable_cast_url(base, result["path"]),
                               title, time.monotonic())
            try:
                await self.store.enable_resume(session)
                if resume and session.sync_baseline is not None and session.sync_baseline > 0:
                    cast.resume_target = session.sync_baseline
                self.active[entity] = cast
                await self.command(entity, "play_media", {
                    "media_content_id": cast.url,
                    "media_content_type": "application/vnd.apple.mpegurl",
                    "extra": {"metadata": {"metadataType": 0, "title": title},
                              "stream_type": "LIVE" if kind == "live" else "BUFFERED"},
                }, user)
                return self.describe(cast)
            except Exception:
                self.active.pop(entity, None)
                try:
                    await self.store.close(session)
                except APIError:
                    pass
                raise

    def describe(self, cast):
        s = cast.session
        state = self.state_getter(cast.entity)
        matching = self.matches(cast, state)
        attrs = state.attributes if matching else {}
        return {"session": s.token, "entity_id": cast.entity, "title": cast.title,
                "kind": s.kind, "state": state.state if matching else "loading",
                "position": playback_position(state) if matching and s.kind == "recording" else None,
                "duration": attrs.get("media_duration") if s.kind == "recording" else None,
                "volume": attrs.get("volume_level"), "can_seek": s.kind == "recording" and matching and self.feature(state, self.seek_flag),
                "can_pause": matching and self.feature(state, self.pause_flag),
                "can_volume": matching and self.feature(state, self.volume_flag),
                "sync_enabled": s.sync_enabled, "sync_message": cast.note or s.sync_message,
                "saved_position": s.sync_baseline}

    def listing(self, user, entry):
        players = []
        for entity in sorted(self.entities()):
            state = self.state_getter(entity)
            if state is not None:
                players.append({"entity_id": entity, "name": state.attributes.get("friendly_name") or entity,
                                "state": state.state, "busy": entity in self.active or state.state in ACTIVE_STATES})
        return {"players": players, "sessions": [self.describe(c) for c in self.active.values()
                if c.session.user_id == user and c.session.entry_id == entry]}

    async def sync(self, cast, force=False):
        if (not cast.session.sync_enabled or cast.resume_target is not None or
                cast.last_position is None or cast.last_position < 1 or
                cast.last_position == cast.session.sync_baseline):
            return
        now = time.monotonic()
        if not force and now - cast.last_save < SYNC_INTERVAL:
            return
        cast.last_save = now
        try:
            await self.store.save_resume(cast.session, cast.last_position)
            cast.note = None
        except APIError as exc:
            cast.note = str(exc)

    async def finish(self, cast, stop=False):
        # Last known *matching* media position only. Never stop unrelated content.
        await self.sync(cast, force=True)
        state = self.state_getter(cast.entity)
        if stop and self.matches(cast, state):
            try:
                await self.command(cast.entity, "media_stop", {}, cast.session.user_id)
            except APIError:
                # Keep the managed session alive so the user can retry.
                raise
        self.active.pop(cast.entity, None)
        await self.store.close(cast.session)

    async def update(self, cast):
        s, now = cast.session, time.monotonic()
        if s.closed or now - s.created > MAX_LIFETIME:
            try:
                await self.finish(cast, stop=True)
            except APIError:
                self.active.pop(cast.entity, None)
            return
        state = self.state_getter(cast.entity)
        if not self.matches(cast, state):
            if cast.confirmed or now - cast.started > START_TIMEOUT:
                await self.finish(cast)
            return
        if state.state not in ACTIVE_STATES:
            if cast.confirmed or now - cast.started > START_TIMEOUT:
                await self.finish(cast)
            return
        cast.confirmed = True
        s.touched = now
        pos = playback_position(state) if s.kind == "recording" else None
        if cast.resume_target is not None:
            if cast.seek_requested is None and state.state in ("playing", "paused"):
                if not self.feature(state, self.seek_flag):
                    # Don't overwrite a saved point when the requested resume cannot be applied.
                    cast.note = "Fortsetzen auf dem Fernseher nicht möglich; alte Position bleibt erhalten."
                    s.sync_enabled = False
                    cast.resume_target = None
                else:
                    try:
                        await self.command(cast.entity, "media_seek", {"seek_position": cast.resume_target}, s.user_id)
                        cast.seek_requested = now
                    except APIError:
                        cast.note = "Fortsetzen nicht bestätigt; alte Position bleibt erhalten."
                        s.sync_enabled = False
                        cast.resume_target = None
            elif cast.seek_requested is not None:
                if pos is not None and abs(pos - cast.resume_target) <= 15:
                    cast.resume_target = None
                elif now - cast.seek_requested > 25:
                    cast.note = "Fortsetzungsposition nicht bestätigt; alte Position bleibt erhalten."
                    s.sync_enabled = False
                    cast.resume_target = None
        old_state = cast.last_state
        cast.last_state = state.state
        # Freeze on buffering; don't persist estimates before a confirmed resume.
        if pos is not None and cast.resume_target is None and state.state in ("playing", "paused"):
            old_position = cast.last_position
            cast.last_position = pos
            jumped = old_position is not None and abs(pos-old_position) > 20
            await self.sync(cast, force=(old_state != "paused" and state.state == "paused") or jumped)

    async def poll(self):
        async with self.lock:
            for cast in list(self.active.values()):
                try:
                    await self.update(cast)
                except APIError:
                    # Relay cleanup is retried by PlaybackStore if TV Mosaic is unreachable.
                    pass

    async def control(self, user, entry, token, action, value=None):
        async with self.lock:
            cast = next((c for c in self.active.values() if c.session.token == token and
                         c.session.user_id == user and c.session.entry_id == entry), None)
            if cast is None:
                raise APIError("TV-Wiedergabesitzung nicht gefunden")
            state = self.state_getter(cast.entity)
            if action == "stop":
                if self.matches(cast, state) and state.state in ACTIVE_STATES and cast.session.kind == "recording" and cast.resume_target is None:
                    cast.last_position = playback_position(state) or cast.last_position
                await self.finish(cast, stop=True)
                return {}
            if not self.matches(cast, state) or state.state not in ACTIVE_STATES:
                raise APIError("Google Cast spielt diese Sitzung momentan nicht ab")
            if action == "pause":
                if not self.feature(state, self.pause_flag):
                    raise APIError("Pause nicht unterstützt")
                cast.last_position = playback_position(state) or cast.last_position
                await self.command(cast.entity, "media_pause", {}, user)
                await self.sync(cast, force=True)
            elif action == "play":
                await self.command(cast.entity, "media_play", {}, user)
            elif action == "seek":
                if (cast.session.kind != "recording" or not self.feature(state, self.seek_flag) or
                        type(value) not in (int,float) or not math.isfinite(value) or not 0 <= value <= 86400):
                    raise APIError("Springen wird für diesen Stream nicht unterstützt")
                duration = state.attributes.get("media_duration")
                if type(duration) in (int,float) and duration > 0 and value > duration:
                    raise APIError("Position liegt außerhalb der Aufnahme")
                await self.command(cast.entity, "media_seek", {"seek_position": int(value)}, user)
                # Save only the subsequently reported position, not the requested target.
            elif action == "volume":
                if not self.feature(state, self.volume_flag) or type(value) not in (int,float) or not math.isfinite(value) or not 0 <= value <= 1:
                    raise APIError("Lautstärkesteuerung nicht verfügbar")
                await self.command(cast.entity, "volume_set", {"volume_level": float(value)}, user)
            else:
                raise APIError("Unsupported cast command")
            return self.describe(cast)

    async def close_entry(self, entry):
        async with self.lock:
            for cast in list(self.active.values()):
                if cast.session.entry_id == entry:
                    try:
                        await self.finish(cast, stop=True)
                    except APIError:
                        self.active.pop(cast.entity, None)

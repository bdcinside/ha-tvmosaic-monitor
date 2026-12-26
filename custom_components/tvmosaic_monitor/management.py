"""Authenticated, two-stage recording management. No public deletion services."""
from __future__ import annotations

from datetime import timedelta
import asyncio

from aiohttp import web
from homeassistant.components.http import HomeAssistantView
from homeassistant.components.media_player import MediaPlayerEntityFeature
from homeassistant.core import Context
from homeassistant.auth.permissions.const import POLICY_CONTROL
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.network import get_url, NoURLAvailableError
from homeassistant.helpers.event import async_track_time_interval

import voluptuous as vol
from homeassistant.components import websocket_api

from .api import APIError, public_recording, number
from .const import DOMAIN
from .permissions import PermissionDenied, require_access

from .playback import PlaybackStore, serve_media, external_playlist, cast_cors_headers, PREFIX
from .cast import CastController
from .guide import schedule_fingerprint, MAX_MARGIN
from .confirmation import ConfirmationStore, OPERATIONS, fingerprint, fresh_rows, verify_rows, cancel_timers


def resolve_entry(hass, requested):
    entries = [entry for entry in hass.config_entries.async_entries(DOMAIN)
               if getattr(entry, "runtime_data", None) is not None and entry.state.value == "loaded"]
    if requested:
        entries = [entry for entry in entries if entry.entry_id == requested]
    if len(entries) != 1:
        raise APIError("Select one loaded TV Mosaic integration using entry_id")
    return entries[0]


def server_header(coordinator):
    data = coordinator.data if coordinator.last_update_success else None
    if data is None:
        return None
    total, free = data.total_space, data.avail_space
    return {"version": data.version,
            "free_gib": round(free / 1048576, 2) if free is not None and free >= 0 else None,
            "total_gib": round(total / 1048576, 2) if total is not None and total >= 0 else None,
            "used_gib": round((total-free) / 1048576, 2) if total is not None and free is not None and total >= free >= 0 else None,
            "tuners_detected": len(data.tuners),
            "tuners_configured": sum(t.state == "active" for t in data.tuners),
            "tuners_in_use": sum(t.status == "streaming" for t in data.tuners)}


@websocket_api.websocket_command({
    vol.Required("type"): f"{DOMAIN}/summary",
    vol.Optional("entry_id"): str,
})
@websocket_api.async_response
async def websocket_summary(hass, connection, msg):
    """Read the coordinator snapshot only; no new API request or tuner activity."""
    try:
        entry = resolve_entry(hass, msg.get("entry_id"))
        require_access(connection.user, entry.options, "summary", msg)
        coordinator = entry.runtime_data
        header = server_header(coordinator)
        tuners = []
        if header is not None:
            for tuner in coordinator.data.tuners:
                tuners.append({
                    "name": tuner.name, "state": tuner.state, "status": tuner.status,
                    "strength": tuner.aggregate("strength", "min"),
                    "quality": tuner.aggregate("quality", "min"),
                })
        connection.send_result(msg["id"], {"server": header, "tuners": tuners})
    except PermissionDenied as exc:
        connection.send_error(msg["id"], "unauthorized", str(exc))
    except APIError as exc:
        connection.send_error(msg["id"], "tvmosaic_error", str(exc))


@websocket_api.websocket_command({
    vol.Required("type"): f"{DOMAIN}/manage",
    vol.Required("action"): vol.In(("list", "prepare", "confirm", "execute")),
    vol.Required("operation"): vol.In(OPERATIONS),
    vol.Optional("entry_id"): str,
    vol.Optional("ids"): [vol.All(str, vol.Length(min=1, max=512))],
    vol.Optional("token"): vol.All(str, vol.Length(max=128)),
    vol.Optional("confirmation_slot"): vol.In((0, 2)),
})
@websocket_api.async_response
async def websocket_manage(hass, connection, msg):
    """List recordings and authorize each confirmation stage independently."""
    try:
        entry = resolve_entry(hass, msg.get("entry_id"))
        permissions = require_access(connection.user, entry.options, "manage", msg)
        coordinator = entry.runtime_data
        client = coordinator.client
        store = hass.data[DOMAIN]["confirmations"]
        user_id, entry_id = connection.user.id, entry.entry_id
        operation, action = msg["operation"], msg["action"]
        if action == "list":
            rows = await fresh_rows(client, operation)
            connection.send_result(msg["id"], {"entry_id": entry_id, "rows": [public_recording(r) for r in rows.values()], "server": server_header(coordinator), "permissions": permissions})
            return
        if action == "prepare":
            if operation == "stop" and len(msg.get("ids", [])) != 1:
                raise APIError("Stop exactly one recording")
            rows = await fresh_rows(client, operation)
            selected = verify_rows(rows, msg.get("ids", []), operation)
            token = store.issue(user_id, entry_id, operation, tuple(map(fingerprint, selected)), 1)
            connection.send_result(msg["id"], {"entry_id": entry_id, "token": token,
                                                "rows": [public_recording(r) for r in selected]})
            return
        if action == "confirm":
            record = store.consume(msg.get("token"), user_id, entry_id, operation, 1)
            token, slot = store.issue_final(user_id, entry_id, operation, record.fingerprints)
            connection.send_result(msg["id"], {"entry_id": entry_id, "token": token, "confirmation_slot": slot})
            return
        # The second confirmation is consumed before any awaited I/O. No replay or direct action.
        async with store.lock:
            record = store.consume(msg.get("token"), user_id, entry_id, operation, 2, msg.get("confirmation_slot"))
            rows = await fresh_rows(client, operation)
            selected = verify_rows(rows, [fp[0] for fp in record.fingerprints], operation, record.fingerprints)
            if operation == "cancel":
                results = await cancel_timers(client, selected)
            else:
                results = []
                for row in selected:
                    try:
                        if operation == "stop":
                            await client.request("stop_recording", object_id=row.id)
                        else:
                            await client.request("remove_object", object_id=row.id)
                    except APIError as exc:
                        results.append({"id": row.id, "title": row.title, "ok": False, "error": str(exc)})
                    else:
                        results.append({"id": row.id, "title": row.title, "ok": True})
            client._recordings_poll_at = None
        connection.send_result(msg["id"], {"entry_id": entry_id, "results": results})
    except PermissionDenied as exc:
        connection.send_error(msg["id"], "unauthorized", str(exc))
    except APIError as exc:
        connection.send_error(msg["id"], "tvmosaic_error", str(exc))


@websocket_api.websocket_command({
    vol.Required("type"): f"{DOMAIN}/playback",
    vol.Required("action"): vol.In(("live", "resume", "manual_resume", "diagnose_recording", "capabilities", "open", "close", "keepalive", "save", "cast_list", "cast_start", "cast_control", "external_list")),
    vol.Optional("entry_id"): str,
    vol.Optional("ids"): vol.All([vol.All(str, vol.Length(min=1, max=512))], vol.Length(max=50)),
    vol.Optional("kind"): vol.In(("recording", "live", "thumbnail")),
    vol.Optional("mode"): vol.In(("native", "transcoded")),
    vol.Optional("height", default=480): vol.In((480,720,1080)),
    vol.Optional("session"): vol.All(str, vol.Length(min=1,max=128)),
    vol.Optional("position"): vol.All(int, vol.Range(min=1, max=86400)),
    vol.Optional("expected_position"): vol.All(int, vol.Range(min=0, max=86400)),
    vol.Optional("sync", default=False): bool,
    vol.Optional("external", default=False): bool,
    vol.Optional("resume", default=True): bool,
    vol.Optional("replace", default=False): bool,
    vol.Optional("player"): vol.All(str, vol.Length(min=1,max=255)),
    vol.Optional("title"): vol.All(str, vol.Length(min=1,max=256)),
    vol.Optional("command"): vol.In(("play","pause","seek","stop","volume")),
    vol.Optional("value"): vol.Any(int,float),
})
@websocket_api.async_response
async def websocket_playback(hass, connection, msg):
    try:
        # HA's websocket envelope uses "id" for the request number, so media IDs
        # are always passed as a one-item "ids" list, never overloading the envelope.
        entry = resolve_entry(hass, msg.get("entry_id"))
        permissions = require_access(connection.user, entry.options, "playback", msg)
        coordinator, user = entry.runtime_data, connection.user.id
        client, store = coordinator.client, hass.data[DOMAIN]["playback"]
        action, token = msg["action"], msg.get("session")
        result = {"entry_id":entry.entry_id, "permissions": permissions}
        if action == "live":
            rows, epg = await client.live_channels()
            result.update(rows=rows, epg_available=epg, server=server_header(coordinator))
        elif action == "resume":
            ids = list(dict.fromkeys(msg.get("ids", [])))
            known = [rid for rid in ids if rid in client.archive_items]
            positions = await asyncio.gather(*(client.resume_position(rid) for rid in known))
            result["positions"] = dict(zip(known, positions))
        elif action == "manual_resume":
            ids = msg.get("ids", [])
            if len(ids) != 1:
                raise APIError("Select exactly one archived recording")
            result["position"] = await store.manual_resume(client, entry.entry_id, ids[0],
                msg.get("position"), msg.get("expected_position"))
        elif action == "diagnose_recording":
            ids = msg.get("ids", [])
            if len(ids) != 1:
                raise APIError("Select exactly one archived recording")
            result["diagnostic"] = await store.diagnose_recording(client, ids[0])
        elif action == "capabilities":
            caps = await client.request("get_streaming_capabilities")
            result["caps"] = {name:number(caps.findtext(name)) for name in
                              ("protocols","transcoders","pb_protocols","pb_transcoders")}
        elif action == "open":
            ids = msg.get("ids", [])
            if len(ids) != 1 or "kind" not in msg or "mode" not in msg:
                raise APIError("Specify exactly one media item and playback mode")
            result.update(await store.open(client,user,entry.entry_id,msg["kind"],ids[0],msg["mode"],msg["height"],msg.get("external", False)))
            if not permissions["direct_url"]:
                result.pop("url", None)
            if msg["sync"] and not msg.get("external", False) and msg["kind"] == "recording":
                session = store.owned(result["session"],user,entry.entry_id)
                await store.enable_resume(session)
                result.update(store.sync_info(session))
        elif action == "external_list":
            result["sessions"] = store.external_list(user, entry.entry_id)
        elif action == "cast_list":
            result.update(hass.data[DOMAIN]["cast"].listing(user,entry.entry_id))
            for key in ("players", "sessions"):
                result[key] = [row for row in result[key] if connection.user.permissions.check_entity(row["entity_id"], POLICY_CONTROL)]
        elif action == "cast_start":
            ids = msg.get("ids", [])
            if len(ids) != 1 or msg.get("kind") not in ("live","recording") or not msg.get("player"):
                raise APIError("Select exactly one recording or channel and one Google-Cast player")
            if not connection.user.permissions.check_entity(msg["player"], POLICY_CONTROL):
                raise PermissionDenied("Keine Berechtigung für dieses Cast-Gerät.")
            result["cast"] = await hass.data[DOMAIN]["cast"].start(
                client,user,entry.entry_id,msg["player"],msg["kind"],ids[0],
                msg.get("title","TV Mosaic"),msg["height"],msg["resume"],msg["replace"])
        elif action == "cast_control":
            session = store.owned(token,user,entry.entry_id)
            if not session.cast_entity or not connection.user.permissions.check_entity(session.cast_entity, POLICY_CONTROL):
                raise PermissionDenied("Keine Berechtigung für dieses Cast-Gerät.")
            result["cast"] = await hass.data[DOMAIN]["cast"].control(
                user,entry.entry_id,token,msg.get("command"),msg.get("value"))
        elif action == "keepalive":
            store.keepalive(token,user,entry.entry_id)
        elif action == "close":
            async with store.lock:
                session = store.owned(token,user,entry.entry_id)
                if session.cast_entity:
                    raise APIError("Use the TV remote stop control for Google Cast")
                if "position" in msg and session.sync_enabled:
                    try:
                        result["position"] = await store.save_resume(session,msg["position"])
                    except APIError as exc:
                        result["sync_message"] = str(exc)
                await store.close(session)
        elif action == "save":
            session = store.owned(token,user,entry.entry_id)
            if session.kind != "recording" or session.cast_entity or "position" not in msg:
                raise APIError("Only a local playing recording may save a position")
            result["position"] = await store.save_resume(session,msg["position"])
        connection.send_result(msg["id"],result)
    except PermissionDenied as exc:
        connection.send_error(msg["id"], "unauthorized", str(exc))
    except APIError as exc:
        connection.send_error(msg["id"], "tvmosaic_error", str(exc))


@websocket_api.websocket_command({
    vol.Required("type"): f"{DOMAIN}/series",
    vol.Optional("entry_id"): str,
})
@websocket_api.async_response
async def websocket_series(hass, connection, msg):
    """List recurring recording rules; changes use the separate guide command."""
    try:
        entry = resolve_entry(hass, msg.get("entry_id"))
        permissions = require_access(connection.user, entry.options, "series", msg)
        coordinator = entry.runtime_data
        rows, timers_available = await coordinator.client.list_series_schedules()
        connection.send_result(msg["id"], {
            "entry_id": entry.entry_id, "rows": rows,
            "timers_available": timers_available,
            "permissions": permissions,
            "server": server_header(coordinator),
        })
    except PermissionDenied as exc:
        connection.send_error(msg["id"], "unauthorized", str(exc))
    except APIError as exc:
        connection.send_error(msg["id"], "tvmosaic_error", str(exc))


@websocket_api.websocket_command({
    vol.Required("type"): f"{DOMAIN}/guide",
    vol.Required("action"): vol.In(("channels", "browse", "timeline", "search", "record", "series_prepare", "series_confirm", "series_execute")),
    vol.Optional("entry_id"): str,
    vol.Optional("query"): vol.All(str, vol.Length(min=3, max=128)),
    vol.Optional("scope"): vol.In(("title", "description", "all")),
    vol.Optional("channel_ids"): vol.All([vol.All(str, vol.Length(min=1, max=512))], vol.Length(min=1, max=12)),
    vol.Optional("channel_id"): vol.All(str, vol.Length(min=1, max=512)),
    vol.Optional("program_id"): vol.All(str, vol.Length(min=1, max=512)),
    vol.Optional("start"): vol.All(int, vol.Range(min=1, max=4102444800)),
    vol.Optional("title"): vol.All(str, vol.Length(min=1, max=1024)),
    vol.Optional("series", default=False): bool,
    vol.Optional("new_only", default=False): bool,
    vol.Optional("before", default=3): vol.All(int, vol.Range(min=0, max=MAX_MARGIN)),
    vol.Optional("after", default=5): vol.All(int, vol.Range(min=0, max=MAX_MARGIN)),
    vol.Optional("schedule_id"): vol.All(str, vol.Length(min=1, max=512)),
    vol.Optional("expected_active"): bool,
    vol.Optional("token"): vol.All(str, vol.Length(min=1, max=128)),
    vol.Optional("confirmation_slot"): vol.In((0, 2)),
})
@websocket_api.async_response
async def websocket_guide(hass, connection, msg):
    """Authorized EPG read, scheduling and two-stage series state changes."""
    try:
        entry = resolve_entry(hass, msg.get("entry_id"))
        permissions = require_access(connection.user, entry.options, "guide", msg)
        coordinator = entry.runtime_data
        guide = coordinator.guide
        store = hass.data[DOMAIN]["confirmations"]
        user, entry_id = connection.user.id, entry.entry_id
        action = msg["action"]
        result = {"entry_id": entry_id, "permissions": permissions}
        if action == "channels":
            result.update(channels=await guide.channels())
        elif action == "browse":
            rows, start, end, next_start = await guide.browse(msg.get("channel_id"), msg.get("start"))
            result.update(rows=rows, window_start=start, window_end=end, next_start=next_start,
                          server=server_header(coordinator))
        elif action == "timeline":
            channels, rows, start, end, next_start = await guide.timeline(msg.get("start"), msg["channel_ids"]) if "channel_ids" in msg else await guide.timeline(msg.get("start"))
            result.update(channels=channels, rows=rows, window_start=start, window_end=end, next_start=next_start,
                          server=server_header(coordinator))
        elif action == "search":
            rows, limited, fallback = await guide.search(msg.get("query"), msg.get("scope"), msg.get("channel_id"))
            result.update(rows=rows, limited=limited, fallback=fallback, server=server_header(coordinator))
        elif action == "record":
            if not all(key in msg for key in ("channel_id", "program_id", "start", "title")):
                raise APIError("Sendung nicht eindeutig angegeben.")
            async with store.lock:
                row = await guide.record(msg["channel_id"], msg["program_id"], msg["start"], msg["title"],
                                         msg["series"], msg["before"], msg["after"], msg["new_only"])
            result.update(title=row["title"], acknowledged=True)
        else:
            if "expected_active" not in msg:
                raise APIError("Aktuellen Serienstatus angeben.")
            expected = msg["expected_active"]
            operation = "series_pause" if expected else "series_resume"
            if action == "series_prepare":
                if not msg.get("schedule_id"):
                    raise APIError("Serienregel auswählen.")
                schedule, _, row = await guide.fresh_series(msg["schedule_id"], expected, display=True)
                # Show server-derived title, not a title supplied by the frontend.
                row["title"] = row["title"] or row["id"]
                token = store.issue(user, entry_id, operation,
                                    ((row["id"], schedule_fingerprint(schedule)),), 1)
                result.update(token=token, rows=[row])
            elif action == "series_confirm":
                record = store.consume(msg.get("token"), user, entry_id, operation, 1)
                token, slot = store.issue_final(user, entry_id, operation, record.fingerprints)
                result.update(token=token, confirmation_slot=slot)
            else:
                async with store.lock:
                    record = store.consume(msg.get("token"), user, entry_id, operation, 2, msg.get("confirmation_slot"))
                    sid, fingerprint = record.fingerprints[0]
                    observed = await guide.change_series(sid, expected, fingerprint)
                result.update(acknowledged=True, observed=observed)
        connection.send_result(msg["id"], result)
    except PermissionDenied as exc:
        connection.send_error(msg["id"], "unauthorized", str(exc))
    except APIError as exc:
        connection.send_error(msg["id"], "tvmosaic_error", str(exc))


class PlaybackView(HomeAssistantView):
    url = PREFIX + "/{token}/{key}"
    name = "api:tvmosaic_monitor:playback"
    # Browser media elements cannot send HA's bearer header. The separate
    # cryptographic session capability is issued only over authorized, authenticated WS.
    requires_auth = False

    def __init__(self, store):
        self.store = store

    def register(self,hass,app,router):
        # The capability endpoint handles its own CORS, including Range preflight.
        # Avoid registering duplicate OPTIONS routes through HA's global CORS setup.
        from homeassistant.components.http.view import request_handler_factory
        routes = [(method, self.url, handler) for method, handler in
                  (("get", self.get), ("options", self.options))]
        routes += [(method, self.url + "/stream.ts", self.external)
                   for method in ("get", "head")]
        routes.append(("get", self.url + "/stream.m3u", self.playlist))
        return [router.add_route(method, path, request_handler_factory(hass, self, handler))
                for method, path, handler in routes]

    async def get(self, request, token, key):
        return await serve_media(self.store,request,token,key)

    async def external(self, request, token, key):
        return await serve_media(self.store, request, token, key, external=True)

    async def playlist(self, request, token, key):
        return external_playlist(self.store, request, token, key)

    async def options(self, request, token, key):
        session, _ = self.store.lookup(token,key)
        if not session.cast_entity:
            raise web.HTTPNotFound()
        return web.Response(status=204, headers=cast_cors_headers(session))


async def async_setup_management(hass):
    from pathlib import Path
    from homeassistant.components.http import StaticPathConfig

    hass.data.setdefault(DOMAIN, {})["confirmations"] = ConfirmationStore()
    await hass.http.async_register_static_paths([
        StaticPathConfig(f"/{DOMAIN}/recordings-card.js", str(Path(__file__).parent / "recordings-card.js"), False),
        StaticPathConfig(f"/{DOMAIN}/recordings-card-0.7.1.js", str(Path(__file__).parent / "recordings-card.js"), False),
        StaticPathConfig(f"/{DOMAIN}/recordings-card-0.8.0.js", str(Path(__file__).parent / "recordings-card.js"), False),
        StaticPathConfig(f"/{DOMAIN}/recordings-card-0.8.1.js", str(Path(__file__).parent / "recordings-card.js"), False),
        StaticPathConfig(f"/{DOMAIN}/recordings-card-0.8.2.js", str(Path(__file__).parent / "recordings-card.js"), False),
        StaticPathConfig(f"/{DOMAIN}/recordings-card-0.8.3.js", str(Path(__file__).parent / "recordings-card.js"), False),
        StaticPathConfig(f"/{DOMAIN}/recordings-card-0.8.4.js", str(Path(__file__).parent / "recordings-card.js"), False),
        StaticPathConfig(f"/{DOMAIN}/recordings-card-0.8.5.js", str(Path(__file__).parent / "recordings-card.js"), False),
        StaticPathConfig(f"/{DOMAIN}/recordings-card-0.8.6.js", str(Path(__file__).parent / "recordings-card.js"), False),
        StaticPathConfig(f"/{DOMAIN}/recordings-card-0.8.7.js", str(Path(__file__).parent / "recordings-card.js"), False),
        StaticPathConfig(f"/{DOMAIN}/recordings-card-0.8.8.js", str(Path(__file__).parent / "recordings-card.js"), False),
        StaticPathConfig(f"/{DOMAIN}/recordings-card-0.8.9.js", str(Path(__file__).parent / "recordings-card.js"), False),
        StaticPathConfig(f"/{DOMAIN}/recordings-card-0.8.10.js", str(Path(__file__).parent / "recordings-card.js"), False),
        StaticPathConfig(f"/{DOMAIN}/recordings-card-0.8.11.js", str(Path(__file__).parent / "recordings-card.js"), False),
        StaticPathConfig(f"/{DOMAIN}/recordings-card-0.8.12.js", str(Path(__file__).parent / "recordings-card.js"), False),
        StaticPathConfig(f"/{DOMAIN}/recordings-card-0.8.13.js", str(Path(__file__).parent / "recordings-card.js"), False),
        StaticPathConfig(f"/{DOMAIN}/recordings-card-0.8.14.js", str(Path(__file__).parent / "recordings-card.js"), False),
        StaticPathConfig(f"/{DOMAIN}/recordings-card-0.8.15.js", str(Path(__file__).parent / "recordings-card.js"), False),
        StaticPathConfig(f"/{DOMAIN}/recordings-card-1.0.0-rc.1.js", str(Path(__file__).parent / "recordings-card.js"), False),
        StaticPathConfig(f"/{DOMAIN}/recordings-card-1.0.0-rc.2.js", str(Path(__file__).parent / "recordings-card.js"), False),
        StaticPathConfig(f"/{DOMAIN}/recordings-card-1.0.0-rc.3.js", str(Path(__file__).parent / "recordings-card.js"), False),
        StaticPathConfig(f"/{DOMAIN}/hls-light-1.6.13.js", str(Path(__file__).parent / "vendor" / "hls-light-1.6.13.js"), True),
        StaticPathConfig(f"/{DOMAIN}/mpegts-1.8.2.js", str(Path(__file__).parent / "vendor" / "mpegts-1.8.2.js"), True),
    ])
    websocket_api.async_register_command(hass, websocket_summary)
    websocket_api.async_register_command(hass, websocket_manage)
    websocket_api.async_register_command(hass, websocket_playback)
    websocket_api.async_register_command(hass, websocket_series)
    websocket_api.async_register_command(hass, websocket_guide)
    store = hass.data[DOMAIN]["playback"] = PlaybackStore()
    hass.http.register_view(PlaybackView(store))

    def cast_entities():
        return {entry.entity_id for entry in er.async_get(hass).entities.values()
                if entry.platform == "cast" and entry.entity_id.startswith("media_player.") and not entry.disabled_by}

    async def cast_invoke(entity, action, data, user):
        account = await hass.auth.async_get_user(user)
        if account is None or not account.is_active or not account.permissions.check_entity(entity, POLICY_CONTROL):
            raise PermissionDenied("Keine Berechtigung für dieses Cast-Gerät.")
        await hass.services.async_call("media_player",action,{"entity_id":entity,**data},
                                      blocking=True,context=Context(user_id=user))

    def cast_base_url():
        try:
            return get_url(hass, allow_external=False, allow_cloud=False, prefer_external=False)
        except NoURLAvailableError as exc:
            raise APIError("Bitte eine interne Home-Assistant-URL für Google Cast konfigurieren.") from exc

    caster = hass.data[DOMAIN]["cast"] = CastController(
        store,hass.states.get,cast_entities,cast_invoke,cast_base_url,
        seek_flag=MediaPlayerEntityFeature.SEEK,pause_flag=MediaPlayerEntityFeature.PAUSE,
        volume_flag=MediaPlayerEntityFeature.VOLUME_SET,stop_flag=MediaPlayerEntityFeature.STOP)
    async def poll_cast(_now):
        await caster.poll()
    async_track_time_interval(hass,poll_cast,timedelta(seconds=5))
    async def reap(_now):
        async with store.lock:
            await store.reap()
    async_track_time_interval(hass, reap, timedelta(seconds=30))
    async def shutdown(_event):
        for entry_id in {s.entry_id for s in store.sessions.values()}:
            await caster.close_entry(entry_id)
            await store.close_entry(entry_id)
    hass.bus.async_listen_once("homeassistant_stop", shutdown)

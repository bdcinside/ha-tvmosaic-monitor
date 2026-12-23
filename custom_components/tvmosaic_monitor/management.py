"""Authenticated, two-stage recording management. No public deletion services."""
from __future__ import annotations

from datetime import timedelta
import asyncio

from homeassistant.components.http import HomeAssistantView
from homeassistant.helpers.event import async_track_time_interval

import voluptuous as vol
from homeassistant.components import websocket_api

from .api import APIError, public_recording, number
from .const import DOMAIN

from .playback import PlaybackStore, serve_media, PREFIX
from .confirmation import ConfirmationStore, OPERATIONS, allowed, fingerprint, fresh_rows, verify_rows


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
    """Only HA administrators may list or change recordings."""
    if not connection.user.is_admin:
        connection.send_error(msg["id"], "unauthorized", "Administrator access required")
        return
    try:
        entry = resolve_entry(hass, msg.get("entry_id"))
        coordinator = entry.runtime_data
        client = coordinator.client
        store = hass.data[DOMAIN]["confirmations"]
        user_id, entry_id = connection.user.id, entry.entry_id
        operation, action = msg["operation"], msg["action"]
        if action == "list":
            rows = await fresh_rows(client, operation)
            connection.send_result(msg["id"], {"entry_id": entry_id, "rows": [public_recording(r) for r in rows.values()], "server": server_header(coordinator)})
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
            results = []
            for row in selected:
                try:
                    if operation == "cancel":
                        if not allowed(row, operation):
                            raise APIError("Recording may already have started; not cancelled")
                        await client.request("remove_recording", recording_id=row.id)
                    elif operation == "stop":
                        await client.request("stop_recording", object_id=row.id)
                    else:
                        await client.request("remove_object", object_id=row.id)
                except APIError as exc:
                    results.append({"id": row.id, "title": row.title, "ok": False, "error": str(exc)})
                else:
                    results.append({"id": row.id, "title": row.title, "ok": True})
            client._recordings_poll_at = None
        connection.send_result(msg["id"], {"entry_id": entry_id, "results": results})
    except APIError as exc:
        connection.send_error(msg["id"], "tvmosaic_error", str(exc))


@websocket_api.websocket_command({
    vol.Required("type"): f"{DOMAIN}/playback",
    vol.Required("action"): vol.In(("live", "resume", "capabilities", "open", "close", "keepalive", "save")),
    vol.Optional("entry_id"): str,
    vol.Optional("ids"): vol.All([vol.All(str, vol.Length(min=1, max=512))], vol.Length(max=50)),
    vol.Optional("kind"): vol.In(("recording", "live", "thumbnail")),
    vol.Optional("mode"): vol.In(("native", "transcoded")),
    vol.Optional("height", default=720): vol.In((480,720,1080)),
    vol.Optional("session"): vol.All(str, vol.Length(min=1,max=128)),
    vol.Optional("position"): vol.All(int, vol.Range(min=1, max=86400)),
})
@websocket_api.async_response
async def websocket_playback(hass, connection, msg):
    if not connection.user.is_admin:
        connection.send_error(msg["id"], "unauthorized", "Administrator access required")
        return
    try:
        # HA's websocket envelope uses "id" for the request number, so media IDs
        # are always passed as a one-item "ids" list, never overloading the envelope.
        entry = resolve_entry(hass, msg.get("entry_id"))
        coordinator, user = entry.runtime_data, connection.user.id
        client, store = coordinator.client, hass.data[DOMAIN]["playback"]
        action, token = msg["action"], msg.get("session")
        result = {"entry_id":entry.entry_id}
        if action == "live":
            rows, epg = await client.live_channels()
            result.update(rows=rows, epg_available=epg, server=server_header(coordinator))
        elif action == "resume":
            ids = list(dict.fromkeys(msg.get("ids", [])))
            known = [rid for rid in ids if rid in client.archive_items]
            positions = await asyncio.gather(*(client.resume_position(rid) for rid in known))
            result["positions"] = dict(zip(known, positions))
        elif action == "capabilities":
            caps = await client.request("get_streaming_capabilities")
            result["caps"] = {name:number(caps.findtext(name)) for name in
                              ("protocols","transcoders","pb_protocols","pb_transcoders")}
        elif action == "open":
            ids = msg.get("ids", [])
            if len(ids) != 1 or "kind" not in msg or "mode" not in msg:
                raise APIError("Specify exactly one media item and playback mode")
            result.update(await store.open(client,user,entry.entry_id,msg["kind"],ids[0],msg["mode"],msg["height"]))
        elif action == "keepalive":
            store.keepalive(token,user,entry.entry_id)
        elif action == "close":
            async with store.lock:
                session = store.owned(token,user,entry.entry_id)
                await store.close(session)
        elif action == "save":
            session = store.owned(token,user,entry.entry_id)
            if session.kind != "recording" or "position" not in msg:
                raise APIError("Only a playing recording may save a position")
            await client.set_resume_position(session.object_id,msg["position"])
            result["position"] = msg["position"]
        connection.send_result(msg["id"],result)
    except APIError as exc:
        connection.send_error(msg["id"], "tvmosaic_error", str(exc))


@websocket_api.websocket_command({
    vol.Required("type"): f"{DOMAIN}/series",
    vol.Optional("entry_id"): str,
})
@websocket_api.async_response
async def websocket_series(hass, connection, msg):
    """Read-only list of recurring recording rules. No schedule mutations."""
    if not connection.user.is_admin:
        connection.send_error(msg["id"], "unauthorized", "Administrator access required")
        return
    try:
        entry = resolve_entry(hass, msg.get("entry_id"))
        coordinator = entry.runtime_data
        rows, timers_available = await coordinator.client.list_series_schedules()
        connection.send_result(msg["id"], {
            "entry_id": entry.entry_id, "rows": rows,
            "timers_available": timers_available,
            "server": server_header(coordinator),
        })
    except APIError as exc:
        connection.send_error(msg["id"], "tvmosaic_error", str(exc))


class PlaybackView(HomeAssistantView):
    url = PREFIX + "/{token}/{key}"
    name = "api:tvmosaic_monitor:playback"
    # Browser media elements cannot send HA's bearer header. The separate
    # cryptographic session capability is issued only over administrator WS.
    requires_auth = False

    def __init__(self, store):
        self.store = store

    async def get(self, request, token, key):
        return await serve_media(self.store,request,token,key)


async def async_setup_management(hass):
    from pathlib import Path
    from homeassistant.components.http import StaticPathConfig

    hass.data.setdefault(DOMAIN, {})["confirmations"] = ConfirmationStore()
    await hass.http.async_register_static_paths([
        StaticPathConfig(f"/{DOMAIN}/recordings-card.js", str(Path(__file__).parent / "recordings-card.js"), False)
    ])
    websocket_api.async_register_command(hass, websocket_manage)
    websocket_api.async_register_command(hass, websocket_playback)
    websocket_api.async_register_command(hass, websocket_series)
    store = hass.data[DOMAIN]["playback"] = PlaybackStore()
    hass.http.register_view(PlaybackView(store))
    async def reap(_now):
        async with store.lock:
            await store.reap()
    async_track_time_interval(hass, reap, timedelta(seconds=30))
    async def shutdown(_event):
        for entry_id in {s.entry_id for s in store.sessions.values()}:
            await store.close_entry(entry_id)
    hass.bus.async_listen_once("homeassistant_stop", shutdown)

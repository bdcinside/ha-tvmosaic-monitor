"""Authenticated, two-stage recording management. No public deletion services."""
from __future__ import annotations

from dataclasses import asdict

import voluptuous as vol
from homeassistant.components import websocket_api

from .api import APIError
from .const import DOMAIN

from .confirmation import ConfirmationStore, OPERATIONS, fingerprint, fresh_rows, verify_rows


@websocket_api.websocket_command({
    vol.Required("type"): f"{DOMAIN}/manage",
    vol.Required("action"): vol.In(("list", "prepare", "confirm", "execute")),
    vol.Required("operation"): vol.In(OPERATIONS),
    vol.Optional("entry_id"): str,
    vol.Optional("ids"): [vol.All(str, vol.Length(min=1, max=512))],
    vol.Optional("token"): vol.All(str, vol.Length(max=128)),
    vol.Optional("confirmation_text"): vol.All(str, vol.Length(max=32)),
})
@websocket_api.async_response
async def websocket_manage(hass, connection, msg):
    """Only HA administrators may list or change recordings."""
    if not connection.user.is_admin:
        connection.send_error(msg["id"], "unauthorized", "Administrator access required")
        return
    try:
        entries = [
            entry for entry in hass.config_entries.async_entries(DOMAIN)
            if getattr(entry, "runtime_data", None) is not None
            and entry.state.value == "loaded"
        ]
        requested = msg.get("entry_id")
        if requested:
            entries = [entry for entry in entries if entry.entry_id == requested]
        if len(entries) != 1:
            raise APIError("Select one loaded TV Mosaic integration using entry_id")
        entry = entries[0]
        coordinator = entry.runtime_data
        client = coordinator.client
        store = hass.data[DOMAIN]["confirmations"]
        user_id, entry_id = connection.user.id, entry.entry_id
        operation, action = msg["operation"], msg["action"]
        if action == "list":
            rows = await fresh_rows(client, operation)
            connection.send_result(msg["id"], {"entry_id": entry_id, "rows": [asdict(r) for r in rows.values()]})
            return
        if action == "prepare":
            if operation in ("cancel", "stop") and len(msg.get("ids", [])) != 1:
                raise APIError("Cancel or stop exactly one recording")
            rows = await fresh_rows(client, operation)
            selected = verify_rows(rows, msg.get("ids", []), operation)
            token = store.issue(user_id, entry_id, operation, tuple(map(fingerprint, selected)), 1)
            connection.send_result(msg["id"], {"entry_id": entry_id, "token": token,
                                                "rows": [asdict(r) for r in selected]})
            return
        if action == "confirm":
            record = store.consume(msg.get("token"), user_id, entry_id, operation, 1)
            token = store.issue(user_id, entry_id, operation, record.fingerprints, 2)
            connection.send_result(msg["id"], {"entry_id": entry_id, "token": token})
            return
        # The second confirmation is consumed before any awaited I/O. No replay or direct action.
        word = {"delete": "LÖSCHEN", "stop": "STOPPEN", "cancel": "STORNIEREN"}[operation]
        if msg.get("confirmation_text", "").strip().upper() != word:
            raise APIError("Final confirmation word is missing or incorrect")
        async with store.lock:
            record = store.consume(msg.get("token"), user_id, entry_id, operation, 2)
            rows = await fresh_rows(client, operation)
            selected = verify_rows(rows, [fp[0] for fp in record.fingerprints], operation, record.fingerprints)
            results = []
            for row in selected:
                try:
                    if operation == "cancel":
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


async def async_setup_management(hass):
    from pathlib import Path
    from homeassistant.components.http import StaticPathConfig

    hass.data.setdefault(DOMAIN, {})["confirmations"] = ConfirmationStore()
    await hass.http.async_register_static_paths([
        StaticPathConfig(f"/{DOMAIN}/recordings-card.js", str(Path(__file__).parent / "recordings-card.js"), False)
    ])
    websocket_api.async_register_command(hass, websocket_manage)

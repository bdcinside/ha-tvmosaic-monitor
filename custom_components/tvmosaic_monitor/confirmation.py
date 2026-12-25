"""Single-use staged recording confirmations and target validation."""
from __future__ import annotations

import asyncio
from dataclasses import dataclass
import secrets
import time

from .api import APIError

MAX_BATCH = 100
TOKEN_TTL = 180
OPERATIONS = ("cancel", "delete", "stop")


@dataclass(frozen=True)
class Confirmation:
    user_id: str
    entry_id: str
    operation: str
    fingerprints: tuple[tuple, ...]
    expires: float
    stage: int
    confirmation_slot: int | None = None


class ConfirmationStore:
    """Single-use, account/entry-bound tokens, valid for one short-lived stage."""
    def __init__(self):
        self.tokens = {}
        self.lock = asyncio.Lock()

    def issue(self, user_id, entry_id, operation, fingerprints, stage, confirmation_slot=None):
        if stage == 2 and confirmation_slot not in (0, 2):
            raise APIError("Final confirmation must move away from the first button")
        now = time.monotonic()
        self.tokens = {k: v for k, v in self.tokens.items() if v.expires > now}
        if len(self.tokens) >= 100:
            raise APIError("Too many pending confirmations")
        token = secrets.token_urlsafe(32)
        self.tokens[token] = Confirmation(user_id, entry_id, operation, fingerprints, now + TOKEN_TTL, stage, confirmation_slot)
        return token

    def issue_final(self, user_id, entry_id, operation, fingerprints):
        # The first-stage Weiter button always occupies slot 1 (middle).
        slot = secrets.choice((0, 2))
        return self.issue(user_id, entry_id, operation, fingerprints, 2, slot), slot

    def consume(self, token, user_id, entry_id, operation, stage, confirmation_slot=None):
        record = self.tokens.get(token)
        if (record is None or record.expires <= time.monotonic() or record.user_id != user_id
                or record.entry_id != entry_id or record.operation != operation or record.stage != stage):
            raise APIError("Confirmation invalid or expired; start again")
        del self.tokens[token]
        if stage == 2 and (type(confirmation_slot) is not int or confirmation_slot != record.confirmation_slot):
            raise APIError("Final confirmation button is missing or incorrect; start again")
        return record


def fingerprint(row):
    return (row.id, row.start, row.title, row.channel)


def allowed(row, operation):
    if operation == "cancel":
        start = row.recording_start if row.recording_start is not None else row.start
        return row.can_cancel and start > time.time()
    if operation == "delete":
        return row.can_delete
    return row.state == 0


async def fresh_rows(client, operation):
    rows = await (client.list_management_timers() if operation == "cancel" else client.list_archive())
    if operation == "stop":
        rows = [row for row in rows if row.state == 0]
    return {row.id: row for row in rows}


def verify_rows(rows, ids, operation, expected=None):
    if not ids or len(ids) > MAX_BATCH or len(set(ids)) != len(ids):
        raise APIError("Select between 1 and 100 distinct recordings")
    selection = []
    for rid in ids:
        row = rows.get(rid)
        if row is None or not allowed(row, operation):
            raise APIError("A recording is missing or is no longer eligible; refresh and try again")
        selection.append(row)
    if expected is not None and tuple(map(fingerprint, selection)) != expected:
        raise APIError("A recording changed after confirmation; refresh and try again")
    return selection



async def cancel_timers(client, selected):
    """Cancel only the confirmed timer IDs, then reconcile rejected writes once.

    A generic TV Mosaic error (including 1000) is not evidence that a timer
    has disappeared. Only an independent successful list read can establish
    that it is no longer listed. Do not retry writes or modify series rules.
    """
    results, uncertain = [], []
    for row in selected:
        result = {"id": row.id, "title": row.title, "ok": False}
        results.append(result)
        if not allowed(row, "cancel"):
            result["error"] = "Aufnahme könnte bereits begonnen haben; nicht storniert."
            continue
        try:
            await client.request("remove_recording", recording_id=row.id)
        except APIError as exc:
            result["error"] = str(exc)
            uncertain.append((row, result))
        else:
            result["ok"] = True
    if not uncertain:
        return results
    try:
        fresh = await fresh_rows(client, "cancel")
    except APIError:
        # Keep the original error; inability to list is not proof of absence.
        for _, result in uncertain:
            result["error"] += " · Erneute Prüfung fehlgeschlagen."
        return results
    for row, result in uncertain:
        # A timer that may have started is no longer in the future list. Its
        # disappearance is not evidence of cancellation. Also retain errors
        # when the same broadcast is still listed under a replacement ID.
        if not allowed(row, "cancel"):
            result["error"] += " · Aktueller Status nicht eindeutig."
        elif row.id in fresh or any(
            other.start == row.start and other.channel == row.channel
            for other in fresh.values()
        ):
            result["error"] += " · Termin weiterhin vom Server gemeldet."
        else:
            result["ok"] = True
            result["outcome"] = "not_listed"
            # Preserve the API's actual response separately from the verified
            # absence; the UI must not claim the server acknowledged the write.
    return results

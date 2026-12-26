"""Bounded EPG search and explicitly requested scheduling. No schedule deletion."""
from __future__ import annotations

import asyncio
from dataclasses import asdict
import hashlib
import re
import time
import unicodedata
from xml.etree import ElementTree as ET

from .api import (
    APIError, AuthError, ResponseTooLarge, editorial_metadata, extract_episode_title, description_lines,
    flag, number, positive, program_details, parse_series_schedules,
    active_epg_schedule_keys, has_epg_schedule, cancelled_series_occurrence,
)

GUIDE_LIMIT = 1000
GUIDE_FALLBACK_DAYS = 28
GUIDE_WINDOW = 24 * 3600
GUIDE_BROWSE_WINDOW = 48 * 3600
GUIDE_TIMELINE_WINDOW = 6 * 3600  # legacy clients
GUIDE_TIMELINE_BLOCK = 12 * 3600
GUIDE_TIMELINE_CHANNELS = 12
GUIDE_TIMELINE_LIMIT = 4000
GUIDE_TIMEOUT = 45
MAX_MARGIN = 120
KEEP_VALUES = (0, 1, 2, 3, 4, 5, 6, 7, 10)


def comparable(text):
    return "".join(c for c in unicodedata.normalize("NFKC", text or "").casefold() if c.isalnum())


def search_term(query):
    if not isinstance(query, str) or len(query) > 128:
        raise APIError("Suchbegriff muss zwischen 3 und 128 Zeichen enthalten.")
    # Do not let typed # or quotes change the server's search mode.
    query = re.sub(r'[#"]', " ", query).strip()
    if len(comparable(query)) < 3:
        raise APIError("Mindestens drei Buchstaben oder Ziffern eingeben.")
    return query


def channel_index(channels):
    return {
        cid: c for c in channels.findall("channel")
        if (cid := c.findtext("channel_id")) and number(c.findtext("channel_type")) == 0
    }


def guide_row(channel, program):
    cid, pid = channel.findtext("channel_id"), program.findtext("program_id")
    start, duration = positive(program.findtext("start_time")), positive(program.findtext("duration"))
    title = program.findtext("name")
    if not (cid and pid and start and duration and title and title.strip()):
        return None
    year, source, season, episode = editorial_metadata(program)
    episode_title, episode_source = extract_episode_title(program, title)
    return {
        "id": f"{len(cid)}:{cid}:{pid}:{start}", "channel_id": cid, "program_id": pid,
        "channel": channel.findtext("channel_name") or cid,
        "live_stream_id": channel.findtext("channel_dvblink_id") or None,
        "title": title, "start": start, "end": start + duration,
        "duration_seconds": duration, "episode_title": episode_title,
        "episode_title_source": episode_source, "production_year": year,
        "production_year_source": source, "season": season, "episode": episode,
        "genre": program.findtext("categories"),
        "genre_flags": [tag for tag in ("movie", "news", "sports", "documentary", "show", "reality",
                                        "entertainment", "series", "music", "children")
                        if flag(program, "cat_" + tag) is True], "details": asdict(program_details(program)),
        "locked": flag(channel, "channel_child_lock") is True,
        "scheduled": flag(program, "is_record") is True,
        "series_capable": flag(program, "is_series") is True,
        "series_recorded": flag(program, "is_repeat_record") is True,
        "series_cancelled": cancelled_series_occurrence(program),
        "conflict": flag(program, "is_record_conflict") is True,
    }


def parse_guide(channels, epg, query, scope, now, limit=GUIDE_LIMIT,
                channel_id=None, window_start=None, window_end=None):
    names, q = channel_index(channels), comparable(query)
    rows, seen, raw_count = [], set(), 0
    for group in epg.findall("channel_epg"):
        cid = group.findtext("channel_id")
        if channel_id is not None and cid not in ([channel_id] if isinstance(channel_id, str) else channel_id):
            continue
        for program in group.findall("dvblink_epg/program"):
            raw_count += 1
            if cid not in names:
                continue
            # Match before building expensive display metadata; the fallback
            # reads all programmes in a window, not just keyword hits.
            title = comparable(program.findtext("name"))
            desc = comparable("\n".join(description_lines(program))) if scope != "title" else ""
            if query is not None and not ((scope in ("title", "all") and q in title) or
                    (scope in ("description", "all") and q in desc)):
                continue
            row = guide_row(names[cid], program)
            if row is None or row["end"] <= now or row["id"] in seen:
                continue
            if ((window_start is not None and row["end"] <= window_start) or
                    (window_end is not None and row["start"] >= window_end)):
                continue
            rows.append(row)
            seen.add(row["id"])
    rows.sort(key=lambda r: (r["start"], r["channel"].casefold(), r["id"]))
    return rows[:limit], raw_count > limit


def margin_minutes(value):
    if type(value) is not int or not 0 <= value <= MAX_MARGIN:
        raise APIError(f"Vorlauf und Nachlauf müssen ganze Minuten zwischen 0 und {MAX_MARGIN} sein.")
    return str(value * 60)


def new_schedule_fields(row, series, before, after, new_only=False):
    if type(series) is not bool or type(new_only) is not bool:
        raise APIError("Ungültige Aufnahmeoption.")
    fields = {
        "active": "true", "force_add": "false", "priority": "0",
        "margine_before": margin_minutes(before), "margine_after": margin_minutes(after),
    }
    by_epg = ET.Element("by_epg")
    options = {
        "channel_id": row["channel_id"], "program_id": row["program_id"],
        "repeat": "true" if series else "false",
        "new_only": "true" if series and new_only else "false",
        "day_mask": "0", "start_before": "-1", "start_after": "-1",
        "recordings_to_keep": "0",
    }
    for key, value in options.items():
        ET.SubElement(by_epg, key).text = value
    fields["by_epg"] = by_epg
    return fields


def explicit_bool(node, key):
    value = node.findtext(key)
    if value is None:
        return None
    value = value.strip().lower()
    if value in ("true", "1", "yes", ""):
        return True
    if value in ("false", "0", "no"):
        return False
    return None


def schedule_fields(schedule, active):
    """Preserve existing scheduling options; refuse ambiguous/incomplete rules."""
    options = [(kind, schedule.find(kind)) for kind in ("by_epg", "manual", "by_pattern")
               if schedule.find(kind) is not None]
    if len(options) != 1:
        raise APIError("Unbekannter Serienregeltyp.")
    kind, rule = options[0]
    day_mask = number(rule.findtext("day_mask"))
    if kind == "by_epg" and explicit_bool(rule, "repeat") is not True:
        raise APIError("Dies ist keine Serienregel.")
    if kind == "manual" and not (day_mask and day_mask > 0):
        raise APIError("Dies ist keine wiederkehrende Zeitregel.")
    priority, keep = number(schedule.findtext("priority")), number(rule.findtext("recordings_to_keep"))
    start_before = -1 if kind == "manual" else number(rule.findtext("start_before"))
    start_after = -1 if kind == "manual" else number(rule.findtext("start_after"))
    sid = schedule.findtext("schedule_id")
    if (not sid or priority not in (-1, 0, 1) or keep not in KEEP_VALUES or
            day_mask is None or not 0 <= day_mask <= 255 or
            start_before is None or not -1 <= start_before <= 86400 or
            start_after is None or not -1 <= start_after <= 86400 or
            explicit_bool(schedule, "active") is None):
        raise APIError("Serienregel enthält nicht alle benötigten Einstellungen; unverändert belassen.")
    new_only = explicit_bool(rule, "new_only")
    if kind == "by_epg" and rule.find("new_only") is not None and new_only is None:
        raise APIError("Unbekannte Serienoption; unverändert belassen.")
    fields = {
        "schedule_id": sid, "active": "true" if active else "false",
        "priority": str(priority), "new_only": "true" if new_only is True else "false",
        "day_mask": str(day_mask), "start_before": str(start_before), "start_after": str(start_after),
        "recordings_to_keep": str(keep),
        # -1 is documented as keep the existing margin for update_schedule.
        "margine_before": "-1", "margine_after": "-1",
    }
    targets = schedule.find("targets")
    if targets is not None:
        fields["targets"] = ET.fromstring(ET.tostring(targets))
    return fields


def schedule_fingerprint(schedule):
    return hashlib.sha256(ET.tostring(schedule, encoding="utf-8")).hexdigest()


class GuideManager:
    """One manager per integration entry, with bounded search and duplicate guard."""
    def __init__(self, client):
        self.client = client
        self.search_lock = asyncio.Lock()
        self.recent = {}

    @staticmethod
    def channel_filter(channel_id):
        if channel_id is None:
            return {}
        ids = ET.Element("channels_ids")
        for cid in ([channel_id] if isinstance(channel_id, str) else channel_id):
            ET.SubElement(ids, "channel_id").text = cid
        return {"channels_ids": ids}

    async def channels(self):
        channels = channel_index(await self.client.request("get_channels"))
        rows = [{"id": cid, "name": c.findtext("channel_name") or cid,
                 "number": number(c.findtext("channel_number"))}
                for cid, c in channels.items()]
        return sorted(rows, key=lambda r: (r["number"] is None, r["number"] or 0, r["name"].casefold(), r["id"]))

    async def browse(self, channel_id, start=None):
        """One selected TV sender; bounded 48h window, no write or tuning."""
        if not isinstance(channel_id, str) or not channel_id:
            raise APIError("Einen TV-Sender auswählen.")
        now = int(time.time())
        horizon = now + GUIDE_FALLBACK_DAYS * 86400
        if start is not None and (type(start) is not int or start >= horizon):
            raise APIError("Programmübersicht ist auf die nächsten 28 Tage begrenzt.")
        start = max(now - 1, start if start is not None else now - 1)
        end = min(start + GUIDE_BROWSE_WINDOW, horizon)
        async with self.search_lock:
            channels = await self.client.request("get_channels")
            if channel_id not in channel_index(channels):
                raise APIError("Der ausgewählte TV-Sender ist nicht verfügbar.")
            try:
                keys = active_epg_schedule_keys(await self.client.request("get_schedules"))
            except AuthError:
                raise
            except APIError:
                keys = None
            rows = {}
            try:
                async with asyncio.timeout(GUIDE_TIMEOUT):
                    async for epg in self.read_window(start, end, channel_id):
                        matches, _ = parse_guide(channels, epg, None, "all", now, GUIDE_LIMIT + 1,
                                                 channel_id, start, end)
                        for row in matches:
                            rows[row["id"]] = row
                        if len(rows) > GUIDE_LIMIT:
                            raise APIError("Zu viele Sendungen in diesem Zeitfenster.")
            except TimeoutError as exc:
                raise APIError("Programmübersicht konnte nicht vollständig geladen werden.") from exc
            ordered = sorted(rows.values(), key=lambda r: (r["start"], r["id"]))
            self.mark_scheduled(ordered, keys)
            return ordered, start, end, end if end < horizon else None

    async def timeline(self, start=None, channel_ids=None):
        """Read a bounded twelve-hour block for at most twelve TV channels.

        Old clients without channel_ids keep the six-hour contract.
        """
        if channel_ids is not None and (not isinstance(channel_ids, list) or
                not 1 <= len(channel_ids) <= GUIDE_TIMELINE_CHANNELS or
                any(not isinstance(cid, str) or not cid for cid in channel_ids) or
                len(set(channel_ids)) != len(channel_ids)):
            raise APIError("Ungültige Sendergruppe.")
        now = int(time.time())
        window = GUIDE_TIMELINE_BLOCK if channel_ids is not None else GUIDE_TIMELINE_WINDOW
        step = GUIDE_TIMELINE_BLOCK if channel_ids is not None else 1800
        earliest = now // step * step
        horizon = now + GUIDE_FALLBACK_DAYS * 86400
        if start is not None and (type(start) is not int or start >= horizon):
            raise APIError("Programmübersicht ist auf die nächsten 28 Tage begrenzt.")
        start = max(earliest, start if start is not None else earliest)
        end = min(start + window, horizon)
        async with self.search_lock:
            channels = await self.client.request("get_channels")
            names = sorted(
                [{"id": cid, "name": c.findtext("channel_name") or cid,
                  "number": number(c.findtext("channel_number"))}
                 for cid, c in channel_index(channels).items()],
                key=lambda r: (r["number"] is None, r["number"] or 0, r["name"].casefold(), r["id"]))
            if channel_ids is not None:
                if not set(channel_ids) <= {row["id"] for row in names}:
                    raise APIError("Mindestens ein TV-Sender ist nicht verfügbar.")
                names = [row for row in names if row["id"] in channel_ids]
            try:
                keys = active_epg_schedule_keys(await self.client.request("get_schedules"))
            except AuthError:
                raise
            except APIError:
                keys = None
            rows = {}
            try:
                async with asyncio.timeout(GUIDE_TIMEOUT):
                    async for epg in self.read_window(start, end, channel_ids):
                        matches, _ = parse_guide(channels, epg, None, "all", start,
                                                 GUIDE_TIMELINE_LIMIT + 1, channel_ids, start, end)
                        rows.update((row["id"], row) for row in matches)
                        if len(rows) > GUIDE_TIMELINE_LIMIT:
                            raise APIError("Zu viele Sendungen im Zeitfenster.")
            except TimeoutError as exc:
                raise APIError("Programmübersicht konnte nicht vollständig geladen werden.") from exc
            ordered = sorted(rows.values(), key=lambda r: (r["start"], r["id"]))
            self.mark_scheduled(ordered, keys)
            return names, ordered, start, end, end if end < horizon else None

    async def search(self, query, scope, channel_id=None):
        query = search_term(query)
        if scope not in ("title", "description", "all"):
            raise APIError("Ungültiger Suchbereich.")
        now = int(time.time())
        # Exact phrases can suppress useful substring results. Keep the
        # server's normal keyword mode, then apply our requested scope locally.
        keywords = ("#" if scope == "title" else "") + query
        async with self.search_lock:
            channels = await self.client.request("get_channels")
            try:
                keys = active_epg_schedule_keys(await self.client.request("get_schedules"))
            except AuthError:
                raise
            except APIError:
                keys = None  # Search remains available; recording preflight still requires schedules.
            known = channel_index(channels)
            if not known:
                raise APIError("Keine TV-Sender für die EPG-Suche verfügbar.")
            if channel_id is not None and channel_id not in known:
                raise APIError("Der ausgewählte TV-Sender ist nicht verfügbar.")
            fields = {
                "keywords": keywords, "start_time": str(now - 1), "end_time": "-1",
                "epg_short": "false", "requested_count": str(GUIDE_LIMIT + 1),
                **self.channel_filter(channel_id),
            }
            reduced = False
            try:
                try:
                    epg = await self.client.request("search_epg", **fields)
                except ResponseTooLarge:
                    reduced = True
                    fields["requested_count"] = "251"
                    epg = await self.client.request("search_epg", **fields)
                rows, limited = parse_guide(channels, epg, query, scope, now,
                                            250 if reduced else GUIDE_LIMIT, channel_id)
                if rows:
                    self.mark_scheduled(rows, keys)
                    return rows, limited or reduced, False
            except AuthError:
                raise
            except APIError:
                # The CE server can reject keyword searches even when normal
                # time-window EPG reads work. Try the read-only path below.
                pass
            rows, limited, fallback = await self.search_windows(channels, query, scope, now, channel_id)
            self.mark_scheduled(rows, keys)
            return rows, limited, fallback

    @staticmethod
    def mark_scheduled(rows, keys):
        if keys is not None:
            for row in rows:
                if has_epg_schedule(keys, row):
                    row["scheduled"] = True

    async def read_window(self, start, end, channel_id=None):
        # The regular EPG path does not rely on keyword indexing or unbounded
        # end_time. Subdivide large responses rather than discarding descriptions.
        try:
            yield await self.client.request(
                "search_epg", start_time=str(start), end_time=str(end),
                epg_short="false", **self.channel_filter(channel_id),
            )
        except ResponseTooLarge:
            if end - start <= 3600:
                raise
            middle = (start + end) // 2
            async for epg in self.read_window(start, middle, channel_id):
                yield epg
            async for epg in self.read_window(middle, end, channel_id):
                yield epg

    async def search_windows(self, channels, query, scope, now, channel_id=None):
        """Read a bounded 28-day guide and filter locally; do not hide failures."""
        rows, has_epg, limited = {}, False, False
        start = now - 1
        end = start + GUIDE_FALLBACK_DAYS * 86400
        known = channel_index(channels)
        if channel_id is not None:
            known = {channel_id: known[channel_id]}
        try:
            async with asyncio.timeout(GUIDE_TIMEOUT):
                while start < end:
                    stop = min(start + GUIDE_WINDOW, end)
                    async for epg in self.read_window(start, stop, channel_id):
                        has_epg |= any(
                            group.findtext("channel_id") in known and
                            group.find("dvblink_epg/program") is not None
                            for group in epg.findall("channel_epg")
                        )
                        matches, _ = parse_guide(channels, epg, query, scope, now, GUIDE_LIMIT + 1, channel_id)
                        for row in matches:
                            rows[row["id"]] = row
                        if len(rows) > GUIDE_LIMIT:
                            limited = True
                            break
                    if limited:
                        break
                    start = stop
        except AuthError:
            raise
        except (TimeoutError, APIError) as exc:
            if not rows:
                reason = str(exc) or "Zeitlimit erreicht"
                raise APIError("EPG-Ersatzsuche konnte nicht abgeschlossen werden: " + reason) from exc
            limited = True
        if not has_epg:
            raise APIError("TV Mosaic liefert keine EPG-Sendungen für die TV-Sender.")
        ordered = sorted(rows.values(), key=lambda r: (r["start"], r["channel"].casefold(), r["id"]))
        return ordered[:GUIDE_LIMIT], limited, True

    async def fresh_program(self, cid, pid, start, title):
        channels = await self.client.request("get_channels")
        channel = channel_index(channels).get(cid)
        if channel is None or flag(channel, "channel_child_lock") is True:
            raise APIError("Sender nicht verfügbar oder gesperrt.")
        ids = ET.Element("channels_ids")
        ET.SubElement(ids, "channel_id").text = cid
        epg = await self.client.request("search_epg", channels_ids=ids, start_time=str(start),
                                        end_time=str(start + 1), epg_short="false")
        matches = []
        for group in epg.findall("channel_epg"):
            if group.findtext("channel_id") != cid:
                continue
            for p in group.findall("dvblink_epg/program"):
                row = guide_row(channel, p)
                if row and row["program_id"] == pid and row["start"] == start and row["title"] == title:
                    matches.append(row)
        if len(matches) != 1 or matches[0]["end"] <= time.time():
            raise APIError("Sendung geändert, nicht mehr eindeutig oder bereits beendet. Bitte aktualisieren.")
        return matches[0]

    async def record(self, cid, pid, start, title, series, before, after, new_only=False):
        # Validate all inputs before any write, even if the request bypasses the UI.
        margin_minutes(before)
        margin_minutes(after)
        row = await self.fresh_program(cid, pid, start, title)
        if row["scheduled"] or row["series_recorded"]:
            raise APIError("Sendung hat bereits eine Aufnahme oder Serienregel; kein Duplikat angelegt.")
        if series and not row["series_capable"]:
            raise APIError("TV Mosaic kennzeichnet diese Sendung nicht als serienfähig.")
        # An accepted schedule may not have generated a timer yet. It remains
        # a duplicate even after a restart or expiry of the in-memory guard.
        schedules = await self.client.request("get_schedules")
        if has_epg_schedule(active_epg_schedule_keys(schedules), row):
            raise APIError("Aufnahmeauftrag bereits vorhanden; kein Duplikat angelegt.")
        # Verify the currently scheduled timers independently of EPG badges.
        timers = await self.client.request("get_recordings")
        for timer in timers.findall("recording"):
            p = timer.find("program")
            if timer.findtext("channel_id") != cid or p is None:
                continue
            timer_start = number(p.findtext("start_time"))
            if ((p.findtext("program_id") == pid and timer_start in (None, start)) or
                    (timer_start == start and p.findtext("name") == title)):
                raise APIError("Aufnahmetermin bereits vorhanden; kein Duplikat angelegt.")
        now = time.monotonic()
        self.recent = {key: expiry for key, expiry in self.recent.items() if expiry > now}
        key = (cid, pid, start)
        if key in self.recent:
            raise APIError("Diese Anforderung wurde kürzlich gesendet. Bitte zuerst die Aufnahmeliste prüfen.")
        fields = new_schedule_fields(row, series, before, after, new_only)
        if row["end"] <= time.time():
            raise APIError("Sendung inzwischen beendet; keine Aufnahme angelegt.")
        self.recent[key] = now + 120
        # The API acknowledges the schedule, not successful tuner acquisition.
        await self.client.request("add_schedule", **fields)
        self.client._recordings_poll_at = None
        return row

    async def fresh_series(self, sid, expected_active, display=False):
        schedules = await self.client.request("get_schedules")
        matches = [s for s in schedules.findall("schedule") if s.findtext("schedule_id") == sid]
        if len(matches) != 1:
            raise APIError("Serienregel nicht eindeutig vorhanden.")
        schedule = matches[0]
        if explicit_bool(schedule, "active") is not expected_active:
            raise APIError("Serienregel hat ihren Status geändert. Bitte aktualisieren.")
        fields = schedule_fields(schedule, not expected_active)
        channels = await self.client.request("get_channels") if display else None
        rows = parse_series_schedules(schedules, None, channels, None, time.time())
        row = next((r for r in rows if r["id"] == sid), None)
        if row is None:
            raise APIError("Keine wiederkehrende Serienregel.")
        return schedule, fields, row

    async def change_series(self, sid, expected_active, fingerprint):
        schedule, fields, _ = await self.fresh_series(sid, expected_active)
        if schedule_fingerprint(schedule) != fingerprint:
            raise APIError("Serienregel seit der Bestätigung geändert. Bitte aktualisieren.")
        await self.client.request("update_schedule", **fields)
        self.client._recordings_poll_at = None
        # A successful reply alone does not establish that the rule changed.
        try:
            current = await self.client.request("get_schedules")
            matches = [s for s in current.findall("schedule") if s.findtext("schedule_id") == sid]
            return len(matches) == 1 and explicit_bool(matches[0], "active") is (not expected_active)
        except APIError:
            return False

"""TV Mosaic monitoring XML API and explicit EPG refresh."""
from __future__ import annotations

import asyncio
import re
from dataclasses import asdict, dataclass
import time
from xml.etree import ElementTree as ET

import aiohttp
from yarl import URL

NS = "http://www.dvblogic.com"
MAX_RESPONSE = 2 * 1024 * 1024
MAX_ARCHIVE_RESPONSE = 16 * 1024 * 1024
RECORDER_SOURCE_ID = "8F94B459-EFC0-4D91-9B29-EC3D72E92677"
RECORDINGS_BY_DATE_ID = "F6F08949-2A07-4074-9E9D-423D877270BB"
COMMANDS = {
    "get_server_info": "server_info",
    "get_devices": "devices",
    "get_device_status": "device_status",
    "get_recording_settings": "recording_settings",
    "get_recordings": "recordings",
    "get_schedules": "schedules",
    "get_channels": "channels",
    "force_epg_update": None,  # status-only reply
    "get_object": "object",
    "add_schedule": None,
    "update_schedule": None,
    "remove_recording": None,
    "remove_object": None,
    "stop_recording": None,
    "get_object_resume_info": "resume_info",
    "set_object_resume_info": None,
    "get_streaming_capabilities": "streaming_caps",
    "search_epg": "epg_searcher",
    "get_favorites": "favorites",
    "play_channel": "stream",
    "stop_channel": None,
}
REQUEST_ROOTS = {
    "add_schedule": "schedule",
    "update_schedule": "update_schedule",
    "get_schedules": "schedules_request",
    "force_epg_update": "force_epg_update",
    "get_object": "object_requester",
    "remove_recording": "remove_recording",
    "remove_object": "object_remover",
    "stop_recording": "stop_recording",
    "get_object_resume_info": "get_resume_info",
    "set_object_resume_info": "set_resume_info",
    "stop_channel": "stop_stream",
    "get_favorites": "channels",
}
RECORDINGS_REFRESH_SECONDS = 300
RECORDINGS_HORIZON_DAYS = 28
RECORDINGS_HORIZON_SECONDS = RECORDINGS_HORIZON_DAYS * 24 * 60 * 60
EPG_CONFIRMATION_SECONDS = 600


class APIError(Exception):
    """Server or protocol error."""


class ResponseTooLarge(APIError):
    """Read response exceeds the bounded size limit."""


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
class ProgramDetails:
    """Editorial metadata supplied by the recorder or EPG provider."""

    description: str | None = None
    age_rating: str | None = None
    production_country: str | None = None


@dataclass(frozen=True)
class Recording:
    id: str
    title: str
    channel: str
    start: int | None
    end: int | None
    post_roll_seconds: int | None
    recording_end: int | None
    margin_source: str
    duration_seconds: int | None = 0
    pre_roll_seconds: int | None = None
    recording_start: int | None = None
    recording_duration_seconds: int | None = None
    production_year: int | None = None
    broadcast_type: str = "unmarked"
    genre: str | None = None
    episode_title: str | None = None
    season: int | None = None
    episode: int | None = None
    series_recording: bool | None = None
    hd: bool | None = None
    conflict: bool | None = None
    priority: int | None = None
    production_year_source: str | None = None
    can_cancel: bool = False
    episode_title_source: str | None = None
    details: ProgramDetails | None = None
    schedule_only: bool = False


@dataclass(frozen=True)
class EPGFeedback:
    status: str = "not_observed"
    request_result: str = "not_requested"
    last_requested: float | None = None
    last_accepted: float | None = None
    last_started: float | None = None
    last_finished: float | None = None
    last_ended: float | None = None
    active_tuners: tuple[str, ...] = ()


class EPGTracker:
    """Track only observable tuner states, never infer global EPG success."""

    def __init__(self):
        self.status = "not_observed"
        self.request_result = "not_requested"
        self.last_requested = None
        self.last_accepted = None
        self.last_started = None
        self.last_finished = None
        self.last_ended = None
        self._previous: dict[str, str] | None = None
        self._running: set[str] = set()
        self._participants: set[str] = set()
        self._completed: set[str] = set()

    def feedback(self) -> EPGFeedback:
        return EPGFeedback(
            self.status, self.request_result, self.last_requested, self.last_accepted,
            self.last_started, self.last_finished, self.last_ended, tuple(sorted(self._running)),
        )

    def stored(self) -> dict:
        data = asdict(self.feedback())
        data.pop("active_tuners")
        return data

    def restore(self, data: dict | None) -> None:
        if not isinstance(data, dict):
            return
        for key in ("last_requested", "last_accepted", "last_started", "last_finished", "last_ended"):
            value = data.get(key)
            if isinstance(value, (int, float)) and 0 < value < 32503680000:
                setattr(self, key, value)
        result = data.get("request_result")
        if result in ("not_requested", "accepted", "failed", "unconfirmed"):
            self.request_result = result
        elif result == "requesting":
            self.request_result = "unconfirmed"
        # A previous scan may have ended while HA was offline. Do not claim completion.
        previous = data.get("status")
        if previous in ("scan_finished", "scan_ended_unconfirmed", "completion_unconfirmed",
                        "request_failed", "not_observed"):
            self.status = previous
        elif previous == "awaiting_scan" and self.request_result == "accepted":
            self.status = "awaiting_scan"
        elif previous in ("scanning", "requesting", "awaiting_scan"):
            self.status = "completion_unconfirmed"

    def begin_request(self, now: float) -> None:
        self.last_requested = now
        self.request_result = "requesting"
        if not self._running:
            self.status = "requesting"

    def complete_request(self, accepted: bool, now: float) -> None:
        self.request_result = "accepted" if accepted else "failed"
        if accepted:
            self.last_accepted = now
        if self._running:
            self.status = "scanning"
        elif accepted:
            # Don't overwrite a new explicit finish observed while the command was in flight.
            if self.status not in ("scan_finished", "scan_ended_unconfirmed") or self.last_ended is None or self.last_ended < (self.last_requested or now):
                self.status = "awaiting_scan"
        else:
            self.status = "request_failed"

    def observe(self, statuses: dict[str, str], now: float) -> bool:
        """Return True when a scan ended, for an immediate recording list refresh."""
        running = {key for key, status in statuses.items() if status == "epg_scanning"}
        finished = {
            key for key, status in statuses.items()
            if status == "epg_scan_finished"
            and self._previous is not None
            and key in self._previous
            and self._previous[key] != "epg_scan_finished"
        }
        was_running = bool(self._running)
        self._previous = dict(statuses)
        self._running = running
        if running:
            if not was_running:
                self._participants = set()
                self._completed = set()
                self.last_started = now
            self._participants.update(running)
            self._completed.difference_update(running)
            self._completed.update(finished - running)
            self.status = "scanning"
            return False
        if was_running:
            self.last_ended = now
            self._completed.update(finished)
            if self._participants and self._participants <= self._completed:
                self.status = "scan_finished"
                self.last_finished = now
            else:
                self.status = "scan_ended_unconfirmed"
            return True
        if finished:
            # Short scans may start and finish between two polls. Require a new
            # finished transition, not an old persistent flag after startup.
            self._completed.update(finished)
            if self.status == "scan_ended_unconfirmed" and self._participants:
                if not self._participants <= self._completed:
                    return False
            self.last_finished = now
            self.last_ended = now
            self.status = "scan_finished"
            return True
        if self.status == "awaiting_scan" and self.last_accepted is not None:
            if now - self.last_accepted >= EPG_CONFIRMATION_SECONDS:
                self.status = "completion_unconfirmed"
        return False


@dataclass(frozen=True)
class Snapshot:
    version: str | None
    install_id: str | None
    tuners: tuple[Tuner, ...]
    total_space: int | None
    avail_space: int | None
    recordings: tuple[Recording, ...] | None = None
    epg: EPGFeedback = EPGFeedback()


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


def flag(node: ET.Element, key: str) -> bool | None:
    element = node.find(key)
    if element is None:
        return None
    return (element.text or "").strip().lower() not in ("false", "0", "no")


def cancelled_series_occurrence(program: ET.Element) -> bool:
    """TV Mosaic marks excluded series episodes with is_repeat_record but no is_record.

    An explicit conflict is contradictory evidence of a scheduled recording;
    preserve those entries rather than risking a hidden real timer.
    Do not infer this state from the parent rule or a matching title.
    """
    return (flag(program, "is_repeat_record") is True
            and flag(program, "is_record") is not True
            and flag(program, "is_record_conflict") is not True)


def nonnegative(value: str | None) -> int | None:
    result = number(value)
    return result if result is not None and result >= 0 else None


def positive(value: str | None) -> int | None:
    result = number(value)
    return result if result is not None and result > 0 else None


EPG_COUNTRIES = r"(?:USA|US|UK|GB|D|DE|Deutschland|Österreich|A|AT|CH|F|FR|Frankreich|I|IT|Italien|E|ES|Spanien|CAN|CA|Kanada|AU|Australien|Japan|JP|S|SE|Schweden|DK|Dänemark|NO|Norwegen|NL|Niederlande|BE|Belgien|PL|Polen)"
EPG_PRODUCTION_LINE = re.compile(
    rf"(?:^|[,;]\s*){EPG_COUNTRIES}(?:\s*[/,-]\s*{EPG_COUNTRIES})*\s+((?:18|19|20)\d{{2}})\s*[.]?$",
    re.IGNORECASE,
)
EPISODE_LABEL = re.compile(r"^(?:Episodentitel|Folgentitel|Episode title|Episode|Folge)\s*:\s*(.+)$", re.IGNORECASE)
EPISODE_NUMBER_ONLY = re.compile(
    r"^(?:Staffel\s*\d+(?:\s*[,;:/-]?\s*(?:Folge|Episode)\s*\d+)?|(?:Folge|Episode)\s*\d+|S\d+\s*E\d+|\d+)$",
    re.IGNORECASE,
)
NON_TITLE_LINE = re.compile(r"^(?:Altersfreigabe|FSK|Genre|Produktionsjahr|Produktionsland|Regie|Besetzung|Darsteller|Staffel|Wiederholung|Erstausstrahlung)\b", re.IGNORECASE)


def description_lines(program: ET.Element) -> list[str]:
    """Normalize provider line breaks, including escaped HTML BR separators."""
    desc = program.findtext("short_desc") or ""
    desc = re.sub(r"<br\s*/?\s*>", "\n", desc, flags=re.IGNORECASE)
    return [line.strip() for line in desc.splitlines() if line.strip()]


def program_details(program: ET.Element) -> ProgramDetails:
    lines = description_lines(program)
    age_rating = None
    country = None
    for line in lines[:8]:
        if age_rating is None:
            match = re.match(r"^(?:Altersfreigabe|FSK)\s*:\s*(.+)$", line, re.IGNORECASE)
            if match:
                age_rating = match.group(1)[:100]
        if country is None and EPG_PRODUCTION_LINE.search(line):
            match = re.search(
                rf"(?:^|[,;]\s*)({EPG_COUNTRIES}(?:\s*[/,-]\s*{EPG_COUNTRIES})*)\s+(?:18|19|20)\d{{2}}\s*[.]?$",
                line, re.IGNORECASE,
            )
            if match:
                country = match.group(1)
    description = "\n".join(lines)
    if len(description) > 16000:
        description = description[:16000] + "…"
    return ProgramDetails(description or None, age_rating, country)


def usable_episode_title(value: str | None, main_title: str | None) -> str | None:
    candidate = " ".join((value or "").split()).strip()
    if not candidate or candidate.casefold() in {"-", "–", "—", "unbekannt", "unknown", "n/a", "none"}:
        return None
    if candidate.casefold() == " ".join((main_title or "").split()).casefold():
        return None
    if EPISODE_NUMBER_ONLY.fullmatch(candidate):
        return None
    return candidate


def extract_episode_title(program: ET.Element, main_title: str | None) -> tuple[str | None, str | None]:
    """Prefer subname; use only recognizable editorial header lines as fallback."""
    if title := usable_episode_title(program.findtext("subname"), main_title):
        return title, "subname"

    lines = description_lines(program)
    for line in lines[:5]:
        if (match := EPISODE_LABEL.fullmatch(line)) and (title := usable_episode_title(match.group(1), main_title)):
            return title, "short_desc"

    # Typical German DVB EPG format:
    # Episode name
    # Genre, production country YYYY
    # Age rating
    # Synopsis
    # Do not extract arbitrary text from a long synopsis or from a headerless description.
    for index, line in enumerate(lines[:4]):
        if not EPG_PRODUCTION_LINE.search(line) or len(line) > 100:
            continue
        preceding = [
            title for item in lines[:index]
            if (title := usable_episode_title(item, main_title))
        ]
        if len(preceding) == 1:
            candidate = preceding[0]
            if (len(candidate) <= 150 and len(candidate.split()) <= 18
                    and not candidate.endswith(".") and not NON_TITLE_LINE.match(candidate)
                    and not EPG_PRODUCTION_LINE.search(candidate)):
                return candidate, "short_desc"
        # Only the first recognized production header is considered.
        break
    return None, None


def editorial_metadata(program: ET.Element) -> tuple[int | None, str | None, int | None, int | None]:
    """Use only explicit editorial date lines, not years in the synopsis."""
    lines = description_lines(program)
    year = positive(program.findtext("year"))
    if year is not None and not 1000 <= year <= 2100:
        year = None
    source = "year" if year else None
    for line in lines[:8]:
        if match := EPG_PRODUCTION_LINE.search(line):
            year, source = int(match.group(1)), "short_desc"
            break
    season = positive(program.findtext("season_num"))
    episode = positive(program.findtext("episode_num"))
    text = (program.findtext("subname") or "") + "\n" + "\n".join(lines[:5])
    match = re.search(r"\bStaffel\s*(\d+)\s*[,;:/-]?\s*(?:Folge|Episode)\s*(\d+)\b|\bS(\d+)\s*E(\d+)\b", text, re.IGNORECASE)
    if match:
        season = season or positive(match.group(1) or match.group(3))
        episode = episode or positive(match.group(2) or match.group(4))
    return year, source, season, episode


def margin_for(rule: ET.Element | None, key: str, defaults: ET.Element | None, has_schedule: bool) -> tuple[int | None, str]:
    default = nonnegative(defaults.findtext(f"{key}_margin")) if defaults is not None else None
    if rule is not None:
        override = number(rule.findtext(f"margine_{key}"))
        if override is None:
            override = number(rule.findtext(f"margin_{key}"))
        if override is not None and override >= 0:
            return override, "schedule"
        if (override is None or override == -1) and default is not None:
            return default, "default"
    elif not has_schedule and default is not None:
        return default, "default"
    return None, "unknown"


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
        # A series exclusion can persist in get_recordings. Never expose it
        # as an eligible individual timer; an explicitly active timer wins.
        if cancelled_series_occurrence(program) and flag(item, "is_active") is not True:
            continue
        start = number(program.findtext("start_time"))
        duration = number(program.findtext("duration"))
        if start is None or duration is None or start <= 0 or duration < 0:
            raise APIError("Recording timer has invalid start or duration")
        title = program.findtext("name")
        if not title and rule is not None:
            title = rule.findtext("manual/title")
        channel_id = item.findtext("channel_id") or ""
        has_schedule = bool(item.findtext("schedule_id"))
        margin, source = margin_for(rule, "after", settings, has_schedule)
        pre_roll, _ = margin_for(rule, "before", settings, has_schedule)
        repeat = flag(program, "repeat")
        premiere = flag(program, "premiere")
        broadcast_type = "repeat" if repeat else "premiere" if premiere else "unmarked"
        genre = program.findtext("categories") or ", ".join(
            node.tag.removeprefix("cat_") for node in program
            if node.tag.startswith("cat_") and flag(program, node.tag)
        ) or None
        series = flag(program, "is_repeat_record")
        if series is None and rule is not None:
            epg_rule = rule.find("by_epg")
            if epg_rule is not None:
                series = flag(epg_rule, "repeat")
        year, year_source, season, episode = editorial_metadata(program)
        episode_title, episode_title_source = extract_episode_title(program, title)
        end = start + duration
        recording_id = item.findtext("recording_id") or f"{channel_id}:{start}:{title}"
        parsed[recording_id] = Recording(
            recording_id, title or "Unknown title",
            names.get(channel_id) or channel_id or "Unknown channel",
            start, end, margin, end + margin if margin is not None else None, source,
            duration_seconds=duration,
            pre_roll_seconds=pre_roll,
            recording_start=start - pre_roll if pre_roll is not None else None,
            recording_duration_seconds=duration + pre_roll + margin if pre_roll is not None and margin is not None else None,
            production_year=year,
            broadcast_type=broadcast_type,
            genre=genre,
            episode_title=episode_title,
            episode_title_source=episode_title_source,
            details=program_details(program),
            season=season,
            episode=episode,
            production_year_source=year_source,
            can_cancel=bool(item.findtext("recording_id")) and flag(item, "is_active") is not True,
            series_recording=series,
            hd=flag(program, "hdtv"),
            conflict=flag(program, "is_record_conflict"),
            priority=number(rule.findtext("priority")) if rule is not None else None,
        )
    return tuple(sorted(parsed.values(), key=lambda r: (r.start, r.id)))


def upcoming_recordings(recordings: tuple[Recording, ...] | None, now: float) -> tuple[Recording, ...] | None:
    if recordings is None:
        return None
    return tuple(r for r in recordings if r.start is not None and now <= r.start < now + RECORDINGS_HORIZON_SECONDS)


def active_epg_schedule_keys(schedules: ET.Element) -> tuple[set, set, set]:
    """Index active rules by programme ID and/or exact broadcast, never by title alone."""
    ids, ids_with_time, broadcasts = set(), set(), set()
    for schedule in schedules.findall("schedule"):
        if flag(schedule, "active") is False:
            continue
        epg = schedule.find("by_epg")
        if epg is None:
            continue
        cid = epg.findtext("channel_id")
        pid = epg.findtext("program_id") or epg.findtext("program/program_id")
        start = positive(epg.findtext("program/start_time"))
        title = epg.findtext("program/name")
        if cid and pid:
            if start is None:
                ids.add((cid, pid))
            else:
                ids_with_time.add((cid, pid, start))
        if cid and start and title:
            broadcasts.add((cid, start, title))
    return ids, ids_with_time, broadcasts


def has_epg_schedule(keys, row: dict) -> bool:
    ids, ids_with_time, broadcasts = keys
    cid, pid, start, title = (row[k] for k in ("channel_id", "program_id", "start", "title"))
    return ((cid, pid) in ids or (cid, pid, start) in ids_with_time or
            (cid, start, title) in broadcasts)


def parse_management_recordings(recordings: ET.Element, schedules: ET.Element,
                                channels: ET.Element | None, settings: ET.Element | None,
                                now: float) -> tuple[Recording, ...]:
    """All actual future timers plus active single orders without a generated timer.

    Unlike the sensor's bounded preview, the management list has no date cutoff.
    A schedule-only row is not a recording timer and cannot be cancelled via its ID.
    No series appointments are predicted and no missing dates are fabricated.
    """
    parsed = [r for r in parse_recordings(recordings, schedules, channels, settings)
              if r.start is not None and r.start >= now]
    timer_schedules = {r.findtext("schedule_id") for r in recordings.findall("recording")}
    names = {}
    if channels is not None:
        for channel in channels.findall("channel"):
            name = channel.findtext("channel_name")
            for key in ("channel_id", "channel_dvblink_id"):
                if name and (cid := channel.findtext(key)):
                    names[cid] = name
    seen = {r.id for r in parsed}
    for schedule in schedules.findall("schedule"):
        sid = schedule.findtext("schedule_id")
        if not sid or sid in timer_schedules or flag(schedule, "active") is not True:
            continue
        variants = [schedule.find(k) for k in ("by_epg", "manual", "by_pattern")]
        if sum(rule is not None for rule in variants) != 1:
            continue
        epg, manual, _ = variants
        if epg is not None and flag(epg, "repeat") is not True:
            rule = epg
            program = epg.find("program")
            title = epg.findtext("program/name") or schedule.findtext("program/name")
            start = positive(epg.findtext("program/start_time"))
            duration = nonnegative(epg.findtext("program/duration"))
        elif manual is not None and nonnegative(manual.findtext("day_mask")) == 0:
            rule, program = manual, None
            title = manual.findtext("title")
            start = positive(manual.findtext("start_time"))
            duration = nonnegative(manual.findtext("duration"))
        else:
            continue  # Recurring rules remain in the separate series table.
        if start is not None and start < now:
            continue
        rid = "schedule:" + sid
        if rid in seen:
            continue
        seen.add(rid)
        cid = rule.findtext("channel_id")
        pre, _ = margin_for(schedule, "before", settings, True)
        post, source = margin_for(schedule, "after", settings, True)
        end = start + duration if start is not None and duration is not None else None
        year, year_source, season, episode = editorial_metadata(program) if program is not None else (None, None, None, None)
        episode_title, episode_source = extract_episode_title(program, title) if program is not None else (None, None)
        parsed.append(Recording(
            rid, title or "Aufnahmeauftrag", names.get(cid) or cid or "Unbekannter Sender",
            start, end, post, end + post if end is not None and post is not None else None, source,
            duration_seconds=duration, pre_roll_seconds=pre,
            recording_start=start - pre if start is not None and pre is not None else None,
            recording_duration_seconds=duration + pre + post if None not in (duration, pre, post) else None,
            production_year=year, production_year_source=year_source, season=season, episode=episode,
            episode_title=episode_title, episode_title_source=episode_source,
            details=program_details(program) if program is not None else None,
            genre=program.findtext("categories") if program is not None else None,
            priority=number(schedule.findtext("priority")), series_recording=False,
            can_cancel=False, schedule_only=True,
        ))
    return tuple(sorted(parsed, key=lambda r: (r.start is None, r.start or 0, r.id)))


def parse_series_schedules(
    schedules: ET.Element,
    recordings: ET.Element | None,
    channels: ET.Element | None,
    settings: ET.Element | None,
    now: float,
) -> list[dict]:
    """List actual recurring schedules, correlated by server schedule ID only."""
    names = {}
    if channels is not None:
        for channel in channels.findall("channel"):
            name = channel.findtext("channel_name")
            if name:
                for key in ("channel_id", "channel_dvblink_id"):
                    if cid := channel.findtext(key):
                        names[cid] = name
    # get_recordings contains actual scheduled tasks, not predictions. Keep
    # separate counts for each rule even when titles or channels coincide.
    tasks: dict[str, dict[str, dict]] = {}
    incomplete: set[str] = set()
    if recordings is not None:
        for timer in recordings.findall("recording"):
            sid = timer.findtext("schedule_id")
            if not sid:
                continue
            program = timer.find("program")
            if (program is not None and cancelled_series_occurrence(program)
                    and flag(timer, "is_active") is not True):
                continue
            start = positive(program.findtext("start_time")) if program is not None else None
            rid = timer.findtext("recording_id")
            if start is None or not rid:
                incomplete.add(sid)
                continue
            if not now <= start < now + RECORDINGS_HORIZON_SECONDS:
                continue
            cid = timer.findtext("channel_id")
            title = program.findtext("name")
            episode, _ = extract_episode_title(program, title)
            tasks.setdefault(sid, {})[rid] = {
                "start": start, "title": title,
                "channel": names.get(cid, cid),
                "episode_title": episode,
                "conflict": flag(program, "is_record_conflict") is True,
            }
    result = []
    seen = set()
    for schedule in schedules.findall("schedule"):
        sid = schedule.findtext("schedule_id")
        if not sid or sid in seen:
            continue
        epg, manual, pattern = (schedule.find(k) for k in ("by_epg", "manual", "by_pattern"))
        # The three rule variants are mutually exclusive in the documented API.
        if sum(x is not None for x in (epg, manual, pattern)) != 1:
            continue
        if epg is not None and flag(epg, "repeat") is True:
            kind, rule = "epg", epg
            title = rule.findtext("program/name") or schedule.findtext("program/name")
        elif manual is not None and (nonnegative(manual.findtext("day_mask")) or 0) > 0:
            kind, rule = "manual", manual
            title = rule.findtext("title")
        elif pattern is not None:
            kind, rule = "pattern", pattern
            title = rule.findtext("key_phrase")
        else:
            continue  # Exclude one-off EPG and manual schedules.
        seen.add(sid)
        upcoming = sorted(tasks.get(sid, {}).values(), key=lambda t: t["start"])
        complete = recordings is not None and sid not in incomplete
        cid = rule.findtext("channel_id")
        before, before_source = margin_for(schedule, "before", settings, True)
        after, after_source = margin_for(schedule, "after", settings, True)
        active = flag(schedule, "active")
        keep = nonnegative(rule.findtext("recordings_to_keep"))
        result.append({
            "id": sid,
            "title": title or (upcoming[0]["title"] if kind == "epg" and upcoming else None),
            "rule_type": kind,
            "channel": names.get(cid, cid),
            "active": active,
            # Optional bool defaults to false in TV Mosaic's API.
            "new_only": flag(rule, "new_only") is True if kind == "epg" else None,
            "day_mask": nonnegative(rule.findtext("day_mask")),
            "start_after": number(rule.findtext("start_after")) if kind != "manual" else None,
            "start_before": number(rule.findtext("start_before")) if kind != "manual" else None,
            "manual_start": positive(rule.findtext("start_time")) if kind == "manual" else None,
            "manual_duration": nonnegative(rule.findtext("duration")) if kind == "manual" else None,
            "genre_mask": nonnegative(rule.findtext("genre_mask")) if kind == "pattern" else None,
            "recordings_to_keep": keep,
            "priority": number(schedule.findtext("priority")),
            "pre_roll_seconds": before, "pre_roll_source": before_source,
            "post_roll_seconds": after, "post_roll_source": after_source,
            "next_start": upcoming[0]["start"] if complete and upcoming else None,
            "upcoming_count": len(upcoming) if complete else None,
            "conflict_count": sum(t["conflict"] for t in upcoming) if complete else None,
            # Limit popup payload; counts remain exact for the returned tasks.
            "upcoming": upcoming[:50] if complete else [],
        })
    return sorted(result, key=lambda rule: ((rule["title"] or "").casefold(), rule["id"]))



@dataclass(frozen=True)
class ArchivedRecording:
    id: str
    title: str
    channel: str
    start: int
    duration_seconds: int | None
    size: int | None
    state: int | None
    can_delete: bool
    production_year: int | None
    production_year_source: str | None
    episode_title: str | None
    season: int | None
    episode: int | None
    genre: str | None
    broadcast_type: str
    episode_title_source: str | None = None
    details: ProgramDetails | None = None
    playback_url: str | None = None
    thumbnail_url: str | None = None
    schedule_id: str | None = None
    schedule_name: str | None = None
    schedule_series: bool | None = None
    parent_id: str | None = None


def parse_archived_recording(item: ET.Element) -> ArchivedRecording:
    info = item.find("video_info")
    oid = item.findtext("object_id")
    if info is None or not oid:
        raise APIError("Archive item has no valid object ID or metadata")
    start = positive(info.findtext("start_time"))
    if start is None:
        raise APIError("Archive item has no valid start time")
    state = number(item.findtext("state"))
    year, source, season, episode = editorial_metadata(info)
    main_title = info.findtext("name") or "Unknown title"
    episode_title, episode_title_source = extract_episode_title(info, main_title)
    return ArchivedRecording(
        oid, main_title,
        item.findtext("channel_name") or item.findtext("channel_id") or "Unknown channel",
        start, nonnegative(info.findtext("duration")), nonnegative(item.findtext("size")),
        state, state in (1, 2, 3) and flag(item, "can_be_deleted") is True,
        year, source, episode_title, season, episode,
        info.findtext("categories") or None,
        "repeat" if flag(info, "repeat") else "premiere" if flag(info, "premiere") else "unmarked",
        episode_title_source=episode_title_source,
        details=program_details(info),
        playback_url=item.findtext("url"),
        thumbnail_url=item.findtext("thumbnail"),
        schedule_id=(item.findtext("schedule_id") or "").strip() or None,
        schedule_name=(item.findtext("schedule_name") or "").strip() or None,
        schedule_series=flag(item, "schedule_series"),
        parent_id=(item.findtext("parent_id") or "").strip() or None,
    )


def public_recording(row):
    """Media addresses stay on the backend, never in the archive or confirmation payloads."""
    data = asdict(row)
    data["has_playback"] = bool(data.pop("playback_url", None))
    data["has_thumbnail"] = bool(data.pop("thumbnail_url", None))
    return data


def parse_live_channels(channels: ET.Element, epg: ET.Element | None, now: int) -> list[dict]:
    programmes = {}
    if epg is not None:
        for group in epg.findall("channel_epg"):
            cid = group.findtext("channel_id")
            parsed = []
            for p in group.findall("dvblink_epg/program"):
                start, duration = positive(p.findtext("start_time")), positive(p.findtext("duration"))
                if start is not None and duration is not None:
                    parsed.append((start, duration, p))
            programmes[cid] = sorted(parsed, key=lambda x: x[0])
    rows = []
    for c in channels.findall("channel"):
        cid, stream_id = c.findtext("channel_id"), c.findtext("channel_dvblink_id")
        if not cid or not stream_id or number(c.findtext("channel_type")) != 0:
            continue
        ps = programmes.get(cid, [])
        current = next((p for p in ps if p[0] <= now < p[0] + p[1]), None)
        following = next((p for p in ps if p[0] >= (current[0] + current[1] if current else now)), None)
        start, duration, program = current if current else (None, None, None)
        title = program.findtext("name") if program is not None else None
        year, source, season, episode = editorial_metadata(program) if program is not None else (None, None, None, None)
        episode_title, episode_source = extract_episode_title(program, title) if program is not None else (None, None)
        rows.append({
            "id": stream_id, "channel_id": cid, "channel": c.findtext("channel_name") or cid,
            "program_id": program.findtext("program_id") if program is not None else None,
            "scheduled": flag(program, "is_record") is True if program is not None else False,
            "series_capable": flag(program, "is_series") is True if program is not None else False,
            "series_recorded": flag(program, "is_repeat_record") is True if program is not None else False,
            "series_cancelled": cancelled_series_occurrence(program) if program is not None else False,
            "channel_number": number(c.findtext("channel_number")),
            "title": title or "Kein EPG",
            "start": start, "end": start + duration if start is not None else None,
            "duration_seconds": duration,
            "next_title": following[2].findtext("name") if following else None,
            "next_start": following[0] if following else None,
            "production_year": year, "production_year_source": source,
            "season": season, "episode": episode, "episode_title": episode_title,
            "episode_title_source": episode_source,
            "genre": program.findtext("categories") if program is not None else None,
            "details": asdict(program_details(program)) if program is not None else None,
            "locked": flag(c, "channel_child_lock") is True,
            "encrypted": number(c.findtext("channel_encrypted")) == 1,
        })
    return sorted(rows, key=lambda r: (r["channel_number"] is None, r["channel_number"] or 0, r["channel"].casefold()))


class TVMosaicClient:
    def __init__(self, session, host: str, port: int = 9270,
                 username: str = "", password: str = ""):
        self.session = session
        self.host = host
        self.url = URL.build(scheme="http", host=host, port=port, path="/mobile/")
        self.auth = aiohttp.BasicAuth(username, password) if username else None
        self._recordings: tuple[Recording, ...] | None = None
        self._recordings_poll_at: float | None = None
        self.epg = EPGTracker()
        self.archive_items: dict[str, ArchivedRecording] = {}
        self.resume_cache: dict[str, tuple[float, int | None]] = {}
        self.resume_lock = asyncio.Semaphore(3)

    async def request(self, command: str, **fields: str | ET.Element) -> ET.Element:
        if command not in COMMANDS:
            raise APIError("Command not allowed")
        expected = COMMANDS[command]
        root = ET.Element(REQUEST_ROOTS.get(command, expected), xmlns=NS)
        for key, value in fields.items():
            if isinstance(value, ET.Element):
                if value.tag != key:
                    raise APIError("Invalid nested XML parameter")
                root.append(value)
            else:
                ET.SubElement(root, key).text = value
        params = {
            "command": command,
            "xml_param": ET.tostring(root, encoding="unicode", short_empty_elements=command != "get_object"),
        }
        try:
            async with self.session.post(
                self.url, data=params, auth=self.auth,
                timeout=aiohttp.ClientTimeout(total=30 if command == "get_object" else 20 if command == "force_epg_update" or (command == "search_epg" and "keywords" in fields) else 8), allow_redirects=False,
            ) as response:
                if response.status in (401, 403):
                    raise AuthError("HTTP authentication failed")
                if response.status != 200:
                    raise APIError(f"HTTP status {response.status}")
                chunks = bytearray()
                async for chunk in response.content.iter_chunked(65536):
                    chunks.extend(chunk)
                    if len(chunks) > (MAX_ARCHIVE_RESPONSE if command == "get_object" or (command == "search_epg" and "keywords" in fields) else MAX_RESPONSE):
                        raise ResponseTooLarge("XML response too large")
                return parse_response(chunks.decode("utf-8-sig"), expected)
        except (aiohttp.ClientError, asyncio.TimeoutError, UnicodeError) as exc:
            raise APIError("Connection or response failed") from exc

    async def list_management_timers(self) -> tuple[Recording, ...]:
        timers, schedules, channels, settings = await asyncio.gather(
            self.request("get_recordings"),
            self.request("get_schedules"),
            self._optional_request("get_channels"),
            self._optional_request("get_recording_settings"),
        )
        return parse_management_recordings(timers, schedules, channels, settings, time.time())

    async def list_series_schedules(self):
        schedules, timers, channels, settings = await asyncio.gather(
            self.request("get_schedules"),
            self._optional_request("get_recordings"),
            self._optional_request("get_channels"),
            self._optional_request("get_recording_settings"),
        )
        return parse_series_schedules(schedules, timers, channels, settings, time.time()), timers is not None

    async def _archive_object_id(self) -> str:
        """Discover the actual recorder prefix, as the TV Mosaic PVR client does."""
        root = await self.request(
            "get_object", object_id="", children_request="true", server_address=self.host,
        )
        candidates = [
            container.findtext("object_id")
            for container in root.findall("containers/container")
            if (container.findtext("source_id") or "").strip().upper() == RECORDER_SOURCE_ID
            and container.findtext("object_id")
        ]
        if len(set(candidates)) != 1:
            raise APIError("Built-in TV Mosaic recorder could not be uniquely discovered")
        # This is the recorder's object ID, not its fixed source-type GUID.
        return candidates[0] + RECORDINGS_BY_DATE_ID

    @staticmethod
    def _archive_page(result: ET.Element) -> list[ArchivedRecording]:
        items = result.find("items")
        if items is None:
            if result.find("containers/container") is not None:
                raise APIError("Archive is not a flat recorded-TV list")
            return []
        return [parse_archived_recording(item) for item in items.findall("recorded_tv")]

    async def list_archive(self) -> tuple[ArchivedRecording, ...]:
        """Resolve the recorder first, then request the actual by-date object."""
        archive_id = await self._archive_object_id()
        fields = {"object_id": archive_id, "children_request": "true", "server_address": self.host}
        rows = {}

        def add_page(page: list[ArchivedRecording]) -> None:
            for row in page:
                if row.id in rows:
                    raise APIError("Archive returned repeated object IDs; refresh before managing recordings")
                rows[row.id] = row
                if len(rows) > 20000:
                    raise APIError("Archive size exceeds safety limit")

        try:
            # Match the working Kodi client: no restrictive object/item filters
            # or page parameters on a normal request.
            result = await self.request("get_object", **fields)
        except ResponseTooLarge:
            # Only large archives need paging. Do not retry destructive operations.
            position = 0
            while True:
                page_fields = {**fields, "requested_count": "100"}
                if position:
                    page_fields["start_position"] = str(position)
                result = await self.request("get_object", **page_fields)
                page = self._archive_page(result)
                add_page(page)
                position += len(page)
                if len(page) < 100:
                    break
        else:
            add_page(self._archive_page(result))
        self.archive_items = rows
        self.resume_cache = {key: value for key, value in self.resume_cache.items() if key in rows}
        return tuple(sorted(rows.values(), key=lambda row: (row.start, row.id), reverse=True))

    async def resume_position(self, object_id: str, *, fresh: bool = False) -> int | None:
        if object_id not in self.archive_items:
            raise APIError("Recording not found in current archive")
        cached = self.resume_cache.get(object_id)
        now = time.monotonic()
        if not fresh and cached and now - cached[0] < 300:
            return cached[1]
        async with self.resume_lock:
            try:
                reply = await self.request("get_object_resume_info", object_id=object_id)
                pos = nonnegative(reply.findtext("pos"))
            except AuthError:
                raise
            except APIError:
                pos = None
            self.resume_cache[object_id] = (time.monotonic(), pos)
            return pos

    async def set_resume_position(self, object_id: str, pos: int) -> None:
        row = self.archive_items.get(object_id)
        if row is None or row.state not in (2, 3) or type(pos) is not int or pos < 1:
            raise APIError("No valid saved recording or positive resume position")
        if row.duration_seconds is not None and pos > row.duration_seconds:
            raise APIError("Position exceeds recording duration")
        await self.request("set_object_resume_info", object_id=object_id, pos=str(pos))
        self.resume_cache[object_id] = (time.monotonic(), pos)

    async def live_channels(self):
        channels = await self.request("get_channels")
        # A bounded, short EPG time window rather than one query per channel.
        now = int(time.time())
        try:
            epg = await self.request("search_epg", start_time=str(now - 1), end_time=str(now + 4 * 3600), epg_short="false")
        except ResponseTooLarge:
            try:
                epg = await self.request("search_epg", start_time=str(now - 1), end_time=str(now + 4 * 3600), epg_short="true")
            except AuthError:
                raise
            except APIError:
                epg = None
        except AuthError:
            raise
        except APIError:
            epg = None
        return parse_live_channels(channels, epg, now), epg is not None

    async def refresh_epg(self, on_change=None) -> None:
        """Send an explicit EPG refresh request and record the acknowledgement."""
        self.epg.begin_request(time.time())
        if on_change is not None:
            on_change()
        try:
            await self.request("force_epg_update")
        except APIError:
            self.epg.complete_request(False, time.time())
            if on_change is not None:
                on_change()
            raise
        self.epg.complete_request(True, time.time())
        self._recordings_poll_at = None
        if on_change is not None:
            on_change()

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
        # The device list exposes EPG-specific states. Preserve them even when
        # the per-device detail endpoint returns the generic state "idle".
        statuses = {}
        for raw, detail_tuner in zip(tuners, detailed):
            if "epg_scanning" in (raw.status, detail_tuner.status):
                statuses[raw.id] = "epg_scanning"
            elif "epg_scan_finished" in (raw.status, detail_tuner.status):
                statuses[raw.id] = "epg_scan_finished"
            else:
                statuses[raw.id] = detail_tuner.status
        if self.epg.observe(statuses, time.time()):
            self._recordings_poll_at = None
        storage = await disk()
        await self._refresh_recordings(storage)
        return Snapshot(
            server.findtext("version"),
            server.findtext("install_id"),
            tuple(detailed),
            number(storage.findtext("total_space")) if storage is not None else None,
            number(storage.findtext("avail_space")) if storage is not None else None,
            upcoming_recordings(self._recordings, time.time()),
            self.epg.feedback(),
        )

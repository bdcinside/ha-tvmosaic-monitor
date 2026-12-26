"""Synthetic EPG/schedule contract tests; no real server mutations."""
import asyncio
from pathlib import Path
import sys
import time
import types
import unittest
from xml.etree import ElementTree as ET

root = Path(__file__).parents[1] / "custom_components/tvmosaic_monitor"
package = types.ModuleType("test_tvmosaic_guide")
package.__path__ = [str(root)]
sys.modules[package.__name__] = package
from test_tvmosaic_guide import api, guide, confirmation

NOW = int(time.time())
CHANNELS = api.parse_xml("""<channels>
<channel><channel_id>C1</channel_id><channel_dvblink_id>S1</channel_dvblink_id><channel_name>TV 1</channel_name><channel_type>0</channel_type></channel>
<channel><channel_id>C2</channel_id><channel_dvblink_id>S2</channel_dvblink_id><channel_name>TV 2</channel_name><channel_type>0</channel_type><channel_child_lock>true</channel_child_lock></channel>
<channel><channel_id>R</channel_id><channel_dvblink_id>R1</channel_dvblink_id><channel_name>Radio</channel_name><channel_type>1</channel_type></channel></channels>""")


def program(pid="P1", name="Der Film", start=NOW-30, description="Eine Reise", flags="<is_series/>", duration=3600):
    return f"<program><program_id>{pid}</program_id><name>{name}</name><start_time>{start}</start_time><duration>{duration}</duration><short_desc>{description}</short_desc>{flags}</program>"


def grouped(*items):
    return api.parse_xml("<epg_searcher>" + "".join(
        f"<channel_epg><channel_id>{cid}</channel_id><dvblink_epg>{''.join(ps)}</dvblink_epg></channel_epg>" for cid, ps in items
    ) + "</epg_searcher>")


EPG = grouped(("C1", [program(), program("P2", "Reise heute", NOW+100, "Andere Beschreibung"),
                       program("P3", "Reise endet", NOW-4000), program()]),
              ("C2", [program()]), ("R", [program()]))
RULE = """<schedules><schedule><schedule_id>series1</schedule_id><active>true</active>
<priority>1</priority><margine_before>180</margine_before><margine_after>300</margine_after>
<targets><target>keep-this</target></targets><by_epg><channel_id>C1</channel_id>
<program_id>P1</program_id><repeat>true</repeat><new_only>true</new_only><day_mask>62</day_mask>
<start_before>72000</start_before><start_after>36000</start_after><recordings_to_keep>3</recordings_to_keep>
<program><name>Der Film</name></program></by_epg></schedule></schedules>"""


class Client:
    def __init__(self):
        self.calls = []
        self.epg = EPG
        self.timers = api.parse_xml("<recordings/>")
        self.schedules = api.parse_xml(RULE)
        self._recordings_poll_at = 10
        self.oversize = False
        self.ignore_update = False
        self.keyword_empty = False
        self.keyword_error = False
        self.window_oversize = False

    async def request(self, command, **fields):
        self.calls.append((command, fields))
        if command == "get_channels":
            return CHANNELS
        if command == "search_epg":
            if "keywords" in fields:
                if self.keyword_error:
                    raise api.APIError("keyword unsupported")
                if self.keyword_empty:
                    return grouped()
            elif self.window_oversize and int(fields["end_time"]) - int(fields["start_time"]) > 12 * 3600:
                raise api.ResponseTooLarge("large window")
            if self.oversize and fields.get("requested_count") == "1001":
                raise api.ResponseTooLarge("large")
            return self.epg
        if command == "get_recordings":
            return self.timers
        if command == "get_schedules":
            return self.schedules
        if command == "update_schedule" and not self.ignore_update:
            self.schedules.find("schedule/active").text = fields["active"]
        return api.parse_xml("<response><status_code>0</status_code></response>")


class GuideTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.client = Client()
        self.guide = guide.GuideManager(self.client)

    async def test_guide_live_stream_id_is_distinct_from_programme_id(self):
        row = guide.guide_row(CHANNELS.findall("channel")[0], api.parse_xml(program()))
        self.assertEqual(row["live_stream_id"], "S1")
        self.assertEqual(row["channel_id"], "C1")
        self.assertNotEqual(row["id"], "S1")
        self.assertEqual(row["program_id"], "P1")

    async def test_cancelled_series_episode_status_not_scheduled(self):
        epg = grouped(("C1", [
            program("cancelled", "Serie", NOW+100, flags="<is_repeat_record/>"),
            program("scheduled", "Serie", NOW+200, flags="<is_repeat_record/><is_record/>"),
            program("conflict", "Serie", NOW+300, flags="<is_repeat_record/><is_record_conflict/>"),
            program("ordinary", "Serie", NOW+400, flags=""),
        ]))
        rows, _ = guide.parse_guide(CHANNELS, epg, "Serie", "title", NOW)
        states = {r["program_id"]:(r["scheduled"],r["series_recorded"],r["series_cancelled"]) for r in rows}
        self.assertEqual(states, {"cancelled":(False,True,True),"scheduled":(True,True,False),
                                  "conflict":(False,True,False),"ordinary":(False,False,False)})

    async def test_minimum_and_scope(self):
        for query in ("", "ab", "#a!", "   "):
            with self.assertRaises(api.APIError):
                await self.guide.search(query, "all")
        self.assertEqual(self.client.calls, [])
        title, _, fallback = await self.guide.search("Reise", "title")
        self.assertEqual([r["program_id"] for r in title], ["P2"])
        self.assertEqual(self.client.calls[-1][1]["keywords"], '#Reise')
        self.assertFalse(fallback)
        desc, _, fallback = await self.guide.search("Reise", "description")
        self.assertEqual({r["channel_id"] for r in desc}, {"C1", "C2"})
        self.assertEqual(len(desc), 2)  # duplicates, ended programmes and radio excluded
        self.assertTrue(next(r for r in desc if r["channel_id"] == "C2")["locked"])
        all_rows, limited, fallback = await self.guide.search("Reise", "all")
        self.assertEqual(len(all_rows), 3)
        self.assertFalse(limited)
        self.assertEqual(self.client.calls[-1][1]["end_time"], "-1")
        self.assertEqual(self.client.calls[-1][1]["keywords"], 'Reise')
        self.assertFalse(fallback)

    async def test_channels_and_sender_filtered_search(self):
        channels = await self.guide.channels()
        self.assertEqual([(r["id"], r["name"]) for r in channels], [("C1", "TV 1"), ("C2", "TV 2")])
        self.assertEqual([cmd for cmd, _ in self.client.calls], ["get_channels"])
        rows, _, fallback = await self.guide.search("Reise", "all", "C1")
        self.assertEqual({row["channel_id"] for row in rows}, {"C1"})
        self.assertFalse(fallback)
        self.assertEqual(self.client.calls[-1][1]["channels_ids"].findtext("channel_id"), "C1")
        self.client.keyword_empty = True
        self.client.window_oversize = True
        rows, _, fallback = await self.guide.search("Reise", "all", "C1")
        self.assertEqual({row["channel_id"] for row in rows}, {"C1"})
        self.assertTrue(fallback)
        for cmd, fields in self.client.calls:
            if cmd == "search_epg":
                self.assertEqual(fields["channels_ids"].findtext("channel_id"), "C1")
        with self.assertRaises(api.APIError):
            await self.guide.search("Reise", "all", "R")

    async def test_horizontal_timeline_keeps_empty_channels_and_metadata(self):
        self.client.epg = grouped(("C1", [program(flags="<cat_documentary/><cat_movie>false</cat_movie>")]),
                                  ("R", [program()]))
        names, rows, start, end, cursor = await self.guide.timeline()
        self.assertEqual({name["id"] for name in names}, {"C1", "C2"})
        self.assertEqual(end-start, 6*3600)
        self.assertEqual(cursor, end)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["genre_flags"], ["documentary"])
        self.assertLessEqual(start, NOW)
        self.assertFalse(any(c in ("play_channel", "force_epg_update") for c, _ in self.client.calls))
        self.assertNotIn("channels_ids", [f for c, f in self.client.calls if c == "search_epg"][0])
        with self.assertRaises(api.APIError):
            await self.guide.timeline(NOW+29*86400)

    async def test_timeline_twelve_hour_channel_batches_and_validation(self):
        block = NOW // guide.GUIDE_TIMELINE_BLOCK * guide.GUIDE_TIMELINE_BLOCK
        self.client.epg = grouped(("C1", [program()]), ("C2", [program()]), ("R", [program()]))
        names, rows, start, end, cursor = await self.guide.timeline(block, ["C1"])
        self.assertEqual((start, end, cursor), (block, block + 43200, block + 43200))
        self.assertEqual([r["id"] for r in names], ["C1"])
        self.assertEqual({r["channel_id"] for r in rows}, {"C1"})
        requests = [f for c, f in self.client.calls if c == "search_epg"]
        self.assertEqual([el.text for el in requests[-1]["channels_ids"]], ["C1"])
        names, rows, *_ = await self.guide.timeline(block, ["C1", "C2"])
        self.assertEqual({r["id"] for r in names}, {"C1", "C2"})
        self.assertEqual({r["channel_id"] for r in rows}, {"C1", "C2"})
        for ids in ([], ["C1", "C1"], ["R"], ["unknown"], ["C1"] * 13, "C1"):
            with self.assertRaises(api.APIError):
                await self.guide.timeline(block, ids)

    async def test_browse_current_programme_paging_and_overlap(self):
        future = NOW + 48 * 3600
        self.client.epg = grouped(("C1", [program(), program("P2", "Zukunft", NOW+100),
                                           program("Cross", "Über Mitternacht", future-1800),
                                           program("After", "Danach", future+1800),
                                           program("Expired", "Vorbei", NOW-4000), program()]),
                                  ("C2", [program()]), ("R", [program()]))
        rows, start, end, cursor = await self.guide.browse("C1")
        self.assertEqual(end-start, 48*3600)
        self.assertEqual(cursor, end)
        self.assertEqual([r["program_id"] for r in rows], ["P1", "P2", "Cross"])
        self.assertTrue(rows[0]["start"] < NOW < rows[0]["end"])
        self.assertTrue(all(r["channel_id"] == "C1" for r in rows))
        next_rows, start2, end2, cursor2 = await self.guide.browse("C1", cursor)
        self.assertEqual(start2, cursor)
        self.assertEqual(end2-start2, 48*3600)
        self.assertEqual([r["program_id"] for r in next_rows], ["Cross", "After"])
        self.assertEqual(cursor2, end2)
        requests = [fields for cmd, fields in self.client.calls if cmd == "search_epg"]
        self.assertTrue(all("keywords" not in f and f["channels_ids"].findtext("channel_id")=="C1" for f in requests))
        self.assertEqual({cmd for cmd, _ in self.client.calls}, {"get_channels", "get_schedules", "search_epg"})

    async def test_browse_invalid_channel_and_bounded_horizon(self):
        for sender in ("", None, "R", "unknown"):
            with self.assertRaises(api.APIError):
                await self.guide.browse(sender)
        with self.assertRaises(api.APIError):
            await self.guide.browse("C1", NOW+29*86400)
        self.client.epg = grouped()
        rows, start, end, cursor = await self.guide.browse("C1", NOW+27*86400)
        self.assertEqual(rows, [])
        self.assertIsNone(cursor)
        self.assertLessEqual(end-start, 86401)

    async def test_response_limit(self):
        self.client.oversize = True
        _, limited, fallback = await self.guide.search("Reise", "all")
        self.assertTrue(limited)
        self.assertEqual(self.client.calls[-1][1]["requested_count"], "251")

    async def test_keyword_no_results_uses_explicit_time_windows(self):
        self.client.keyword_empty = True
        rows, limited, fallback = await self.guide.search("eis", "all")
        self.assertEqual(len(rows), 3)  # partial match, deduplicated across windows
        self.assertFalse(limited)
        self.assertTrue(fallback)
        requests = [f for c, f in self.client.calls if c == "search_epg"]
        self.assertEqual(requests[0]["keywords"], "eis")
        windows = requests[1:]
        self.assertGreater(len(windows), 1)
        self.assertTrue(all("keywords" not in f and int(f["end_time"]) > int(f["start_time"])
                            and f["epg_short"] == "false" for f in windows))
        self.assertTrue(any(r["start"] < NOW for r in rows))  # currently running
        self.assertEqual({c for c, _ in self.client.calls}, {"get_channels", "get_schedules", "search_epg"})
        desc, _, _ = await self.guide.search("Reise", "description")
        self.assertEqual(len(desc), 2)
        title, _, _ = await self.guide.search("Reise", "title")
        self.assertEqual([r["program_id"] for r in title], ["P2"])
        no_hit, limited, fallback = await self.guide.search("Zzz", "all")
        self.assertEqual(no_hit, [])
        self.assertFalse(limited)
        self.assertTrue(fallback)

    async def test_keyword_rejected_and_large_window_is_split(self):
        self.client.keyword_error = True
        self.client.window_oversize = True
        rows, limited, fallback = await self.guide.search("Reise", "all")
        self.assertEqual(len(rows), 3)
        self.assertFalse(limited)
        self.assertTrue(fallback)
        self.assertTrue(any("keywords" not in fields and
                            int(fields["end_time"]) - int(fields["start_time"]) == 12 * 3600
                            for command, fields in self.client.calls if command == "search_epg"))

    async def test_partial_window_error_marks_results_incomplete(self):
        self.client.keyword_empty = True
        original = self.client.request

        async def fail_later(command, **fields):
            if (command == "search_epg" and "keywords" not in fields
                    and int(fields["start_time"]) > NOW + 3600):
                raise api.APIError("window unavailable")
            return await original(command, **fields)

        self.client.request = fail_later
        rows, limited, fallback = await self.guide.search("Reise", "all")
        self.assertEqual(len(rows), 3)
        self.assertTrue(limited)
        self.assertTrue(fallback)
        with self.assertRaisesRegex(api.APIError, "nicht abgeschlossen"):
            await self.guide.search("Zzz", "all")

    async def test_no_epg_data_is_not_reported_as_no_matches(self):
        self.client.keyword_empty = True
        self.client.epg = grouped()
        with self.assertRaisesRegex(api.APIError, "keine EPG-Sendungen"):
            await self.guide.search("Reise", "all")

    async def test_current_record_defaults_and_duplicate(self):
        self.client.schedules = api.parse_xml("<schedules/>")
        # Programme is already running; schedule uses its exact original EPG ID.
        self.client.epg = grouped(("C1", [program()]))
        row = await self.guide.record("C1", "P1", NOW-30, "Der Film", False, 3, 5)
        self.assertEqual(row["program_id"], "P1")
        command, fields = self.client.calls[-1]
        self.assertEqual(command, "add_schedule")
        self.assertEqual(fields["margine_before"], "180")
        self.assertEqual(fields["margine_after"], "300")
        self.assertEqual(fields["active"], "true")
        self.assertEqual(fields["force_add"], "false")
        self.assertEqual(fields["by_epg"].findtext("channel_id"), "C1")
        self.assertEqual(fields["by_epg"].findtext("program_id"), "P1")
        self.assertEqual(fields["by_epg"].findtext("repeat"), "false")
        self.assertIsNone(self.client._recordings_poll_at)
        with self.assertRaises(api.APIError):
            await self.guide.record("C1", "P1", NOW-30, "Der Film", False, 3, 5)
        self.assertEqual(sum(cmd == "add_schedule" for cmd, _ in self.client.calls), 1)

    async def test_series_record(self):
        self.client.schedules = api.parse_xml("<schedules/>")
        self.client.epg = grouped(("C1", [program()]))
        await self.guide.record("C1", "P1", NOW-30, "Der Film", True, 1, 15, True)
        fields = self.client.calls[-1][1]
        self.assertEqual(fields["margine_before"], "60")
        self.assertEqual(fields["margine_after"], "900")
        self.assertEqual(fields["by_epg"].findtext("repeat"), "true")
        self.assertEqual(fields["by_epg"].findtext("new_only"), "true")
        self.assertEqual(fields["by_epg"].findtext("recordings_to_keep"), "0")

    async def test_reject_stale_lock_and_invalid_margins(self):
        self.client.schedules = api.parse_xml("<schedules/>")
        self.client.epg = grouped(("C1", [program()]), ("C2", [program()]))
        for args in [
            ("C1", "P1", NOW-30, "Wrong title", False, 3, 5),
            ("C1", "P1", NOW-31, "Der Film", False, 3, 5),
            ("C2", "P1", NOW-30, "Der Film", False, 3, 5),
            ("C1", "P1", NOW-30, "Der Film", False, -1, 5),
            ("C1", "P1", NOW-30, "Der Film", False, True, 5),
        ]:
            with self.assertRaises(api.APIError):
                await self.guide.record(*args)
        self.assertFalse(any(c == "add_schedule" for c, _ in self.client.calls))

    async def test_reject_series_unsupported_and_existing_timer(self):
        self.client.schedules = api.parse_xml("<schedules/>")
        self.client.epg = grouped(("C1", [program(flags="")]))
        with self.assertRaises(api.APIError):
            await self.guide.record("C1", "P1", NOW-30, "Der Film", True, 3, 5)
        self.client.epg = grouped(("C1", [program(flags="<is_record/>")]))
        with self.assertRaises(api.APIError):
            await self.guide.record("C1", "P1", NOW-30, "Der Film", False, 3, 5)
        self.client.epg = grouped(("C1", [program()]))
        self.client.timers = api.parse_xml("<recordings><recording><channel_id>C1</channel_id>" + program() + "</recording></recordings>")
        with self.assertRaises(api.APIError):
            await self.guide.record("C1", "P1", NOW-30, "Der Film", False, 3, 5)
        self.assertFalse(any(c == "add_schedule" for c, _ in self.client.calls))

    async def test_active_order_without_timer_is_marked_and_blocks_repeat(self):
        self.client.schedules = api.parse_xml(
            '<schedules><schedule><schedule_id>order</schedule_id><active>true</active>'
            '<by_epg><channel_id>C1</channel_id><program_id>P1</program_id><repeat>false</repeat>'
            + program() + '</by_epg></schedule></schedules>')
        rows, _, _ = await self.guide.search("Reise", "all")
        self.assertTrue(next(r for r in rows if r["channel_id"] == "C1" and r["program_id"] == "P1")["scheduled"])
        self.assertFalse(next(r for r in rows if r["channel_id"] == "C2")["scheduled"])
        # Fresh manager simulates a restart and an empty in-memory duplicate guard.
        fresh = guide.GuideManager(self.client)
        self.client.epg = grouped(("C1", [program()]))
        with self.assertRaisesRegex(api.APIError, "Aufnahmeauftrag bereits vorhanden"):
            await fresh.record("C1", "P1", NOW-30, "Der Film", False, 3, 5)
        self.assertFalse(any(c == "add_schedule" for c, _ in self.client.calls))

    async def test_pause_resume_preserve_settings_and_targets(self):
        schedule, fields, row = await self.guide.fresh_series("series1", True, display=True)
        self.assertEqual(row["channel"], "TV 1")
        self.assertEqual(fields["priority"], "1")
        self.assertEqual(fields["day_mask"], "62")
        self.assertEqual(fields["start_before"], "72000")
        self.assertEqual(fields["start_after"], "36000")
        self.assertEqual(fields["new_only"], "true")
        self.assertEqual(fields["recordings_to_keep"], "3")
        self.assertEqual(fields["margine_before"], "-1")
        self.assertEqual(fields["margine_after"], "-1")
        self.assertEqual(fields["targets"].findtext("target"), "keep-this")
        self.assertTrue(await self.guide.change_series("series1", True, guide.schedule_fingerprint(schedule)))
        self.assertEqual(self.client.schedules.findtext("schedule/active"), "false")
        schedule, _, _ = await self.guide.fresh_series("series1", False)
        self.assertTrue(await self.guide.change_series("series1", False, guide.schedule_fingerprint(schedule)))
        self.assertFalse(any(c in ("remove_schedule", "remove_object", "stop_recording") for c, _ in self.client.calls))

    async def test_series_incomplete_and_changed_rejected(self):
        schedule, _, _ = await self.guide.fresh_series("series1", True)
        fp = guide.schedule_fingerprint(schedule)
        schedule.find("priority").text = "0"
        with self.assertRaises(api.APIError):
            await self.guide.change_series("series1", True, fp)
        schedule.find("by_epg").remove(schedule.find("by_epg/day_mask"))
        with self.assertRaises(api.APIError):
            await self.guide.fresh_series("series1", True)
        self.assertFalse(any(c == "update_schedule" for c, _ in self.client.calls))

    async def test_ack_not_observed(self):
        schedule, _, _ = await self.guide.fresh_series("series1", True)
        self.client.ignore_update = True
        self.assertFalse(await self.guide.change_series("series1", True, guide.schedule_fingerprint(schedule)))

    def test_live_program_identity_and_record_capability(self):
        rows = api.parse_live_channels(CHANNELS, EPG, NOW)
        row = next(r for r in rows if r["id"] == "S1")
        self.assertEqual((row["channel_id"], row["program_id"]), ("C1", "P1"))
        self.assertTrue(row["series_capable"])

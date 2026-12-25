"""Contract tests using synthetic TV Mosaic replies, no HA instance required."""
import asyncio
import importlib.util
from pathlib import Path
import sys
import unittest

spec = importlib.util.spec_from_file_location(
    "tvmosaic_api", Path(__file__).parents[1] / "custom_components/tvmosaic_monitor/api.py"
)
api = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = api
spec.loader.exec_module(api)

def envelope(payload, escaped=False):
    from html import escape
    result = escape(payload) if escaped else payload
    return f'<response xmlns="http://www.dvblogic.com"><status_code>0</status_code><xml_result>{result}</xml_result></response>'

class ParserTest(unittest.TestCase):
    def test_nested_xml(self):
        self.assertEqual(api.parse_response(envelope("<server_info><version>8.0.0</version></server_info>"), "server_info").findtext("version"), "8.0.0")

    def test_escaped_xml(self):
        self.assertEqual(api.parse_response(envelope('<devices xmlns="http://www.dvblogic.com"/>', True), "devices").tag, "devices")

    def test_status_errors(self):
        with self.assertRaises(api.AuthError):
            api.parse_response("<response><status_code>2002</status_code></response>", "devices")
        with self.assertRaises(api.APIError):
            api.parse_response("<response><status_code>1003</status_code></response>", "devices")
        with self.assertRaises(api.APIError):
            api.parse_response("<html/>", "devices")

    def test_reject_dtd(self):
        with self.assertRaises(api.APIError):
            api.parse_xml('<!DOCTYPE a [<!ENTITY x "x">]><a>&x;</a>')

    def test_two_channels(self):
        devices = api.parse_xml("<devices><device><id>t1</id><name>Tuner 1</name><state>active</state><status>streaming</status></device></devices>")
        t = api.parse_tuners(devices)[0]
        detail = api.parse_xml('<device_status><status>streaming</status><streaming><channel id="a" name="A" quality="80" strength="40" errors="2" bitrate="100"/><channel id="b" name="B" quality="70" strength="50" errors="3" bitrate="120"/></streaming></device_status>')
        t = api.parse_detail(detail, t)
        self.assertEqual(t.aggregate("quality", "min"), 70)
        self.assertEqual(t.aggregate("errors"), 5)
        self.assertEqual(t.aggregate("bitrate"), 220)
        self.assertIsNone(t.aggregate("packets"))

    def test_idle_unknown(self):
        t = api.Tuner("t1", "Tuner 1", "active", "idle")
        t = api.parse_detail(api.parse_xml("<device_status><status>idle</status></device_status>"), t)
        self.assertEqual(t.channels, ())
        self.assertIsNone(t.aggregate("quality", "min"))

    def test_missing_stream_details(self):
        t = api.Tuner("t1", "Tuner 1", "active", "streaming")
        t = api.parse_detail(api.parse_xml("<device_status><status>streaming</status></device_status>"), t)
        self.assertIsNone(t.channels)

    def test_read_only(self):
        client = api.TVMosaicClient(None, "localhost")
        with self.assertRaises(api.APIError):
            asyncio.run(client.request("start_scan"))

    def test_snapshot_optional_details(self):
        class Fake(api.TVMosaicClient):
            async def request(self, command, **fields):
                if command == "get_server_info":
                    return api.parse_xml("<server_info><version>8.0.0</version><install_id>test</install_id></server_info>")
                if command == "get_devices":
                    return api.parse_xml("<devices><device><id>t1</id><status>streaming</status><state>active</state></device></devices>")
                raise api.APIError("not supported")

        s = asyncio.run(Fake(None, "localhost").snapshot())
        self.assertEqual(s.version, "8.0.0")
        self.assertEqual(s.tuners[0].status, "streaming")
        self.assertIsNone(s.tuners[0].channels)
        self.assertIsNone(s.avail_space)



class SeriesScheduleTest(unittest.TestCase):
    NOW = 1700000000

    def fixtures(self):
        schedules = api.parse_xml("""<schedules>
          <schedule><schedule_id>epg1</schedule_id><active>true</active><priority>1</priority>
            <margine_before>-1</margine_before><margine_after>300</margine_after>
            <by_epg><channel_id>c1</channel_id><repeat/><new_only/><day_mask>62</day_mask>
              <start_after>72000</start_after><start_before>-1</start_before><recordings_to_keep>0</recordings_to_keep>
              <program><name>Testserie</name></program></by_epg></schedule>
          <schedule><schedule_id>epg2</schedule_id><active>false</active>
            <by_epg><channel_id>c1</channel_id><repeat>true</repeat><new_only>false</new_only>
              <day_mask>0</day_mask><start_after>-1</start_after><start_before>-1</start_before><recordings_to_keep>3</recordings_to_keep>
              <program><name>Testserie</name></program></by_epg></schedule>
          <schedule><schedule_id>manual</schedule_id><active/>
            <manual><channel_id>c2</channel_id><title>Nachrichten</title><day_mask>255</day_mask>
            <start_time>1700007200</start_time><duration>1800</duration><recordings_to_keep>1</recordings_to_keep></manual></schedule>
          <schedule><schedule_id>pattern</schedule_id><active/>
            <by_pattern><channel_id>c2</channel_id><key_phrase>Doku</key_phrase><genre_mask>16</genre_mask>
            <day_mask>0</day_mask><recordings_to_keep>0</recordings_to_keep></by_pattern></schedule>
          <schedule><schedule_id>single</schedule_id><by_epg><repeat>false</repeat><program><name>Einzeltermin</name></program></by_epg></schedule>
          <schedule><schedule_id>once</schedule_id><manual><day_mask>0</day_mask><title>Einzeltermin</title></manual></schedule>
        </schedules>""")
        channels=api.parse_xml("<channels><channel><channel_id>c1</channel_id><channel_name>sixx</channel_name></channel><channel><channel_dvblink_id>c2</channel_dvblink_id><channel_name>Das Erste</channel_name></channel></channels>")
        settings=api.parse_xml("<recording_settings><before_margin>120</before_margin><after_margin>60</after_margin></recording_settings>")
        def item(rid,sid,start,conflict=False):
            return f"<recording><recording_id>{rid}</recording_id><schedule_id>{sid}</schedule_id><channel_id>c1</channel_id><program><name>Testserie</name><start_time>{start}</start_time><duration>60</duration><subname>Folgenname</subname>{'<is_record_conflict/>' if conflict else ''}</program></recording>"
        n=self.NOW
        timers=api.parse_xml("<recordings>"+item("future2","epg1",n+7200,True)+item("future1","epg1",n+3600)+item("future1","epg1",n+3600)+item("past","epg1",n-1)+item("outside","epg1",n+28*86400)+item("once","single",n+100)+"</recordings>")
        return schedules,timers,channels,settings

    def test_recurring_rules_only_and_exact_id_join(self):
        args=self.fixtures()
        rules={r["id"]:r for r in api.parse_series_schedules(*args,self.NOW)}
        self.assertEqual(set(rules),{"epg1","epg2","manual","pattern"})
        epg=rules["epg1"]
        self.assertEqual((epg["title"],epg["channel"],epg["rule_type"],epg["active"],epg["new_only"]),("Testserie","sixx","epg",True,True))
        self.assertEqual((epg["day_mask"],epg["start_after"],epg["recordings_to_keep"],epg["priority"]),(62,72000,0,1))
        self.assertEqual((epg["pre_roll_seconds"],epg["pre_roll_source"],epg["post_roll_seconds"],epg["post_roll_source"]),(120,"default",300,"schedule"))
        self.assertEqual((epg["upcoming_count"],epg["next_start"],epg["conflict_count"]),(2,self.NOW+3600,1))
        self.assertEqual([x["episode_title"] for x in epg["upcoming"]],["Folgenname","Folgenname"])
        self.assertEqual((rules["epg2"]["active"],rules["epg2"]["upcoming_count"],rules["epg2"]["next_start"]),(False,0,None))
        self.assertEqual((rules["manual"]["channel"],rules["manual"]["manual_duration"],rules["manual"]["new_only"]),("Das Erste",1800,None))
        self.assertEqual((rules["pattern"]["title"],rules["pattern"]["genre_mask"],rules["pattern"]["new_only"]),("Doku",16,None))

    def test_missing_timer_data_is_not_zero(self):
        schedules,timers,channels,settings=self.fixtures()
        rules=api.parse_series_schedules(schedules,None,channels,settings,self.NOW)
        self.assertTrue(all(r["upcoming_count"] is None and r["next_start"] is None for r in rules))
        broken=api.ET.SubElement(timers,"recording")
        api.ET.SubElement(broken,"schedule_id").text="epg1"
        rules={r["id"]:r for r in api.parse_series_schedules(schedules,timers,channels,settings,self.NOW)}
        self.assertIsNone(rules["epg1"]["upcoming_count"])
        self.assertEqual(rules["epg2"]["upcoming_count"],0)

    def test_client_read_only_series_requests(self):
        schedules,timers,channels,settings=self.fixtures()
        class Fake(api.TVMosaicClient):
            calls=[]
            async def request(self,command,**fields):
                self.calls.append(command)
                if command=="get_recordings":
                    raise api.APIError("offline")
                return {"get_schedules":schedules,"get_channels":channels,"get_recording_settings":settings}[command]
        client=Fake(None,"localhost")
        rules,available=asyncio.run(client.list_series_schedules())
        self.assertFalse(available)
        self.assertEqual(len(rules),4)
        self.assertEqual(set(client.calls),{"get_schedules","get_recordings","get_channels","get_recording_settings"})
        self.assertTrue(all(r["upcoming_count"] is None for r in rules))
        with self.assertRaises(api.APIError):
            asyncio.run(api.TVMosaicClient(None,"localhost").request("remove_schedule"))

class RecordingTest(unittest.TestCase):
    NOW = 1700000000

    def timers(self, *rows):
        xml = "<recordings>"
        for rid, schedule, start, duration in rows:
            xml += f"<recording><recording_id>{rid}</recording_id><schedule_id>{schedule}</schedule_id><channel_id>c1</channel_id><is_active>false</is_active><program><name>Test {rid}</name><start_time>{start}</start_time><duration>{duration}</duration></program></recording>"
        return api.parse_xml(xml + "</recordings>")

    def test_series_exclusions_are_not_recording_timers(self):
        n = self.NOW
        timers = self.timers(*[(rid, "series", n+600+i*3600, 1800)
            for i, rid in enumerate(("cancelled", "explicit_false", "scheduled",
                                      "conflict", "active", "unknown_flags"))])
        flags = {"cancelled": "<is_repeat_record/>",
                 "explicit_false": "<is_repeat_record>true</is_repeat_record><is_record>false</is_record>",
                 "scheduled": "<is_repeat_record/><is_record/>",
                 "conflict": "<is_repeat_record/><is_record_conflict/>",
                 "active": "<is_repeat_record/>",
                 "unknown_flags": ""}
        for row in timers.findall("recording"):
            rid = row.findtext("recording_id")
            program = row.find("program")
            program.extend(api.parse_xml("<flags>"+flags[rid]+"</flags>"))
            if rid == "active":
                row.find("is_active").text = "true"
        rules = api.parse_xml("<schedules><schedule><schedule_id>series</schedule_id><active/>"
            "<by_epg><repeat/><channel_id>c1</channel_id><program><name>Testserie</name>"
            "</program></by_epg></schedule></schedules>")
        parsed = api.parse_management_recordings(timers, rules, None, None, n)
        self.assertEqual([r.id for r in parsed], ["scheduled", "conflict", "active", "unknown_flags"])
        self.assertFalse(next(r for r in parsed if r.id == "active").can_cancel)
        self.assertEqual(api.upcoming_recordings(api.parse_recordings(timers, rules, None, None), n), parsed)
        series = api.parse_series_schedules(rules, timers, None, None, n)[0]
        self.assertTrue(series["active"])
        self.assertEqual(series["upcoming_count"], 4)
        self.assertEqual(series["conflict_count"], 1)
        # When only cancelled episodes remain, the active rule must still
        # exist but no phantom timer may reappear, even as a schedule-only row.
        for timer in list(timers):
            if timer.findtext("recording_id") not in ("cancelled", "explicit_false"):
                timers.remove(timer)
        self.assertEqual(api.parse_management_recordings(timers, rules, None, None, n), ())
        rule = api.parse_series_schedules(rules, timers, None, None, n)[0]
        self.assertTrue(rule["active"])
        self.assertEqual(rule["upcoming_count"], 0)
        self.assertIsNone(rule["next_start"])

    def test_schedule_margin_and_window(self):
        n = self.NOW
        timers = self.timers(("future", "s1", n + 60, 1800),
                             ("past", "s1", n - 1, 1800),
                             ("week3", "s1", n + 21 * 86400, 1800),
                             ("boundary", "s1", n + 28 * 86400, 1800),
                             ("last", "s1", n + 28 * 86400 - 1, 1800))
        rules = api.parse_xml("<schedules><schedule><schedule_id>s1</schedule_id><active>true</active><margine_after>600</margine_after></schedule></schedules>")
        channels = api.parse_xml("<channels><channel><channel_id>c1</channel_id><channel_name>Das Erste HD</channel_name></channel></channels>")
        storage = api.parse_xml("<recording_settings><after_margin>120</after_margin></recording_settings>")
        parsed = api.upcoming_recordings(api.parse_recordings(timers, rules, channels, storage), n)
        self.assertEqual([r.id for r in parsed], ["future", "week3", "last"])
        self.assertEqual(parsed[0].channel, "Das Erste HD")
        self.assertEqual(parsed[0].end, n + 1860)
        self.assertEqual(parsed[0].post_roll_seconds, 600)
        self.assertEqual(parsed[0].recording_end, n + 2460)
        self.assertEqual(parsed[0].margin_source, "schedule")

    def test_management_includes_single_orders_and_all_future_timers(self):
        n = self.NOW
        timers = self.timers(("matched", "matched-rule", n+60, 1800),
                             ("far", "far-rule", n+45*86400, 1800),
                             ("past", "past-rule", n-1, 1800))
        def single(sid, start, active="true", repeat="false"):
            return (f'<schedule><schedule_id>{sid}</schedule_id><active>{active}</active>'
                    '<margine_before>180</margine_before><margine_after>300</margine_after>'
                    f'<by_epg><channel_id>c1</channel_id><program_id>P1</program_id><repeat>{repeat}</repeat>'
                    f'<program><name>Eisenbahn-Romantik (1094)</name><start_time>{start}</start_time>'
                    '<duration>1800</duration></program></by_epg></schedule>')
        rules = api.parse_xml('<schedules>' + single("matched-rule", n+60) +
                              single("pending1", n+19*86400) + single("pending2", n+19*86400) +
                              single("far-rule", n+45*86400) + single("past-rule", n-1) +
                              single("disabled", n+100, active="false") +
                              single("series", n+100, repeat="true") +
                              single("unknown", "") +
                              '<schedule><schedule_id>manual</schedule_id><active>true</active><manual>'
                              f'<title>Manuell</title><channel_id>c1</channel_id><start_time>{n+35*86400}</start_time>'
                              '<duration>120</duration><day_mask>0</day_mask></manual></schedule></schedules>')
        channels = api.parse_xml('<channels><channel><channel_id>c1</channel_id><channel_name>SR HD</channel_name></channel></channels>')
        result = api.parse_management_recordings(timers, rules, channels, None, n)
        self.assertEqual([r.id for r in result], ["matched", "schedule:pending1", "schedule:pending2",
                                                "schedule:manual", "far", "schedule:unknown"])
        pending = result[1]
        self.assertEqual((pending.channel, pending.start, pending.end, pending.post_roll_seconds),
                         ("SR HD", n+19*86400, n+19*86400+1800, 300))
        self.assertTrue(pending.schedule_only)
        self.assertFalse(pending.can_cancel)
        self.assertFalse(result[0].schedule_only)
        self.assertTrue(result[0].can_cancel)
        self.assertIsNone(result[-1].start)
        self.assertIsNone(result[-1].recording_start)
        self.assertEqual(len([r for r in result if r.title == "Eisenbahn-Romantik (1094)"]), 3)

    def test_zero_and_default_margin(self):
        timers = self.timers(("a", "s1", self.NOW + 100, 1000), ("b", "s2", self.NOW + 200, 2000))
        rules = api.parse_xml("<schedules><schedule><schedule_id>s1</schedule_id><margine_after>0</margine_after></schedule><schedule><schedule_id>s2</schedule_id><margine_after>-1</margine_after></schedule></schedules>")
        storage = api.parse_xml("<recording_settings><after_margin>300</after_margin></recording_settings>")
        a, b = api.parse_recordings(timers, rules, None, storage)
        self.assertEqual(a.post_roll_seconds, 0)
        self.assertEqual(a.recording_end, a.end)
        self.assertEqual(b.post_roll_seconds, 300)
        self.assertEqual(b.margin_source, "default")

    def test_unknown_margin_not_guessed(self):
        timers = self.timers(("a", "s1", self.NOW + 100, 1000))
        storage = api.parse_xml("<recording_settings><after_margin>300</after_margin></recording_settings>")
        result = api.parse_recordings(timers, None, None, storage)
        self.assertIsNone(result[0].post_roll_seconds)
        self.assertIsNone(result[0].recording_end)
        self.assertEqual(result[0].margin_source, "unknown")

    def test_disabled_schedule(self):
        timers = self.timers(("a", "s1", self.NOW + 100, 1000))
        rules = api.parse_xml("<schedules><schedule><schedule_id>s1</schedule_id><active>false</active></schedule></schedules>")
        self.assertEqual(api.parse_recordings(timers, rules, None, None), ())

    def test_invalid_timer_not_assumed_empty(self):
        with self.assertRaises(api.APIError):
            api.parse_recordings(api.parse_xml("<recordings><recording/></recordings>"), None, None, None)
        self.assertIsNone(api.upcoming_recordings(None, self.NOW))

    def test_empty_timer_list(self):
        self.assertEqual(api.parse_recordings(api.parse_xml("<recordings/>"), None, None, None), ())

    def test_status_only_success_and_failure(self):
        api.parse_response("<response><status_code>0</status_code></response>", None)
        with self.assertRaises(api.APIError):
            api.parse_response("<response><status_code>1003</status_code></response>", None)
        with self.assertRaises(api.AuthError):
            api.parse_response("<response><status_code>2002</status_code></response>", None)
        with self.assertRaises(api.APIError):
            api.parse_response("<response><status_code>0</status_code></response>", "recordings")

    def test_request_roots_and_explicit_epg(self):
        class FakeResponse:
            status = 200
            def __init__(self, payload):
                self.payload = payload
                self.content = self
            async def __aenter__(self):
                return self
            async def __aexit__(self, *args):
                return None
            async def iter_chunked(self, size):
                yield self.payload.encode()
        class FakeSession:
            def __init__(self):
                self.calls = []
            def post(self, url, **kwargs):
                data = kwargs["data"]
                self.calls.append((data["command"], api.parse_xml(data["xml_param"]).tag))
                payload = {
                    "get_schedules": envelope("<schedules/>"),
                    "force_epg_update": "<response><status_code>0</status_code></response>",
                    "get_recordings": envelope("<recordings/>"),
                    "get_channels": envelope("<channels/>"),
                }[data["command"]]
                return FakeResponse(payload)
        async def run():
            s = FakeSession()
            c = api.TVMosaicClient(s, "localhost")
            await c._refresh_recordings(None)
            self.assertEqual(c._recordings, ())
            self.assertIn(("get_schedules", "schedules_request"), s.calls)
            self.assertNotIn(("force_epg_update", "force_epg_update"), s.calls)
            count = len(s.calls)
            await c._refresh_recordings(None)
            self.assertEqual(len(s.calls), count)
            await c.refresh_epg()
            self.assertEqual(s.calls[-1], ("force_epg_update", "force_epg_update"))
            await c._refresh_recordings(None)
            self.assertEqual(len(s.calls), count + 4)
        asyncio.run(run())

    def test_optional_endpoint_failure(self):
        class Fake(api.TVMosaicClient):
            async def request(self, command, **fields):
                if command == "get_recordings":
                    return api.parse_xml("<recordings><recording><recording_id>a</recording_id><schedule_id>s1</schedule_id><channel_id>c1</channel_id><program><name>A</name><start_time>1700000100</start_time><duration>100</duration></program></recording></recordings>")
                raise api.APIError("unsupported")
        async def run():
            client = Fake(None, "localhost")
            await client._refresh_recordings(None)
            self.assertEqual(len(client._recordings), 1)
            self.assertIsNone(client._recordings[0].post_roll_seconds)
        asyncio.run(run())


class EPGTrackerTest(unittest.TestCase):
    def test_request_is_not_completion(self):
        tracker = api.EPGTracker()
        tracker.observe({"a": "idle"}, 1000)
        tracker.begin_request(1010)
        self.assertEqual(tracker.feedback().status, "requesting")
        tracker.complete_request(True, 1011)
        self.assertEqual(tracker.feedback().status, "awaiting_scan")
        self.assertEqual(tracker.feedback().request_result, "accepted")
        self.assertIsNone(tracker.feedback().last_finished)
        tracker.observe({"a": "idle"}, 1612)
        self.assertEqual(tracker.feedback().status, "completion_unconfirmed")
        self.assertIsNone(tracker.feedback().last_finished)

    def test_explicit_finish(self):
        tracker = api.EPGTracker()
        tracker.observe({"a": "idle"}, 1000)
        tracker.begin_request(1010)
        tracker.complete_request(True, 1011)
        tracker.observe({"a": "epg_scanning"}, 1020)
        self.assertEqual(tracker.feedback().active_tuners, ("a",))
        self.assertEqual(tracker.feedback().last_started, 1020)
        changed = tracker.observe({"a": "epg_scan_finished"}, 1040)
        self.assertTrue(changed)
        self.assertEqual(tracker.feedback().status, "scan_finished")
        self.assertEqual(tracker.feedback().last_finished, 1040)
        self.assertEqual(tracker.feedback().last_ended, 1040)
        self.assertFalse(tracker.observe({"a": "epg_scan_finished"}, 1050))
        self.assertEqual(tracker.feedback().last_finished, 1040)

    def test_scan_disappears_without_confirmation(self):
        tracker = api.EPGTracker()
        tracker.observe({"a": "epg_scanning"}, 1000)
        tracker.observe({"a": "idle"}, 1020)
        self.assertEqual(tracker.feedback().status, "scan_ended_unconfirmed")
        self.assertEqual(tracker.feedback().last_ended, 1020)
        self.assertIsNone(tracker.feedback().last_finished)

    def test_multi_tuner_partial_completion(self):
        tracker = api.EPGTracker()
        tracker.observe({"a": "epg_scanning", "b": "epg_scanning"}, 1000)
        tracker.observe({"a": "epg_scan_finished", "b": "epg_scanning"}, 1020)
        self.assertEqual(tracker.feedback().status, "scanning")
        self.assertIsNone(tracker.feedback().last_finished)
        tracker.observe({"a": "epg_scan_finished", "b": "idle"}, 1040)
        self.assertEqual(tracker.feedback().status, "scan_ended_unconfirmed")
        self.assertIsNone(tracker.feedback().last_finished)
        tracker.observe({"a": "epg_scan_finished", "b": "epg_scan_finished"}, 1060)
        self.assertEqual(tracker.feedback().status, "scan_finished")
        self.assertEqual(tracker.feedback().last_finished, 1060)

    def test_old_finished_flag_not_new_confirmation(self):
        tracker = api.EPGTracker()
        tracker.observe({"a": "epg_scan_finished"}, 1000)
        tracker.begin_request(1010)
        tracker.complete_request(True, 1012)
        tracker.observe({"a": "epg_scan_finished"}, 1030)
        self.assertEqual(tracker.feedback().status, "awaiting_scan")
        self.assertIsNone(tracker.feedback().last_finished)

    def test_short_scan_event(self):
        tracker = api.EPGTracker()
        tracker.observe({"a": "idle"}, 1000)
        tracker.observe({"a": "epg_scan_finished"}, 1010)
        self.assertEqual(tracker.feedback().last_finished, 1010)
        self.assertIsNone(tracker.feedback().last_started)

    def test_failed_request(self):
        tracker = api.EPGTracker()
        tracker.begin_request(1010)
        tracker.complete_request(False, 1011)
        self.assertEqual(tracker.feedback().request_result, "failed")
        self.assertEqual(tracker.feedback().status, "request_failed")
        self.assertIsNone(tracker.feedback().last_accepted)

    def test_restart_does_not_invent_finish(self):
        old = api.EPGTracker()
        old.observe({"a": "epg_scanning"}, 1000)
        restored = api.EPGTracker()
        restored.restore(old.stored())
        restored.observe({"a": "epg_scan_finished"}, 2000)
        self.assertEqual(restored.feedback().status, "completion_unconfirmed")
        self.assertEqual(restored.feedback().last_started, 1000)
        self.assertIsNone(restored.feedback().last_finished)


class MetadataTest(unittest.TestCase):
    def test_metadata_and_recording_duration(self):
        raw = api.parse_xml("<recordings><recording><recording_id>r</recording_id><schedule_id>s</schedule_id><program><name>Test</name><start_time>1700000100</start_time><duration>3600</duration><year>2021</year><repeat/><premiere>false</premiere><subname>Episode</subname><season_num>3</season_num><episode_num>4</episode_num><hdtv/><cat_drama/><is_repeat_record/><is_record_conflict/></program></recording></recordings>")
        rules = api.parse_xml("<schedules><schedule><schedule_id>s</schedule_id><active>true</active><margine_after>300</margine_after><margine_before>120</margine_before><priority>1</priority></schedule></schedules>")
        r = api.parse_recordings(raw, rules, None, None)[0]
        self.assertEqual(r.duration_seconds, 3600)
        self.assertEqual(r.recording_duration_seconds, 4020)
        self.assertEqual(r.recording_start, 1699999980)
        self.assertEqual(r.production_year, 2021)
        self.assertEqual(r.broadcast_type, "repeat")
        self.assertEqual(r.genre, "drama")
        self.assertEqual((r.season, r.episode), (3, 4))
        self.assertTrue(r.series_recording)
        self.assertTrue(r.hd)
        self.assertTrue(r.conflict)
        self.assertEqual(r.priority, 1)

    def test_missing_metadata_not_invented(self):
        raw = api.parse_xml("<recordings><recording><program><name>Test</name><start_time>1700000100</start_time><duration>3600</duration></program></recording></recordings>")
        r = api.parse_recordings(raw, None, None, None)[0]
        self.assertIsNone(r.production_year)
        self.assertEqual(r.broadcast_type, "unmarked")
        self.assertIsNone(r.conflict)
        self.assertIsNone(r.series_recording)
        self.assertIsNone(r.recording_duration_seconds)

if __name__ == "__main__":
    unittest.main()

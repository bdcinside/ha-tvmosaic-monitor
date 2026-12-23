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


class RecordingTest(unittest.TestCase):
    NOW = 1700000000

    def timers(self, *rows):
        xml = "<recordings>"
        for rid, schedule, start, duration in rows:
            xml += f"<recording><recording_id>{rid}</recording_id><schedule_id>{schedule}</schedule_id><channel_id>c1</channel_id><is_active>false</is_active><program><name>Test {rid}</name><start_time>{start}</start_time><duration>{duration}</duration></program></recording>"
        return api.parse_xml(xml + "</recordings>")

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

if __name__ == "__main__":
    unittest.main()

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

if __name__ == "__main__":
    unittest.main()

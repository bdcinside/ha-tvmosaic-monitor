"""Management safety contract tests, using synthetic data and no live requests."""
import asyncio
from dataclasses import replace
import importlib.util
from pathlib import Path
import sys
import time
import types
import unittest

root = Path(__file__).parents[1] / "custom_components/tvmosaic_monitor"
package = types.ModuleType("test_tvmosaic")
package.__path__ = [str(root)]
sys.modules[package.__name__] = package
from test_tvmosaic import api, confirmation as cf


def item(oid="a", state=3, deletable="true", desc="Dramedy, USA 2014"):
    return api.parse_xml(f"<recorded_tv><object_id>{oid}</object_id><channel_name>SIXX</channel_name><state>{state}</state><can_be_deleted>{deletable}</can_be_deleted><size>1024</size><video_info><name>Grey's Anatomy</name><start_time>1700000000</start_time><duration>3300</duration><year>2026</year><subname>Weißt du, wer du bist?</subname><short_desc>{desc}</short_desc></video_info></recorded_tv>")


class ManagementTest(unittest.TestCase):
    def test_metadata(self):
        r = api.parse_archived_recording(item(desc="Weißt du, wer du bist?\nDramedy, USA 2014\nStaffel 10, Folge 17"))
        self.assertEqual((r.production_year, r.production_year_source, r.season, r.episode), (2014, "short_desc", 10, 17))
        r = api.parse_archived_recording(item(desc="Im Jahr 2014 trifft sie einen Arzt."))
        self.assertEqual((r.production_year, r.production_year_source), (2026, "year"))

    def test_archive_episode_title_from_description(self):
        element = item(desc="Weißt du, wer du bist?\nDramedy, USA 2014\nAltersfreigabe: ab 6\nCristina rettet ihrem Patienten das Leben.")
        info = element.find("video_info")
        info.remove(info.find("subname"))
        result = api.parse_archived_recording(element)
        self.assertEqual((result.episode_title, result.episode_title_source), ("Weißt du, wer du bist?", "short_desc"))
        self.assertEqual(result.production_year, 2014)
        self.assertEqual(result.details.age_rating, "ab 6")
        self.assertEqual(result.details.production_country, "USA")
        self.assertIn("Cristina rettet ihrem Patienten das Leben.", result.details.description)

    def test_timer_episode_title_from_description(self):
        row = api.parse_xml("<recordings><recording><recording_id>real</recording_id><program><name>Grey's Anatomy</name><start_time>1900000000</start_time><duration>3300</duration><subname> </subname><short_desc>Weißt du, wer du bist?&lt;br/&gt;Dramedy, USA 2014&lt;br/&gt;Altersfreigabe: ab 6</short_desc></program></recording></recordings>")
        parsed = api.parse_recordings(row,None,None,None)[0]
        self.assertEqual((parsed.episode_title, parsed.episode_title_source), ("Weißt du, wer du bist?", "short_desc"))
        self.assertEqual((parsed.production_year, parsed.production_year_source), (2014, "short_desc"))
        self.assertEqual(parsed.details.description, "Weißt du, wer du bist?\nDramedy, USA 2014\nAltersfreigabe: ab 6")
        self.assertEqual(parsed.details.age_rating, "ab 6")
        self.assertEqual(parsed.details.production_country, "USA")

    def test_details_without_editorial_fields(self):
        details = api.program_details(api.parse_xml("<program><name>Test</name></program>"))
        self.assertIsNone(details.description)
        self.assertIsNone(details.age_rating)
        self.assertIsNone(details.production_country)
        details = api.program_details(api.parse_xml("<program><short_desc>Ein Film von 2014.</short_desc></program>"))
        self.assertIsNone(details.production_country)
        self.assertIsNone(details.age_rating)

    def test_episode_title_source_priority_and_ambiguity(self):
        def extract(desc, subtitle=None, series="Series"):
            node = api.parse_xml("<program><name>Series</name></program>")
            api.ET.SubElement(node, "short_desc").text = desc
            if subtitle is not None:
                api.ET.SubElement(node, "subname").text = subtitle
            return api.extract_episode_title(node, series)
        metadata = "Fallback title\nDramedy, USA 2014\nSynopsis"
        self.assertEqual(extract(metadata, "Real title."), ("Real title.", "subname"))
        self.assertEqual(extract(metadata, "Series"), ("Fallback title", "short_desc"))
        self.assertEqual(extract("Staffel 10, Folge 17\nEpisodentitel: Real title.\nDramedy, USA 2014"), ("Real title.", "short_desc"))
        self.assertEqual(extract("Dramedy, USA 2014\nPlot begins here"), (None, None))
        self.assertEqual(extract("A plot sentence.\nUSA 2014"), (None, None))
        self.assertEqual(extract("Series\nDramedy, USA 2014"), (None, None))
        self.assertEqual(extract("First line\nSecond ambiguous line\nDramedy, USA 2014"), (None, None))
        self.assertEqual(extract("Plot without metadata or title", "S10 E17"), (None, None))
        self.assertEqual(extract("Staffel 10, Folge 17\nFallback title\nDramedy, USA 2014"), ("Fallback title", "short_desc"))

    def test_archive_series_metadata_is_explicit_and_public(self):
        element = item()
        for key, value in (("schedule_id", "series-rule"), ("schedule_name", "Grey's Anatomy"),
                           ("schedule_series", "true"), ("parent_id", "recorder-by-date"),
                           ("url", "http://server/recording.ts"), ("thumbnail", "http://server/thumb")):
            api.ET.SubElement(element, key).text = value
        row = api.parse_archived_recording(element)
        public = api.public_recording(row)
        self.assertEqual((public["schedule_id"], public["schedule_name"], public["schedule_series"],
                          public["parent_id"]), ("series-rule", "Grey's Anatomy", True, "recorder-by-date"))
        self.assertNotIn("playback_url", public)
        self.assertNotIn("thumbnail_url", public)
        element.find("schedule_series").text = "false"
        self.assertIs(api.parse_archived_recording(element).schedule_series, False)
        self.assertIsNone(api.parse_archived_recording(item()).schedule_series)

    def test_archive_permissions(self):
        self.assertTrue(api.parse_archived_recording(item()).can_delete)
        for state in (0, 9):
            self.assertFalse(api.parse_archived_recording(item(state=state)).can_delete)
        self.assertFalse(api.parse_archived_recording(item(deletable="false")).can_delete)

    def test_real_id_only(self):
        now = int(time.time())+600
        def timer(rid):
            return api.parse_xml(f"<recordings><recording>{rid}<program><name>Show</name><start_time>{now}</start_time><duration>300</duration></program></recording></recordings>")
        self.assertFalse(api.parse_recordings(timer(""),None,None,None)[0].can_cancel)
        self.assertTrue(api.parse_recordings(timer("<recording_id>real</recording_id>"),None,None,None)[0].can_cancel)
        self.assertFalse(api.parse_recordings(timer("<recording_id>real</recording_id><is_active/>"),None,None,None)[0].can_cancel)

    def test_stage_replay_and_account(self):
        st = cf.ConfirmationStore()
        fingerprints = (("a",1,"title","sender"),)
        token = st.issue("user","entry","delete",fingerprints,1)
        for args in [("other","entry","delete",1),("user","different","delete",1),("user","entry","cancel",1),("user","entry","delete",2)]:
            with self.assertRaises(api.APIError): st.consume(token,*args)
        first = st.consume(token,"user","entry","delete",1)
        with self.assertRaises(api.APIError): st.consume(token,"user","entry","delete",1)
        final, slot = st.issue_final("user","entry","delete",first.fingerprints)
        self.assertIn(slot,(0,2))
        self.assertEqual(st.consume(final,"user","entry","delete",2,slot).fingerprints,fingerprints)
        with self.assertRaises(api.APIError): st.consume(final,"user","entry","delete",2,slot)

    def test_final_confirmation_must_move_and_be_correct(self):
        st = cf.ConfirmationStore()
        fingerprints = (("a",1,"title","sender"),)
        for expected in (0,2):
            token = st.issue("user","entry","cancel",fingerprints,2,expected)
            with self.assertRaises(api.APIError):
                st.consume(token,"user","entry","cancel",2,1)
            with self.assertRaises(api.APIError):
                st.consume(token,"user","entry","cancel",2,expected)
            token = st.issue("user","entry","cancel",fingerprints,2,expected)
            self.assertEqual(st.consume(token,"user","entry","cancel",2,expected).confirmation_slot,expected)
        with self.assertRaises(api.APIError):
            st.issue("user","entry","delete",fingerprints,2,1)
        token, slot = st.issue_final("user","entry","delete",fingerprints)
        with self.assertRaises(api.APIError):
            st.consume(token,"user","entry","delete",2,None)

    def test_bulk_timer_selection_and_pre_roll_guard(self):
        now=int(time.time())
        def row(rid):
            return api.Recording(rid,"Title","TV",now+600,now+1200,0,now+1200,"default",can_cancel=True)
        a,b=row("a"),row("b")
        rows={"a":a,"b":b}
        self.assertEqual(cf.verify_rows(rows,["a","b"],"cancel"),[a,b])
        with self.assertRaises(api.APIError):
            cf.verify_rows({"a":a,"b":replace(b,recording_start=now-10)},["a","b"],"cancel")
        with self.assertRaises(api.APIError):
            cf.verify_rows({"a":a,"b":replace(b,can_cancel=False)},["a","b"],"cancel")
        many={str(i):row(str(i)) for i in range(101)}
        with self.assertRaises(api.APIError):
            cf.verify_rows(many,list(many),"cancel")

    def test_target_revalidation(self):
        r = api.parse_archived_recording(item())
        rows = {"a":r}
        target = (cf.fingerprint(r),)
        self.assertEqual(cf.verify_rows(rows,["a"],"delete",target),[r])
        for modified in (replace(r,title="Different"),replace(r,can_delete=False,state=0)):
            with self.assertRaises(api.APIError): cf.verify_rows({"a":modified},["a"],"delete",target)
        for ids in ([],["a","a"],["absent"]):
            with self.assertRaises(api.APIError): cf.verify_rows(rows,ids,"delete")

    def test_running_recording_list_and_stop_validation(self):
        class Fake:
            async def list_archive(self):
                return (
                    api.parse_archived_recording(item(oid="live",state=0)),
                    api.parse_archived_recording(item(oid="complete",state=3)),
                    api.parse_archived_recording(item(oid="unknown",state=9)),
                )
        client=Fake()
        running=asyncio.run(cf.fresh_rows(client,"stop"))
        self.assertEqual(list(running),["live"])
        self.assertEqual(cf.verify_rows(running,["live"],"stop")[0].state,0)
        with self.assertRaises(api.APIError):
            cf.verify_rows(running,["complete"],"stop")
        self.assertEqual(len(asyncio.run(cf.fresh_rows(client,"delete"))),3)

    def test_cancel_reconciles_ambiguous_server_error_without_retry(self):
        now = int(time.time())
        def row(rid, offset):
            return api.Recording(rid, "Test", "TV", now+offset, now+offset+1000, 0,
                                 now+offset+1000, "default", can_cancel=True)
        a,b,c,d,e = [row(rid, 600+i*3600) for i,rid in enumerate("abcde")]
        class Fake:
            def __init__(self, fail_read=False):
                self.calls, self.fail_read = [], fail_read
            async def request(self, command, **fields):
                self.calls.append((command, fields))
                if fields["recording_id"] != "a":
                    raise api.APIError("TV Mosaic status code '1000'")
            async def list_management_timers(self):
                self.calls.append(("list", {}))
                if self.fail_read:
                    raise api.APIError("offline")
                return (c, replace(d, id="replacement"), replace(e, id="order", schedule_only=True, can_cancel=False))
        async def run():
            client = Fake()
            results = await cf.cancel_timers(client, [a,b,c,d,e])
            self.assertEqual([r["ok"] for r in results], [True,True,False,False,False])
            self.assertEqual(results[1]["outcome"], "not_listed")
            self.assertIn("1000", results[1]["error"])
            self.assertTrue(all("weiterhin" in r["error"] for r in results[2:]))
            self.assertEqual(client.calls, [("remove_recording", {"recording_id":r.id}) for r in (a,b,c,d,e)]+[("list", {})])
            offline = Fake(fail_read=True)
            result = (await cf.cancel_timers(offline,[b]))[0]
            self.assertFalse(result["ok"])
            self.assertIn("Prüfung fehlgeschlagen", result["error"])
            started = Fake()
            result = (await cf.cancel_timers(started,[replace(b,recording_start=now-1)]))[0]
            self.assertFalse(result["ok"])
            self.assertEqual(started.calls, [])
        asyncio.run(run())

    def test_exact_mutation_requests(self):
        class Reply:
            status = 200
            def __init__(self): self.content = self
            async def __aenter__(self): return self
            async def __aexit__(self, *args): return None
            async def iter_chunked(self, size): yield b"<response><status_code>0</status_code></response>"
        class Session:
            def __init__(self): self.calls = []
            def post(self, url, **kwargs):
                data = kwargs["data"]
                xml = api.parse_xml(data["xml_param"])
                self.calls.append((data["command"], xml.tag, [(el.tag, el.text) for el in xml]))
                return Reply()
        async def run():
            session = Session()
            client = api.TVMosaicClient(session, "localhost")
            await client.request("remove_recording", recording_id="timer")
            await client.request("remove_object", object_id="file")
            await client.request("stop_recording", object_id="active-file")
            with self.assertRaises(api.APIError):
                await client.request("remove_schedule", schedule_id="series")
            self.assertEqual(session.calls, [
                ("remove_recording", "remove_recording", [("recording_id", "timer")]),
                ("remove_object", "object_remover", [("object_id", "file")]),
                ("stop_recording", "stop_recording", [("object_id", "active-file")]),
            ])
        asyncio.run(run())

    def test_archive_discovery_matches_kodi(self):
        class Reply:
            status = 200
            def __init__(self, content):
                self.content = self
                self.payload = content
            async def __aenter__(self): return self
            async def __aexit__(self, *args): return None
            async def iter_chunked(self, size): yield self.payload.encode()
        class Session:
            def __init__(self): self.calls = []
            def post(self, url, **kwargs):
                data = kwargs["data"]
                xml = api.parse_xml(data["xml_param"])
                fields = {e.tag:e.text or "" for e in xml}
                self.calls.append((data["command"], xml.tag, fields))
                if fields["object_id"] == "":
                    payload = '<object><containers><container><object_id>unrelated:</object_id><source_id>other</source_id></container><container><object_id>recorder-prefix:</object_id><source_id>'+api.RECORDER_SOURCE_ID.lower()+'</source_id></container></containers></object>'
                elif fields["object_id"] == "recorder-prefix:" + api.RECORDINGS_BY_DATE_ID:
                    payload = api.ET.tostring(api.parse_xml("<object><items/></object>"), encoding="unicode")
                    root = api.parse_xml(payload)
                    root.find("items").append(item(oid="file-1"))
                    payload = api.ET.tostring(root, encoding="unicode")
                else:
                    return Reply("<response><status_code>1001</status_code></response>")
                return Reply("<response><status_code>0</status_code><xml_result>"+payload+"</xml_result></response>")
        async def run():
            session=Session()
            rows=await api.TVMosaicClient(session,"localhost").list_archive()
            self.assertEqual([r.id for r in rows],["file-1"])
            self.assertEqual(session.calls,[
                ("get_object","object_requester",{"object_id":"","children_request":"true","server_address":"localhost"}),
                ("get_object","object_requester",{"object_id":"recorder-prefix:"+api.RECORDINGS_BY_DATE_ID,"children_request":"true","server_address":"localhost"}),
            ])
        asyncio.run(run())

    def test_no_recorder_is_not_empty_archive(self):
        class Fake(api.TVMosaicClient):
            async def request(self, command, **fields):
                assert command == "get_object" and fields["object_id"] == ""
                return api.parse_xml("<object><containers/></object>")
        with self.assertRaisesRegex(api.APIError,"recorder could not be uniquely discovered"):
            asyncio.run(Fake(None,"localhost").list_archive())

    def test_empty_archive(self):
        class Fake(api.TVMosaicClient):
            async def request(self, command, **fields):
                if not fields["object_id"]:
                    return api.parse_xml(f"<object><containers><container><object_id>recorder:</object_id><source_id>{api.RECORDER_SOURCE_ID}</source_id></container></containers></object>")
                assert fields["object_id"] == "recorder:" + api.RECORDINGS_BY_DATE_ID
                return api.parse_xml("<object><items/></object>")
        self.assertEqual(asyncio.run(Fake(None,"localhost").list_archive()),())

    def test_paged_archive(self):
        class Fake(api.TVMosaicClient):
            async def request(self, command, **fields):
                assert command == "get_object"
                if not fields["object_id"]:
                    return api.parse_xml(f"<object><containers><container><object_id>recorder:</object_id><source_id>{api.RECORDER_SOURCE_ID}</source_id></container></containers></object>")
                assert fields["object_id"] == "recorder:" + api.RECORDINGS_BY_DATE_ID
                if "requested_count" not in fields:
                    raise api.ResponseTooLarge("XML response too large")
                assert fields["requested_count"] == "100"
                start = int(fields.get("start_position", "0"))
                root = api.parse_xml("<object><items/></object>")
                for i in range(start,min(101,start+100)):
                    root.find("items").append(item(oid=str(i)))
                return root
        result=asyncio.run(Fake(None,"localhost").list_archive())
        self.assertEqual(len(result),101)
        self.assertEqual(len({r.id for r in result}),101)


if __name__ == "__main__":
    unittest.main()

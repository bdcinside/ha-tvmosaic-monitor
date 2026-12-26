"""Contract tests for the new read/playback path; no live server or HA required."""
import asyncio
import sys
import types
import unittest
from pathlib import Path
from unittest.mock import AsyncMock
from yarl import URL
from aiohttp import web

package = types.ModuleType("test_tvmosaic_playback")
package.__path__ = [str(Path(__file__).parents[1] / "custom_components/tvmosaic_monitor")]
sys.modules[package.__name__] = package
from test_tvmosaic_playback import api, playback


def archive():
    return api.parse_archived_recording(api.parse_xml(
        '<recorded_tv><object_id>record1</object_id><channel_name>TV</channel_name>'
        '<state>3</state><can_be_deleted>true</can_be_deleted>'
        '<url>http://192.168.2.50:9270/rec?id=1</url>'
        '<thumbnail>http://192.168.2.50:9270/thumb.jpg</thumbnail>'
        '<video_info><name>Test</name><start_time>1700000000</start_time>'
        '<duration>3600</duration><short_desc>Test description</short_desc></video_info></recorded_tv>'
    ))


def channels():
    return api.parse_xml('<channels>'
        '<channel><channel_id>c1</channel_id><channel_dvblink_id>stream1</channel_dvblink_id>'
        '<channel_name>TV</channel_name><channel_type>0</channel_type><channel_number>1</channel_number></channel>'
        '<channel><channel_id>c2</channel_id><channel_dvblink_id>locked</channel_dvblink_id>'
        '<channel_name>Locked</channel_name><channel_type>0</channel_type><channel_child_lock>true</channel_child_lock></channel>'
        '<channel><channel_id>r</channel_id><channel_dvblink_id>radio</channel_dvblink_id>'
        '<channel_name>Radio</channel_name><channel_type>1</channel_type></channel></channels>')


class ParserTest(unittest.TestCase):
    def test_detect_stream_container_from_sample(self):
        self.assertEqual(playback.detect_container(b"\x00\x00\x00\x18ftypisom"), "MP4 / ISO-BMFF")
        self.assertEqual(playback.detect_container((b"\x47"+b"\x00"*187)*5), "MPEG-TS (188 Byte)")
        self.assertEqual(playback.detect_container((b"\x00"*4+b"\x47"+b"\x00"*187)*5), "MPEG-TS (192 Byte)")
        self.assertEqual(playback.detect_container(b"\x47nothing else"), "Unbekannt")
    def test_archive_urls_are_private(self):
        row=archive()
        self.assertIn("rec?id=1",row.playback_url)
        public=api.public_recording(row)
        self.assertTrue(public["has_playback"])
        self.assertTrue(public["has_thumbnail"])
        self.assertNotIn("playback_url",public)
        self.assertNotIn("thumbnail_url",public)
        self.assertEqual(public["details"]["description"],"Test description")

    def test_now_next_and_locked(self):
        epg=api.parse_xml('<epg_searcher><channel_epg><channel_id>c1</channel_id><dvblink_epg>'
              '<program><name>Now</name><start_time>1000</start_time><duration>100</duration></program>'
              '<program><name>Next</name><start_time>1100</start_time><duration>200</duration></program>'
              '</dvblink_epg></channel_epg></epg_searcher>')
        rows=api.parse_live_channels(channels(),epg,1050)
        self.assertEqual(len(rows),2)
        self.assertEqual((rows[0]["id"],rows[0]["title"],rows[0]["next_title"],rows[0]["end"]),("stream1","Now","Next",1100))
        self.assertTrue(rows[1]["locked"])
        self.assertIsNone(rows[1]["start"])
        self.assertEqual(api.parse_live_channels(channels(),None,1050)[0]["title"],"Kein EPG")


class PlaybackTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.client=api.TVMosaicClient(None,"192.168.2.50")
        self.client.archive_items={"record1":archive()}
        self.calls=[]
        async def request(command,**fields):
            self.calls.append((command,fields))
            if command=="get_channels":
                return channels()
            if command=="play_channel":
                return api.parse_xml('<stream><channel_handle>123</channel_handle><url>http://192.168.2.50:9270/live.m3u8</url></stream>')
            if command=="get_object_resume_info":
                return api.parse_xml('<resume_info><pos>1800</pos></resume_info>')
            return api.parse_xml('<response><status_code>0</status_code></response>')
        self.client.request=request
        self.store=playback.PlaybackStore()

    async def test_external_lifecycle_limit_and_ownership(self):
        first = await self.store.open(self.client, "user", "entry", "live", "stream1", "native", external=True)
        session = self.store.owned(first["session"], "user", "entry")
        session.readers = 1
        self.assertEqual(self.store.external_list("user", "entry")[0]["title"], "TV")
        self.assertEqual(self.store.external_list("other", "entry"), [])
        self.assertEqual(self.store.external_list("user", "other"), [])
        with self.assertRaises(api.APIError):
            await self.store.open(self.client, "user", "entry", "recording", "record1", "native", external=True)
        session.readers = 0
        second = await self.store.open(self.client, "user", "entry", "recording", "record1", "native", external=True)
        self.assertEqual(len(self.store.sessions), 1)
        self.assertTrue(session.closed)
        self.assertIn(("stop_channel", {"client_id": self.calls[1][1]["client_id"]}), self.calls)
        relay = self.store.owned(second["session"], "user", "entry")
        relay.touched -= 60
        touched = relay.touched
        self.store.keepalive(second["session"], "user", "entry")
        self.store.lookup(second["session"], second["path"].split("/")[-1])
        self.assertEqual(relay.touched, touched)
        relay.touched -= playback.IDLE
        await self.store.reap()
        self.assertEqual(self.store.sessions, {})
        with self.assertRaises(api.APIError):
            await self.store.open(self.client, "user", "entry", "recording", "record1", "transcoded", external=True)

    async def test_resume_cache_and_explicit_save(self):
        self.assertEqual(await self.client.resume_position("record1"),1800)
        self.assertEqual(await self.client.resume_position("record1"),1800)
        self.assertEqual(len(self.calls),1)
        await self.client.set_resume_position("record1",1200)
        self.assertEqual(self.calls[-1],("set_object_resume_info",{"object_id":"record1","pos":"1200"}))
        self.assertEqual(await self.client.resume_position("record1"),1200)
        with self.assertRaises(api.APIError):
            await self.client.set_resume_position("record1",0)
        with self.assertRaises(api.APIError):
            await self.client.set_resume_position("record1",4000)

    async def test_manual_resume_without_stream_and_expected_position(self):
        self.assertEqual(await self.store.manual_resume(self.client,"entry","record1"),1800)
        self.assertEqual(await self.store.manual_resume(self.client,"entry","record1",125,1800),125)
        self.assertEqual(self.calls[-1],("set_object_resume_info",{"object_id":"record1","pos":"125"}))
        self.assertEqual(self.store.sessions,{})
        self.assertNotIn("play_channel",[c[0] for c in self.calls])
        with self.assertRaises(api.APIError):
            await self.store.manual_resume(self.client,"entry","record1",126,100)
        with self.assertRaises(api.APIError):
            await self.store.manual_resume(self.client,"entry","record1",3601,1800)
        with self.assertRaises(api.APIError):
            await self.store.manual_resume(self.client,"entry","unknown",100,1800)
        with self.assertRaises(api.APIError):
            await self.store.manual_resume(self.client,"entry","record1",100,None)
        self.assertEqual(len([c for c in self.calls if c[0]=="set_object_resume_info"]),1)

    async def test_manual_resume_does_not_conflict_with_auto_sync(self):
        result=await self.store.open(self.client,"user","entry","recording","record1","transcoded")
        session=self.store.owned(result["session"],"user","entry")
        await self.store.enable_resume(session)
        with self.assertRaises(api.APIError):
            await self.store.manual_resume(self.client,"entry","record1",100,1800)
        self.assertNotIn("set_object_resume_info",[c[0] for c in self.calls])
        await self.store.close(session)
        self.assertEqual(await self.store.manual_resume(self.client,"entry","record1",100,1800),100)

    async def test_native_transcode_and_scope(self):
        native=await self.store.open(self.client,"user","entry","recording","record1","native")
        self.assertEqual(native["url"],"http://192.168.2.50:9270/rec?id=1")
        self.assertEqual(self.calls,[])
        result=await self.store.open(self.client,"user","entry","recording","record1","transcoded",720)
        url=URL(result["url"])
        self.assertEqual(url.query["id"],"1")
        self.assertEqual(url.query["transcoder"],"hls")
        self.assertEqual(url.query["height"],"720")
        self.assertEqual(url.query["bitrate"],"3500")
        session=self.store.owned(result["session"],"user","entry")
        with self.assertRaises(api.APIError):
            self.store.owned(result["session"],"other","entry")
        with self.assertRaises(api.APIError):
            self.store.owned(result["session"],"user","wrong")
        _, key=result["path"].rsplit("/",1)
        self.assertEqual(self.store.lookup(result["session"],key)[1],url)
        with self.assertRaises(web.HTTPNotFound):
            self.store.lookup(result["session"],"arbitrary")
        await self.store.close(session)
        with self.assertRaises(web.HTTPNotFound):
            self.store.lookup(result["session"],key)
        self.assertEqual(self.calls,[],"Closing a stored recording stream must not stop or delete recordings")

    async def test_diagnose_archive_bounded_http_ranges_without_playback(self):
        requests=[]; reads=[]
        size=8_000_000
        sample=((b"\x47"+b"\x01"*187)*22)[:4096]
        class Content:
            def __init__(self,data): self.data=data
            async def read(self,n):
                reads.append(n); chunk=self.data[:min(n,777)];self.data=self.data[len(chunk):];return chunk
        class Response:
            def __init__(self,status,headers,data=b""):
                self.status=status;self.headers=headers;self.content=Content(data)
            async def __aenter__(self): return self
            async def __aexit__(self,*exc): return False
        class HttpClient:
            def head(self,url,**kwargs):
                requests.append(("HEAD",url,kwargs));return Response(200,{"Content-Type":"application/octet-stream","Content-Length":str(size),"Accept-Ranges":"bytes","Set-Cookie":"SECRET"})
            def get(self,url,**kwargs):
                requests.append(("GET",url,kwargs));start,end=map(int,kwargs["headers"]["Range"][6:].split("-"))
                data=sample if start==0 else b"\x02"*4096
                return Response(206,{"Content-Type":"application/octet-stream","Content-Length":"4096","Content-Range":f"bytes {start}-{end}/{size}","Accept-Ranges":"bytes"},data)
        self.client.session=HttpClient()
        result=await self.store.diagnose_recording(self.client,"record1")
        self.assertEqual(result["duration_seconds"],3600)
        self.assertEqual(result["container"],"MPEG-TS (188 Byte)")
        self.assertEqual(result["reported_size_bytes"],size)
        self.assertEqual(result["nonzero_range"],"confirmed")
        self.assertFalse(result["same_sample"])
        self.assertEqual([x[0] for x in requests],["HEAD","GET","GET"])
        self.assertEqual(requests[-1][2]["headers"]["Range"],"bytes=4000000-4004095")
        self.assertTrue(all(not r[2]["allow_redirects"] for r in requests))
        self.assertTrue(all(r[2]["headers"]["Accept-Encoding"]=="identity" for r in requests))
        self.assertTrue(all(0<n<=4096 for n in reads))
        self.assertEqual(sum(p["sample_bytes"] for p in result["probes"]),8192)
        self.assertEqual(self.store.sessions,{})
        self.assertEqual(self.calls,[])
        self.assertNotIn("SECRET",str(result));self.assertNotIn("192.168",str(result));self.assertNotIn("rec?id=1",str(result))

    async def test_diagnose_ignored_range_and_unsupported_head(self):
        requests=[]; received=[]
        class Content:
            async def read(self,n):
                received.append(n); return (b"\x00\x00\x00\x18ftypisom"+b"x"*10000)[:n]
        class Response:
            def __init__(self,status,headers): self.status=status;self.headers=headers;self.content=Content()
            async def __aenter__(self): return self
            async def __aexit__(self,*exc): return False
        class HttpClient:
            def head(self,url,**kwargs):
                requests.append(("HEAD",None));return Response(405,{})
            def get(self,url,**kwargs):
                requests.append(("GET",kwargs["headers"]["Range"]))
                return Response(200,{"Content-Type":"video/mp4","Transfer-Encoding":"chunked"})
        self.client.session=HttpClient()
        report=await self.store.diagnose_recording(self.client,"record1")
        self.assertEqual(report["container"],"MP4 / ISO-BMFF")
        self.assertEqual(report["nonzero_range"],"ignored")
        self.assertIsNone(report["reported_size_bytes"])
        self.assertTrue(report["same_sample"])
        self.assertEqual(requests,[("HEAD",None),("GET","bytes=0-4095"),("GET","bytes=1048576-1052671")])
        self.assertEqual(received,[4096,4096])
        self.assertEqual(self.store.sessions,{})

    async def test_diagnose_rejects_bad_range_and_unknown_recording(self):
        class Content:
            async def read(self,n): return b"x"*n
        class Response:
            status=206;headers={"Content-Type":"video/mp4","Content-Range":"bytes 0-4095/100000","Content-Length":"4096"};content=Content()
            async def __aenter__(self): return self
            async def __aexit__(self,*exc): return False
        class HttpClient:
            def head(self,url,**kwargs): return Response()
            def get(self,url,**kwargs): return Response()
        self.client.session=HttpClient()
        result=await self.store.diagnose_recording(self.client,"record1")
        self.assertEqual(result["nonzero_range"],"unconfirmed")
        self.assertFalse(result["probes"][-1]["range_confirmed"])
        with self.assertRaises(api.APIError): await self.store.diagnose_recording(self.client,"https://example.test/other")
        async with self.store.diagnostic_lock:
            with self.assertRaises(api.APIError): await self.store.diagnose_recording(self.client,"record1")

    async def test_default_quality_and_vlc_playlist_scope(self):
        transcoded = await self.store.open(self.client, "user", "entry", "recording", "record1", "transcoded")
        self.assertEqual(URL(transcoded["url"]).query["height"], "480")
        self.assertNotIn("external_path", transcoded)
        token, key = transcoded["path"].split("/")[-2:]
        request = types.SimpleNamespace(scheme="https", host="ha.example:8123")
        with self.assertRaises(web.HTTPNotFound):
            playback.external_playlist(self.store, request, token, key)
        native = await self.store.open(self.client, "user", "entry", "recording", "record1", "native")
        token, key = native["path"].split("/")[-2:]
        self.assertEqual(native["external_path"], native["path"] + "/stream.ts")
        self.assertEqual(native["playlist_path"], native["path"] + "/stream.m3u")
        playlist = playback.external_playlist(self.store, request, token, key)
        self.assertEqual(playlist.text, "#EXTM3U\n#EXTINF:-1,TV Mosaic\nhttps://ha.example:8123" + native["external_path"] + "\n")
        self.assertNotIn("192.168.2.50", playlist.text)
        self.assertEqual(playlist.headers["Cache-Control"], "no-store")
        self.assertIn("TV-Mosaic.m3u", playlist.headers["Content-Disposition"])
        with self.assertRaises(web.HTTPNotFound):
            playback.external_playlist(self.store, request, token, "invalid")
        await self.store.close(self.store.owned(token, "user", "entry"))
        with self.assertRaises(web.HTTPNotFound):
            playback.external_playlist(self.store, request, token, key)

    async def test_vlc_head_recording_and_live(self):
        class Response:
            status = 200
            headers = {"Content-Type": "application/octet-stream", "Content-Length": "999",
                       "Accept-Ranges": "bytes"}
            async def __aenter__(self):
                return self
            async def __aexit__(self, *exc):
                return False
        class HttpClient:
            calls = []
            def head(self, url, **kwargs):
                self.calls.append((url, kwargs))
                return Response()
        self.client.session = HttpClient()
        result = await self.store.open(self.client, "user", "entry", "recording", "record1", "native")
        token, key = result["path"].split("/")[-2:]
        request = types.SimpleNamespace(method="HEAD", headers={"Range": "bytes=0-",
                                                                 "Authorization": "Bearer PRIVATE"})
        response = await playback.serve_media(self.store, request, token, key, external=True)
        self.assertEqual(response.status, 200)
        self.assertEqual(response.headers["Content-Type"], "video/mp2t")
        self.assertEqual(response.headers["Content-Length"], "999")
        self.assertEqual(response.headers["Accept-Ranges"], "bytes")
        headers = self.client.session.calls[-1][1]["headers"]
        self.assertEqual(headers["Range"], "bytes=0-")
        self.assertNotIn("Authorization", headers)
        live = await self.store.open(self.client, "user", "entry", "live", "stream1", "native")
        lt, lk = live["path"].split("/")[-2:]
        response = await playback.serve_media(self.store, request, lt, lk, external=True)
        self.assertEqual(response.headers["Content-Type"], "video/mp2t")
        self.assertEqual(len(self.client.session.calls), 1, "Live HEAD must not open another upstream stream")

    async def test_vlc_native_stream_keeps_range_and_bytes(self):
        from aiohttp.test_utils import TestClient, TestServer
        raw = bytes([0x47]) + b"test-transport-stream"
        class Content:
            async def read(self, size):
                return raw[:5]
            async def iter_chunked(self, size):
                yield raw[5:]
        class Response:
            status = 206
            headers = {"Content-Type": "application/octet-stream", "Content-Length": str(len(raw)),
                       "Content-Range": f"bytes 10-{9+len(raw)}/999", "Accept-Ranges": "bytes"}
            content = Content()
            async def __aenter__(self):
                return self
            async def __aexit__(self, *exc):
                return False
        class HttpClient:
            calls = []
            def get(self, url, **kwargs):
                self.calls.append((url, kwargs))
                return Response()
        self.client.session = HttpClient()
        result = await self.store.open(self.client, "user", "entry", "recording", "record1", "native", external=True)
        relay = self.store.owned(result["session"], "user", "entry")
        relay.touched -= 60
        previous = relay.touched
        async def handler(request):
            return await playback.serve_media(self.store, request,
                request.match_info["token"], request.match_info["key"], external=True)
        app = web.Application()
        app.router.add_get(playback.PREFIX + "/{token}/{key}/stream.ts", handler)
        async with TestClient(TestServer(app)) as http:
            response = await http.get(result["external_path"], headers={"Range": "bytes=10-"})
            self.assertEqual(response.status, 206)
            self.assertEqual(await response.read(), raw)
            self.assertGreater(relay.touched, previous)
            self.assertEqual(response.headers["Content-Type"], "video/mp2t")
            self.assertEqual(response.headers["Content-Range"], Response.headers["Content-Range"])
            self.assertEqual(self.client.session.calls[-1][1]["headers"]["Range"], "bytes=10-")

    async def test_live_session_stop_only_own_client(self):
        with self.assertRaises(api.APIError):
            await self.store.open(self.client,"user","entry","live","locked","native")
        self.assertNotIn("play_channel",[c for c,_ in self.calls])
        result=await self.store.open(self.client,"user","entry","live","stream1","transcoded",480)
        fields=self.calls[-1][1]
        self.assertEqual(fields["stream_type"],"hls")
        self.assertEqual(fields["transcoder"].findtext("height"),"480")
        session=self.store.owned(result["session"],"user","entry")
        self.assertEqual(fields["client_id"],session.client_id)
        with self.assertRaises(api.APIError):
            await self.store.open(self.client,"user","entry","live","stream1","native")
        session.touched-=playback.IDLE+1
        await self.store.reap()
        self.assertEqual(self.calls[-1],("stop_channel",{"client_id":fields["client_id"]}))
        self.assertNotIn("stop_recording",[c for c,_ in self.calls])
        self.assertNotIn("remove_object",[c for c,_ in self.calls])

    async def test_http_relay_rewrites_playlist_and_ignores_request_auth(self):
        class Content:
            def __init__(self):
                self.parts = iter((b"#EX", b"TM3U\nse", b""))
            async def read(self, size):
                return next(self.parts, b"")
            async def iter_chunked(self, size):
                yield b"gment.ts\n"
        class Response:
            status=200
            headers={"Content-Type":"application/octet-stream"}
            content=Content()
            async def __aenter__(self):
                return self
            async def __aexit__(self, *exc):
                return False
        class HttpClient:
            calls=[]
            def get(self, url, **kwargs):
                self.calls.append((url,kwargs))
                return Response()
        self.client.session=HttpClient()
        result=await self.store.open(self.client,"user","entry","recording","record1","transcoded")
        token,key=result["path"].split("/")[-2:]
        request=types.SimpleNamespace(headers={"Authorization":"Bearer HA_SECRET","Cookie":"private=1"})
        response=await playback.serve_media(self.store,request,token,key)
        self.assertIn(playback.PREFIX,response.text)
        self.assertNotIn("192.168.2.50",response.text)
        get=self.client.session.calls[0][1]
        self.assertFalse(get["allow_redirects"])
        self.assertNotIn("Authorization",get["headers"])
        self.assertNotIn("Cookie",get["headers"])
        self.assertEqual(get["headers"]["Cache-Control"],"no-cache")
        self.assertEqual(response.headers["Cache-Control"],"no-store")
        with self.assertRaises(web.HTTPNotFound):
            await playback.serve_media(self.store,request,"invalid",key)

    async def test_hls_rewrite_and_origin_guard(self):
        result=await self.store.open(self.client,"user","entry","recording","record1","transcoded")
        session=self.store.owned(result["session"],"user","entry")
        upstream=URL("http://192.168.2.50:9270/hls/index.m3u8")
        rewritten=playback.rewrite_playlist(session,upstream,'#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key.bin"\nsegment.ts?foo=1\n')
        self.assertIn(playback.PREFIX,rewritten)
        self.assertIn(URL("http://192.168.2.50:9270/hls/segment.ts?foo=1"),session.links.values())
        self.assertNotIn("192.168.2.50",rewritten)
        for value in ("http://example.org/seg.ts","http://192.168.2.50:80/seg.ts","http://user:pass@192.168.2.50:9270/seg.ts"):
            with self.assertRaises(api.APIError):
                playback.rewrite_playlist(session,upstream,"#EXTM3U\n"+value+"\n")

if __name__=="__main__":
    unittest.main()

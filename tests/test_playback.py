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
            async def read(self, size):
                return b"#EXTM3U\nsegment.ts\n"
            async def iter_chunked(self, size):
                if False:
                    yield b""
        class Response:
            status=200
            headers={"Content-Type":"application/vnd.apple.mpegurl"}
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

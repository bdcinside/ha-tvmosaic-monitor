"""Server-owned cast lifecycle and resume safety; no Chromecast/network required."""
import asyncio
import sys
import types
import unittest
from pathlib import Path

package = types.ModuleType("test_tvmosaic_cast")
package.__path__ = [str(Path(__file__).parents[1] / "custom_components/tvmosaic_monitor")]
sys.modules[package.__name__] = package
from test_tvmosaic_cast import api, playback, cast

def state(value="idle", **attrs):
    return types.SimpleNamespace(state=value, attributes=attrs)

class CastTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.client=api.TVMosaicClient(None,"192.168.2.50")
        self.client.archive_items={"r":api.parse_archived_recording(api.parse_xml(
            '<recorded_tv><object_id>r</object_id><channel_name>TV</channel_name><state>3</state>'
            '<url>http://192.168.2.50:9270/rec</url><video_info><name>Test</name><start_time>1700000000</start_time><duration>3600</duration></video_info></recorded_tv>'))}
        self.calls=[]
        self.remote_position=0
        async def request(command,**fields):
            self.calls.append((command,fields))
            if command=="get_object_resume_info":
                return api.parse_xml(f"<resume_info><pos>{self.remote_position}</pos></resume_info>")
            if command=="set_object_resume_info":
                self.remote_position=int(fields["pos"])
            if command=="get_channels":
                return api.parse_xml('<channels><channel><channel_dvblink_id>channel</channel_dvblink_id><channel_type>0</channel_type></channel></channels>')
            if command=="play_channel":
                return api.parse_xml('<stream><channel_handle>1</channel_handle><url>http://192.168.2.50:9270/live</url></stream>')
            return api.parse_xml("<response><status_code>0</status_code></response>")
        self.client.request=request
        self.store=playback.PlaybackStore()
        self.states={"media_player.tv":state()}
        self.commands=[]
        async def invoke(entity,action,data,user):
            self.commands.append((entity,action,data,user))
        self.manager=cast.CastController(self.store,self.states.get,lambda:set(self.states),invoke,lambda:"http://192.168.2.1:8123")
    async def start(self,kind="recording",resume=False,replace=False):
        result=await self.manager.start(self.client,"u","e","media_player.tv",kind,"r" if kind=="recording" else "channel","Test",720,resume,replace)
        return self.manager.active["media_player.tv"],result
    def matching(self,c,pos=10,status="playing"):
        self.states[c.entity]=state(status,media_content_id=c.url,media_position=pos,media_duration=3600,supported_features=4096|1|2|4,volume_level=.5)
    async def test_cast_continues_without_browser_and_final_sync(self):
        c,info=await self.start()
        self.assertIn("/api/tvmosaic_monitor/playback/",c.url)
        self.assertEqual(self.commands[0][1],"play_media")
        self.assertEqual(self.commands[0][2]["media_content_type"],"application/vnd.apple.mpegurl")
        self.assertEqual(info["state"],"loading")
        self.matching(c,25)
        c.session.touched-=100
        await self.manager.poll()
        self.assertGreater(c.session.touched, c.started-1)
        self.assertEqual(self.remote_position,25)
        self.matching(c,31,"paused")
        await self.manager.poll()
        self.assertEqual(self.remote_position,31)
        self.assertEqual(len(self.manager.listing("u","e")["sessions"]),1)
        self.assertEqual(self.manager.listing("other","e")["sessions"],[])
        with self.assertRaises(api.APIError):
            await self.manager.control("other","e",c.session.token,"stop")
        await self.manager.control("u","e",c.session.token,"stop")
        self.assertEqual(self.commands[-1][1],"media_stop")
        self.assertNotIn(c.session.token,self.store.sessions)
        self.assertNotIn("stop_recording",[x[0] for x in self.calls])
    async def test_external_content_is_not_stopped_or_saved(self):
        c,_=await self.start()
        self.matching(c,25)
        await self.manager.poll()
        self.states[c.entity]=state("playing",media_content_id="http://other/video",media_position=900)
        await self.manager.poll()
        self.assertNotIn(c.entity,self.manager.active)
        self.assertEqual(self.remote_position,25)
        self.assertEqual([x[1] for x in self.commands],["play_media"])
    async def test_live_cleanup_unique_client_and_no_resume(self):
        c,_=await self.start("live")
        self.matching(c,120)
        await self.manager.poll()
        self.assertFalse(c.session.sync_enabled)
        original_client=c.session.client_id
        await self.manager.control("u","e",c.session.token,"stop")
        self.assertIn(("stop_channel",{"client_id":original_client}),self.calls)
        self.assertNotIn("set_object_resume_info",[x[0] for x in self.calls])
    async def test_resume_only_when_confirmed(self):
        self.remote_position=100
        c,_=await self.start(resume=True)
        self.matching(c,2)
        await self.manager.poll()
        self.assertEqual(self.commands[-1][1],"media_seek")
        self.assertEqual(self.remote_position,100)
        self.matching(c,102)
        await self.manager.poll()
        self.assertIsNone(c.resume_target)
        self.assertEqual(self.remote_position,102)
    async def test_other_writer_change_is_not_overwritten(self):
        self.remote_position=100
        result=await self.store.open(self.client,"u","e","recording","r","native")
        one=self.store.owned(result["session"],"u","e")
        await self.store.enable_resume(one)
        other=await self.store.open(self.client,"u","e","recording","r","transcoded")
        two=self.store.owned(other["session"],"u","e")
        await self.store.enable_resume(two)
        self.assertFalse(two.sync_enabled)
        await self.store.save_resume(one,150)
        self.assertEqual(self.remote_position,150)
        self.remote_position=200 # Kodi changed the authoritative server point.
        with self.assertRaises(api.APIError):
            await self.store.save_resume(one,160)
        self.assertEqual(self.remote_position,200)
        self.assertFalse(one.sync_enabled)
        await self.store.close(one)
        await self.store.enable_resume(two)
        self.assertTrue(two.sync_enabled)
    async def test_busy_or_unreachable_tv_not_replaced(self):
        self.states["media_player.tv"]=state("playing",media_content_id="other")
        with self.assertRaises(api.APIError):
            await self.start()
        self.assertEqual(self.commands,[])
        self.assertEqual(self.store.sessions,{})
        self.assertRaises(api.APIError,cast.reachable_cast_url,"http://homeassistant.local:8123","/api/tvmosaic_monitor/playback/xx/yy")
    async def test_confirmed_external_replacement_uses_load_without_stop(self):
        self.states["media_player.tv"]=state("paused",media_content_id="other",media_position=900)
        self.assertTrue(self.manager.listing("u","e")["players"][0]["busy"])
        c,_=await self.start(replace=True)
        self.assertEqual([x[1] for x in self.commands],["play_media"])
        self.assertEqual(self.commands[-1][2]["media_content_id"],c.url)
        self.assertEqual(self.remote_position,0)
    async def test_managed_recording_replacement_saves_current_position_and_releases(self):
        old,_=await self.start()
        self.matching(old,25)
        await self.manager.poll()
        self.matching(old,43)
        with self.assertRaises(api.APIError):
            await self.start()
        new,_=await self.start(resume=True,replace=True)
        self.assertNotEqual(old.session.token,new.session.token)
        self.assertNotIn(old.session.token,self.store.sessions)
        self.assertEqual(self.remote_position,43)
        self.assertEqual(new.resume_target,43)
        self.assertEqual([x[1] for x in self.commands],["play_media","media_stop","play_media"])
        self.assertNotIn("stop_recording",[x[0] for x in self.calls])
        with self.assertRaises(api.APIError):
            await self.manager.control("u","e",old.session.token,"stop")
    async def test_live_replacement_releases_tuner_before_opening_new_one(self):
        old,_=await self.start("live")
        self.matching(old)
        old_client=old.session.client_id
        new,_=await self.start("live",replace=True)
        self.assertNotEqual(old_client,new.session.client_id)
        commands=[c[0] for c in self.calls]
        self.assertLess(commands.index("stop_channel"),len(commands)-1-commands[::-1].index("play_channel"))
        self.assertIn(("stop_channel",{"client_id":old_client}),self.calls)
        self.assertNotIn(old.session.token,self.store.sessions)
    async def test_replacement_does_not_stop_or_save_unrelated_external_content(self):
        old,_=await self.start()
        self.matching(old,25)
        await self.manager.poll()
        self.states[old.entity]=state("playing",media_content_id="external",media_position=900)
        new,_=await self.start(replace=True)
        self.assertNotIn(old.session.token,self.store.sessions)
        self.assertIn(new.session.token,self.store.sessions)
        self.assertEqual(self.remote_position,25)
        self.assertEqual([x[1] for x in self.commands],["play_media","play_media"])
    async def test_rejected_load_does_not_stop_unrelated_content_or_leak_live_tuner(self):
        self.states["media_player.tv"]=state("playing",media_content_id="external")
        async def fail(entity,action,data,user):
            self.commands.append((entity,action,data,user))
            raise RuntimeError("rejected")
        self.manager.invoke=fail
        with self.assertRaises(api.APIError):
            await self.start("live",replace=True)
        self.assertEqual([x[1] for x in self.commands],["play_media"])
        self.assertEqual(self.store.sessions,{})
        self.assertEqual(self.manager.active,{})
        self.assertIn("stop_channel",[c[0] for c in self.calls])
    async def test_invalid_base_url_does_not_interrupt_previous_stream(self):
        old,_=await self.start("live")
        self.matching(old)
        self.manager.base_url=lambda:"http://homeassistant.local:8123"
        with self.assertRaises(api.APIError):
            await self.start("live",replace=True)
        self.assertIs(self.manager.active[old.entity],old)
        self.assertEqual([x[1] for x in self.commands],["play_media"])
    async def test_cors_is_scoped_to_cast(self):
        result=await self.store.open(self.client,"u","e","recording","r","native")
        session=self.store.owned(result["session"],"u","e")
        self.assertEqual(playback.cast_cors_headers(session),{})
        session.cast_entity="media_player.tv"
        cors=playback.cast_cors_headers(session)
        self.assertEqual(cors["Access-Control-Allow-Origin"],"*")
        self.assertNotIn("Access-Control-Allow-Credentials",cors)

if __name__=="__main__":
    unittest.main()

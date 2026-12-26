"""Access policies: authenticated user rights, entry isolation and all mutation stages."""
from pathlib import Path
import sys
import types
import unittest

package = types.ModuleType("permissions_tvmosaic")
package.__path__ = [str(Path(__file__).parents[1] / "custom_components/tvmosaic_monitor")]
sys.modules[package.__name__] = package
from permissions_tvmosaic.permissions import PermissionDenied, require_access, user_permissions


def user(uid="alice", *, admin=False, active=True, system=False):
    return types.SimpleNamespace(id=uid, is_admin=admin, is_active=active, system_generated=system)


class PermissionsTest(unittest.TestCase):
    def setUp(self):
        self.member = user()
        self.admin = user("admin", admin=True)

    def test_default_user_can_use_all_read_playback_and_single_recording_endpoints(self):
        for op in ("delete", "cancel", "stop"):
            require_access(self.member, {}, "manage", {"action": "list", "operation": op})
        require_access(self.member, {}, "series", {})
        for action in ("channels", "browse", "search", "record"):
            require_access(self.member, {}, "guide", {"action": action})
        for action in ("live", "resume", "manual_resume", "capabilities", "open", "close",
                       "keepalive", "save", "cast_list", "cast_start", "cast_control"):
            require_access(self.member, {}, "playback", {"action": action})

    def test_destructive_and_series_actions_are_denied_at_every_stage(self):
        for op in ("delete", "cancel", "stop"):
            for action in ("prepare", "confirm", "execute"):
                with self.assertRaises(PermissionDenied):
                    require_access(self.member, {}, "manage", {"action": action, "operation": op})
        for action in ("series_prepare", "series_confirm", "series_execute", "record"):
            with self.assertRaises(PermissionDenied):
                require_access(self.member, {}, "guide", {"action": action, "series": True})
        with self.assertRaises(PermissionDenied):
            require_access(self.member, {}, "playback", {"action": "diagnose_recording"})
        self.assertFalse(user_permissions(self.member, {})["direct_url"])

    def test_access_can_be_limited_by_entry_and_user_id(self):
        locked = {"allow_all_users": False, "allowed_users": ["bob"], "delete_users": ["alice"]}
        self.assertFalse(any(user_permissions(self.member, locked).values()))
        self.assertTrue(user_permissions(user("bob"), locked)["play"])
        self.assertFalse(user_permissions(user("bob"), locked)["delete"])
        self.assertTrue(user_permissions(self.member, {})["view"])
        self.assertTrue(all(user_permissions(self.admin, locked).values()))

    def test_explicit_grants_are_independent_and_revocable(self):
        opts = {"delete_users": ["alice"], "cancel_users": ["bob"], "series_users": ["bob"]}
        for action in ("prepare", "confirm", "execute"):
            require_access(self.member, opts, "manage", {"action": action, "operation": "delete"})
            for op in ("cancel", "stop"):
                with self.assertRaises(PermissionDenied):
                    require_access(self.member, opts, "manage", {"action": action, "operation": op})
                require_access(user("bob"), opts, "manage", {"action": action, "operation": op})
        require_access(user("bob"), opts, "guide", {"action": "record", "series": True})
        with self.assertRaises(PermissionDenied):
            require_access(self.member, {}, "manage", {"action": "execute", "operation": "delete"})

    def test_anonymous_inactive_and_system_users_denied(self):
        for principal in (None, user(active=False), user(system=True), user(active=False, admin=True)):
            self.assertFalse(any(user_permissions(principal, {}).values()))
            with self.assertRaises(PermissionDenied):
                require_access(principal, {}, "series", {})

    def test_unknown_actions_fail_closed(self):
        for endpoint, msg in (("future", {}), ("guide", {"action": "delete"}),
                              ("manage", {"action": "execute", "operation": "view"}),
                              ("playback", {"action": "unknown"})):
            with self.assertRaises(PermissionDenied):
                require_access(self.admin, {}, endpoint, msg)


class WebsocketBoundaryTest(unittest.IsolatedAsyncioTestCase):
    """Run handler bodies with stand-ins for HA and the TV Mosaic client."""
    def setUp(self):
        import ast
        from unittest.mock import AsyncMock, Mock
        source = Path(package.__path__[0]) / "management.py"
        handlers = [fn for fn in ast.parse(source.read_text()).body
                    if isinstance(fn, ast.AsyncFunctionDef) and fn.name.startswith("websocket_")]
        for fn in handlers:
            fn.decorator_list = []
        self.principal = user()
        self.principal.permissions = types.SimpleNamespace(check_entity=lambda entity, policy: entity == "media_player.allowed")
        self.conn = types.SimpleNamespace(user=self.principal, send_result=Mock(), send_error=Mock())
        self.store = types.SimpleNamespace(open=AsyncMock(return_value={
            "session": "owned", "path": "/relay", "url": "http://local-server/private",
            "external_path": "/relay/stream.ts",
        }))
        self.caster = types.SimpleNamespace(
            start=AsyncMock(), listing=Mock(return_value={"players": [
                {"entity_id": "media_player.allowed"}, {"entity_id": "media_player.denied"}],
                "sessions": [{"entity_id": "media_player.denied"}]}))
        self.runtime = types.SimpleNamespace(client=types.SimpleNamespace(), guide=types.SimpleNamespace())
        self.entry = types.SimpleNamespace(options={}, runtime_data=self.runtime, entry_id="test")
        self.hass = types.SimpleNamespace(data={"tvmosaic_monitor": {
            "confirmations": object(), "playback": self.store, "cast": self.caster,
        }})
        from permissions_tvmosaic.api import APIError
        self.fresh_rows = AsyncMock(return_value={})
        self.globals = dict(
            resolve_entry=lambda *_: self.entry, require_access=require_access,
            PermissionDenied=PermissionDenied, APIError=APIError, DOMAIN="tvmosaic_monitor",
            fresh_rows=self.fresh_rows, server_header=lambda _: None, POLICY_CONTROL="control",
        )
        exec(compile(ast.Module(body=handlers, type_ignores=[]), str(source), "exec"), self.globals)

    async def call(self, endpoint, **msg):
        self.conn.send_result.reset_mock()
        self.conn.send_error.reset_mock()
        await self.globals["websocket_" + endpoint](self.hass, self.conn, {"id": 1, **msg})

    async def test_list_succeeds_and_mutation_stops_before_server_io(self):
        await self.call("manage", action="list", operation="delete")
        self.conn.send_result.assert_called_once()
        self.assertTrue(self.conn.send_result.call_args.args[1]["permissions"]["view"])
        self.fresh_rows.reset_mock()
        for stage in ("prepare", "confirm", "execute"):
            await self.call("manage", action=stage, operation="delete")
            self.assertEqual(self.conn.send_error.call_args.args[1], "unauthorized")
            self.fresh_rows.assert_not_called()
        self.entry.options = {"allow_all_users": False}
        await self.call("manage", action="list", operation="delete")
        self.assertEqual(self.conn.send_error.call_args.args[1], "unauthorized")
        self.fresh_rows.assert_not_called()

    async def test_summary_reads_snapshot_without_server_io_and_respects_access(self):
        tuner = types.SimpleNamespace(name="Test tuner", state="active", status="streaming",
                                      aggregate=lambda key, mode: 80 if key == "quality" else None)
        self.runtime.data = types.SimpleNamespace(tuners=[tuner])
        self.globals["server_header"] = lambda _: {"tuners_in_use": 1}
        await self.call("summary")
        result = self.conn.send_result.call_args.args[1]
        self.assertEqual(result["server"], {"tuners_in_use": 1})
        self.assertEqual(result["tuners"][0]["quality"], 80)
        self.assertIsNone(result["tuners"][0]["strength"])
        self.fresh_rows.assert_not_called()
        self.entry.options = {"allow_all_users": False}
        await self.call("summary")
        self.assertEqual(self.conn.send_error.call_args.args[1], "unauthorized")
        self.conn.send_result.assert_not_called()

    async def test_playback_relay_only_for_non_admin(self):
        args = dict(action="open", kind="recording", mode="native", ids=["one"], height=480, sync=False)
        await self.call("playback", **args)
        payload = self.conn.send_result.call_args.args[1]
        self.assertNotIn("url", payload)
        self.assertEqual(payload["external_path"], "/relay/stream.ts")
        self.conn.user = user(admin=True)
        await self.call("playback", **args)
        self.assertIn("url", self.conn.send_result.call_args.args[1])

    async def test_cast_needs_ha_entity_control(self):
        await self.call("playback", action="cast_list")
        payload = self.conn.send_result.call_args.args[1]
        self.assertEqual(payload["players"], [{"entity_id": "media_player.allowed"}])
        self.assertEqual(payload["sessions"], [])
        await self.call("playback", action="cast_start", ids=["one"], kind="live", player="media_player.denied")
        self.assertEqual(self.conn.send_error.call_args.args[1], "unauthorized")
        self.caster.start.assert_not_called()

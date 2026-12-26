"""Resource migration tests, no Home Assistant instance required."""
import importlib
from pathlib import Path
import sys
import types
import unittest

package = types.ModuleType("test_tvmosaic_frontend")
package.__path__ = [str(Path(__file__).parents[1] / "custom_components/tvmosaic_monitor")]
sys.modules[package.__name__] = package
from test_tvmosaic_frontend.frontend import RESOURCE_URL, async_sync_resources, is_our_resource


class Collection:
    def __init__(self, items=()):
        self.items = [dict(item) for item in items]
        self.loaded = False
        self.writes = 0

    async def async_get_info(self):
        self.loaded = True

    def async_items(self):
        assert self.loaded
        return self.items[:]

    async def async_create_item(self, data):
        self.writes += 1
        self.items.append({"id": "new", "url": data["url"], "type": data["res_type"]})

    async def async_update_item(self, id, data):
        self.writes += 1
        next(i for i in self.items if i["id"] == id).update(url=data["url"], type=data["res_type"])

    async def async_delete_item(self, id):
        self.writes += 1
        self.items[:] = [i for i in self.items if i["id"] != id]


class ResourcesTest(unittest.IsolatedAsyncioTestCase):
    async def test_first_install_and_repeat(self):
        coll = Collection()
        self.assertEqual(await async_sync_resources(coll, writable=True), "created")
        self.assertEqual(coll.items, [{"id": "new", "url": RESOURCE_URL, "type": "module"}])
        await async_sync_resources(coll, writable=True)
        self.assertEqual(coll.writes, 1)

    async def test_update_and_deduplicate_only_our_local_urls(self):
        own = {"id": "old", "url": "/tvmosaic_monitor/recordings-card-0.8.15.js", "type": "module"}
        duplicate = {"id": "duplicate", "url": "/tvmosaic_monitor/recordings-card.js?v=3", "type": "module"}
        unrelated = {"id": "other", "url": "/hacsfiles/other/card.js", "type": "module"}
        external = {"id": "external", "url": "https://example.test/tvmosaic_monitor/recordings-card.js", "type": "module"}
        coll = Collection([own, duplicate, unrelated, external])
        self.assertEqual(await async_sync_resources(coll, writable=True), "ready")
        self.assertEqual(coll.items, [{**own, "url": RESOURCE_URL}, unrelated, external])

    async def test_yaml_never_modified(self):
        coll = Collection()
        self.assertEqual(await async_sync_resources(coll, writable=False), "yaml-missing")
        self.assertEqual(coll.writes, 0)
        coll = Collection([{"url": "/tvmosaic_monitor/recordings-card.js", "type": "module"}])
        self.assertEqual(await async_sync_resources(coll, writable=False), "yaml-present")
        self.assertEqual(coll.writes, 0)
        self.assertFalse(is_our_resource("//host/tvmosaic_monitor/recordings-card.js"))
        self.assertFalse(is_our_resource("/tvmosaic_monitor/not-recordings-card.js"))

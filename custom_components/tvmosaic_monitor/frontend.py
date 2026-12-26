"""Install the dashboard module once, using Lovelace's resource collection."""
from __future__ import annotations

import logging
import re
from urllib.parse import urlsplit

from .const import DOMAIN, VERSION

_LOGGER = logging.getLogger(__name__)
RESOURCE_URL = f"/{DOMAIN}/recordings-card-{VERSION}.js"
# Only our exact local endpoint (including historic versioned names and query
# strings) is managed. Never remove an external or unrelated resource.
_RESOURCE_PATH = re.compile(rf"/{DOMAIN}/recordings-card(?:-[0-9][0-9A-Za-z.\-]*)?\.js\Z")


def is_our_resource(url: str) -> bool:
    try:
        parts = urlsplit(url)
        return not parts.scheme and not parts.netloc and bool(_RESOURCE_PATH.fullmatch(parts.path))
    except (ValueError, TypeError):
        return False


async def async_sync_resources(collection, *, writable: bool) -> str:
    """Register or migrate one resource; leave YAML and other resources alone."""
    await collection.async_get_info()
    matches = [item for item in collection.async_items() if is_our_resource(item.get("url", ""))]
    if not writable:
        return "yaml-present" if matches else "yaml-missing"

    if not matches:
        await collection.async_create_item({"url": RESOURCE_URL, "res_type": "module"})
        return "created"

    keep = next((item for item in matches if item["url"] == RESOURCE_URL), matches[0])
    if keep["url"] != RESOURCE_URL or keep.get("type") != "module":
        await collection.async_update_item(keep["id"], {"url": RESOURCE_URL, "res_type": "module"})
    for item in matches:
        if item["id"] != keep["id"]:
            await collection.async_delete_item(item["id"])
    return "ready"


async def async_register_card(hass) -> None:
    """Best-effort integration with the supported HA release's resource store.

    The collection API is internal to HA. Failure must not break monitoring.
    YAML mode is user-owned and is never rewritten.
    """
    try:
        from homeassistant.components.lovelace.const import LOVELACE_DATA, MODE_STORAGE

        lovelace = hass.data[LOVELACE_DATA]
        result = await async_sync_resources(
            lovelace.resources, writable=lovelace.resource_mode == MODE_STORAGE
        )
        if result == "yaml-missing":
            _LOGGER.warning("Lovelace uses YAML resources. Add %s as a module once", RESOURCE_URL)
        elif result == "yaml-present":
            _LOGGER.debug("Existing TV Mosaic YAML resource retained")
        else:
            _LOGGER.debug("TV Mosaic dashboard module: %s", result)
    except Exception:
        _LOGGER.warning(
            "Automatic TV Mosaic dashboard resource setup failed. Add %s as a module "
            "in Settings > Dashboards > Resources if it is missing",
            RESOURCE_URL,
            exc_info=True,
        )

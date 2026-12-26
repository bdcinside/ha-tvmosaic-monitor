"""Entry-local access policy for authenticated Home Assistant users."""
from __future__ import annotations

USER_OPTIONS = ("allowed_users", "delete_users", "cancel_users", "series_users")
PERMISSIONS = ("view", "play", "record", "delete", "cancel", "stop", "series_manage",
               "diagnose", "direct_url")


class PermissionDenied(Exception):
    """The authenticated user lacks the requested TV Mosaic permission."""


def user_permissions(user, options):
    allowed = dict.fromkeys(PERMISSIONS, False)
    if user is None or not user.is_active or user.system_generated:
        return allowed
    if user.is_admin:
        return dict.fromkeys(PERMISSIONS, True)
    if not options.get("allow_all_users", True) and user.id not in options.get("allowed_users", []):
        return allowed
    allowed.update(view=True, play=True, record=True)
    allowed["delete"] = user.id in options.get("delete_users", [])
    allowed["cancel"] = allowed["stop"] = user.id in options.get("cancel_users", [])
    allowed["series_manage"] = user.id in options.get("series_users", [])
    return allowed


def require_access(user, options, endpoint, msg):
    """Authorize every request, including both confirmation stages."""
    permissions = user_permissions(user, options)
    action = msg.get("action")
    if endpoint == "manage":
        required = "view" if action == "list" else None
        if action in ("prepare", "confirm", "execute") and msg.get("operation") in ("delete", "cancel", "stop"):
            required = msg["operation"]
    elif endpoint in ("series", "summary"):
        required = "view"
    elif endpoint == "guide":
        required = {
            "channels": "view", "browse": "view", "timeline": "view", "search": "view",
            "record": "series_manage" if msg.get("series") else "record",
            "series_prepare": "series_manage", "series_confirm": "series_manage",
            "series_execute": "series_manage",
        }.get(action)
    elif endpoint == "playback":
        required = {
            "live": "view", "resume": "play", "manual_resume": "play",
            "diagnose_recording": "diagnose", "capabilities": "play", "open": "play",
            "close": "play", "keepalive": "play", "save": "play", "external_list": "play",
            "cast_list": "play", "cast_start": "play", "cast_control": "play",
        }.get(action)
    else:
        required = None
    if not permissions.get(required, False):
        raise PermissionDenied("Keine Berechtigung für diese TV-Mosaic-Funktion.")
    return permissions

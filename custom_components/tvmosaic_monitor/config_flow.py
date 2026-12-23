"""UI setup for the TV Mosaic integration."""
import voluptuous as vol
from homeassistant import config_entries
from homeassistant.const import CONF_HOST, CONF_PORT, CONF_USERNAME, CONF_PASSWORD
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.selector import TextSelector, TextSelectorConfig, TextSelectorType

from .api import APIError, AuthError, TVMosaicClient
from .const import DEFAULT_PORT, DOMAIN

SCHEMA = vol.Schema({
    vol.Required(CONF_HOST): str,
    vol.Required(CONF_PORT, default=DEFAULT_PORT): vol.All(vol.Coerce(int), vol.Range(min=1, max=65535)),
    vol.Optional(CONF_USERNAME, default=""): str,
    vol.Optional(CONF_PASSWORD, default=""): TextSelector(TextSelectorConfig(type=TextSelectorType.PASSWORD)),
})


class TVMosaicConfigFlow(config_entries.ConfigFlow, domain=DOMAIN):
    VERSION = 1

    async def async_step_user(self, user_input=None):
        errors = {}
        if user_input is not None:
            data = dict(user_input)
            data[CONF_HOST] = data[CONF_HOST].strip()
            host = data[CONF_HOST]
            client = None
            try:
                if not host or any(c in host for c in "/?#@ \t\r\n"):
                    raise ValueError("Invalid host")
                client = TVMosaicClient(
                    async_get_clientsession(self.hass), host, data[CONF_PORT],
                    data.get(CONF_USERNAME, ""), data.get(CONF_PASSWORD, ""),
                )
                info = await client.request("get_server_info")
                await client.request("get_devices")
            except AuthError:
                errors["base"] = "invalid_auth"
            except (APIError, ValueError):
                errors["base"] = "cannot_connect"
            else:
                await self.async_set_unique_id(
                    info.findtext("install_id") or f"{host}:{data[CONF_PORT]}"
                )
                self._abort_if_unique_id_configured()
                return self.async_create_entry(
                    title="TV Mosaic", data=data
                )
        return self.async_show_form(
            step_id="user", data_schema=SCHEMA, errors=errors,
        )

    async def async_step_reauth(self, entry_data):
        return await self.async_step_reauth_confirm()

    async def async_step_reauth_confirm(self, user_input=None):
        entry = self._get_reauth_entry()
        errors = {}
        if user_input is not None:
            data = {**entry.data, **user_input}
            client = TVMosaicClient(
                async_get_clientsession(self.hass), data[CONF_HOST], data[CONF_PORT],
                data.get(CONF_USERNAME, ""), data.get(CONF_PASSWORD, ""),
            )
            try:
                info = await client.request("get_server_info")
                await client.request("get_devices")
            except AuthError:
                errors["base"] = "invalid_auth"
            except (APIError, ValueError):
                errors["base"] = "cannot_connect"
            else:
                identity = info.findtext("install_id") or f"{data[CONF_HOST]}:{data[CONF_PORT]}"
                await self.async_set_unique_id(identity)
                self._abort_if_unique_id_mismatch(reason="wrong_account")
                return self.async_update_reload_and_abort(entry, data_updates=user_input)
        return self.async_show_form(
            step_id="reauth_confirm",
            data_schema=vol.Schema({
                vol.Optional(CONF_USERNAME, default=entry.data.get(CONF_USERNAME, "")): str,
                vol.Optional(CONF_PASSWORD, default=""): TextSelector(TextSelectorConfig(type=TextSelectorType.PASSWORD)),
            }),
            errors=errors,
        )

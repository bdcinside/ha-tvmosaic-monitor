# TV Mosaic Monitor

TVMosaic server monitoring integration for Home Assistant. Custom integration for TV Mosaic CE. Monitoring is read-only except the explicitly pressed EPG refresh button. No tuner activation, channel playback, recording actions or configuration changes are sent to the server.

## Install via Home Assistant Marketplace

1. Open Settings > Marketplace > Add from link.
2. Add `https://github.com/bdcinside/ha-tvmosaic-monitor` as type **Integration**.
3. Install or update **TV Mosaic Monitor**, then restart Home Assistant.
4. Go to Settings > Devices & services > Add integration > TV Mosaic Monitor.
5. Enter the TV Mosaic server hostname/IP, port (default 9270), and optional HTTP Basic credentials.

Keep the endpoint on a trusted local network: TV Mosaic uses HTTP by default. No credentials or host addresses belong in this repository.

## Entities

The server device provides version, discovered tuner/device count, configured (API state "active") device count, streaming device count, active channel count, and available/total recording disk space where supported.
Each detected tuner gets its own device with state, activity, active channels, signal strength, signal quality, bitrate, consumers, packets, errors, discontinuities, and lock status. Multiple channels on one tuner are exposed as attributes. Quality/strength use the lowest reported value and counters/bitrate aggregate by channel. Counters may reset when stream sessions change. They are **not** lifetime totals.

Disabled tuners may not be returned by the API or may appear in an inactive state. "Configured" is not necessarily the same as physically enabled. Idle tuners have unknown signal values, not zero. Device discovery is refreshed every 30 seconds; entities are added for newly detected IDs. No watching or recording is started to obtain signal measurements.

## Recording preview and EPG

- **Upcoming recordings 4 weeks** shows the number of timers with a nominal programme start in the next 28 rolling days. Existing entity IDs remain unchanged when updating from 0.2.0. The `recordings` attribute contains the title, channel, start, nominal end, post-roll seconds, calculated recording end, and margin source. Times are Unix seconds; use Home Assistant's local time conversion for display.
- Individual schedule margins take precedence; if the matched rule has no explicit margin or requests the default, the server's default is used. If the margin cannot be determined, it and the calculated end are unknown rather than guessed. The preview only shows timers actually returned by the TV Mosaic server: no speculative future episodes are generated. A failed timer request returns unknown, not zero.
- Recording timers, rules and channel names refresh every five minutes; tuner readings still refresh every 30 seconds. The recording window is filtered on every snapshot.
- **Refresh EPG** is an explicit button; the API may start a scan or fetch, but an accepted request does not mean the scan is complete. There is no automatic EPG refresh and no recording control.

## API and tests

Uses the documented DVBLogic XML POST interface at `/mobile/`: `get_server_info`, `get_devices`, `get_device_status`, and optionally `get_recording_settings`, `get_recordings`, `get_schedules`, `get_channels`. The button is the only explicit invocation of `force_epg_update`.

References: [TV Mosaic CE server](https://gitlab.com/tvmosaic/server), [TV Mosaic client API documentation](https://www.team-mediaportal.com/wiki/display/MediaPortal2/TVMosaic%2BClient%2BAPI%2BDocumentation).

Run parser/client tests: `python -m unittest discover -s tests -v` (requires aiohttp).

Version 0.1.0 was tested on a live TV Mosaic CE 8.0.0 server via Home Assistant. Version 0.2.0 added EPG refresh and recording preview; the recording preview was verified on a live TV Mosaic CE 8.0.0 server. Version 0.2.1 extends the preview from 14 to 28 days; coverage still depends on the timers the server actually returns.

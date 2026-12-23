# TV Mosaic Monitor

TVMosaic server monitoring integration for Home Assistant. Experimental, read-only custom integration for TV Mosaic CE. No configuration changes, tuner activation, channel playback, or recording actions are sent to the server.

## Install via HACS

1. Open HACS, then the menu **Custom repositories**.
2. Add `https://github.com/bdcinside/ha-tvmosaic-monitor` as type **Integration**.
3. Download **TV Mosaic Monitor**, then restart Home Assistant.
4. Go to Settings > Devices & services > Add integration > TV Mosaic Monitor.
5. Enter the TV Mosaic server hostname/IP, port (default 9270), and optional HTTP Basic credentials.

Keep the endpoint on a trusted local network: TV Mosaic uses HTTP by default. No credentials or host addresses belong in this repository.

## Entities

The server device provides version, discovered tuner/device count, configured (API state "active") device count, streaming device count, active channel count, and available/total recording disk space where supported.
Each detected tuner gets its own device with state, activity, active channels, signal strength, signal quality, bitrate, consumers, packets, errors, discontinuities, and lock status. Multiple channels on one tuner are exposed as attributes. Quality/strength use the lowest reported value and counters/bitrate aggregate by channel. Counters may reset when stream sessions change. They are **not** lifetime totals.

Disabled tuners may not be returned by the API or may appear in an inactive state. "Configured" is not necessarily the same as physically enabled. Idle tuners have unknown signal values, not zero. Device discovery is refreshed every 30 seconds; entities are added for newly detected IDs. No watching or recording is started to obtain signal measurements.

## API and tests

Uses the documented DVBLogic XML POST interface at `/mobile/`: `get_server_info`, `get_devices`, `get_device_status`, and optionally `get_recording_settings`.

References: [TV Mosaic CE server](https://gitlab.com/tvmosaic/server), [TV Mosaic client API documentation](https://www.team-mediaportal.com/wiki/display/MediaPortal2/TVMosaic%2BClient%2BAPI%2BDocumentation).

Run parser/client tests: `python -m unittest discover -s tests -v` (requires aiohttp).

Version 0.1.0 is a **first test build** based on the published API contract, not yet tested on an actual TV Mosaic server or in Home Assistant. Recording schedules, EPG and control functions are intentionally not implemented yet.

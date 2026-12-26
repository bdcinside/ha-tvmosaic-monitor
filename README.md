# TV Mosaic Monitor for Home Assistant

[Deutsch](README.de.md) · [User guide](docs/manual.en.md) · [Changelog](CHANGELOG.md) · [Security](SECURITY.md)

Independent community integration for TV Mosaic Community Edition (CE), designed for private home use. It combines local server monitoring, EPG, recording management and playback in Home Assistant.

**Release candidate: 1.0.0-rc.3.** Experimental software, supplied free of charge as-is, without warranty or support commitments. Use at your own risk; to the extent permitted by law, the author and copyright holder accept no liability for damage or data loss. Mandatory statutory liability is unaffected. Back up valuable recordings and test cancellation, stop and deletion only with expendable recordings first. See the [MIT licence](LICENSE) and [third-party notices](THIRD_PARTY_NOTICES.md). The intended private use is a recommendation, not an additional restriction of the MIT licence.

Not affiliated with or endorsed by DVBLogic, TV Mosaic or Home Assistant. The integration does not include TV content, broadcaster logos or subscriptions.

## Features

- Read-only tuner, signal, storage and EPG monitoring.
- Dashboard: scheduled, ongoing and saved recordings; live TV; series rules; EPG search and desktop six-hour programme grid (12-hour cache, 12 channels per page).
- Mobile dashboard optimized for touch. Separate tuner and storage cards.
- Explicit recording and series management, two-stage destructive confirmations and per-user access settings.
- Native/transcoded playback, optional VLC, Kodi/media player and Google Cast, subject to server/device/browser support.
- German or English card labels according to the Home Assistant user's language, with English fallback. EPG content remains in its source language.

## Quick installation

Requirements: Home Assistant 2026.11 or newer (Marketplace), a reachable TV Mosaic CE server on a trusted local network. Development tests used CE 8.0.0; other versions are not certified.

1. Back up Home Assistant and important recordings.
2. Open **Settings → Marketplace → Add from link**. Use repository `https://github.com/bdcinside/ha-tvmosaic-monitor`, category **Integration**.
3. Choose the 1.0.0-rc.3 pre-release in the version picker (enable pre-releases if necessary), install and restart Home Assistant.
4. Open **Settings → Devices & services → Add integration → TV Mosaic Monitor**; enter the server address, port (default 9270) and optional credentials.
5. Reload the browser/app frontend. Edit a dashboard, add a card and search for **TV Mosaic**. Select one of the four cards and configure its view in the visual editor.

Regular UI-managed dashboard resources are registered and updated automatically. Existing TV Mosaic resource entries are migrated to a single module. Existing card YAML and entity IDs remain valid. If resources are deliberately kept in YAML, the integration does not edit your YAML; register the stable `/tvmosaic_monitor/recordings-card.js` module once (see guide). Never load multiple copies of the module in the same browser.

## Data and support

The integration polls your local TV Mosaic server. It has no project-controlled telemetry or cloud analytics. Home Assistant Marketplace, optional Cast and other clients may have their own network activity. TV Mosaic commonly uses unencrypted HTTP, so do not expose its endpoint to the public internet. Keep server addresses, credentials, relay URLs and personal viewing/recording data out of public issues.

Report bugs with sanitized reproduction steps in [GitHub Issues](https://github.com/bdcinside/ha-tvmosaic-monitor/issues). No guaranteed response or update schedule. Do not post passwords, stream/session URLs or personal data.

[Detailed operation and upgrade guide](docs/manual.en.md) · [Known limitations](docs/manual.en.md#limitations)

# TV Mosaic Monitor

<img src="custom_components/tvmosaic_monitor/brand/icon.png" alt="TV Mosaic Monitor integration icon" width="96">

TVMosaic server monitoring integration for Home Assistant. Custom integration for TV Mosaic CE. Monitoring is read-only. Explicit EPG refresh, permission-gated two-stage recording management, native and transcoded playback, and Google Cast playback are available. EPG-based recordings can be explicitly scheduled and recurring recording rules can be activated/deactivated. No tuner configuration or global server settings are changed.

## ⚠️ Experimental software / Proof of Concept

**This project is experimental, provided solely as a proof of concept for evaluation and testing. It is not production-ready or a supported product.** It is distributed under the [MIT License](LICENSE), as is, without any promise or warranty of error-free operation, completeness, availability, compatibility, security, or fitness for a particular purpose.

Use is at your own risk. Incorrect operation, software defects, API changes, or unexpected server behaviour may stop, cancel or permanently delete recordings and cause data loss. Confirm the exact affected recordings, keep independent backups of valuable content and test on disposable recordings before using any management action. The author and copyright holder assume no liability for damage, data loss or misuse to the extent permitted by applicable law. Mandatory statutory liability remains unaffected.

**Deutsch – Experimentelles Projekt / Konzeptnachweis:** Diese Software befindet sich im Versuchsstadium und dient ausschließlich der Erprobung eines technischen Konzepts. Sie wird ohne Zusicherung einer fehlerfreien, vollständigen, sicheren oder für einen bestimmten Zweck geeigneten Funktion bereitgestellt. Die Nutzung erfolgt auf eigenes Risiko. Fehler, Fehlbedienung oder Änderungen der Schnittstelle können insbesondere zum Abbruch, zur Stornierung oder zum unwiderruflichen Verlust von Aufnahmen führen. Wichtige Aufnahmen sind vorab separat zu sichern; Löschfunktionen sollten zunächst nur mit entbehrlichen Testaufnahmen erprobt werden. Soweit gesetzlich zulässig, übernehmen Autor und Rechteinhaber keine Haftung für daraus entstehende Schäden, Datenverluste oder Fehlbedienung. Zwingende gesetzliche Haftung bleibt unberührt. Es gilt die [MIT-Lizenz](LICENSE).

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
- **Refresh EPG** is an explicit button; the API may start a scan or fetch, but an accepted request does not mean the scan is complete. There is no automatic EPG refresh. Recording actions are available only in the management card described below.

## API and tests

Uses the documented DVBLogic XML POST interface at `/mobile/`: `get_server_info`, `get_devices`, `get_device_status`, and optionally `get_recording_settings`, `get_recordings`, `get_schedules`, `get_channels`. The button is the only explicit invocation of `force_epg_update`. The management card reads `get_object` and uses `remove_recording`, `remove_object` or `stop_recording` only after explicit confirmation.

References: [TV Mosaic CE server](https://gitlab.com/tvmosaic/server), [TV Mosaic client API documentation](https://www.team-mediaportal.com/wiki/display/MediaPortal2/TVMosaic%2BClient%2BAPI%2BDocumentation).

Run parser/client tests: `python -m unittest discover -s tests -v` (requires aiohttp).

Version 0.1.0 was tested on a live TV Mosaic CE 8.0.0 server via Home Assistant. Version 0.2.0 added EPG refresh and recording preview; the recording preview was verified on a live TV Mosaic CE 8.0.0 server. Version 0.2.1 extends the preview from 14 to 28 days; coverage still depends on the timers the server actually returns.

## Version 0.3.0: EPG feedback and enhanced recording metadata

The EPG request result and observed scan lifecycle are distinct. A successful force-update acknowledgement means only that the server accepted the request. We track the documented per-tuner `epg_scanning` and `epg_scan_finished` states; an explicit new finish transition is required to record a confirmed scan finish. If the scan disappears without that status, the end is unconfirmed. If the accepted request yields no observable scan transition within ten minutes, completion is unconfirmed, not failed. External EPG sources and quick scans may not expose these tuner states. No API evidence establishes global update success or EPG coverage. Timestamps are observation times, not precise server event times. Last observed times and request feedback are stored across Home Assistant restarts; a scan interrupted by a restart cannot be assumed completed.

The upcoming recordings sensor keeps its existing unique ID and adds programme duration, recording duration including margins, pre-roll, production year, repeat/premiere flag, genre, episode title, season, episode, series-recording flag, HD flag, conflict flag and priority when the API reports them. Missing metadata stays null or unmarked. Production year is not a full production date. A missing repeat flag does not establish a first broadcast.

A sortable Home Assistant flex-table-card example is in `examples/recordings-dashboard.yaml`, and the EPG feedback card is in `examples/epg-dashboard.yaml`. Install the separate flex-table-card dashboard plugin if needed. The example uses entity IDs from the existing German installation; use the actual IDs shown in Home Assistant if they differ.


## Version 0.4.0: recording management cards (German)

After updating the integration and restarting Home Assistant, register this dashboard resource once under **Settings → Dashboards → Resources → Add resource** (advanced mode may be necessary):

- URL: `/tvmosaic_monitor/recordings-card-0.8.15.js`
- Type: JavaScript module

Add a manual dashboard card using [examples/management-dashboard.yaml](examples/management-dashboard.yaml):

```yaml
type: custom:tvmosaic-recordings-card-v8
mode: dashboard
cellspacing: 2
grid_options:
  columns: full
```

The planned list shows the next 28 days; the archive discovers the built-in recorder and uses its date-sorted recorded-TV container, with paged reading for oversized responses. Both have search, sortable columns, paging and explicit refresh. An optional `entry_id` per card selects the Home Assistant config entry if multiple TV Mosaic servers are configured. The existing flex-table-card remains supported for read-only observation.

The first confirmation displays exact titles and dates. The second confirmation offers three buttons, with the destructive action randomly placed left or right, never at the previous central Continue position. Both steps are enforced by short-lived, single-use, user- and config-entry-bound server tokens; the final token also binds the confirmation button position. Since 0.8.12, HA administrators and users individually granted the corresponding action may use these commands. The server re-reads current objects before executing and never sends a schedule-removal command. The planned list cancels individual timers, optionally in batches; an active recording can be stopped in the archive, separately from deletion. Deletion is restricted to recorded-TV objects explicitly deletable and in a known non-running state. Multiple rows may be selected across pages and filters in both tables; up to 100 cancellations or deletions per action. Partial failures are reported; no automatic retry. An API acknowledgement is not proof of filesystem deletion; refresh the archive to verify. Use a disposable test recording before operating on valuable recordings.

The production-year parser prefers a specific EPG country/year metadata line (e.g. "Dramedy, USA 2014") over the structured year if both disagree; arbitrary dates in plot text are ignored. Season and episode use explicit structured fields or explicit paired tags in the description, never guessed. No external metadata service is queried. Missing values remain blank.

These management functions have synthetic parser, paging and confirmation tests; real-world server behavior and actual Home Assistant UI operation require validation on TV Mosaic CE 8.0.0.

## Version 0.4.1: compact recording tables

Use `mode: both` to show the planned and archive tables in a single card container without Card Mod. The optional numeric `gap` is the spacing in pixels (default 2). The individual modes `planned` and `archive` remain supported. The broadcast-type column (Ausstrahlung) is no longer displayed; its API metadata remains intact. Update the dashboard JavaScript resource query to `?v=0.4.1` after updating and restarting Home Assistant.


## Version 0.4.2: text field keyboard handling

Text fields stop keyboard event propagation to prevent Home Assistant global search and keyboard shortcuts from interrupting searches or confirmation words. Filtering updates only the table results, preserving the original focused field and cursor. Refresh the dashboard JavaScript resource query to `?v=0.4.2` after updating.


## Version 0.4.3: archive discovery

Server status 1001 ("invalid data") was observed when listing the archive using the fixed date-container suffix alone. Discover the built-in recorder's actual object ID from the root playback container first and append the by-date suffix, matching the Kodi client. The normal read uses the client's unfiltered object request, with a bounded 16 MiB response and paged fallback for oversized archives. The dashboard now distinguishes an unavailable archive from an empty successful listing. Recording-management confirmation requirements are unchanged.


## Version 0.4.4: multi-select and movable confirmation button

Both lists support selecting rows individually or selecting the eligible rows on a page. Planned timers may now be cancelled in batches (maximum 100), never deleting the series rule or a stored file. Archive deletion continues to require a known non-running state and explicit permission from TV Mosaic. The first dialog puts Continue in the center; the second dialog places the final action randomly on either side, with two safe cancellation buttons. A new stage-two server token binds the correct position, and no typed confirmation word is required. Existing tokens cannot be replayed. Update both the integration and the JavaScript resource to `?v=0.4.4`.


## Version 0.4.5: episode-title fallback

The optional `subname` field remains the preferred episode title for timers and archived recordings. Some EPG providers put the episode name only in `short_desc`, e.g. a title immediately above a production-country/year header. Recognizable editorial header lines or explicitly labelled episode titles are used as a fallback; arbitrary plot text, duplicate programme titles and number-only episode labels are not treated as titles. The title source is exposed as `episode_title_source` and in the table tooltip. Missing or ambiguous titles remain blank. No third-party metadata requests are made. Update the dashboard JavaScript resource query to `?v=0.4.5`.


## Version 0.4.6: configurable compact table rows

Each table now accepts the numeric YAML option `cellspacing` (0–32 pixels, default 9). It controls the **vertical padding inside cells**, including shorter row action buttons, while retaining the horizontal padding and collapsed table borders. For a compact layout use `cellspacing: 2` in each individual card or in the combined card:

```yaml
type: vertical-stack
cards:
  - type: custom:tvmosaic-recordings-card
    mode: planned
    cellspacing: 2
  - type: custom:tvmosaic-recordings-card
    mode: archive
    cellspacing: 2
grid_options:
  columns: full
```

The independent `gap` setting applies only to the spacing between tables in `mode: both`. Refresh the JavaScript resource to `?v=0.4.6` after updating.


## Version 0.4.7: compact row controls and frontend version

Table row action buttons use a compact 20 px height, reduced horizontal padding, and no vertical button padding. Table checkboxes have a 13 px size without extra padding. This allows `cellspacing: 0` or `cellspacing: 2` to visibly reduce row height. Toolbar and confirmation-dialog buttons retain their larger size.

The frontend version appears alongside the table pagination so you can verify the loaded JavaScript. Keep **only one** dashboard resource pointing at `/tvmosaic_monitor/recordings-card.js?v=0.4.8`; remove duplicate resources with older version queries and reload the browser frontend after updating the integration. If several versions are loaded, the first registered custom card can prevent the newer card code from being registered.

 
## Version 0.4.8: running recordings and cache-safe card name

The new card name `custom:tvmosaic-recordings-card-v2` avoids a stale legacy custom-element registration masking updated JavaScript. Remove older duplicate dashboard resources and update the remaining resource to `/tvmosaic_monitor/recordings-card.js?v=0.4.8`. Use the new type in every management card. Native text search fields contain keyboard events and retain focus while filtering.

A new `active` mode shows actual recorded-TV objects reported as running (state 0). It refreshes every 30 seconds while connected and the page is visible, and uses the existing two-stage stop confirmation; stopping never issues a recording-delete or series-removal command. The `all` mode combines active, planned and archived cards. Individual cards remain supported for dashboards where the combined card is unsuitable:

```yaml
type: vertical-stack
cards:
  - type: custom:tvmosaic-recordings-card-v2
    mode: active
    cellspacing: 2
  - type: custom:tvmosaic-recordings-card-v2
    mode: planned
    cellspacing: 2
  - type: custom:tvmosaic-recordings-card-v2
    mode: archive
    cellspacing: 2
grid_options:
  columns: full
```

The previous custom-card name remains a compatibility alias on freshly loaded dashboards. Archive objects with no reported running state are not guessed to be active.


## Version 0.4.9: one unified recordings table and programme information

Update the integration, restart Home Assistant, and edit the existing JavaScript module resource to `/tvmosaic_monitor/recordings-card.js?v=0.4.9`. Remove duplicate older resources and reload the frontend. The table footer must show **Karte v0.4.9**.

```yaml
type: custom:tvmosaic-recordings-card-v2
mode: unified
cellspacing: 2
grid_options:
  columns: full
```

The unified mode shows all future timers returned by the server, active single recording orders not yet represented by a timer, active recorded-TV objects (server state 0) and the existing archive in a single sortable, searchable table. Active rows are green, planned rows blue, and archive rows use the normal text colour (black in the light theme). The default order is active, then upcoming by ascending start time, then archive by descending start time. Every column can be sorted. It refreshes every 30 seconds when visible and idle; automatic refresh is paused during search input, selections, information popups and confirmations. The timer and archive lists are separate API requests, so their contents may change between requests near the start of a recording.

The compact Info text control opens a modal with the programme's actual channel, date/time, duration, episode title, editorial year, genre, season/episode, production country and age rating where supplied, plus the EPG description. The production country and rating are taken only from recognizable editorial metadata lines. No thumbnails or external metadata are requested. Unknown fields are omitted. Descriptions are exposed through the management websocket, not added to the existing recording sensor attributes.

The compact red Abbrechen, Stoppen and Löschen row controls use the existing two-stage confirmation. Planned and archived selections are kept separate even if their server IDs coincide, and separate batch actions preserve their distinct server operations (up to 100 per batch). Active recordings can only be stopped individually; no new API mutation commands have been introduced. Previous individual and stacked modes remain available. Synthetic tests cover combined sorting, separate selections, state-specific actions, metadata, information popups and the existing safety checks. Actual operation and optical appearance on the user's Home Assistant instance remain unverified.


## Version 0.4.10: Recording category filters

Three colour-coded toggle buttons above the unified table independently show or hide running, planned and saved recordings. Their counts reflect the loaded category totals. All three are enabled initially. The filters combine with the search and sorting, remain set during automatic/manual refresh, and only affect the display. Hiding a category clears its selected rows so that a hidden recording cannot remain in a destructive batch. The table YAML is unchanged; update the resource to `/tvmosaic_monitor/recordings-card.js?v=0.4.10` and reload the frontend after updating the integration.


## Version 0.5.0: playback and live TV

Update the integration, restart Home Assistant, and replace the existing dashboard module resource with `/tvmosaic_monitor/recordings-card.js?v=0.5.0`. Use the examples below as two separate cards, or in one vertical-stack. Both display the server version, configured/occupied tuners and recording disk free, used and total space in a small header.

```yaml
type: custom:tvmosaic-recordings-card-v2
mode: unified
cellspacing: 2
grid_options:
  columns: full
```

```yaml
type: custom:tvmosaic-recordings-card-v2
mode: live
cellspacing: 2
grid_options:
  columns: full
```

Playback positions are fetched from `get_object_resume_info` in batches of up to 50, with three concurrent requests and a five-minute cache. Only the displayed page is fetched automatically. Sorting the "Gesehen" column loads uncached positions across the list. A missing position is unknown; zero means no stored resume point, not necessarily unwatched. The bar is based on the stored position and programme/recording duration. The browser playback dialog shows actual player time and can explicitly save a valid positive position for a completed recording. It does not silently overwrite Kodi's position. A saved position can be used to seek if the stream supports it.

Open **Play** for an archived/in-progress recording, or **Live** beside a channel. Choose native original quality (recommended for LAN players), or HLS transcoding (480p/720p/1080p). Then choose the dashboard player or direct link. For an optional HA media player (e.g. Kodi), set `player_entity: media_player.YOUR_ENTITY` on either card; this adds a playback target. External position is shown only when the entity reports a matching media URL. Browser playback uses Home Assistant's built-in HLS component if available, or native video support. The direct link remains available for VLC/Kodi if browser decoding or stream support fails. Thumbnails in the Info dialog are loaded only if supplied and supported.

The relay uses unpredictable session-scoped capability URLs created only through the authenticated and authorized websocket. Only TV Mosaic-supplied URLs on the configured host and same-origin HLS child links are accepted. It does not follow redirects or accept arbitrary user URLs, does not expose configured credentials, and limits sessions and playlist sizes. Treat playback links as private. A session expires after two minutes without traffic/keepalive (maximum 12 hours). Close the playback dialog to stop the live session; the backend uses its unique client ID exclusively, never a global stop or recording-stop command. Keep the dialog open when watching live in an external player. If the server does not acknowledge the stop, cleanup retries only that client ID. A sudden HA crash may still require resetting a stale stream on TV Mosaic. No recording is cancelled or deleted by playback.

Live TV combines `get_channels` and a bounded `search_epg` window with current / next programme information, playback and programme details. Radio and locked channels are not streamed (locked TV channels are shown with playback disabled). A missing or failed EPG read is explicitly indicated. Stream URLs, actual codec support, seek behaviour, server-side position changes, CORS-free relay and device cleanup still require real validation on TV Mosaic CE 8.0.0 and the installed HA frontend. The software remains an experimental proof of concept; use a test recording and a free tuner first.


## Version 0.5.1: more readable information dialog and compact disk gauge

The programme information dialog uses 75% of the viewport width (94% on narrow phones) and has a sticky close button in its top-right corner. Both tables show a tiny disk-usage bar and used percentage beside the existing free, used and total disk figures. The gauge is blue if the disk is at most 80% used **or** has more than 100 decimal GB free (approximately 93.13 GiB); otherwise it is red. Unknown disk values do not produce a misleading gauge. The existing card YAML and playback functionality are unchanged. Update the frontend module resource to `/tvmosaic_monitor/recordings-card.js?v=0.5.1` after updating and restarting the integration.


## Version 0.5.2: simpler playback dialog

One primary Play button, a resume checkbox only when a stored position exists, and a top-right close button replace the technical controls in the default view. Original/transcoded, resolution, destination and links remain accessible under Weitere Optionen. Dashboard playback defaults to server-side HLS at 720p; an external player or direct link defaults to the native stream unless explicitly overridden. No playback engine, codec, license or backend is changed. The optional HA player integration and explicit resume saving remain available. Update the frontend module resource to `/tvmosaic_monitor/recordings-card.js?v=0.5.2`.


## Version 0.5.3: explicit playback paths

Two prominent launch buttons replace the ambiguous single Play button: **Nativ / LAN** provides the unmodified original stream (direct link for VLC/Kodi by default), while **Transcodiert / In App** plays server-transcoded HLS directly in Home Assistant (720p by default). Advanced options allow a different HLS resolution, a native browser playback attempt when the browser supports the source format, or an optional configured HA media player as the native destination. No new player library or codec is bundled. Native playback in the browser is not guaranteed. The resume checkbox applies to embedded playback, not external links; live external sessions require the dialog to remain open. The existing card YAML is unchanged. Set the module resource to `/tvmosaic_monitor/recordings-card.js?v=0.5.3`.


## Version 0.5.4: one table, including Live TV

Use just one card, `mode: unified`, instead of stacking it with a separate Live TV card. Four independent category filters show running recordings (green), planned recordings (blue), stored recordings (normal text colour) and Live TV (orange). With no saved preference, only running and planned recordings are visible. Category visibility is remembered in the local browser storage per configured server entry; storage unavailability falls back to the defaults. This is a per-browser/device preference, not synced between devices. Destructive checkbox selections are never persisted.

Live TV is queried only while its category is enabled. Current programme, EPG progress, following programme and its start time are shown in the shared sortable/searchable table. Live rows never have destructive actions or selection checkboxes and are kept distinct even if a channel and recording have identical IDs. Live playback continues to use the existing playback API, not the recording playback or resume APIs. If Live TV loading fails, the recording list stays available and the error is displayed separately. Standalone legacy card modes, including `mode: live`, remain supported. Update the frontend module resource to `/tvmosaic_monitor/recordings-card.js?v=0.5.4`, and remove the separate Live TV dashboard card if present.


## Version 0.5.5: recurring recording rules (Serienaufnahmen)

An additional read-only card lists recurring recording rules, independently of the unified recording/Live TV table. It queries `get_schedules` and includes EPG series (`by_epg/repeat`), recurring manual timers (non-zero `day_mask`) and search-pattern rules (`by_pattern`); one-off rules are excluded. Channel names, active state, new-only setting, day/time restrictions, effective pre/post margins (including defaults), retention count, priority and rule type are displayed when the server supplies the relevant data. No guessed season assignments or title-based timer matching is used.

The next appointment and count in the next 28 days are calculated by joining actual `get_recordings` tasks on the exact `schedule_id`, not by extrapolating future broadcasts. Rules with zero currently reported appointments remain visible. Missing or incomplete timer data is unknown, not zero. The Info popup lists up to the first 50 scheduled tasks per rule, including reported conflicts and episode titles; the count covers all qualifying tasks the server returned. Non-recurring recordings, archived episodes and the rule itself are distinct objects.

Use the following two cards in one vertical stack, or add only the second card below your existing unified card:

```yaml
type: vertical-stack
cards:
  - type: custom:tvmosaic-recordings-card-v2
    mode: unified
    cellspacing: 2
  - type: custom:tvmosaic-recordings-card-v2
    mode: series
    cellspacing: 2
grid_options:
  columns: full
```

The series card supports search, sorting, paging, manual refresh and a five-minute automatic refresh while visible and idle. The administrator-only `tvmosaic_monitor/series` websocket is read-only. Adding, editing, disabling, deleting and otherwise changing a schedule are deliberately not implemented. Existing recording-management and playback behavior is unchanged. Set the dashboard JavaScript resource to `/tvmosaic_monitor/recordings-card.js?v=0.5.5` after updating and restarting the integration. Real TV Mosaic CE 8.0.0 response details still require user validation.


## Version 0.7.0: embedded native playback, automatic resume and Chromecast

The playback dialog offers three explicit choices:

- **Nativ / LAN** attempts to play the original MPEG-TS stream inside Home Assistant without server transcoding. The locally shipped mpegts.js transmuxer repackages the data for browser Media Source Extensions; decoding still depends on the device's supported codecs. On an unsupported format or startup failure the player attempts server-transcoded HLS. External VLC/Kodi links remain available in advanced options.
- **Transcodiert / In App** requests HLS transcoding on TV Mosaic (720p by default, with 480p/1080p options). Home Assistant relays the stream; it does not encode the video.
- **Auf Fernseher** sends transcoded HLS to a selected device already configured in Home Assistant's Google Cast integration. No separate custom Cast application is required. The TV must be able to reach the Home Assistant internal URL; use a reachable IP address or resolvable hostname, not localhost or a .local name. Configure it under Settings > System > Network if necessary. Keep this integration on a trusted network; the short-lived relay URL is a private capability.

For completed recordings, the embedded player reads the server resume position and attempts to seek there if requested. While playback is active, it saves the position approximately every 30 seconds, on pause/seek and when the dialog is closed. Automatic saving requires a usable recording timeline and a confirmed resume seek. A position changed by another player is detected and automatic saving stops rather than blindly overwriting it. The upstream API does not provide atomic compare-and-swap, so this protection is best effort. A force-closed app may lose the last interval. Direct external playback links cannot reliably report position back. Live TV and unfinished recordings do not write resume positions.

Cast sessions are owned by the integration, not the phone's browser. Closing the frontend or the remote dialog leaves the TV playing. Reopen **TV-Wiedergabe** in the unified table to see and control your active sessions (pause/resume, seek where available, volume, stop playback). When the receiver reports a confirmed recording playback position, the backend saves it automatically; missing or uncertain positions are not guessed. Since 0.8.7 a busy receiver can be selected and explicitly taken over (see below); the ordinary remote controls still never control a different stream started on it. The stop button stops only the managed playback, not any recording. Sessions expire after a maximum of 12 hours and do not survive a Home Assistant restart.

The existing unified and series card YAML remains unchanged. Update the integration, restart Home Assistant and change the module resource to `/tvmosaic_monitor/recordings-card.js?v=0.7.0`. The native loader, HLS fallback, synchronization safeguards and Cast session lifecycle have synthetic tests. Actual browser codec compatibility, seeking, resume write-back and Cast streaming still require validation on a real TV Mosaic/HA installation and receiver. Begin with a disposable recording and, for Live TV, an available tuner.

The bundled [mpegts.js 1.8.2 and dependency notices](custom_components/tvmosaic_monitor/vendor/README.md) are distributed under their respective upstream licences. No CDN, codec binaries or new transcoder are included.


## Version 0.7.1: bypass stale dashboard card registration

If a card displays an old version after updating the integration, restarting Home Assistant and reloading the browser, the browser may still be loading an older script or retaining an earlier custom-element definition. Version 0.7.1 registers a new explicit resource path, `/tvmosaic_monitor/recordings-card-0.7.1.js`, and the card type `custom:tvmosaic-recordings-card-v3`. Replace the existing resource rather than adding a second parallel resource; use the [updated example](examples/management-dashboard.yaml) for both the unified and series cards. The old resource and element aliases remain available for compatibility if not already registered. Verify the footer says **Karte v0.7.1**. If the new path returns 404, the running integration has not registered the new static resource; inspect Home Assistant's integration logs and installed files. No recording-management or playback behavior is changed in this patch.


## Version 0.8.0: EPG search, instant recording and series control

Every local search field has a small clear (×) button. The additional `mode: epg` card starts empty. Enter at least three letters or digits, select **Alles**, **Titel** or **Beschreibung**, and click **Suchen** (or press Enter). Nothing is queried just by opening the card or typing. Search covers running and future TV programmes as far ahead as the server's EPG extends, not a locally generated four-week guide. The server supports title and short-description keyword search (title-only via its documented prefix). Description-only results are filtered against the returned description. The search is case-insensitive, ignores punctuation, and uses the server's phrase search; it does not search unrelated metadata or external databases. Up to 1000 results are shown, 250 if the response-size limit requires a reduced request; potentially incomplete searches show a warning. Refine the phrase for more specific results. Radio and expired programmes are excluded.

The sortable result table shows time, channel, title, episode, production year, season, episode number, duration, genre and recording status as supplied by the server. Programme information is available in the existing Info popup. **Record** opens a dialog with pre-roll 3 minutes and post-roll 5 minutes by default (both independently adjustable from 0 to 120 whole minutes). If TV Mosaic explicitly flags a programme as series-capable, it also offers **Serie** and an optional new-episodes-only checkbox. The series rule is tied to the selected channel and programme, with all days and times, normal priority, and unlimited retention by default. There is no automatic forcing of schedule conflicts. A recent submission and an existing timer/series badge prevent accidental duplicate requests; uncertain submissions are not automatically retried. The same Record dialog is available in Live TV rows that have valid current programme IDs; scheduling a programme already on air requests immediate recording of the remaining broadcast, and cannot recover earlier minutes. Successful API acknowledgement alone is not evidence that a tuner actually started recording. Verify running/planned lists.

Series rules now have **Deaktivieren** and **Aktivieren**. Both require two confirmations (randomized final affirmative button position) with single-use, administrator- and entry-bound tokens. The rule is read again immediately before the update and the known existing settings and targets are preserved. Incomplete/ambiguous rules or rules modified during confirmation are refused rather than guessed. The API's update method does not delete the rule or archived recordings, and the integration does not explicitly stop running recordings when changing a rule. Existing recording behavior when a rule is disabled is controlled by TV Mosaic; review the active list and use the separate Stoppen action if needed. The update acknowledgement is distinguished from observing the intended active state in a fresh read.

The administrator-only guide websocket exposes only bounded EPG queries, validated programme-based schedule creation and confirmed recurring-rule state changes; no schedule-removal command is exposed. Source: [TV Mosaic client API: search_epg, add_schedule and update_schedule](https://www.team-mediaportal.com/wiki/display/MediaPortal2/TVMosaic%2BClient%2BAPI%2BDocumentation).

Install/update and restart HA; replace the dashboard JavaScript resource with `/tvmosaic_monitor/recordings-card-0.8.0.js`. Use `custom:tvmosaic-recordings-card-v4` in the [three-card dashboard example](examples/management-dashboard.yaml) to avoid stale earlier element definitions. Older resource URLs and card aliases are retained for compatibility. The footer should say **Karte v0.8.0**. The adaptive mobile-table idea is intentionally not implemented in this version. The EPG search, scheduling and recurring-rule updates use documented API XML and synthetic tests; they require real validation on TV Mosaic CE 8.0.0, especially immediate recording and series-rule behavior. Test disposable material first.


## Version 0.8.1: more robust EPG search

The default keyword request no longer forces an exact phrase. If it returns no locally matching programmes (or the server rejects the request), the integration reads ordinary EPG time windows and matches the selected scope locally. This fallback scans up to 28 days, includes programmes currently on air, splits oversized responses, deduplicates overlapping windows, and stops at 1000 results or a 45-second time budget. Incomplete searches and unavailable EPG data are shown explicitly. The fallback is a bounded compatibility path rather than a guarantee of EPG coverage beyond 28 days. No recording writes are performed during a search.

Update the integration, restart Home Assistant, and replace the old dashboard resource with `/tvmosaic_monitor/recordings-card-0.8.1.js`. For stale custom-element definitions use `custom:tvmosaic-recordings-card-v5` (see the dashboard example); v4 remains an alias. Verify **Karte v0.8.1**. The compatibility path is covered by synthetic tests, not yet validated against a live TV Mosaic CE 8.0.0 server.


## Version 0.8.2: all planned recording orders

The planned/unified tables join `get_recordings` with `get_schedules`. They show every future server timer without a client-side date cutoff and active one-off EPG/manual schedules not yet represented by a timer, identified as **Geplant (Auftrag)**. A schedule is joined by its exact server schedule ID, not its title. Multiple actual orders for the same broadcast remain visible separately; no records are automatically removed. Missing dates are shown as unknown. Series rules without timers remain in the separate series table; the monitoring sensors retain their bounded 28-day preview.

Schedule-only rows are read-only: the existing cancellation action requires an actual recording ID, so use the original TV Mosaic portal to cancel a schedule-only order. The EPG search marks existing active orders as planned, and scheduling checks current server orders as well as timers before submitting, even after the in-memory duplicate guard expires.

Update and restart Home Assistant; use `/tvmosaic_monitor/recordings-card-0.8.2.js` and, if necessary, `custom:tvmosaic-recordings-card-v6`. Verify **Karte v0.8.2**. The behaviour is tested with synthetic XML, not with a live server.


## Version 0.8.3: stable-paced playback and dedicated VLC handoff

- **480p** is the default for transcoding (including the API default). Select 720p or 1080p explicitly under Further options. Original-quality VLC/native playback is not transcoded.
- The embedded HLS player now uses a dedicated, locally bundled [HLS.js Light 1.6.13](custom_components/tvmosaic_monitor/vendor/HLS-README.md), instead of Home Assistant's camera-oriented HLS player. Low-latency mode and accelerated live catch-up are disabled; the video rate is guarded at 1×. It aims to load 10 seconds before starting, subject to the actual live window and browser; the forward buffer target is 45 seconds. The player avoids automatically restarting the entire media source on fatal errors or seeking to an unconfirmed saved position after playback has already started. The relay preserves HLS sequence/timestamp data and requests fresh upstream responses. No transcoding runs in Home Assistant.
- **VLC** is a separate choice for Live TV and recordings. First select VLC to request the original stream, then tap **In VLC öffnen** on Android/iOS. The second user gesture is intentional: browsers may block asynchronous external-app launches. On Android the intent explicitly targets `org.videolan.vlc`; iOS uses VLC's stream callback URL. The player receives a token-scoped plain HTTP(S) transport-stream URL from HA without credentials or upstream query parameters. The HA server must be reachable by VLC. For desktop or a WebView that blocks the app link, download/open the M3U playlist with VLC; desktop browsers cannot universally force VLC. The full URL is a selectable read-only field; copy tries the Clipboard API, then selection-based copy, and finally manual selection. An external VLC session never writes resume positions and does not start a parallel embedded player.
- Keep the dialog open during VLC playback; closing it explicitly closes the stream. While VLC reads the relay, media traffic keeps the session alive without relying on browser timers. A prepared VLC link expires after about two minutes without media traffic (or a maximum of 12 hours total); reopen VLC from the card if the link expires. Links are private, temporary capabilities and should not be shared. The recording list and cancellation of pending schedule-only orders are unchanged.

Update and restart Home Assistant. Replace the JavaScript resource with `/tvmosaic_monitor/recordings-card-0.8.3.js`; change card types to `custom:tvmosaic-recordings-card-v7` if needed and verify **Karte v0.8.3**. Tested using synthetic HTTP media responses, range and playlist requests, and browser-card contract tests. Real-device VLC launch, throughput and playback continuity (including possible upstream timestamp discontinuities) still need validation on TV Mosaic CE 8.0.0.


## Version 0.8.4: tabbed management dashboard

The optional new `dashboard` mode combines recordings, Live TV, series rules and EPG search in four tabs. Use the example above in place of the previous vertical stack. Standalone `unified`, `live`, `series`, `epg` and other recording cards remain available.

- Only the visible tab initializes or polls. Recordings and live programme lists refresh every 120 seconds while idle; series rules every five minutes. EPG searches are explicit, not periodic. After recording or changing a rule, affected tabs refresh when next opened.
- Each tab independently retains sorting, search text/scope, page and horizontal/vertical table scroll in the current browser session. Sorting is retained across browser sessions. An already-submitted EPG search is restored when revisiting a recreated card. Destructive selections are cleared when switching tabs or leaving the card.
- Automatic refresh waits until dialogs, selections and recent interaction no longer block it; unchanged rows are not rebuilt. Failed refreshes retain the last successfully loaded list. User-initiated mutations refresh the current list without clearing its filter.
- Recording in progress: red; planned: blue; completed: green; live TV: teal; EPG: violet; inactive/aborted: gray. The existing recording, scheduling and streaming API behavior is unchanged.

Update and restart Home Assistant. Replace the resource URL with `/tvmosaic_monitor/recordings-card-0.8.4.js` and use `type: custom:tvmosaic-recordings-card-v8`, `mode: dashboard`. Verify **Karte v0.8.4**. Actual Home Assistant mobile scroll, streaming and TV Mosaic server behavior require real-device testing.


## Version 0.8.5: separate mobile dashboard card

Use the existing desktop card without changing its YAML. Add a second, mobile-first card using [examples/mobile-dashboard.yaml](examples/mobile-dashboard.yaml):

```yaml
type: custom:tvmosaic-mobile-card
grid_options:
  columns: full
```

Both cards use the **same JavaScript module**: replace the old Lovelace resource with `/tvmosaic_monitor/recordings-card-0.8.5.js` after updating and restarting Home Assistant. Reload the frontend/app completely; do not register both resource URLs.

The mobile card uses four large tabs (Aufnahmen, Live-TV, Serienregeln, EPG-Suche), a compact list with title, optional episode title, channel, date/time and status, and 44–52 px touch targets. Full programme and series information stays accessible via Info. Search with clear button, all existing sort keys/directions, playback (including Cast and resume), EPG single/series scheduling, stop/cancel/delete and two-step destructive confirmations all use the same implementation as the desktop card. Pagination shows 20 entries per page. Open **Auswählen** to select eligible entries individually or by page, then cancel/delete; selections are never persisted across tabs or card recreation. The storage header only shows free capacity and a compact usage indicator. The mobile UI has independent view/filter preferences, and only the active tab is polled. Optional `entry_id`, `view_id` and `player_entity` work as in the desktop card. The card version is visible at the bottom.

Synthetic UI tests cover all layouts and actions; test real TV Mosaic playback, recording changes and touch behavior on your Home Assistant mobile device before relying on them.


## Version 0.8.6: channel-specific EPG timeline

The existing EPG-Suche tab in both dashboard cards (and standalone EPG mode) now starts with **Alle Sender**. Only the TV channel list is fetched on opening; a programme query across all channels still requires at least three letters or digits and explicit Search. Selecting a single channel immediately displays the chronologically ordered programme from the current broadcast onwards when the text field is empty. With a search term, the same search scopes (title, description, all) are available, restricted to the selected channel at both the TV Mosaic request and returned-data validation layers. Switching the channel retains any text; clearing the text with × returns to that channel's timeline. All channels with empty text never loads programmes.

The timeline starts with a bounded 48-hour EPG window and extends as you scroll close to its end (or tap **Weitere 48 Std. laden**), up to 28 days from now and subject to the actual EPG data provided by the server. No channel tuning occurs. Overlapping programme IDs are deduplicated and stale responses cannot replace a different selected channel. A date picker jumps to a future day using the Home Assistant time zone. Sorting in timeline mode is always chronological; normal text search retains sortable columns. The channel, text, search scope, loaded timeline range and scroll position are preserved during recording actions and dashboard recreation in the same browser session. Individual and series recording use the same validated scheduling actions as before.

Update and restart Home Assistant. Replace the existing resource URL with `/tvmosaic_monitor/recordings-card-0.8.6.js`, then reload the frontend. The desktop and mobile YAML card types remain unchanged. Unit tests use synthetic TV Mosaic replies; test the actual channel list, EPG windows and touch scrolling on your server/device.

### Denser mobile dashboard in 0.8.6

The mobile dashboard now fits its four tabs on a single row and omits the redundant default heading (a configured title is still shown). Programme rows put the title, optional episode, time, channel and meaningful status together; tap the title for full information. Playback or EPG recording is an immediate icon action, and additional actions (including recording a live programme, stopping, canceling, deleting and series rules) are disclosed by the **⋯** button. Destructive confirmations and access rules are unchanged. Only one action disclosure opens at a time; it closes when tapping outside, pressing Escape or leaving the tab. The mobile EPG sender and date controls share a row when space permits, and the same applies to text search, search scope and Search. Progress bars, multi-selection and sorting remain available. Interactive targets retain a minimum height of 44 px. Desktop layout is unchanged.

## Version 0.8.7: channel-first mobile cards, integration icon and explicit Cast takeover

For mobile rows with a known TV channel, the channel name now leads the top line, followed by time/status when space permits. The programme title appears immediately underneath. The episode subtitle is omitted from the compact list but remains available in the programme information dialog and in the existing search. Rows without a known channel retain the title-first fallback; identical channel and title labels are not duplicated. Desktop tables, scheduling, playback, and touch target sizes are unchanged. Replace the JavaScript resource with `/tvmosaic_monitor/recordings-card-0.8.7.js` after updating and restarting Home Assistant. Existing YAML configurations remain valid.

The independent integration now ships its own purple EPG/timeline icon in `custom_components/tvmosaic_monitor/brand/`, including a high-resolution variant. Home Assistant 2026.3 and newer can display these local assets automatically; no additional configuration or official TV Mosaic or Home Assistant branding is used.

**Google Cast:** a reachable busy receiver stays selectable and is marked **(belegt)**. A user must tick **Vorhandene Wiedergabe ersetzen** and select **Übernehmen & starten** to authorize interruption. Free receivers remain the default selection and start normally. If the receiver becomes busy after selection, its state is refreshed and confirmation is requested; the backend rejects unconfirmed replacement. On replacing a managed session, the current confirmed recording position is saved when possible and the old playback session/tuner is released before opening the new one. On an external/local stream, the integration requests a new Cast load without issuing a separate stop command. The device may still reject takeover of a local application; this must be validated on the real receiver. A failed new stream does not automatically restore the previous managed stream. Existing recordings and recording schedules are not changed.

## Version 0.8.8: playback controls and manual resume position

- The embedded HLS recording player has five jump controls: **−1 min, −10 s, +30 s, +5 min, +8 min**. They operate within the real seekable ranges reported by the player, clamp at available boundaries and only save a position after a completed seek. A limited HLS window may prevent a full jump; live TV does not display recording-jump buttons. The existing stable-paced HLS configuration remains unchanged.
- **Stopp** immediately pauses the embedded player, saves the last confirmed recording position when automatic synchronization is available, releases the playback session/own live tuner, and returns to the selection within the playback dialog. The close button remains available to return to the dashboard. For a VLC relay the stop button revokes the relay; it cannot remotely close the external app. A configured external Kodi/HA player still receives its original native URL and has a session-release control rather than an external-player stop command.
- On saved recordings, open **Letzte Position manuell speichern** and enter `H:MM:SS` or `MM:SS`. This is also available on return from VLC, or by reopening the playback dialog; no active stream is required. The server validates the recording ID, duration, current resume position and absence of an active automatic writer before writing. A concurrent change requires reloading the saved position and reviewing the entry. Native external playback does not report playback progress automatically.
- The unreliable native-in-browser option has been removed. The main choices are **Transcodiert / In App**, **VLC** (original quality) and **Auf Fernseher**. The previously available original server direct link and optional configured Kodi/HA player remain accessible under further options. The VLC intent, playlist format, media URLs and relay range/timestamp handling are unchanged. The previously bundled native player library is retained for compatibility with older dashboards but no longer loaded by the current card.

- **Streamdiagnose** under **Weitere Optionen** checks the original TV Mosaic archive URL on demand, without opening a player or allocating a tuner. It reports the archive duration, sampled container type, advertised HTTP size and byte-range support. The check makes at most three requests (HEAD and two ranged GETs), reads up to 4 KiB per GET in the application, and times out each request after at most seven seconds. No stream URL, credentials or media payload appear in the copyable report. A successful byte-range response does not itself prove accurate time-based seeking in VLC; the original server and the VLC relay can behave differently.

Update and restart Home Assistant; replace the module resource URL with `/tvmosaic_monitor/recordings-card-0.8.8.js`. Synthetic tests cover jump boundaries, session cleanup, manual position validation and conflicts, bounded stream diagnosis and unchanged external VLC handoff. Actual HLS seek ranges and device behavior still need a real TV Mosaic/HA test.

## Version 0.8.9: copy the TV Mosaic server direct URL

In the playback dialog, select **VLC** and expand **Weitere Optionen**. **HA-Streamlink kopieren** copies the existing Home Assistant relay URL; **Server-Direktlink kopieren** copies the original TV Mosaic URL without opening the browser or starting a download. Each address is also available as a separate read-only selectable field, including on HTTP-only Home Assistant dashboards without Clipboard API support. Paste the direct URL into VLC as a network stream on the local network to compare direct playback with the usual HA relay. This UI-only change does not modify VLC handoff, the native stream, or transcoding. Update and restart Home Assistant; use `/tvmosaic_monitor/recordings-card-0.8.9.js`.

## Version 0.8.10: cancelled series episodes and error reconciliation

TV Mosaic documents an excluded series episode as a programme with `is_repeat_record` set and `is_record` not set. These entries are now excluded from planned timers, upcoming-recording sensors, and series upcoming counts, while the parent series rule stays unchanged. Explicit active timers and recording conflicts are retained conservatively. Entries whose series membership is only inferred from the rule are not suppressed. The EPG displays **Storniert (Serie)** instead of marking the excluded episode as a planned recording.

If a confirmed timer cancellation returns an API error (such as the generic status 1000), the integration reads the management list once after the batch. If the future timer is no longer listed, including under another ID on the same channel and start time, the UI distinguishes that verified list state from an acknowledged write. A still-listed timer, failed read, or potentially started recording remains unconfirmed. No cancellations are retried automatically, and no series rules or archive files are modified. Update and restart Home Assistant; use `/tvmosaic_monitor/recordings-card-0.8.10.js`. Real-server verification is still required.


## Version 0.8.11: archive folders, navigation and compact mobile dashboard

- **Saved recordings:** use the Gruppiert / Einzeln switch to display virtual folders for recordings explicitly marked as recurring by the server, grouped by the recording schedule ID and normalized programme title. The mobile card defaults to grouped; desktop defaults to individual rows. Different titles under a keyword rule and recordings without an unambiguous series flag/ID remain separate. The folder count includes all available episodes, with the matching count during a search. Opening a folder shows its episodes (newest first on first visit), with episode titles and available season/episode numbers in the mobile list. Folders are display-only: no file moves, series-rule changes or folder deletion. To delete episodes, open the folder or switch to individual mode; the existing two-stage confirmation remains mandatory.
- **Navigation:** tab, category, sort, search, sender, archive display mode, opened folder, page, last viewed row and scroll anchor are restored locally per browser/WebView, configured server and dashboard path (or explicit `view_id`). A subtle violet highlight identifies the last item; it is not a destructive batch selection. Opening a folder and going back restores the overview; returning to a previously visited folder restores its saved state when the search context matches. Refreshes keep the first visible recording's ID and offset where possible, even when titles are inserted; if a recording disappears, the nearest remaining entry is used. Empty folders return to the overview. Local storage contains navigation preferences and recording IDs, never stream URLs or selected deletion batches; clearing app/browser storage resets them.
- **Dialogs:** tapping the backdrop dismisses programme/series info and cancels unsubmitted recording and destructive-confirmation dialogs; a pending recording request and playback are not dismissed by a backdrop tap. Info actions open the existing playback and recording dialogs, or the existing two-step stop/cancel flow when applicable. Current EPG programmes can be watched if the server provides their live channel stream ID. Future EPG entries are not playable.
- **Playback:** VLC launch stays directly accessible, while raw relay/server URLs, copy buttons and stream diagnosis remain inside the initially closed Weitere Optionen disclosure. Neither VLC nor a playback error automatically expands it.
- **Mobile:** tighter spacing, fewer redundant rows and compact dialogs keep 44 CSS-pixel touch targets. The dedicated dashboard calculates the card height from the visual viewport and offsets, using the list as the scroll container. For very short/keyboard-constrained viewports it falls back to page scrolling. For best results, put only this card in a Home Assistant Panel view; a Sections view can add its own outer padding/scrolling. Actual scroll behavior depends on HA's layout and must be checked on the target device.

Update the integration and restart Home Assistant. Replace the JavaScript dashboard resource with `/tvmosaic_monitor/recordings-card-0.8.11.js`, then reload the frontend (existing card YAML stays valid). Verify **Karte v0.8.11**. An optional full-width Panel configuration is shown in [examples/mobile-panel-dashboard.yaml](examples/mobile-panel-dashboard.yaml). Synthetic UI tests do not replace testing on the real TV Mosaic server and Android Home Assistant app.


## Version 0.8.12: standard Home Assistant users and configurable access

The dashboard resource is installed globally by an administrator. Every active, non-system Home Assistant user can use the dashboard by default, without administrator privileges or a separate resource. Both desktop and mobile cards use the same backend authorization rules:

| Function | Standard user | Administrator |
| --- | --- | --- |
| List archived, planned and running recordings, Live TV, EPG and series rules | Yes | Yes |
| Watch in-app or VLC through the Home Assistant relay; save resume position | Yes | Yes |
| Google Cast | Yes, subject to Home Assistant media-player control permissions | Yes |
| Schedule an individual recording | Yes | Yes |
| Delete archive recordings | Individually grantable | Yes |
| Cancel scheduled or stop running recordings | Individually grantable | Yes |
| Create or enable/disable series recording rules | Individually grantable | Yes |
| Technical stream diagnosis, direct TV Mosaic URL and direct player handoff | No | Yes |

In **Settings → Devices & services → TV Mosaic Monitor → Configure**, choose allowed Home Assistant users if access should be limited, and grant each additional permission independently. If "Allow all active Home Assistant users" is on, newly created active human users can also view, play and schedule single recordings. Grants apply to the shared TV Mosaic archive and schedules, not only to recordings created by the selected user. Restricting access to specific users takes precedence over additional grants. The settings govern the TV Mosaic card/WebSocket API, not visibility of other HA entities or direct access to the original TV Mosaic server. Existing relay links remain private session capabilities and may remain usable until the session closes or expires.

The backend enforces rights for every WebSocket action, including all confirmation stages. The UI also hides unauthorized actions. Existing two-stage confirmations, session ownership and HA Cast entity checks remain in force. Non-admin users receive relay URLs, not direct server URLs.

Update the integration, restart Home Assistant, replace the existing global JavaScript resource with `/tvmosaic_monitor/recordings-card-0.8.12.js` and reload the frontend. No dashboard YAML change or resource setup for the individual user is required. Verify **Karte v0.8.12**. Test using a real non-admin HA account; automated tests cover the permission policy and synthetic card behavior, not a live Home Assistant/TV Mosaic installation.


## Version 0.8.13: EPG information navigator

The EPG information dialog has a fixed-height layout with **Zurück / position / Weiter** at the bottom, on mobile and desktop. Only its content scrolls; the controls remain in the same position for short and long descriptions. Navigation follows the complete currently sorted search result, not just the visible page, or the chronological selected-channel timeline. At the end of a loaded timeline window, Weiter requests further 48-hour windows (within the existing EPG horizon). The plus beside the count shows that more timeline data is available. The first/last buttons are disabled at the respective boundaries.

Recording from the information dialog opens the existing recording options without discarding the information window. Cancelling returns to the same programme; after successful scheduling, the EPG refreshes in place and the navigator stays open. Receipt of a server acknowledgement is clearly distinguished from observing the timer. Closing the information dialog returns to the last visited programme, with its row highlighted and the relevant search page restored.

Update and restart the integration and replace the dashboard JavaScript resource with `/tvmosaic_monitor/recordings-card-0.8.13.js`. No changes to the card YAML are required.

## Version 0.8.14: find further episodes from EPG information

**Alle Folgen suchen** starts a title-only EPG search across all channels directly from a probable series or recurring programme in the information dialog. The series title is inferred from available EPG metadata and title patterns (for example, *Die Nordreportage: Zwischen Feuerwerk und Notruf* → *Die Nordreportage*). A TV Mosaic series identifier is not available in these EPG rows, so this is a title-based match rather than a guaranteed exhaustive series lookup. The result includes exact titles, episode-title suffixes separated by a colon or spaced dash, and numbered episode suffixes; unrelated substring hits are excluded. Different broadcast times and channels remain separate entries.

The new search replaces the previous channel, query and scope only after a successful non-empty result. The current information window stays open, retaining the selected programme if it is still present, with episodes ordered chronologically and navigable through the fixed previous/next controls. The new filter survives a recording refresh or dashboard reload; manually editing the search/filter restores ordinary keyword matching. Searching is read-only and does not create recording rules.

Update and restart the integration and replace the dashboard JavaScript resource with `/tvmosaic_monitor/recordings-card-0.8.14.js`. No dashboard YAML change is needed.


## Version 0.8.15: desktop programme grid, stable EPG paging and external streams

- The desktop dashboard gains **Programmübersicht**, also available as a standalone card with `mode: timeline`. Each TV channel is one horizontal row, ordered by channel number; channels without EPG remain visible. A six-hour window uses the existing EPG data without tuning a channel. Move between windows or choose a date. Set `timeline_rows: 8` (3–24) in YAML for the default number of visible rows, or choose it in the card; the last choice is saved locally. Both axes scroll, with channel labels and times fixed. The mobile dashboard retains its four tabs.
- Programme colours use EPG flags/categories first, then conservative title/description keywords: sport green, film purple, news blue, entertainment amber, documentary teal, unknown grey. Fallback classification is approximate. Click a programme for information and the existing recording/live actions where available.
- Desktop single-channel EPG browsing still loads 48-hour increments; new rows append to the existing table instead of replacing its scroll container. This does not change the mobile list.
- **VLC** now continues through the HA relay after closing the playback dialog or changing dashboard, including on mobile. **Externe Streams** lists only the authenticated user's own sessions and can stop them explicitly. A maximum of one managed external session per user and integration entry is allowed; an actively read session must be stopped before opening another, while an unused prior session is replaced. Successful media writes renew the two-minute idle timeout; browser heartbeats and listing do not. Cleanup runs every 30 seconds; the existing 12-hour maximum lifetime remains. If VLC itself stops reading in the background, the link may expire. This change applies to the HA relay, not independent direct TV Mosaic URLs or other Kodi/Cast clients.
- Update the integration, restart Home Assistant, and replace the frontend module resource with `/tvmosaic_monitor/recordings-card-0.8.15.js`. No mandatory card YAML change. Existing channel and recording configuration are not modified.

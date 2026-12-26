# TV Mosaic Monitor – user guide

[Deutsch](manual.de.md) · [README](../README.md)

## Four dashboard cards

| Card | Purpose | YAML type |
|---|---|---|
| TV Mosaic Recordings | Desktop dashboard, tabs, recording management and EPG | `custom:tvmosaic-dashboard-card` |
| TV Mosaic Mobile | Touch-friendly dashboard with compact lists | `custom:tvmosaic-mobile-card` |
| TV Mosaic – tuners | Read-only detected/configured/in-use tuners and signal quality | `custom:tvmosaic-tuners-card` |
| TV Mosaic – storage | Read-only free, used and total recording storage | `custom:tvmosaic-storage-card` |

Add through Home Assistant's card picker. Configure title, integration entry ID (only needed with multiple servers), view, row spacing and optional player as applicable. The monitor cards use the integration's last successful snapshot, refreshed every 30 seconds; they never tune a channel or query the archive. Missing data is not zero. Dashboard resources are global, not configured separately for each user.

Example for a manual desktop card:

```yaml
type: custom:tvmosaic-dashboard-card
mode: dashboard
cellspacing: 2
grid_options:
  columns: full
```

Other modes: `unified`, `live`, `series`, `epg`, `timeline` (desktop), `planned`, `active`, `archive`, `both`, `all`. The desktop programme guide starts with 12 channels; use the buttons above or below the grid to append 12 more. The old `timeline_rows` setting can be removed (it is ignored). For mobile, choose the mobile card instead.

## Recordings and EPG

- Filter by scheduled/running/saved, sort columns and search by title, channel or year. Recorded series can be grouped.
- Open programme information; Previous/Next moves through the current EPG results. **Find all episodes** uses title matching, not an authoritative series ID.
- EPG search: at least three letters/digits for all channels; choose a specific channel to browse its programme. Search scope can cover title, description or both. The desktop guide fits six hours within the card width. Use the arrows, Now or a date to move through time; no horizontal scrollbar is needed. The card fetches 12-hour blocks for each loaded group of channels and caches them for up to ten minutes in memory. Vertical scroll and loaded channels are retained while navigating. Refresh clears the cache. A red REC marker indicates a scheduled or observed active recording. Click a programme for information, recording and (if a series is identified) **Find all episodes**. Stop/cancel is shown only if a real, unique server recording matches the channel, title and start; both confirmation steps and permissions still apply. If the match is absent or ambiguous, use the recordings view. The mobile EPG remains unchanged.
- Recording dialog: pre-roll and post-roll are 3 and 5 minutes by default. Choose a single or series recording where supported. Server acknowledgement is not proof of actual successful recording.
- Cancel, stop and delete require separate permissions and two confirmations. Check exact affected recordings. Deletion is irreversible; use disposable recordings first.

## Playback

Native playback uses the original stream; transcoding uses TV Mosaic's server capabilities. 480p is the default in-app quality. Seek/resume behavior depends on time and byte metadata; failed saves do not overwrite known positions. VLC relay playback can continue after closing the dialog; stop it via External streams. Google Cast requires a configured compatible HA media player and a reachable local HA URL. Kodi/player handoff is optional. Technical diagnosis and direct TV Mosaic links are administrator-only.

## Permissions

In Devices & services → TV Mosaic Monitor → Configure, administrators can restrict which active users may access the shared server. Viewing, playback and single recording requests are available to allowed users by default; grant deletion, cancellation/stopping and series management independently. The integration checks the authenticated user on the backend, including both confirmation stages and monitor-card reads. HA state/entity visibility and direct access to TV Mosaic itself are separate.

## Upgrade and removal

Install the RC from Marketplace and restart HA. For UI-managed resources, the integration migrates its own old local resource entries and inserts the correct new module only once. Fully reload the HA frontend (or close and reopen the mobile app) to discard already registered custom elements. Existing type aliases including `custom:tvmosaic-recordings-card-v8` continue to work after reload.

If you intentionally configure resources in YAML, add a single module once and remove duplicate manual TV Mosaic entries:

```yaml
lovelace:
  resource_mode: yaml
  resources:
    - url: /tvmosaic_monitor/recordings-card.js
      type: module
```

Preserve other resources and the rest of your YAML. Reload resources and the frontend. If automatic setup fails in UI mode, check Settings → Dashboards → Resources and add the same stable URL as JavaScript module once. The UI will be synchronized to the RC versioned URL on the next successful setup. To remove the integration, remove its TV Mosaic cards and resource if still listed; then uninstall it. No TV Mosaic data is deleted by uninstalling the HA integration.

## Limitations

This is an experimental release candidate intended for private use. No warranty or support commitment; mandatory statutory liability remains unaffected. The synthetic tests do not establish live installation, browser/device or server compatibility. Use the existing TV Mosaic UI as the fallback. Some EPG data, tuner states or metadata may be unavailable, genre and series searches can be approximate, and playback varies by hardware, browser and server. Server or HA API changes may break features. Data loss is possible when stopping/cancelling/deleting recordings; keep independent backups. Do not expose TV Mosaic to the internet.

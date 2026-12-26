/* TV Mosaic recording manager. Embedded video uses locally bundled HLS. */
const TVMOSAIC_CARD_VERSION = "1.0.0-rc.3";
let TVMOSAIC_HLS_PROMISE;
const TVMOSAIC_CARD_TAG = "tvmosaic-dashboard-card";
const TVMOSAIC_MOBILE_TAG = "tvmosaic-mobile-card";
const TVMOSAIC_KINDS = ['active','planned','archive','live'];
const TVMOSAIC_TABS = [['unified','Aufnahmen'],['live','Live-TV'],['series','Serienregeln'],['epg','EPG-Suche']];
const TVMOSAIC_GENRES = [
  ['sports','Sport','#2e9b55'],['movie','Film','#9b6bd3'],['news','Nachrichten','#398bd0'],
  ['entertainment','Unterhaltung','#db9a27'],['documentary','Dokumentation','#159b99'],['unknown','Ohne Kategorie','#85919e']
];
const TVMOSAIC_REFRESH_MS=120000, TVMOSAIC_SERIES_REFRESH_MS=300000, TVMOSAIC_INTERACTION_MS=15000;
const TVMOSAIC_VIEW_CACHE=new Map();
const TIMELINE_VIEW=21600,TIMELINE_BLOCK=43200,TIMELINE_BATCH=12,TIMELINE_CACHE_MS=600000,TIMELINE_CACHE_MAX=96;
const TVMOSAIC_COLOURS=`
  :host{
    --tvm-active:var(--tvmosaic-active-color,#dc2626);
    --tvm-planned:var(--tvmosaic-planned-color,#0284c7);
    --tvm-archive:var(--tvmosaic-archive-color,#16a34a);
    --tvm-live:var(--tvmosaic-live-color,#0891b2);
    --tvm-epg:var(--tvmosaic-epg-color,#7c3aed);
    --tvm-inactive:var(--secondary-text-color,#777);
  }
  @supports(color:color-mix(in srgb,red,black)){
    :host{
      --tvm-active:var(--tvmosaic-active-color,color-mix(in srgb,#dc2626 78%,var(--primary-text-color,#111)));
      --tvm-planned:var(--tvmosaic-planned-color,color-mix(in srgb,#0284c7 78%,var(--primary-text-color,#111)));
      --tvm-archive:var(--tvmosaic-archive-color,color-mix(in srgb,#16a34a 78%,var(--primary-text-color,#111)));
      --tvm-live:var(--tvmosaic-live-color,color-mix(in srgb,#0891b2 78%,var(--primary-text-color,#111)));
      --tvm-epg:var(--tvmosaic-epg-color,color-mix(in srgb,#7c3aed 78%,var(--primary-text-color,#111)));
    }
  }`;


// Literal UI messages; server programme names and EPG descriptions are never translated.
const TVMOSAIC_EN = {
  "Aufnahmen": "Recordings",
  "Live-TV": "Live TV",
  "Serienregeln": "Series rules",
  "EPG-Suche": "EPG search",
  "Sport": "Sports",
  "Film": "Movie",
  "Nachrichten": "News",
  "Unterhaltung": "Entertainment",
  "Dokumentation": "Documentary",
  "Ohne Kategorie": "Uncategorized",
  "mode: dashboard, unified, series, epg, timeline, live, planned, archive, active, both oder all erforderlich": "mode must be dashboard, unified, series, epg, timeline, live, planned, archive, active, both or all",
  "cellspacing muss zwischen 0 und 32 Pixeln liegen": "cellspacing must be between 0 and 32 pixels",
  "gap muss zwischen 0 und 64 Pixeln liegen": "gap must be between 0 and 64 pixels",
  "Weitere 12 Sender laden": "Load 12 more channels",
  "Aufnahme geplant oder läuft": "Recording scheduled or in progress",
  "Aufnahme nicht mehr eindeutig zugeordnet. Bitte aktualisieren.": "Recording no longer matches uniquely. Please refresh.",
  "Ungültige Sendergruppe.": "Invalid channel group.",
  "Mindestens ein TV-Sender ist nicht verfügbar.": "At least one TV channel is unavailable.",
  "TV Mosaic Ansichten": "TV Mosaic views",
  "Programmübersicht": "Programme guide",
  "Serien": "Series",
  "Experimentell · Nutzung auf eigenes Risiko. Wichtige Aufnahmen sichern.": "Experimental · Use at your own risk. Back up important recordings.",
  "Senderliste fehlt": "Channel list missing",
  "Alle Sender": "All channels",
  "Gespeicherter Sender nicht verfügbar": "Saved channel unavailable",
  "Gespeicherter Sender": "Saved channel",
  "Ungültiges EPG-Zeitfenster.": "Invalid EPG time window.",
  "Sendungen werden geladen …": "Loading programmes …",
  "EPG-Zeitfenster wurde nicht fortgesetzt.": "EPG time window was not extended.",
  "Weitere Sendungen konnten nicht geladen werden: ": "Could not load more programmes: ",
  "Weitere 48 Std. laden": "Load another 48 hours",
  "Konflikt": "Conflict",
  "Storniert (Serie)": "Cancelled (series)",
  "Serie": "Series",
  "Geplant": "Scheduled",
  "Vorschau": "Upcoming",
  "Geplant (Auftrag)": "Scheduled (request)",
  "Läuft": "Recording",
  "Fehler": "Error",
  "Abgebrochen": "Stopped",
  "Aufgenommen": "Recorded",
  "Status unbekannt": "Unknown status",
  "Ungültige Programmübersicht.": "Invalid programme guide.",
  "Live-TV konnte nicht geladen werden: ": "Could not load live TV: ",
  "Aktualisierung fehlgeschlagen (letzter Stand bleibt sichtbar): ": "Refresh failed (last known data remains visible): ",
  "Liste konnte nicht geladen werden: ": "Could not load list: ",
  "Stand: ": "Updated: ",
  "Zeitlicher Fortschritt der laufenden Sendung (EPG)": "Current programme progress (EPG)",
  "Keine gespeicherte Fortsetzungsposition": "No saved resume position",
  " (zuletzt gespeicherte Position)": " (last saved position)",
  "Wiedergabepositionen konnten nicht vollständig geladen werden: ": "Could not load all playback positions: ",
  "Serverinformationen nicht verfügbar": "Server information unavailable",
  " · Frei: ": " · Free: ",
  " · Belegt: ": " · Used: ",
  " · Gesamt: ": " · Total: ",
  " GiB frei": " GiB free",
  "Speicherbelegung: ": "Storage used: ",
  " %. Blau bis 80 % belegt oder über 100 GB frei, andernfalls rot.": "%. Blue up to 80% used or over 100 GB free; otherwise red.",
  "Aufnahmespeicher belegt": "Recording storage used",
  "Aktiv": "Active",
  "Inaktiv": "Inactive",
  "Unbekannt": "Unknown",
  "unbekannt": "unknown",
  "EPG-Serie": "EPG series",
  "Zeitserie": "Timed series",
  "Suchregel": "Search rule",
  "Suchregel ohne Titel": "Untitled search rule",
  "Zeitserie ohne Titel": "Untitled timed series",
  "EPG-Serie ohne Titel": "Untitled EPG series",
  "Alle Genres": "All genres",
  "Kinder": "Children",
  "Komödie": "Comedy",
  "Bildung": "Education",
  "Musik": "Music",
  "Romantik": "Romance",
  "Spezial": "Special",
  "Erotik": "Adult",
  "Weitere Genres": "Other genres",
  "Alle": "All",
  "Ganztags": "All day",
  "ab ": "from ",
  "bis ": "until ",
  " (Std.)": " (default)",
  "Niedrig": "Low",
  "Hoch": "High",
  "Serienaufnahme: ": "Series recording: ",
  "Info schließen": "Close information",
  "Schließen": "Close",
  "Regeltyp": "Rule type",
  "Sender": "Channel",
  "Nur neue Sendungen": "New programmes only",
  "Ja": "Yes",
  "Nein": "No",
  "Tage": "Days",
  "Zeitfenster": "Time window",
  "Genre-Suchfilter": "Genre filter",
  "Vorlauf": "Pre-roll",
  "Nachlauf": "Post-roll",
  "Aufbewahrung (Anzahl)": "Keep (count)",
  "Priorität": "Priority",
  "Nächste Aufnahme": "Next recording",
  "Geplante Aufnahmen (4 Wochen)": "Scheduled recordings (4 weeks)",
  "Davon mit gemeldetem Konflikt": "Of which have a reported conflict",
  "Aufnahmetermine – nächste 4 Wochen": "Recording schedule – next 4 weeks",
  "Aufnahmetermine konnten nicht vollständig ermittelt werden.": "Could not determine all scheduled recordings.",
  "Derzeit keine vom Server gemeldeten Termine.": "No scheduled recordings reported by the server.",
  " · Konflikt": " · Conflict",
  "Die ersten ": "The first ",
  " Terminen werden angezeigt.": " scheduled recordings are shown.",
  "Datum / Beginn": "Date / start",
  "Ende": "End",
  "Titel": "Title",
  "Episodentitel": "Episode title",
  "Jahr": "Year",
  "Staffel": "Season",
  "Folge": "Episode",
  "Länge (min)": "Length (min)",
  "Serie / Suchbegriff": "Series / search term",
  "Geplant (4 Wo.)": "Scheduled (4 weeks)",
  "Nur neue": "New only",
  "Behalten": "Keep",
  "Art": "Type",
  "Aktuelle Sendung": "Current programme",
  "Beginn": "Start",
  "Fortschritt": "Progress",
  "Danach": "Next",
  "Nachlauf (min)": "Post-roll (min)",
  "Gesehen": "Watched",
  "Aufnahmebeginn": "Recording start",
  "Aufnahmedatum": "Recording date",
  "Sendungsende": "Programme end",
  "Vorlauf (min)": "Pre-roll (min)",
  "Fertig": "Complete",
  "Mehrere Sender": "Multiple channels",
  " Folgen": " episodes",
  "Serie öffnen: ": "Open series: ",
  "‹ Übersicht": "‹ Overview",
  "📁 Gruppiert": "📁 Grouped",
  "Einzeln": "Individual",
  "Serienordner ": "Series folder ",
  "‹ Zurück": "‹ Previous",
  "Weiter ›": "Next ›",
  "Vorherige Sendung": "Previous programme",
  "Nächste Sendung": "Next programme",
  "Sendungsinformationen: ": "Programme information: ",
  "Sendernummer": "Channel number",
  "Länge": "Length",
  "Produktionsjahr": "Production year",
  "Produktionsland": "Country of production",
  "Altersfreigabe": "Age rating",
  "Gespeicherte Position": "Saved position",
  "Dateigröße": "File size",
  "Vorschaubild": "Preview image",
  "Aufnahmeauftrag im TV Mosaic gespeichert, aber noch kein konkreter Timer gemeldet. Stornieren ist bis dahin im Originalportal möglich.": "Recording request saved in TV Mosaic but no actual timer has been reported yet. Cancel it in the original portal until then.",
  "Keine EPG-Beschreibung verfügbar.": "No EPG description available.",
  "▶ Abspielen": "▶ Play",
  "Aufnahmeanforderung vom Server bestätigt.": "Recording request acknowledged by server.",
  "Aufnehmen": "Record",
  "Aufnahme programmieren": "Schedule recording",
  "Aufnahme bestätigt, EPG-Aktualisierung fehlgeschlagen.": "Recording acknowledged; EPG refresh failed.",
  "Aufnahme bestätigt; Trefferliste aktualisiert.": "Recording acknowledged; results refreshed.",
  "Alle Folgen suchen": "Find all episodes",
  "EPG-Titelsuche: ": "EPG title search: ",
  "Alle Folgen suchen: ": "Find all episodes: ",
  "Aufnahme stornieren": "Cancel recording",
  "Aufnahme stoppen": "Stop recording",
  "Suche Folgen von ": "Searching episodes of ",
  "Ungültige EPG-Trefferliste.": "Invalid EPG results.",
  "Keine passenden Folgen gefunden. Bisherige Suche bleibt erhalten.": "No matching episodes found. Current search retained.",
  "Serien-Titelsuche begrenzt; weitere Folgen können fehlen.": "Series title search limited; further episodes may be missing.",
  "Folgensuche fehlgeschlagen: ": "Episode search failed: ",
  ". Bisherige Suche bleibt erhalten.": ". Current search retained.",
  "Weitere Sendungen werden geladen …": "Loading more programmes …",
  "Weitere Sendungen konnten nicht geladen werden. Erneut versuchen.": "Could not load more programmes. Try again.",
  "Wiedergabestopp nicht bestätigt; Server räumt inaktive Sitzungen automatisch auf.": "Playback stop not confirmed; the server automatically clears inactive sessions.",
  "HLS-Player konnte nicht geladen werden": "Could not load HLS player",
  "HLS-Player nicht verfügbar": "HLS player unavailable",
  "Ungültiger Streamlink": "Invalid stream URL",
  "Diagnosebericht kopiert.": "Diagnostic report copied.",
  "Server-Direktlink kopiert.": "Direct server URL copied.",
  "Streamlink kopiert.": "Stream URL copied.",
  "Bericht markiert. Bitte über das Kontextmenü kopieren.": "Report selected. Copy it using the context menu.",
  "Server-Direktlink markiert. Bitte über das Kontextmenü kopieren.": "Direct server URL selected. Copy it using the context menu.",
  "Link markiert. Bitte über das Kontextmenü kopieren oder die VLC-Playlist öffnen.": "URL selected. Copy it using the context menu or open the VLC playlist.",
  "Wiedergabe: ": "Playback: ",
  "Live-Wiedergabe beenden": "End live playback",
  "Wiedergabe schließen": "Close playback",
  "Weitere Optionen": "More options",
  "Transcoding-Auflösung": "Transcoding resolution",
  "Fortsetzen bei ": "Resume at ",
  "Gespeicherte Position fortsetzen": "Resume saved position",
  "Google-Cast-Gerät": "Google Cast device",
  "Vorhandene Wiedergabe ersetzen": "Replace existing playback",
  "Letzte Position manuell speichern": "Save last position manually",
  "Std:Min:Sek": "HH:MM:SS",
  "Letzte Abspielposition (Stunden:Minuten:Sekunden)": "Last playback position (hours:minutes:seconds)",
  "Streamdiagnose-Bericht": "Stream diagnostic report",
  "Bericht kopieren": "Copy report",
  "Streamdiagnose": "Stream diagnostics",
  "Prüfe den TV-Mosaic-Originalstream …": "Checking the original TV Mosaic stream …",
  "Kein Diagnosebericht erhalten": "No diagnostic report received",
  "bestätigt (HTTP 206 + korrekter Bereich)": "confirmed (HTTP 206 + correct range)",
  "nicht bestätigt": "not confirmed",
  "nicht geprüft": "not checked",
  "TV Mosaic · Streamdiagnose (Originalstream)": "TV Mosaic · stream diagnostics (original stream)",
  "Aufnahmedauer laut TV Mosaic: ": "Recording duration according to TV Mosaic: ",
  "Container (Stichprobe): ": "Container (sample): ",
  "Per HTTP gemeldete Dateigröße: ": "HTTP-reported file size: ",
  "Sprung per Byte-Bereich: ": "Seek via byte range: ",
  "Archivgröße laut TV Mosaic (Rohwert): ": "Archive size according to TV Mosaic (raw): ",
  "Hinweis: widersprüchliche Größenangaben": "Note: conflicting size information",
  "Stichproben an Anfang und Sprungpunkt identisch: ": "Samples at start and seek point identical: ",
  "keine Antwort": "no response",
  "  Gelesen: ": "  Read: ",
  " Byte · Bereich bestätigt: ": " bytes · range confirmed: ",
  "  Fehler: ": "  Error: ",
  "Diagnose abgeschlossen.": "Diagnostics complete.",
  "Streamdiagnose nicht möglich: ": "Stream diagnostics unavailable: ",
  "Keine gültige Serverposition": "No valid server position",
  "Aktuell gespeichert: ": "Currently saved: ",
  " · Aufnahmedauer: ": " · Recording duration: ",
  "Position nicht geladen: ": "Position not loaded: ",
  "Neu laden": "Reload",
  "Position speichern": "Save position",
  "Speicherung nicht bestätigt": "Save not confirmed",
  "Position gespeichert · ": "Position saved · ",
  "Nicht gespeichert: ": "Not saved: ",
  " · Neu laden und Eingabe überprüfen.": " · Reload and check your input.",
  "Position nicht gespeichert: ": "Position not saved: ",
  "Stream-Ende nicht bestätigt; Server räumt inaktive Sitzungen auf.": "Stream end not confirmed; the server clears inactive sessions.",
  "Live-TV · ": "Live TV · ",
  "Sprung begrenzt auf ": "Seek limited to ",
  "Sprung zu ": "Seek to ",
  "Sprung aktuell nicht möglich.": "Seeking currently unavailable.",
  "Zurück ": "Back ",
  "Vor ": "Forward ",
  "■ Stopp": "■ Stop",
  "Wiedergabe beendet.": "Playback ended.",
  "Wiedergabe stoppen": "Stop playback",
  "■ Stream freigeben": "■ Release stream",
  "Streamsitzung schließen": "Close streaming session",
  "Wiedergabe puffert …": "Buffering playback …",
  "Nativ · Originalqualität": "Native · original quality",
  "Transcodiert · ": "Transcoded · ",
  "In-App-Wiedergabe fehlgeschlagen. Schließen und VLC versuchen.": "In-app playback failed. Close and try VLC.",
  "Zeitachse beginnt nicht am Aufnahmeanfang; Positionssync aus.": "Timeline does not start at recording start; position sync disabled.",
  "Fortsetzen nicht bestätigt; bisherige Position bleibt erhalten.": "Resume not confirmed; previous position retained.",
  "Puffer bereit · Play im Videoplayer drücken.": "Buffer ready · press Play in the video player.",
  "Puffer wird aufgebaut · ": "Buffering · ",
  "Abspielposition: ": "Playback position: ",
  "Player-Position: ": "Player position: ",
  "Automatische Positionsspeicherung aktiv": "Automatic resume position saving enabled",
  "Vollständiger Streamlink": "Full stream URL",
  "HA-Streamlink kopieren": "Copy HA stream URL",
  "Stream über Home Assistant": "Stream via Home Assistant",
  "Server-Direktlink": "Direct server URL",
  "Server-Direktlink kopieren": "Copy direct server URL",
  "Direkt zum TV-Mosaic-Server (LAN)": "Direct to TV Mosaic server (LAN)",
  "▶ In VLC öffnen": "▶ Open in VLC",
  "VLC-Playlist herunterladen": "Download VLC playlist",
  "▶ VLC-Playlist öffnen": "▶ Open VLC playlist",
  "Die heruntergeladene M3U-Datei mit VLC öffnen.": "Open the downloaded M3U file in VLC.",
  "Weitere Optionen öffnen und Streamlink in VLC verwenden.": "Open more options and use the stream URL in VLC.",
  "Schließen – VLC läuft weiter": "Close – VLC keeps playing",
  "VLC läuft unabhängig von dieser Ansicht weiter. Stopp hier oder unter Externe Streams; ohne Datenfluss läuft der Link automatisch ab.": "VLC continues independently of this view. Stop here or in External streams; the URL expires automatically when idle.",
  "Wiedergabe an Player gesendet.": "Playback sent to player.",
  " Dialog während des Live-Streams offen lassen.": " Keep the dialog open during live streaming.",
  "HLS-Stream unterbrochen. Wiedergabe neu starten oder VLC öffnen.": "HLS stream interrupted. Restart playback or open VLC.",
  "HLS wird von diesem Browser nicht unterstützt. Bitte VLC verwenden.": "This browser does not support HLS. Use VLC.",
  "Streamsitzung nicht mehr erreichbar.": "Streaming session no longer reachable.",
  "Wiedergabe konnte nicht gestartet werden: ": "Could not start playback: ",
  "Stream wird angefordert …": "Requesting stream …",
  "▶ Transcodiert / In App": "▶ Transcoded / in app",
  "An Kodi / Player senden": "Send to Kodi / player",
  "Direkt in Home Assistant · 480p": "Directly in Home Assistant · 480p",
  "Direkt in Home Assistant · ": "Directly in Home Assistant · ",
  "▣ Auf Fernseher": "▣ On TV",
  "Fernseher auswählen.": "Select a TV.",
  "Keine Google-Cast-Geräte gefunden. Google Cast in HA einrichten.": "No Google Cast devices found. Set up Google Cast in HA.",
  "Google Cast nicht verfügbar: ": "Google Cast unavailable: ",
  "Fernseher wird übernommen …": "Taking over TV …",
  "TV-Wiedergabe wird gestartet …": "Starting TV playback …",
  "Fernseher: ": "TV: ",
  "Übernehmen & starten": "Take over & start",
  "Extern · Originalqualität": "External · original quality",
  "Externe Streams schließen": "Close external streams",
  "Externe Streams": "External streams",
  "Keine eigene externe Streamsitzung aktiv.": "No external streaming session of your own is active.",
  "Stream beendet.": "Stream ended.",
  "Stopp nicht bestätigt: ": "Stop not confirmed: ",
  "Verbindung aktiv": "Connection active",
  "Kein aktiver Abruf · läuft automatisch ab": "No active request · expires automatically",
  "Streams nicht verfügbar: ": "Streams unavailable: ",
  "Aktualisieren": "Refresh",
  "TV-Steuerung schließen": "Close TV controls",
  "TV-Wiedergabe": "TV playback",
  "TV-Steuerung: ": "TV controls: ",
  "Keine eigene TV-Mosaic-Wiedergabe aktiv.": "No TV Mosaic playback of your own is active.",
  "Wiedergabe": "Playback",
  "Pausiert": "Paused",
  "Puffert": "Buffering",
  "Wird gestartet": "Starting",
  "TV-Abspielposition": "TV playback position",
  "▶ Fortsetzen": "▶ Resume",
  "Ⅱ Pause": "Ⅱ Pause",
  "■ TV-Wiedergabe stoppen": "■ Stop TV playback",
  "Lautstärke ": "Volume ",
  "Positionssync aktiv": "Position sync enabled",
  "Kein Positionssync": "No position sync",
  "TV-Status nicht verfügbar: ": "TV status unavailable: ",
  "Aufnahmedialog schließen": "Close recording dialog",
  "Aufnahme jetzt starten": "Start recording now",
  "Aufnahme planen": "Schedule recording",
  "Die Sendung läuft bereits. Die Aufnahme beginnt, sobald TV Mosaic einen Tuner bereitstellt; vergangene Minuten sind nicht nachholbar.": "The programme is already running. Recording starts as soon as TV Mosaic provides a tuner; past minutes cannot be recovered.",
  " in Minuten": " in minutes",
  "Serienaufnahme (alle passenden Folgen dieses Senders)": "Series recording (all matching episodes on this channel)",
  "Nur neue Folgen": "New episodes only",
  "Serie aufnehmen": "Record series",
  "Jetzt aufnehmen": "Record now",
  "Abbrechen": "Cancel",
  "Bitte ganze Minuten zwischen 0 und 120 eingeben.": "Enter whole minutes between 0 and 120.",
  "TV Mosaic wird angefragt …": "Contacting TV Mosaic …",
  "Serienaufnahme vom Server bestätigt.": "Series recording acknowledged by server.",
  "Aufnahmeanforderung vom Server bestätigt. Laufende/geplante Aufnahmen prüfen.": "Recording request acknowledged by server. Check running/scheduled recordings.",
  "Aufnahmeanforderung bestätigt. EPG wird aktualisiert …": "Recording request acknowledged. Refreshing EPG …",
  "Aufnahme bestätigt, EPG-Aktualisierung fehlgeschlagen: ": "Recording acknowledged, EPG refresh failed: ",
  "Aufnahme nicht bestätigt: ": "Recording not confirmed: ",
  ". Bitte Aufnahmeliste prüfen, nicht automatisch erneut ausführen.": ". Check the recording list; do not retry automatically.",
  "Serienregel deaktivieren": "Disable series rule",
  "Serienregel aktivieren": "Enable series rule",
  "Künftige Aufnahmetermine dieser Regel werden deaktiviert. Gespeicherte Aufnahmen werden nicht gelöscht. Laufende Aufnahmen bitte separat prüfen.": "Future scheduled recordings for this rule will be disabled. Saved recordings are not deleted. Check running recordings separately.",
  "Die Regel wird wieder aktiviert und kann weitere Aufnahmen planen.": "The rule will be re-enabled and may schedule more recordings.",
  "Bestätigung 1 von 2: ": "Confirmation 1 of 2: ",
  "Weiter": "Continue",
  "Bestätigungsposition fehlt.": "Confirmation position missing.",
  "Bestätigung 2 von 2: ": "Confirmation 2 of 2: ",
  "Deaktivieren": "Disable",
  "Aktivieren": "Enable",
  "Serienregel deaktiviert.": "Series rule disabled.",
  "Serienregel aktiviert.": "Series rule enabled.",
  "API-Anfrage bestätigt, neuer Serienstatus noch nicht beobachtet. Liste prüfen.": "API request acknowledged; new series status not yet observed. Check the list.",
  "Serienregel nicht bestätigt: ": "Series rule not confirmed: ",
  ". Bitte Liste prüfen.": ". Check the list.",
  "Ungültige Bestätigungsposition": "Invalid confirmation position",
  "Experimentelle Software: Diese Aktion kann nicht rückgängig gemacht werden. Nur auf eigenes Risiko verwenden.": "Experimental software: this action cannot be undone. Use at your own risk.",
  "Bitte die ausgewählten Termine oder Aufnahmen prüfen.": "Check the selected schedules or recordings.",
  "Zurück": "Back",
  "Aufnahmetermine stornieren": "Cancel scheduled recordings",
  "Aufnahmen unwiderruflich löschen": "Permanently delete recordings",
  "Laufende Aufnahme abbrechen": "Stop running recording",
  "Löschen": "Delete",
  "Stoppen": "Stop",
  "Stornieren": "Cancel recording",
  "Bestätigungsposition fehlt; bitte Dashboard-Ressource und Integration aktualisieren.": "Confirmation position missing; update the dashboard resource and integration.",
  " erfolgreich vom Server bestätigt": " successfully acknowledged by server",
  " nicht mehr als geplant gemeldet (erneut geprüft)": " no longer reported as scheduled (rechecked)",
  " nicht bestätigt: ": " not confirmed: ",
  "Aktion nicht vollständig bestätigt: ": "Action not fully confirmed: ",
  ". Bitte Liste prüfen; nicht automatisch erneut ausführen.": ". Check the list; do not retry automatically.",
  "Sortieren nach": "Sort by",
  "Sortieren: ": "Sort: ",
  "Aufsteigend – absteigend sortieren": "Ascending – sort descending",
  "Absteigend – aufsteigend sortieren": "Descending – sort ascending",
  "Auswahl beenden": "End selection",
  "Auswählen": "Select",
  "Seite abwählen": "Deselect page",
  "Seite auswählen": "Select page",
  "Auswahl leeren (": "Clear selection (",
  "löschen": "delete",
  "stornieren": "cancel",
  "Maximal 100 Einträge je Vorgang.": "Maximum 100 entries per action.",
  "TV Mosaic Einträge": "TV Mosaic entries",
  "Ohne Titel": "Untitled",
  "Nächste: ": "Next: ",
  "Gesperrt": "Locked",
  "Läuft gerade": "On now",
  "Läuft gerade · ": "On now · ",
  "Auswählen: ": "Select: ",
  "Wiedergabe starten": "Start playback",
  "Aktionen: ": "Actions: ",
  "Weitere Aktionen: ": "More actions: ",
  "Weitere Aktionen": "More actions",
  "TV Mosaic – Programmübersicht": "TV Mosaic – programme guide",
  "TV Mosaic – EPG-Suche": "TV Mosaic – EPG search",
  "TV Mosaic – Serienaufnahmen": "TV Mosaic – series recordings",
  "TV Mosaic – Live-TV": "TV Mosaic – live TV",
  "TV Mosaic – Aufnahmen & Live-TV": "TV Mosaic – recordings & live TV",
  "TV Mosaic – Laufende Aufnahmen": "TV Mosaic – running recordings",
  "TV Mosaic – Gespeicherte Aufnahmen": "TV Mosaic – saved recordings",
  "TV Mosaic – Geplante Aufnahmen": "TV Mosaic – scheduled recordings",
  "Experimenteller Konzeptnachweis · Keine Garantie für Fehlerfreiheit · Nutzung auf eigenes Risiko. Wichtige Aufnahmen vorher sichern.": "Experimental proof of concept · No guarantee of error-free operation · Use at your own risk. Back up important recordings first.",
  "Aufnahmekategorien ein- oder ausblenden": "Show or hide recording categories",
  "Aufnahmen und Live-TV ein- oder ausblenden": "Show or hide recordings and live TV",
  "Laufend": "Running",
  "Gespeichert": "Saved",
  "Senderauswahl": "Channel selection",
  "Senderliste nicht verfügbar – erneut laden": "Channel list unavailable – reload",
  "Datum": "Date",
  "Programm ab Datum": "Programme from date",
  "Optional: Sendung suchen …": "Optional: search programme …",
  "EPG suchen (mind. 3 Zeichen)": "Search EPG (min. 3 characters)",
  "EPG durchsuchen (mind. 3 Zeichen)": "Search EPG (min. 3 characters)",
  "Suchen …": "Search …",
  "Suchen nach Serie, Sender, Regel …": "Search for series, channel, rule …",
  "Suchen nach Sender, Titel, Jahr …": "Search for channel, title, year …",
  "EPG durchsuchen": "Search EPG",
  "Serienregeln durchsuchen": "Search series rules",
  "Aufnahmen und Live-TV durchsuchen": "Search recordings and live TV",
  "Aufnahmen durchsuchen": "Search recordings",
  "Suchbegriff löschen": "Clear search",
  "Suchen": "Search",
  "Suchbereich": "Search scope",
  "Alles": "All",
  "Beschreibung": "Description",
  "▣ TV-Wiedergabe": "▣ TV playback",
  " ausgewählte ": " selected ",
  " ausgewählte löschen": " delete selected",
  " ausgewählte stornieren": " cancel selected",
  "Auswahl aufheben": "Clear selection",
  "‹ 6 Std.": "‹ 6 hours",
  "Jetzt": "Now",
  "6 Std. ›": "6 hours ›",
  "Programmübersicht Datum": "Programme guide date",
  "Sichtbare Senderzeilen": "Visible channel rows",
  " Zeilen": " rows",
  "Programmübersicht wird geladen …": "Loading programme guide …",
  "Keine Programmübersicht geladen.": "No programme guide loaded.",
  "Keine Programmdaten": "No programme data",
  "Karte v": "Card v",
  "Produktionsangabe in EPG-Beschreibung": "Production year in EPG description",
  "Strukturiertes Jahresfeld": "Structured year field",
  "Episodentitel aus EPG-Beschreibung": "Episode title from EPG description",
  "Strukturiertes Episodentitelfeld": "Structured episode title field",
  " Sendungen": " programmes",
  "Geladen bis ": "Loaded until ",
  "Ende des 28-Tage-Vorschauzeitraums.": "End of the 28-day preview period.",
  "Senderprogramm wird beim Auswählen geladen.": "Channel programme is loaded when selected.",
  "Mindestens drei Buchstaben oder Ziffern eingeben oder den Suchbegriff löschen.": "Enter at least three letters or digits or clear the search term.",
  "Alle Sender: mindestens drei Buchstaben oder Ziffern eingeben und auf Suchen klicken.": "All channels: enter at least three letters or digits and select Search.",
  "EPG-Ersatzsuche: laufende Sendungen und bis zu 28 Tage im Voraus durchsucht.": "EPG fallback search: current programmes and up to 28 days ahead searched.",
  "Suche begrenzt oder nicht vollständig abgeschlossen. Weitere Treffer können fehlen.": "Search limited or incomplete. More results may exist.",
  "EPG derzeit nicht verfügbar; Sender können dennoch gewählt werden.": "EPG currently unavailable; channels can still be selected.",
  "Aufnahmetermine derzeit nicht verfügbar; Serienregeln werden trotzdem angezeigt.": "Scheduled recordings currently unavailable; series rules are still shown.",
  "Geplant (Auftrag): TV Mosaic hat noch keinen Aufnahmetimer gemeldet. Diese Aufträge sind im Originalportal stornierbar.": "Scheduled (request): TV Mosaic has not yet reported a recording timer. These requests can be cancelled in the original portal.",
  "TV Mosaic wird abgefragt …": "Contacting TV Mosaic …",
  " Treffer": " results",
  " Einträge": " entries",
  " EPG-Treffer": " EPG results",
  " Serienregeln · ": " series rules · ",
  " TV-Sendern": " TV channels",
  " laufende Aufnahmen · Aktualisierung alle 120 s": " running recordings · refresh every 120 s",
  " Einträgen": " entries",
  " Aufnahmen": " recordings",
  " ausgewählt (max. 100 pro Vorgang)": " selected (max. 100 per action)",
  "Alle verfügbaren Aufnahmen dieser Seite auswählen": "Select all eligible recordings on this page",
  "Aktion": "Action",
  "Keine EPG-Sendungen in diesem Zeitfenster.": "No EPG programmes in this time window.",
  "Keine passenden EPG-Sendungen gefunden.": "No matching EPG programmes found.",
  "Mindestens eine Aufnahmekategorie einblenden.": "Show at least one recording category.",
  "Mindestens eine Aufnahmekategorie oder Live-TV einblenden.": "Show at least one recording category or live TV.",
  "Keine Einträge in dieser Ansicht.": "No entries in this view.",
  "Keine Serienregeln in dieser Ansicht.": "No series rules in this view.",
  "Keine TV-Sender in dieser Ansicht.": "No TV channels in this view.",
  "Derzeit keine laufenden Aufnahmen.": "No recordings currently running.",
  "Keine Aufnahmen in dieser Ansicht.": "No recordings in this view.",
  "Seite ": "Page ",
  "Mo": "Mon",
  "Di": "Tue",
  "Mi": "Wed",
  "Do": "Thu",
  "Fr": "Fri",
  "Sa": "Sat",
  "So": "Sun",
  " von ": " of ",
  " aktiv": " active",
  "TV Mosaic Aufnahmen": "TV Mosaic Recordings",
  "Aufnahmen, Live-TV, Serienregeln und EPG-Suche in einer Karte": "Recordings, live TV, series rules and EPG search in one card",
  "TV Mosaic Mobil": "TV Mosaic Mobile",
  "Fingerfreundliche Aufnahmen, Live-TV, Serienregeln und EPG-Suche": "Touch-friendly recordings, live TV, series rules and EPG search",
  "Suchbegriff muss zwischen 3 und 128 Zeichen enthalten.": "Search term must contain between 3 and 128 characters.",
  "Mindestens drei Buchstaben oder Ziffern eingeben.": "Enter at least three letters or digits.",
  "Unbekannter Serienregeltyp.": "Unknown series rule type.",
  "Dies ist keine Serienregel.": "This is not a series rule.",
  "Dies ist keine wiederkehrende Zeitregel.": "This is not a recurring time rule.",
  "Serienregel enthält nicht alle benötigten Einstellungen; unverändert belassen.": "Series rule is missing required settings; left unchanged.",
  "Unbekannte Serienoption; unverändert belassen.": "Unknown series option; left unchanged.",
  "Einen TV-Sender auswählen.": "Select a TV channel.",
  "Programmübersicht ist auf die nächsten 28 Tage begrenzt.": "Programme guide is limited to the next 28 days.",
  "Der ausgewählte TV-Sender ist nicht verfügbar.": "Selected TV channel unavailable.",
  "Zu viele Sendungen in diesem Zeitfenster.": "Too many programmes in this time window.",
  "Zu viele Sendungen im Zeitfenster.": "Too many programmes in the time window.",
  "Programmübersicht konnte nicht vollständig geladen werden.": "Could not load the complete programme guide.",
  "Keine TV-Sender für die EPG-Suche verfügbar.": "No TV channels available for EPG search.",
  "Sender nicht verfügbar oder gesperrt.": "Channel unavailable or locked.",
  "Sendung geändert, nicht mehr eindeutig oder bereits beendet. Bitte aktualisieren.": "Programme changed, is ambiguous or has ended. Refresh first.",
  "Sendung hat bereits eine Aufnahme oder Serienregel; kein Duplikat angelegt.": "Programme already has a recording or series rule; no duplicate created.",
  "Aufnahmeauftrag bereits vorhanden; kein Duplikat angelegt.": "Recording request already exists; no duplicate created.",
  "Aufnahmetermin bereits vorhanden; kein Duplikat angelegt.": "Recording timer already exists; no duplicate created.",
  "Diese Anforderung wurde kürzlich gesendet. Bitte zuerst die Aufnahmeliste prüfen.": "This request was sent recently. Check the recording list first.",
  "Sendung inzwischen beendet; keine Aufnahme angelegt.": "Programme has since ended; no recording created.",
  "Serienregel nicht eindeutig vorhanden.": "Series rule does not exist unambiguously.",
  "Serienregel hat ihren Status geändert. Bitte aktualisieren.": "Series rule status has changed. Refresh first.",
  "Keine wiederkehrende Serienregel.": "Not a recurring series rule.",
  "Serienregel seit der Bestätigung geändert. Bitte aktualisieren.": "Series rule changed since confirmation. Refresh first.",
  "Keine Berechtigung für dieses Cast-Gerät.": "No permission for this Cast device.",
  "Sendung nicht eindeutig angegeben.": "Programme not uniquely specified.",
  "Aktuellen Serienstatus angeben.": "Specify current series status.",
  "Serienregel auswählen.": "Select a series rule.",
  "Bitte eine interne Home-Assistant-URL für Google Cast konfigurieren.": "Configure an internal Home Assistant URL for Google Cast.",
  "Keine Berechtigung für diese TV-Mosaic-Funktion.": "No permission for this TV Mosaic function.",
  "Streamdiagnose nur für gespeicherte Aufnahmen mit Originalstream verfügbar.": "Stream diagnostics are only available for saved recordings with an original stream.",
  "Eine Streamdiagnose läuft bereits. Bitte kurz warten.": "Stream diagnostics already running. Please wait.",
  "Externe Wiedergabe benötigt einen nativen TV- oder Archivstream.": "External playback requires a native live or archive stream.",
  "Externer Stream läuft bereits. Bitte in VLC oder in Externe Streams stoppen.": "An external stream is already running. Stop it in VLC or External streams.",
  "Serverposition nicht ermittelbar; nichts überschrieben": "Server position unavailable; nothing overwritten",
  "Nur gespeicherte Aufnahmen unterstützen eine manuelle Position.": "Only saved recordings support manual positions.",
  "Gespeicherte Position nicht ermittelbar; nichts überschrieben.": "Saved position unavailable; nothing overwritten.",
  "Position liegt außerhalb der Aufnahme.": "Position is outside the recording.",
  "Eine andere Wiedergabesitzung speichert die Position. Bitte zuerst beenden.": "Another playback session is saving the position. End it first.",
  "Die Position wurde anderweitig verändert. Bitte erneut laden und prüfen.": "The position has changed elsewhere. Reload and verify.",
  "Google Cast benötigt eine erreichbare interne HA-URL (IP-Adresse oder auflösbarer DNS-Name).": "Google Cast requires a reachable internal HA URL (IP address or resolvable DNS name).",
  "Google Cast: Steuerbefehl nicht bestätigt": "Google Cast: control command not acknowledged",
  "Kein Google-Cast-Mediaplayer ausgewählt": "No Google Cast media player selected",
  "Google-Cast-Gerät nicht erreichbar": "Google Cast device unreachable",
  "Der Fernseher spielt bereits etwas ab. Bitte die Übernahme ausdrücklich bestätigen.": "The TV is already playing something. Explicitly confirm takeover.",
  "TV-Wiedergabesitzung nicht gefunden": "TV playback session not found",
  "Google Cast spielt diese Sitzung momentan nicht ab": "Google Cast is not currently playing this session",
  "Pause nicht unterstützt": "Pause not supported",
  "Springen wird für diesen Stream nicht unterstützt": "Seeking not supported for this stream",
  "Position liegt außerhalb der Aufnahme": "Position is outside the recording",
  "Lautstärkesteuerung nicht verfügbar": "Volume controls unavailable"
};
function tvmLocale(hass){
  const language=hass?.locale?.language||hass?.language||globalThis.window?.navigator?.language||'en';
  return String(language).toLowerCase().startsWith('de')?'de-DE':'en-GB';
}
function tvmText(text,hass){
  return tvmLocale(hass)==='de-DE'?text:(Object.prototype.hasOwnProperty.call(TVMOSAIC_EN,text)?TVMOSAIC_EN[text]:text);
}
class TVMosaicRecordingsCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({mode: 'open'});
    // Secondary containment for any text input inside the card (including nested fields).
    for (const type of ['keydown','keypress','keyup']) {
      this.shadowRoot.addEventListener(type,event=>{
        const field=event.composedPath()[0];
        if(field?.tagName==='INPUT' && ['text','search'].includes(field.type)) event.stopPropagation();
      });
    }
    this.rows = []; this.selected = new Set(); this.query = '';
    this.guideScope='all';this.guideSeriesFilter=null;this.guideSearched=false;this.guideLimited=false;this.guideFallback=false;
    this.visibleKinds=new Set(['active','planned']);
    this.progressCache=new Map();
    this.sortKey = 'start'; this.direction = 1; this.page = 0;
    this.busy = false; this.loaded = false; this.message = ''; this.error = false; this.listError = false;
    this.paneActive=true;this.refreshing=false;this.loadEpoch=0;this.interactionSerial=0;this.lastInteraction=0;
    this.viewScroll={x:0,y:0};this.viewAnchor=null;this.lastRowKey=null;this.folderKey=null;this.folderReturn=null;
    this.shadowRoot.addEventListener('pointerdown',event=>{
      const open=this.mobileOpenMenu,path=event.composedPath?.()||[];
      if(open&&!this.infoOpen&&!path.includes(open.trigger)&&!path.includes(open.menu))this.closeMobileMenu();
    },{passive:true});
    this.shadowRoot.addEventListener('keydown',event=>{
      if(event.key==='Escape'&&this.mobileOpenMenu&&!this.infoOpen){
        const trigger=this.mobileOpenMenu.trigger;this.closeMobileMenu();trigger.focus?.({preventScroll:true});event.stopPropagation();
      }
    });
    for(const type of ['pointerdown','pointerup','wheel','touchmove','keydown','input']){
      this.shadowRoot.addEventListener(type,()=>this.noteInteraction(),{passive:true});
    }
  }
  get locale(){return tvmLocale(this._hass)}
  t(source){return tvmText(source,this._hass)}
  setConfig(config) {
    config={...config,mode:config.mode??'dashboard'};
    if (!['dashboard','planned','archive','active','both','all','unified','live','series','epg','timeline'].includes(config.mode)||config.mode==='timeline'&&config.mobile_layout===true) throw new Error(this.t('mode: dashboard, unified, series, epg, timeline, live, planned, archive, active, both oder all erforderlich'));
    const cellspacing = config.cellspacing ?? 9;
    if (typeof cellspacing !== 'number' || !Number.isFinite(cellspacing) || cellspacing < 0 || cellspacing > 32) throw new Error(this.t('cellspacing muss zwischen 0 und 32 Pixeln liegen'));
    if(['both','all'].includes(config.mode)&&(typeof(config.gap??2)!=='number'||!Number.isFinite(config.gap??2)||(config.gap??2)<0||(config.gap??2)>64))throw new Error(this.t('gap muss zwischen 0 und 64 Pixeln liegen'));
    // HA may reapply the same configuration after returning from a card/dialog.
    const normalized={...config,cellspacing};delete normalized.timeline_rows;
    const viewLocation=config.view_id||globalThis.window?.location?.pathname||'default';
    if(this.config&&this.viewLocation===viewLocation&&['mode','cellspacing','gap','entry_id','player_entity','view_id','title','dashboard_child','mobile_layout'].every(k=>normalized[k]===this.config[k]))return;
    if(this.config){this.captureScroll();this.persistViewState()}
    this.unwatchMobileViewport();this.stopPolling();this.releasePlayback();this.loadEpoch++;this.refreshing=false;this.busy=false;
    this.cellspacing = cellspacing;this.config = normalized;this.entryId = config.entry_id;
    this.viewLocation=viewLocation;
    this.rows = [];this.permissions=null;this.progressCache.clear();this.serverInfo=null;this.lastLoaded=null;
    this.selected.clear();this.mobileSelection=false;this.visibleKinds=this.restoreKinds();this.liveError=null;this.epgAvailable=null;
    this.loaded=false;this.listError=false;this.refreshError=false;this.infoOpen=false;this.message='';this.error=false;this.needsRefresh=false;
    this.query='';this.guideScope='all';this.guideSeriesFilter=null;this.guideSearched=false;this.guideLimited=false;this.guideFallback=false;
    this.guideChannel='';this.guideChannels=null;this.guideChannelsLoading=false;this.guideChannelsError=false;this.guideChannelSelect=null;
    this.guideAnchor=null;this.guideUntil=null;this.guideNext=null;this.guideLoadingMore=false;
    this.timelineCount=TIMELINE_BATCH;this.timelineStart=null;this.timelineEnd=null;this.timelineChannels=[];this.timelineAllChannels=null;this.timelineCache=new Map();this.timelineView=null;this.timelineRecordingSnapshot=null;
    this.sortKey=this.defaultSort();this.direction=config.mode==='archive'?-1:1;this.page=0;
    this.tableScroll=null;this.viewScroll={x:0,y:0};this.viewAnchor=null;this.lastRowKey=null;
    this.grouped=this.mobile;this.folderKey=null;this.folderReturn=null;this.folderViews=new Map();this.skipScrollCapture=false;this.restoreGuideSearch=false;this.viewRestorePending=true;
    this.subcards=[];
    if(config.mode==='dashboard'){this.buildDashboard();return}
    if (['both','all'].includes(config.mode)) {
      const container = document.createElement('div');
      container.style.display='grid';container.style.gridTemplateColumns='minmax(0, 1fr)';container.style.gap=(config.gap??2)+'px';
      for(const mode of (config.mode==='all'?['active','planned','archive']:['planned','archive'])){
        const card=document.createElement(this.mobile?TVMOSAIC_MOBILE_TAG:TVMOSAIC_CARD_TAG);card.style.minWidth='0';
        card.setConfig({mode,cellspacing,...(config.entry_id?{entry_id:config.entry_id}:{}),...(config.player_entity?{player_entity:config.player_entity}:{})});
        this.subcards.push(card);if(this._hass)card.hass=this._hass;container.append(card);
      }
      this.shadowRoot.replaceChildren(container);return;
    }
    this.restoreViewState();
    this.render();this.init();this.startPolling();
  }
  get mobile(){return this.config?.mobile_layout===true}
  pageLimit(){return this.mobile?20:50}
  get composite(){return ['dashboard','both','all'].includes(this.config?.mode)}
  defaultSort(){return this.config.mode==='unified'?'kind':this.config.mode==='live'?'channel_number':this.config.mode==='series'?'title':'start'}
  stateKey(location=this.viewLocation||'default'){
    return 'tvmosaic_monitor:view:v1:'+encodeURIComponent(this.config?.entry_id||'default')+':'+encodeURIComponent(location)+':'+(this.mobile?'mobile:':'')+(this.config?.dashboard_child?'dashboard:':'single:')+this.config?.mode;
  }
  readSession(key){
    for(const storage of ['localStorage','sessionStorage']){
      try{const value=globalThis[storage].getItem(key);if(value!==null)return JSON.parse(value)}catch(e){}
    }
    return TVMOSAIC_VIEW_CACHE.get(key);
  }
  writeSession(key,value){
    TVMOSAIC_VIEW_CACHE.set(key,value);
    for(const storage of ['localStorage','sessionStorage']){
      try{globalThis[storage].setItem(key,JSON.stringify(value))}catch(e){}
    }
  }
  persistViewState(){
    if(!this.config||this.composite)return;
    const value={timelineCount:this.timeline?this.timelineCount:null,timelineStart:this.timeline?this.timelineStart:null,query:this.query,scope:this.guideScope,channel:this.guideChannel,guideSeriesFilter:this.guideMode?this.guideSeriesFilter:null,guideAnchor:this.guideBrowse?this.guideAnchor:null,guideUntil:this.guideBrowse?this.guideUntil:null,searched:this.guideMode&&(this.guideSearched||this.restoreGuideSearch),sort:this.sortKey,direction:this.direction,page:this.page,scroll:this.viewScroll,
      anchor:this.viewAnchor,lastRowKey:this.lastRowKey,grouped:this.grouped,folderKey:this.folderKey,folderReturn:this.folderReturn,folderViews:[...this.folderViews.entries()].slice(-50)};
    this.writeSession(this.stateKey(),value);
    // Retain the legacy sort preference for older card versions, too.
    try{globalThis.localStorage.setItem(this.stateKey()+':sorting',JSON.stringify({sort:this.sortKey,direction:this.direction}))}catch(e){}
  }
  restoreViewState(){
    const view=this.readSession(this.stateKey())||(!this.config.view_id?this.readSession(this.stateKey('default')):null)||{};
    if(this.timeline){
      if(Number.isInteger(view.timelineCount)&&view.timelineCount>=TIMELINE_BATCH&&view.timelineCount<=1200&&view.timelineCount%TIMELINE_BATCH===0)this.timelineCount=view.timelineCount;
      const now=Math.floor(Date.now()/1000);if(Number.isInteger(view.timelineStart)&&view.timelineStart>=now-1800&&view.timelineStart<now+28*86400)this.timelineStart=view.timelineStart;
    }
    let sort=view;
    try{const saved=globalThis.localStorage.getItem(this.stateKey()+':sorting')||(!this.config.view_id?globalThis.localStorage.getItem(this.stateKey('default')+':sorting'):null);if(saved&&!view.sort)sort=JSON.parse(saved)||{}}catch(e){}
    if(this.columns().some(c=>c[0]===sort.sort)&&[1,-1].includes(sort.direction)){this.sortKey=sort.sort;this.direction=sort.direction}
    if(typeof view.query==='string')this.query=view.query.slice(0,this.guideMode?128:512);
    if(['all','title','description'].includes(view.scope))this.guideScope=view.scope;
    if(Number.isInteger(view.page)&&view.page>=0)this.page=view.page;
    const x=view.scroll?.x,y=view.scroll?.y;
    if(Number.isFinite(x)&&x>=0&&Number.isFinite(y)&&y>=0)this.viewScroll={x,y};
    if(typeof view.lastRowKey==='string')this.lastRowKey=view.lastRowKey;
    if(typeof view.anchor?.key==='string'&&Number.isFinite(view.anchor.offset))this.viewAnchor={key:view.anchor.key,offset:view.anchor.offset};
    if(typeof view.grouped==='boolean')this.grouped=view.grouped;
    if(Array.isArray(view.folderViews)){
      for(const pair of view.folderViews.slice(-50)){
        if(!Array.isArray(pair)||typeof pair[0]!=='string')continue;
        const saved=this.validFolderReturn(pair[1]);if(saved)this.folderViews.set(pair[0],saved);
      }
    }
    if(this.grouped&&(this.archive||this.unified&&this.visibleKinds.has('archive'))&&typeof view.folderKey==='string'){
      this.folderKey=view.folderKey;this.folderReturn=this.validFolderReturn(view.folderReturn);
    }
    if(this.guideMode){
      this.guideChannel=typeof view.channel==='string'?view.channel.slice(0,512):'';
      if(!this.guideChannel&&this.guideScope==='title'&&typeof view.guideSeriesFilter==='string'&&
         this.validGuideTerm(view.guideSeriesFilter)&&this.guideTitleKey(view.guideSeriesFilter)===this.guideTitleKey(this.query))
        this.guideSeriesFilter=view.guideSeriesFilter;
      if(this.guideBrowse){
        const now=Math.floor(Date.now()/1000);
        if(Number.isInteger(view.guideAnchor)&&view.guideAnchor>=now-28*86400&&view.guideAnchor<now+28*86400)this.guideAnchor=view.guideAnchor;
        if(Number.isInteger(view.guideUntil)&&view.guideUntil>now&&view.guideUntil<=now+28*86400)this.guideUntil=view.guideUntil;
      }
    }
    this.restoreGuideSearch=this.guideMode&&(this.guideBrowse||view.searched===true&&this.guideQueryValid());
    this.viewRestorePending=!!(view.scroll||view.page||view.anchor||view.folderKey);
  }
  captureScroll(){
    const sc=this.tableScroll;
    if(!this.viewRestorePending&&!this.skipScrollCapture&&this.isConnected&&this.paneActive!==false&&sc&&Number.isFinite(sc.scrollLeft)&&Number.isFinite(sc.scrollTop)){
      this.viewScroll={x:sc.scrollLeft,y:sc.scrollTop};
      this.captureAnchor(sc);
    }
    return {...this.viewScroll};
  }
  captureAnchor(sc){
    const bounds=sc.getBoundingClientRect?.();
    if(!bounds||bounds.height<=0)return;
    const elements=Array.from(sc.querySelectorAll?.('[data-row-key]')||[]);
    const first=elements.find(el=>el.getBoundingClientRect().bottom>bounds.top+1&&el.getBoundingClientRect().top<bounds.bottom);
    this.viewAnchor=first?{key:first.getAttribute('data-row-key'),offset:first.getBoundingClientRect().top-bounds.top}:null;
  }
  restoreScroll(pos=this.viewScroll){
    this.viewScroll={...pos};
    const sc=this.tableScroll;
    if(this.paneActive!==false&&sc){
      sc.scrollLeft=pos.x;sc.scrollTop=pos.y;
      const bounds=sc.getBoundingClientRect?.();
      if(bounds?.height>0&&this.viewAnchor){
        const anchor=Array.from(sc.querySelectorAll?.('[data-row-key]')||[]).find(el=>el.getAttribute('data-row-key')===this.viewAnchor.key);
        if(anchor){sc.scrollTop+=anchor.getBoundingClientRect().top-bounds.top-this.viewAnchor.offset;this.viewScroll.y=sc.scrollTop}
      }
    }
  }
  resetTableTop(){
    this.captureScroll();this.viewRestorePending=false;this.skipScrollCapture=true;this.viewScroll.y=0;this.viewAnchor=null;
    if(this.tableScroll)this.tableScroll.scrollTop=0;
  }
  noteInteraction(){this.interactionSerial++;this.lastInteraction=Date.now()}
  onScroll(scroll){
    if(this.viewRestorePending||this.paneActive===false||this.tableScroll!==scroll)return;
    const position={x:scroll.scrollLeft,y:scroll.scrollTop};
    if(position.x===this.viewScroll.x&&position.y===this.viewScroll.y)return;
    this.viewScroll=position;this.captureAnchor(scroll);this.noteInteraction();
    clearTimeout(this.scrollSaveTimer);this.scrollSaveTimer=setTimeout(()=>this.persistViewState(),200);
    if(this.guideBrowse&&scroll.scrollHeight>scroll.clientHeight&&scroll.scrollHeight-scroll.clientHeight-scroll.scrollTop<180)this.loadMoreGuide();
  }
  // Native dialog backdrops target the dialog itself. Check both pointer ends
  // against its actual bounds; padding, a drag or a swipe is not an outside tap.
  dismissOnBackdrop(dialog,canClose=()=>true){
    let outside=false;
    const isOutside=e=>{
      if(e.target!==dialog)return false;
      const r=dialog.getBoundingClientRect?.();
      return !!r&&(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom);
    };
    dialog.addEventListener('pointerdown',e=>{outside=isOutside(e)});
    dialog.addEventListener('pointercancel',()=>{outside=false});
    dialog.addEventListener('click',e=>{const dismiss=outside&&isOutside(e);outside=false;if(dismiss&&canClose())dialog.close('cancel')});
  }
  showDialog(dialog,focus){
    const pos=this.captureScroll(),previous=this.shadowRoot.activeElement;
    this.noteInteraction();this.persistViewState();
    dialog.addEventListener('close',()=>{
      this.noteInteraction();
      if(previous?.isConnected)previous.focus?.({preventScroll:true});
      this.restoreScroll(pos);this.persistViewState();
    },{once:true});
    dialog.showModal();focus?.focus?.({preventScroll:true});this.restoreScroll(pos);
  }
  fitMobileDashboard(){
    if(!this.mobile||this.config?.mode!=='dashboard'||!this.isConnected)return;
    const rect=this.getBoundingClientRect?.(),viewport=globalThis.window?.visualViewport;
    const height=viewport?.height??globalThis.window?.innerHeight;
    if(!rect||!Number.isFinite(height)||!Number.isFinite(rect.top))return;
    const top=viewport?.offsetTop??0;
    const available=Math.floor(height-Math.max(0,rect.top-top)-12);
    // When the keyboard or a very short landscape viewport leaves little space,
    // use normal page scrolling instead of trapping an almost invisible list.
    const capped=available>=400;
    const value=capped?available+'px':'auto';
    if(this.mobileHeight!==value){
      this.mobileHeight=value;this.style.setProperty?.('--tvm-dashboard-height',value);
      this.style.setProperty?.('--tvm-list-overflow',capped?'auto':'visible');
      this.style.setProperty?.('--tvm-list-flex',capped?'1 1 auto':'0 0 auto');
      this.style.setProperty?.('--tvm-list-max-height',capped?'100%':'none');
    }
  }
  watchMobileViewport(){
    if(!this.mobile||this.config?.mode!=='dashboard')return;
    if(this.mobileResize){this.fitMobileDashboard();return}
    this.mobileResize=()=>this.fitMobileDashboard();
    globalThis.window?.addEventListener?.('resize',this.mobileResize);
    globalThis.window?.visualViewport?.addEventListener?.('resize',this.mobileResize);
    if(typeof ResizeObserver==='function'){
      this.mobileObserver=new ResizeObserver(this.mobileResize);this.mobileObserver.observe(this);
    }
    this.fitMobileDashboard();
  }
  unwatchMobileViewport(){
    if(!this.mobileResize)return;
    globalThis.window?.removeEventListener?.('resize',this.mobileResize);
    globalThis.window?.visualViewport?.removeEventListener?.('resize',this.mobileResize);
    this.mobileObserver?.disconnect();this.mobileObserver=null;this.mobileResize=null;this.mobileHeight=null;
  }
  buildDashboard(){
    const root=this.shadowRoot,style=this.element('style');
    style.textContent=TVMOSAIC_COLOURS+`
      :host{display:block;color:var(--primary-text-color);font-family:var(--ha-font-family,inherit);min-width:0;max-width:100%}
      ha-card{padding:12px;box-sizing:border-box;min-width:0}
      h2{margin:0 0 12px;font-size:1.35rem}
      .tabs{display:grid;grid-template-columns:repeat(${this.mobile?4:5},minmax(0,1fr));gap:5px;margin-bottom:12px}
      .tab{font:inherit;font-weight:600;min-width:0;padding:9px 5px;border:1px solid var(--divider-color,#aaa);border-radius:8px;color:var(--primary-text-color);background:var(--card-background-color,#fff);cursor:pointer;overflow-wrap:anywhere}
      .tab[data-tab="unified"]{color:var(--tvm-planned)}.tab[data-tab="live"]{color:var(--tvm-live)}.tab[data-tab="series"]{color:var(--tvm-archive)}.tab[data-tab="epg"]{color:var(--tvm-epg)}
      .tab[aria-selected="true"]{border:2px solid currentColor;background:color-mix(in srgb,currentColor 10%,var(--card-background-color,#fff));padding:8px 4px}
      .tab:focus-visible{outline:2px solid currentColor;outline-offset:2px}.pane{min-width:0}.pane[hidden]{display:none}
      @media(max-width:480px){.tabs{grid-template-columns:repeat(2,minmax(0,1fr))}}
      ${this.mobile?`
        ha-card{padding:4px;display:flex;flex-direction:column;height:var(--tvm-dashboard-height,auto);min-height:0;box-sizing:border-box;gap:0}
        .pane:not([hidden]){display:flex;flex:1 1 auto;min-height:0;flex-direction:column}
        .pane>tvmosaic-mobile-card{flex:1 1 auto;min-height:0}
        h2{font-size:1.05rem;margin:0 0 3px}
        .tabs{grid-template-columns:repeat(4,minmax(0,1fr));gap:3px;margin-bottom:3px;flex-shrink:0}
        .tab,.tab[aria-selected="true"]{min-height:44px;font-size:.78rem;line-height:1.1;padding:3px 1px;touch-action:manipulation;overflow-wrap:anywhere}
        .mobile-warning{color:var(--secondary-text-color);font-size:.7rem;margin:4px 0 0;line-height:1.25}
      `:''}
    `;
    const shell=this.element('ha-card'),tabs=this.element('div',undefined,'tabs');
    if(!this.mobile||this.config.title)shell.append(this.element('h2',this.config.title||'TV Mosaic'));shell.append(tabs);tabs.setAttribute('role','tablist');tabs.setAttribute('aria-label',this.t('TV Mosaic Ansichten'));
    this.tabs=new Map();this.panes=new Map();this.activeTab=null;
    const tabModes=this.mobile?TVMOSAIC_TABS:[...TVMOSAIC_TABS,['timeline',this.t('Programmübersicht')]];
    for(const [mode,sourceLabel] of tabModes){
      const label=this.t(sourceLabel);
      const shortLabel=this.mobile?({series:this.t('Serien'),epg:'EPG'}[mode]||label):label;
      const b=this.button(shortLabel,()=>this.activateTab(mode));if(this.mobile){b.setAttribute('aria-label',label);b.title=label}b.className='tab';b.id='tab-'+mode;b.setAttribute('role','tab');b.setAttribute('data-tab',mode);b.setAttribute('aria-controls','pane-'+mode);
      b.addEventListener('keydown',e=>{
        if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
        e.preventDefault();const i=tabModes.findIndex(t=>t[0]===mode);
        const next=e.key==='Home'?0:e.key==='End'?tabModes.length-1:(i+(e.key==='ArrowRight'?1:-1)+tabModes.length)%tabModes.length;
        this.activateTab(tabModes[next][0]);this.tabs.get(this.activeTab)?.focus({preventScroll:true});
      });
      tabs.append(b);this.tabs.set(mode,b);
      const pane=this.element('div',undefined,'pane');pane.id='pane-'+mode;pane.hidden=true;pane.setAttribute('role','tabpanel');pane.setAttribute('aria-labelledby','tab-'+mode);
      const child=this.element(this.mobile?TVMOSAIC_MOBILE_TAG:TVMOSAIC_CARD_TAG);child.paneActive=false;child.style.minWidth='0';
      child.setConfig({mode,cellspacing:this.cellspacing,dashboard_child:true,...(this.config.entry_id?{entry_id:this.config.entry_id}:{}),...(this.config.view_id?{view_id:this.config.view_id}:{}),...(this.config.player_entity?{player_entity:this.config.player_entity}:{})});
      child.onMutation=()=>{for(const other of this.subcards)if(other!==child)other.needsRefresh=true};
      this.subcards.push(child);if(this._hass)child.hass=this._hass;pane.append(child);shell.append(pane);this.panes.set(mode,pane);
    }
    if(this.mobile)shell.append(this.element('p',this.t('Experimentell · Nutzung auf eigenes Risiko. Wichtige Aufnahmen sichern.'),'mobile-warning'));
    root.replaceChildren(style,shell);
    const previous=this.readSession(this.stateKey()+':tab')||(!this.config.view_id?this.readSession(this.stateKey('default')+':tab'):null);
    this.activateTab(this.tabs.has(previous)?previous:'unified');this.watchMobileViewport();
  }
  activateTab(mode){
    if(!this.tabs?.has(mode)||this.activeTab===mode)return;
    const old=this.subcards.find(c=>c.config.mode===this.activeTab);
    if(old?.busy||old?.infoOpen)return;
    if(old){old.captureScroll();old.persistViewState();old.setPaneActive(false)}
    this.activeTab=mode;
    this.writeSession(this.stateKey()+':tab',mode);
    for(const [name,b] of this.tabs){const on=name===mode;b.setAttribute('aria-selected',String(on));b.tabIndex=on?0:-1;this.panes.get(name).hidden=!on}
    const child=this.subcards.find(c=>c.config.mode===mode);child.setPaneActive(true);
  }
  setPaneActive(active){
    if(this.paneActive===active)return;
    if(!active){
      this.captureScroll();this.persistViewState();const hadSelection=this.selected.size||this.mobileSelection;this.closeMobileMenu();this.selected.clear();this.mobileSelection=false;this.paneActive=false;this.stopPolling();
      if(this.refreshing){this.loadEpoch++;this.refreshing=false;this.needsRefresh=true}
      // A batch selection must never silently survive switching to another view.
      if(hadSelection&&this.config&&!this.composite)this.render();
      return;
    }
    this.paneActive=true;this.restoreScroll();this.init();this.startPolling();
    if(this.loaded&&!this.busy&&this._hass&&(this.needsRefresh||(!this.guideMode&&this.lastLoaded&&Date.now()-this.lastLoaded.getTime()>=this.refreshInterval()))){
      if(!this.guideMode||this.guideSearched)this.load(true);
    }
  }
  set hass(hass) {
    const previous=this.locale;
    this._hass=hass;
    if(this.composite){
      for(const card of this.subcards||[])card.hass=hass;
      if(previous!==this.locale&&this.config?.mode==='dashboard'&&this.tabs){
        for(const [mode,label] of [...TVMOSAIC_TABS,['timeline','Programmübersicht']]){
          const tab=this.tabs.get(mode);if(!tab)continue;
          tab.textContent=this.t(this.mobile?({series:'Serien',epg:'EPG'}[mode]||label):label);
          if(this.mobile){tab.title=this.t(label);tab.setAttribute('aria-label',this.t(label))}
        }
      }
    }else{
      if(previous!==this.locale&&this.config&&!this.busy&&!this.infoOpen){
        if(this.series)this.rows=this.rows.map(row=>({...row,window_label:this.seriesWindow(row)}));
        this.render();
      }
      this.init();
    }
  }
  connectedCallback(){this.watchMobileViewport();if(this.resetSelectionOnConnect){this.resetSelectionOnConnect=false;this.render()}this.restoreScroll();this.init();this.startPolling();if(this.needsRefresh&&!this.busy&&this.paneActive!==false&&this._hass&&(!this.guideMode||this.guideSearched))this.load(true)}
  disconnectedCallback(){
    this.unwatchMobileViewport();this.captureScroll();this.persistViewState();clearTimeout(this.scrollSaveTimer);this.stopPolling();
    if(this.refreshing){this.loadEpoch++;this.refreshing=false;this.needsRefresh=true}
    this.resetSelectionOnConnect=!!(this.selected.size||this.mobileSelection);this.closeMobileMenu();this.selected.clear();this.mobileSelection=false;if(this.castDialog?.open)this.castDialog.close();if(this.playerDialog?.open)this.playerDialog.close();this.releasePlayback();
  }
  stopPolling(){if(this.pollTimer!=null){clearInterval(this.pollTimer);this.pollTimer=null}}
  refreshInterval(){return this.series?TVMOSAIC_SERIES_REFRESH_MS:TVMOSAIC_REFRESH_MS}
  canAutoRefresh(){
    return this.paneActive!==false&&this.isConnected&&this._hass&&!document.hidden&&!this.busy&&!this.refreshing&&!this.infoOpen&&!this.selected.size&&!this.mobileSelection&&!this.mobileOpenMenu&&Date.now()-this.lastInteraction>=TVMOSAIC_INTERACTION_MS&&this.shadowRoot.activeElement?.getAttribute?.('role')!=='searchbox';
  }
  startPolling(){
    if((!this.active&&!this.unified&&!this.live&&!this.series)||!this.isConnected||this.paneActive===false||this.pollTimer!=null)return;
    this.pollTimer=setInterval(()=>{if(this.canAutoRefresh())this.load(true,true)},this.refreshInterval());
  }
  init(){
    if(this.composite||!this.isConnected||this.paneActive===false||!this.config||!this._hass||this.loaded||this.busy)return;
    this.loaded=true;
    if(this.guideMode&&!this.timeline){this.loadGuideChannels();if(!this.restoreGuideSearch)return}
    this.load(true);
  }
  getCardSize(){return this.config?.mode==='all'?17:this.config?.mode==='both'?14:this.active?3:7}
  static getStubConfig(){return {mode:'dashboard',cellspacing:2}}
  static getConfigElement(){return document.createElement('tvmosaic-card-editor')}
  allowed(permission){
    if(this.permissions)return this.permissions[permission]===true;
    return this._hass?.user?.is_admin!==false||['view','play','record'].includes(permission);
  }
  get batchAllowed(){return this.unified?(this.allowed('delete')||this.allowed('cancel')):this.allowed(this.archive?'delete':'cancel')}
  async call(action, operation, extra = {}) {
    const config=this.config;const reply = await this._hass.callWS({
      type:'tvmosaic_monitor/manage', action, operation,
      ...(this.entryId ? {entry_id:this.entryId} : {}), ...extra
    });
    if(config===this.config){this.entryId=reply.entry_id||this.entryId;if('server' in reply)this.serverInfo=reply.server;if(reply.permissions)this.permissions=reply.permissions}
    return reply;
  }
  async media(action,extra={}) {
    const config=this.config;const reply=await this._hass.callWS({type:'tvmosaic_monitor/playback',action,...(this.entryId?{entry_id:this.entryId}:{}),...extra});
    if(config===this.config){this.entryId=reply.entry_id||this.entryId;if('server' in reply)this.serverInfo=reply.server;if(reply.permissions)this.permissions=reply.permissions}
    return reply;
  }
  async guide(action,extra={}){
    const config=this.config;const reply=await this._hass.callWS({type:'tvmosaic_monitor/guide',action,...(this.entryId?{entry_id:this.entryId}:{}),...extra});
    if(config===this.config){this.entryId=reply.entry_id||this.entryId;if('server' in reply)this.serverInfo=reply.server;if(reply.permissions)this.permissions=reply.permissions}
    return reply;
  }
  get timeline(){return !this.mobile&&this.config?.mode==='timeline'}
  get guideMode(){return this.config?.mode==='epg'||this.timeline}
  get guideBrowse(){return !this.timeline&&this.guideMode&&!!this.guideChannel&&!this.query.trim()}
  async loadGuideChannels(){
    if(!this.guideMode||this.timeline||!this._hass||this.guideChannelsLoading)return;
    const config=this.config;this.guideChannelsLoading=true;this.guideChannelsError=false;this.updateGuideChannelOptions();
    try{
      const answer=await this.guide('channels');
      if(config!==this.config)return;
      if(!Array.isArray(answer.channels))throw new Error(this.t('Senderliste fehlt'));
      this.guideChannels=answer.channels.filter(c=>typeof c.id==='string'&&c.id&&typeof c.name==='string');
    }catch(e){if(config===this.config)this.guideChannelsError=true}
    finally{if(config===this.config){this.guideChannelsLoading=false;this.updateGuideChannelOptions()}}
  }
  updateGuideChannelOptions(){
    const select=this.guideChannelSelect;if(!select)return;
    select.replaceChildren();
    const all=this.element('option',this.t('Alle Sender'));all.value='';select.append(all);
    for(const c of this.guideChannels||[]){
      const option=this.element('option',(Number.isFinite(c.number)?c.number+' · ':'')+c.name);option.value=c.id;select.append(option);
    }
    if(this.guideChannel&&!(this.guideChannels||[]).some(c=>c.id===this.guideChannel)){
      const option=this.element('option',this.guideChannels?this.t('Gespeicherter Sender nicht verfügbar'):this.t('Gespeicherter Sender'));option.value=this.guideChannel;select.append(option);
    }
    select.value=this.guideChannel;select.disabled=this.busy;
    if(this.guideChannelRetry){this.guideChannelRetry.hidden=!this.guideChannelsError;this.guideChannelRetry.disabled=this.busy||this.guideChannelsLoading}
  }
  resetGuideResult(){
    this.loadEpoch++;this.guideLoadingMore=false;this.guideSeriesFilter=null;
    this.rows=[];this.guideSearched=false;this.restoreGuideSearch=false;this.guideLimited=false;this.guideFallback=false;this.listError=false;this.message='';this.error=false;this.refreshError=false;this.beforeRefreshError=null;this.lastLoaded=null;
    this.guideAnchor=null;this.guideUntil=null;this.guideNext=null;this.page=0;this.resetTableTop();
  }
  guideDateKey(ts){
    const options={year:'numeric',month:'2-digit',day:'2-digit'};
    if(this._hass?.config?.time_zone)options.timeZone=this._hass.config.time_zone;
    const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',options).formatToParts(new Date(ts*1000)).map(x=>[x.type,x.value]));
    return p.year+'-'+p.month+'-'+p.day;
  }
  guideDateStart(value){
    if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return null;
    const [y,m,d]=value.split('-').map(Number),target=Date.UTC(y,m-1,d);
    const zone=this._hass?.config?.time_zone;
    if(!zone)return Math.floor(new Date(y,m-1,d).getTime()/1000);
    const f=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
    let instant=target;
    for(let i=0;i<3;i++){
      const p=Object.fromEntries(f.formatToParts(new Date(instant)).map(x=>[x.type,x.value]));
      const local=Date.UTC(+p.year,+p.month-1,+p.day,+p.hour,+p.minute,+p.second);
      instant+=target-local;
    }
    return Math.floor(instant/1000);
  }
  async guideWindow(start){
    const response=await this.guide('browse',{channel_id:this.guideChannel,...(Number.isInteger(start)?{start}:{})});
    if(!Array.isArray(response.rows)||!Number.isInteger(response.window_start)||!Number.isInteger(response.window_end)||response.window_end<=response.window_start||
      !(response.next_start===null||Number.isInteger(response.next_start)&&response.next_start===response.window_end))throw new Error(this.t('Ungültiges EPG-Zeitfenster.'));
    response.rows=response.rows.filter(r=>r.channel_id===this.guideChannel);
    return response;
  }
  async loadMoreGuide(modalActive=null){
    const fromInfo=typeof modalActive==='function';
    const available=()=>fromInfo?modalActive():!this.infoOpen&&!this.mobileOpenMenu;
    if(!this.guideBrowse||!this.guideSearched||this.busy||!available()||this.guideLoadingMore||this.paneActive===false||!Number.isInteger(this.guideNext)||!this._hass)return false;
    const epoch=this.loadEpoch,channel=this.guideChannel,cursor=this.guideNext;
    this.guideLoadingMore=true;
    if(this.guideMoreButton){this.guideMoreButton.disabled=true;this.guideMoreButton.textContent=this.t('Sendungen werden geladen …')}
    try{
      const result=await this.guideWindow(cursor);
      if(epoch!==this.loadEpoch||channel!==this.guideChannel||!this.guideBrowse||this.paneActive===false||!available()||this.busy)return false;
      if(result.window_end<=cursor)throw new Error(this.t('EPG-Zeitfenster wurde nicht fortgesetzt.'));
      this.captureScroll();const byId=new Map(this.rows.map(r=>[r.id,r]));
      result.rows.forEach(r=>byId.set(r.id,r));this.rows=[...byId.values()];this.guideNext=result.next_start;this.guideUntil=result.window_end;
      this.message='';this.error=false;this.guideLoadingMore=false;if(!fromInfo){if(this.mobile||!this.appendDesktopGuide())this.render()}return true;
    }catch(e){
      if(epoch===this.loadEpoch&&channel===this.guideChannel&&available()&&!this.busy&&this.paneActive!==false){
        this.message=this.t('Weitere Sendungen konnten nicht geladen werden: ')+this.t(e.message||e);this.error=true;this.guideLoadingMore=false;if(!fromInfo){if(!this.mobile&&this.guideMoreMessage){this.guideMoreMessage.textContent=this.message;this.guideMoreMessage.hidden=false}else this.render()}
      }
      return false;
    }finally{
      if(epoch===this.loadEpoch){this.guideLoadingMore=false;if(this.guideMoreButton){this.guideMoreButton.disabled=false;this.guideMoreButton.textContent=this.t('Weitere 48 Std. laden')}}
    }
  }
  guideNow(row){const now=Date.now()/1000;return this.guideBrowse&&row.start<=now&&row.end>now}
  validGuideTerm(value){return typeof value==='string'&&value.length<=128&&(value.normalize('NFKC').match(/[\p{L}\p{N}]/gu)||[]).length>=3}
  guideQueryValid(){return this.validGuideTerm(this.query)}
  guideTitleKey(value){return String(value??'').normalize('NFKC').trim().replace(/\s+/gu,' ').toLocaleLowerCase('de-DE')}
  guideSeriesMatch(row,series){
    const title=this.guideTitleKey(row.title),base=this.guideTitleKey(series);
    if(!base)return false;
    return title===base||title.startsWith(base)&&/^(?:\s*:\s*|\s+[–—-]\s+|\s+\(\d+\)$)/u.test(title.slice(base.length));
  }
  guideSeriesCandidate(row){
    const title=String(row.title??'').trim();
    if(!title)return null;
    const evidence=row.series_capable===true||row.series_recorded===true||
      row.season!=null||row.episode!=null||!!row.episode_title;
    const sibling=base=>this.rows.some(other=>other.id!==row.id&&this.guideTitleKey(other.title)!==this.guideTitleKey(title)&&this.guideSeriesMatch(other,base));
    // A provider may combine a recurring title and episode title. A colon is a
    // plausible hint, not proof; a spaced dash requires another matching title
    // so names like "Grey's Anatomy - Die jungen Ärzte" remain intact.
    const colon=title.match(/^(.+?):\s*(.+)$/u),dash=title.match(/^(.+?)\s+[–—-]\s+(.+)$/u);
    for(const split of [colon,dash]){
      const base=split?.[1]?.trim();
      if(this.validGuideTerm(base)&&(sibling(base)||split===colon))return base;
    }
    const numbered=title.match(/^(.+?)\s+\(\d+\)$/u),base=numbered?.[1]?.trim();
    if(this.validGuideTerm(base)&&(evidence||sibling(base)))return base;
    if(this.validGuideTerm(title)&&(evidence||sibling(title)||this.rows.some(other=>other.id!==row.id&&other.start!==row.start&&this.guideTitleKey(other.title)===this.guideTitleKey(title))))return title;
    return null;
  }
  canRecord(row){return this.allowed('record')&&!!(row.channel_id&&row.program_id&&row.start&&row.end>Date.now()/1000&&!row.locked&&!row.scheduled&&!row.series_recorded&&!(this.timeline&&this.timelineRecording(row)))}
  get live(){return this.config?.mode==='live'}
  get series(){return this.config?.mode==='series'}
  get archive() { return this.config?.mode === 'archive'; }
  get active() { return this.config?.mode === 'active'; }
  get unified() { return this.config?.mode === 'unified'; }
  kindOf(row) {
    return this.guideMode?'epg':this.series?'series':this.live?'live':this.unified ? row.kind : this.active || (this.archive && row.state===0) ? 'active' : this.archive ? 'archive' : 'planned';
  }
  rowKey(row) { return this.unified ? this.kindOf(row)+':'+row.id : row.id; }
  status(row) {
    const kind=this.kindOf(row);
    return kind==='epg'?(this.timeline&&this.timelineRecording(row)?.operation==='stop'?this.t('Läuft'):row.conflict?this.t('Konflikt'):row.series_cancelled?this.t('Storniert (Serie)'):row.series_recorded?this.t('Serie'):row.scheduled?this.t('Geplant'):row.start<=Date.now()/1000?'Live':this.t('Vorschau')):kind==='series'?this.seriesStatus(row.active):kind==='live'?this.t('Live-TV'):kind==='planned' ? (row.schedule_only?this.t('Geplant (Auftrag)'):this.t('Geplant')) : kind==='active' ? this.t('Läuft') :
      ({1:this.t('Fehler'),2:this.t('Abgebrochen'),3:this.t('Aufgenommen')}[row.state]||this.t('Status unbekannt'));
  }
  filterStorageKey(location=this.viewLocation||'default') {
    // Only category preferences, not titles, recording IDs or destructive selections.
    // The configured entry, rather than a lazily resolved ID, keeps the key stable.
    return 'tvmosaic_monitor:unified:filters:v1:'+encodeURIComponent(this.config?.entry_id||'default')+(this.mobile?':mobile':'')+(this.config?.dashboard_child?':dashboard:'+encodeURIComponent(location):location==='default'?'':':single:'+encodeURIComponent(location));
  }
  restoreKinds() {
    const defaults=['active','planned'];
    if(!this.unified)return new Set(defaults);
    try{
      const value=JSON.parse(globalThis.localStorage.getItem(this.filterStorageKey())||(!this.config.view_id?globalThis.localStorage.getItem(this.filterStorageKey('default')):null));
      if(Array.isArray(value)&&value.every(kind=>TVMOSAIC_KINDS.includes(kind)))return new Set(value.filter(k=>!this.config?.dashboard_child||k!=='live'));
    }catch(e){} // Storage may be disabled in an embedded frontend.
    return new Set(defaults);
  }
  persistKinds() {
    try{globalThis.localStorage.setItem(this.filterStorageKey(),JSON.stringify([...this.visibleKinds]));}catch(e){}
  }
  async toggleKind(kind) {
    if(!this.unified||this.busy||this.infoOpen||!TVMOSAIC_KINDS.includes(kind)||(this.config.dashboard_child&&kind==='live'))return;
    if(this.visibleKinds.has(kind)){
      this.visibleKinds.delete(kind);
      // Hidden categories must not retain destructive batch selections.
      for(const row of this.rows){
        if(this.kindOf(row)===kind)this.selected.delete(this.rowKey(row));
      }
    }else{
      this.visibleKinds.add(kind);
    }
    if(kind==='archive'&&!this.visibleKinds.has('archive')&&this.folderKey)this.leaveFolder(false);
    this.persistKinds();
    if(!this.columns().some(c=>c[0]===this.sortKey)){this.sortKey=this.defaultSort();this.direction=1}
    this.page=0;this.resetTableTop();this.noteInteraction();
    this.render();
    // Load EPG only when its category is visible; never tune a channel to list it.
    if(kind==='live'&&this.visibleKinds.has('live'))await this.load();
    this.shadowRoot.querySelector?.('[data-kind="'+kind+'"]')?.focus({preventScroll:true});
  }
  selection(kind) {
    if(this.unified&&!this.visibleKinds.has(kind))return [];
    return this.rows.filter(r=>this.kindOf(r)===kind&&this.selected.has(this.rowKey(r))&&this.isSelectable(r)).map(r=>r.id);
  }
  async load(preserve = false, background = false, keepInfo = false) {
    if(this.busy||(this.infoOpen&&!keepInfo)||this.paneActive===false||(background&&!this.canAutoRefresh()))return;
    if(this.timeline)return this.loadTimeline({force:true,keepInfo});
    if(this.guideMode&&!this.timeline&&!this.guideBrowse&&!this.guideQueryValid()){this.rows=[];this.guideSearched=false;this.restoreGuideSearch=false;if(!keepInfo)this.render();return false}
    const epoch=++this.loadEpoch, interaction=this.interactionSerial;this.guideLoadingMore=false;
    this.refreshing=background;
    if(!background){
      this.busy=true;
      if(!preserve){this.message='';this.error=false;this.refreshError=false;this.beforeRefreshError=null}
      if(!keepInfo)this.render();
    }
    let rows, flags={}, failure;
    try {
      if(this.guideMode){
        if(this.guideBrowse){
          const wantedUntil=preserve?this.guideUntil:null;
          let result=await this.guideWindow(this.guideAnchor),first=result.window_start,combined=new Map();
          result.rows.forEach(r=>combined.set(r.id,r));
          // Reopen the already loaded range after programming a recording or recreating a dashboard.
          for(let i=1;i<15&&Number.isInteger(wantedUntil)&&result.window_end<wantedUntil&&Number.isInteger(result.next_start);i++){
            if(epoch!==this.loadEpoch)return;
            result=await this.guideWindow(result.next_start);
            result.rows.forEach(r=>combined.set(r.id,r));
          }
          rows=[...combined.values()];
          flags={guideLimited:false,guideFallback:false,guideSearched:true,restoreGuideSearch:false,
            guideAnchor:first,guideUntil:result.window_end,guideNext:result.next_start};
        }else{
          const result=await this.guide('search',{query:this.query.trim(),scope:this.guideScope,...(this.guideChannel?{channel_id:this.guideChannel}:{})});
          rows=this.guideChannel?result.rows.filter(r=>r.channel_id===this.guideChannel):result.rows;
          if(this.guideSeriesFilter)rows=rows.filter(r=>this.guideSeriesMatch(r,this.guideSeriesFilter));
          flags={guideLimited:result.limited,guideFallback:result.fallback===true,guideSearched:true,restoreGuideSearch:false,guideNext:null,guideAnchor:null,guideUntil:null};
        }
      }else if(this.series){
        const result=await this._hass.callWS({type:'tvmosaic_monitor/series',...(this.entryId?{entry_id:this.entryId}:{})});
        if(epoch===this.loadEpoch){this.entryId=result.entry_id||this.entryId;this.serverInfo=result.server;if(result.permissions)this.permissions=result.permissions}
        flags.timersAvailable=result.timers_available;
        rows=result.rows.map(row=>({...row,title:row.title||this.seriesFallbackTitle(row),window_label:this.seriesWindow(row)}));
      }else if(this.live){
        const result=await this.media('live');
        rows=result.rows;flags.epgAvailable=result.epg_available;
      }else if(this.unified){
        const archive=await this.call('list','delete');
        const planned=await this.call('list','cancel');
        rows=[
          ...archive.rows.map(r=>({...r,kind:r.state===0?'active':'archive'})),
          ...planned.rows.map(r=>({...r,kind:'planned'}))
        ];
        flags={liveError:null,epgAvailable:null};
        if(this.visibleKinds.has('live')){
          try{
            const live=await this.media('live');
            rows.push(...live.rows.map(r=>({...r,kind:'live'})));
            flags.epgAvailable=live.epg_available;
          }catch(e){flags.liveError=this.t('Live-TV konnte nicht geladen werden: ')+this.t(e.message||e)}
        }
      }else{
        const result=await this.call('list',this.active?'stop':this.archive?'delete':'cancel');
        rows=this.active?result.rows.filter(r=>r.state===0):result.rows;
      }
    }catch(e){failure=e}
    if(epoch!==this.loadEpoch)return;
    this.refreshing=false;
    // Never replace a table if the user started interacting during the request.
    if(background&&(interaction!==this.interactionSerial||!this.canAutoRefresh())){this.needsRefresh=true;return}
    this.busy=false;
    if(failure){
      this.listError=!this.lastLoaded;
      const message=(this.lastLoaded?this.t('Aktualisierung fehlgeschlagen (letzter Stand bleibt sichtbar): '):this.t('Liste konnte nicht geladen werden: '))+this.t(failure.message||failure);
      if(!this.refreshError)this.beforeRefreshError={message:this.message,error:this.error};
      this.message=[this.beforeRefreshError?.message,message].filter(Boolean).join('\n');this.error=true;this.refreshError=true;
      if(!keepInfo)this.render();return false;
    }
    const signature=value=>JSON.stringify(value,(key,v)=>key==='resume_percent'?undefined:v);
    const changed=!this.lastLoaded||signature(rows)!==signature(this.rows)||Object.entries(flags).some(([k,v])=>this[k]!==v)||this.listError||this.refreshError;
    this.captureScroll();
    const previousRows=this.displayRows();
    this.rows=rows;Object.assign(this,flags);this.applyProgress();this.listError=false;this.needsRefresh=false;
    if(this.refreshError){this.message=this.beforeRefreshError?.message||'';this.error=!!this.beforeRefreshError?.error;this.refreshError=false;this.beforeRefreshError=null}
    const eligible=new Set(this.rows.filter(r=>this.isSelectable(r)).map(r=>this.rowKey(r)));
    this.selected=new Set([...this.selected].filter(id=>eligible.has(id)));
    this.lastLoaded=new Date();
    this.reconcileNavigation(previousRows);
    if(keepInfo){/* The navigator refreshes its content and renders the list on exit. */}
    else if(!background||changed||this.sortKey==='resume_percent'){
      this.render();
    }else{
      // Unchanged rows: keep the actual table nodes, focus and scroll intact.
      if(this.lastLoadedLabel)this.lastLoadedLabel.textContent=this.t('Stand: ')+this.lastLoaded.toLocaleTimeString(this.locale);
      if(this.serverHeaderElement)this.serverHeaderElement.replaceChildren(...Array.from(this.serverHeader().children));
      this.updateProgressCells();
    }
    this.viewRestorePending=false;this.persistViewState();return true;
  }
  element(tag, text, cls) {
    const e = document.createElement(tag);
    if (text !== undefined) e.textContent = text;
    if (cls) e.className = cls;
    return e;
  }
  isolateTextInput(input) {
    // HA listens for single-key shortcuts on the window. Keep keyboard events
    // inside these text fields without preventing normal input or editing.
    for (const type of ['keydown', 'keypress', 'keyup']) {
      input.addEventListener(type, event => event.stopPropagation());
    }
  }
  button(text, cb, disabled = false, danger = false) {
    const b = this.element('button', text, danger ? 'danger' : '');
    b.type = 'button'; b.disabled = disabled; b.addEventListener('click', cb); return b;
  }
  date(ts, timeOnly=false) {
    if (ts == null) return '–';
    const options = timeOnly ? {hour:'2-digit',minute:'2-digit'} :
      {day:'2-digit',month:'2-digit',year:'2-digit',hour:'2-digit',minute:'2-digit'};
    if (this._hass?.config?.time_zone) options.timeZone = this._hass.config.time_zone;
    return new Intl.DateTimeFormat(this.locale,options).format(new Date(ts*1000));
  }
  playbackSeconds(row) {
    if(!['active','archive'].includes(this.kindOf(row)))return null;
    return this.progressCache.get(row.id)?.position??null;
  }
  percent(row) {
    if(this.kindOf(row)==='live'){
      return row.start!=null&&row.duration_seconds>0?Math.max(0,Math.min(100,Math.round((Date.now()/1000-row.start)/row.duration_seconds*100))):null;
    }
    const position=this.playbackSeconds(row);
    return this.kindOf(row)!=='planned'&&position!=null&&row.duration_seconds>0?Math.max(0,Math.min(100,Math.round(position/row.duration_seconds*100))):null;
  }
  applyProgress(){
    if(!this.series)for(const row of this.rows)row.resume_percent=this.percent(row);
  }
  timeLabel(seconds) {
    if(seconds==null||!Number.isFinite(seconds))return '–';
    seconds=Math.max(0,Math.floor(seconds));
    return Math.floor(seconds/3600)+':'+String(Math.floor(seconds%3600/60)).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0');
  }
  progressCell(cell,row){
    cell.replaceChildren();
    const p=this.percent(row);
    if(p==null){if(!this.mobile)cell.append(this.element('span','–','muted'));return}
    const line=this.element('div',undefined,'progress-wrap'),bar=this.element('div',undefined,'progress-track'),fill=this.element('div',undefined,'progress-fill');
    fill.style.width=p+'%';bar.append(fill);line.append(bar,this.element('span',p+'%','progress-text'));cell.append(line);
    if(this.kindOf(row)==='live')cell.title=this.t('Zeitlicher Fortschritt der laufenden Sendung (EPG)');
    else cell.title=p===0?this.t('Keine gespeicherte Fortsetzungsposition'):this.timeLabel(this.playbackSeconds(row))+' / '+this.timeLabel(row.duration_seconds)+this.t(' (zuletzt gespeicherte Position)');
  }
  updateProgressCells(){
    this.applyProgress();
    for(const cell of this.shadowRoot.querySelectorAll?.('[data-progress-id]')||[]){
      const row=this.rows.find(r=>this.rowKey(r)===cell.getAttribute('data-progress-id'));
      if(row)this.progressCell(cell,row);
    }
  }
  async fetchProgress(rows,all=false){
    if(this.paneActive===false||this.live||this.series||this.guideMode||this.progressLoading||!this._hass||!this.isConnected)return;
    const now=Date.now();
    const ids=[...new Set(rows.filter(r=>['active','archive'].includes(this.kindOf(r))&&[0,2,3].includes(r.state)).map(r=>r.id))]
      .filter(id=>!this.progressCache.has(id)||now-this.progressCache.get(id).at>300000);
    if(!ids.length)return;
    this.progressLoading=true;
    try{
      for(let start=0;start<ids.length;start+=50){
        if(!this.isConnected||this.paneActive===false)break;
        const batch=ids.slice(start,start+50);
        let positions={};
        try{positions=(await this.media('resume',{ids:batch})).positions||{}}catch(e){if(all){this.message=this.t('Wiedergabepositionen konnten nicht vollständig geladen werden: ')+this.t(e.message||e);this.error=true}}
        for(const id of batch)this.progressCache.set(id,{position:Number.isFinite(positions[id])&&positions[id]>=0?positions[id]:null,at:Date.now()});
        this.updateProgressCells();
      }
    }finally{
      this.progressLoading=false;
      if(!all&&!this.busy&&this.isConnected&&this.paneActive!==false){
        const limit=this.pageLimit(),current=this.displayRows().slice(this.page*limit,(this.page+1)*limit).filter(r=>!r.folderKey);
        if(current.some(r=>['active','archive'].includes(this.kindOf(r))&&[0,2,3].includes(r.state)&&!this.progressCache.has(r.id)))this.fetchProgress(current);
      }
    }
  }
  async sortBy(key){
    if(this.busy||this.infoOpen||this.guideBrowse)return;
    if(key==='resume_percent'&&!this.live){
      this.busy=true;this.render();
      // Wait for an existing visible-page fetch before sorting the whole archive.
      while(this.progressLoading&&this.isConnected)await new Promise(resolve=>setTimeout(resolve,100));
      await this.fetchProgress(this.rows,true);
      this.busy=false;
    }
    this.direction=this.sortKey===key?-this.direction:1;this.sortKey=key;this.page=0;this.resetTableTop();this.noteInteraction();this.render();
  }
  serverLine(){
    const s=this.serverInfo;
    if(!s)return this.t('Serverinformationen nicht verfügbar');
    const gib=v=>v==null?'–':v.toLocaleString(this.locale,{maximumFractionDigits:2})+' GiB';
    return 'TV Mosaic '+(s.version??'–')+this.t(' · Frei: ')+gib(s.free_gib)+this.t(' · Belegt: ')+gib(s.used_gib)+this.t(' · Gesamt: ')+gib(s.total_gib)+' · Tuner: '+(s.tuners_in_use??'–')+'/'+(s.tuners_configured??'–')+' belegt ('+(s.tuners_detected??'–')+' erkannt)';
  }
  serverHeader(){
    const header=this.element('div',undefined,'server-info');
    const s=this.serverInfo;
    if(this.mobile){
      if(!s||!Number.isFinite(s.free_gib)||s.free_gib<0)return header;
      header.append(this.element('span',s.free_gib.toLocaleString(this.locale,{maximumFractionDigits:0})+this.t(' GiB frei'),'server-summary'));
    }else header.append(this.element('span',this.serverLine(),'server-summary'));
    if(!s||!Number.isFinite(s.total_gib)||s.total_gib<=0||!Number.isFinite(s.used_gib)||s.used_gib<0||s.used_gib>s.total_gib||!Number.isFinite(s.free_gib)||s.free_gib<0||s.free_gib>s.total_gib)return header;
    const percent=100*s.used_gib/s.total_gib;
    // The storage sensor reports GiB; the requested 100 GB threshold is decimal.
    const safe=percent<=80||s.free_gib*1073741824>100000000000;
    const value=percent.toLocaleString(this.locale,{minimumFractionDigits:1,maximumFractionDigits:1});
    const mini=this.element('div',undefined,'storage-mini '+(safe?'storage-ok':'storage-warning'));
    mini.title=this.t('Speicherbelegung: ')+value+this.t(' %. Blau bis 80 % belegt oder über 100 GB frei, andernfalls rot.');
    const meter=this.element('div',undefined,'storage-track');
    meter.setAttribute('role','progressbar');meter.setAttribute('aria-label',this.t('Aufnahmespeicher belegt'));meter.setAttribute('aria-valuemin','0');meter.setAttribute('aria-valuemax','100');meter.setAttribute('aria-valuenow',String(Math.round(percent*10)/10));
    const fill=this.element('div',undefined,'storage-fill');fill.style.width=percent+'%';meter.append(fill);
    mini.append(meter,this.element('span',value+' % belegt','storage-percent'));
    header.append(mini);return header;
  }
  seriesStatus(value){return value===true?this.t('Aktiv'):value===false?this.t('Inaktiv'):this.t('Unbekannt')}
  seriesType(value){return ({epg:this.t('EPG-Serie'),manual:this.t('Zeitserie'),pattern:this.t('Suchregel')}[value]||'–')}
  seriesFallbackTitle(row){
    return row.rule_type==='pattern'?(this.seriesGenres(row.genre_mask)||this.t('Suchregel ohne Titel')):row.rule_type==='manual'?this.t('Zeitserie ohne Titel'):this.t('EPG-Serie ohne Titel');
  }
  seriesGenres(mask){
    if(!Number.isInteger(mask)||mask<0)return null;
    if(mask===0)return this.t('Alle Genres');
    const labels=[this.t('Nachrichten'),this.t('Kinder'),this.t('Film'),this.t('Sport'),this.t('Dokumentation'),'Action',this.t('Komödie'),'Drama',this.t('Bildung'),'Horror',this.t('Musik'),'Reality',this.t('Romantik'),'Science-Fiction',this.t('Serie'),'Soap',this.t('Spezial'),'Thriller',this.t('Erotik')];
    const names=labels.filter((_,i)=>mask&(1<<i));
    if(mask>=2**labels.length)names.push(this.t('Weitere Genres'));
    return names.join(', ')||null;
  }
  seriesDays(mask,kind){
    if(!Number.isInteger(mask)||mask<0||mask>255)return '–';
    if(mask===0&&kind!=='manual'||[127,255].includes(mask))return this.t('Alle');
    if(mask===0)return '–';
    return [[this.t('Mo'),2],[this.t('Di'),4],[this.t('Mi'),8],[this.t('Do'),16],[this.t('Fr'),32],[this.t('Sa'),64],[this.t('So'),1]].filter(([,bit])=>mask&bit).map(([label])=>label).join(', ')||'–';
  }
  seriesClock(seconds){
    if(!Number.isInteger(seconds)||seconds<0||seconds>86400)return '–';
    return String(Math.floor(seconds/3600)).padStart(2,'0')+':'+String(Math.floor(seconds%3600/60)).padStart(2,'0');
  }
  seriesWindow(row){
    if(row.rule_type==='manual')return row.manual_start==null?'–':this.date(row.manual_start,true)+(row.manual_duration==null?'':' · '+Math.round(row.manual_duration/60)+' min');
    const after=row.start_after,before=row.start_before;
    if(after===-1&&before===-1)return this.t('Ganztags');
    const parts=[];
    if(after!==-1)parts.push(this.t('ab ')+this.seriesClock(after));
    if(before!==-1)parts.push(this.t('bis ')+this.seriesClock(before));
    return after==null&&before==null?'–':parts.join(' · ')||'–';
  }
  seriesMargin(v,source){
    return v==null?'–':Math.round(v/60)+' min'+(source==='default'?this.t(' (Std.)'):'');
  }
  seriesKeep(v){return v===0?this.t('Alle'):v==null?'–':String(v)}
  seriesPriority(v){return ({'-1':this.t('Niedrig'),'0':'Normal','1':this.t('Hoch')}[v]||'–')}
  showSeriesInfo(row){
    if(this.infoOpen||this.busy)return;
    this.markRow(row);this.infoOpen=true;
    const dialog=this.element('dialog',undefined,'info-dialog');
    dialog.setAttribute('aria-label',this.t('Serienaufnahme: ')+row.title);
    const heading=this.element('div',undefined,'info-heading'),close=this.button('×',()=>dialog.close());
    close.className='info-close';close.setAttribute('aria-label',this.t('Info schließen'));close.title=this.t('Schließen');
    heading.append(this.element('h3',row.title),close);dialog.append(heading);
    const facts=this.element('dl',undefined,'info-facts');
    const fields=[
      ['Status',this.seriesStatus(row.active)],[this.t('Regeltyp'),this.seriesType(row.rule_type)],[this.t('Sender'),row.channel||'–'],
      [this.t('Nur neue Sendungen'),row.new_only==null?'–':row.new_only?this.t('Ja'):this.t('Nein')],
      [this.t('Tage'),this.seriesDays(row.day_mask,row.rule_type)],[this.t('Zeitfenster'),row.window_label],
      [this.t('Genre-Suchfilter'),row.rule_type==='pattern'?this.seriesGenres(row.genre_mask):null],
      [this.t('Vorlauf'),this.seriesMargin(row.pre_roll_seconds,row.pre_roll_source)],[this.t('Nachlauf'),this.seriesMargin(row.post_roll_seconds,row.post_roll_source)],
      [this.t('Aufbewahrung (Anzahl)'),this.seriesKeep(row.recordings_to_keep)],[this.t('Priorität'),this.seriesPriority(row.priority)],
      [this.t('Nächste Aufnahme'),this.date(row.next_start)],[this.t('Geplante Aufnahmen (4 Wochen)'),row.upcoming_count??this.t('Unbekannt')],
      [this.t('Davon mit gemeldetem Konflikt'),row.conflict_count??this.t('Unbekannt')],
    ];
    for(const [label,value] of fields)if(value!=null)facts.append(this.element('dt',label),this.element('dd',String(value)));
    dialog.append(facts,this.element('h4',this.t('Aufnahmetermine – nächste 4 Wochen')));
    if(row.upcoming_count==null)dialog.append(this.element('p',this.t('Aufnahmetermine konnten nicht vollständig ermittelt werden.'),'muted'));
    else if(!row.upcoming_count)dialog.append(this.element('p',this.t('Derzeit keine vom Server gemeldeten Termine.'),'muted'));
    else{
      const list=this.element('ul',undefined,'preview');
      for(const timer of row.upcoming||[]){
        const text=this.date(timer.start)+' · '+(timer.channel||row.channel||'–')+' · '+(timer.title||row.title)+(timer.episode_title?' – '+timer.episode_title:'')+(timer.conflict?this.t(' · Konflikt'):'');
        list.append(this.element('li',text,timer.conflict?'error':undefined));
      }
      dialog.append(list);
      if(row.upcoming_count>(row.upcoming||[]).length)dialog.append(this.element('p',this.t('Die ersten ')+(row.upcoming||[]).length+this.t(' von ')+row.upcoming_count+this.t(' Terminen werden angezeigt.'),'muted'));
    }
    dialog.append(this.button(this.t('Schließen'),()=>dialog.close()));
    this.shadowRoot.append(dialog);this.dismissOnBackdrop(dialog);
    dialog.addEventListener('close',()=>{this.infoOpen=false;dialog.remove()},{once:true});
    this.showDialog(dialog,close);
  }
  columns() {
    const minutes = value => value == null ? '–' : Math.round(value/60);
    if(this.guideMode)return [
      ['start',this.t('Datum / Beginn'),v=>this.date(v)],['end',this.t('Ende'),v=>this.date(v,true)],
      ['channel',this.t('Sender')],['title',this.t('Titel')],['episode_title',this.t('Episodentitel')],
      ['production_year',this.t('Jahr')],['season',this.t('Staffel')],['episode',this.t('Folge')],['duration_seconds',this.t('Länge (min)'),minutes],
      ['genre','Genre'],['kind','Status']
    ];
    if(this.series)return [
      ['title',this.t('Serie / Suchbegriff')],['channel',this.t('Sender')],['active','Status',v=>this.seriesStatus(v)],
      ['next_start',this.t('Nächste Aufnahme'),v=>this.date(v)],['upcoming_count',this.t('Geplant (4 Wo.)')],
      ['new_only',this.t('Nur neue'),v=>v==null?'–':v?this.t('Ja'):this.t('Nein')],
      ['day_mask',this.t('Tage'),(v,row)=>this.seriesDays(v,row.rule_type)],['window_label',this.t('Zeitfenster')],
      ['pre_roll_seconds',this.t('Vorlauf'),(v,row)=>this.seriesMargin(v,row.pre_roll_source)],
      ['post_roll_seconds',this.t('Nachlauf'),(v,row)=>this.seriesMargin(v,row.post_roll_source)],
      ['recordings_to_keep',this.t('Behalten'),v=>this.seriesKeep(v)],['priority',this.t('Priorität'),v=>this.seriesPriority(v)],
      ['rule_type',this.t('Art'),v=>this.seriesType(v)]
    ];
    if(this.live) return [
      ['channel_number','Nr.'],['channel',this.t('Sender')],['title',this.t('Aktuelle Sendung')],
      ['start',this.t('Beginn'),v=>this.date(v,true)],['end',this.t('Ende'),v=>this.date(v,true)],
      ['resume_percent',this.t('Fortschritt')],['next_title',this.t('Danach')],['next_start','Ab',v=>this.date(v,true)]
    ];
    if(this.unified) return [
      ['kind','Status'], ['start',this.t('Datum / Beginn'),v=>this.date(v)],
      ['channel',this.t('Sender')], ['title',this.t('Titel')], ['episode_title',this.t('Episodentitel')],
      ['production_year',this.t('Jahr')], ['season',this.t('Staffel')], ['episode',this.t('Folge')],
      ['duration_seconds',this.t('Länge (min)'),minutes],
      ['post_roll_seconds',this.t('Nachlauf (min)'),minutes], ['resume_percent',this.visibleKinds.has('live')?this.t('Fortschritt'):this.t('Gesehen')], ['genre','Genre'],
      ...(this.visibleKinds.has('live')?[['next_title',this.t('Danach')],['next_start','Ab',v=>this.date(v,true)]]:[])
    ];
    if(this.active) return [
      ['start',this.t('Aufnahmebeginn'),v=>this.date(v)], ['channel',this.t('Sender')], ['title',this.t('Titel')],
      ['episode_title',this.t('Episodentitel')], ['production_year',this.t('Jahr')],
      ['duration_seconds',this.t('Länge (min)'),minutes],['resume_percent',this.t('Gesehen')]
    ];
    return [
      ...(!this.archive ? [['schedule_only','Status',(_,row)=>this.status(row)]] : []),
      ['start', this.archive ? this.t('Aufnahmedatum') : this.t('Datum / Beginn'), v=>this.date(v)],
      ['channel',this.t('Sender')], ['title',this.t('Titel')], ['episode_title',this.t('Episodentitel')],
      ['production_year',this.t('Jahr')], ['season',this.t('Staffel')], ['episode',this.t('Folge')],
      ...(!this.archive ? [['end',this.t('Sendungsende'),v=>this.date(v,true)]] : []),
      ['duration_seconds',this.t('Länge (min)'),minutes],
      ...(!this.archive ? [['pre_roll_seconds',this.t('Vorlauf (min)'),minutes],['post_roll_seconds',this.t('Nachlauf (min)'),minutes]] : []),
      ['genre','Genre'],
      ...(this.archive ? [
        ['resume_percent',this.t('Gesehen')],
        ['size','GiB',v=>v==null?'–':(v/1073741824).toLocaleString(this.locale,{maximumFractionDigits:2})],
        ['state','Status',v=>({0:this.t('Läuft'),1:this.t('Fehler'),2:this.t('Abgebrochen'),3:this.t('Fertig')}[v]||this.t('Unbekannt'))]
      ] : [])
    ];
  }
  filtered() {
    const q=this.query.toLocaleLowerCase('de-DE');
    return this.rows.filter(r=>!this.unified||this.visibleKinds.has(this.kindOf(r))).filter(r=>!this.folderKey||this.seriesFolderKey(r)===this.folderKey).filter(r=>this.guideMode||!q || [r.title,r.schedule_series===true?r.schedule_name:null,r.channel,r.episode_title,r.production_year,r.season,r.episode,r.genre,r.next_title,r.channel_number,this.status(r),this.date(r.start),...(this.series?[this.seriesType(r.rule_type),this.seriesDays(r.day_mask,r.rule_type),r.window_label,this.date(r.next_start),this.seriesGenres(r.genre_mask)]:[])].some(v=>String(v??'').toLocaleLowerCase('de-DE').includes(q)))
      .sort((a,b)=>{
        if(this.guideBrowse)return a.start-b.start||String(a.id).localeCompare(String(b.id));
        if(this.sortKey==='kind'&&this.guideMode)return this.direction*this.status(a).localeCompare(this.status(b),this.locale)||a.start-b.start;
        if(this.sortKey==='kind'){
          const rank={active:0,planned:1,archive:2,live:3};
          const group=this.direction*(rank[a.kind]-rank[b.kind]);
          if(group)return group;
          if(a.kind==='live')return (a.channel_number??Infinity)-(b.channel_number??Infinity)||String(a.channel).localeCompare(String(b.channel),this.locale);
          return a.kind==='planned'?(a.start??Infinity)-(b.start??Infinity):b.start-a.start;
        }
        const x=a[this.sortKey], y=b[this.sortKey];
        if (x==null && y==null) return 0;
        if (x==null) return 1; if (y==null) return -1;
        return this.direction*(typeof x==='number' && typeof y==='number' ? x-y : String(x).localeCompare(String(y),this.locale,{numeric:true,sensitivity:'base'}));
      });
  }
  get archiveVisible(){return this.archive||this.unified&&this.visibleKinds.has('archive')}
  seriesFolderKey(row){
    if(this.kindOf(row)!=='archive'||row.schedule_series!==true||typeof row.schedule_id!=='string'||!row.schedule_id.trim())return null;
    // A broad keyword rule may record unrelated programmes. Group only the
    // same programme title within an explicitly confirmed recurring schedule.
    const title=String(row.title||'').normalize('NFKC').trim().toLocaleLowerCase('de-DE');
    return title?JSON.stringify([row.schedule_id,title]):null;
  }
  seriesFolders(){
    const folders=new Map();
    for(const row of this.rows){
      const key=this.seriesFolderKey(row);if(!key)continue;
      if(!folders.has(key))folders.set(key,{folderKey:key,title:row.title,members:[]});
      folders.get(key).members.push(row);
    }
    return folders;
  }
  renderKey(row){return row.folderKey?'folder:'+row.folderKey:'row:'+this.rowKey(row)}
  displayRows(){
    const rows=this.filtered();
    if(!this.grouped||!this.archiveVisible||this.folderKey)return rows;
    const groups=this.seriesFolders(),seen=new Map(),output=[];
    for(const row of rows){
      const key=this.seriesFolderKey(row);if(!key){output.push(row);continue}
      const existing=seen.get(key);
      if(existing){existing.matches++;continue}
      const group=groups.get(key),channels=[...new Set(group.members.map(r=>r.channel).filter(Boolean))];
      const folder={folderKey:key,title:group.title,channel:channels.length===1?channels[0]:channels.length>1?this.t('Mehrere Sender'):'',count:group.members.length,matches:1};
      seen.set(key,folder);output.push(folder);
    }
    return output;
  }
  validFolderReturn(value){
    if(!value||typeof value!=='object')return null;
    return {query:typeof value.query==='string'?value.query.slice(0,512):'',page:Number.isInteger(value.page)&&value.page>=0?value.page:0,
      sort:this.columns().some(c=>c[0]===value.sort)?value.sort:this.defaultSort(),direction:value.direction===-1?-1:1,
      scroll:{x:Number.isFinite(value.scroll?.x)?Math.max(0,value.scroll.x):0,y:Number.isFinite(value.scroll?.y)?Math.max(0,value.scroll.y):0},
      anchor:typeof value.anchor?.key==='string'&&Number.isFinite(value.anchor.offset)?{key:value.anchor.key,offset:value.anchor.offset}:null,
      lastRowKey:typeof value.lastRowKey==='string'?value.lastRowKey:null,rootQuery:typeof value.rootQuery==='string'?value.rootQuery.slice(0,512):''};
  }
  enterFolder(folder){
    if(this.busy||this.infoOpen||!this.grouped||!this.seriesFolders().has(folder.folderKey))return;
    this.captureScroll();this.folderReturn={query:this.query,page:this.page,sort:this.sortKey,direction:this.direction,scroll:{...this.viewScroll},anchor:this.viewAnchor,lastRowKey:this.renderKey(folder)};
    const saved=this.folderViews.get(folder.folderKey);
    this.folderKey=folder.folderKey;this.selected.clear();this.mobileSelection=false;
    this.sortKey='start';this.direction=-1;this.page=0;this.resetTableTop();
    this.lastRowKey=saved?.lastRowKey||null;
    if(saved&&saved.rootQuery===this.query){
      this.query=saved.query;this.sortKey=saved.sort;this.direction=saved.direction;this.page=saved.page;
      this.viewScroll={...saved.scroll};this.viewAnchor=saved.anchor;
    }
    this.noteInteraction();this.render();
  }
  leaveFolder(render=true){
    if(!this.folderKey)return;
    const key=this.folderKey,back=this.validFolderReturn(this.folderReturn);
    this.captureScroll();this.folderViews.delete(key);
    if(this.seriesFolders().has(key))this.folderViews.set(key,{query:this.query,rootQuery:back?.query||'',page:this.page,sort:this.sortKey,direction:this.direction,scroll:{...this.viewScroll},anchor:this.viewAnchor,lastRowKey:this.lastRowKey});
    while(this.folderViews.size>50)this.folderViews.delete(this.folderViews.keys().next().value);
    this.folderKey=null;this.folderReturn=null;this.selected.clear();this.mobileSelection=false;
    this.resetTableTop();
    if(back){this.query=back.query;this.sortKey=back.sort;this.direction=back.direction;this.page=back.page;this.viewScroll=back.scroll;this.viewAnchor=back.anchor}
    else this.page=0;
    // Keep the former folder visible when it still exists; if it was emptied
    // the old list offset is restored instead.
    this.lastRowKey=this.seriesFolders().has(key)?'folder:'+key:null;
    if(render){this.render();this.persistViewState()}
  }
  toggleGrouping(){
    if(this.busy||this.infoOpen)return;
    if(this.folderKey)this.leaveFolder(false);
    this.grouped=!this.grouped;this.selected.clear();this.mobileSelection=false;
    if(!this.grouped&&this.lastRowKey?.startsWith('folder:'))this.lastRowKey=null;
    this.page=0;this.resetTableTop();this.render();
  }
  markRow(row){
    const key=this.renderKey(row);this.lastRowKey=key;this.noteInteraction();
    for(const el of this.shadowRoot.querySelectorAll?.('[data-row-key]')||[]){
      if(el.getAttribute('data-row-key')===key)el.setAttribute('data-last-viewed','true');
      else el.removeAttribute('data-last-viewed');
    }
    this.persistViewState();
  }
  identifyRow(el,row){
    const key=this.renderKey(row);el.setAttribute('data-row-key',key);
    if(this.lastRowKey===key)el.setAttribute('data-last-viewed','true');
  }
  reconcileNavigation(oldRows){
    if(this.folderKey&&!this.seriesFolders().has(this.folderKey))this.leaveFolder(false);
    const visible=this.displayRows(),keys=new Set(visible.map(r=>this.renderKey(r)));
    const nearest=key=>{
      const index=oldRows.findIndex(r=>this.renderKey(r)===key);
      if(index<0)return null;
      for(let d=0;d<oldRows.length;d++){
        for(const i of [index+d,index-d]){const r=oldRows[i];if(r&&keys.has(this.renderKey(r)))return this.renderKey(r)}
      }
      return visible.length?this.renderKey(visible[Math.min(index,visible.length-1)]):null;
    };
    if(this.lastRowKey&&!keys.has(this.lastRowKey)&&!this.rows.some(r=>this.renderKey(r)===this.lastRowKey)&&
       !(this.lastRowKey.startsWith('folder:')&&this.seriesFolders().has(this.lastRowKey.slice(7)))){
      const fallback=nearest(this.lastRowKey);this.lastRowKey=fallback;
    }
    if(this.viewAnchor&&!keys.has(this.viewAnchor.key)){
      const key=nearest(this.viewAnchor.key);this.viewAnchor=key?{key,offset:this.viewAnchor.offset}:null;
    }
  }
  folderLabel(folder){return folder.matches===folder.count?folder.count+this.t(' Folgen'):folder.matches+this.t(' von ')+folder.count+this.t(' Folgen')}
  folderButton(folder){
    const button=this.button('',()=>this.enterFolder(folder),this.busy);
    button.className='series-folder-button';button.setAttribute('aria-label',this.t('Serie öffnen: ')+folder.title);
    const text=this.element('div',undefined,'folder-text');
    text.append(this.element('strong',folder.title),this.element('span',[folder.channel,this.folderLabel(folder)].filter(Boolean).join(' · '),'muted'));
    button.append(this.element('span','📁','folder-icon'),text,this.element('span','›','folder-arrow'));
    return button;
  }
  archiveNavigation(card,inline=false){
    if(!this.archiveVisible)return;
    const tools=inline?card:this.element('div',undefined,'archive-navigation');
    if(this.folderKey){
      const folder=this.seriesFolders().get(this.folderKey);
      tools.append(this.button(this.t('‹ Übersicht'),()=>this.leaveFolder(),this.busy),this.element('strong',folder?.title||this.t('Serie'),'folder-current'));
    }else{
      const b=this.button(this.grouped?this.t('📁 Gruppiert'):this.t('Einzeln'),()=>this.toggleGrouping(),this.busy);
      b.className='group-switch';b.setAttribute('aria-label',this.t('Serienordner ')+(this.grouped?'deaktivieren':'aktivieren'));b.setAttribute('aria-pressed',String(this.grouped));tools.append(b);
    }
    if(!inline)card.append(tools);
  }
  isSelectable(row) {
    if(row.folderKey)return false;
    const kind=this.kindOf(row);
    return kind==='archive' ? this.allowed('delete')&&row.can_delete === true :
      kind==='planned' && this.allowed('cancel') && !row.schedule_only && row.can_cancel === true && (row.recording_start ?? row.start) > Date.now()/1000;
  }
  showInfo(row) {
    if(this.infoOpen || this.busy) return;
    this.markRow(row);this.infoOpen=true;
    const config=this.config;let timelineSeries=null,timelineSeriesTitle=null;
    const sequence=()=>this.timeline?(timelineSeries||this.rows).slice().sort((a,b)=>a.start-b.start||String(a.channel||'').localeCompare(String(b.channel||''))):this.displayRows().filter(r=>!r.folderKey);
    const originalKey=this.renderKey(row);
    const navigate=this.guideMode&&sequence().some(r=>this.renderKey(r)===originalKey);
    let current=row, nextAction=null, closed=false, moved=false, dirty=false, moving=false, revision=0, thumbToken=null, currentActions=null;
    const requested=new Set();
    const dialog=this.element('dialog',undefined,'info-dialog');
    if(navigate)dialog.setAttribute('data-info-navigator','true');
    const active=()=>!closed&&this.infoOpen&&this.config===config&&this.isConnected&&this.paneActive!==false;
    const heading=this.element('div',undefined,'info-heading'),title=this.element('h3',row.title);
    const topClose=this.button('×',()=>dialog.close());
    topClose.className='info-close';topClose.setAttribute('aria-label',this.t('Info schließen'));topClose.title=this.t('Schließen');
    heading.append(title,topClose);dialog.append(heading);
    const content=navigate?this.element('div',undefined,'info-body'):dialog;
    if(navigate)dialog.append(content);
    const footer=this.element('div',undefined,'info-navigation'),feedback=this.element('div',undefined,'info-navigation-feedback');
    feedback.setAttribute('role','status');feedback.hidden=true;
    const position=this.element('span',undefined,'info-navigation-position');position.setAttribute('aria-live','polite');
    const previous=this.button(this.t('‹ Zurück'),()=>move(-1)),next=this.button(this.t('Weiter ›'),()=>move(1));
    previous.setAttribute('aria-label',this.t('Vorherige Sendung'));next.setAttribute('aria-label',this.t('Nächste Sendung'));
    const navButtons=this.element('div',undefined,'info-navigation-buttons');navButtons.append(previous,position,next);footer.append(feedback,navButtons);
    const currentIndex=()=>sequence().findIndex(r=>this.renderKey(r)===this.renderKey(current));
    const canExtend=()=>this.guideBrowse&&Number.isInteger(this.guideNext);
    const updateNavigation=()=>{
      if(!navigate)return;
      const rows=sequence(),index=currentIndex();
      position.textContent=(index<0?'–':index+1)+' / '+rows.length+(canExtend()?'+':'');
      previous.disabled=moving||index<=0;
      next.disabled=moving||index<0||index>=rows.length-1&&!canExtend();
      for(const action of currentActions?.children||[])if('disabled' in action)action.disabled=moving;
    };
    const inform=(message='')=>{feedback.textContent=message;feedback.hidden=!message};
    const releaseThumb=()=>{
      if(thumbToken){this.media('close',{session:thumbToken}).catch(()=>{});thumbToken=null}
    };
    const renderInfo=(row)=>{
      const generation=++revision;releaseThumb();
      current=row;title.textContent=row.title;dialog.setAttribute('aria-label',this.t('Sendungsinformationen: ')+row.title);
      if(navigate){content.replaceChildren();content.scrollTop=0}
      const actions=this.element('div',undefined,'info-actions');currentActions=actions;content.append(actions);
      if(row.episode_title) content.append(this.element('div',row.episode_title,'episode-title'));
      const facts=this.element('dl',undefined,'info-facts');
      const duration=row.duration_seconds;
      const details=row.details||{};
      const length=duration==null?null:Math.floor(duration/3600)+':'+String(Math.floor(duration%3600/60)).padStart(2,'0')+':'+String(duration%60).padStart(2,'0');
      const fields=[
        ['Status',this.status(row)],[this.t('Sender'),row.channel],
        [this.t('Sendernummer'),this.mobile&&this.kindOf(row)==='live'?row.channel_number:null],
        [this.t('Datum / Beginn'),this.date(row.start)],[this.t('Länge'),length],
        [this.t('Sendungsende'),row.end==null?null:this.date(row.end,true)],
        [this.t('Vorlauf'),!this.mobile||row.pre_roll_seconds==null?null:Math.round(row.pre_roll_seconds/60)+' min'],
        [this.t('Nachlauf'),row.post_roll_seconds==null?null:Math.round(row.post_roll_seconds/60)+' min'],
        ['Genre',row.genre],[this.t('Produktionsjahr'),row.production_year],
        [this.t('Produktionsland'),details.production_country],[this.t('Altersfreigabe'),details.age_rating],
        [this.t('Staffel'),row.season],[this.t('Folge'),row.episode],
        [this.t('Gespeicherte Position'),this.playbackSeconds(row)==null?null:this.timeLabel(this.playbackSeconds(row))],
        [this.t('Danach'),this.kindOf(row)==='live'&&row.next_title?(row.next_start==null?'':this.date(row.next_start,true)+' · ')+row.next_title:null],
        [this.t('Dateigröße'),row.size==null?null:(row.size/1073741824).toLocaleString(this.locale,{maximumFractionDigits:2})+' GiB']
      ];
      for(const [label,value] of fields){
        if(value!=null && value!=='')facts.append(this.element('dt',label),this.element('dd',String(value)));
      }
      const thumbnail=this.element('div',undefined,'thumbnail-slot');
      if(['active','archive'].includes(this.kindOf(row))&&row.has_thumbnail&&this._hass){
        content.append(thumbnail);
        this.media('open',{kind:'thumbnail',mode:'native',ids:[row.id]}).then(reply=>{
          if(!active()||!dialog.isConnected||generation!==revision){this.media('close',{session:reply.session}).catch(()=>{});return}
          thumbToken=reply.session;
          const img=this.element('img',undefined,'programme-image');img.alt=this.t('Vorschaubild');img.src=reply.path;img.addEventListener('error',()=>img.remove());thumbnail.append(img);
        }).catch(()=>{});
      }
      if(row.schedule_only)content.append(this.element('p',this.t('Aufnahmeauftrag im TV Mosaic gespeichert, aber noch kein konkreter Timer gemeldet. Stornieren ist bis dahin im Originalportal möglich.'),'notice'));
      content.append(facts,this.element('div',details.description||this.t('Keine EPG-Beschreibung verfügbar.'),'info-description'));

      const transition=(label,action,danger=false)=>{
        const b=this.button(label,()=>{if(moving)return;nextAction=action;dialog.close()},false,danger);
        if(!danger)b.className='play-primary';actions.append(b);
      };
      const kind=this.kindOf(row),key=this.renderKey(row);
      if(this.canPlay(row))transition(this.t('▶ Abspielen'),()=>this.showPlayback(row));
      if(requested.has(key)){
        actions.append(this.element('p',this.t('Aufnahmeanforderung vom Server bestätigt.'),'notice'));
      }else if((kind==='epg'||kind==='live')&&this.canRecord(row)){
        const label='● '+(row.start<=Date.now()/1000?this.t('Aufnehmen'):this.t('Aufnahme programmieren'));
        if(navigate){
          const record=this.button(label,()=>{if(moving)return;this.showRecord(row,false,{onSuccess:async()=>{
            requested.add(key);dirty=true;
            const oldIndex=currentIndex(),oldRows=sequence();
            const refreshed=await this.load(true,false,true);
            if(!active())return;
            if(this.timeline&&timelineSeries){
              try{const searched=await this.guide('search',{query:timelineSeriesTitle,scope:'title'});if(active()&&Array.isArray(searched.rows))timelineSeries=searched.rows.filter(r=>this.guideSeriesMatch(r,timelineSeriesTitle))}catch(e){/* recording was acknowledged; retain current list */}
            }
            const rows=sequence(),updated=rows.find(r=>this.renderKey(r)===key);
            // Keep the same programme after recording. If it disappeared from
            // the refreshed EPG, select the closest remaining result.
            if(updated){current=updated}
            else if(!rows.length||oldIndex<0){current=row}
            else{
              current=rows[Math.min(oldIndex,rows.length-1)]||oldRows[oldIndex]||row;
              moved=true;this.markRow(current);
            }
            renderInfo(current);
            if(!refreshed)inform(this.t('Aufnahme bestätigt, EPG-Aktualisierung fehlgeschlagen.'));
            else if(!updated)inform(this.t('Aufnahme bestätigt; Trefferliste aktualisiert.'));
          }})});record.className='play-primary';actions.append(record);
        }else transition(label,()=>this.showRecord(row));
      }
      if(navigate){
        const seriesTitle=this.guideSeriesCandidate(row);
        if(seriesTitle&&this.guideTitleKey(seriesTitle)!==this.guideTitleKey(this.timeline?timelineSeriesTitle:this.guideSeriesFilter)){
          const related=this.button(this.t('Alle Folgen suchen'),()=>findSeries(seriesTitle));
          related.className='info-series-search';related.title=this.t('EPG-Titelsuche: ')+seriesTitle;
          related.setAttribute('aria-label',this.t('Alle Folgen suchen: ')+seriesTitle);actions.append(related);
        }
      }
      if(this.timeline){
        const match=this.timelineRecording(row);
        if(match&&this.allowed(match.operation))transition(this.t(match.operation==='stop'?'Aufnahme stoppen':'Aufnahme stornieren'),()=>this.perform(match.operation,[match.row.id],match.row),true);
      }
      if(kind==='planned'&&this.isSelectable(row))transition(this.t('Aufnahme stornieren'),()=>this.perform('cancel',[row.id]),true);
      if(kind==='active'&&row.state===0&&this.allowed('stop'))transition(this.t('Aufnahme stoppen'),()=>this.perform('stop',[row.id]),true);
      if(!actions.children.length)actions.remove();
      updateNavigation();
    };
    const findSeries=async(seriesTitle)=>{
      if(!navigate||moving||!active()||!this.validGuideTerm(seriesTitle)||!this.allowed('view'))return;
      moving=true;inform(this.t('Suche Folgen von ')+seriesTitle+' …');updateNavigation();
      const key=this.renderKey(current),configEpoch=this.loadEpoch,origin=current;
      try{
        // Use the ordinary read-only title search across all channels. Commit
        // the new filter only after a successful, non-empty validated result.
        const result=await this.guide('search',{query:seriesTitle,scope:'title'});
        if(!active()||this.loadEpoch!==configEpoch)return;
        if(!Array.isArray(result.rows))throw new Error(this.t('Ungültige EPG-Trefferliste.'));
        const rows=result.rows.filter(r=>this.guideSeriesMatch(r,seriesTitle));
        if(!rows.length){inform(this.t('Keine passenden Folgen gefunden. Bisherige Suche bleibt erhalten.'));return}
        if(this.timeline){timelineSeries=rows;timelineSeriesTitle=seriesTitle}
        else{this.resetGuideResult();
        this.query=seriesTitle;this.guideScope='title';this.guideChannel='';this.guideSeriesFilter=seriesTitle;
        this.rows=rows;this.guideSearched=true;this.guideLimited=result.limited===true;this.guideFallback=result.fallback===true;
        this.sortKey='start';this.direction=1;this.lastLoaded=new Date()}
        const sorted=sequence();
        current=sorted.find(r=>this.renderKey(r)===key)||
          sorted.find(r=>r.start>=origin.start)||sorted[0];
        moved=true;dirty=true;this.markRow(current);renderInfo(current);
        inform(result.limited?this.t('Serien-Titelsuche begrenzt; weitere Folgen können fehlen.'):'');
      }catch(e){
        if(active())inform(this.t('Folgensuche fehlgeschlagen: ')+this.t(e.message||e)+this.t('. Bisherige Suche bleibt erhalten.'));
      }finally{moving=false;if(active())updateNavigation()}
    };
    const move=async(direction)=>{
      if(!navigate||moving||!active())return;
      moving=true;inform();updateNavigation();
      const key=this.renderKey(current);
      try{
        let rows=sequence(),index=rows.findIndex(r=>this.renderKey(r)===key);
        // The timeline uses 48-hour windows. Continue within the same dialog,
        // including empty windows, up to the existing 28-day horizon.
        for(let i=0;direction===1&&index>=0&&index===rows.length-1&&canExtend()&&i<15;i++){
          inform(this.t('Weitere Sendungen werden geladen …'));
          if(!await this.loadMoreGuide(active)){
            if(active())inform(this.t('Weitere Sendungen konnten nicht geladen werden. Erneut versuchen.'));
            return;
          }
          dirty=true;if(!active())return;
          rows=sequence();index=rows.findIndex(r=>this.renderKey(r)===key);
        }
        if(!active())return;
        const target=index>=0?rows[index+direction]:null;
        inform();
        if(target){moved=true;this.markRow(target);renderInfo(target)}
      }finally{moving=false;if(active())updateNavigation()}
    };
    renderInfo(row);
    if(navigate)dialog.append(footer);
    else dialog.append(this.button(this.t('Schließen'),()=>dialog.close()));
    this.shadowRoot.append(dialog);this.dismissOnBackdrop(dialog);
    dialog.addEventListener('close',()=>{
      closed=true;this.infoOpen=false;dialog.remove();releaseThumb();
      // Let showDialog restore the old scroll/focus first, then reveal the last
      // visited programme on the correct page (or at its timeline position).
      if(moved||dirty||nextAction)Promise.resolve().then(()=>{
        if(!this.isConnected||this.infoOpen||this.busy||this.config!==config)return;
        if((moved||dirty)&&!this.timeline){
          const key=this.renderKey(current),rows=this.displayRows(),index=rows.findIndex(r=>this.renderKey(r)===key);
          if(moved&&index>=0){this.skipScrollCapture=true;this.viewRestorePending=false;this.viewAnchor={key,offset:0};this.viewScroll.y=0;this.page=this.guideBrowse?0:Math.floor(index/this.pageLimit())}
          this.render();this.persistViewState();
        }
        if(nextAction)nextAction();
      });
    },{once:true});
    this.showDialog(dialog,topClose);
  }
  async releasePlayback(){
    if(this.localPlaybackCleanup){
      const cleanup=this.localPlaybackCleanup;this.localPlaybackCleanup=null;
      return cleanup();
    }
    const session=this.playSession;
    this.playSession=null;
    if(this.playTimer!=null){clearInterval(this.playTimer);this.playTimer=null;}
    if(this.playPositionTimer!=null){clearInterval(this.playPositionTimer);this.playPositionTimer=null;}
    if(session&&this._hass){
      try{await this.media('close',{session});}
      catch(e){this.message=this.t('Wiedergabestopp nicht bestätigt; Server räumt inaktive Sitzungen automatisch auf.');this.error=true;}
    }
  }
  async hlsLibrary(){
    if(!TVMOSAIC_HLS_PROMISE){
      TVMOSAIC_HLS_PROMISE=new Promise((resolve,reject)=>{
        const script=document.createElement('script');
        script.src='/tvmosaic_monitor/hls-light-1.6.13.js';script.async=true;
        const timer=setTimeout(()=>{script.remove();reject(new Error(this.t('HLS-Player konnte nicht geladen werden')))},12000);
        script.onload=()=>{clearTimeout(timer);const library=window.Hls;if(library?.isSupported)resolve(library);else reject(new Error(this.t('HLS-Player nicht verfügbar')))};
        script.onerror=()=>{clearTimeout(timer);script.remove();reject(new Error(this.t('HLS-Player nicht verfügbar')))};
        document.head.append(script);
      }).catch(e=>{TVMOSAIC_HLS_PROMISE=null;throw e});
    }
    return TVMOSAIC_HLS_PROMISE;
  }
  vlcLaunchURL(url, platform){
    const u=new URL(url);
    if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.hash)throw new Error(this.t('Ungültiger Streamlink'));
    if(platform==='android'){
      return 'intent://'+u.host+u.pathname+u.search+'#Intent;scheme='+u.protocol.slice(0,-1)+';action=android.intent.action.VIEW;package=org.videolan.vlc;type=video/mp2t;end';
    }
    if(platform==='ios')return 'vlc-x-callback://x-callback-url/stream?url='+encodeURIComponent(u.href);
    return null; // No universally registered VLC-specific protocol on desktop.
  }
  vlcPlatform(){
    const nav=window.navigator;
    if(/Android/i.test(nav?.userAgent||''))return 'android';
    if(/iPhone|iPad|iPod/i.test(nav?.userAgent||'')||(nav?.platform==='MacIntel'&&nav?.maxTouchPoints>1))return 'ios';
    return 'desktop';
  }
  async copyStreamURL(field,state,kind='relay'){
    const copied=kind==='report'?this.t('Diagnosebericht kopiert.'):kind==='direct'?this.t('Server-Direktlink kopiert.'):this.t('Streamlink kopiert.');
    const marked=kind==='report'?this.t('Bericht markiert. Bitte über das Kontextmenü kopieren.'):kind==='direct'?this.t('Server-Direktlink markiert. Bitte über das Kontextmenü kopieren.'):this.t('Link markiert. Bitte über das Kontextmenü kopieren oder die VLC-Playlist öffnen.');
    // Clipboard API is often missing on plain HTTP and in Android WebViews.
    // Try the deprecated selection-based copy synchronously in that case.
    const manual=()=>{
      field.focus();field.select?.();field.setSelectionRange?.(0,field.value.length);
      try{if(document.execCommand?.('copy')){state.textContent=copied;return}}catch(e){}
      state.textContent=marked;
    };
    try{
      if(!window.navigator?.clipboard?.writeText)return manual();
      await window.navigator.clipboard.writeText(field.value);state.textContent=copied;
    }catch(e){manual()}
  }
  bufferedAhead(v){
    if(!v||!Number.isFinite(v.currentTime))return 0;
    for(let i=0;i<(v.buffered?.length||0);i++){
      if(v.buffered.start(i)<=v.currentTime+0.15&&v.buffered.end(i)>v.currentTime)return v.buffered.end(i)-v.currentTime;
    }
    return 0;
  }
  canPlay(row){
    const kind=this.kindOf(row);
    return this.allowed('play')&&!row.locked&&(kind==='live'||kind==='epg'&&!!row.live_stream_id&&row.start<=Date.now()/1000&&row.end>Date.now()/1000||
      ['active','archive'].includes(kind)&&!!row.has_playback&&[0,2,3].includes(row.state));
  }
  showPlayback(row){
    if(this.infoOpen||this.busy||!this.canPlay(row))return;
    this.markRow(row);
    const isLive=['live','epg'].includes(this.kindOf(row)), streamId=this.guideMode?row.live_stream_id:row.id, syncable=!isLive&&[2,3].includes(row.state);
    this.infoOpen=true;
    const dialog=this.element('dialog',undefined,'player-dialog');this.playerDialog=dialog;
    dialog.setAttribute('aria-label',this.t('Wiedergabe: ')+row.title);
    const heading=this.element('div',undefined,'info-heading'), close=this.button('×',()=>dialog.close());
    close.className='info-close';close.setAttribute('aria-label',isLive?this.t('Live-Wiedergabe beenden'):this.t('Wiedergabe schließen'));close.title=this.t('Schließen');
    const title=this.element('div');title.append(this.element('h3',row.title),this.element('div',row.channel,'muted'));heading.append(title,close);dialog.append(heading);
    const advanced=this.element('details',undefined,'play-advanced');advanced.append(this.element('summary',this.t('Weitere Optionen')));advanced.open=false;
    const controls=this.element('div',undefined,'play-controls'), quality=this.element('select');
    quality.setAttribute('aria-label',this.t('Transcoding-Auflösung'));
    for(const value of [480,720,1080]){const opt=this.element('option',value+'p');opt.value=String(value);quality.append(opt)}
    quality.value='480';
    const player=this.allowed('direct_url')?this.config.player_entity:null;
    const qualityLabel=this.element('label');qualityLabel.append(this.element('span','Transcoding'),quality);
    controls.append(qualityLabel);
    let saved=this.playbackSeconds(row);const resume=this.element('input');resume.type='checkbox';resume.checked=syncable;
    const resumeText=this.element('span',saved>0?this.t('Fortsetzen bei ')+this.timeLabel(saved):this.t('Gespeicherte Position fortsetzen'));
    const resumeLabel=this.element('label');resumeLabel.append(resume,resumeText);resumeLabel.hidden=!syncable;
    const notice=this.element('div',undefined,'muted'),state=this.element('div',undefined,'player-status'),mediaBox=this.element('div',undefined,'media-box'),linkBox=this.element('div',undefined,'toolbar');
    const pos=this.element('div',undefined,'muted'), syncState=this.element('div',undefined,'muted'),positionRow=this.element('div',undefined,'player-position');positionRow.append(pos,syncState);
    const externalBox=this.element('div',undefined,'external-box');
    const actions=this.element('div',undefined,'play-actions'),castPicker=this.element('div',undefined,'play-controls');
    const castTarget=this.element('select');castTarget.setAttribute('aria-label',this.t('Google-Cast-Gerät'));castPicker.hidden=true;
    const castReplace=this.element('input');castReplace.type='checkbox';castReplace.checked=false;
    const castConfirm=this.element('label',undefined,'cast-replace');castConfirm.append(castReplace,this.element('span',this.t('Vorhandene Wiedergabe ersetzen')));castConfirm.hidden=true;
    const transport=this.element('div',undefined,'play-transport');transport.hidden=true;
    const jumpBar=this.element('div',undefined,'play-jumps');jumpBar.hidden=true;
    const manualDetails=this.element('details',undefined,'manual-resume');manualDetails.hidden=!syncable;
    manualDetails.append(this.element('summary',this.t('Letzte Position manuell speichern')));
    const manualRow=this.element('div',undefined,'manual-position-row'),manualField=this.element('input');
    manualField.type='text';manualField.inputMode='text';manualField.placeholder=this.t('Std:Min:Sek');manualField.setAttribute('aria-label',this.t('Letzte Abspielposition (Stunden:Minuten:Sekunden)'));
    const manualStatus=this.element('div',undefined,'muted');
    const diagBox=this.element('div',undefined,'stream-diagnostic');diagBox.hidden=!syncable||!this.allowed('diagnose');
    const diagStatus=this.element('div',undefined,'muted'),diagReport=this.element('textarea');
    diagReport.className='diagnostic-report';diagReport.readOnly=true;diagReport.rows=12;diagReport.hidden=true;
    diagReport.setAttribute('aria-label',this.t('Streamdiagnose-Bericht'));
    const diagCopy=this.button(this.t('Bericht kopieren'),()=>this.copyStreamURL(diagReport,diagStatus,'report'));diagCopy.hidden=true;
    const diagnostic=this.button(this.t('Streamdiagnose'),async()=>{
      if(!alive()||diagBusy||!syncable||!this.allowed('diagnose'))return;
      diagBusy=true;diagnostic.disabled=true;diagReport.hidden=true;diagCopy.hidden=true;
      diagStatus.textContent=this.t('Prüfe den TV-Mosaic-Originalstream …');
      try{
        const reply=await this.media('diagnose_recording',{ids:[row.id]}),d=reply.diagnostic;
        if(!d||!Array.isArray(d.probes))throw Error(this.t('Kein Diagnosebericht erhalten'));
        if(!alive())return;
        const val=x=>x==null?'–':String(x),fmtSize=x=>Number.isSafeInteger(x)?x.toLocaleString(this.locale)+' Byte':this.t('unbekannt');
        const outcome=({confirmed:this.t('bestätigt (HTTP 206 + korrekter Bereich)'),ignored:'ignoriert (HTTP 200)',unconfirmed:this.t('nicht bestätigt'),not_tested:this.t('nicht geprüft')})[d.nonzero_range]||this.t('unbekannt');
        const lines=[this.t('TV Mosaic · Streamdiagnose (Originalstream)'),this.t('Aufnahmedauer laut TV Mosaic: ')+(Number.isFinite(d.duration_seconds)?this.timeLabel(d.duration_seconds):this.t('unbekannt')),
          this.t('Container (Stichprobe): ')+val(d.container),this.t('Per HTTP gemeldete Dateigröße: ')+fmtSize(d.reported_size_bytes),
          this.t('Sprung per Byte-Bereich: ')+outcome];
        if(d.archive_size_value!=null)lines.push(this.t('Archivgröße laut TV Mosaic (Rohwert): ')+val(d.archive_size_value));
        if(d.size_conflict)lines.push(this.t('Hinweis: widersprüchliche Größenangaben'));
        if(d.same_sample!=null)lines.push(this.t('Stichproben an Anfang und Sprungpunkt identisch: ')+(d.same_sample?'ja':'nein'));
        for(const p of d.probes){
          lines.push('',p.method+(p.requested_range?' '+p.requested_range:'')+' → '+(p.status==null?this.t('keine Antwort'):'HTTP '+p.status),
            '  Content-Type: '+val(p.content_type),'  Content-Length: '+val(p.content_length),'  Content-Range: '+val(p.content_range),
            '  Accept-Ranges: '+val(p.accept_ranges),'  Transfer-Encoding: '+val(p.transfer_encoding),'  Content-Encoding: '+val(p.content_encoding));
          if(p.method==='GET')lines.push(this.t('  Gelesen: ')+val(p.sample_bytes)+this.t(' Byte · Bereich bestätigt: ')+(p.range_confirmed?'ja':'nein'));
          if(p.error)lines.push(this.t('  Fehler: ')+p.error);
        }
        diagReport.value=lines.join('\n');diagReport.hidden=false;diagCopy.hidden=false;diagStatus.textContent=this.t('Diagnose abgeschlossen.');
      }catch(e){if(alive())diagStatus.textContent=this.t('Streamdiagnose nicht möglich: ')+this.t(e.message||e)}
      finally{diagBusy=false;diagnostic.disabled=false}
    });
    let diagBusy=false;diagBox.append(diagnostic,diagStatus,diagReport,diagCopy);
    let manualBaseline=null,manualBusy=false;
    let castPlayers=[];
    let closed=false,pending=false,run=null,showRemoteAfter=false;
    const cleanup=async()=>{
      closed=true;
      if(run?.external&&!run.disposing){
        // External VLC uses the relay independently of this card. No browser
        // heartbeat: the relay expires on actual inactivity.
        clearInterval(run.tick);clearTimeout(run.startup);run=null;
      }else if(run)await dispose(run,true);
      this.playSession=null;
    };
    this.localPlaybackCleanup=cleanup;
    const alive=()=>!closed&&dialog.isConnected;
    const video=r=>r?.mediaElement?.videoElement||r?.mediaElement?.shadowRoot?.querySelector('video')||(r?.mediaElement?.tagName==='VIDEO'||r?.mediaElement?.tag==='video'?r.mediaElement:null);
    const confirmedPosition=r=>{
      const v=video(r);
      if(!r?.sync||!r.positionReady||r.jumpPending||!v||v.seeking||v.readyState<2||!Number.isFinite(v.currentTime)||v.currentTime<1)return null;
      const n=Math.floor(v.currentTime);
      return n<=86400&&(!row.duration_seconds||n<=row.duration_seconds)?n:null;
    };
    const remember=n=>{
      if(!Number.isFinite(n))return;
      saved=n;resumeText.textContent=n>0?this.t('Fortsetzen bei ')+this.timeLabel(n):this.t('Gespeicherte Position fortsetzen');
      this.progressCache.set(row.id,{position:n,at:Date.now()});this.updateProgressCells();
    };
    const parseManual=text=>{
      const m=String(text||'').trim().match(/^(?:(\d{1,2}):)?(\d{1,2}):([0-5]\d)$/);
      if(!m||(m[1]!=null&&Number(m[2])>=60))return null;
      const n=Number(m[1]||0)*3600+Number(m[2])*60+Number(m[3]);
      return n>0&&n<=86400&&(!row.duration_seconds||n<=row.duration_seconds)?n:null;
    };
    const updateManual=()=>{manualSave.disabled=manualBusy||manualBaseline==null||parseManual(manualField.value)==null;manualReload.disabled=manualBusy;manualField.disabled=manualBusy};
    const loadManual=async(preserve=false)=>{
      if(!syncable||manualBusy||!alive()||run?.destination==='browser')return;
      manualBusy=true;manualBaseline=null;updateManual();
      try{
        const reply=await this.media('manual_resume',{ids:[row.id]});
        if(!Number.isInteger(reply.position)||reply.position<0||reply.position>86400)throw Error(this.t('Keine gültige Serverposition'));
        manualBaseline=reply.position;remember(reply.position);
        if(!preserve)manualField.value=this.timeLabel(reply.position);
        manualStatus.textContent=this.t('Aktuell gespeichert: ')+this.timeLabel(reply.position)+(row.duration_seconds?this.t(' · Aufnahmedauer: ')+this.timeLabel(row.duration_seconds):'');
      }catch(e){manualStatus.textContent=this.t('Position nicht geladen: ')+this.t(e.message||e)}
      finally{manualBusy=false;updateManual()}
    };
    const manualReload=this.button(this.t('Neu laden'),()=>loadManual(true));
    const manualSave=this.button(this.t('Position speichern'),async()=>{
      const n=parseManual(manualField.value);
      if(!alive()||manualBusy||pending||run?.destination==='browser'||manualBaseline==null||n==null)return;
      manualBusy=true;updateManual();
      try{
        const reply=await this.media('manual_resume',{ids:[row.id],position:n,expected_position:manualBaseline});
        if(reply.position!==n)throw Error(this.t('Speicherung nicht bestätigt'));
        manualBaseline=n;remember(n);manualField.value=this.timeLabel(n);manualStatus.textContent=this.t('Position gespeichert · ')+this.timeLabel(n);
      }catch(e){manualBaseline=null;manualStatus.textContent=this.t('Nicht gespeichert: ')+this.t(e.message||e)+this.t(' · Neu laden und Eingabe überprüfen.')}
      finally{manualBusy=false;updateManual()}
    },true);
    manualField.addEventListener('input',updateManual);
    manualDetails.addEventListener('toggle',()=>{if(manualDetails.open&&manualBaseline==null)loadManual()});
    manualRow.append(manualField,manualSave,manualReload);manualDetails.append(manualRow,manualStatus);
    updateManual();
    const persist=async(r,force=false)=>{
      if(!r||r.disposing||r.saving)return;
      const n=confirmedPosition(r);
      if(n==null||n===r.lastSaved||(!force&&Date.now()-r.lastSaveAt<30000))return;
      r.lastSaveAt=Date.now();
      r.saving=(async()=>{
        try{const response=await this.media('save',{session:r.result.session,position:n});r.lastSaved=response.position;remember(response.position);if(alive())syncState.textContent=this.t('Position gespeichert · ')+this.timeLabel(response.position)}
        catch(e){if(alive())syncState.textContent=this.t('Position nicht gespeichert: ')+this.t(e.message||e);if(/anderweitig|nicht aktiv|andere Wiedergabe/i.test(e.message||''))r.sync=false}
      })();
      try{await r.saving}finally{r.saving=null}
    };
    const dispose=(r,save)=>{
      if(r.closePromise)return r.closePromise;
      const n=save?confirmedPosition(r):null;
      r.disposing=true;clearInterval(r.tick);clearTimeout(r.startup);
      // Stop picture and sound immediately; any outstanding server position
      // write may finish before the relay is revoked.
      try{video(r)?.pause?.()}catch(e){}
      r.closePromise=(async()=>{
        if(r.saving)await r.saving;
        for(const method of ['unload','detachMediaElement','destroy']){
          try{r.engine?.[method]?.()}catch(e){}
        }
        try{const v=video(r);v?.pause?.();v?.removeAttribute?.('src');v?.load?.()}catch(e){}
        if(this.playSession===r.result.session)this.playSession=null;
        if(run===r)run=null;
        mediaBox.replaceChildren();linkBox.replaceChildren();externalBox.replaceChildren();transport.hidden=true;jumpBar.hidden=true;
        try{const reply=await this.media('close',{session:r.result.session,...(n!=null&&r.sync&&n!==r.lastSaved?{position:n}:{})});
          if(Number.isFinite(reply.position))remember(reply.position);
          if(reply.sync_message&&alive())syncState.textContent=reply.sync_message;
          return true;
        }catch(e){if(alive())state.textContent=this.t('Stream-Ende nicht bestätigt; Server räumt inaktive Sitzungen auf.');return false}
      })();
      return r.closePromise;
    };
    const liveProgress=()=>{
      if(isLive&&row.start&&row.end)pos.textContent=this.t('Live-TV · ')+this.date(row.start,true)+' – '+this.date(row.end,true);
    };
    const seekDestination=(r,delta)=>{
      const v=video(r);
      if(isLive||!r||r.destination!=='browser'||!r.positionReady||r.jumpPending||!v||v.seeking||v.readyState<2||!Number.isFinite(v.currentTime)||!v.seekable?.length)return null;
      const here=v.currentTime,desired=Math.max(0,here+delta),bounds=[];
      for(let i=0;i<v.seekable.length;i++){
        const low=Math.max(0,v.seekable.start(i)),high=Math.min(v.seekable.end(i),Number.isFinite(v.duration)?v.duration:Infinity);
        if(Number.isFinite(low)&&Number.isFinite(high)&&high>=low)bounds.push([low,high]);
      }
      let candidate=null;
      for(const [low,high] of bounds){
        const point=Math.max(low,Math.min(high,desired));
        if((delta>0&&point<=here+.1)||(delta<0&&point>=here-.1))continue;
        if(candidate==null||Math.abs(point-desired)<Math.abs(candidate-desired))candidate=point;
      }
      return candidate;
    };
    const jumps=[[-60,'−1 min'],[-10,'−10 s'],[30,'+30 s'],[300,'+5 min'],[480,'+8 min']].map(([delta,label])=>{
      const btn=this.button(label,()=>{
        const r=run,to=seekDestination(r,delta);if(to==null)return;
        const v=video(r),from=v.currentTime;r.jumpPending=true;
        try{v.currentTime=to;state.textContent=Math.abs(to-from-delta)>.5?this.t('Sprung begrenzt auf ')+this.timeLabel(to):this.t('Sprung zu ')+this.timeLabel(to)}
        catch(e){r.jumpPending=false;state.textContent=this.t('Sprung aktuell nicht möglich.')}
        updateTransport(r);
      },true);btn.setAttribute('aria-label',(delta<0?this.t('Zurück '):this.t('Vor '))+label.slice(1));return {delta,btn};
    });
    const stopButton=this.button(this.t('■ Stopp'),async()=>{
      if(!alive()||pending||!run||run.disposing)return;
      pending=true;stopButton.disabled=true;
      try{
        const ended=await dispose(run,true);
        if(!alive())return;
        actions.hidden=false;controls.hidden=false;resumeLabel.hidden=!syncable;manualDetails.hidden=!syncable;
        close.title=this.t('Schließen');close.setAttribute('aria-label',isLive?this.t('Live-Wiedergabe beenden'):this.t('Wiedergabe schließen'));
        manualBaseline=null;updateManual();
        if(ended)state.textContent=this.t('Wiedergabe beendet.');
        pos.textContent='';
        if(syncable&&manualDetails.open)await loadManual();
      }finally{pending=false;stopButton.disabled=false}
    });stopButton.className='play-stop';stopButton.setAttribute('aria-label',this.t('Wiedergabe stoppen'));
    jumpBar.append(...jumps.map(j=>j.btn));transport.append(jumpBar,stopButton);
    const updateTransport=r=>{
      if(!r||r.disposing)return;
      transport.hidden=false;jumpBar.hidden=isLive||r.destination!=='browser';
      stopButton.textContent=r.destination==='player'?this.t('■ Stream freigeben'):this.t('■ Stopp');
      stopButton.setAttribute('aria-label',r.destination==='player'?this.t('Streamsitzung schließen'):this.t('Wiedergabe stoppen'));
      for(const {delta,btn} of jumps)btn.disabled=jumpBar.hidden||seekDestination(r,delta)==null;
    };
    const update=r=>{
      if(!alive()||r.disposing||run!==r)return;
      const v=video(r);
      if(v&&v!==r.boundVideo){
        r.boundVideo=v;
        v.defaultPlaybackRate=1;v.playbackRate=1;
        v.addEventListener('ratechange',()=>{if(v.playbackRate!==1)v.playbackRate=1});
        v.addEventListener('pause',()=>{if(!r.disposing)persist(r,true)});
        v.addEventListener('waiting',()=>{if(alive()&&r.started&&!r.disposing)state.textContent=this.t('Wiedergabe puffert …')});
        v.addEventListener('seeked',()=>{r.jumpPending=false;if(!r.disposing)update(r);if(r.positionReady)persist(r,true)});
        v.addEventListener('playing',()=>{r.started=true;clearTimeout(r.startup);if(alive())state.textContent=r.mode==='native'?this.t('Nativ · Originalqualität'):this.t('Transcodiert · ')+r.height+'p · 1×'});
        v.addEventListener('error',()=>{if(alive())state.textContent=this.t('In-App-Wiedergabe fehlgeschlagen. Schließen und VLC versuchen.')});
      }
      if(v&&v.readyState>=2){
        if(!v.paused&&!v.seeking&&v.currentTime>0){r.started=true;clearTimeout(r.startup)}
        if(!r.timelineChecked&&v.seekable?.length){
          r.timelineChecked=true;
          // A sliding HLS window can start at an unrelated offset. Do not store
          // an apparently absolute resume point unless its origin is plausible.
          if(syncable&&v.seekable.start(0)>5&&!r.seekRequested){
            r.sync=false;syncState.textContent=this.t('Zeitachse beginnt nicht am Aufnahmeanfang; Positionssync aus.')
          }
        }
        if(r.seekTarget!=null&&!r.positionReady){
          if(!v.seeking&&Math.abs(v.currentTime-r.seekTarget)<=3&&r.seekRequested){r.positionReady=true;r.seekTarget=null}
          else if(!r.seekRequested&&!r.started&&v.seekable?.length&&v.seekable.start(0)<=r.seekTarget&&v.seekable.end(v.seekable.length-1)>=r.seekTarget){
            try{v.currentTime=r.seekTarget;r.seekRequested=true}catch(e){}
          }
          if(!r.positionReady&&(r.started||Date.now()-r.openedAt>20000)){
            r.sync=false;r.positionReady=true;r.seekTarget=null;
            syncState.textContent=this.t('Fortsetzen nicht bestätigt; bisherige Position bleibt erhalten.');
          }
        }
        if(r.bufferingStart&&r.positionReady&&!v.seeking){
          const ahead=this.bufferedAhead(v);
          const remaining=Number.isFinite(v.duration)?Math.max(0,v.duration-v.currentTime):Infinity;
          const goal=Math.min(r.bufferGoal||10,remaining);
          // The server's live window may be shorter than our preferred buffer.
          // Start with what is available after a bounded wait, never at >1×.
          if(!v.paused||ahead>=goal-0.1||(ahead>0.5&&Date.now()-r.openedAt>15000)){
            r.bufferingStart=false;
            if(v.paused)try{Promise.resolve(v.play()).catch(()=>{if(alive()&&run===r)state.textContent=this.t('Puffer bereit · Play im Videoplayer drücken.')})}catch(e){}
          }else if(!r.started)state.textContent=this.t('Puffer wird aufgebaut · ')+Math.floor(ahead)+' s';
        }
        if(!isLive&&Number.isFinite(v.currentTime)){
          pos.textContent=this.t('Abspielposition: ')+this.timeLabel(v.currentTime)+(Number.isFinite(v.duration)?' / '+this.timeLabel(v.duration):'');
          if(r.positionReady&&r.started)persist(r);
        }else liveProgress();
      }else if(r.destination==='player'&&player&&r.mode==='native'){
        const entity=this._hass?.states?.[player],a=entity?.attributes;
        if(a&&a.media_content_id===r.result.url&&Number.isFinite(a.media_position))pos.textContent=this.t('Player-Position: ')+this.timeLabel(a.media_position);
      }
      updateTransport(r);
    };
    const openMode=async(mode,destination)=>{
      const external=destination==='vlc'||destination==='link';
      const result=await this.media('open',{kind:isLive?'live':'recording',mode,ids:[streamId],height:Number(quality.value),sync:syncable&&destination==='browser',...(external?{external:true}:{})});
      if(!alive()){await this.media('close',{session:result.session}).catch(()=>{});return}
      const desired=destination==='browser'&&syncable&&resume.checked?(result.resume_position??saved):null;
      const r={result,mode,destination,external,height:Number(quality.value),openedAt:Date.now(),sync:destination==='browser'&&!!result.sync_enabled,lastSaved:result.resume_position,lastSaveAt:Date.now(),
        seekTarget:desired>0?desired:null,positionReady:!(desired>0),seekRequested:false,started:false};
      run=r;this.playSession=result.session;actions.hidden=true;controls.hidden=true;castPicker.hidden=true;resumeLabel.hidden=true;
      manualDetails.hidden=!syncable||destination==='browser';manualBaseline=null;updateManual();updateTransport(r);
      if(!manualDetails.hidden&&manualDetails.open)loadManual();
      state.textContent=mode==='transcoded'?this.t('Transcodiert · ')+quality.value+'p':this.t('Nativ · Originalqualität');
      syncState.textContent=r.sync?this.t('Automatische Positionsspeicherung aktiv'):(result.sync_message||'');
      const relay=new URL(result.path,window.location.origin).href;
      const externalURL=result.external_path?new URL(result.external_path,window.location.origin).href:relay;
      const field=this.element('input');field.type='text';field.readOnly=true;field.value=externalURL;
      field.setAttribute('aria-label',this.t('Vollständiger Streamlink'));field.className='stream-url';
      field.addEventListener('focus',()=>field.select?.());
      const copy=this.button(this.t('HA-Streamlink kopieren'),()=>this.copyStreamURL(field,state));
      linkBox.append(this.element('div',this.t('Stream über Home Assistant'),'muted'),field,copy);
      // The upstream URL may trigger a multi-gigabyte browser download.
      // Offer the exact server URL as selectable text, never navigate to it.
      if(result.url&&this.allowed('direct_url')){
        const directField=this.element('input');directField.type='text';directField.readOnly=true;directField.value=result.url;
        directField.className='stream-url';directField.setAttribute('aria-label',this.t('Server-Direktlink'));
        directField.addEventListener('focus',()=>directField.select?.());
        const directCopy=this.button(this.t('Server-Direktlink kopieren'),()=>this.copyStreamURL(directField,state,'direct'));
        linkBox.append(this.element('div',this.t('Direkt zum TV-Mosaic-Server (LAN)'),'muted'),directField,directCopy);
      }
      if(destination==='vlc'||destination==='link'){
        // A real subsequent tap is required for Android/Chrome intent dispatch.
        // Never start an embedded player or a second tuner for VLC.
        const platform=this.vlcPlatform(),launch=mode==='native'&&result.external_path?this.vlcLaunchURL(externalURL,platform):null;
        const playlist=result.playlist_path?new URL(result.playlist_path,window.location.origin).href:null;
        if(launch){
          const a=this.element('a',this.t('▶ In VLC öffnen'),'play-primary vlc-launch');a.href=launch;
          externalBox.append(a);
        }
        if(playlist){
          const m3u=this.element('a',launch?this.t('VLC-Playlist herunterladen'):this.t('▶ VLC-Playlist öffnen'),'play-primary vlc-launch play-native');
          m3u.href=playlist;m3u.download='TV-Mosaic.m3u';externalBox.append(m3u);
        }
        if(!launch)externalBox.append(this.element('div',this.t('Die heruntergeladene M3U-Datei mit VLC öffnen.'),'muted'));
        if(!launch&&!playlist)externalBox.append(this.element('div',this.t('Weitere Optionen öffnen und Streamlink in VLC verwenden.'),'muted'));
        close.title=this.t('Schließen – VLC läuft weiter');close.setAttribute('aria-label',this.t('Schließen – VLC läuft weiter'));
        state.textContent=this.t('VLC läuft unabhängig von dieser Ansicht weiter. Stopp hier oder unter Externe Streams; ohne Datenfluss läuft der Link automatisch ab.');
      }else if(destination==='player'&&player){
        await this._hass.callService('media_player','play_media',{entity_id:player,media_content_id:result.url,media_content_type:'video'});
        state.textContent=this.t('Wiedergabe an Player gesendet.')+(isLive?this.t(' Dialog während des Live-Streams offen lassen.'):'');
      }else{
        // HA's camera component enables 2× live catch-up and low-latency
        // HLS. Use a dedicated local HLS instance for continuous TV playback.
        const v=this.element('video');v.controls=true;v.playsInline=true;v.preload='auto';
        v.autoplay=false;r.mediaElement=v;r.bufferingStart=true;r.bufferGoal=10;
        mediaBox.append(v);update(r);
        v.addEventListener('progress',()=>update(r));v.addEventListener('canplay',()=>update(r));
        let Hls;
        try{Hls=await this.hlsLibrary()}catch(e){}
        if(!alive()||run!==r)return;
        if(Hls?.isSupported()){
          const hls=new Hls({
            lowLatencyMode:false,maxLiveSyncPlaybackRate:1,
            liveSyncDurationCount:5,liveMaxLatencyDurationCount:Infinity,liveSyncMode:'buffered',
            initialLiveManifestSize:1,maxBufferLength:45,maxMaxBufferLength:90,
            backBufferLength:45,maxBufferSize:40*1000*1000,
            enableWorker:true,startOnSegmentBoundary:true
          });
          r.engine=hls;
          hls.on(Hls.Events.LEVEL_LOADED,(_event,data)=>{
            const details=data?.details;
            // Do not demand more than the server's advertised live window.
            if(details?.live&&Number.isFinite(details.totalduration))r.bufferGoal=Math.min(10,Math.max(1,details.totalduration-details.targetduration));
          });
          hls.on(Hls.Events.FRAG_BUFFERED,()=>update(r));
          hls.on(Hls.Events.ERROR,(_event,data)=>{
            if(!alive()||run!==r||!data?.fatal)return;
            // Avoid restart loops which can replay earlier parts of a recording.
            r.bufferingStart=false;
            state.textContent=this.t('HLS-Stream unterbrochen. Wiedergabe neu starten oder VLC öffnen.');
            hls.stopLoad();
          });
          hls.loadSource(relay);hls.attachMedia(v);
        }else if(v.canPlayType?.('application/vnd.apple.mpegurl')){
          // Safari/iOS can play HLS directly. It still uses the rate guard.
          v.src=relay;
        }else{
          throw new Error(this.t('HLS wird von diesem Browser nicht unterstützt. Bitte VLC verwenden.'));
        }
      }
      if(!alive()||run!==r)return;
      let lastKeepalive=Date.now();
      r.tick=setInterval(()=>{update(r);if(!r.external&&Date.now()-lastKeepalive>=30000){lastKeepalive=Date.now();this.media('keepalive',{session:result.session}).catch(()=>{if(alive())state.textContent=this.t('Streamsitzung nicht mehr erreichbar.')})}},1000);
      update(r);
    };
    const fail=async e=>{
      if(run)await dispose(run,false);
      if(!alive())return;
      state.textContent=this.t('Wiedergabe konnte nicht gestartet werden: ')+this.t(e.message||e);
      actions.hidden=false;controls.hidden=false;resumeLabel.hidden=!syncable;manualDetails.hidden=!syncable;
    };
    const start=async(mode,destination)=>{
      if(pending||manualBusy||run||!alive())return;
      pending=true;state.textContent=this.t('Stream wird angefordert …');
      try{await openMode(mode,destination)}
      catch(e){await fail(e)}
      finally{pending=false}
    };
    const transcoded=this.button(this.t('▶ Transcodiert / In App'),()=>start('transcoded','browser'));
    transcoded.className='play-primary';
    if(player&&this._hass?.states?.[player])controls.append(this.button(this.t('An Kodi / Player senden'),()=>start('native','player')));
    const appChoice=this.element('div',undefined,'play-choice'),appHint=this.element('div',this.t('Direkt in Home Assistant · 480p'),'muted');appChoice.append(transcoded,appHint);
    quality.addEventListener('change',()=>appHint.textContent=this.t('Direkt in Home Assistant · ')+quality.value+'p');
    const castButton=this.button(this.t('▣ Auf Fernseher'),async()=>{
      if(pending||run||!alive())return;
      pending=true;castPicker.hidden=false;castTarget.replaceChildren();castPlayers=[];castReplace.checked=false;updateCastSelection();
      try{
        await loadCastPlayers();
        state.textContent=castPlayers.length?this.t('Fernseher auswählen.'):this.t('Keine Google-Cast-Geräte gefunden. Google Cast in HA einrichten.');
      }catch(e){state.textContent=this.t('Google Cast nicht verfügbar: ')+this.t(e.message||e)}
      finally{pending=false;updateCastSelection()}
    });castButton.className='play-primary play-native';
    const castGo=this.button('Start',async()=>{
      if(pending||run||!castTarget.value||!alive())return;
      const selected=castPlayers.find(p=>p.entity_id===castTarget.value);
      if(!selected||(selected.busy&&!castReplace.checked))return;
      const replace=!!(selected.busy&&castReplace.checked);
      pending=true;updateCastSelection();state.textContent=replace?this.t('Fernseher wird übernommen …'):this.t('TV-Wiedergabe wird gestartet …');
      try{
        await this.media('cast_start',{kind:isLive?'live':'recording',ids:[streamId],player:selected.entity_id,title:String(row.title||'TV Mosaic').slice(0,256),height:Number(quality.value),resume:resume.checked,replace});
        if(alive()){showRemoteAfter=true;dialog.close()}
      }catch(e){if(alive()){
        state.textContent=this.t('Fernseher: ')+this.t(e.message||e);
        // A receiver may have become busy after selection. Reload its status;
        // the user must explicitly confirm again. Never retry a LOAD silently.
        castReplace.checked=false;
        try{await loadCastPlayers(selected.entity_id)}catch(_){castPlayers=[];castTarget.replaceChildren()}
      }}
      finally{pending=false;updateCastSelection()}
    },true);
    const updateCastSelection=()=>{
      const selected=castPlayers.find(p=>p.entity_id===castTarget.value),busy=!!selected?.busy;
      castConfirm.hidden=!busy;castReplace.disabled=pending;
      castGo.disabled=pending||!selected||(busy&&!castReplace.checked);
      castGo.textContent=busy?this.t('Übernehmen & starten'):'Start';castTarget.disabled=pending;
    };
    const loadCastPlayers=async(preferred)=>{
      const reply=await this.media('cast_list');
      castPlayers=(reply.players||[]).filter(p=>!['unavailable','unknown'].includes(p.state));
      castTarget.replaceChildren();castReplace.checked=false;
      for(const p of castPlayers){const option=this.element('option',p.name+(p.busy?' (belegt)':''));option.value=p.entity_id;castTarget.append(option)}
      castTarget.value=castPlayers.find(p=>p.entity_id===preferred)?.entity_id||castPlayers.find(p=>!p.busy)?.entity_id||castPlayers[0]?.entity_id||'';
    };
    castTarget.addEventListener('change',()=>{castReplace.checked=false;updateCastSelection()});
    castReplace.addEventListener('change',updateCastSelection);
    castPicker.append(castTarget,castConfirm,castGo);
    const castChoice=this.element('div',undefined,'play-choice');castChoice.append(castButton,this.element('div','Google Cast · HLS','muted'));
    const vlc=this.button('▶ VLC',()=>start('native','vlc'));vlc.className='play-primary play-native';
    const vlcChoice=this.element('div',undefined,'play-choice');vlcChoice.append(vlc,this.element('div',this.t('Extern · Originalqualität'),'muted'));
    actions.append(appChoice,vlcChoice,castChoice);
    advanced.append(controls,notice,linkBox,diagBox);
    dialog.append(actions,resumeLabel,castPicker,state,mediaBox,transport,externalBox,positionRow,manualDetails,advanced);
    this.shadowRoot.append(dialog);
    dialog.addEventListener('close',()=>{
      closed=true;this.playerDialog=null;
      const done=this.releasePlayback();dialog.remove();
      done.then(()=>{this.infoOpen=false;if(showRemoteAfter&&this.isConnected)this.showCastControls();else if(this.error&&this.isConnected)this.render()});
    },{once:true});
    this.showDialog(dialog,transcoded);
  }
  showExternalControls(){
    if(this.infoOpen||this.busy||!this.allowed('play'))return;
    this.infoOpen=true;
    const dialog=this.element('dialog',undefined,'player-dialog'),head=this.element('div',undefined,'info-heading'),content=this.element('div');
    const close=this.button('×',()=>dialog.close());close.className='info-close';close.setAttribute('aria-label',this.t('Externe Streams schließen'));
    head.append(this.element('h3',this.t('Externe Streams')),close);
    const status=this.element('div',undefined,'player-status');let closed=false,loading=false;
    const refresh=async()=>{
      if(closed||loading)return;loading=true;
      try{
        const reply=await this.media('external_list');if(closed)return;
        content.replaceChildren();const sessions=reply.sessions||[];
        if(!sessions.length)content.append(this.element('p',this.t('Keine eigene externe Streamsitzung aktiv.'),'muted'));
        for(const row of sessions){
          const box=this.element('div',undefined,'cast-control-box');
          const stop=this.button(this.t('■ Stopp'),async()=>{
            stop.disabled=true;
            try{await this.media('close',{session:row.session});status.textContent=this.t('Stream beendet.')}
            catch(e){status.textContent=this.t('Stopp nicht bestätigt: ')+this.t(e.message||e)}
            if(!closed)refresh();
          },false,true);
          box.append(this.element('strong',row.title||'TV Mosaic'),this.element('p',row.readers?this.t('Verbindung aktiv'):this.t('Kein aktiver Abruf · läuft automatisch ab'),'muted'),stop);content.append(box);
        }
      }catch(e){if(!closed)status.textContent=this.t('Streams nicht verfügbar: ')+this.t(e.message||e)}
      finally{loading=false}
    };
    dialog.append(head,status,content,this.button(this.t('Aktualisieren'),refresh));
    this.shadowRoot.append(dialog);this.playerDialog=dialog;
    dialog.addEventListener('close',()=>{closed=true;this.infoOpen=false;this.playerDialog=null;dialog.remove()},{once:true});
    this.showDialog(dialog,close);refresh();
  }
  showCastControls(){
    if(this.infoOpen||this.busy||!this.allowed('play'))return;
    this.infoOpen=true;
    const dialog=this.element('dialog',undefined,'player-dialog'),heading=this.element('div',undefined,'info-heading');
    const close=this.button('×',()=>dialog.close());close.className='info-close';close.setAttribute('aria-label',this.t('TV-Steuerung schließen'));
    heading.append(this.element('h3',this.t('TV-Wiedergabe')),close);
    const content=this.element('div'),status=this.element('div',undefined,'player-status');dialog.append(heading,status,content);
    let stopped=false,loading=false,timer,commandPending=false,editing=false;
    const control=async(session,command,value)=>{
      if(commandPending||stopped)return;
      commandPending=true;
      try{await this.media('cast_control',{session,command,...(value!=null?{value}:{})});status.textContent=''}
      catch(e){status.textContent=this.t('TV-Steuerung: ')+this.t(e.message||e)}
      finally{commandPending=false;refresh()}
    };
    const refresh=async()=>{
      if(stopped||loading||commandPending||editing)return;
      loading=true;
      try{
        const reply=await this.media('cast_list');if(stopped)return;
        content.replaceChildren();
        const sessions=reply.sessions||[];
        if(!sessions.length){content.append(this.element('p',this.t('Keine eigene TV-Mosaic-Wiedergabe aktiv.'),'muted'));return}
        for(const c of sessions){
          const box=this.element('div',undefined,'cast-control-box'),name=(reply.players||[]).find(p=>p.entity_id===c.entity_id)?.name||c.entity_id;
          box.append(this.element('strong',c.title),this.element('div',name+' · '+({playing:this.t('Wiedergabe'),paused:this.t('Pausiert'),buffering:this.t('Puffert'),loading:this.t('Wird gestartet')}[c.state]||c.state),'muted'));
          if(c.kind==='recording'&&Number.isFinite(c.position)){
            const progress=this.element(c.can_seek&&c.duration>0?'input':'progress');
            progress.max=c.duration>0?c.duration:Math.max(c.position,1);progress.value=c.position;
            if(c.can_seek&&c.duration>0){
              progress.type='range';progress.min=0;progress.step=1;progress.setAttribute('aria-label',this.t('TV-Abspielposition'));
              progress.addEventListener('focus',()=>editing=true);progress.addEventListener('blur',()=>editing=false);
              progress.addEventListener('change',()=>{editing=false;control(c.session,'seek',Number(progress.value))});
            }
            box.append(progress,this.element('div',this.timeLabel(c.position)+' / '+this.timeLabel(c.duration),'muted'));
          }
          const bar=this.element('div',undefined,'toolbar');
          if(c.can_seek&&Number.isFinite(c.position)){
            bar.append(this.button('−30 s',()=>control(c.session,'seek',Math.max(0,c.position-30))));
          }
          if(c.can_pause)bar.append(this.button(c.state==='paused'?this.t('▶ Fortsetzen'):this.t('Ⅱ Pause'),()=>control(c.session,c.state==='paused'?'play':'pause')));
          if(c.can_seek&&Number.isFinite(c.position)){
            bar.append(this.button('+30 s',()=>control(c.session,'seek',Math.min(c.duration||86400,c.position+30))));
          }
          bar.append(this.button(this.t('■ TV-Wiedergabe stoppen'),()=>control(c.session,'stop')));
          box.append(bar);
          if(c.can_volume&&Number.isFinite(c.volume)){
            const volume=this.element('div',undefined,'toolbar');
            volume.append(this.button('−',()=>control(c.session,'volume',Math.max(0,c.volume-.05))),this.element('span',this.t('Lautstärke ')+Math.round(c.volume*100)+'%'),this.button('+',()=>control(c.session,'volume',Math.min(1,c.volume+.05))));box.append(volume);
          }
          if(c.kind==='recording')box.append(this.element('div',c.sync_message||(c.sync_enabled?this.t('Positionssync aktiv')+(c.saved_position!=null?' · '+this.timeLabel(c.saved_position):''):this.t('Kein Positionssync')),'muted'));
          content.append(box);
        }
      }catch(e){if(!stopped)status.textContent=this.t('TV-Status nicht verfügbar: ')+this.t(e.message||e)}
      finally{loading=false}
    };
    this.shadowRoot.append(dialog);this.castDialog=dialog;
    dialog.addEventListener('close',()=>{stopped=true;clearInterval(timer);this.castDialog=null;this.infoOpen=false;dialog.remove()},{once:true});
    this.showDialog(dialog,close);refresh();timer=setInterval(refresh,3000);
  }
  rowButton(label, callback, disabled=false, danger=false) {
    const b=this.button(label,callback,disabled,danger);
    b.className=danger?'row-action danger':'row-info';
    return b;
  }
  showRecord(row, preferSeries=false, infoContext=null){
    if((this.infoOpen&&!infoContext)||this.busy||!this.canRecord(row))return;
    this.markRow(row);this.infoOpen=true;
    const dialog=this.element('dialog',undefined,'record-dialog');
    const heading=this.element('div',undefined,'info-heading'),topClose=this.button('×',()=>dialog.close());
    topClose.className='info-close';topClose.setAttribute('aria-label',this.t('Aufnahmedialog schließen'));
    const running=row.start<=Date.now()/1000;
    heading.append(this.element('h3',running?this.t('Aufnahme jetzt starten'):this.t('Aufnahme planen')),topClose);
    dialog.append(heading,this.element('strong',row.title),this.element('p',row.channel+' · '+this.date(row.start)+' – '+this.date(row.end,true),'muted'));
    if(running)dialog.append(this.element('p',this.t('Die Sendung läuft bereits. Die Aufnahme beginnt, sobald TV Mosaic einen Tuner bereitstellt; vergangene Minuten sind nicht nachholbar.'),'notice'));
    const numberField=(label,value)=>{
      const box=this.element('label',label+' (min) '),input=this.element('input');
      input.type='number';input.min=0;input.max=120;input.step=1;input.value=String(value);
      input.setAttribute('aria-label',label+this.t(' in Minuten'));this.isolateTextInput(input);box.append(input);dialog.append(box);return input;
    };
    const before=numberField(this.t('Vorlauf'),3),after=numberField(this.t('Nachlauf'),5);
    const seriesLabel=this.element('label'),series=this.element('input');
    series.type='checkbox';series.checked=!!preferSeries&&row.series_capable&&this.allowed('series_manage');series.disabled=!row.series_capable||!this.allowed('series_manage');
    seriesLabel.append(series,this.element('span',this.t('Serienaufnahme (alle passenden Folgen dieses Senders)')));
    const newLabel=this.element('label'),newOnly=this.element('input');newOnly.type='checkbox';
    newLabel.append(newOnly,this.element('span',this.t('Nur neue Folgen')));newLabel.hidden=!series.checked;
    if(row.series_capable&&this.allowed('series_manage')){
      dialog.append(seriesLabel,newLabel);
      series.addEventListener('change',()=>{newLabel.hidden=!series.checked;submit.textContent=series.checked?this.t('Serie aufnehmen'):running?this.t('Jetzt aufnehmen'):this.t('Aufnahme planen')});
    }
    const message=this.element('p','','error'),actions=this.element('div',undefined,'toolbar');
    let pending=false;
    const cancel=this.button(this.t('Abbrechen'),()=>dialog.close());
    const submit=this.button(series.checked?this.t('Serie aufnehmen'):running?this.t('Jetzt aufnehmen'):this.t('Aufnahme planen'),async()=>{
      if(pending)return;
      const valid=input=>String(input.value).trim()!==''&&Number.isInteger(Number(input.value))&&Number(input.value)>=0&&Number(input.value)<=120;
      if(!valid(before)||!valid(after)){message.textContent=this.t('Bitte ganze Minuten zwischen 0 und 120 eingeben.');return}
      pending=true;submit.disabled=true;cancel.disabled=true;topClose.disabled=true;before.disabled=true;after.disabled=true;series.disabled=true;newOnly.disabled=true;
      message.textContent=this.t('TV Mosaic wird angefragt …');
      try{
        await this.guide('record',{channel_id:row.channel_id,program_id:row.program_id,start:row.start,title:row.title,
          series:!!series.checked,new_only:!!series.checked&&!!newOnly.checked,before:Number(before.value),after:Number(after.value)});
        this.message=series.checked?this.t('Serienaufnahme vom Server bestätigt.'):this.t('Aufnahmeanforderung vom Server bestätigt. Laufende/geplante Aufnahmen prüfen.');
        this.error=false;this.refreshError=false;this.beforeRefreshError=null;this.onMutation?.();
        if(infoContext){
          message.textContent=this.t('Aufnahmeanforderung bestätigt. EPG wird aktualisiert …');
          try{await infoContext.onSuccess()}catch(e){this.message=this.t('Aufnahme bestätigt, EPG-Aktualisierung fehlgeschlagen: ')+this.t(e.message||e);this.error=true}
          pending=false;dialog.close();
        }else{pending=false;this.infoOpen=false;dialog.close();await this.load(true)}
      }catch(e){
        pending=false;message.textContent=this.t('Aufnahme nicht bestätigt: ')+this.t(e.message||e)+this.t('. Bitte Aufnahmeliste prüfen, nicht automatisch erneut ausführen.');
        cancel.disabled=false;topClose.disabled=false;cancel.textContent=this.t('Schließen');
      }
    });
    submit.className='play-primary';actions.append(cancel,submit);dialog.append(message,actions);
    this.dismissOnBackdrop(dialog,()=>!pending);
    dialog.addEventListener('cancel',e=>{if(pending)e.preventDefault()});
    dialog.addEventListener('close',()=>{if(!infoContext)this.infoOpen=false;dialog.remove()},{once:true});
    this.shadowRoot.append(dialog);this.showDialog(dialog,cancel);
  }
  async changeSeries(row){
    if(this.busy||this.infoOpen||!this.allowed('series_manage')||typeof row.active!=='boolean')return;
    this.markRow(row);this.busy=true;this.message='';this.error=false;this.refreshError=false;this.beforeRefreshError=null;this.render();
    let refresh=false;
    const expected_active=row.active,verb=row.active?this.t('Serienregel deaktivieren'):this.t('Serienregel aktivieren');
    const note=row.active?this.t('Künftige Aufnahmetermine dieser Regel werden deaktiviert. Gespeicherte Aufnahmen werden nicht gelöscht. Laufende Aufnahmen bitte separat prüfen.'):this.t('Die Regel wird wieder aktiviert und kann weitere Aufnahmen planen.');
    try{
      const prepared=await this.guide('series_prepare',{schedule_id:row.id,expected_active});
      if((await this.ask(this.t('Bestätigung 1 von 2: ')+verb,prepared.rows,this.t('Weiter'),null,note))!==1)return;
      const confirmed=await this.guide('series_confirm',{token:prepared.token,expected_active});
      if(![0,2].includes(confirmed.confirmation_slot))throw new Error(this.t('Bestätigungsposition fehlt.'));
      const slot=await this.ask(this.t('Bestätigung 2 von 2: ')+verb,prepared.rows,row.active?this.t('Deaktivieren'):this.t('Aktivieren'),confirmed.confirmation_slot,note);
      if(slot===null)return;
      const reply=await this.guide('series_execute',{token:confirmed.token,confirmation_slot:slot,expected_active});
      this.message=reply.observed?(row.active?this.t('Serienregel deaktiviert.'):this.t('Serienregel aktiviert.')):this.t('API-Anfrage bestätigt, neuer Serienstatus noch nicht beobachtet. Liste prüfen.');
      refresh=true;
    }catch(e){this.error=true;this.message=this.t('Serienregel nicht bestätigt: ')+this.t(e.message||e)+this.t('. Bitte Liste prüfen.');refresh=true}
    finally{this.busy=false;this.render();if(refresh){this.onMutation?.();await this.load(true)}}
  }
  async ask(title, rows, label, finalSlot = null, note = null) {
    const dialog=this.element('dialog'); const heading=this.element('h3',title);
    const list=this.element('ul',undefined,'preview');
    rows.forEach(r=>list.append(this.element('li',(r.start?this.date(r.start)+' · ':'')+(r.channel||'')+' · '+r.title+(r.episode_title?' – '+r.episode_title:''))));
    dialog.append(heading,list);
    const isFinal=finalSlot!==null;
    if(isFinal && finalSlot!==0 && finalSlot!==2) throw new Error(this.t('Ungültige Bestätigungsposition'));
    // Identical three-column button grid in both steps. The first affirmative
    // button is always in the middle; the final one must be left or right.
    dialog.append(this.element('p',note||(isFinal?
      this.t('Experimentelle Software: Diese Aktion kann nicht rückgängig gemacht werden. Nur auf eigenes Risiko verwenden.'):
      this.t('Bitte die ausgewählten Termine oder Aufnahmen prüfen.')),'notice'));
    const actions=this.element('div',undefined,'confirm-actions');
    const activeSlot=isFinal?finalSlot:1;
    let safeButton;
    for(let slot=0;slot<3;slot++){
      let button;
      if(slot===activeSlot){
        button=this.button(label,()=>dialog.close('ok'),false,isFinal);
      } else {
        button=this.button(safeButton?this.t('Zurück'):this.t('Abbrechen'),()=>dialog.close('cancel'));
        if(!safeButton) safeButton=button;
      }
      actions.append(button);
    }
    dialog.append(actions); this.shadowRoot.append(dialog);this.dismissOnBackdrop(dialog);
    return new Promise(resolve=>{
      dialog.addEventListener('close',()=>{const result=dialog.returnValue==='ok'?activeSlot:null;dialog.remove();resolve(result)},{once:true});
      this.showDialog(dialog,safeButton);
    });
  }
  async perform(operation, ids, expectedRow=null) {
    if (this.busy || !this.allowed(operation) || !ids.length || ids.length>100) return;
    this.busy=true; this.message=''; this.error=false;this.refreshError=false;this.beforeRefreshError=null; this.render();
    const verb={cancel:this.t('Aufnahmetermine stornieren'),delete:this.t('Aufnahmen unwiderruflich löschen'),stop:this.t('Laufende Aufnahme abbrechen')}[operation];
    let completed=false;
    try {
      const prepared=await this.call('prepare',operation,{ids});
      if(expectedRow&&(!Array.isArray(prepared.rows)||prepared.rows.length!==1||!['id','channel','title','start'].every(k=>prepared.rows[0][k]===expectedRow[k])))throw new Error(this.t('Aufnahme nicht mehr eindeutig zugeordnet. Bitte aktualisieren.'));
      if ((await this.ask(this.t('Bestätigung 1 von 2: ')+verb,prepared.rows,this.t('Weiter')))!==1) return;
      const confirmed=await this.call('confirm',operation,{token:prepared.token});
      const label={delete:this.t('Löschen'),stop:this.t('Stoppen'),cancel:this.t('Stornieren')}[operation];
      if (confirmed.confirmation_slot!==0 && confirmed.confirmation_slot!==2) throw new Error(this.t('Bestätigungsposition fehlt; bitte Dashboard-Ressource und Integration aktualisieren.'));
      const slot=await this.ask(this.t('Bestätigung 2 von 2: ')+verb,prepared.rows,label,confirmed.confirmation_slot);
      if (slot===null) return;
      const reply=await this.call('execute',operation,{token:confirmed.token,confirmation_slot:slot});
      const succeeded=reply.results.filter(r=>r.ok), failed=reply.results.filter(r=>!r.ok);
      for(const row of succeeded) this.selected.delete(this.unified?({cancel:'planned',delete:'archive',stop:'active'}[operation]+':'+row.id):row.id);
      const absent=succeeded.filter(r=>r.outcome==='not_listed');
      const acknowledged=succeeded.length-absent.length;
      this.message=acknowledged+this.t(' erfolgreich vom Server bestätigt')+
        (absent.length?' · '+absent.length+this.t(' nicht mehr als geplant gemeldet (erneut geprüft)'):'')+
        (failed.length?' · '+failed.length+this.t(' nicht bestätigt: ')+failed.map(r=>r.title+' ('+this.t(r.error)+')').join('; '):'');
      this.error=failed.length>0;
      completed=true;
    } catch(e) { this.error=true; this.message=this.t('Aktion nicht vollständig bestätigt: ')+this.t(e.message||e)+this.t('. Bitte Liste prüfen; nicht automatisch erneut ausführen.'); completed=true; }
    finally { this.busy=false; this.render(); if(completed){this.onMutation?.();await this.load(true)} }
  }
  appendRowActions(action,r){
      if(this.series){
        action.append(this.rowButton('ⓘ Info',()=>this.showSeriesInfo(r),this.busy));
        if(this.allowed('series_manage')&&typeof r.active==='boolean')action.append(this.rowButton(r.active?this.t('Deaktivieren'):this.t('Aktivieren'),()=>this.changeSeries(r),this.busy,r.active));
        return;
      }
      action.append(this.rowButton('ⓘ Info',()=>this.showInfo(r),this.busy));
      const kind=this.kindOf(r);
      if(kind==='epg'){
        if(this.canPlay(r))action.append(this.rowButton('▶ Live',()=>this.showPlayback(r),this.busy));
        if(this.allowed('record'))action.append(this.rowButton('● Record',()=>this.showRecord(r),this.busy||!this.canRecord(r),true));
        if(r.series_capable&&this.allowed('series_manage'))action.append(this.rowButton(this.t('Serie'),()=>this.showRecord(r,true),this.busy||!this.canRecord(r),true));
        return;
      }
      if(kind==='live'&&this.allowed('play'))action.append(this.rowButton('▶ Live',()=>this.showPlayback(r),this.busy||r.locked));
      else if(kind!=='live'&&kind!=='planned'&&this.allowed('play')&&r.has_playback&&[0,2,3].includes(r.state))action.append(this.rowButton('▶ Play',()=>this.showPlayback(r),this.busy));
      if(kind==='live'){if(r.program_id&&this.allowed('record'))action.append(this.rowButton('● Record',()=>this.showRecord(r),this.busy||!this.canRecord(r),true));}
      else if(kind==='active'&&this.allowed('stop')) action.append(this.rowButton(this.t('Stoppen'),()=>{this.markRow(r);this.perform('stop',[r.id])},this.busy||r.state!==0,true));
      else if(kind==='planned'&&r.schedule_only){ /* No recording ID: do not send a timer cancellation. */ }
      else if(kind==='planned'&&this.allowed('cancel')) action.append(this.rowButton(this.t('Abbrechen'),()=>{this.markRow(r);this.perform('cancel',[r.id])},this.busy||!this.isSelectable(r),true));
      else if(kind==='archive'&&this.allowed('delete')) action.append(this.rowButton(this.t('Löschen'),()=>{this.markRow(r);this.perform('delete',[r.id])},this.busy||!this.isSelectable(r),true));
  }
  mobileSortControl(){
    const group=this.element('div',undefined,'mobile-sort');
    const select=this.element('select');select.setAttribute('aria-label',this.t('Sortieren nach'));select.disabled=this.busy;
    for(const [key,label] of this.columns()){
      const option=this.element('option',this.t('Sortieren: ')+label);option.value=key;select.append(option);
    }
    select.value=this.sortKey;
    select.addEventListener('change',()=>{if(select.value!==this.sortKey)this.sortBy(select.value)});
    const direction=this.button(this.direction===1?'↑':'↓',()=>this.sortBy(this.sortKey),this.busy);
    direction.title=this.direction===1?this.t('Aufsteigend – absteigend sortieren'):this.t('Absteigend – aufsteigend sortieren');
    direction.setAttribute('aria-label',direction.title);
    group.append(select,direction);return group;
  }
  mobileDate(ts,timeOnly=false){
    if(ts==null||!Number.isFinite(ts))return '';
    const options=timeOnly?{hour:'2-digit',minute:'2-digit'}:{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'};
    if(this._hass?.config?.time_zone)options.timeZone=this._hass.config.time_zone;
    if(!timeOnly){
      const f=new Intl.DateTimeFormat(this.locale,{year:'numeric',...(options.timeZone?{timeZone:options.timeZone}:{})});
      if(f.format(new Date(ts*1000))!==f.format(new Date()))options.year='2-digit';
    }
    return new Intl.DateTimeFormat(this.locale,options).format(new Date(ts*1000));
  }
  mobileBatch(card,visible,count){
    const tools=this.element('div',undefined,'mobile-batch');tools.append(count);
    if(!this.folderKey)this.archiveNavigation(tools,true);
    if(this.guideMode||this.series||this.active||this.live||!this.batchAllowed){card.append(tools);return}
    const selectMode=this.button(this.mobileSelection?this.t('Auswahl beenden'):this.t('Auswählen'),()=>{
      this.mobileSelection=!this.mobileSelection;if(!this.mobileSelection)this.selected.clear();this.render();
    },this.busy||(!this.mobileSelection&&!visible.some(r=>this.isSelectable(r))));
    selectMode.setAttribute('aria-pressed',String(this.mobileSelection));tools.append(selectMode);
    if(this.mobileSelection){
      const eligible=visible.filter(r=>this.isSelectable(r));
      const all=eligible.length>0&&eligible.every(r=>this.selected.has(this.rowKey(r)));
      tools.append(this.button(all?this.t('Seite abwählen'):this.t('Seite auswählen'),()=>{
        eligible.forEach(r=>all?this.selected.delete(this.rowKey(r)):this.selected.add(this.rowKey(r)));this.render();
      },this.busy||!eligible.length));
      const selected=this.selected.size;
      if(selected){
        tools.append(this.button(this.t('Auswahl leeren (')+selected+')',()=>{this.selected.clear();this.render()},this.busy));
        for(const [kind,operation,label] of [['planned','cancel',this.t('stornieren')],['archive','delete',this.t('löschen')]]){
          const ids=this.selection(kind);
          if(ids.length)tools.append(this.button(ids.length+' '+label,()=>this.perform(operation,this.selection(kind)),this.busy||ids.length>100,true));
        }
      }
      if(selected>100)tools.append(this.element('span',this.t('Maximal 100 Einträge je Vorgang.'),'count'));
    }
    card.append(tools);
  }
  closeMobileMenu(){
    if(!this.mobileOpenMenu)return;
    const {trigger,menu}=this.mobileOpenMenu;menu.hidden=true;trigger.setAttribute('aria-expanded','false');this.mobileOpenMenu=null;
  }
  renderMobileList(card,visible,count){
    this.mobileBatch(card,visible,count);
    const scroll=this.element('div',undefined,'mobile-scroll'), list=this.element('div',undefined,'mobile-list');
    list.setAttribute('role','list');list.setAttribute('aria-label',this.t('TV Mosaic Einträge'));
    for(const [index,r] of visible.entries()){
      if(r.folderKey){
        const item=this.element('div',undefined,'mobile-row mobile-folder');item.setAttribute('role','listitem');this.identifyRow(item,r);
        item.append(this.folderButton(r));list.append(item);continue;
      }
      const kind=this.kindOf(r);
      const colour=this.series?(r.active===true?'archive':'inactive'):this.guideMode?(r.conflict?'error':r.series_cancelled?'inactive':r.scheduled||r.series_recorded?'planned':'epg'):kind==='archive'&&r.state===1?'error':kind==='archive'&&r.state===2?'inactive':kind;
      const item=this.element('div',undefined,'mobile-row kind-'+colour+(this.guideNow(r)?' guide-now':''));
      item.setAttribute('role','listitem');this.identifyRow(item,r);
      const top=this.element('div',undefined,'mobile-row-top');
      const channel=typeof r.channel==='string'?r.channel.trim():'';
      const title=this.folderKey?(r.episode_title||r.title||channel||this.t('Ohne Titel')):(r.title||channel||this.t('Ohne Titel'));
      const spokenTitle=channel&&channel!==title?channel+' – '+title:title;
      const actionSource=this.element('div');
      if(!this.mobileSelection)this.appendRowActions(actionSource,r);
      const buttons=Array.from(actionSource.children);
      const info=buttons.shift();
      const text=info||this.element('div');
      text.className='mobile-row-text'+(info?' mobile-info-button':'')+(channel?' mobile-has-channel':'');
      if(info){info.textContent='';info.setAttribute('aria-label','Info: '+spokenTitle);info.title=this.t('Sendungsinformationen: ')+spokenTitle}
      const titleLine=this.element('div',title,'mobile-title');
      const when=this.series?(r.next_start!=null?this.t('Nächste: ')+this.mobileDate(r.next_start):''):this.live?[this.mobileDate(r.start,true),this.mobileDate(r.end,true)].filter(Boolean).join(' – '):this.mobileDate(r.start);
      const rowStatus=this.status(r);
      const status=r.locked?this.t('Gesperrt'):this.guideNow(r)?(rowStatus==='Live'?this.t('Läuft gerade'):this.t('Läuft gerade · ')+rowStatus):kind!=='live'&&!(kind==='epg'&&rowStatus===this.t('Vorschau'))?rowStatus:'';
      const meta=this.element('div',undefined,'mobile-meta'+(channel?' mobile-channel-line':''));
      // Identify the sender first. Keep time/status on that line where possible;
      // the programme title comes immediately below, without an extra episode line.
      if(channel)meta.append(this.element('span',channel,'mobile-channel'));
      if(when)meta.append(this.element('span',when,'mobile-meta-part'));
      if(this.folderKey&&(r.season!=null||r.episode!=null))meta.append(this.element('span',[r.season!=null?'S'+r.season:'',r.episode!=null?'F'+r.episode:''].filter(Boolean).join(' '),'mobile-meta-part'));
      if(status)meta.append(this.element('span',status,'mobile-meta-part mobile-status'));
      if(channel){
        text.append(meta);
        if(title!==channel)text.append(titleLine);
      }else{
        text.append(titleLine);
        if(meta.children.length)text.append(meta);
      }
      if(['archive','active','live'].includes(kind)){
        const progress=this.element('div',undefined,'mobile-progress');progress.setAttribute('data-progress-id',this.rowKey(r));this.progressCell(progress,r);text.append(progress);
      }
      top.append(text);
      let menu=null;
      if(this.mobileSelection&&this.isSelectable(r)){
        const label=this.element('label',undefined,'mobile-check');
        const cb=this.element('input');cb.type='checkbox';cb.checked=this.selected.has(this.rowKey(r));cb.disabled=this.busy;
        cb.setAttribute('aria-label',this.t('Auswählen: ')+title);
        cb.addEventListener('change',()=>{cb.checked?this.selected.add(this.rowKey(r)):this.selected.delete(this.rowKey(r));this.render()});
        label.append(cb);top.append(label);
      }else if(!this.mobileSelection&&buttons.length){
        const actions=this.element('div',undefined,'mobile-actions');
        const primaryIndex=buttons.findIndex(b=>['▶ Live','▶ Play','● Record'].includes(b.textContent));
        if(primaryIndex!==-1){
          const primary=buttons.splice(primaryIndex,1)[0],label=primary.textContent;
          primary.setAttribute('aria-label',label);primary.title=label==='● Record'?this.t('Aufnahme programmieren'):this.t('Wiedergabe starten');
          primary.textContent=label==='● Record'?'●':'▶';primary.className='mobile-action-icon'+(label==='● Record'?' danger':'');
          actions.append(primary);
        }
        if(buttons.length){
          menu=this.element('div',undefined,'mobile-action-menu');menu.hidden=true;menu.id='mobile-actions-'+index;
          menu.setAttribute('aria-label',this.t('Aktionen: ')+title);
          for(const button of buttons)menu.append(button);
          const trigger=this.button('⋯',()=>{
            const wasOpen=this.mobileOpenMenu?.menu===menu;
            this.closeMobileMenu();
            if(!wasOpen){menu.hidden=false;trigger.setAttribute('aria-expanded','true');this.mobileOpenMenu={trigger,menu}}
          },this.busy);
          trigger.className='mobile-action-icon mobile-more';trigger.setAttribute('aria-label',this.t('Weitere Aktionen: ')+title);
          trigger.setAttribute('aria-expanded','false');trigger.setAttribute('aria-controls',menu.id);
          trigger.title=this.t('Weitere Aktionen');actions.append(trigger);
        }
        top.append(actions);
      }
      item.append(top);if(menu)item.append(menu);
      list.append(item);
    }
    scroll.append(list);card.append(scroll);return scroll;
  }
  render() {
    if (!this.config||this.composite) return;
    if(this.timeline&&this.timelineView?.locale===this.locale){this.updateTimelineView();return}
    this.captureScroll();this.tableScroll=null;this.lastLoadedLabel=null;this.serverHeaderElement=null;
    const root=this.shadowRoot; root.replaceChildren();
    const style=this.element('style');
    style.textContent=TVMOSAIC_COLOURS+`
      :host{display:block;color:var(--primary-text-color);font-family:var(--ha-font-family,inherit);min-width:0;max-width:100%}
      ha-card{padding:16px;box-sizing:border-box;min-width:0} ${this.config.dashboard_child?'ha-card{padding:0;border:0;box-shadow:none;background:transparent}':''} h2{margin:0 0 12px;font-size:1.35rem;font-weight:600}
      .toolbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:10px 0}
      .search-control{display:inline-flex;align-items:center;gap:3px;max-width:100%}.search-control input{min-width:0;width:min(42vw,230px)}
      .search-clear{font-size:1.15rem;line-height:1;padding:2px 6px;border:0;background:transparent;color:var(--secondary-text-color);min-width:24px}
      .guide-channel,.guide-date{font:inherit;box-sizing:border-box;min-width:0;max-width:100%;border:1px solid var(--divider-color,#999);border-radius:8px;padding:7px;color:var(--primary-text-color);background:var(--card-background-color,#fff)}
      .guide-channel-control{display:flex;align-items:center;gap:7px;flex-wrap:wrap;width:100%}.guide-channel{min-width:min(100%,180px);max-width:100%}.guide-date-label{display:flex;gap:6px;align-items:center;flex-wrap:wrap}.guide-date-label[hidden]{display:none}.guide-more{margin-top:8px;display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap}
      .guide-scope{font:inherit;border:1px solid var(--divider-color,#999);border-radius:8px;padding:7px;color:var(--primary-text-color);background:var(--card-background-color,#fff)}
      .record-dialog label{display:flex;align-items:center;gap:8px;margin:9px 0}.record-dialog label[hidden]{display:none}.record-dialog input[type=number]{width:70px;padding:5px}.record-dialog h3{margin:0}
      button,input{font:inherit;border:1px solid var(--divider-color,#999);border-radius:8px;padding:8px 12px;color:var(--primary-text-color);background:var(--card-background-color,#fff)}
      .kind-filters{display:flex;flex-wrap:wrap;gap:4px;align-items:center;margin:6px 0}
      button.kind-filter{font-size:.88rem;font-weight:600;line-height:1.2;padding:4px 10px;border-radius:999px;border:1px solid currentColor;white-space:nowrap}
      button.kind-filter.kind-active{color:var(--tvm-active)}
      button.kind-filter.kind-planned{color:var(--tvm-planned)}
      button.kind-filter.kind-archive{color:var(--tvm-archive)}
      button.kind-filter.kind-live{color:var(--tvm-live)}
      button.kind-filter[aria-pressed="true"]{background:color-mix(in srgb,currentColor 13%,var(--card-background-color,#fff))}
      button.kind-filter[aria-pressed="false"]{color:var(--secondary-text-color,#777);background:transparent;border-color:var(--divider-color,#999);font-weight:400}
      button.kind-filter:focus-visible{outline:2px solid currentColor;outline-offset:2px}
      button{cursor:pointer} button:disabled{opacity:.45;cursor:default}
      .danger{color:var(--error-color,#b3261e);border-color:var(--error-color,#b3261e)}
      .server-info{display:flex;align-items:center;flex-wrap:wrap;gap:4px 10px;font-size:.72rem;color:var(--secondary-text-color);line-height:1.2;margin:-7px 0 8px}
      .storage-mini{display:inline-flex;align-items:center;gap:5px;white-space:nowrap;font-weight:600}
      .timeline-scroll{overflow-x:hidden;overflow-y:auto;position:relative;width:100%;max-width:100%;min-width:0;box-sizing:border-box;border:1px solid var(--divider-color,#aaa);border-radius:8px;overscroll-behavior:contain}
      .timeline-grid{width:100%;max-width:100%;min-width:0;--timeline-label:clamp(72px,22%,150px);--timeline-row:48px}
      .timeline-row{display:flex;height:var(--timeline-row);border-bottom:1px solid var(--divider-color,#aaa);box-sizing:border-box}
      .timeline-head{position:sticky;top:0;z-index:4;height:34px;background:var(--card-background-color,#fff)}
      .timeline-channel{position:sticky;left:0;z-index:2;width:var(--timeline-label);flex:0 0 var(--timeline-label);box-sizing:border-box;display:flex;align-items:center;padding:0 8px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;background:var(--card-background-color,#fff);border-inline-end:1px solid var(--divider-color,#aaa);font-weight:600}
      .timeline-head .timeline-channel{z-index:5}
      .timeline-track{position:relative;flex:1 1 0;min-width:0;overflow:hidden;height:100%;background:repeating-linear-gradient(to right,transparent 0,transparent calc(100% / 6 - 1px),var(--divider-color,#ddd) calc(100% / 6 - 1px),var(--divider-color,#ddd) calc(100% / 6))}
      .timeline-time{position:absolute;top:8px;font-size:clamp(.65rem,1.4vw,.81rem);padding-left:2px;max-width:16.66%;overflow:hidden;white-space:nowrap;font-variant-numeric:tabular-nums}
      button.timeline-program{position:absolute;top:3px;height:calc(100% - 6px);min-width:0;box-sizing:border-box;display:flex;flex-direction:column;justify-content:center;align-items:flex-start;overflow:hidden;padding:3px 6px;border:0;border-left:3px solid var(--genre);border-radius:4px;color:var(--primary-text-color);background:var(--card-background-color,#fff);background:color-mix(in srgb,var(--genre) 22%,var(--card-background-color,#fff));text-align:start;font-size:.86rem}
      .timeline-program span,.timeline-program strong{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .timeline-program span{font-size:.72rem}.timeline-rec-dot{color:#dc2626;font-weight:900}.timeline-more{display:flex;justify-content:center;margin:6px 0}.timeline-more[hidden],.timeline-scroll[hidden]{display:none}.timeline-title{display:flex;align-items:center;gap:3px;max-width:100%;min-width:0}.timeline-title strong{min-width:0}.timeline-now{position:absolute;top:0;bottom:0;width:2px;background:var(--error-color,#d32f2f);pointer-events:none;z-index:3}
      .timeline-empty{position:absolute;left:8px;top:14px;color:var(--secondary-text-color);font-size:.8rem}
      .timeline-legend{display:flex;gap:6px 12px;flex-wrap:wrap;margin:5px 0 9px;font-size:.79rem}
      .timeline-legend span{display:inline-flex;gap:5px;align-items:center}.timeline-legend i{width:10px;height:10px;border-radius:2px}
      .storage-ok{color:var(--tvmosaic-storage-ok-color,var(--info-color,#1565c0))}
      .storage-warning{color:var(--tvmosaic-storage-warning-color,var(--error-color,#b3261e))}
      .storage-track{width:86px;height:7px;background:var(--divider-color,#d6d6d6);border-radius:4px;overflow:hidden}
      .storage-fill{height:100%;background:currentColor;border-radius:4px}
      .storage-percent{font-variant-numeric:tabular-nums}
      .progress-wrap{display:flex;align-items:center;gap:4px;white-space:nowrap;min-width:70px}
      .progress-track{height:5px;width:42px;background:var(--divider-color,#ddd);border-radius:3px;overflow:hidden}
      .progress-fill{height:100%;background:var(--success-color,#237a32);border-radius:3px}
      .progress-text{font-size:.75rem}
      .player-dialog{width:min(94vw,850px);max-width:94vw;max-height:90vh;overflow:auto}
      .player-dialog h3{margin:0 0 3px;font-size:1.2rem}
      .player-dialog .info-heading{margin-bottom:8px}
      .play-primary{background:var(--primary-color,#1565c0);color:var(--text-primary-color,#fff);border:0;font-weight:600;min-width:120px;padding:8px 14px}
      .play-actions{display:flex;flex-wrap:wrap;gap:8px;align-items:stretch}
      .play-choice{display:flex;flex-direction:column;gap:3px;flex:1;min-width:min(100%,180px);text-align:center}
      .play-choice .muted{font-size:.76rem}
      .play-primary.play-native{background:var(--card-background-color,#fff);color:var(--primary-text-color,#111);border:1px solid var(--divider-color,#aaa)}
      .play-actions[hidden],.player-dialog label[hidden]{display:none}
      .play-advanced{margin-top:10px;font-size:.88rem;color:var(--secondary-text-color);border-top:1px solid var(--divider-color,#ddd);padding-top:7px}
      .play-advanced summary{cursor:pointer;font-weight:500;line-height:1.5}
      .play-advanced:not([open])>:not(summary){display:none}
      .player-position{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:5px 0}
      .play-transport{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:8px 0}
      .play-transport[hidden],.play-jumps[hidden],.manual-resume[hidden]{display:none}
      .play-jumps{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:4px;flex:1 1 260px;min-width:0}
      .play-jumps button,.play-stop{min-height:44px;font-size:.86rem;padding:6px 3px;white-space:nowrap;min-width:0}
      .play-stop{font-weight:700;color:var(--error-color,#b3261e);padding-inline:12px}
      .manual-resume{margin:8px 0;padding:7px 0;border-top:1px solid var(--divider-color,#ddd);font-size:.88rem}
      .manual-resume summary{cursor:pointer;min-height:44px;display:list-item;padding:10px 0;box-sizing:border-box;font-weight:600}
      .manual-position-row{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:4px 0}
      .manual-position-row input{min-width:94px;flex:1;min-height:44px;box-sizing:border-box;font-variant-numeric:tabular-nums}
      .manual-position-row button{min-height:44px}
      .stream-diagnostic{display:flex;flex-direction:column;align-items:flex-start;gap:6px;margin-top:8px}
      .stream-diagnostic[hidden],.diagnostic-report[hidden],.stream-diagnostic button[hidden]{display:none}
      .diagnostic-report{width:100%;box-sizing:border-box;font:inherit;font-family:monospace;white-space:pre;resize:vertical;min-height:120px}
      button.position-save{font-size:.82rem;padding:3px 7px;border-radius:4px}
      .play-controls{display:flex;flex-wrap:wrap;gap:6px;margin:10px 0}
      .play-controls[hidden]{display:none}
      .cast-control-box{border-bottom:1px solid var(--divider-color,#ddd);padding:8px 0}
      .cast-control-box progress,.cast-control-box input[type=range]{width:100%;accent-color:var(--primary-color)}
      .cast-control-box progress{height:8px}.cast-control-box input[type=range]{box-sizing:border-box;padding:0;border:0}
      .play-controls label{margin:0}
      .cast-replace{flex-basis:100%;display:flex;align-items:center;gap:8px;min-height:44px;color:var(--primary-text-color)}
      .cast-replace[hidden]{display:none}
      .play-controls select{font:inherit;background:var(--card-background-color,#fff);color:var(--primary-text-color);border:1px solid var(--divider-color);border-radius:6px;padding:4px}
      .player-dialog label{display:flex;gap:6px;align-items:center;margin:8px 0}
      .player-dialog label input{padding:0}
      .player-dialog .player-status{font-size:.84rem;margin:10px 0;overflow-wrap:anywhere}
      .media-box video,.media-box ha-hls-player{width:100%;max-height:58vh;display:block}
      .external-box:empty{display:none}
      .external-box{display:flex;flex-direction:column;gap:8px;margin:10px 0}
      .vlc-launch{text-decoration:none;display:block;text-align:center;border-radius:6px;box-sizing:border-box}
      .stream-url{box-sizing:border-box;width:100%;min-width:0;font:inherit;user-select:all;touch-action:manipulation}
      .archive-navigation{display:flex;align-items:center;gap:8px;margin:3px 0;min-width:0}
      .archive-navigation button{font-size:.84rem;white-space:nowrap}
      .folder-current{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .series-folder-button{display:flex;align-items:center;gap:10px;width:100%;text-align:start;border:0;background:transparent;padding:5px;min-width:0;color:var(--primary-text-color)}
      .folder-icon{font-size:1.25rem}.folder-text{display:flex;flex-direction:column;flex:1;min-width:0;overflow-wrap:anywhere;white-space:normal}.folder-arrow{font-size:1.35rem}
      .series-folder td{padding:2px 6px}.series-folder{color:var(--tvm-archive)}
      [data-last-viewed=true],.mobile-row[data-last-viewed=true]{background:var(--secondary-background-color,#eee) !important;background:color-mix(in srgb,var(--tvm-epg) 12%,var(--card-background-color,#fff)) !important}
      tr[data-last-viewed=true] td:first-child{box-shadow:inset 4px 0 var(--tvm-epg)}
      .mobile-row[data-last-viewed=true]{border-inline-start-color:var(--tvm-epg)}
      .info-actions{display:flex;gap:6px;flex-wrap:wrap;margin:5px 0 8px}.info-actions button{flex:1 1 auto;min-width:0}.info-actions button.info-series-search{flex-basis:100%;color:var(--tvm-epg);border-color:var(--tvm-epg);font-weight:600}
      .programme-image{max-width:100%;max-height:180px;object-fit:contain;display:block;margin:10px auto}
      .scroll{overflow:auto;max-height:70vh} table{width:100%;border-collapse:collapse;font-size:.88rem;line-height:1.15}
      th,td{padding:${this.cellspacing}px 10px;text-align:left;border-bottom:1px solid var(--divider-color,#ddd);vertical-align:middle;line-height:1.15}
      td:last-child{white-space:nowrap}
      td button.row-action,td button.row-info{appearance:none;font-size:inherit;line-height:inherit;height:auto;min-height:0;padding:0;border:0;border-radius:2px;background:none;display:inline;white-space:nowrap;vertical-align:baseline;margin:0 4px 0 0}
      td button.row-action{color:var(--error-color,#b3261e);font-weight:700}
      td button.row-info{color:var(--secondary-text-color,#555);font-weight:600}
      td button.row-action:not(:disabled):hover,td button.row-info:not(:disabled):hover{text-decoration:underline;background:var(--divider-color,#ddd)}
      td button:focus-visible{outline:2px solid currentColor;outline-offset:2px}
      tr.kind-archive{color:var(--tvm-archive)}
      tr.kind-planned{color:var(--tvm-planned)}
      tr.series-enabled{color:var(--tvm-archive)}
      tr.series-disabled{color:var(--secondary-text-color,#777)}
      tr.kind-live{color:var(--tvm-live);font-weight:500}
      tr.kind-live .progress-fill{background:var(--tvm-live)}
      tr.kind-active{color:var(--tvm-active);font-weight:500}
      tr.kind-active .progress-fill{background:var(--tvm-active)}
      tr.kind-epg{color:var(--tvm-epg)}
      tr.guide-now td:first-child{box-shadow:inset 4px 0 var(--tvm-live);font-weight:700}
      .mobile-row.guide-now{border-inline-start-color:var(--tvm-live)}
      tr.kind-inactive{color:var(--tvm-inactive)}
      tr.kind-error{color:var(--error-color,#b3261e)}
      .record-dialog button.play-primary{background:var(--tvm-active);color:white}
      td input[type=checkbox],th input[type=checkbox]{width:13px;height:13px;min-width:0;min-height:0;padding:0;margin:0;box-sizing:border-box;vertical-align:middle}
      th{position:sticky;top:0;background:var(--secondary-background-color,#eee);white-space:nowrap;z-index:1}
      th button{border:0;background:none;padding:0;white-space:nowrap;font-weight:600;line-height:1.15;min-height:0;height:auto;margin:0}
      tbody tr:nth-child(even){background:var(--secondary-background-color,#f6f6f6)}
      tbody tr:hover{background:var(--table-row-alternative-background-color,var(--secondary-background-color,#eee))}
      .count,.muted{color:var(--secondary-text-color);font-size:.88rem}.message{white-space:pre-wrap;padding:10px;border-radius:8px;background:var(--secondary-background-color)}
      .error{color:var(--error-color,#b3261e)} .notice{font-size:.86rem;color:var(--secondary-text-color);border-inline-start:3px solid var(--tvm-planned);padding:7px 10px;margin:6px 0 12px}.preview{max-height:40vh;overflow:auto;padding-left:22px}
      dialog{border:1px solid var(--divider-color,#aaa);border-radius:12px;padding:20px;width:min(90vw,540px);max-width:90vw;box-sizing:border-box;color:var(--primary-text-color);background:var(--card-background-color,#fff)}
      .confirm-actions{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-top:12px}.confirm-actions button{min-width:0;padding:10px 4px;overflow-wrap:anywhere}
      .info-dialog{width:75vw;max-width:75vw;max-height:85vh;overflow:auto}
      dialog.info-dialog[data-info-navigator][open]{display:flex;flex-direction:column;height:min(78vh,700px);height:min(78dvh,700px);overflow:hidden}
      .info-body{flex:1 1 0;min-height:0;overflow-y:auto;overscroll-behavior:contain}
      .info-navigation{flex:0 0 auto;padding-top:8px;border-top:1px solid var(--divider-color,#aaa);background:var(--card-background-color,#fff)}
      .info-navigation-buttons{display:grid;grid-template-columns:minmax(0,1fr) 10ch minmax(0,1fr);align-items:center;gap:6px}
      .info-navigation-buttons button{width:100%;min-height:44px;padding:8px 4px;white-space:nowrap}
      .info-navigation-position{font-size:.84rem;text-align:center;white-space:nowrap;font-variant-numeric:tabular-nums;color:var(--secondary-text-color);width:100%}
      .info-navigation-feedback{font-size:.82rem;color:var(--secondary-text-color);padding:0 0 5px}
      .info-navigation-feedback[hidden]{display:none}
      .info-heading{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;position:sticky;top:0;z-index:2;background:var(--card-background-color,#fff);padding:4px 0 8px;margin-bottom:4px}
      .info-dialog h3{margin:0;font-size:1.2rem;overflow-wrap:anywhere;min-width:0}
      button.info-close{border:0;padding:0;line-height:1;font-size:1.65rem;min-width:32px;min-height:32px;flex-shrink:0;background:transparent;color:var(--primary-text-color);border-radius:50%}
      button.info-close:hover{background:var(--secondary-background-color,#eee)}
      button.info-close:focus-visible{outline:2px solid currentColor;outline-offset:2px}
      .episode-title{font-weight:600;margin-bottom:12px}
      .info-facts{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:4px 16px;margin:12px 0}
      .info-facts dt{color:var(--secondary-text-color)}
      .info-facts dd{margin:0;overflow-wrap:anywhere}
      .info-description{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.45;margin:16px 0}
      @media(max-width:600px){.info-dialog{width:94vw;max-width:94vw}.info-facts{grid-template-columns: minmax(0,1fr) minmax(0,1.5fr)}}
      dialog::backdrop{background:#0007} input[type=checkbox]{accent-color:var(--primary-color)}
      ${this.mobile?`
        :host{--mobile-surface:var(--card-background-color,#fff);--mobile-line:var(--divider-color,#d6d6d6)}
        button,select,input:not([type=checkbox]):not([type=range]){min-height:44px;box-sizing:border-box;font-size:16px;touch-action:manipulation;max-width:100%}
        button{white-space:normal;overflow-wrap:anywhere}
        button:focus-visible,select:focus-visible,input:focus-visible{outline:2px solid var(--primary-color,#1565c0);outline-offset:2px}
        ha-card{padding:4px} ${this.config.dashboard_child?':host{display:flex;flex-direction:column;min-height:0}ha-card{padding:0;display:flex;flex-direction:column;flex:1 1 auto;min-height:0}.results{display:flex;flex-direction:column;flex:1 1 auto;min-height:0}.results>*:not(.mobile-scroll){flex-shrink:0}.toolbar,.server-info,.kind-filters{flex-shrink:0}':''}
        .toolbar{gap:3px;margin:2px 0}
        .search-control{display:flex;width:100%;gap:4px}
        .search-control input{flex:1;min-width:0;width:0}
        .search-clear{min-width:44px;font-size:1.45rem;border:1px solid var(--mobile-line)}
        .kind-filters{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(80px,100%),1fr));gap:3px;margin:3px 0}
        button.kind-filter{min-height:44px;font-size:.78rem;padding:3px 2px;white-space:normal;border-radius:7px}
        .guide-toolbar .search-control{flex:1 1 124px;width:auto;min-width:0}.guide-toolbar .search-control input{padding:5px;font-size:16px}
        .guide-scope{flex:0 1 96px;min-width:0;padding:4px;font-size:.86rem}.guide-toolbar>button{padding:5px 7px;font-size:.86rem}
        .guide-channel-control{width:100%;gap:4px;flex-wrap:wrap}.guide-channel{flex:1 1 132px;min-width:0}
        .guide-date-label{flex:0 1 137px;width:auto;min-width:0}.guide-date-label[hidden]{display:none}.guide-date{width:100%;min-width:0;padding:5px;font-size:.88rem}.guide-more{margin-top:4px}.guide-more button{flex:1}
        .mobile-sort{display:flex;flex:1 1 140px;gap:4px;min-width:0}.mobile-sort button{padding:5px}.mobile-quick{min-width:44px;padding:5px 7px}
        .mobile-sort select{flex:1;min-width:0;border:1px solid var(--mobile-line);border-radius:8px;padding:8px;color:var(--primary-text-color);background:var(--mobile-surface)}
        .mobile-sort button{min-width:44px}
        .server-info{margin:0 0 3px;gap:3px 7px}.server-info:empty{display:none}
        .mobile-scroll{overflow:auto;overflow-x:hidden;max-height:72vh;max-height:72dvh;overscroll-behavior-y:contain}
        ${this.config.dashboard_child?'.mobile-scroll{flex:var(--tvm-list-flex,0 1 auto);min-height:0;max-height:var(--tvm-list-max-height,72dvh);overflow:var(--tvm-list-overflow,auto);overscroll-behavior-y:contain}':''}
        .mobile-list{display:grid;gap:2px;padding:0}
        .mobile-row{min-width:0;border:1px solid var(--mobile-line);border-inline-start:3px solid var(--row-color,var(--secondary-text-color));border-radius:5px;padding:2px 4px;background:var(--mobile-surface);overflow-wrap:anywhere}
        .mobile-row.kind-active{--row-color:var(--tvm-active)}.mobile-row.kind-planned{--row-color:var(--tvm-planned)}.mobile-row.kind-archive{--row-color:var(--tvm-archive)}
        .mobile-row.kind-live{--row-color:var(--tvm-live)}.mobile-row.kind-epg{--row-color:var(--tvm-epg)}.mobile-row.kind-error{--row-color:var(--error-color,#b3261e)}.mobile-row.kind-inactive{--row-color:var(--tvm-inactive)}
        .mobile-row-top{display:flex;align-items:center;gap:4px}.mobile-row-text{min-width:0;flex:1;display:block;text-align:start}
        button.mobile-info-button{border:0;border-radius:4px;background:none;padding:0 2px;min-height:44px;min-width:0;display:block;text-align:start;color:var(--primary-text-color);line-height:1.15}
        .mobile-title{font-size:.91rem;line-height:1.18;font-weight:650;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
        .mobile-has-channel .mobile-title{font-weight:550}
        .mobile-channel{font-size:.88rem;font-weight:700;line-height:1.18;color:var(--row-color,var(--primary-text-color));max-width:100%;min-width:0;overflow-wrap:anywhere}
        .mobile-meta{display:flex;flex-wrap:wrap;gap:0 5px;font-size:.74rem;line-height:1.2;color:var(--secondary-text-color);margin-top:2px}
        .mobile-meta.mobile-channel-line{align-items:baseline;margin-top:0;margin-bottom:2px}
        .mobile-meta-part{min-width:0;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
        .mobile-status{color:var(--row-color);font-weight:600}
        .mobile-actions{display:flex;align-items:center;gap:3px;flex-shrink:0}
        button.mobile-action-icon{width:44px;min-width:44px;height:44px;min-height:44px;font-size:1.2rem;padding:0;line-height:1;border:1px solid var(--mobile-line);border-radius:6px}
        button.mobile-action-icon.danger{color:var(--error-color,#b3261e)}
        .mobile-action-menu{display:flex;flex-wrap:wrap;gap:4px;margin-top:3px;padding-top:3px;border-top:1px solid var(--mobile-line)}
        .mobile-action-menu[hidden]{display:none}
        .mobile-action-menu button{flex:1 1 100px;min-width:0;padding:5px 8px;font-size:.85rem;font-weight:600}
        .mobile-folder{--row-color:var(--tvm-archive)}
        .archive-navigation{margin:1px 0;gap:4px}.archive-navigation button{font-size:.82rem;padding:3px 7px}
        .mobile-batch{display:flex;flex-wrap:wrap;align-items:center;gap:3px;margin:1px 0}.mobile-batch .count{margin-inline-end:auto;font-size:.77rem}.mobile-batch button{font-size:.83rem;flex:0 1 auto;padding:5px 8px}
        .mobile-check{display:grid;place-items:center;flex:0 0 44px;min-height:44px;cursor:pointer}
        .mobile-check input{width:24px;height:24px;margin:0;cursor:pointer}
        .mobile-progress{margin-top:2px}.mobile-progress:empty{display:none}.mobile-progress .progress-track{flex:1;height:4px;width:auto}.mobile-progress .progress-text{font-variant-numeric:tabular-nums;font-size:.68rem;line-height:1}.mobile-progress .progress-fill{background:var(--row-color)}
        .mobile-pagination{justify-content:space-between}.mobile-pagination button{flex:1 1 auto;font-size:.9rem;padding:6px 10px}
        .mobile-version{font-size:.7rem;color:var(--secondary-text-color);text-align:end}
        dialog,dialog.info-dialog,dialog.player-dialog{width:min(97vw,540px);max-width:97vw;max-height:90vh;max-height:90dvh;padding:10px;box-sizing:border-box}
        dialog.info-dialog[data-info-navigator][open]{height:min(80vh,740px);height:min(80dvh,740px)}
        .info-navigation{padding-top:5px}.info-navigation-buttons{gap:4px;grid-template-columns:minmax(0,1fr) 9ch minmax(0,1fr)}.info-navigation-buttons button{font-size:.93rem}
        button.info-close{min-width:44px;min-height:44px;font-size:1.65rem;flex-shrink:0}
        .confirm-actions button{font-size:.88rem;min-height:52px;padding:8px 4px}
        .record-dialog label{flex-wrap:wrap}.record-dialog input[type=number]{min-height:44px}
        .play-advanced summary{min-height:44px;display:flex;align-items:center}
        dialog input[type=checkbox]{width:24px;height:24px;flex-shrink:0}
        .play-actions a{min-height:44px;display:flex;align-items:center;justify-content:center;overflow-wrap:anywhere}
        .info-facts{grid-template-columns:minmax(0,1fr) minmax(0,1.3fr);gap:3px 8px;margin:7px 0;font-size:.86rem}
        .info-description{margin:8px 0;line-height:1.35;font-size:.91rem}.info-heading{gap:5px;padding:1px 0 4px}.episode-title{margin-bottom:5px}
        .programme-image{max-height:135px;margin:5px auto}.message{padding:5px;font-size:.82rem}.notice{margin:4px 0;padding:4px 6px;font-size:.76rem}
      `:''}
    `;root.append(style);
    const card=this.element('ha-card'); root.append(card);
    if(!this.config.dashboard_child)card.append(this.element('h2',this.config.title||(this.timeline?this.t('TV Mosaic – Programmübersicht'):this.guideMode?this.t('TV Mosaic – EPG-Suche'):this.series?this.t('TV Mosaic – Serienaufnahmen'):this.live?this.t('TV Mosaic – Live-TV'):this.unified?this.t('TV Mosaic – Aufnahmen & Live-TV'):this.active?this.t('TV Mosaic – Laufende Aufnahmen'):this.archive?this.t('TV Mosaic – Gespeicherte Aufnahmen'):this.t('TV Mosaic – Geplante Aufnahmen'))));
    if(!this.guideMode||this.serverInfo||this.timeline){this.serverHeaderElement=this.serverHeader();card.append(this.serverHeaderElement)}
    if(!this.mobile||!this.config.dashboard_child)card.append(this.element('p',this.t('Experimenteller Konzeptnachweis · Keine Garantie für Fehlerfreiheit · Nutzung auf eigenes Risiko. Wichtige Aufnahmen vorher sichern.'),'notice'));
    if(this.timeline){this.renderTimeline(card);return}
    if(this.unified){
      const filters=this.element('div',undefined,'kind-filters');
      filters.setAttribute('role','group');filters.setAttribute('aria-label',this.config.dashboard_child?this.t('Aufnahmekategorien ein- oder ausblenden'):this.t('Aufnahmen und Live-TV ein- oder ausblenden'));
      for(const [kind,label] of [['active',this.t('Laufend')],['planned',this.t('Geplant')],['archive',this.t('Gespeichert')],['live',this.t('Live-TV')]]){
        if(this.config.dashboard_child&&kind==='live')continue;
        const enabled=this.visibleKinds.has(kind);
        const count=this.rows.filter(r=>this.kindOf(r)===kind).length;
        const showCount=kind!=='live'||(this.epgAvailable!==null&&!this.liveError);
        const b=this.button((enabled?'✓ ':'')+label+(showCount?' ('+count+')':''),()=>this.toggleKind(kind),this.busy);
        b.className='kind-filter kind-'+kind;b.setAttribute('data-kind',kind);
        b.setAttribute('aria-pressed',String(enabled));b.title=label+(enabled?' ausblenden':' einblenden');
        filters.append(b);
      }
      card.append(filters);
    }
    const toolbar=this.element('div',undefined,'toolbar'+(this.mobile&&this.guideMode?' guide-toolbar':''));
    const results=this.element('div',undefined,'results');
    if(this.guideMode){
      const section=this.element('div',undefined,'guide-channel-control');
      const select=this.element('select',undefined,'guide-channel');select.setAttribute('aria-label',this.t('Senderauswahl'));this.guideChannelSelect=select;
      this.isolateTextInput(select);
      select.addEventListener('change',()=>{
        this.guideChannel=select.value;this.resetGuideResult();
        if(this.guideBrowse||this.guideQueryValid())this.load();else this.render();
      });
      const retry=this.button(this.t('Senderliste nicht verfügbar – erneut laden'),()=>this.loadGuideChannels(),this.busy);this.guideChannelRetry=retry;
      section.append(select,retry);this.updateGuideChannelOptions();toolbar.append(section);
      if(this.guideBrowse){
        const label=this.element('label',this.mobile?'':this.t('Datum'),'guide-date-label'),date=this.element('input',undefined,'guide-date');date.type='date';date.disabled=this.busy;
        date.setAttribute('aria-label',this.t('Programm ab Datum'));const now=Math.floor(Date.now()/1000),today=this.guideDateKey(now);
        date.min=today;date.max=this.guideDateKey(now+28*86400);
        date.value=this.guideDateKey(Math.max(now,this.guideAnchor??now));this.isolateTextInput(date);
        date.addEventListener('change',()=>{
          const start=this.guideDateStart(date.value);if(!Number.isInteger(start)||date.value<date.min||date.value>date.max)return;
          this.resetGuideResult();this.guideAnchor=date.value===today?null:start;this.load();
        });label.append(date);if(this.mobile)section.append(label);else toolbar.append(label);
      }
    }
    if(!this.active){
      const search=this.element('input');search.type='text';search.inputMode='search';
      search.placeholder=this.guideMode?(this.guideChannel?this.t('Optional: Sendung suchen …'):this.mobile?this.t('EPG suchen (mind. 3 Zeichen)'):this.t('EPG durchsuchen (mind. 3 Zeichen)')):this.mobile?this.t('Suchen …'):this.series?this.t('Suchen nach Serie, Sender, Regel …'):this.t('Suchen nach Sender, Titel, Jahr …');
      search.value=this.query;search.disabled=this.busy;if(this.guideMode)search.maxLength=128;
      search.setAttribute('role','searchbox');search.setAttribute('aria-label',this.guideMode?this.t('EPG durchsuchen'):this.series?this.t('Serienregeln durchsuchen'):this.unified&&!this.config.dashboard_child?this.t('Aufnahmen und Live-TV durchsuchen'):this.t('Aufnahmen durchsuchen'));
      this.isolateTextInput(search);
      const group=this.element('div',undefined,'search-control');
      const clear=this.button('×',()=>{search.value='';changed();search.focus({preventScroll:true})},this.busy||!this.query);
      clear.className='search-clear';clear.title=this.t('Suchbegriff löschen');clear.setAttribute('aria-label',this.t('Suchbegriff löschen'));
      const submit=this.guideMode?this.button(this.t('Suchen'),()=>this.load(),this.busy||!this.guideQueryValid()):null;
      const changed=()=>{
        this.query=search.value;this.page=0;this.noteInteraction();this.resetTableTop();clear.disabled=this.busy||!this.query;
        if(this.guideMode){
          this.resetGuideResult();
          submit.disabled=this.busy||!this.guideQueryValid();
          if(this.guideBrowse){this.load();return}
          const date=this.shadowRoot.querySelector?.('.guide-date-label');if(date)date.hidden=true;
        }
        this.renderResults(results);
      };
      search.addEventListener('input',changed);
      group.append(search,clear);toolbar.append(group);
      if(this.guideMode){
        const scope=this.element('select',undefined,'guide-scope');scope.setAttribute('aria-label',this.t('Suchbereich'));scope.disabled=this.busy;this.isolateTextInput(scope);
        for(const [value,label] of [['all',this.t('Alles')],['title',this.t('Titel')],['description',this.t('Beschreibung')]]){
          const option=this.element('option',label);option.value=value;scope.append(option);
        }
        scope.value=this.guideScope;scope.addEventListener('change',()=>{this.guideScope=scope.value;if(this.guideBrowse)this.persistViewState();else changed()});
        toolbar.append(scope,submit);
        search.addEventListener('keydown',e=>{if(e.key==='Enter'&&this.guideQueryValid()&&!this.busy){e.preventDefault();this.load()}});
      }
    }
    if(!this.guideMode){
      const refresh=this.button(this.mobile?'↻':this.t('Aktualisieren'),()=>this.load(),this.busy);
      if(this.mobile){refresh.className='mobile-quick';refresh.title=this.t('Aktualisieren');refresh.setAttribute('aria-label',this.t('Aktualisieren'))}
      toolbar.append(refresh);
    }
    if(this.allowed('play')&&(this.unified||this.live||this.archive||this.active)){
      const cast=this.button(this.mobile?'▣ TV':this.t('▣ TV-Wiedergabe'),()=>this.showCastControls(),this.busy);
      if(this.mobile){cast.className='mobile-quick';cast.title=this.t('TV-Wiedergabe');cast.setAttribute('aria-label',this.t('TV-Wiedergabe'))}
      toolbar.append(cast,this.button(this.mobile?'VLC':this.t('Externe Streams'),()=>this.showExternalControls(),this.busy));
    }
    if(this.guideMode&&!this.mobile&&this.allowed('play'))toolbar.append(this.button(this.t('Externe Streams'),()=>this.showExternalControls(),this.busy));
    if(this.mobile&&!this.guideBrowse)toolbar.append(this.mobileSortControl());
    if(!this.mobile&&!this.guideMode&&!this.series&&!this.active&&!this.live&&this.batchAllowed){
      const selectedCount=this.selected.size;
      if(this.unified){
        for(const [kind,operation,label] of [['planned','cancel',this.t('stornieren')],['archive','delete',this.t('löschen')]]){
          if(!this.allowed(operation))continue;
          const ids=this.selection(kind);
          toolbar.append(this.button(ids.length+this.t(' ausgewählte ')+label,()=>this.perform(operation,this.selection(kind)),this.busy||!ids.length||ids.length>100,true));
        }
      } else {
        toolbar.append(this.button(selectedCount+(this.archive?this.t(' ausgewählte löschen'):this.t(' ausgewählte stornieren')),()=>this.perform(this.archive?'delete':'cancel',[...this.selected]),this.busy||!selectedCount||selectedCount>100,true));
      }
      toolbar.append(this.button(this.t('Auswahl aufheben'),()=>{this.selected.clear();this.render()},this.busy||!selectedCount));
    }
    card.append(toolbar, results);
    this.renderResults(results);
  }
  timelineGenre(row){
    const rules=[
      ['sports',/\b(sport|sports|fußball|fussball|bundesliga|tennis|handball|biathlon|ski alpin|snooker|formel 1)\b/i],
      ['movie',/\b(film|movie|spielfilm|fernsehfilm|kinofilm|komödie|komoedie|thriller|western)\b/i],
      ['news',/\b(news|nachrichten|tagesschau|tagesthemen|heute journal|heute-journal|aktuell)\b/i],
      ['documentary',/\b(doku(?:mentation|mentarfilm|serie)?|documentary|reportage|naturdoku|dokumentarisch)\b/i],
      ['entertainment',/\b(show|reality|quiz|unterhaltung|entertainment|gameshow|comed[yie]+|talkshow|musik|music|serie|series)\b/i]
    ];
    const flags=Array.isArray(row.genre_flags)?row.genre_flags:[];
    for(const [key] of rules){
      if(flags.includes(key)||key==='entertainment'&&flags.some(v=>['show','reality','series','music'].includes(v)))return key;
    }
    const genre=String(row.genre||'');
    for(const [key,re] of rules)if(re.test(genre))return key;
    // Do not infer genres from incidental words in arbitrary plot descriptions.
    const title=String(row.title||''),description=String(row.details?.description||'').slice(0,160);
    for(const [key,re] of rules)if(re.test(title)||re.test(description.match(/^[^.!?\n]{0,80}(?=[:.\n])/u)?.[0]||''))return key;
    return 'unknown';
  }
  timelineRecording(row){
    const snapshot=this.timelineRecordingSnapshot;
    if(!snapshot||!this.timelineAllChannels||row.locked||
      this.timelineAllChannels.filter(c=>c.name===row.channel).length!==1||
      !this.timelineAllChannels.some(c=>c.id===row.channel_id&&c.name===row.channel)||
      this.rows.filter(r=>r.channel_id===row.channel_id&&r.title===row.title&&r.start===row.start).length>1)return null;
    const matches=snapshot.rows.filter(item=>item.row.channel===row.channel&&item.row.title===row.title&&item.row.start===row.start);
    if(matches.length!==1)return null;
    const match=matches[0];
    if(match.operation==='cancel'&&(!match.row.can_cancel||match.row.schedule_only||(match.row.recording_start??match.row.start)<=Date.now()/1000))return null;
    return match;
  }
  async loadTimeline({start=this.timelineStart,count=this.timelineCount,force=false,keepInfo=false}={}){
    if(this.busy||this.infoOpen&&!keepInfo||this.paneActive===false||!this._hass)return false;
    const epoch=++this.loadEpoch,now=Math.floor(Date.now()/1000),earliest=Math.floor(now/1800)*1800,horizon=now+28*86400;
    const wanted=Math.max(earliest,Math.min(Number.isInteger(start)?start:earliest,horizon-1)),end=Math.min(wanted+TIMELINE_VIEW,horizon);
    const pos=this.captureScroll();this.busy=true;this.render();
    try{
      // Explicit refresh and mutations invalidate all cached blocks, including
      // those outside the current viewport. Normal paging reuses them.
      if(force){this.timelineCache.clear();this.timelineRecordingSnapshot=null}
      let channels=this.timelineAllChannels;
      if(!channels||force){
        const result=await this.guide('channels');
        if(!Array.isArray(result.channels)||result.channels.some(c=>typeof c.id!=='string'||typeof c.name!=='string')||new Set(result.channels.map(c=>c.id)).size!==result.channels.length)throw Error(this.t('Ungültige Programmübersicht.'));
        channels=result.channels;
      }
      if(epoch!==this.loadEpoch)return false;
      const visible=channels.slice(0,count),combined=new Map();
      for(let offset=0;offset<visible.length;offset+=TIMELINE_BATCH){
        const channel_ids=visible.slice(offset,offset+TIMELINE_BATCH).map(c=>c.id),ids=new Set(channel_ids);
        for(let block=Math.floor(wanted/TIMELINE_BLOCK)*TIMELINE_BLOCK;block<end;block+=TIMELINE_BLOCK){
          const key=JSON.stringify([block,channel_ids]);let cached=this.timelineCache.get(key);
          if(!cached||Date.now()-cached.at> TIMELINE_CACHE_MS||cached.end<Math.min(end,block+TIMELINE_BLOCK)){
            const result=await this.guide('timeline',{start:block,channel_ids});
            if(epoch!==this.loadEpoch)return false;
            if(!Array.isArray(result.rows)||!Array.isArray(result.channels)||result.window_start!==block||!Number.isInteger(result.window_end)||result.window_end<Math.min(end,block+TIMELINE_BLOCK)-2||result.window_end>block+TIMELINE_BLOCK)throw Error(this.t('Ungültige Programmübersicht.'));
            cached={at:Date.now(),end:result.window_end,rows:result.rows.filter(r=>ids.has(r.channel_id))};
            this.timelineCache.set(key,cached);
            while(this.timelineCache.size>TIMELINE_CACHE_MAX)this.timelineCache.delete(this.timelineCache.keys().next().value);
          }
          for(const row of cached.rows)if(row.start<end&&row.end>wanted)combined.set(row.id,row);
        }
      }
      // Only real server timer/object IDs may be used for cancellation/stop.
      // The active/archive list is read once per snapshot, never per channel.
      // A failure leaves EPG available and destructive actions unavailable.
      if(!this.timelineRecordingSnapshot||Date.now()-this.timelineRecordingSnapshot.at>120000){
        const result=await Promise.allSettled(['cancel','stop'].map(async operation=>{
          const reply=await this.call('list',operation);
          if(!Array.isArray(reply.rows))throw Error('Invalid recording list');
          return reply.rows.filter(r=>operation==='cancel'||r.state===0).map(row=>({operation,row}));
        }));
        if(epoch!==this.loadEpoch)return false;
        this.timelineRecordingSnapshot={at:Date.now(),rows:result.flatMap(r=>r.status==='fulfilled'?r.value:[])};
      }
      this.timelineAllChannels=channels;this.timelineChannels=visible;this.timelineCount=Math.max(TIMELINE_BATCH,count);
      this.timelineStart=wanted;this.timelineEnd=end;this.rows=[...combined.values()];
      this.guideSearched=true;this.lastLoaded=new Date();this.listError=false;this.needsRefresh=false;
      if(this.refreshError){this.message=this.beforeRefreshError?.message||'';this.error=!!this.beforeRefreshError?.error;this.refreshError=false;this.beforeRefreshError=null}
      this.viewScroll={x:0,y:pos.y};this.viewAnchor=null;
      return true;
    }catch(e){
      if(epoch===this.loadEpoch){
        if(!this.refreshError)this.beforeRefreshError={message:this.message,error:this.error};
        this.message=[this.beforeRefreshError?.message,this.t('Liste konnte nicht geladen werden: ')+this.t(e.message||e)].filter(Boolean).join('\n');this.error=true;this.refreshError=true;
      }
      return false;
    }finally{
      if(epoch===this.loadEpoch){this.busy=false;this.render();this.restoreScroll({x:0,y:pos.y});this.viewRestorePending=false;this.persistViewState()}
    }
  }
  renderTimeline(card){
    const toolbar=this.element('div',undefined,'toolbar'),status=this.element('div',undefined,'message');
    const jump=start=>this.loadTimeline({start});
    const back=this.button(this.t('‹ 6 Std.'),()=>jump((this.timelineStart??0)-TIMELINE_VIEW));
    const now=this.button(this.t('Jetzt'),()=>jump(null));
    const forward=this.button(this.t('6 Std. ›'),()=>jump((this.timelineStart??0)+TIMELINE_VIEW));
    const day=this.element('input');day.type='date';day.setAttribute('aria-label',this.t('Programmübersicht Datum'));
    day.addEventListener('change',()=>{const t=this.guideDateStart(day.value);if(Number.isInteger(t)&&day.value>=day.min&&day.value<=day.max)jump(t)});
    const refresh=this.button(this.t('Aktualisieren'),()=>this.loadTimeline({force:true})),external=this.button(this.t('Externe Streams'),()=>this.showExternalControls());
    toolbar.append(back,now,forward,day,refresh,external);
    const legend=this.element('div',undefined,'timeline-legend');
    for(const [key,label,color] of TVMOSAIC_GENRES){const item=this.element('span'),chip=this.element('i');chip.style.background=color;item.append(chip,this.element('span',this.t(label)));legend.append(item)}
    const recLegend=this.element('span');recLegend.append(this.element('span','● REC','timeline-rec-dot'),this.element('span',this.t('Aufnahme geplant oder läuft')));legend.append(recLegend);
    const more=()=>{const wrap=this.element('div',undefined,'timeline-more'),button=this.button(this.t('Weitere 12 Sender laden'),()=>this.loadTimeline({count:this.timelineCount+TIMELINE_BATCH}));wrap.append(button);return {wrap,button}};
    const top=more(),bottom=more(),scroll=this.element('div',undefined,'timeline-scroll'),grid=this.element('div',undefined,'timeline-grid');
    scroll.style.maxHeight=(34+48*TIMELINE_BATCH+2)+'px';const axis=this.element('div',undefined,'timeline-track');
    const header=this.element('div',undefined,'timeline-row timeline-head');header.append(this.element('div',this.t('Sender'),'timeline-channel'),axis);grid.append(header);scroll.append(grid);
    card.append(toolbar,legend,status,top.wrap,scroll,bottom.wrap,this.element('div',this.t('Karte v')+TVMOSAIC_CARD_VERSION,'muted'));
    this.timelineView={locale:this.locale,back,now,forward,day,refresh,external,status,top,bottom,scroll,grid,axis,lanes:new Map(),axisKey:null};
    this.tableScroll=scroll;scroll.addEventListener('scroll',()=>this.onScroll(scroll),{passive:true});
    this.updateTimelineView();this.restoreScroll();this.skipScrollCapture=false;
  }
  updateTimelineView(){
    const v=this.timelineView;if(!v)return;
    const now=Math.floor(Date.now()/1000),earliest=Math.floor(now/1800)*1800,start=this.timelineStart??earliest,end=this.timelineEnd??start+TIMELINE_VIEW;
    const busy=this.busy,ready=this.guideSearched,percent=seconds=>100*seconds/(end-start);
    if(this.serverHeaderElement){const key=JSON.stringify(this.serverInfo);if(key!==v.serverKey){this.serverHeaderElement.replaceChildren(...Array.from(this.serverHeader().children));v.serverKey=key}}
    v.back.disabled=busy||!ready||start<=earliest;v.forward.disabled=busy||!ready||end>=now+28*86400;
    v.now.disabled=v.day.disabled=v.refresh.disabled=v.external.disabled=busy;v.external.hidden=!this.allowed('play');
    v.day.value=this.guideDateKey(Math.max(start,now));v.day.min=this.guideDateKey(now);v.day.max=this.guideDateKey(now+27*86400);
    v.status.className=this.error?'message error':'muted';v.status.textContent=busy?this.t('Programmübersicht wird geladen …'):this.message||(!ready?this.t('Keine Programmübersicht geladen.'):'');v.status.hidden=!v.status.textContent;v.status.setAttribute('role','status');
    const hasMore=!!this.timelineAllChannels&&this.timelineChannels.length<this.timelineAllChannels.length;
    for(const item of [v.top,v.bottom]){item.wrap.hidden=!ready||!hasMore;item.button.disabled=busy||!hasMore}
    v.scroll.hidden=!ready;
    if(!ready)return;
    const axisKey=start+':'+end,marker=el=>{if(now>=start&&now<end){const line=this.element('div',undefined,'timeline-now');line.style.left=percent(now-start)+'%';el.append(line)}};
    if(v.axisKey!==axisKey){
      v.axis.replaceChildren();for(let t=start;t<end;t+=3600){const tick=this.element('div',this.date(t,true),'timeline-time');tick.style.left=percent(t-start)+'%';v.axis.append(tick)}marker(v.axis);v.axisKey=axisKey;
    }
    const ids=new Set(this.timelineChannels.map(c=>c.id));
    for(const [id,entry] of v.lanes)if(!ids.has(id)){entry.line.remove();v.lanes.delete(id)}
    // A changed channel order on explicit refresh is reconciled; ordinary
    // paging only appends nodes, retaining all previously visible channels.
    if([...v.lanes.keys()].some((id,i)=>this.timelineChannels[i]?.id!==id)){
      for(const entry of v.lanes.values())entry.line.remove();v.lanes.clear();
    }
    const byChannel=new Map();
    for(const row of this.rows){if(!byChannel.has(row.channel_id))byChannel.set(row.channel_id,[]);byChannel.get(row.channel_id).push(row)}
    for(const channel of this.timelineChannels){
      let entry=v.lanes.get(channel.id);
      if(!entry){
        const line=this.element('div',undefined,'timeline-row'),label=this.element('div',undefined,'timeline-channel'),lane=this.element('div',undefined,'timeline-track');line.append(label,lane);v.grid.append(line);entry={line,label,lane,key:null};v.lanes.set(channel.id,entry);
      }
      entry.label.textContent=(Number.isFinite(channel.number)?channel.number+' · ':'')+channel.name;entry.label.title=channel.name;
      const programmes=(byChannel.get(channel.id)||[]).sort((a,b)=>a.start-b.start);
      const key=axisKey+JSON.stringify(programmes.map(r=>[r,this.timelineRecording(r)?.operation]));
      if(entry.key===key)continue;
      entry.key=key;entry.lane.replaceChildren();
      if(!programmes.length)entry.lane.append(this.element('span',this.t('Keine Programmdaten'),'timeline-empty'));
      for(const row of programmes){
        const from=Math.max(start,row.start),to=Math.min(end,row.end);if(!(to>from))continue;
        const [,name,color]=TVMOSAIC_GENRES.find(g=>g[0]===this.timelineGenre(row)),button=this.button('',()=>this.showInfo(row));
        button.className='timeline-program';button.style.setProperty?.('--genre',color);button.style.borderLeftColor=color;
        button.style.left=percent(from-start)+'%';button.style.width='calc('+percent(to-from)+'% - 1px)';
        const clock=this.date(row.start,true)+' – '+this.date(row.end,true),rec=!!this.timelineRecording(row)||(!row.series_cancelled&&(row.scheduled||row.series_recorded));
        const title=this.element('div',undefined,'timeline-title');
        if(rec)title.append(this.element('span','● REC','timeline-rec-dot'));if(row.conflict)title.append(this.element('span','⚠'));
        title.append(this.element('strong',row.title));button.append(title,this.element('span',clock));
        button.title=(rec?'REC · ':'')+(row.conflict?'⚠ ':'')+row.title+' · '+clock+' · '+this.t(name);button.setAttribute('aria-label',button.title);
        entry.lane.append(button);
      }
      marker(entry.lane);
    }
  }
  desktopRow(r,cols=this.columns()){
      if(r.folderKey){
        const tr=this.element('tr',undefined,'series-folder');this.identifyRow(tr,r);
        const td=this.element('td');td.colSpan=cols.length+(this.batchAllowed?2:1);
        td.append(this.folderButton(r));tr.append(td);return tr;
      }
      const tr=this.element('tr',undefined,this.series?(r.active===true?'series-enabled':r.active===false?'series-disabled':'kind-series'):this.guideMode?(r.conflict?'kind-error':r.series_cancelled?'kind-inactive':r.scheduled||r.series_recorded?'kind-planned':'kind-epg'):this.kindOf(r)==='archive'&&r.state===1?'kind-error':this.kindOf(r)==='archive'&&r.state===2?'kind-inactive':'kind-'+this.kindOf(r));
      if(this.guideNow(r))tr.className+=' guide-now';this.identifyRow(tr,r);
      if(!this.guideMode&&!this.series&&!this.active&&!this.live&&this.batchAllowed&&this.kindOf(r)==='live'){tr.append(this.element('td'))}
      else if(!this.guideMode&&!this.series&&!this.active&&!this.live&&this.batchAllowed){const td=this.element('td'), cb=this.element('input');cb.type='checkbox';cb.checked=this.selected.has(this.rowKey(r));cb.disabled=this.busy||!this.isSelectable(r);cb.setAttribute('aria-label',this.t('Auswählen: ')+r.title);cb.addEventListener('change',()=>{cb.checked?this.selected.add(this.rowKey(r)):this.selected.delete(this.rowKey(r));this.render()});td.append(cb);tr.append(td)}
      for(const [key,,format] of cols){
        const td=this.element('td',key==='kind'?(this.guideNow(r)?(this.status(r)==='Live'?this.t('Läuft gerade'):this.t('Läuft gerade · ')+this.status(r)):this.status(r)):format?format(r[key],r):String(r[key]??'–'));
        if(key==='resume_percent'){td.setAttribute('data-progress-id',this.rowKey(r));this.progressCell(td,r)}
        if(key==='production_year'&&r.production_year_source)td.title=r.production_year_source==='short_desc'?this.t('Produktionsangabe in EPG-Beschreibung'):this.t('Strukturiertes Jahresfeld');
        if(key==='episode_title'&&r.episode_title_source)td.title=r.episode_title_source==='short_desc'?this.t('Episodentitel aus EPG-Beschreibung'):this.t('Strukturiertes Episodentitelfeld');
        tr.append(td);
      }
      const action=this.element('td');
      this.appendRowActions(action,r);
      tr.append(action);return tr;
  }
  appendDesktopGuide(){
    const body=this.guideBody;
    if(!body||!this.guideCount||!this.guideMoreLabel||!this.tableScroll)return false;
    const rows=this.displayRows(),existing=new Set(Array.from(body.children).map(el=>el.getAttribute('data-row-key')));
    // Keep the table, scroll box AND all existing row elements mounted.
    // Append only new programmes; the first overlap may repeat an ID.
    for(let i=0;i<rows.length;i++){
      const row=rows[i],key=this.renderKey(row);if(existing.has(key))continue;
      const next=rows.slice(i+1).find(r=>existing.has(this.renderKey(r)));
      const before=next&&Array.from(body.children).find(el=>el.getAttribute('data-row-key')===this.renderKey(next));
      const node=this.desktopRow(row);if(before&&body.insertBefore)body.insertBefore(node,before);else body.append(node);
      existing.add(key);
    }
    if(rows.length&&this.guideEmpty){this.guideEmpty.remove();this.guideEmpty=null}
    this.guideCount.textContent=rows.length+this.t(' Sendungen');
    this.guideMoreLabel.textContent=Number.isInteger(this.guideNext)?this.t('Geladen bis ')+this.date(this.guideUntil):this.t('Ende des 28-Tage-Vorschauzeitraums.');
    if(this.guideMoreButton)this.guideMoreButton.hidden=!Number.isInteger(this.guideNext);
    if(this.guideMoreMessage){this.guideMoreMessage.textContent='';this.guideMoreMessage.hidden=true}
    this.persistViewState();return true;
  }
  renderResults(card) {
    // Updating only the results keeps the same focused input and cursor.
    this.captureScroll();this.tableScroll=null;this.lastLoadedLabel=null;this.guideMoreButton=null;this.guideBody=null;this.guideCount=null;this.guideMoreLabel=null;this.guideMoreMessage=null;this.guideEmpty=null;this.closeMobileMenu();card.replaceChildren();
    this.persistViewState();
    if(this.message) card.append(this.element('div',this.message,'message'+(this.error?' error':'')));
    if(this.listError && !this.busy){this.skipScrollCapture=false;card.append(this.element('span',this.t('Karte v')+TVMOSAIC_CARD_VERSION,'muted'));return;}
    if(this.guideMode&&!this.guideSearched&&!this.busy){
      this.skipScrollCapture=false;card.append(this.element('div',this.guideBrowse?this.t('Senderprogramm wird beim Auswählen geladen.'):this.guideChannel?this.t('Mindestens drei Buchstaben oder Ziffern eingeben oder den Suchbegriff löschen.'):this.t('Alle Sender: mindestens drei Buchstaben oder Ziffern eingeben und auf Suchen klicken.'),'muted'));
      card.append(this.element('div',this.t('Karte v')+TVMOSAIC_CARD_VERSION,'muted'));return;
    }
    if(this.guideMode&&this.guideFallback&&!this.busy)card.append(this.element('div',this.t('EPG-Ersatzsuche: laufende Sendungen und bis zu 28 Tage im Voraus durchsucht.'),'muted'));
    if(this.guideMode&&this.guideLimited&&!this.busy)card.append(this.element('div',this.t('Suche begrenzt oder nicht vollständig abgeschlossen. Weitere Treffer können fehlen.'),'notice'));
    this.applyProgress();
    const filtered=this.displayRows(), limit=this.guideBrowse?Math.max(1,filtered.length):this.pageLimit(), pages=Math.max(1,Math.ceil(filtered.length/limit));
    const anchorIndex=this.viewAnchor?filtered.findIndex(r=>this.renderKey(r)===this.viewAnchor.key):-1;
    const displayPage=this.guideBrowse?0:anchorIndex>=0?Math.floor(anchorIndex/limit):Math.min(this.page,pages-1);
    if(!this.viewRestorePending||this.lastLoaded)this.page=displayPage;
    const visible=filtered.slice(displayPage*limit,(displayPage+1)*limit);
    if(this.unified&&this.visibleKinds.has('live')&&this.liveError&&!this.busy)card.append(this.element('div',this.liveError,'message error'));
    if((this.live||this.unified&&this.visibleKinds.has('live'))&&this.epgAvailable===false&&!this.busy)card.append(this.element('div',this.t('EPG derzeit nicht verfügbar; Sender können dennoch gewählt werden.'),'muted'));
    if(this.series&&this.timersAvailable===false&&!this.busy)card.append(this.element('div',this.t('Aufnahmetermine derzeit nicht verfügbar; Serienregeln werden trotzdem angezeigt.'),'muted'));
    if(!this.busy&&filtered.some(r=>r.schedule_only))card.append(this.element('div',this.t('Geplant (Auftrag): TV Mosaic hat noch keinen Aufnahmetimer gemeldet. Diese Aufträge sind im Originalportal stornierbar.'),'muted'));
    if(!this.mobile||this.folderKey)this.archiveNavigation(card);
    this.applyProgress();
    const count=this.element('div',this.busy?this.t('TV Mosaic wird abgefragt …'):this.guideBrowse?filtered.length+this.t(' Sendungen'):this.mobile?filtered.length+(this.guideMode?this.t(' Treffer'):this.t(' Einträge')):this.guideMode?filtered.length+this.t(' EPG-Treffer'):this.series?filtered.length+this.t(' von ')+this.rows.length+this.t(' Serienregeln · ')+this.rows.filter(r=>r.active===true).length+this.t(' aktiv'):this.live?filtered.length+this.t(' von ')+this.rows.length+this.t(' TV-Sendern'):this.active?filtered.length+this.t(' laufende Aufnahmen · Aktualisierung alle 120 s'):filtered.length+this.t(' von ')+this.rows.length+(this.unified?this.t(' Einträgen'):this.t(' Aufnahmen'))+' · '+this.selected.size+this.t(' ausgewählt (max. 100 pro Vorgang)'),'count');if(!this.mobile)card.append(count);if(!this.mobile&&this.guideBrowse)this.guideCount=count;
    let scroll;
    if(this.mobile)scroll=this.renderMobileList(card,visible,count);
    else{
    scroll=this.element('div',undefined,'scroll');const table=this.element('table'), thead=this.element('thead'), hr=this.element('tr'), body=this.element('tbody');
    if(!this.guideMode&&!this.series&&!this.active&&!this.live&&this.batchAllowed){
      const th=this.element('th'), checkbox=this.element('input');checkbox.type='checkbox';checkbox.setAttribute('aria-label',this.t('Alle verfügbaren Aufnahmen dieser Seite auswählen'));
      const eligible=visible.filter(r=>this.isSelectable(r));checkbox.checked=eligible.length>0&&eligible.every(r=>this.selected.has(this.rowKey(r)));
      checkbox.disabled=this.busy||!eligible.length;checkbox.addEventListener('change',()=>{eligible.forEach(r=>checkbox.checked?this.selected.add(this.rowKey(r)):this.selected.delete(this.rowKey(r)));this.render()});th.append(checkbox);hr.append(th);
    }
    const cols=this.columns();
    for(const [key,label] of cols){const th=this.element('th');th.setAttribute('aria-sort',this.sortKey===key?(this.direction===1?'ascending':'descending'):'none');if(this.guideBrowse){th.textContent=label;th.setAttribute('aria-sort',key==='start'?'ascending':'none')}else th.append(this.button(label+(this.sortKey===key?(this.direction===1?' ↑':' ↓'):''),()=>this.sortBy(key),this.busy));hr.append(th)}
    hr.append(this.element('th',this.t('Aktion')));thead.append(hr);table.append(thead);
    for(const r of visible)body.append(this.desktopRow(r,cols));
    if(this.guideBrowse)this.guideBody=body;
    table.append(body);scroll.append(table);card.append(scroll);
    }
    this.tableScroll=scroll;scroll.addEventListener('scroll',()=>this.onScroll(scroll),{passive:true});
    if(!visible.length&&!this.busy){const empty=this.element('p',this.guideBrowse?this.t('Keine EPG-Sendungen in diesem Zeitfenster.'):this.guideMode?this.t('Keine passenden EPG-Sendungen gefunden.'):this.unified&&!this.visibleKinds.size?(this.config.dashboard_child?this.t('Mindestens eine Aufnahmekategorie einblenden.'):this.t('Mindestens eine Aufnahmekategorie oder Live-TV einblenden.')):this.unified?this.t('Keine Einträge in dieser Ansicht.'):this.series?this.t('Keine Serienregeln in dieser Ansicht.'):this.live?this.t('Keine TV-Sender in dieser Ansicht.'):this.active?this.t('Derzeit keine laufenden Aufnahmen.'):this.t('Keine Aufnahmen in dieser Ansicht.'));card.append(empty);if(this.guideBrowse&&!this.mobile)this.guideEmpty=empty}
    const pagination=this.element('div',undefined,this.mobile?'toolbar mobile-pagination':'toolbar');
    if(this.guideBrowse){
      if(this.guideSearched&&Number.isInteger(this.guideNext)){
        const more=this.element('div',undefined,'guide-more');
        this.guideMoreButton=this.button(this.guideLoadingMore?this.t('Sendungen werden geladen …'):this.t('Weitere 48 Std. laden'),()=>this.loadMoreGuide(),this.busy||this.guideLoadingMore);
        const label=this.element('span',this.t('Geladen bis ')+this.date(this.guideUntil),'muted');more.append(label,this.guideMoreButton);card.append(more);
        if(!this.mobile){this.guideMoreLabel=label;this.guideMoreMessage=this.element('div','','message error');this.guideMoreMessage.hidden=true;more.append(this.guideMoreMessage)}
      }else if(this.guideSearched&&!this.busy)card.append(this.element('div',this.t('Ende des 28-Tage-Vorschauzeitraums.'),'muted'));
    }else if(!this.active||pages>1) pagination.append(this.button(this.t('‹ Zurück'),()=>{this.page--;this.resetTableTop();this.render()},this.busy||displayPage===0),this.element('span',this.t('Seite ')+(displayPage+1)+' / '+pages,'count'),this.button(this.t('Weiter ›'),()=>{this.page++;this.resetTableTop();this.render()},this.busy||displayPage+1===pages));
    if(this.lastLoaded&&!this.mobile){this.lastLoadedLabel=this.element('span',this.t('Stand: ')+this.lastLoaded.toLocaleTimeString(this.locale),'muted');pagination.append(this.lastLoadedLabel)}
    if(!this.mobile)pagination.append(this.element('span',this.t('Karte v')+TVMOSAIC_CARD_VERSION,'muted'));card.append(pagination);
    if(this.mobile)card.append(this.element('div',this.t('Karte v')+TVMOSAIC_CARD_VERSION,'mobile-version'));
    this.restoreScroll();this.skipScrollCapture=false;this.persistViewState();
    if(!this.busy&&this.paneActive!==false&&!this.live&&!this.series&&!this.guideMode)this.fetchProgress(visible.filter(r=>!r.folderKey));
  }
}
// A stable canonical name for new dashboards; keep all old YAML types valid.
if(!customElements.get(TVMOSAIC_CARD_TAG))customElements.define(TVMOSAIC_CARD_TAG,TVMosaicRecordingsCard);
for(const alias of ['tvmosaic-recordings-card-v8','tvmosaic-recordings-card-v7','tvmosaic-recordings-card-v6','tvmosaic-recordings-card-v5','tvmosaic-recordings-card-v4','tvmosaic-recordings-card-v3','tvmosaic-recordings-card-v2','tvmosaic-recordings-card']){
  if(!customElements.get(alias))customElements.define(alias,class extends TVMosaicRecordingsCard {});
}
if(!customElements.get(TVMOSAIC_MOBILE_TAG))customElements.define(TVMOSAIC_MOBILE_TAG,class extends TVMosaicRecordingsCard {
  setConfig(config){super.setConfig({...config,mode:config.mode??'dashboard',mobile_layout:true})}
  static getStubConfig(){return {mode:'dashboard',cellspacing:2}}
});

const TVMOSAIC_MONITOR_TAGS=['tvmosaic-tuners-card','tvmosaic-storage-card'];
const tvmLabel=(hass,de,en)=>tvmLocale(hass)==='de-DE'?de:en;
function tvmNode(tag,text){const node=document.createElement(tag);if(text!==undefined)node.textContent=String(text);return node}

// Native HA configuration editor using standard form elements and a config-changed
// event. Only card presentation is edited; permissions remain in the integration.
class TVMosaicCardEditor extends HTMLElement {
  constructor(){super();this.attachShadow({mode:'open'})}
  setConfig(config){this.config={...config};this.render()}
  set hass(hass){const previous=tvmLocale(this._hass);this._hass=hass;if(previous!==tvmLocale(hass))this.render()}
  update(key,value){
    const config={...this.config};
    if(value===undefined||value==='')delete config[key];else config[key]=value;
    this.config=config;
    this.dispatchEvent(new CustomEvent('config-changed',{detail:{config},bubbles:true,composed:true}));
  }
  render(){
    if(!this.config)return;
    const label=(de,en)=>tvmLabel(this._hass,de,en),root=tvmNode('div'),style=tvmNode('style');
    style.textContent=':host{display:block;color:var(--primary-text-color)}label{display:grid;gap:6px;margin:12px 0;font-weight:600}input,select{font:inherit;padding:9px;color:var(--primary-text-color);background:var(--card-background-color);border:1px solid var(--divider-color);border-radius:6px;width:100%;box-sizing:border-box}';
    const field=(name,element)=>{const wrap=tvmNode('label',name);wrap.append(element);root.append(wrap)};
    const text=(key,title)=>{const input=tvmNode('input');input.type='text';input.value=this.config[key]??'';input.addEventListener('change',()=>this.update(key,input.value.trim()));field(title,input)};
    text('title',label('Titel (optional)','Title (optional)'));
    text('entry_id',label('Integration-ID (nur bei mehreren Servern nötig)','Integration entry ID (only needed with multiple servers)'));
    const type=String(this.config.type||'').replace(/^custom:/,'');
    if(!TVMOSAIC_MONITOR_TAGS.includes(type)){
      const mode=tvmNode('select'),mobile=type===TVMOSAIC_MOBILE_TAG;
      const modes=[['dashboard','Dashboard','Dashboard'],['unified','Aufnahmen & Live-TV','Recordings & live TV'],['live','Live-TV','Live TV'],['series','Serienregeln','Series rules'],['epg','EPG-Suche','EPG search'],['timeline','Programmübersicht','Programme guide'],['planned','Geplante Aufnahmen','Scheduled recordings'],['active','Laufende Aufnahmen','Running recordings'],['archive','Gespeicherte Aufnahmen','Saved recordings'],['both','Geplant und gespeichert','Scheduled and saved'],['all','Alle Aufnahmen','All recordings']];
      for(const [key,de,en] of modes){if(mobile&&key==='timeline')continue;const option=tvmNode('option',label(de,en));option.value=key;mode.append(option)}
      mode.value=this.config.mode??'dashboard';mode.addEventListener('change',()=>this.update('mode',mode.value));field(label('Ansicht','View'),mode);
      const number=(key,min,max,defaultValue,title)=>{const input=tvmNode('input');input.type='number';input.min=String(min);input.max=String(max);input.step='1';input.value=String(this.config[key]??defaultValue);input.addEventListener('change',()=>{let value=Number(input.value);if(Number.isInteger(value)&&value>=min&&value<=max)this.update(key,value)});field(title,input)};
      number('cellspacing',0,32,2,label('Zeilenabstand (px)','Row spacing (px)'));
      text('player_entity',label('Media-Player-Entität (optional)','Media player entity (optional)'));
    }
    this.shadowRoot.replaceChildren(style,root);
  }
}
if(!customElements.get('tvmosaic-card-editor'))customElements.define('tvmosaic-card-editor',TVMosaicCardEditor);

class TVMosaicMonitorCard extends HTMLElement {
  constructor(){super();this.attachShadow({mode:'open'});this.generation=0}
  static getStubConfig(){return {}}
  static getConfigElement(){return document.createElement('tvmosaic-card-editor')}
  getCardSize(){return this.kind==='tuners'?4:2}
  setConfig(config){
    if(this.config&&this.config.entry_id===config.entry_id&&this.config.title===config.title)return;
    this.config={...config};this.generation++;this.data=null;this.error=null;this.render();this.refresh();
  }
  set hass(hass){
    const previous=this._hass;this._hass=hass;
    if(previous?.user?.id!==hass?.user?.id){this.generation++;this.data=null;this.error=null;this.refresh()}
    if(!previous||tvmLocale(previous)!==tvmLocale(hass))this.render();
  }
  connectedCallback(){this.refresh();if(this.timer==null)this.timer=setInterval(()=>{if(!document.hidden)this.refresh()},30000)}
  disconnectedCallback(){this.generation++;if(this.timer!=null)clearInterval(this.timer);this.timer=null;this.loading=false}
  async refresh(){
    if(!this.isConnected||!this.config||!this._hass?.callWS||this.loading)return;
    const generation=this.generation;this.loading=true;
    try{
      const data=await this._hass.callWS({type:'tvmosaic_monitor/summary',...(this.config.entry_id?{entry_id:this.config.entry_id}:{})});
      if(generation===this.generation){this.data=data;this.error=null}
    }catch(error){if(generation===this.generation){this.data=null;this.error=error}}
    finally{this.loading=false;if(generation===this.generation)this.render();else if(this.isConnected)this.refresh()}
  }
  render(){
    if(!this.config)return;
    const label=(de,en)=>tvmLabel(this._hass,de,en),style=tvmNode('style'),card=tvmNode('ha-card'),top=tvmNode('div');
    style.textContent='ha-card{padding:14px;color:var(--primary-text-color)}.top{display:flex;align-items:center;justify-content:space-between;gap:8px}h2{font-size:1.15rem;margin:0}button{background:transparent;color:var(--primary-text-color);border:1px solid var(--divider-color);border-radius:8px;padding:8px;cursor:pointer;font:inherit}.metrics{display:flex;flex-wrap:wrap;gap:12px;margin:12px 0}.metric{flex:1;min-width:80px}.value{font-size:1.5rem;font-weight:600;display:block}.label,.muted{color:var(--secondary-text-color);font-size:.85rem}.line{padding:8px 0;border-top:1px solid var(--divider-color);display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap}.bar{height:8px;border-radius:4px;background:var(--divider-color);overflow:hidden}.fill{height:100%;background:var(--primary-color)}';
    top.className='top';const title=this.config.title|| (this.kind==='tuners'?label('TV Mosaic – Tuner','TV Mosaic – tuners'):label('TV Mosaic – Speicher','TV Mosaic – storage'));
    const refresh=tvmNode('button','↻');refresh.type='button';refresh.setAttribute('aria-label',label('Aktualisieren','Refresh'));refresh.title=label('Aktualisieren','Refresh');refresh.addEventListener('click',()=>this.refresh());top.append(tvmNode('h2',title),refresh);card.append(top);
    const data=this.data?.server;
    if(!data){
      const error=this.error;const msg=error?(error.code==='unauthorized'?label('Keine Berechtigung für TV Mosaic.','No permission to access TV Mosaic.'):label('Server nicht verfügbar. Bei mehreren Servern Integrations-ID angeben.','Server unavailable. For multiple servers, specify the integration entry ID.')):this.data?label('Keine aktuellen Serverdaten.','No current server data.'):label('Serverdaten werden geladen …','Loading server data …');
      const p=tvmNode('p',msg);p.className='muted';card.append(p);
    }else{
      const metrics=tvmNode('div');metrics.className='metrics';
      const metric=(name,value)=>{const el=tvmNode('div'),v=tvmNode('span',value??'–'),n=tvmNode('span',name);el.className='metric';v.className='value';n.className='label';el.append(v,n);metrics.append(el)};
      const fmt=(n,d=1)=>Number.isFinite(n)?Number(n).toLocaleString(tvmLocale(this._hass),{maximumFractionDigits:d}):'–';
      if(this.kind==='storage'){
        metric(label('Frei','Free'),fmt(data.free_gib)+' GiB');metric(label('Belegt','Used'),fmt(data.used_gib)+' GiB');metric(label('Gesamt','Total'),fmt(data.total_gib)+' GiB');
        card.append(metrics);
        if(Number.isFinite(data.total_gib)&&data.total_gib>0&&Number.isFinite(data.used_gib)){
          const percent=Math.max(0,Math.min(100,data.used_gib/data.total_gib*100));const bar=tvmNode('div'),fill=tvmNode('div');bar.className='bar';fill.className='fill';fill.style.width=percent+'%';if(percent>80&&data.free_gib<=100)fill.style.background='#dc2626';bar.append(fill);bar.setAttribute('role','meter');bar.setAttribute('aria-valuemin','0');bar.setAttribute('aria-valuemax','100');bar.setAttribute('aria-valuenow',String(Math.round(percent)));bar.setAttribute('aria-label',label('Speicherbelegung','Storage used'));card.append(bar,tvmNode('p',fmt(percent)+' % '+label('belegt','used')));
        }
      }else{
        metric(label('Erkannt','Detected'),data.tuners_detected);metric(label('Konfiguriert','Configured'),data.tuners_configured);metric(label('Belegt','In use'),data.tuners_in_use);card.append(metrics);
        for(const tuner of this.data.tuners||[]){
          const line=tvmNode('div');line.className='line';const states={active:label('Aktiv','Active'),inactive:label('Inaktiv','Inactive'),streaming:label('Belegt','In use'),idle:label('Frei','Idle'),unknown:label('Unbekannt','Unknown')};
          line.append(tvmNode('strong',tuner.name||'–'),tvmNode('span',states[tuner.status]||states[tuner.state]||label('Unbekannt','Unknown')),tvmNode('span',label('Signal','Signal')+' '+fmt(tuner.quality)+' %'));card.append(line)
        }
      }
    }
    this.shadowRoot.replaceChildren(style,card);
  }
}
if(!customElements.get('tvmosaic-tuners-card'))customElements.define('tvmosaic-tuners-card',class extends TVMosaicMonitorCard{get kind(){return 'tuners'}});
if(!customElements.get('tvmosaic-storage-card'))customElements.define('tvmosaic-storage-card',class extends TVMosaicMonitorCard{get kind(){return 'storage'}});

// The HA picker lists one entry per stable card type, never version aliases.
// HA exports and retains the original registry array. Never replace an
// already-existing array (for example via filter()); mutate only our entries.
const tvmCardRegistry=window.customCards||(window.customCards=[]);
for(let index=tvmCardRegistry.length-1;index>=0;index--){
  if(/^tvmosaic-recordings-card(?:-v[0-9]+)?$/.test(tvmCardRegistry[index]?.type||'')){
    tvmCardRegistry.splice(index,1);
  }
}
const tvmCards=[
  [TVMOSAIC_CARD_TAG,'TV Mosaic Aufnahmen','TV Mosaic Recordings','Aufnahmen, Live-TV, Serienregeln und EPG-Suche in einer Karte','Recordings, live TV, series rules and EPG search in one card'],
  [TVMOSAIC_MOBILE_TAG,'TV Mosaic Mobil','TV Mosaic Mobile','Fingerfreundliche Aufnahmen, Live-TV, Serienregeln und EPG-Suche','Touch-friendly recordings, live TV, series rules and EPG search'],
  ['tvmosaic-tuners-card','TV Mosaic – Tuner','TV Mosaic – tuners','Tunerbelegung und Signalqualität','Tuner activity and signal quality'],
  ['tvmosaic-storage-card','TV Mosaic – Speicher','TV Mosaic – storage','Belegter und freier Aufnahmespeicher','Used and free recording storage'],
];
for(const [type,de,en,deDesc,enDesc] of tvmCards){
  const entry={type,name:tvmLabel(null,de,en),description:tvmLabel(null,deDesc,enDesc),preview:false,documentationURL:'https://github.com/bdcinside/ha-tvmosaic-monitor'};
  const index=tvmCardRegistry.findIndex(c=>c?.type===type);if(index<0)tvmCardRegistry.push(entry);else tvmCardRegistry[index]=entry;
}

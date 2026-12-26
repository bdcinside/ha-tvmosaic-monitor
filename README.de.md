# TV Mosaic Monitor für Home Assistant

[English](README.md) · [Bedienungsanleitung](docs/manual.de.md) · [Versionshistorie](CHANGELOG.md) · [Sicherheit](SECURITY.md)

Unabhängige Community-Integration für TV Mosaic Community Edition (CE), vorgesehen für die private Nutzung im Heimnetz. Sie kombiniert lokale Serverüberwachung, EPG, Aufnahmen und Wiedergabe in Home Assistant.

**Release Candidate: 1.0.0-rc.3.** Experimentelle Software, unentgeltlich und ohne Gewährleistung, Garantie oder Supportzusage bereitgestellt. Nutzung auf eigenes Risiko. Soweit gesetzlich zulässig, übernehmen Autor und Rechteinhaber keine Haftung für Schäden oder Datenverlust; zwingende gesetzliche Haftung bleibt unberührt. Wichtige Aufnahmen sichern; Stornieren, Stoppen und Löschen zuerst nur mit entbehrlichen Testaufnahmen erproben. Es gilt die [MIT-Lizenz](LICENSE) einschließlich [Drittanbieterhinweisen](THIRD_PARTY_NOTICES.md). Die beabsichtigte private Nutzung ist eine Empfehlung, keine zusätzliche Beschränkung der MIT-Lizenz.

Keine offizielle Verbindung zu DVBLogic, TV Mosaic oder Home Assistant. Die Integration liefert keine Fernsehinhalte, Senderlogos oder Abonnements mit.

## Funktionen

- Lesende Überwachung von Tunern, Signal, Speicher und EPG.
- Dashboard mit geplanten, laufenden und gespeicherten Aufnahmen, Live-TV, Serienregeln, EPG-Suche und sechs Stunden umfassender Desktop-Programmübersicht (12-Stunden-Cache, je 12 Sender zum Nachladen).
- Für Touchbedienung optimierte mobile Karte sowie separate Tuner- und Speicherkarte.
- Bewusst ausgelöste Aufnahme- und Serienverwaltung, zweistufige Bestätigung destruktiver Aktionen und individuelle Benutzerrechte.
- Native oder transcodierte Wiedergabe, optional VLC, Kodi/Media-Player und Google Cast (abhängig von Server, Endgerät und Browser).
- Deutsch und Englisch entsprechend der Home-Assistant-Benutzersprache (Englisch als Rückfall); EPG-Inhalte verbleiben in der Originalsprache.

## Schnellinstallation

Voraussetzungen: Home Assistant ab 2026.11 (Marketplace), erreichbarer TV Mosaic CE-Server im vertrauenswürdigen Heimnetz. Entwicklungsversuche erfolgten mit CE 8.0.0; andere Serverversionen sind nicht zertifiziert.

1. Home Assistant und wichtige Aufnahmen sichern.
2. **Einstellungen → Marketplace → Über Link hinzufügen** öffnen. Repository `https://github.com/bdcinside/ha-tvmosaic-monitor`, Typ **Integration**.
3. Release Candidate 1.0.0-rc.3 im Versionsdialog auswählen (Vorabversionen gegebenenfalls aktivieren), installieren und Home Assistant neu starten.
4. **Einstellungen → Geräte & Dienste → Integration hinzufügen → TV Mosaic Monitor**. Serveradresse, Port (Standard 9270) und optional Zugangsdaten eingeben.
5. Browser/App neu laden, Dashboard bearbeiten, **Karte hinzufügen** und nach **TV Mosaic** suchen. Eine der vier Karten auswählen und im visuellen Editor konfigurieren.

Bei regulärer UI-Ressourcenverwaltung wird die Ressource automatisch eingetragen und aktualisiert. Alte lokale TV-Mosaic-Ressourcen werden zu einem Eintrag zusammengeführt. Bestehende Karten-YAML und Entitäten bleiben gültig. Wird die Ressourcenliste absichtlich in YAML verwaltet, verändert die Integration diese nicht; dort ist das Modul `/tvmosaic_monitor/recordings-card.js` einmalig einzutragen (siehe Anleitung). Nicht mehrere Modulversionen gleichzeitig laden.

## Datenschutz und Unterstützung

Die Integration fragt den eigenen TV Mosaic-Server lokal ab. Sie enthält keine projektseitige Telemetrie oder Cloud-Analyse. Marketplace, optionale Cast-Funktionen und andere Clients können eigene Netzwerkaktivität haben. TV Mosaic verwendet häufig unverschlüsseltes HTTP – den Server nicht öffentlich ins Internet stellen. Keine Zugangsdaten, Serveradressen, Sitzungslinks oder persönlichen Aufnahmedaten in öffentlichen Fehlerberichten angeben.

Fehler bitte mit bereinigter Beschreibung und reproduzierbaren Schritten über [GitHub Issues](https://github.com/bdcinside/ha-tvmosaic-monitor/issues) melden. Es gibt keine zugesicherte Reaktionszeit oder Wartungsverpflichtung.

[Ausführliche Bedienungs- und Update-Anleitung](docs/manual.de.md) · [Bekannte Grenzen](docs/manual.de.md#grenzen)

# TV Mosaic Monitor – Bedienungsanleitung

[English](manual.en.md) · [README](../README.de.md)

## Vier Dashboard-Karten

| Karte | Zweck | YAML-Typ |
|---|---|---|
| TV Mosaic Aufnahmen | Desktop-Dashboard mit Tabs, Aufnahmeverwaltung und EPG | `custom:tvmosaic-dashboard-card` |
| TV Mosaic Mobil | Kompakte Listen für Touchbedienung | `custom:tvmosaic-mobile-card` |
| TV Mosaic – Tuner | Lesende Darstellung erkannter, konfigurierter und belegter Tuner sowie Signalqualität | `custom:tvmosaic-tuners-card` |
| TV Mosaic – Speicher | Freier, belegter und gesamter Aufnahmespeicher (lesend) | `custom:tvmosaic-storage-card` |

Karten über den Home-Assistant-Kartenauswahldialog hinzufügen. Je nach Karte Titel, Integrations-ID (nur bei mehreren Servern nötig), Ansicht, Zeilenabstand und optionalen Player konfigurieren. Die Monitoring-Karten verwenden die letzten erfolgreich abgefragten Daten der Integration und aktualisieren alle 30 Sekunden, ohne Sender einzuschalten oder das Archiv abzufragen. Fehlende Daten sind nicht null. Dashboard-Ressourcen gelten global, nicht nur für einen einzelnen Benutzer.

Manuelles Beispiel für die Desktop-Karte:

```yaml
type: custom:tvmosaic-dashboard-card
mode: dashboard
cellspacing: 2
grid_options:
  columns: full
```

Weitere Modi: `unified`, `live`, `series`, `epg`, `timeline` (Desktop), `planned`, `active`, `archive`, `both`, `all`. Die Desktop-Programmübersicht beginnt mit 12 Sendern; über die Schaltflächen oberhalb und unterhalb lassen sich jeweils 12 weitere ergänzen. Die alte Einstellung `timeline_rows` kann entfernt werden (sie wird ignoriert). Mobil die mobile Karte wählen.

## Aufnahmen und EPG

- Geplante, laufende und gespeicherte Aufnahmen einzeln einblenden; nach Spalten sortieren und nach Titel, Sender oder Jahr suchen. Gespeicherte Serien lassen sich gruppieren.
- Sendungsinformationen öffnen. Vorherige/Nächste Sendung navigiert durch die aktuellen EPG-Treffer. **Alle Folgen suchen** ist ein Titelabgleich, keine eindeutige Serien-ID.
- EPG-Suche: Bei allen Sendern mindestens drei Buchstaben/Ziffern eingeben; beim ausgewählten Sender kann das Programm direkt durchgesehen werden. Suchbereich: Titel, Beschreibung oder beides. Die Desktop-Programmübersicht zeigt sechs Stunden innerhalb der Kartenbreite, ohne horizontalen Scrollbalken. Mit Pfeilen, Jetzt oder Datum navigieren. Pro Sendergruppe werden 12-Stunden-Blöcke geladen und bis zu zehn Minuten im Arbeitsspeicher zwischengespeichert. Geladene Sender und vertikale Scrollposition bleiben erhalten. Aktualisieren leert den Cache. Ein roter REC-Punkt kennzeichnet eine geplante oder erkannte laufende Aufnahme. Klick auf eine Sendung öffnet Informationen, Aufnahme und bei erkennbarer Serie **Alle Folgen suchen**. Stornieren/Stoppen erscheint nur bei eindeutig passender Server-Aufnahme (Sender, Titel und Start); Berechtigungen und zwei Bestätigungen bleiben Pflicht. Bei fehlender oder mehrdeutiger Zuordnung die Aufnahmeliste nutzen. Die mobile EPG-Ansicht bleibt unverändert.
- Aufnahmedialog: Vorlauf standardmäßig 3, Nachlauf 5 Minuten. Einzel- oder Serienaufnahme je nach Verfügbarkeit wählen. API-Bestätigung bedeutet nicht automatisch eine erfolgreiche Aufnahme.
- Stornieren, Stoppen und Löschen benötigen separate Berechtigungen und zwei Bestätigungen. Betroffene Aufnahmen genau kontrollieren. Löschen ist nicht rückgängig zu machen; zuerst mit entbehrlichen Aufnahmen testen.

## Wiedergabe

Nativ verwendet den Originalstream, Transcoding die Möglichkeiten des TV-Mosaic-Servers. Standardqualität für integrierte Wiedergabe ist 480p. Springen und Fortsetzen hängen von den verfügbaren Zeit- und Byte-Metadaten ab. Fehlgeschlagene Positionsspeicherung überschreibt keine bekannte Position. VLC-Relay-Wiedergabe kann nach Schließen des Dialogs weiterlaufen; unter Externe Streams stoppen. Google Cast benötigt einen kompatiblen HA-Media-Player und eine erreichbare interne HA-URL. Kodi-/Player-Übergabe ist optional. Technische Diagnose und direkte TV-Mosaic-Links bleiben Administratoren vorbehalten.

## Benutzerrechte

Unter Geräte & Dienste → TV Mosaic Monitor → Konfigurieren kann der Administrator die zugelassenen aktiven Benutzer einschränken. Anzeigen, Abspielen und Einzelaufnahmen sind für zugelassene Benutzer standardmäßig möglich; Rechte zum Löschen, Stornieren/Stoppen und Verwalten von Serienregeln getrennt vergeben. Die Prüfung erfolgt serverseitig für den angemeldeten Benutzer, einschließlich beider Bestätigungsstufen und der Monitoring-Karten. Die Sichtbarkeit sonstiger HA-Entitäten und der direkte Zugriff auf den Originalserver sind hiervon getrennt.

## Update und Deinstallation

RC im Marketplace installieren und HA neu starten. Bei UI-Ressourcenverwaltung werden ausschließlich eigene ältere lokale TV-Mosaic-Ressourcen zusammengeführt und der passende neue Moduleintrag einmalig registriert. Browser vollständig neu laden bzw. mobile App schließen und neu öffnen, um bereits registrierte Custom Elements zu verwerfen. Vorhandene Kartentypen einschließlich `custom:tvmosaic-recordings-card-v8` bleiben nach Neuladen funktionsfähig.

Wer die Ressourcen absichtlich per YAML verwaltet, trägt einmalig nur ein TV-Mosaic-Modul ein und entfernt doppelte manuelle TV-Mosaic-Einträge:

```yaml
lovelace:
  resource_mode: yaml
  resources:
    - url: /tvmosaic_monitor/recordings-card.js
      type: module
```

Andere Ressourcen und YAML-Konfiguration beibehalten, Ressourcen und Frontend neu laden. Falls die automatische Registrierung im UI-Modus fehlschlägt, unter Einstellungen → Dashboards → Ressourcen denselben stabilen Link einmalig als JavaScript-Modul hinzufügen. Beim nächsten erfolgreichen Start wird der Eintrag auf den RC-Versionierungspfad aktualisiert. Beim Deinstallieren Karten und ggf. verbliebenen TV-Mosaic-Ressourceneintrag entfernen, dann die Integration löschen. Dadurch werden keine TV-Mosaic-Aufnahmen gelöscht.

## Grenzen

Experimenteller Release Candidate für private Nutzung ohne Gewährleistung, Garantie oder Supportzusage; zwingende gesetzliche Haftung bleibt unberührt. Automatisierte synthetische Tests ersetzen keinen Live-Test mit einem echten Home Assistant, Browser/Endgerät und TV Mosaic. Das Originalportal bleibt die Rückfallebene. EPG, Tunerzustände und Metadaten können fehlen; Genreklassifizierung und Serientitelsuche sind teilweise Näherungen. Wiedergabe ist hardware-, browser- und serverabhängig. Updates von HA oder TV Mosaic können Funktionen beeinträchtigen. Stoppen, Stornieren und Löschen können zu Datenverlust führen. Wichtige Aufnahmen unabhängig sichern; TV Mosaic nicht öffentlich ins Internet stellen.

# Karteikarten (Windows-Desktop-App)

Lernkarten mit Spaced Repetition, Decks/Unterdecks, Tags, Rückwärts-Karten, CSV-Import/Export und vielen Auswertungen.

## Installieren
Pull Request öffnen → Reiter **Actions** → Lauf „Build“ → Artefakt **Karteikarten-Windows** laden (Setup oder portable `.exe`).

## Entwickeln
`npm install`, `npm start`, `npm test`.

## Sync zwischen Geräten
Einstellungen → Sync-Ordner wählen. Auf jedem PC denselben Ordner nehmen, der über OneDrive, Dropbox, Nextcloud oder Syncthing abgeglichen wird. Jedes Gerät schreibt nur seine eigene Datei; Änderungen werden zusammengeführt. Sync läuft alle 2 Minuten, nach Änderungen und beim Beenden.

## Statistik
Abfragen/Tag, Lernzeit, Behaltensquote, Serie, Prognose 30 Tage, Intervalle, Bewertungen, Tageszeit, Jahreskalender, Deck-Tabelle, schwierigste Karten, CSV-Export.

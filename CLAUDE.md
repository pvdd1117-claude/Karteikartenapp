# Karteikartenapp

Electron-Desktop-App für Windows (Karteikarten, Spaced Repetition, Statistik, Sync).

- Befehle: `npm start` (App), `npm test` (Unit-Tests), `npm run dist:win` (Installer, nur unter Windows/CI).
- Logik ohne UI liegt in `src/core/` (reine Funktionen, laufen in Node und Browser). Dort Tests in `test/`.
- Lernstand wird nie gespeichert, nur Reviews. Stand = `SRS.replay(reviews)`. So gibt es beim Sync keine Konflikte.
- Sync: jedes Gerät schreibt nur `<Sync-Ordner>/Karteikarten-Sync/<deviceId>.json`, liest die anderen und mischt (`merge.js`). Löschen = Grabstein (`deleted: true`), Rückgängig ebenso.
- Jede Änderung an Karte/Deck/Review braucht neues `updatedAt`.
- Renderer: `contextIsolation`, kein Node. Nutzerdaten immer mit `esc()` in HTML.
- Nie committen: Patientendaten, PINs, Binaries (`dist/`, `*.exe`), `data.json`.
- Änderungen per Pull Request.

## Modelle
- Hauptagent: Sonnet 5.6, Effort mittel.
- Einfache, klar umrissene Aufgaben (suchen, auflisten, kleine Textänderungen): Subagent `helfer`.
- Vor größeren Plänen, bei wiederholten Fehlern und schwierigen Analysen: Subagent `berater`. Ihm Ziel, bisherige Versuche, Fehlermeldungen und Dateipfade mitgeben, denn er sieht den Verlauf nicht.
- Größere Änderungen: erst kurzen Plan vorlegen und Freigabe abwarten, dann bauen.

# Changelog

## 1.0.0 - 2026-11-27

First release of Report Hub (released from the `greedy` branch).

- Single-file hub (`hub.html`) and shippable report folders/standalone HTML with no external dependencies (`build/shipping_check.js` gate).
- Data: CSV/TSV/Excel-text ingest in a worker, type detection, cleaning steps, paste from Excel/Sheets (`rh-paste`), CSV field mapping to typed frames (`rh-map`).
- Multiple data sources joined into one table (left/inner/outer, auto key suggestion, match report) via "Sources & joins" (`rh-sources`).
- Embedded SQLite (`rh-sqljs` = sql.js 1.17.0, MIT, wasm inlined; `rh-sqlite`): drop a local `.db`, pick a table or write one read-only SELECT, edit the query later. Only query results ship. Adds ~960 KB to each hub/report.
- `tools/refresh_sqlite.js` (Node 22.5+, local only): re-run saved SQLite queries against a connection string and rewrite a report folder's data.
- Panels: charts, KPIs, grids, narrative, statistics (M1-M6), calendar (month/week, events and heat modes).
- Drag-and-drop report builder with column filter and edge auto-scroll; library in IndexedDB; folder/zip import and export with lossless round trip.
- App version shown in the hub header (`RH.APP_VERSION`) and recorded as `meta.app` in new or edited reports.
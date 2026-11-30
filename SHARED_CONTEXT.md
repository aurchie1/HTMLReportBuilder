# Shared Context (Copilot + Claude)

Both assistants: read this file at the start of a session and update it before finishing.
Keep entries short and factual. Newest entries go at the top of the Log.

## Project
Report Hub: a browser-based HTML report builder. Plain JS components in `components/` register themselves on a global `RH` object (`RH.register`, `RH.get`). No bundler for components; `build/build.js` assembles them in the `ORDER` list into `hub.html` and `reports/SampleReport/`.

## Hard requirements
- Shippable reports have ZERO external dependencies. Gate: `node build/shipping_check.js` (writes `docs/shipping-check.txt`).
- Write tests for every new feature (user request). Existing suites m1-m5 were passing when the repo was handed over.

## Conventions
- Components are IIFEs, ES5-style; the header comment documents the API (see `components/rh-ingest.js`, `components/rh-frame.js`). Document new components in `catalog.md`.
- Frames are immutable columnar DataFrames (`rh-frame`); types: int, float, bool, datetime (epoch ms UTC), category, text.
- Panels: adapters in `rh-panels` `ADAPTERS` (slots/options/schema/draw). Optional components can self-register an adapter if loaded after rh-panels (see `rh-calendar`).
- Source files MUST use LF line endings. CRLF breaks the e2e byte-for-byte round trip (the HTML parser normalises CRLF inside the embedded bundle).

## Commands (from repo root unless noted)
- Unit: `node tests/test_m1.js`, `test_m2.js`, `test_m3.js`, `test_m5.js`, `test_map.js`, `test_calendar.js`, `test_paste.js`, `test_bind.js`, `test_sources.js`, `test_sqlite.js`
- DOM/e2e (need jsdom + fake-indexeddb on NODE_PATH): `cd tests; node dom_m4.node.js ..; node e2e_m5.node.js ..`
- Build + gate: `cd build; node build.js; node shipping_check.js`

## Environment notes
- Windows, PowerShell. Not a git repo. Node is not on PATH on this machine; Copilot used a portable Node + jsdom + fake-indexeddb in its session folder (not in the repo).

## Current state
- `rh-map` v1.2.0: CSV field mapping to typed Frames, multi-file `loadMany`, spec-driven joins (`applyJoins`/`join`, keys may be `{left,right}` with different names), `validate`, `previewJoin`, `combine` (primary + ordered join steps -> one frame, per-step report/error, clash renames `name_<id>`, column `origin`), `suggestKeys`. Tests: `tests/test_map.js`.
- Multiple data sources ("combined" model, chosen by user): `manifest.data[0]` = primary (keeps ingest/cleaning/schema, applied to the combined table); `data[1..]` = `{id, file:"data/<id>.<ext>", label, ingest:{types}, join:{on:[{left,right}], how:left|inner|outer}}`, joined onto it in order. All panels see the one combined table. UI: "Sources & joins" under the Data section (`rh-sources` v1.1.0: key selects, join type, match report, remove) + add-source dropzone and paste box. New source auto-picks a key via `suggestKeys`. Replacing the primary keeps extras. `rh-config.validate` checks `join`. Tests: `tests/test_sources.js`.
- `rh-calendar` v1.1.0: month/week calendar; events mode (colour by category, "+N more"), heat mode (count/sum/mean/min/max per day), upcoming list, keyboard grid, scrollable calendar grid with sticky weekday labels, "Calendar" panel adapter (date/value/label/category/end slots). Tests: `tests/test_calendar.js` (pure + jsdom DOM + panel).
- `rh-describe` v1.1.0 / `rh-chart` v1.2.0 / `rh-panels` v1.2.0: per-panel 80–99% confidence levels recalculate supported mean, median, Pearson correlation, and OLS intervals in histogram, scatter, KPI, and summary-table panels; achieved median-interval coverage is displayed. Tests: `tests/m3_tests.js`, `tests/m4_tests.js`.
- `rh-paste` v1.1.0: editable Data-section text entry for CSV/TSV/JSON, with auto-detection, live table counts, JSON validation/formatting, and direct JSON ingestion. Delimited input is normalized to CSV; JSON is retained as `data/data.json`. Ctrl+V on the dropzone remains supported. Tests: `tests/test_paste.js`.
- `rh-bind` v1.1.0: column filter box when >12 columns; window edge auto-scroll during any drag (fixes: couldn't reach slots below a long Columns list). App caps Components/Columns/Values lists at 220px. Tests: `tests/test_bind.js`.
- **Branch `greedy` (experiment): embedded SQLite.** `rh-sqljs` = vendored sql.js 1.17.0 (MIT) with the wasm inlined as base64 (~958 KB; regenerate with `node build/vendor_sqljs.js <node_modules/sql.js>`, never hand-edit; network paths replaced by a throwing stub). `rh-sqlite` v1.0.0: `open(bytes)` read-only in-memory DB, `checkQuery` (single SELECT/WITH/VALUES only), `parseConnection` (file paths / `Data Source=` / `file:` / `sqlite:///`; rejects server strings), `dialog` (table list, SQL box, preview, optional connection string). Dropping a .db opens the dialog; the query RESULT is stored as `data/<id>.csv` and the entry gets `sqlite:{db,query,connection?}`; the .db itself never ships. "Edit query" in Sources re-opens it (re-picks the file if not in memory). Cost: every hub/report is ~+960 KB (hub ~1.29 MB). Local refresh (not shipped, Node 22.5+ `node:sqlite`): `node tools/refresh_sqlite.js <reportFolder> [--connection "<conn>"] [--connection <id>=<conn>] [--dry-run]` re-runs saved queries and rewrites data + manifest (report.html untouched). Tests: `tests/test_sqlite.js` + e2e sqlite test.
- Build ORDER includes `rh-paste` (after rh-ingest), `rh-map` + `rh-sources` (after rh-frame) and `rh-calendar` (after rh-panels). hub.html + SampleReport rebuilt; shipping check PASS; all suites pass.

## Open items
- Browser demo page for `Map.loadMany` with real files through the ingest worker (tests stub ingest).
- Multi-source is done as one combined table; a per-panel source picker was not built. Field-mapping specs (`Map.apply`) are still not persisted in the package.
- Optional UI: mapping screen using `rh-bind` chips/slots. Row cap/warning for join blow-up.
- Calendar ideas: hour grid for week view; local-time option (currently UTC days).
- `docs/catalog.md` may be a published copy of `catalog.md`; not updated.

## Log
- 2026-11-28 (Copilot): added per-panel 80–99% confidence controls for summary/KPI/scatter estimates, reported achieved median-interval coverage, and made overflowing calendar grids scroll with sticky weekday headings; added model/UI/calendar tests.
- 2026-11-28 (Copilot): extended `rh-paste` to editable CSV/TSV/JSON entry with auto-detection, JSON validation/formatting, tests, and rebuilt app bundle.
- 2026-11-27 (Copilot): released **v1.0.0** from branch `greedy` (tag `v1.0.0`; main not merged yet). `RH.APP_VERSION` in rh-core (bump with CHANGELOG.md), shown in hub header, stamped as `meta.app` on new/edited reports.
- 2026-11-27 (Copilot, branch greedy): embedded SQLite (rh-sqljs vendored sql.js, rh-sqlite dialog/guards), Edit query in rh-sources, tools/refresh_sqlite.js; tests; rebuilt; shipping check PASS.
- 2026-11-27 (Copilot): multiple data sources joined into one table (rh-map combine/suggestKeys, rh-sources UI, app-boot wiring, config validation); tests; rebuilt.
- 2026-11-27 (Copilot): rh-paste (paste from Excel) + rh-bind filter/auto-scroll; tests; rebuilt; shipping check PASS. Note: jsdom require can take ~75 s on this machine (AV scanning), DOM tests are slow, not hung.
- 2026-11-27 (Copilot): added `rh-calendar` + panel adapter + tests; fixed CRLF in new files; rebuilt; all suites + shipping check pass.
- 2026-11-27 (Copilot): `rh-map` validate/previewJoin/loadMany; added to build ORDER.
- 2026-11-27 (Copilot): added `rh-map` component and test; created this file.
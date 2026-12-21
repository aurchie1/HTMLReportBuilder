# Shared Context (Copilot + Claude + any other agent)

READ THIS FIRST. Update it before you finish. Short, factual entries. Newest Log entries on top.
This file is committed to git on purpose: it is how work moves between machines and between assistants.
Entry point files `AGENTS.md`, `CLAUDE.md` and `.github/copilot-instructions.md` just point here.

## Sync protocol (multiple work locations)
1. Start of session: `git pull` (or `git fetch` + check), then read this file.
2. End of session: add a Log entry (date, tool, what changed, what is unfinished), then commit and push with your code.
3. Keep this file LF-only, plain Markdown, ASCII where possible, no tool-specific syntax. Never put secrets, PHI, PII or internal VA data in it or in the repo.
4. If two machines edited it, merge by hand; keep both Log entries. Do not rewrite someone else's entries; add a correction instead.
5. If something here conflicts with the code, the code wins: fix this file.

## Project
Report Hub: a browser-based HTML report builder. Plain JS components in `components/` register themselves on a global `RH` object (`RH.register`, `RH.get`). No bundler for components; `build/build.js` assembles them in the `ORDER` list into `hub.html` and `reports/SampleReport/`.
Repo: https://github.com/aurchie1/HTMLReportBuilder (branches `main`, `greedy`; tag `v1.0.0`; PR #1 merged greedy into main).

## Hard requirements
- Shippable reports have ZERO external dependencies (no CDN, no network, no install; Chrome/Edge, works from file://). Gate: `node build/shipping_check.js` (writes `docs/shipping-check.txt`).
- Write tests for every new feature (user request). Non-trivial statistics are checked against Python (SciPy/pandas) reference values; Python is build-time only.
- Vendored libraries are a last resort and need justification (only sql.js 1.17.0, MIT, so far).
- Never put PHI/PII or real VA data in samples, tests or this file. Sample data is synthetic (`rh-sample`).

## Conventions
- Components are IIFEs, ES5-style; the header comment documents the API (see `components/rh-ingest.js`, `components/rh-frame.js`). Document new components in `catalog.md` (and keep `docs/catalog.md` equal to it, see Open items).
- Frames are immutable columnar DataFrames (`rh-frame`); types: int, float, bool, datetime (epoch ms UTC), category, text.
- Panels: adapters in `rh-panels` `ADAPTERS` (slots/options/schema/draw). Optional components can self-register an adapter if loaded after rh-panels (see `rh-calendar`).
- **Line endings: source files MUST be LF.** CRLF breaks the e2e byte-for-byte round trip (the HTML parser normalises CRLF inside the embedded bundle). `.gitattributes` enforces `eol=lf` (see Environment notes).
- Bump `RH.APP_VERSION` (rh-core) together with `CHANGELOG.md` for releases.

## Commands (from repo root unless noted)
- Unit: `node tests/test_m1.js`, `test_m2.js`, `test_m3.js`, `test_m5.js`, `test_map.js`, `test_calendar.js`, `test_paste.js`, `test_bind.js`, `test_sources.js`, `test_sqlite.js`
- PLEX: `node tests/test_plex.js`; page build `node build/build_plex.js`; DOM `NODE_PATH=<jsdom> node tests/dom_plex.node.js` (after the build). Reference data: `python tests/make_reference_plex.py` (pandas).
- DOM/e2e (need jsdom + fake-indexeddb on NODE_PATH): `cd tests; node dom_m4.node.js ..; node e2e_m5.node.js ..`
- Build + gate: `cd build; node build.js; node shipping_check.js`
- Local web check (optional, not shipped): `docker compose up` serves the folder at http://localhost:8080 (nginx, no-cache). Real use is file://.

## Environment notes
- It IS a git repo now (earlier notes saying otherwise were stale). Remote `origin` = GitHub above. Work happens on at least two machines, so commit + push at the end of every session.
- Windows checkouts turn files into CRLF. On 2026-11-30 `git status` showed 33 "modified" files that were line-ending noise only (`git diff --ignore-all-space` is empty; HEAD blobs are LF, working copies CRLF, `hub.html` had 4,761 CRLF lines). Fix applied: `.gitattributes` (`* text=auto eol=lf`). After pulling it, run once: `git add --renormalize . && git status` (expect no content changes), then `git config core.autocrlf false` on each machine. Set your editor to LF.
- Node is not on PATH on the Windows machine; Copilot used a portable Node + jsdom + fake-indexeddb in its session folder (not in the repo). jsdom require can take ~75 s (AV scanning); DOM tests are slow, not hung.
- Claude's chat sessions see the project folder READ-ONLY (cannot edit it in place). Claude copies the repo to a temp folder, overlays its new files, runs the tests there (Node 22 and Python/pandas are available in Claude's sandbox; jsdom was installed from npm into a temp folder, not the repo), and delivers files from its scratch folder; the user copies them in. Copilot can edit in place.

## Current state (as of 2026-11-30, HEAD `2c30696` "weekendwork" on main)
- App version 1.0.0 (CHANGELOG "Unreleased" holds the weekend features below).
- Weekend features (all committed in `2c30696`):
  - Per-panel 80-99% confidence level control: `rh-describe` v1.1.0 / `rh-chart` v1.2.0 / `rh-panels` v1.2.0 recalculate mean, median, Pearson and OLS intervals in histogram, scatter, KPI and summary-table panels; achieved median-interval coverage is displayed. Calendar grid scrolls when tall with sticky weekday labels. Tests: `tests/m3_tests.js`, `tests/m4_tests.js`, `tests/test_calendar.js`.
  - Text entry for data: `rh-paste` v1.1.0, editable CSV/TSV/JSON box in the Data section with auto-detection, live row/column counts, JSON validation/formatting, direct JSON ingest. Delimited text is normalised to CSV; JSON kept as `data/data.json`. Ctrl+V on the dropzone still works. Tests: `tests/test_paste.js`.
- `rh-map` v1.2.0: CSV field mapping to typed Frames, multi-file `loadMany`, spec-driven joins (`applyJoins`/`join`, keys may be `{left,right}`), `validate`, `previewJoin`, `combine`, `suggestKeys`. Tests: `tests/test_map.js`.
- Multiple data sources ("combined" model): `manifest.data[0]` = primary (ingest/cleaning/schema applied to the combined table); `data[1..]` = `{id, file:"data/<id>.<ext>", label, ingest:{types}, join:{on:[{left,right}], how:left|inner|outer}}`, joined in order. All panels see one table. UI: "Sources & joins" (`rh-sources` v1.1.0). Tests: `tests/test_sources.js`.
- `rh-calendar` v1.1.0: month/week calendar, events and heat modes, "Calendar" panel adapter. Tests: `tests/test_calendar.js`.
- `rh-bind` v1.1.0: column filter box when >12 columns; edge auto-scroll during drag. Tests: `tests/test_bind.js`.
- Embedded SQLite (merged to main via PR #1): `rh-sqljs` = vendored sql.js 1.17.0 (MIT, wasm inlined as base64, ~958 KB; regenerate with `node build/vendor_sqljs.js <node_modules/sql.js>`, never hand-edit). `rh-sqlite` v1.0.0: read-only in-memory DB, single SELECT/WITH/VALUES only, connection-string parser (rejects server strings), table/SQL dialog. Only the query RESULT ships (`data/<id>.csv` + `sqlite:{db,query,connection?}`); the .db never ships. Each hub/report is ~+960 KB (hub ~1.3 MB). Local refresh (Node 22.5+, not shipped): `node tools/refresh_sqlite.js <reportFolder> [--connection ...] [--dry-run]`. Tests: `tests/test_sqlite.js` + e2e.
- **PLEX Data Clean Up (added 2026-12-21, by Claude; NOT yet in the repo until the user copies it in):** `components/rh-plex.js` v1.0.0 (pure logic, deps rh-core + rh-paste) and the page `plex_cleanup.html` -> built single file `PLEX Data Clean Up.html` (`node build/build_plex.js`, inlines rh-core, rh-paste, rh-plex and runs a shipping scan). Purpose: the user is replacing Tableau; they paste/drop a `WorkQueueExport_*.csv` (or Excel cells) and get rows in the **A&ALogProd 68-column order** to paste into an Excel Online staging table that a Power Automate flow upserts by Claim ID (the FLOW decides insert vs update). Rules, column ownership (source/derived/seed/input/flow), assumptions and the suggested flow shape are in `docs/PLEX Data Clean Up.md`. Reconciliation: optional prior-active Claim IDs + supervisor closure list (Closed, Continued at Auth, Deferred, Returned) -> claims missing from the new export need a supervisor status; the panel shows "Reconciled" only when none need review and no Closed claim is still in the export. Exclusion list sets PL_Excluded/PL_InOrOut. Standalone page, NOT in `build.js` ORDER; `hub.html` links it from a new **Data tools** section (`TOOLS` array in `src/app-boot.js`, styles `.toolgrid/.tool` in `src/app.css`; add one object per new tool; the page file must sit beside hub.html). Do NOT reuse the class `card` for tools: the e2e tests select `.card` globally. Tests: `tests/test_plex.js` (50 groups, 17,340 cells equal to pandas via `tests/make_reference_plex.py`, synthetic data only) and `tests/dom_plex.node.js` (jsdom, 30 checks). Never commit the real WorkQueueExport or A&ALogProduction.xlsx (veteran names, claim and file numbers): tests use synthetic data.
- Build ORDER includes `rh-paste` (after rh-ingest), `rh-map` + `rh-sources` (after rh-frame), `rh-calendar` (after rh-panels). hub.html + SampleReport rebuilt at last build; shipping check recorded PASS.

## Open items
- **Pre-existing test failures (not from PLEX):** `node tests/test_m5.js` (starter layout) and `e2e_m5.node.js` (2 hub tests) fail because the starter report now includes `rh-pareto` (5 panels) while the tests expect 4. Decide whether the tests or the starter should change. (`test_m5` also reports an IndexedDB mismatch unless fake-indexeddb is on NODE_PATH.)
- RESOLVED per user 2026-11-30 (no action needed; if `components/rh-normality.js` and `rh-tests.js` still are not in git, push them from the other machine). Original note: `catalog.md` lists `rh-normality` v1.0.0 and `rh-tests` v1.0.0 (Shapiro-Wilk, Welch/Mann-Whitney/ANOVA/Kruskal-Wallis, chi-square, Fisher...) and `rh-math` 1.1.0 extras (`chi2Sf`, `fSf`, `ncfCdf`), but `components/rh-normality.js` and `components/rh-tests.js` are NOT in the repo (`git ls-files` finds neither) and are not in `build/build.js` ORDER. Either a machine has them uncommitted/unpushed (check the other work location!) or the catalog is ahead of the code. Do not delete the catalog rows until this is settled. Also confirm the tests that exercise them exist.
- `docs/catalog.md` is a stale published copy: it differs from root `catalog.md` (rh-math/rh-describe rows at least). Pick one location (suggest root `catalog.md`, delete the copy or make build copy it).
- Stray duplicates at repo root: `Report Package Format v1.md` + `... - Copy.md`, `ReportHub - Observatory Style Tile v0.1 - Copy.html`, plus the same files in `docs/`. Clean up when convenient.
- `README.md` is out of date (mentions `reports/SampleReport` and `src/` OK, but not paste, sources, sqlite, calendar, docker, or this file).
- Add `.gitignore` (e.g. `tests/out/`, `node_modules/`) if desired.
- **PLEX next steps:** (1) user opens `PLEX Data Clean Up.html` in Chrome and Edge and runs the checklist in `docs/PLEX Data Clean Up.md` (Claude could not view the rendered page; only jsdom was run). (2) User to confirm the assumptions listed in that doc (PL_ReadyToAssign vs PL_AssignmentStatus, PL-Date meaning, state seeding, Y/N vs TRUE/FALSE, attorney-fee phrase list: the log flags "Private Attorney - Fees Payable", not "Attorney Fee Eligible", which never appears in the export). (3) Next data tools: add each as a standalone page + `rh-*` component and one line in `TOOLS`. (4) Build and test the Power Automate flow (design only so far). (5) Real-data sanity: supervisors' closure list format and the prior-active list source (log `PL_InOrOut = IN`) still to be confirmed with real files.
- Browser demo page for `Map.loadMany` with real files through the ingest worker (tests stub ingest).
- Multi-source is one combined table; a per-panel source picker was not built. Field-mapping specs (`Map.apply`) are not persisted in the package.
- Optional UI: mapping screen using `rh-bind` chips/slots. Row cap/warning for join blow-up.
- Calendar: hour grid for week view; local-time option (currently UTC days).
- Manual Chrome/Edge check of the weekend features (paste box, confidence control, scrolling calendar); jsdom is not a browser.

## Log
- 2026-12-21 (Claude, chat): built PLEX Data Clean Up (rh-plex v1.0.0, page, docs, tests; see Current state). All new tests pass in a temp copy of the repo: test_plex 50 groups, dom_plex 30 checks, shipping scan PASS. Real export (156 claims) agreed with an independent Python tally. Files delivered for the user to copy in: components/rh-plex.js, plex_cleanup.html, `PLEX Data Clean Up.html`, build/build_plex.js, docs/PLEX Data Clean Up.md, tests/{test_plex.js,dom_plex.node.js,make_reference_plex.py,reference_plex.json,data_plex_export.csv}, plus updated catalog.md, CHANGELOG.md, tests/README.txt and this file. Hub link added in the same change (src/shell.html, src/app-boot.js, src/app.css; hub.html and reports/SampleReport rebuilt from LF sources; the LF rebuild first reproduced the committed hub.html byte for byte). Not done: the flow, a visual check in a browser.
- 2026-11-30 (Claude): user confirmed the rh-normality/rh-tests catalog discrepancy is resolved; open item marked accordingly.
- 2026-11-30 (Claude, chat, read-only view of repo): reviewed all project files and git state. Findings: repo is git with GitHub remote, `main` == `2c30696`; 33 files show modified only because of CRLF (HEAD is LF); catalog lists rh-normality/rh-tests that are missing from the repo. Delivered updated SHARED_CONTEXT.md, `.gitattributes`, `AGENTS.md`, `CLAUDE.md`, `.github/copilot-instructions.md` for the user to copy in and commit. No code changed. Tests not run (no Node in Claude's sandbox view of the repo).
- 2026-11-29 (user commit `2c30696` "weekendwork"): per-panel confidence controls, rh-paste text entry, calendar scrolling, docker-compose.yaml for local nginx check.
- 2026-11-28 (Copilot): per-panel 80-99% confidence controls for summary/KPI/scatter estimates, achieved median-interval coverage, scrolling calendar grids; model/UI/calendar tests.
- 2026-11-28 (Copilot): `rh-paste` extended to editable CSV/TSV/JSON entry; tests; rebuilt.
- 2026-11-27 (Copilot): released **v1.0.0** (tag `v1.0.0`). `RH.APP_VERSION` in rh-core, shown in hub header, stamped as `meta.app`.
- 2026-11-27 (Copilot, branch greedy): embedded SQLite (rh-sqljs, rh-sqlite, Edit query, tools/refresh_sqlite.js); tests; shipping check PASS.
- 2026-11-27 (Copilot): multiple data sources joined into one table (rh-map combine/suggestKeys, rh-sources, config validation); tests.
- 2026-11-27 (Copilot): rh-paste (paste from Excel) + rh-bind filter/auto-scroll; tests; shipping check PASS.
- 2026-11-27 (Copilot): added `rh-calendar` + panel adapter + tests; fixed CRLF in new files.
- 2026-11-27 (Copilot): `rh-map` validate/previewJoin/loadMany; added to build ORDER.
- 2026-11-27 (Copilot): added `rh-map` component and test; created this file.

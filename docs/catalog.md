# Report Hub component catalog

Version 0.1 (M1). Every component: zero dependencies beyond those listed, works under file://, Chrome/Edge only.

| Component | Ver | Purpose | Depends on | Key API | Known limits |
|---|---|---|---|---|---|
| rh-core | 1.1.0 | Namespace, registry, event bus, escape/safeUrl, stable JSON, SHA-256, CRC-32, base64, UTF-8 | none | `RH.register/get/list/on/emit`, `escapeHtml`, `safeUrl`, `stableStringify`, `sha256Hex`, `crc32`, `b64encode/decode`, `utf8/unutf8`, `sha256HexAsync` (native, for large files) | SHA-256 is synchronous: ~1.3 s per 50 MB on the Node test machine (run in a worker for larger files). base64 decode ~2.6 s per 50 MB. |
| rh-config | 1.1.0 | Versioned manifest: defaults, migrations, validation, deterministic serialization, manifest.js mirror | rh-core | `defaults` (now includes `summary: []`), `migrate`, `fillDefaults`, `validate`, `serialize`, `toMirrorJs`, `fromWindow`, `addMigration` | Validation is structural only; component option schemas are validated by each component. Newer formatVersion is rejected, not guessed. |
| rh-package | 1.1.0 | Build/parse the report folder, store-only ZIP writer, ZIP reader (store+deflate), folder read/write, drag-drop open | rh-core, rh-config | `buildFiles` (`appHtml` may be a function of the final manifest/files), `parseFiles`, `zipStore`, `unzip`, `saveFolder`, `openFolder`, `openFiles` | Mirrors skipped above 100 MB raw. Folder picker needs a click each session (handle persistence not yet implemented). No ZIP64 (4 GB / 65,535 entries). `showDirectoryPicker` on file:// is Chromium-only. |
| rh-ui | 1.0.0 | Theme (auto/light/dark + token overrides), toast, confirm modal, drop guard | rh-core | `initTheme`, `setTheme`, `getTheme`, `toast`, `confirm`, `guardDrops` | Browser only (needs DOM). Tokens must match `--[\w-]+`. |
| rh-worker | 1.0.0 | Run a self-contained function in an inline Blob Web Worker (file:// safe) with progress + transferables; main-thread fallback | rh-core | `run(fn,args,{deps,transfer,onProgress})`, `buildSource`, `runLocal` | One worker per task (no pool reuse yet). `fn` must be self-contained (no closures). Real-Worker behavior must be checked in Chrome/Edge (tests emulate the worker scope in Node). |
| rh-ingest | 1.0.0 | Streaming CSV/TSV/JSON/NDJSON to typed columns; delimiter/BOM/CRLF handling; type inference; dropzone | rh-core, rh-worker (rh-frame optional) | `load(file,{delimiter,header,sampleRows,missing,types,maxRows},onProgress)`, `mountDropzone`, `createIngestor` | **No XLSX yet** (planned `rh-xlsx`). Columns fully in memory: about 1-2M rows x 20 cols. ISO dates only (US m/d/y stays text). Type change = re-parse the file. Category with >2000 levels demotes to text. |
| rh-frame | 1.0.0 | Columnar DataFrame (pandas as spec): select/filter/sort, missing values, groupby/agg, pivot, merge, resample, rolling, CSV export | rh-core | `fromColumns/fromRows/fromObject`, `groupby().agg()`, `pivot`, `merge`, `resample`, `rolling`, `fillna`, `dropna`, `sortBy`, `toCSV` | Single-threaded. merge: inner/left/outer (right = swap args), missing keys never match (pandas matches NaN to NaN). resample rules: H, D, W (Monday start), MS. rolling is O(n x window). |
| rh-profile | 1.0.0 | Column profiling, quality flags and score, editable schema table | rh-core, rh-frame | `profile`, `applyCoerced`, `defaultSchema`, `quantile`, `renderSchemaTable`, `renderQuality` | Duplicate-row check skipped >500k rows. Profiling 500k x 8 takes ~4 s on the main thread (move to worker later). Quality score is a triage hint. |
| rh-math | 1.0.0 | Special functions and distributions: lgamma, incomplete gamma/beta, erf, normal, Student t (cdf, sf, quantile), chi-square, F, binomial | rh-core | `tCdf/tSf/tInv`, `normCdf/normInv`, `chi2Cdf`, `fCdf`, `binomCdf`, `ibeta`, `gammaP/Q`, `lgamma` | Rel. error < 1e-10 vs SciPy on tested grids (typically 1e-14). t quantile by bisection (about 50 evaluations). |
| rh-describe | 1.0.0 | Summary stats with CIs (mean t-CI, distribution-free median CI), group summaries, NumPy-rule histogram bins, Pearson/Spearman with CIs and p, OLS with CIs and CI band, assumption chips | rh-core, rh-math (rh-frame for `byGroup`) | `summarize`, `byGroup`, `histogram`, `correlation`, `linreg`, `rank`, `assumptionChips`, `renderTable`, `renderChips` | No hypothesis tests between groups yet (planned rh-tests). Mean CI assumes near-normal sampling distribution (flags fire for n<30 and |skew|>1). Spearman CI is the Bonett-Wright approximation. |
| rh-chart | 1.0.0 | Native-SVG histogram, scatter (OLS fit + CI band; density grid above 20k points), line (time/number axis, rolling overlay, LTTB) with tooltips; responsive; theme-aware | rh-core, rh-describe | `histogram(el,opts)`, `scatter(el,opts)`, `line(el,opts)`, `niceTicks`, `timeTicks`, `lttb`, `bin2d`, `*Svg` builders | Every downsampling step is stated in the caption. Line gaps use a straight LTTB on finite points. Time ticks are UTC. Touch hover not implemented. |
| rh-values | 1.0.0 | Live value registry plus number/CI/date formatting | rh-core | `set/get/meta/subscribe/paths/format` | In-memory only (not persisted; recomputed on load). |
| rh-kpi | 1.0.0 | KPI card (value, unit, delta, sparkline, caption) bound to rh-values | rh-core, rh-values | `render(el,{label,value|path,format,unit,delta,spark,caption})`, `sparkSvg` | Sparkline is min-max scaled (no axis). |
| rh-narrative | 1.0.0 | Editable narrative with `{{path|format}}` tokens, XSS-safe rendering, missing-value chips | rh-core, rh-values | `render`, `resolve`, `tokens`, `toHtml`, `insertToken` | Template is plain text (no rich formatting). Token drag-and-drop arrives with rh-bind (M4). |
| rh-grid | 1.0.0 | 12-column report layout: drag-to-reorder (handle), resize (3-12), add (drop palette card), remove; keyboard parity; manifest-shaped layout items | rh-core | `mount(el,{layout,render,defaults,title,onChange})` -> `getLayout/add/remove/move/setSpan/update/getInstance`; pure `moveItem/dropIndex/insertAt/removeItem/setSpan/stepSpan/newId` | Mouse drag only (HTML5 DnD); no touch drag in v1 (keyboard and select work on tablets). Panels are never re-rendered on move, so state is kept. |
| rh-bind | 1.0.0 | Typed drag-and-drop: column chips -> slots (type-checked during the drag and on drop), palette cards, value chips -> narrative; select/keyboard fallback everywhere | rh-core (rh-ui optional) | `slot`, `columnChips`, `palette`, `valueChips`, `acceptValues`, `accepts`, `compatible`, `autoBind`, `MIME` | Browsers hide drag payloads until drop, so the column type is also carried in the MIME type (`application/x-rh-coltype-<type>`). Drag between browser windows is not supported. |
| rh-panels | 1.0.0 | Adapters that bind slots to components (histogram, scatter, line, KPI, summary table, narrative); publishes statistics to rh-values; handles missing/removed columns | rh-describe, rh-chart, rh-values, rh-kpi, rh-narrative, rh-bind, rh-frame | `list`, `defaults`, `render(panel,body,api,env)`, `publish`, `ADAPTERS` | First-fit auto-binding is a convenience, not a recommendation: always check the chosen columns. |
| rh-clean | 1.0.0 | Replayable cleaning recipe (dedupe, dropna, fillna, dropOutliers) with per-step row log and a small editor | rh-core, rh-frame | `apply(frame,ops)`, `validate`, `describe`, `render(el,frame,ops,onChange)` | Four ops only (no filter/rename/derive yet). dedupe keys are strings (fine to ~1M rows). |
| rh-store | 1.0.0 | Report library in IndexedDB (memory fallback): list/get/put/remove whole packages with typed-array bytes | rh-core | `list`, `get`, `put`, `remove`, `mode` | Per browser profile (file:// pages share it); can be cleared by the browser; quota errors surface as a readable message. It is a cache: export a folder for a durable copy. |
| rh-sample | 1.0.0 | Deterministic synthetic clinic data (no real data) | rh-core | `csv(opts)`, `file(opts)` | Demo data only. |
| rh-export | 1.0.0 | Assembles report.html / standalone HTML from the running page's own inert parts; folder files; downloads; print | rh-core, rh-config, rh-package | `readParts`, `assemble`, `folderHtml`, `folderFiles`, `standaloneHtml`, `download`, `print` | Standalone embeds data as base64 (about +33%); refuses datasets above the 100 MB mirror cap. Embedded text has `</script` and `<!--` neutralised. |
| (app shell) src/app-boot.js | 1.0.0 | Wires everything: hub (list, new, sample, import folder/zip/files/drop, open, export, duplicate, delete) and the report page (header, ingestion, analysis grid, summary grid, export) | all | not reusable | Single primary dataset per report in v1 (extra data entries are kept but not analysed). Folder import by drop needs Chromium's directory entries; picker/zip also supported. |

## Usage example
```html
<script src="components/rh-core.js"></script><script src="components/rh-config.js"></script>
<script src="components/rh-package.js"></script><script src="components/rh-ui.js"></script>
<script>
  const pkg = { manifest: RH.get("rh-config").defaults({title:"Demo"}), files: {} };
  RH.get("rh-ui").initTheme(pkg.manifest.theme);
  RH.get("rh-package").saveFolder(pkg);   // picker, else .zip download
</script>
```

## Verification (M1)
- sha256, crc32, base64: 9 vectors (incl. 55/56/63/64/65-byte padding boundaries, Unicode, 100 KB random) vs Python `hashlib`/`zlib`/`base64`. Tolerance: exact equality.
- JS-written ZIP accepted by Python `zipfile.testzip()` (CRC OK); Python deflate ZIP read by JS `unzip`.
- Round trip: export -> import -> export byte-identical for all 9 files; unknown manifest keys preserved.
- Check yourself: `certutil -hashfile data\clinic.csv SHA256` (Windows) must equal `data[].sha256` in manifest.json. Excel not applicable (no statistics yet).

## Verification (M2) - pandas 2.3.3 / NumPy 2.2 as reference, tolerance 1e-9 relative (observed max 1.2e-12)
- Dataset: 2,000 rows (quoted commas, quotes, embedded newlines, leading-zero codes, ~3% missing). Types, missing counts, unique counts agree with pandas.
- CSV (LF and CRLF), TSV, JSON, NDJSON agree; 7-byte chunk slicing gives identical columns.
- Profile: mean, sd, median, Q1, Q3, min, max, skew (G1), excess kurtosis (G2), IQR outlier count vs pandas.
- Frame: groupby (1 and 2 keys; count,size,mean,median,std,min,max,sum,nunique), pivot_table, merge inner/left/outer, resample D/W-MON/MS (empty bins kept), rolling mean/std/max (+min_periods), fillna mean/median/ffill/bfill, dropna, stable sort - all vs pandas.
- Performance (Node 22, one core): 500k rows x 8 cols, 29 MB: ingest 2.9 s, profile 4.1 s, groupby 0.4 s.
- Check yourself in Excel: AVERAGE, STDEV.S, MEDIAN, QUARTILE.INC (= linear interpolation), SKEW (= G1), KURT (= G2).

## Verification (M3) - SciPy 1.15.3 / NumPy 2.2.6 / pandas 2.3.3
- rh-math: 214 reference points (lgamma, incomplete gamma/beta, erf, normal cdf/ppf, t cdf/ppf for df 1..1e5, chi-square, F, binomial). Max relative error about 1e-13 (tInv df=1e5 fixed by a Stirling-difference prefactor).
- rh-describe vs SciPy: mean, SD, SE (=`sem`), t CI (=`t.interval`), skew, kurtosis, quartiles, outlier counts, 90% and 95% levels, group summaries, 5 edge samples (n=5, 12 with NaN, 29, 31, 200). Median CI coverage checked against `binom.cdf` (definition documented in the file header; coverage is reported with each result, 93.7-98.8% in the tests).
- Histogram: NumPy `histogram_bin_edges` + `histogram`, rules fd/sturges/scott/sqrt/rice/10 on 5 datasets (incl. ties, constant, n=7): edges to 1e-12, counts exact.
- Correlation: `pearsonr` (+ `confidence_interval`), `spearmanr`; Spearman CI is Bonett-Wright computed independently in Python. Regression: `linregress` slope, intercept, both SEs, p, CIs and CI band at 3 x values; n=1,940 and n=12.
- Chart numerics: LTTB indices identical to a reference implementation; bin2d identical to `histogram2d`; ticks/time ticks property-tested; SVG output scanned for NaN/undefined/Infinity; downsampling, density mode and gap handling asserted.
- DOM smoke test in jsdom (not a browser): the M3 demo loads synthetic data, renders KPIs, 3 charts, tables, chips and a live narrative; switching roles and editing the narrative work with no page errors.
- Excel: `=T.INV.2T`, `=AVERAGE`, `=STDEV.S`, `=QUARTILE.INC`, `=SKEW`, `=KURT`, `=SLOPE`, `=INTERCEPT`, `=CORREL`, `=RSQ`, `=STEYX` (= sigma).

## Verification (M4)
- Pure logic (no DOM): layout move/insert/remove/resize, drop-index arithmetic proven for all 24 (dragged, target, before/after) combinations, type-acceptance rules, auto-binding, and layout -> manifest -> validate -> serialize -> migrate round trip (byte-identical text, bindings and options preserved).
- Simulated drag-and-drop on a real DOM (jsdom and test_m4.html): palette drop on empty grid and between panels with before/after indicators; panel reorder with DOM/layout agreement and charts not re-rendered; self-drop no-op; keyboard move/resize/delete with clamping; slot rejection of wrong column types with reason and no change; accepted drops rebind, persist to layout and redraw; select fallback; multi-column slot; option change redraw; narrative token insertion with live value; data swap rebinding; remount from manifest layout.
- 21 tests pass. jsdom is not a browser: real drag gestures, painting and layout must be checked in Chrome/Edge with m4_demo.html (checklist in the delivery notes).

## Verification (M5)
- rh-clean vs pandas (2,080-row file with 80 injected duplicates): dedupe (all columns and subset), dropna (any/all/subset), IQR outlier removal, a chained recipe (rows, mean, SD) and dedupe+fillna(mean): exact counts, statistics within 1e-9.
- rh-store: put/list/get/update/remove, 5 MB typed-array blob intact (fake-indexeddb in Node).
- End-to-end in jsdom (not a browser), 15 checks: hub empty state; sample report ingest -> clean (1,512 -> 1,500 -> 1,459) -> starter report with live charts, KPIs and narrative; edit/view toggle and print CSS; save to library; reopen; folder export (zip fallback) contents; Config JSON, cleaned CSV, print; standalone HTML has no external script elements and re-opens identically; the shipped SampleReport folder opens from file:// in view mode with data from its mirror and is NOT dirty; re-export without edits reproduces all 6 files byte-for-byte; import folder (map of files) and zip; bad import refused with a message; missing-data banner; replacing data rebuilds the starter report and a type change re-parses.
- Shipping gate (build/shipping_check.js, output in docs/shipping-check.txt): 32 files scanned, PASS.

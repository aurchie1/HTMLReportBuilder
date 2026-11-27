# Report Package Format v1 (folder)

A report is ONE folder. It opens by double-clicking `report.html` (file://, Chrome/Edge, no server).

```
MyReport/
  report.html        self-contained app: components + theme inlined (no external refs)
  manifest.json      canonical, human-readable: settings, layout, schema, theme, versions
  manifest.js        auto-generated mirror: `window.__RH_MANIFEST__ = {...}`  (see why below)
  data/
    clinic.csv       raw data as the user supplied it (source of truth)
    clinic.rhdata.js OPTIONAL generated mirror for zero-click reopen (see below)
  README.txt         how to reopen / re-export
```

## Why the mirrors exist (hard browser constraint)
Chrome/Edge block `fetch()` and XHR of sibling files from file://. `<script src>` is allowed.
So:
- `manifest.js` is loaded with a `<script>` tag -> report opens with its layout/settings instantly.
- Data reopens in one of three ways, in this order:
  1. `data/*.rhdata.js` mirror (script-tag loadable; holds the raw file as base64 + sha256). Zero clicks. Raw-bytes mirrors keep the CSV as the single source of truth; a columnar mirror may come with M2.
     Practical size ceiling about 50-100 MB per file; larger data falls through to 2.
  2. "Reconnect folder" button -> `showDirectoryPicker()` reads `data/` directly (one click per session;
     the handle is remembered in IndexedDB where the browser allows, re-prompts otherwise).
  3. Drag the CSV/folder onto the page.
- Data is verified against `manifest.data[].sha256`; mismatch shows a warning chip, never silent.

## manifest.json
```json
{
  "format": "rh-package", "formatVersion": 1,
  "meta": { "title": "", "version": "0.1.0", "author": "", "generated": "ISO-8601", "source": "", "app": "Report Hub 1.0.0" },
  "theme": { "mode": "auto", "tokens": { "--accent": "#2dd4bf" } },
  "components": { "rh-histogram": "1.0.0", "rh-describe": "1.0.0" },
  "data": [ { "id": "clinic", "file": "data/clinic.csv", "mirror": "data/clinic.rhdata.js",
              "rows": 1200, "sha256": "", "schema": [ { "name": "wait_min", "type": "float", "role": "measure" } ],
              "cleaning": [ { "op": "dropna", "cols": ["wait_min"] } ] } ],
  "summary": [ ],  "layout": [ { "id": "p1", "component": "rh-kpi", "span": 3, "order": 0,
                "options": {}, "bindings": { "value": "clinic.wait_min" } } ],
  "narrative": [ { "id": "n1", "html": "Median wait was {{p1.median}} min" } ]
}
```

## Round-trip rule
export(import(folder)) is byte-identical for manifest.json (stable key order, 2-space indent) and data files;
manifest.js / *.rhdata.js are regenerated deterministically. Unknown keys are preserved (forward compatibility);
`formatVersion` bumps run through `rh-config` migrations.

## Export controls in report.html
Save folder (showDirectoryPicker, writes all files) | fallback: download as a .zip built by an in-house store-only
zip writer | Config JSON | Data CSV | Print/PDF.


## Additions in the shipped implementation (M5)
- `summary` is a second layout-shaped list (key-findings panels: KPIs, narrative) rendered above Export; `layout` holds the analysis panels. Same item schema: `{id, component, span, order, options, bindings}`.
- `data[0]` (the primary dataset) also carries `ingest.types` (user type overrides, applied by re-parsing), `cleaning` (rh-clean recipe), `schema` (name/type/role/include/label), `rows`, `bytes`, `sha256`, `mirror`.
- Page modes: `report.html` has `<meta name="rh-mode" content="report">` and opens its own manifest (loaded by `<script src="manifest.js">` plus `<script src="data/<id>.rhdata.js">`). `hub.html` has mode `hub`. Both are the same bundle.
- Standalone export: one HTML file, `<script id="rh-embedded">` carries manifest.js and every data mirror inline.
- `meta.app` (optional) names the Report Hub release that created or last edited the report; set alongside `meta.generated`.
- `meta.generated` changes only when the report is edited, so re-exporting an unedited report is byte-identical (verified).

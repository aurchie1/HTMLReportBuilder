# Report Hub

Offline, dependency-free report builder for Chrome/Edge. Open `hub.html` (double-click).

- `hub.html` .............. the hub: create / import / open / export reports (stored in this browser; export a folder for a durable copy)
- `reports/SampleReport/` . a complete report package: double-click `report.html`
- `components/` ........... the reusable components (one file each, header documents API and limits)
- `docs/` ................. `catalog.md` (component catalog + verification), `Report Package Format v1.md`, `shipping-check.txt`, style tile
- `m2_demo.html` `m3_demo.html` `m4_demo.html` .. milestone demos (ingestion, analysis, drag-and-drop)
- `tests/` ................ Node/Python/browser tests (see tests/README.txt). Build-time only.
- `src/`, `build/` ........ app shell sources and the build tool (`node build/build.js`, `node build/shipping_check.js`). Build-time only; Node is not needed to USE reports.

Rebuild after changing a component or src file:  cd build && node build.js && node shipping_check.js

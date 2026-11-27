/*!
 * rh-sample v1.0.0  (Report Hub)
 * Deterministic synthetic clinic data for demos, tests and the sample report. No real data.
 * Dependencies: rh-core.
 *
 * API
 *   Sample.csv({n:1500, seed:2026, duplicates:12, missing:0.03}) -> CSV text with columns ts, clinic, volume, wait_min
 *     (wait rises with volume and by clinic; right-skewed; `missing` fraction of wait_min blank; first `duplicates` rows repeated at the end)
 *   Sample.file(opts) -> File named synthetic_clinic.csv
 */
(function (root) {
  "use strict";
  var RH = root.RH;
  if (!RH || !RH.core) throw new Error("rh-sample requires rh-core");
  function csv(o) {
    o = o || {}; var n = o.n || 1500, s = o.seed == null ? 2026 : o.seed, dups = o.duplicates == null ? 12 : o.duplicates, miss = o.missing == null ? 0.03 : o.missing;
    function r() { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }
    function nz() { return Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r()); }
    var rows = ["ts,clinic,volume,wait_min"], t0 = Date.UTC(2024, 0, 1), cl = ["A", "B", "C"], i, t = t0;
    for (i = 0; i < n; i++) {
      var v = 20 + Math.floor(r() * 60), c = Math.floor(r() * 3), w = Math.exp(2.4 + 0.012 * v + 0.15 * c + 0.45 * nz());
      t += 3600e3 * (1 + Math.floor(r() * 3));
      rows.push(new Date(t).toISOString().slice(0, 19) + "Z," + cl[c] + "," + v + "," + (r() < miss ? "" : w.toFixed(3)));
    }
    for (i = 1; i <= dups && i < rows.length; i++) rows.push(rows[i]);
    return rows.join("\n") + "\n";
  }
  RH.register({ name: "rh-sample", version: "1.0.0", deps: ["rh-core"], api: { csv: csv, file: function (o) { return new root.File([csv(o)], "synthetic_clinic.csv"); } } });
})(typeof window !== "undefined" ? window : globalThis);

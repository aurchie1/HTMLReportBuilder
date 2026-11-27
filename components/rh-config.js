/*!
 * rh-config v1.1.0  (Report Hub)
 * Versioned manifest: defaults, forward-compatible merge, migrations, validation,
 * deterministic serialization, and the manifest.js mirror used for file:// loading.
 * Generalized from the BrokerBridge pattern (deepMerge / migrateConfig / loadConfig).
 * Dependencies: rh-core.
 *
 * API
 *   Config.FORMAT_VERSION                       -> current integer (1)
 *   Config.defaults(meta?)                      -> fresh empty manifest
 *   Config.migrate(manifest)                    -> manifest at FORMAT_VERSION (never mutates input)
 *   Config.fillDefaults(manifest)               -> adds MISSING keys only; unknown keys preserved
 *   Config.validate(manifest)                   -> {ok, errors[], warnings[]}
 *   Config.serialize(manifest)                  -> stable JSON text (manifest.json)
 *   Config.toMirrorJs(manifest)                 -> text of manifest.js
 *   Config.fromWindow()                         -> manifest from window.__RH_MANIFEST__ or null
 *   Config.addMigration(fromVersion, fn)        -> register migration fromVersion -> fromVersion+1
 *
 * Usage
 *   var m = RH.get("rh-config").migrate(JSON.parse(text));
 */
(function (root) {
  "use strict";
  var RH = root.RH;
  if (!RH || !RH.core) throw new Error("rh-config requires rh-core");

  var FORMAT = "rh-package", FORMAT_VERSION = 1;
  var migrations = {};          // {fromVersion: fn(manifest) -> manifest}

  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function isObj(v) { return v && typeof v === "object" && !Array.isArray(v); }

  /* Adds keys missing from `target` using `defs`; never overwrites, never removes unknown keys. */
  function fillInto(target, defs) {
    Object.keys(defs).forEach(function (k) {
      if (target[k] === undefined) target[k] = clone(defs[k]);
      else if (isObj(target[k]) && isObj(defs[k])) fillInto(target[k], defs[k]);
    });
    return target;
  }

  function defaults(meta) {
    return {
      format: FORMAT, formatVersion: FORMAT_VERSION,
      meta: Object.assign({ title: "Untitled report", version: "0.1.0", author: "", generated: "", source: "" }, meta || {}),
      theme: { mode: "auto", tokens: {} },
      components: {},
      data: [],
      summary: [],
      layout: [],
      narrative: []
    };
  }

  function fillDefaults(m) { return fillInto(clone(m), defaults()); }

  function addMigration(from, fn) { migrations[from] = fn; }

  /* v0 -> v1: pre-release manifests used `settings.theme` string and `panels` instead of `layout`. */
  addMigration(0, function (m) {
    var n = clone(m);
    if (n.panels && !n.layout) { n.layout = n.panels; delete n.panels; }
    if (n.settings && typeof n.settings.theme === "string") {
      n.theme = n.theme || { mode: n.settings.theme, tokens: {} };
      delete n.settings.theme;
      if (!Object.keys(n.settings).length) delete n.settings;
    }
    n.format = FORMAT; n.formatVersion = 1;
    return n;
  });

  function migrate(m) {
    if (!isObj(m)) throw new Error("manifest must be an object");
    var cur = clone(m), v = typeof cur.formatVersion === "number" ? cur.formatVersion : 0;
    if (v > FORMAT_VERSION) throw new Error("manifest formatVersion " + v + " is newer than this hub (" + FORMAT_VERSION + ")");
    while (v < FORMAT_VERSION) {
      if (!migrations[v]) throw new Error("no migration from formatVersion " + v);
      cur = migrations[v](cur); v = cur.formatVersion;
    }
    return fillDefaults(cur);
  }

  function validate(m) {
    var errors = [], warnings = [];
    if (!isObj(m)) return { ok: false, errors: ["manifest is not an object"], warnings: warnings };
    if (m.format !== FORMAT) errors.push("format must be '" + FORMAT + "'");
    if (m.formatVersion !== FORMAT_VERSION) errors.push("formatVersion must be " + FORMAT_VERSION);
    if (!isObj(m.meta) || !m.meta.title) errors.push("meta.title is required");
    if (!Array.isArray(m.data)) errors.push("data must be an array");
    else {
      var ids = {};
      m.data.forEach(function (d, i) {
        if (!d.id || !/^[A-Za-z0-9_-]+$/.test(d.id)) errors.push("data[" + i + "].id must match [A-Za-z0-9_-]+");
        else if (ids[d.id]) errors.push("duplicate data id '" + d.id + "'"); else ids[d.id] = 1;
        if (!d.file || /(^|\/)\.\.(\/|$)|^\/|\\|:/.test(d.file)) errors.push("data[" + i + "].file must be a safe relative path");
        else if (!/^data\//.test(d.file)) warnings.push("data[" + i + "].file is outside data/");
        if (!d.sha256) warnings.push("data[" + i + "] has no sha256 (integrity unchecked)");
        if (d.sqlite != null && (typeof d.sqlite !== "object" || typeof d.sqlite.db !== "string" || typeof d.sqlite.query !== "string")) errors.push("data[" + i + "].sqlite needs string db and query");
        if (i > 0 && d.join != null) {
          if (typeof d.join !== "object" || !Array.isArray(d.join.on)) errors.push("data[" + i + "].join.on must be an array of {left, right} key pairs");
          else if (d.join.on.some(function (k) { return !k || typeof k.left !== "string" || typeof k.right !== "string"; })) errors.push("data[" + i + "].join.on entries need string left and right column names");
          if (d.join && typeof d.join === "object" && d.join.how != null && ["left", "inner", "outer"].indexOf(d.join.how) < 0) errors.push("data[" + i + "].join.how must be left, inner or outer");
        }
      });
    }
    ["layout", "summary"].forEach(function (key) {
      if (!Array.isArray(m[key])) { errors.push(key + " must be an array"); return; }
      var pid = {};
      m[key].forEach(function (p, i) {
        if (!p.id) errors.push(key + "[" + i + "].id is required");
        else if (pid[p.id]) errors.push("duplicate panel id '" + p.id + "' in " + key); else pid[p.id] = 1;
        if (!p.component) errors.push(key + "[" + i + "].component is required");
        if (p.span != null && [1,2,3,4,5,6,7,8,9,10,11,12].indexOf(p.span) < 0) errors.push(key + "[" + i + "].span must be 1-12");
      });
    });
    if (isObj(m.theme) && ["auto","light","dark"].indexOf(m.theme.mode) < 0) errors.push("theme.mode must be auto|light|dark");
    return { ok: errors.length === 0, errors: errors, warnings: warnings };
  }

  function serialize(m) { return RH.stableStringify(m, 2) + "\n"; }
  function toMirrorJs(m) { return "/* generated by Report Hub - do not edit; manifest.json is canonical */\nwindow.__RH_MANIFEST__ = " + RH.stableStringify(m, 2) + ";\n"; }
  function fromWindow() { return root.__RH_MANIFEST__ ? migrate(root.__RH_MANIFEST__) : null; }

  RH.register({
    name: "rh-config", version: "1.1.0", deps: ["rh-core"],
    api: { FORMAT_VERSION: FORMAT_VERSION, defaults: defaults, migrate: migrate, fillDefaults: fillDefaults,
           validate: validate, serialize: serialize, toMirrorJs: toMirrorJs, fromWindow: fromWindow, addMigration: addMigration }
  });
})(typeof window !== "undefined" ? window : globalThis);

/*!
 * rh-templates v1.0.0  (Report Hub)
 * Starter reports shipped inside hub.html. build.js reads templates/<name>/{manifest.json,sample.csv} and calls add().
 * Dependencies: rh-core, rh-config, rh-ingest, rh-profile, rh-panels, rh-store.
 *
 * API
 *   Templates.add([{id, manifest:{name,description,title,dataId,cleaning}, csv}])
 *   Templates.list() -> [{id,name,description}]
 *   Templates.build(id) -> Promise<{manifest, files}>   report package; starter panels are derived from the data
 *   Templates.create(id) -> Promise<storeId>            saves the new report to the hub library (rh-store)
 * Hub UI: in hub mode a "New from template" bar is inserted above #cards; creating reloads the hub list.
 */
(function (root) {
  "use strict";
  var RH = root.RH;
  if (!RH || !RH.get("rh-store")) throw new Error("rh-templates requires rh-core, rh-config, rh-ingest, rh-profile, rh-panels and rh-store");
  var items = [];
  function add(list) { (list || []).forEach(function (t) { items = items.filter(function (x) { return x.id !== t.id; }); items.push(t); }); }
  function find(id) { var t = items.filter(function (x) { return x.id === id; })[0]; if (!t) throw new Error("Unknown template: " + id); return t; }
  function list() { return items.map(function (t) { return { id: t.id, name: t.manifest.name || t.id, description: t.manifest.description || "" }; }); }
  function build(id) {
    var t = find(id), tm = t.manifest, Cfg = RH.get("rh-config"), Ing = RH.get("rh-ingest"), Pr = RH.get("rh-profile"), P = RH.get("rh-panels"), bytes = RH.utf8(t.csv), path = "data/" + tm.dataId + ".csv";
    return Ing.load(new root.File([bytes], tm.dataId + ".csv"), {}).then(function (res) {
      var cols = res.frame.cols.map(function (c) { return { name: c.name, type: c.type }; }), st = P.starter(cols), prof = Pr.applyCoerced(Pr.profile(res.frame), res.columns, res.frame.nrows);
      var m = Cfg.defaults({ title: tm.title || tm.name, version: "1.0.0", author: "", generated: new Date().toISOString(), source: "template: " + (tm.name || id), app: "Report Hub " + RH.APP_VERSION });
      m.theme = { mode: "auto", tokens: {} };
      m.data.push({ id: tm.dataId, file: path, rows: res.frame.nrows, ingest: { types: {} }, cleaning: JSON.parse(JSON.stringify(tm.cleaning || [])), schema: Pr.defaultSchema(prof) });
      m.summary = tm.summary || st.summary; m.layout = tm.layout || st.layout;
      m.components = Object.fromEntries(RH.list().map(function (c) { return [c.name, c.version]; }));
      var v = Cfg.validate(m); if (!v.ok) throw new Error("Template '" + id + "' is invalid: " + v.errors.join("; "));
      var files = {}; files[path] = bytes; return { manifest: m, files: files };
    });
  }
  function create(id) { var St = RH.get("rh-store"); return build(id).then(function (p) { return St.put({ id: null, manifest: p.manifest, files: p.files }); }); }
  function mountUI() {
    var doc = root.document; if (!doc || !doc.querySelector) return;
    var mm = doc.querySelector('meta[name="rh-mode"]'); if (mm && mm.content === "report") return;
    var n = 0, iv = setInterval(function () {
      var c = doc.getElementById("cards");
      if (c && c.parentNode) { clearInterval(iv); bar(doc, c); } else if (++n > 100) clearInterval(iv);
    }, 100);
  }
  function bar(doc, cards) {
    var l = list(); if (!l.length || doc.getElementById("rh-tpl-bar")) return;
    var b = doc.createElement("div"); b.id = "rh-tpl-bar"; b.className = "row"; b.style.margin = "0 0 12px";
    var sel = doc.createElement("select"); sel.setAttribute("aria-label", "Template");
    l.forEach(function (t) { var o = doc.createElement("option"); o.value = t.id; o.textContent = t.name + (t.description ? " - " + t.description : ""); sel.appendChild(o); });
    var btn = doc.createElement("button"); btn.className = "btn pri"; btn.textContent = "New from template";
    btn.onclick = function () { btn.disabled = true; create(sel.value).then(function () { root.location.reload(); }, function (e) { btn.disabled = false; root.alert("Could not create the report: " + (e.message || e)); }); };
    b.appendChild(sel); b.appendChild(btn); cards.parentNode.insertBefore(b, cards);
  }
  RH.register({ name: "rh-templates", version: "1.0.0", deps: ["rh-core", "rh-config", "rh-ingest", "rh-profile", "rh-panels", "rh-store"], api: { add: add, list: list, build: build, create: create } });
  mountUI();
})(typeof window !== "undefined" ? window : globalThis);

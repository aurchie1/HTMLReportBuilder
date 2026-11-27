/*!
 * rh-sources v1.1.0  (Report Hub)
 * Editor for a report's data sources: the primary file plus extra sources joined onto it ("combined" model: every panel
 * uses the one combined table). Shows each join's keys, type and match report, so problems are visible before analysis.
 * Dependencies: rh-core.  Pairs with rh-map (Map.combine produces the `steps` this renders).
 *
 * DOM
 *   Sources.render(el, {
 *       primary: {id, label, rows, cols, sql?},               label = what the user loaded (file name or "pasted data"); sql = SQLite query text
 *       extras:  [{id, label, rows, cols, join:{on:[{left,right}], how}, sql?}],
 *       steps:   Map.combine(...).steps                       (same order as extras)
 *       result:  {rows, cols}                                 the combined table
 *       onJoin(id, join), onRemove(id), onSql?(id) })  -> {destroy()}     onSql set: SQLite sources get an "Edit query" button
 * Pure
 *   Sources.describe(step, label) -> {level:"ok"|"warn"|"bad", text}   one-line plain-English join report
 *   Sources.HOW -> [[value, label]]
 */
(function (root) {
  "use strict";
  var RH = root.RH;
  if (!RH || !RH.core) throw new Error("rh-sources requires rh-core");
  var esc = RH.escapeHtml;
  var HOW = [["left", "Keep every row of the table above (left join)"], ["inner", "Keep only rows that match (inner join)"], ["outer", "Keep all rows from both (outer join)"]];

  function n(x) { return Number(x).toLocaleString(); }
  function plural(k, w) { return n(k) + " " + w + (k === 1 ? "" : "s"); }
  function describe(st, label) {
    if (!st) return { level: "bad", text: "not joined" };
    if (st.error) return { level: "bad", text: "Not joined: " + st.error };
    var r = st.report, bits = [], level = "ok";
    bits.push(n(st.rowsBefore) + " → " + plural(st.rowsAfter, "row"));
    if (r.leftKeysUnmatched) bits.push(plural(r.leftKeysUnmatched, "key") + " above had no match in " + label);
    if (r.rightKeysUnmatched) bits.push(plural(r.rightKeysUnmatched, "key") + " in " + label + " matched nothing");
    if (r.rightDuplicateRows) { level = "warn"; bits.push(plural(r.rightDuplicateRows, "repeated key") + " in " + label + ": matching rows are duplicated (check the key, or use a summary file)"); }
    if (r.leftMissingKeys) bits.push(plural(r.leftMissingKeys, "row") + " above have a blank key");
    if (st.rowsBefore && r.matchedKeys === 0) { level = "bad"; bits.unshift("Nothing matched: are these the right key columns?"); }
    var ren = Object.keys(st.renamed || {}); if (ren.length) bits.push("renamed to avoid clashes: " + ren.map(function (k) { return k + " → " + st.renamed[k]; }).join(", "));
    return { level: level, text: bits.join(" · ") };
  }

  var CSS = ".rh-src{display:flex;flex-direction:column;gap:10px}.rh-src .s{border:1px solid var(--line,#243044);border-radius:10px;padding:10px 12px;background:var(--raised,#1a2332)}" +
    ".rh-src .hd{display:flex;gap:10px;align-items:center;flex-wrap:wrap}.rh-src .nm{font:700 13px var(--sans,system-ui);color:var(--ink,#e6edf5)}.rh-src .dim{font:12px var(--mono,monospace);color:var(--muted,#93a3b8)}.rh-src .sp{flex:1}" +
    ".rh-src .badge{font:600 10px var(--mono,monospace);letter-spacing:.08em;text-transform:uppercase;padding:2px 7px;border-radius:999px;border:1px solid var(--line-2,#33425a);color:var(--accent,#2dd4bf)}" +
    ".rh-src .keys{display:flex;flex-direction:column;gap:6px;margin-top:8px}.rh-src .kr{display:flex;gap:6px;align-items:center;flex-wrap:wrap;font:12px var(--sans,system-ui);color:var(--muted,#93a3b8)}" +
    ".rh-src select{background:var(--panel,#121923);color:var(--ink,#e6edf5);border:1px solid var(--line-2,#33425a);border-radius:6px;padding:3px 6px;font:12px var(--mono,monospace);max-width:100%}" +
    ".rh-src button{font:600 12px var(--sans,system-ui);padding:4px 10px;border-radius:7px;border:1px solid var(--line-2,#33425a);background:var(--panel,#121923);color:var(--ink,#e6edf5);cursor:pointer}.rh-src button:hover{border-color:var(--accent,#2dd4bf)}.rh-src button.rm:hover{border-color:var(--bad,#f87171);color:var(--bad,#f87171)}" +
    ".rh-src .rep{margin-top:8px;font:12px var(--sans,system-ui)}.rh-src .rep.ok{color:var(--ok,#34d399)}.rh-src .rep.warn{color:var(--warn,#fbbf24)}.rh-src .rep.bad{color:var(--bad,#f87171)}" +
    ".rh-src .sql{margin-top:6px;font:12px var(--mono,monospace);color:var(--muted,#93a3b8);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}" +
    ".rh-src .res{font:12px var(--mono,monospace);color:var(--muted,#93a3b8)}.rh-src .res b{color:var(--ink,#e6edf5)}";
  function injectCss(doc) { if (!doc.getElementById("rh-sources-css")) { var s = doc.createElement("style"); s.id = "rh-sources-css"; s.textContent = CSS; doc.head.appendChild(s); } }

  function opts(cols, sel, blank) {
    var h = blank ? "<option value=''>" + esc(blank) + "</option>" : "", found = !sel;
    cols.forEach(function (c) { if (c.name === sel) found = true; h += "<option value='" + esc(c.name) + "'" + (c.name === sel ? " selected" : "") + ">" + esc(c.name) + " (" + esc(c.type) + ")</option>"; });
    if (!found) h += "<option value='" + esc(sel) + "' selected>" + esc(sel) + " (missing)</option>";
    return h;
  }

  function sqlLine(x, o) {
    if (!x.sql) return { btn: "", line: "" };
    var q = String(x.sql).replace(/\s+/g, " "); if (q.length > 160) q = q.slice(0, 157) + "…";
    return { btn: o.onSql ? "<button type='button' data-act='sql' aria-label='Edit the SQLite query for " + esc(x.label) + "'>Edit query</button>" : "", line: "<div class='sql' title='" + esc(x.sql) + "'>SQL: " + esc(q) + "</div>" };
  }
  function render(el, o) {
    var doc = el.ownerDocument || root.document; injectCss(doc);
    if (el.__rhSources) el.__rhSources.destroy();
    el.classList.add("rh-src");
    var p = o.primary, extras = o.extras || [], steps = o.steps || [], h = "";
    var ps = sqlLine(p, o);
    h += "<div class='s' data-pid='" + esc(p.id) + "'><div class='hd'><span class='badge'>primary</span><span class='nm'>" + esc(p.label) + "</span><span class='dim'>" + n(p.rows) + " rows × " + n(p.cols) + " columns</span>" + (ps.btn ? "<span class='sp'></span>" + ps.btn : "") + "</div>" + ps.line + "</div>";
    extras.forEach(function (x, i) {
      var st = steps[i] || {}, j = x.join || {}, on = (j.on && j.on.length ? j.on : [{ left: "", right: "" }]), d = describe(st, x.label), xs = sqlLine(x, o);
      h += "<div class='s' data-id='" + esc(x.id) + "'><div class='hd'><span class='badge'>+ join</span><span class='nm'>" + esc(x.label) + "</span><span class='dim'>" + (x.rows == null ? "not loaded" : n(x.rows) + " rows × " + n(x.cols) + " columns") + "</span><span class='sp'></span>" + xs.btn +
        "<button type='button' class='rm' data-act='rm' aria-label='Remove source " + esc(x.label) + "'>Remove</button></div>" + xs.line +
        "<div class='keys'>" + on.map(function (k, ki) {
          return "<div class='kr' data-k='" + ki + "'>" + (ki ? "and" : "Match") + " <select data-side='left' aria-label='Key column in the table above'>" + opts(st.leftColumns || [], k.left, "column above…") + "</select> = " +
            "<select data-side='right' aria-label='Key column in " + esc(x.label) + "'>" + opts(st.rightColumns || [], k.right, "column in " + x.label + "…") + "</select>" +
            (on.length > 1 ? "<button type='button' data-act='delkey' aria-label='Remove this key'>✕</button>" : "") + "</div>";
        }).join("") +
        "<div class='kr'><button type='button' data-act='addkey'>+ another key column</button><select data-act='how' aria-label='Join type'>" + HOW.map(function (hw) { return "<option value='" + hw[0] + "'" + ((j.how || "left") === hw[0] ? " selected" : "") + ">" + esc(hw[1]) + "</option>"; }).join("") + "</select></div></div>" +
        "<div class='rep " + d.level + "' role='status'>" + esc(d.text) + "</div></div>";
    });
    if (extras.length && o.result) h += "<div class='res'>Combined table used by every panel: <b>" + n(o.result.rows) + " rows × " + n(o.result.cols) + " columns</b></div>";
    el.innerHTML = h;

    function current(card) {
      var keys = Array.prototype.map.call(card.querySelectorAll(".kr[data-k]"), function (r) { return { left: r.querySelector("[data-side=left]").value, right: r.querySelector("[data-side=right]").value }; });
      return { on: keys, how: card.querySelector("[data-act=how]").value };
    }
    function onChange(e) {
      var card = e.target.closest("[data-id]"); if (!card || !e.target.matches("select")) return;
      var jn = current(card);
      if (jn.on.some(function (k) { return !k.left !== !k.right; })) return;                        // wait until both sides of a key are chosen
      jn.on = jn.on.filter(function (k) { return k.left && k.right; });
      if (o.onJoin) o.onJoin(card.getAttribute("data-id"), jn);
    }
    function onClick(e) {
      var b = e.target.closest("button[data-act]");
      if (b && b.getAttribute("data-act") === "sql") { var sc = b.closest("[data-id],[data-pid]"); if (sc && o.onSql) o.onSql(sc.getAttribute("data-id") || sc.getAttribute("data-pid")); return; }
      var card = b && b.closest("[data-id]"); if (!card) return;
      var id = card.getAttribute("data-id"), act = b.getAttribute("data-act"), jn = current(card);
      if (act === "rm") { if (o.onRemove) o.onRemove(id); return; }
      if (act === "addkey") { var row = b.closest(".kr"), keys = card.querySelector(".keys"), first = keys.querySelector(".kr[data-k]"), cp = first.cloneNode(true);
        cp.setAttribute("data-k", String(keys.querySelectorAll(".kr[data-k]").length)); cp.firstChild.nodeValue = "and ";
        Array.prototype.forEach.call(cp.querySelectorAll("select"), function (s) { s.value = ""; });
        keys.insertBefore(cp, row); cp.querySelector("select").focus(); return; }                     // committed once both sides are chosen
      if (act === "delkey") { var k = +b.closest(".kr").getAttribute("data-k"); jn.on.splice(k, 1); jn.on = jn.on.filter(function (x) { return x.left || x.right; }); if (o.onJoin) o.onJoin(id, jn); }
    }
    el.addEventListener("change", onChange); el.addEventListener("click", onClick);
    var api = { destroy: function () { el.removeEventListener("change", onChange); el.removeEventListener("click", onClick); el.innerHTML = ""; el.__rhSources = null; } };
    el.__rhSources = api; return api;
  }

  RH.register({ name: "rh-sources", version: "1.1.0", deps: ["rh-core"], api: { render: render, describe: describe, HOW: HOW } });
})(typeof window !== "undefined" ? window : globalThis);

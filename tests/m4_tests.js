/* M4 test body: pure layout/binding logic + simulated drag-and-drop on a real DOM. Runs in a browser page and in jsdom. */
function runM4Tests(RH, win) {
  "use strict";
  var doc = win.document, results = [];
  var G = RH.get("rh-grid"), B = RH.get("rh-bind"), P = RH.get("rh-panels"), V = RH.get("rh-values"), Cfg = RH.get("rh-config"), F = RH.get("rh-frame");
  function t(name, fn) { try { var d = fn(); results.push({ name: name, ok: true, detail: d || "" }); } catch (e) { results.push({ name: name, ok: false, detail: String(e && e.message || e) }); } }
  function eq(a, b, m) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((m || "mismatch") + ": got " + JSON.stringify(a) + " expected " + JSON.stringify(b)); }
  function ok(c, m) { if (!c) throw new Error(m || "assertion failed"); }

  /* ---- synthetic DnD plumbing ---- */
  function makeDT() { return { types: [], _d: {}, effectAllowed: "all", dropEffect: "none", setData: function (k, v) { this._d[k] = v; if (this.types.indexOf(k) < 0) this.types.push(k); }, getData: function (k) { return this._d[k] || ""; } }; }
  function fire(type, target, dt, extra) { var e = new win.Event(type, { bubbles: true, cancelable: true }); e.dataTransfer = dt; Object.assign(e, extra || {}); target.dispatchEvent(e); return e; }
  function dragDrop(source, target, extra) { var dt = makeDT(); fire("dragstart", source, dt); var over = fire("dragover", target, dt, extra); fire("drop", target, dt, extra); fire("dragend", source, dt); return { dt: dt, over: over }; }

  /* ---- fixture data ---- */
  var n = 400, vol = [], wait = [], clinic = [], ts = []; var s = 11; function r() { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }
  for (var i = 0; i < n; i++) { var v = 20 + Math.floor(r() * 60); vol.push(v); wait.push(Math.exp(2.4 + 0.012 * v + 0.4 * (r() - .5))); clinic.push(["A", "B", "C"][i % 3]); ts.push(Date.UTC(2024, 0, 1) + Math.floor(i / 4) * 86400000); }
  var frame = F.fromObject({ wait_min: wait, volume: vol, clinic: clinic, ts: ts }, { wait_min: "float", volume: "int", clinic: "category", ts: "datetime" });
  var columns = frame.cols.map(function (c) { return { name: c.name, type: c.type }; });
  var env = { getFrame: function () { return frame; }, columns: function () { return columns; } };

  /* ---- pure ---- */
  var L = [{ id: "a", component: "x" }, { id: "b", component: "x" }, { id: "c", component: "x" }, { id: "d", component: "x" }];
  t("grid/moveItem keeps others, renumbers order, ignores unknown ids", function () {
    eq(G.moveItem(L, "a", 2).map(function (p) { return p.id; }), ["b", "c", "a", "d"]); eq(G.moveItem(L, "d", 0).map(function (p) { return p.order; }), [0, 1, 2, 3]); ok(G.moveItem(L, "zz", 1) === L, "unknown id must return same layout"); eq(L.map(function (p) { return p.id; }), ["a", "b", "c", "d"], "input mutated");
    eq(G.moveItem(L, "a", 99).map(function (p) { return p.id; }), ["b", "c", "d", "a"], "clamped");
  });
  t("grid/dropIndex accounts for the dragged item's own removal (before/after)", function () {
    eq(G.dropIndex(L, "c", false, "a"), 1); eq(G.dropIndex(L, "c", true, "a"), 2); eq(G.dropIndex(L, "b", false, "d"), 1); eq(G.dropIndex(L, "b", true, null), 2); eq(G.dropIndex(L, "zz", true, "a"), 3);
    ["a", "b", "c", "d"].forEach(function (d) { ["a", "b", "c", "d"].forEach(function (o) { if (d === o) return; [false, true].forEach(function (af) { var idx = G.dropIndex(L, o, af, d), res = G.moveItem(L, d, idx).map(function (p) { return p.id; }), oi = res.indexOf(o), di = res.indexOf(d); ok(af ? di === oi + 1 : di === oi - 1, "drop " + d + (af ? " after " : " before ") + o + " -> " + res.join()); }); }); });
  });
  t("grid/span helpers: SPANS only, stepSpan clamps, newId unique", function () {
    eq(G.stepSpan(12, 1), 12); eq(G.stepSpan(3, -1), 3); eq(G.stepSpan(6, 1), 7); var threw = false; try { G.setSpan(L, "a", 5.5); } catch (e) { threw = true; } ok(threw);
    eq(G.newId([{ id: "histogram-1" }, { id: "histogram-2" }], "rh-histogram"), "histogram-3");
  });
  t("bind/accepts: numeric alias, exact types, any, reasons", function () {
    ok(B.accepts(["numeric"], "int").ok && B.accepts(["numeric"], "float").ok && !B.accepts(["numeric"], "text").ok && B.accepts(["any"], "text").ok && B.accepts(["category", "bool"], "bool").ok && !B.accepts(["datetime"], "float").ok); ok(/text column can't go here/.test(B.accepts(["numeric"], "text").reason));
  });
  t("bind/autoBind fills required slots without reuse; multi slots become arrays", function () {
    var b = B.autoBind(P.ADAPTERS["rh-scatter"].slots, columns); eq([b.x, b.y], ["wait_min", "volume"]); ok(b.group === undefined, "optional slot must stay empty");
    var l = B.autoBind(P.ADAPTERS["rh-line"].slots, columns); eq(l.x, "ts"); eq(l.y, ["wait_min"]);
  });
  t("layout -> manifest -> validate -> serialize -> migrate round trip (bindings/options preserved)", function () {
    var lay = [{ id: "histogram-1", component: "rh-histogram", span: 6, order: 0, options: { bins: "fd", density: true }, bindings: { value: "wait_min" } }, { id: "line-1", component: "rh-line", span: 12, order: 1, options: { resample: "D", rolling: 7 }, bindings: { x: "ts", y: ["wait_min", "volume"] } }];
    var m = Cfg.defaults({ title: "rt" }); m.layout = lay; var v = Cfg.validate(m); ok(v.ok, v.errors.join("; ")); var txt = Cfg.serialize(m), back = Cfg.migrate(JSON.parse(txt));
    eq(RH.stableStringify(back.layout), RH.stableStringify(lay)); eq(Cfg.serialize(back), txt, "serialize(migrate(serialize(m))) must be identical");
  });

  /* ---- DOM: grid + panels + slots + chips ---- */
  var host = doc.createElement("div"); doc.body.appendChild(host); var gridEl = doc.createElement("div"), palEl = doc.createElement("div"), colEl = doc.createElement("div"), valEl = doc.createElement("div"); host.append(palEl, colEl, valEl, gridEl);
  var changes = [], grid = G.mount(gridEl, { layout: [], defaults: P.defaults, title: P.title, render: function (p, body, api) { return P.render(p, body, api, env); }, onChange: function (l, why) { changes.push(why); } });
  B.palette(palEl, P.list(), { onAdd: function (c) { grid.add({ component: c }); } }); B.columnChips(colEl, columns);
  function panelEl(id) { return gridEl.querySelector("[data-id='" + id + "']"); }
  function ids() { return grid.getLayout().map(function (p) { return p.id; }); }
  function card(component) { var cards = palEl.querySelectorAll(".rh-card"), want = P.ADAPTERS[component].label; for (var i = 0; i < cards.length; i++) if (cards[i].textContent.indexOf(want) === 0) return cards[i]; throw new Error("no card " + component); }
  function chip(name) { var cs = colEl.querySelectorAll(".rh-chip"); for (var i = 0; i < cs.length; i++) if (cs[i].textContent.indexOf(name) === 0) return cs[i]; throw new Error("no chip " + name); }

  t("palette: drag a card onto the empty grid adds a panel with defaults, auto-binds columns and draws a chart", function () {
    eq(ids(), []); dragDrop(card("rh-histogram"), gridEl); eq(ids(), ["histogram-1"]); var lay = grid.getLayout()[0];
    eq(lay.span, 6); eq(lay.bindings.value, "wait_min", "auto-bound"); ok(panelEl("histogram-1").querySelector("svg rect"), "chart not drawn"); ok(changes.indexOf("add") >= 0);
  });
  t("palette: drop BETWEEN panels inserts at that position (before/after by pointer)", function () {
    dragDrop(card("rh-kpi"), gridEl); dragDrop(card("rh-scatter"), gridEl); eq(ids(), ["histogram-1", "kpi-1", "scatter-1"]);
    var target = panelEl("histogram-1"), dt = makeDT(); dt.setData("application/x-rh-component", "rh-line"); fire("dragover", target, dt, { clientX: -5, clientY: -5 }); ok(target.classList.contains("rh-drop-before"), "drop indicator before"); fire("drop", target, dt, { clientX: -5, clientY: -5 });
    eq(ids(), ["line-1", "histogram-1", "kpi-1", "scatter-1"]); ok(!gridEl.querySelector(".rh-drop-before"), "indicator cleared");
  });
  t("reorder: dragging a panel handle onto another moves it; DOM order and layout agree; charts survive (not re-rendered)", function () {
    var svgBefore = panelEl("scatter-1").querySelector("svg"); var src = panelEl("scatter-1"), tgt = panelEl("line-1");
    fire("mousedown", src.querySelector(".handle")); ok(src.draggable, "handle mousedown should arm dragging");
    dragDrop(src, tgt, { clientX: -5, clientY: -5 }); eq(ids(), ["scatter-1", "line-1", "histogram-1", "kpi-1"]);
    eq(Array.prototype.map.call(gridEl.children, function (c) { return c.dataset.id; }), ids(), "DOM order"); ok(panelEl("scatter-1").querySelector("svg") === svgBefore, "chart was re-rendered on move"); ok(!src.draggable, "draggable disarmed after drag");
  });
  t("reorder: dropping a panel on itself is a no-op", function () { var before = changes.length, src = panelEl("kpi-1"); dragDrop(src, src, { clientX: 1, clientY: 1 }); eq(ids().indexOf("kpi-1"), 3); eq(changes.length, before, "no change event expected"); });
  t("keyboard parity: arrows move, Shift+arrows resize (clamped), Delete removes, focus stays on the handle", function () {
    var h = function (id) { return panelEl(id).querySelector(".handle"); };
    fire("keydown", h("kpi-1"), null, { key: "ArrowUp" }); eq(ids().indexOf("kpi-1"), 2); fire("keydown", h("kpi-1"), null, { key: "ArrowLeft" }); eq(ids().indexOf("kpi-1"), 1); fire("keydown", h("kpi-1"), null, { key: "ArrowDown" }); eq(ids().indexOf("kpi-1"), 2);
    var s0 = grid.getLayout().filter(function (p) { return p.id === "kpi-1"; })[0].span; fire("keydown", h("kpi-1"), null, { key: "ArrowRight", shiftKey: true }); eq(grid.getLayout().filter(function (p) { return p.id === "kpi-1"; })[0].span, G.stepSpan(s0, 1));
    for (var k = 0; k < 10; k++) fire("keydown", h("kpi-1"), null, { key: "ArrowLeft", shiftKey: true }); eq(grid.getLayout().filter(function (p) { return p.id === "kpi-1"; })[0].span, 3, "clamped at min");
    ok(/rh-s3/.test(panelEl("kpi-1").className), "class reflects span"); fire("keydown", h("line-1"), null, { key: "Delete" }); ok(ids().indexOf("line-1") < 0, "deleted"); ok(!panelEl("line-1"), "dom removed");
  });
  t("span select resizes and updates layout", function () { var sel = panelEl("scatter-1").querySelector("[data-r=span]"); sel.value = "12"; sel.dispatchEvent(new win.Event("change", { bubbles: true })); eq(grid.getLayout().filter(function (p) { return p.id === "scatter-1"; })[0].span, 12); });

  t("slot: dropping a TEXT/category column on a numeric slot is rejected (bad highlight during drag, message, no change)", function () {
    var pn = panelEl("histogram-1"), slotEl = pn.querySelector(".rh-slot"), before = grid.getLayout().filter(function (p) { return p.id === "histogram-1"; })[0].bindings.value;
    var dt = makeDT(); fire("dragstart", chip("clinic"), dt); var ov = fire("dragover", slotEl, dt); ok(slotEl.classList.contains("rh-drop-bad"), "should show bad state"); ok(!ov.defaultPrevented || dt.dropEffect === "none", "must not allow drop"); fire("drop", slotEl, dt);
    var after = grid.getLayout().filter(function (p) { return p.id === "histogram-1"; })[0].bindings.value; eq(after, before, "binding must not change"); ok(/can't go here/.test(pn.querySelector(".rh-slot .msg").textContent), "reason shown");
  });
  t("slot: dropping a compatible numeric column rebinds, persists to layout and redraws the chart", function () {
    var pn = panelEl("histogram-1"), slotEl = pn.querySelector(".rh-slot"), svg0 = pn.querySelector("svg"), dt = makeDT(); fire("dragstart", chip("volume"), dt); fire("dragover", slotEl, dt); ok(slotEl.classList.contains("rh-drop-ok"), "ok highlight");
    fire("drop", slotEl, dt); eq(grid.getLayout().filter(function (p) { return p.id === "histogram-1"; })[0].bindings.value, "volume"); ok(pn.querySelector("svg") && pn.querySelector("svg") !== svg0, "chart redrawn"); ok(/volume/.test(pn.querySelector("svg").getAttribute("aria-label")), "chart reflects new column");
  });
  t("slot: select fallback works without drag; clearing a required slot shows what is missing instead of a blank chart", function () {
    var pn = panelEl("histogram-1"), sel = pn.querySelector(".rh-slot select"); sel.value = "wait_min"; sel.dispatchEvent(new win.Event("change", { bubbles: true })); eq(grid.getLayout().filter(function (p) { return p.id === "histogram-1"; })[0].bindings.value, "wait_min");
    pn.querySelector("[data-rm]").click(); ok(/Drag a column into: Value/.test(pn.textContent), "missing hint"); sel = pn.querySelector(".rh-slot select"); sel.value = "wait_min"; sel.dispatchEvent(new win.Event("change", { bubbles: true })); ok(pn.querySelector("svg rect"), "redrawn");
  });
  t("slot: multi-slot (line y) accepts several columns and rejects duplicates", function () {
    var lid = grid.add({ component: "rh-line" }); var pn = panelEl(lid), slots = pn.querySelectorAll(".rh-slot"), ySlot = slots[1], dt = makeDT(); fire("dragstart", chip("volume"), dt); fire("drop", ySlot, dt); var dt2 = makeDT(); fire("dragstart", chip("volume"), dt2); fire("drop", ySlot, dt2);
    eq(grid.getLayout().filter(function (p) { return p.id === lid; })[0].bindings.y, ["wait_min", "volume"]); eq(pn.querySelectorAll("svg path").length >= 2, true, "two series drawn");
  });
  t("options: changing histogram bins redraws with the new rule stated in the caption", function () {
    var pn = panelEl("histogram-1"), sel = Array.prototype.filter.call(pn.querySelectorAll("select"), function (s) { return Array.prototype.some.call(s.options, function (o) { return o.value === "sturges"; }); })[0]; sel.value = "sturges"; sel.dispatchEvent(new win.Event("change", { bubbles: true }));
    ok(/sturges rule/.test(pn.textContent), "caption should name the sturges rule"); eq(grid.getLayout().filter(function (p) { return p.id === "histogram-1"; })[0].options.bins, "sturges");
  });
  t("confidence level controls recompute and persist each supported model's intervals", function () {
    var hp = panelEl("histogram-1"), hi = hp.querySelector("input[type=range]"); hi.value = "80"; hi.dispatchEvent(new win.Event("change", { bubbles: true }));
    eq(grid.getLayout().filter(function (p) { return p.id === "histogram-1"; })[0].options.level, 0.8); ok(/80%/.test(hp.textContent), "histogram interval label not updated");
    var kp = panelEl("kpi-1"), ki = kp.querySelector("input[type=range]"); ok(ki, "KPI confidence control missing");
    ki.value = "80"; ki.dispatchEvent(new win.Event("change", { bubbles: true }));
    eq(grid.getLayout().filter(function (p) { return p.id === "kpi-1"; })[0].options.level, 0.8); ok(/80% CI/.test(kp.textContent), "KPI interval label not updated");
    var sp = panelEl("scatter-1"), si = sp.querySelector("input[type=range]"); si.value = "85"; si.dispatchEvent(new win.Event("change", { bubbles: true }));
    eq(grid.getLayout().filter(function (p) { return p.id === "scatter-1"; })[0].options.level, 0.85); ok(/85% CI/.test(sp.textContent), "scatter interval label not updated");
    var id = grid.add({ component: "rh-describe-table" }), tp = panelEl(id), ti = tp.querySelector("input[type=range]"); ti.value = "90"; ti.dispatchEvent(new win.Event("change", { bubbles: true }));
    eq(grid.getLayout().filter(function (p) { return p.id === id; })[0].options.level, 0.9); ok(/90% CI \(mean\)/.test(tp.textContent), "summary interval label not updated"); ok(/actual \d+\.\d%/.test(tp.textContent), "median's achieved coverage is not shown");
  });
  t("narrative: dropping a value chip inserts {{token}}, resolved text updates live, template persists in layout options", function () {
    grid.add({ component: "rh-narrative" }); var pn = panelEl("narrative-1"), viz = pn.querySelector(".rh-body").children[1], h = viz.__narr; ok(h, "narrative handle exposed");
    B.acceptValues(viz, function (path, spec) { h.insertToken(path, spec); }); B.valueChips(valEl, [{ path: "wait_min.median", label: "median wait", spec: "n1" }]);
    var vc = valEl.querySelector(".rh-chip"), dt = makeDT(); fire("dragstart", vc, dt); fire("dragover", viz, dt); ok(viz.classList.contains("rh-accept-ok")); fire("drop", viz, dt);
    ok(h.getTemplate().indexOf("{{wait_min.median|n1}}") >= 0, h.getTemplate()); var med = V.get("wait_min.median"); ok(typeof med === "number", "median must have been published by a bound panel"); ok(pn.textContent.indexOf(V.format(med, "n1")) >= 0, "resolved value shown: " + pn.textContent.slice(0, 120));
    ok(grid.getLayout().filter(function (p) { return p.id === "narrative-1"; })[0].options.template.indexOf("{{wait_min.median|n1}}") >= 0, "persisted");
  });
  t("data swap: refresh keeps valid bindings, rebinding those whose column vanished", function () {
    var f2 = F.fromObject({ a: wait, b: vol, grp: clinic }, { a: "float", b: "int", grp: "category" }); frame = f2; columns = f2.cols.map(function (c) { return { name: c.name, type: c.type }; });
    grid.getLayout().forEach(function (p) { var i = grid.getInstance(p.id); if (i && i.refresh) i.refresh(); });
    var h = grid.getLayout().filter(function (p) { return p.id === "histogram-1"; })[0]; eq(h.bindings.value, "a"); ok(panelEl("histogram-1").querySelector("svg rect"), "histogram redrawn on new data");
  });
  t("layout from the grid is a valid manifest layout, and remounting it reproduces order/spans/bindings", function () {
    var lay = grid.getLayout(), m = Cfg.defaults({ title: "x" }); m.layout = lay; var v = Cfg.validate(m); ok(v.ok, v.errors.join("; "));
    var back = Cfg.migrate(JSON.parse(Cfg.serialize(m))).layout; eq(RH.stableStringify(back), RH.stableStringify(lay)); var el2 = doc.createElement("div"); doc.body.appendChild(el2); var g2 = G.mount(el2, { layout: back, defaults: P.defaults, title: P.title, render: function (p, b, a) { return P.render(p, b, a, env); } });
    eq(g2.getLayout().map(function (p) { return [p.id, p.span, p.bindings]; }), lay.map(function (p) { return [p.id, p.span, p.bindings]; })); ok(el2.querySelector("svg"), "remounted charts draw"); g2.destroy();
  });
  t("destroy cleans up panels without errors", function () { grid.destroy(); eq(gridEl.children.length, 0); });
  return results;
}
if (typeof module !== "undefined") module.exports = runM4Tests;

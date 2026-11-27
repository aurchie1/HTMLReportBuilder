/*!
 * rh-bind v1.0.0  (Report Hub)
 * Drag-and-drop binding: column chips -> typed slots, palette cards -> grid, value chips -> narrative.
 * Type checks happen DURING the drag (browsers hide payloads until drop, so the column type is also encoded in the MIME type
 * "application/x-rh-coltype-<type>") and again on drop. Every drop target has a keyboard/select fallback.
 * Dependencies: rh-core. Optional: rh-ui (toast), rh-grid (palette uses its MIME names).
 *
 * Pure
 *   Bind.accepts(accept, columnType) -> {ok, reason}      accept: ["numeric"|"int"|"float"|"bool"|"datetime"|"category"|"text"|"any", ...]
 *   Bind.compatible(accept, columns) -> columns that fit  columns: [{name,type}]
 *   Bind.autoBind(slots, columns)    -> {role: name|[names]} first-fit for required slots, avoiding reuse
 * DOM
 *   Bind.columnChips(el, columns, {onPick(col), filterAt:12}) -> draggable chips (click/Enter also calls onPick); a filter box appears above filterAt columns
 *   Bind.autoScroll({edge:80, max:28}) -> {active(), destroy()}  edge-scrolls the window during a drag (installed automatically by every drag source)
 *   Bind.scrollStep(clientY, viewportHeight, edge, max) -> px to scroll this frame (pure)
 *   Bind.slot(el, {role,label,accept,multiple,required,columns:()=>[...],value,onChange(value)}) -> {get(), set(v), refresh(), destroy()}
 *   Bind.palette(el, items:[{component,label,desc}], {onAdd(component)}) -> draggable cards (double-click/Enter = onAdd)
 *   Bind.valueChips(el, paths:[{path,label,spec}]) -> draggable value tokens
 *   Bind.acceptValues(el, onDrop(path, spec)) -> makes any element accept value chips (e.g. a narrative container)
 *   Bind.MIME = {column, coltype(prefix), value, component}
 */
(function (root) {
  "use strict";
  var RH = root.RH;
  if (!RH || !RH.core) throw new Error("rh-bind requires rh-core");
  var esc = RH.escapeHtml;
  var MIME = { column: "application/x-rh-column", coltype: "application/x-rh-coltype-", value: "application/x-rh-value", component: "application/x-rh-component" };
  var NUMERIC = ["int", "float"];

  /* ---------- pure ---------- */
  function accepts(accept, type) {
    var a = accept || ["any"];
    for (var i = 0; i < a.length; i++) {
      var t = a[i]; if (t === "any" || t === type || (t === "numeric" && NUMERIC.indexOf(type) >= 0)) return { ok: true, reason: "" };
    }
    return { ok: false, reason: "a " + type + " column can't go here (needs " + a.join(" / ") + ")" };
  }
  function compatible(accept, cols) { return cols.filter(function (c) { return accepts(accept, c.type).ok; }); }
  /* columns that fit, ordered by the slot's own preference (earlier accept entries first, then column order) */
  function ranked(accept, cols) {
    var a = accept || ["any"], out = [], seen = {};
    a.forEach(function (t) { cols.forEach(function (c) { if (!seen[c.name] && accepts([t], c.type).ok) { seen[c.name] = 1; out.push(c); } }); });
    return out;
  }
  function autoBind(slots, cols) {
    var used = {}, out = {};
    slots.forEach(function (s) {
      if (!s.required) return; var r = ranked(s.accept, cols), pick = r.filter(function (c) { return !used[c.name]; })[0] || r[0];
      if (pick) { used[pick.name] = 1; out[s.role] = s.multiple ? [pick.name] : pick.name; }
    });
    return out;
  }

  /* ---------- generic drag helpers ---------- */
  function typesOf(e) { return Array.prototype.slice.call((e.dataTransfer && e.dataTransfer.types) || []); }
  /* Browsers barely scroll the page during a native drag (and ignore the mouse wheel on some platforms), so a chip
     dragged from a long Columns list could never reach a slot further down. While a drag that started on this page is
     active, holding the pointer near the top/bottom edge of the window scrolls it, faster the closer to the edge. */
  function scrollStep(y, height, edge, max) {
    edge = edge || 80; max = max || 28;
    if (y < edge) return -Math.ceil(max * (edge - Math.max(0, y)) / edge);
    if (y > height - edge) return Math.ceil(max * (Math.min(height, y) - (height - edge)) / edge);
    return 0;
  }
  var scroller = null;
  function autoScroll(o) {
    o = o || {}; var win = o.window || root, doc = win.document; if (!doc) return null;
    if (scroller && scroller.win === win) return scroller.api;
    var active = false, y = -1, timer = 0;
    var raf = win.requestAnimationFrame ? win.requestAnimationFrame.bind(win) : function (f) { return setTimeout(f, 16); };
    var caf = win.cancelAnimationFrame ? win.cancelAnimationFrame.bind(win) : clearTimeout;
    function tick() { timer = 0; if (!active) return; var d = y < 0 ? 0 : scrollStep(y, win.innerHeight, o.edge, o.max); if (d) win.scrollBy(0, d); timer = raf(tick); }
    function start() { active = true; y = -1; if (!timer) timer = raf(tick); }
    function stop() { active = false; y = -1; if (timer) { caf(timer); timer = 0; } }
    function move(e) { if (active) y = e.clientY; }
    doc.addEventListener("dragstart", start, true); doc.addEventListener("dragover", move, true);
    doc.addEventListener("dragend", stop, true); doc.addEventListener("drop", stop, true);
    var api = { active: function () { return active; },
                destroy: function () { stop(); doc.removeEventListener("dragstart", start, true); doc.removeEventListener("dragover", move, true); doc.removeEventListener("dragend", stop, true); doc.removeEventListener("drop", stop, true); scroller = null; } };
    scroller = { win: win, api: api }; return api;
  }
  function dragSource(el, setup) {
    autoScroll();
    el.draggable = true;
    el.addEventListener("dragstart", function (e) { setup(e.dataTransfer); e.dataTransfer.effectAllowed = "copy"; el.style.opacity = ".5"; });
    el.addEventListener("dragend", function () { el.style.opacity = ""; });
  }
  var CSS = ".rh-chips{display:flex;flex-wrap:wrap;gap:6px}.rh-chip{display:inline-flex;align-items:center;gap:6px;padding:4px 9px;border-radius:8px;border:1px solid var(--line-2,#33425a);background:var(--raised,#1a2332);color:var(--ink,#e6edf5);font:12px var(--mono,monospace);cursor:grab;user-select:none}" +
    ".rh-chip:hover,.rh-chip:focus-visible{border-color:var(--accent,#2dd4bf);outline:none}.rh-chip b{font-weight:600;color:var(--faint,#5e6e84);font-size:10px;text-transform:uppercase}" +
    ".rh-slot{border:1.5px dashed var(--line-2,#33425a);border-radius:9px;padding:6px 8px;min-width:130px;background:var(--panel,#121923)}.rh-slot.rh-drop-ok{border-color:var(--ok,#34d399);background:var(--accent-soft,rgba(45,212,191,.14))}.rh-slot.rh-drop-bad{border-color:var(--bad,#f87171)}" +
    ".rh-slot .sl{font:600 10px var(--mono,monospace);letter-spacing:.08em;text-transform:uppercase;color:var(--muted,#93a3b8);display:flex;justify-content:space-between;gap:6px}.rh-slot .req{color:var(--warn,#fbbf24)}" +
    ".rh-slot .vals{display:flex;flex-wrap:wrap;gap:4px;margin:4px 0;min-height:22px}.rh-slot select{width:100%;background:var(--raised,#1a2332);color:var(--ink,#e6edf5);border:1px solid var(--line-2,#33425a);border-radius:6px;padding:3px 6px;font:12px var(--mono,monospace)}" +
    ".rh-slot .msg{font:11px var(--sans,system-ui);color:var(--bad,#f87171);min-height:14px}.rh-slot .x{cursor:pointer;color:var(--faint,#5e6e84);margin-left:2px}.rh-slot .x:hover{color:var(--bad,#f87171)}" +
    ".rh-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px}.rh-card{padding:9px 11px;border:1px solid var(--line,#243044);border-radius:9px;background:var(--raised,#1a2332);cursor:grab;font:12px var(--mono,monospace);color:var(--ink,#e6edf5)}.rh-card:hover,.rh-card:focus-visible{border-color:var(--accent,#2dd4bf);outline:none}.rh-card small{display:block;color:var(--faint,#5e6e84);font-family:var(--sans,system-ui);margin-top:2px}" +
    ".rh-accept-ok{outline:2px dashed var(--accent,#2dd4bf);outline-offset:3px}" +
    ".rh-colfilter{position:sticky;top:0;z-index:1;flex:1 1 100%;min-width:0;background:var(--raised,#1a2332);color:var(--ink,#e6edf5);border:1px solid var(--line-2,#33425a);border-radius:6px;padding:4px 8px;font:12px var(--mono,monospace)}.rh-colcount{flex-basis:100%;font:11px var(--mono,monospace);color:var(--faint,#5e6e84)}.rh-colcount:empty{display:none}.rh-chip[hidden]{display:none}";
  function injectCss() { if (root.document && !root.document.getElementById("rh-bind-css")) { var s = root.document.createElement("style"); s.id = "rh-bind-css"; s.textContent = CSS; root.document.head.appendChild(s); } }

  function columnChips(el, cols, o) {
    injectCss(); o = o || {}; el.classList.add("rh-chips");
    var doc = root.document, prev = el.querySelector("input.rh-colfilter"), q = prev ? prev.value : (el.__rhFilter || ""), hadFocus = prev && doc.activeElement === prev;
    el.innerHTML = "";
    var chips = [], at = o.filterAt == null ? 12 : o.filterAt, input = null, count = null;
    if (cols.length > at) {
      input = doc.createElement("input"); input.type = "search"; input.className = "rh-colfilter"; input.placeholder = "filter " + cols.length + " columns…"; input.setAttribute("aria-label", "Filter columns"); input.value = q;
      count = doc.createElement("span"); count.className = "rh-colcount"; count.setAttribute("role", "status");
      el.appendChild(input); el.appendChild(count);
    }
    function applyFilter() {
      var s = input ? input.value.trim().toLowerCase() : "", shown = 0; el.__rhFilter = input ? input.value : "";
      chips.forEach(function (x) { var hit = !s || x.c.name.toLowerCase().indexOf(s) >= 0 || x.c.type.indexOf(s) === 0; x.b.hidden = !hit; if (hit) shown++; });
      if (count) count.textContent = s ? shown + " of " + cols.length : "";
    }
    cols.forEach(function (c) {
      var b = doc.createElement("span"); b.className = "rh-chip"; b.tabIndex = 0; b.setAttribute("role", "button"); b.setAttribute("aria-label", "Column " + c.name + ", " + c.type + (o.onPick ? ". Enter to pick" : "")); b.innerHTML = esc(c.name) + " <b>" + esc(c.type) + "</b>";
      dragSource(b, function (dt) { dt.setData(MIME.column, JSON.stringify({ name: c.name, type: c.type })); dt.setData(MIME.coltype + c.type, "1"); dt.setData("text/plain", c.name); });
      if (o.onPick) { b.addEventListener("click", function () { o.onPick(c); }); b.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); o.onPick(c); } }); }
      el.appendChild(b); chips.push({ b: b, c: c });
    });
    if (input) { input.addEventListener("input", applyFilter); input.addEventListener("keydown", function (e) { if (e.key === "Escape") { input.value = ""; applyFilter(); } }); applyFilter(); if (hadFocus) input.focus(); }
  }

  function slot(el, o) {
    injectCss(); var doc = root.document, multiple = !!o.multiple, val = o.value === undefined || o.value === null ? (multiple ? [] : "") : o.value, ui = root.RH.get("rh-ui");
    if (multiple && !Array.isArray(val)) val = val ? [val] : [];
    el.className = "rh-slot"; var uid = "slot-" + Math.random().toString(36).slice(2, 7);
    function cols() { return o.columns ? o.columns() : []; }
    function typeOf(name) { var c = cols().filter(function (x) { return x.name === name; })[0]; return c ? c.type : "?"; }
    function emit() { if (o.onChange) o.onChange(multiple ? val.slice() : val); }
    function draw(msg) {
      var fit = compatible(o.accept, cols()), names = multiple ? val : (val ? [val] : []);
      el.innerHTML = "<div class='sl'><span>" + esc(o.label || o.role) + (o.required ? " <span class='req' title='required'>*</span>" : "") + "</span><span style='color:var(--faint,#5e6e84)'>" + esc((o.accept || ["any"]).join("/")) + "</span></div>" +
        "<div class='vals'>" + (names.length ? names.map(function (n) { return "<span class='rh-chip' style='cursor:default'>" + esc(n) + " <b>" + esc(typeOf(n)) + "</b><span class='x' role='button' tabindex='0' aria-label='Remove " + esc(n) + "' data-rm='" + esc(n) + "'>✕</span></span>"; }).join("") : "<span style='color:var(--faint,#5e6e84);font:11px var(--sans,system-ui)'>drop a column here</span>") + "</div>" +
        "<select aria-label='" + esc((o.label || o.role) + " column") + "'><option value=''>" + (multiple ? "add column…" : "(none)") + "</option>" + fit.map(function (c) { return "<option value='" + esc(c.name) + "'" + (!multiple && c.name === val ? " selected" : "") + ">" + esc(c.name) + " (" + esc(c.type) + ")</option>"; }).join("") + "</select><div class='msg' role='status'>" + esc(msg || "") + "</div>";
      el.querySelector("select").onchange = function (e) { var v = e.target.value; if (multiple) { if (v && val.indexOf(v) < 0) val = val.concat(v); } else val = v; emit(); draw(); };
      Array.prototype.forEach.call(el.querySelectorAll("[data-rm]"), function (x) { function rm() { var n = x.getAttribute("data-rm"); val = multiple ? val.filter(function (v) { return v !== n; }) : ""; emit(); draw(); } x.onclick = rm; x.onkeydown = function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); rm(); } }; });
    }
    function colTypeFromEvent(e) { var t = typesOf(e).filter(function (x) { return x.indexOf(MIME.coltype) === 0; })[0]; return t ? t.slice(MIME.coltype.length) : null; }
    function over(e) { var ty = colTypeFromEvent(e); if (!ty) return; var ok = accepts(o.accept, ty).ok; e.preventDefault(); e.dataTransfer.dropEffect = ok ? "copy" : "none"; el.classList.toggle("rh-drop-ok", ok); el.classList.toggle("rh-drop-bad", !ok); }
    function leave() { el.classList.remove("rh-drop-ok", "rh-drop-bad"); }
    function drop(e) {
      leave(); if (typesOf(e).indexOf(MIME.column) < 0) return; e.preventDefault();
      var c; try { c = JSON.parse(e.dataTransfer.getData(MIME.column)); } catch (err) { return; }
      var chk = accepts(o.accept, c.type); if (!chk.ok) { draw(chk.reason); if (ui) ui.toast(chk.reason, { kind: "warn" }); RH.emit("bind:rejected", { role: o.role, column: c, reason: chk.reason }); return; }
      if (multiple) { if (val.indexOf(c.name) < 0) val = val.concat(c.name); } else val = c.name; emit(); draw(); RH.emit("bind:accepted", { role: o.role, column: c });
    }
    el.addEventListener("dragenter", over); el.addEventListener("dragover", over); el.addEventListener("dragleave", leave); el.addEventListener("drop", drop);
    draw();
    return { get: function () { return multiple ? val.slice() : val; }, set: function (v) { val = multiple ? (Array.isArray(v) ? v : (v ? [v] : [])) : (v || ""); draw(); }, refresh: function () { draw(); },
             destroy: function () { el.removeEventListener("dragenter", over); el.removeEventListener("dragover", over); el.removeEventListener("dragleave", leave); el.removeEventListener("drop", drop); el.innerHTML = ""; } };
  }

  function palette(el, items, o) {
    injectCss(); o = o || {}; el.classList.add("rh-cards"); el.innerHTML = "";
    items.forEach(function (it) {
      var c = root.document.createElement("div"); c.className = "rh-card"; c.tabIndex = 0; c.setAttribute("role", "button"); c.setAttribute("aria-label", "Add " + (it.label || it.component) + " (drag onto the report, or press Enter)");
      c.innerHTML = esc(it.label || it.component) + (it.desc ? "<small>" + esc(it.desc) + "</small>" : "");
      dragSource(c, function (dt) { dt.setData(MIME.component, it.component); dt.setData("text/plain", it.component); });
      if (o.onAdd) { c.addEventListener("dblclick", function () { o.onAdd(it.component); }); c.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); o.onAdd(it.component); } }); }
      el.appendChild(c);
    });
  }

  function valueChips(el, paths) {
    injectCss(); el.classList.add("rh-chips"); el.innerHTML = "";
    paths.forEach(function (p) {
      var b = root.document.createElement("span"); b.className = "rh-chip"; b.tabIndex = 0; b.title = "Drag into the narrative: {{" + p.path + (p.spec ? "|" + p.spec : "") + "}}"; b.innerHTML = esc(p.label || p.path);
      dragSource(b, function (dt) { dt.setData(MIME.value, JSON.stringify({ path: p.path, spec: p.spec || "" })); dt.setData("text/plain", "{{" + p.path + (p.spec ? "|" + p.spec : "") + "}}"); });
      el.appendChild(b);
    });
  }
  function acceptValues(el, onDrop) {                                        // onDrop(path, spec, event)
    function over(e) { if (typesOf(e).indexOf(MIME.value) < 0) return; e.preventDefault(); e.dataTransfer.dropEffect = "copy"; el.classList.add("rh-accept-ok"); }
    function leave() { el.classList.remove("rh-accept-ok"); }
    el.addEventListener("dragenter", over); el.addEventListener("dragover", over); el.addEventListener("dragleave", leave);
    el.addEventListener("drop", function (e) { leave(); if (typesOf(e).indexOf(MIME.value) < 0) return; e.preventDefault(); try { var v = JSON.parse(e.dataTransfer.getData(MIME.value)); onDrop(v.path, v.spec, e); } catch (err) { /* ignore malformed */ } });
  }

  RH.register({ name: "rh-bind", version: "1.1.0", deps: ["rh-core"],
    api: { accepts: accepts, compatible: compatible, autoBind: autoBind, columnChips: columnChips, slot: slot, palette: palette, valueChips: valueChips, acceptValues: acceptValues, autoScroll: autoScroll, scrollStep: scrollStep, MIME: MIME, injectCss: injectCss, CSS: CSS } });
})(typeof window !== "undefined" ? window : globalThis);

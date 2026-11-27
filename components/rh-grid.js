/*!
 * rh-grid v1.0.0  (Report Hub)
 * Report layout grid: 12-column fluid panels you can reorder (drag the handle OR keyboard), resize (span 3-12), add (drop a palette
 * card) and remove. Layout items use the manifest schema: {id, component, span, order, options, bindings}.
 * Dependencies: rh-core. Optional: rh-ui (toasts).  Native HTML5 drag and drop (mouse); full keyboard parity. No touch drag in v1.
 *
 * Pure layout functions (immutable; exported for tests and the report assembler)
 *   Grid.SPANS | Grid.normalize(layout) | Grid.moveItem(layout,id,toIndex) | Grid.insertAt(layout,item,index) | Grid.removeItem(layout,id)
 *   Grid.setSpan(layout,id,span) | Grid.stepSpan(span,dir) | Grid.dropIndex(layout,overId,after,draggedId) | Grid.newId(layout,component)
 *
 * DOM
 *   Grid.mount(el, {layout, render(panel, bodyEl, api)->{destroy?,update?}, title(panel)->string, defaults(component)->{span,options,bindings},
 *                   onChange(layout, why)}) -> handle
 *   handle: getLayout() | add(spec,index?) | remove(id) | move(id,index) | setSpan(id,span) | update(id,patch) | getBody(id) | destroy()
 *   Keyboard on a panel handle: Arrow Up/Left = earlier, Arrow Down/Right = later, Shift+Left/Right = narrower/wider, Delete = remove.
 *   Accepts drops of MIME application/x-rh-panel (move) and application/x-rh-component (add; payload = component name).
 */
(function (root) {
  "use strict";
  var RH = root.RH;
  if (!RH || !RH.core) throw new Error("rh-grid requires rh-core");
  var esc = RH.escapeHtml, SPANS = [3, 4, 5, 6, 7, 8, 12];
  var MIME_PANEL = "application/x-rh-panel", MIME_COMP = "application/x-rh-component";

  /* ---------- pure layout functions ---------- */
  function normalize(layout) { return layout.map(function (p, i) { return Object.assign({}, p, { order: i }); }); }
  function idxOf(layout, id) { for (var i = 0; i < layout.length; i++) if (layout[i].id === id) return i; return -1; }
  function moveItem(layout, id, to) {
    var i = idxOf(layout, id); if (i < 0) return layout; var a = layout.slice(), it = a.splice(i, 1)[0];
    a.splice(Math.max(0, Math.min(a.length, to)), 0, it); return normalize(a);
  }
  function insertAt(layout, item, index) { var a = layout.slice(); a.splice(index == null ? a.length : Math.max(0, Math.min(a.length, index)), 0, item); return normalize(a); }
  function removeItem(layout, id) { return normalize(layout.filter(function (p) { return p.id !== id; })); }
  function setSpan(layout, id, span) { if (SPANS.indexOf(span) < 0) throw new Error("span must be one of " + SPANS.join(",")); return layout.map(function (p) { return p.id === id ? Object.assign({}, p, { span: span }) : p; }); }
  function stepSpan(span, dir) { var i = SPANS.indexOf(span); if (i < 0) i = SPANS.indexOf(6); return SPANS[Math.max(0, Math.min(SPANS.length - 1, i + dir))]; }
  function dropIndex(layout, overId, after, draggedId) {
    var rest = layout.filter(function (p) { return p.id !== draggedId; }), j = idxOf(rest, overId); if (j < 0) return rest.length; return after ? j + 1 : j;
  }
  function newId(layout, component) {
    var base = String(component).replace(/^rh-/, ""), n = 1, ids = {}; layout.forEach(function (p) { ids[p.id] = 1; }); while (ids[base + "-" + n]) n++; return base + "-" + n;
  }

  var CSS = ".rh-grid{display:grid;grid-template-columns:repeat(12,minmax(0,1fr));gap:16px;align-items:start}" +
    ".rh-panel{grid-column:span 12;background:var(--panel,#121923);border:1px solid var(--line,#243044);border-radius:12px;padding:14px 16px;min-width:0;position:relative}" +
    ".rh-s3{grid-column:span 3}.rh-s4{grid-column:span 4}.rh-s5{grid-column:span 5}.rh-s6{grid-column:span 6}.rh-s7{grid-column:span 7}.rh-s8{grid-column:span 8}.rh-s12{grid-column:span 12}" +
    "@media(max-width:980px){.rh-s3,.rh-s4,.rh-s5,.rh-s6{grid-column:span 6}.rh-s7,.rh-s8{grid-column:span 12}}@media(max-width:560px){.rh-panel{grid-column:span 12!important}}" +
    ".rh-ph{display:flex;align-items:center;gap:8px;margin-bottom:10px}.rh-ph .t{flex:1;font:700 13px var(--sans,system-ui);color:var(--ink,#e6edf5);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}" +
    ".rh-ph button,.rh-ph select{background:var(--raised,#1a2332);color:var(--muted,#93a3b8);border:1px solid var(--line-2,#33425a);border-radius:7px;padding:3px 8px;font:12px var(--mono,monospace);cursor:pointer}" +
    ".rh-ph button:hover,.rh-ph select:hover{color:var(--ink,#e6edf5);border-color:var(--accent,#2dd4bf)}.rh-ph .handle{cursor:grab;letter-spacing:-2px}.rh-ph .handle:active{cursor:grabbing}" +
    ".rh-panel.dragging{opacity:.45}.rh-panel.rh-drop-before{box-shadow:-6px 0 0 -2px var(--accent,#2dd4bf),0 -6px 0 -2px var(--accent,#2dd4bf)}.rh-panel.rh-drop-after{box-shadow:6px 0 0 -2px var(--accent,#2dd4bf),0 6px 0 -2px var(--accent,#2dd4bf)}" +
    ".rh-grid.rh-drop-end{outline:2px dashed var(--accent,#2dd4bf);outline-offset:6px}.rh-grid:empty::before{content:'Drop a component here to start';grid-column:span 12;padding:40px;text-align:center;color:var(--faint,#5e6e84);border:1.5px dashed var(--line-2,#33425a);border-radius:12px}" +
    ".rh-live{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}";
  function injectCss() { if (root.document && !root.document.getElementById("rh-grid-css")) { var s = root.document.createElement("style"); s.id = "rh-grid-css"; s.textContent = CSS; root.document.head.appendChild(s); } }
  function hasType(e, m) { return e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], m) >= 0; }

  function mount(el, o) {
    injectCss(); o = o || {};
    var layout = normalize((o.layout || []).map(function (p) { return Object.assign({ span: 6, options: {}, bindings: {} }, p); }));
    var doc = root.document, panels = {}, live = doc.createElement("div"), dragId = null;
    el.classList.add("rh-grid"); live.className = "rh-live"; live.setAttribute("aria-live", "polite"); el.parentNode && el.parentNode.insertBefore(live, el.nextSibling);
    function announce(t) { live.textContent = ""; setTimeout(function () { live.textContent = t; }, 10); }
    function title(p) { return o.title ? o.title(p) : p.component + " · " + p.id; }
    function emit(why) { if (o.onChange) o.onChange(layout.map(function (p) { return Object.assign({}, p); }), why); RH.emit("grid:change", { layout: layout, why: why }); }

    function build(p) {
      var sec = doc.createElement("section"); sec.className = "rh-panel rh-s" + p.span; sec.dataset.id = p.id;
      sec.innerHTML = "<div class='rh-ph'><button class='handle' type='button' aria-label='Move panel " + esc(title(p)) + " (arrow keys; shift+arrows resize; Delete removes)' title='Drag to move. Keys: arrows move, Shift+Left/Right resize, Delete removes'>⠿⠿</button>" +
        "<span class='t'>" + esc(title(p)) + "</span><select aria-label='Panel width' data-r='span'>" + SPANS.map(function (s) { return "<option value='" + s + "'" + (s === p.span ? " selected" : "") + ">" + s + "/12</option>"; }).join("") + "</select>" +
        "<button type='button' data-r='rm' aria-label='Remove panel'>✕</button></div><div class='rh-body'></div>";
      var handle = sec.querySelector(".handle"), body = sec.querySelector(".rh-body");
      handle.addEventListener("mousedown", function () { sec.draggable = true; });
      handle.addEventListener("mouseup", function () { sec.draggable = false; });
      sec.addEventListener("dragstart", function (e) { if (e.target !== sec) return; dragId = p.id; e.dataTransfer.setData(MIME_PANEL, p.id); e.dataTransfer.effectAllowed = "move"; sec.classList.add("dragging"); });
      sec.addEventListener("dragend", function () { sec.draggable = false; sec.classList.remove("dragging"); dragId = null; clearMarks(); });
      sec.querySelector("[data-r=span]").addEventListener("change", function (e) { api.setSpan(p.id, +e.target.value); });
      sec.querySelector("[data-r=rm]").addEventListener("click", function () { api.remove(p.id); });
      handle.addEventListener("keydown", function (e) {
        var i = idxOf(layout, p.id), k = e.key, ok = true;
        if (e.shiftKey && (k === "ArrowLeft" || k === "ArrowRight")) api.setSpan(p.id, stepSpan(layout[i].span, k === "ArrowRight" ? 1 : -1));
        else if (k === "ArrowUp" || k === "ArrowLeft") api.move(p.id, i - 1);
        else if (k === "ArrowDown" || k === "ArrowRight") api.move(p.id, i + 1);
        else if (k === "Delete") api.remove(p.id); else ok = false;
        if (ok) { e.preventDefault(); var h = el.querySelector("[data-id='" + p.id + "'] .handle"); if (h) h.focus(); }
      });
      panels[p.id] = { sec: sec, body: body, inst: null };
      if (o.render) panels[p.id].inst = o.render(p, body, api) || null;
      return sec;
    }
    function syncDom() {
      layout.forEach(function (p, i) { var rec = panels[p.id]; if (!rec) return; rec.sec.className = "rh-panel rh-s" + p.span + (rec.sec.classList.contains("dragging") ? " dragging" : ""); rec.sec.querySelector("[data-r=span]").value = String(p.span); if (el.children[i] !== rec.sec) el.insertBefore(rec.sec, el.children[i] || null); });
    }
    function clearMarks() { Array.prototype.forEach.call(el.querySelectorAll(".rh-drop-before,.rh-drop-after"), function (n) { n.classList.remove("rh-drop-before", "rh-drop-after"); }); el.classList.remove("rh-drop-end"); }

    el.addEventListener("dragover", function (e) {
      var isPanel = hasType(e, MIME_PANEL), isComp = hasType(e, MIME_COMP); if (!isPanel && !isComp) return;
      e.preventDefault(); e.dataTransfer.dropEffect = isPanel ? "move" : "copy"; clearMarks();
      var over = e.target.closest && e.target.closest(".rh-panel");
      if (!over || over.parentNode !== el) { el.classList.add("rh-drop-end"); return; }
      var r = over.getBoundingClientRect(), wide = layout[idxOf(layout, over.dataset.id)].span >= 12, after = wide ? e.clientY > r.top + r.height / 2 : e.clientX > r.left + r.width / 2;
      if (over.dataset.id !== dragId) over.classList.add(after ? "rh-drop-after" : "rh-drop-before");
    });
    el.addEventListener("dragleave", function (e) { if (!el.contains(e.relatedTarget)) clearMarks(); });
    el.addEventListener("drop", function (e) {
      var isPanel = hasType(e, MIME_PANEL), isComp = hasType(e, MIME_COMP); if (!isPanel && !isComp) return;
      e.preventDefault(); var over = e.target.closest && e.target.closest(".rh-panel"), overId = over && over.parentNode === el ? over.dataset.id : null, after = false;
      if (overId) { var r = over.getBoundingClientRect(), wide = layout[idxOf(layout, overId)].span >= 12; after = wide ? e.clientY > r.top + r.height / 2 : e.clientX > r.left + r.width / 2; }
      clearMarks();
      if (isPanel) { var id = e.dataTransfer.getData(MIME_PANEL); if (!id || id === overId) return; api.move(id, overId ? dropIndex(layout, overId, after, id) : layout.length - 1); }
      else { var comp = e.dataTransfer.getData(MIME_COMP); if (comp) api.add({ component: comp }, overId ? dropIndex(layout, overId, after, null) : undefined); }
    });

    var api = {
      getLayout: function () { return layout.map(function (p) { return Object.assign({}, p); }); },
      getBody: function (id) { return panels[id] && panels[id].body; },
      getInstance: function (id) { return panels[id] && panels[id].inst; },
      add: function (spec, index) {
        var d = o.defaults ? o.defaults(spec.component) || {} : {}, item = Object.assign({ span: 6, options: {}, bindings: {} }, d, spec);
        item.options = Object.assign({}, d.options, spec.options); item.bindings = Object.assign({}, d.bindings, spec.bindings); item.id = spec.id || newId(layout, spec.component);
        layout = insertAt(layout, item, index); var sec = build(layout[idxOf(layout, item.id)]); el.appendChild(sec); syncDom(); announce("Added " + title(item) + " at position " + (idxOf(layout, item.id) + 1)); emit("add"); return item.id;
      },
      remove: function (id) { var rec = panels[id]; if (!rec) return; if (rec.inst && rec.inst.destroy) rec.inst.destroy(); rec.sec.remove(); delete panels[id]; var t = title(layout[idxOf(layout, id)]); layout = removeItem(layout, id); announce("Removed " + t); emit("remove"); },
      move: function (id, index) {
        var i = idxOf(layout, id); if (i < 0) return; var j = Math.max(0, Math.min(layout.length - 1, index)); if (j === i) return;
        layout = moveItem(layout, id, j); syncDom(); announce(title(layout[j]) + " moved to position " + (j + 1) + " of " + layout.length); emit("move");
      },
      setSpan: function (id, span) { layout = setSpan(layout, id, span); syncDom(); announce("Width " + span + " of 12"); emit("resize"); },
      update: function (id, patch) { layout = layout.map(function (p) { return p.id === id ? Object.assign({}, p, patch) : p; }); emit("update"); },
      destroy: function () { Object.keys(panels).forEach(function (id) { var r = panels[id]; if (r.inst && r.inst.destroy) r.inst.destroy(); }); el.innerHTML = ""; live.remove(); }
    };
    layout.forEach(function (p) { el.appendChild(build(p)); });
    return api;
  }

  RH.register({ name: "rh-grid", version: "1.0.0", deps: ["rh-core"],
    api: { mount: mount, SPANS: SPANS, MIME_PANEL: MIME_PANEL, MIME_COMPONENT: MIME_COMP, normalize: normalize, moveItem: moveItem, insertAt: insertAt, removeItem: removeItem, setSpan: setSpan, stepSpan: stepSpan, dropIndex: dropIndex, newId: newId, injectCss: injectCss, CSS: CSS } });
})(typeof window !== "undefined" ? window : globalThis);

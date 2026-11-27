/*!
 * rh-narrative v1.0.0  (Report Hub)
 * Editable narrative text with live tokens {{path|format}} bound to rh-values. View mode shows resolved values;
 * Edit mode shows the raw template in a textarea. The template string is what is saved in the manifest.
 * Dependencies: rh-core, rh-values.
 *
 * Token grammar:  {{ path }}  or  {{ path | spec }}     path = [A-Za-z0-9_.-]+ ; spec as in Values.format (n1, int, sig3, pct1, ci, ci n1, date, text)
 *   Unknown path renders as a warning chip "⟨path: no value⟩" (never silently blank).
 *
 * API
 *   Narrative.render(el, {template, onChange(template), editable:true, title}) -> {getTemplate(), setTemplate(t), insertToken(path, spec?), destroy()}
 *   Narrative.resolve(template) -> plain-text string with values substituted (used for export/print)
 *   Narrative.tokens(template) -> [{path, spec, raw}]
 *   Narrative.toHtml(template) -> safe HTML string (text escaped, newlines -> <br>, tokens -> <span data-live>)
 * Usage:  Narrative.render(div, {template:"Median wait was {{wait.median|n1}} min (95% CI {{wait.medianCI|ci n1}})."});
 */
(function (root) {
  "use strict";
  var RH = root.RH;
  if (!RH || !RH.get("rh-values")) throw new Error("rh-narrative requires rh-core and rh-values");
  var V = RH.get("rh-values"), esc = RH.escapeHtml, TOK = /\{\{\s*([A-Za-z0-9_.-]+)\s*(?:\|\s*([^}]*?)\s*)?\}\}/g;
  var CSS = ".rh-narr .body{border-left:3px solid var(--accent,#2dd4bf);padding:4px 0 4px 14px;color:var(--ink,#e6edf5);line-height:1.6}" +
    ".rh-narr [data-live]{font-family:var(--mono,monospace);color:var(--accent,#2dd4bf);background:var(--accent-soft,rgba(45,212,191,.14));padding:0 5px;border-radius:4px}" +
    ".rh-narr [data-missing]{font-family:var(--mono,monospace);color:var(--warn,#fbbf24);border:1px dashed var(--warn,#fbbf24);padding:0 5px;border-radius:4px}" +
    ".rh-narr textarea{width:100%;min-height:7em;background:var(--raised,#1a2332);color:var(--ink,#e6edf5);border:1px solid var(--line-2,#33425a);border-radius:8px;padding:10px;font:13px/1.5 var(--mono,monospace);resize:vertical}";
  function injectCss() { if (root.document && !root.document.getElementById("rh-narr-css")) { var s = root.document.createElement("style"); s.id = "rh-narr-css"; s.textContent = CSS; root.document.head.appendChild(s); } }

  function tokens(t) { var out = [], m; TOK.lastIndex = 0; while ((m = TOK.exec(t))) out.push({ path: m[1], spec: m[2] || "", raw: m[0] }); return out; }
  function resolve(t) { return t.replace(TOK, function (_, p, spec) { var v = V.get(p); return v === undefined ? "⟨" + p + ": no value⟩" : V.format(v, spec || ""); }); }
  function toHtml(t) {
    var out = "", last = 0, m; TOK.lastIndex = 0;
    while ((m = TOK.exec(t))) {
      out += esc(t.slice(last, m.index)).replace(/\n/g, "<br>"); last = TOK.lastIndex;
      var v = V.get(m[1]), meta = V.meta(m[1]), tip = meta && (meta.how || meta.label) ? " title='" + esc((meta.label ? meta.label + ": " : "") + (meta.how || "")) + "'" : "";
      out += v === undefined ? "<span data-missing='1'>⟨" + esc(m[1]) + ": no value⟩</span>" : "<span data-live='" + esc(m[1]) + "'" + tip + ">" + esc(V.format(v, m[2] || "")) + "</span>";
    }
    return out + esc(t.slice(last)).replace(/\n/g, "<br>");
  }

  function render(el, o) {
    injectCss(); o = o || {}; var tpl = o.template || "", editing = false, ta = null, editable = o.editable !== false; el.classList.add("rh-narr");
    function emit() { if (o.onChange) o.onChange(tpl); RH.emit("narrative:change", { template: tpl }); }
    function draw() {
      if (editing) {
        el.innerHTML = "<textarea aria-label='Narrative template' spellcheck='false'></textarea><div class='chips' style='margin-top:8px'><span class='chip'>tokens: {{path|format}} — " + V.paths().slice(0, 12).map(esc).join(", ") + (V.paths().length > 12 ? ", …" : "") + "</span></div>" +
          "<div style='margin-top:8px'><button class='btn pri' data-act='done'>Done</button></div>";
        ta = el.querySelector("textarea"); ta.value = tpl; ta.focus(); ta.oninput = function () { tpl = ta.value; };
        el.querySelector("[data-act=done]").onclick = function () { editing = false; emit(); draw(); };
      } else {
        el.innerHTML = (o.title ? "<div class='ph'><h2>" + esc(o.title) + "</h2>" : "<div class='ph'><span></span>") + (editable ? "<button class='btn' data-act='edit'>Edit</button>" : "") + "</div><div class='body'>" + toHtml(tpl) + "</div>";
        var b = el.querySelector("[data-act=edit]"); if (b) b.onclick = function () { editing = true; draw(); };
      }
    }
    var unsub = V.subscribe(function () { if (!editing) { var body = el.querySelector(".body"); if (body) body.innerHTML = toHtml(tpl); } });
    draw();
    return {
      getTemplate: function () { return tpl; }, setTemplate: function (t) { tpl = t; draw(); },
      insertToken: function (path, spec) { var tk = "{{" + path + (spec ? "|" + spec : "") + "}}"; if (editing && ta) { var s = ta.selectionStart; tpl = ta.value.slice(0, s) + tk + ta.value.slice(ta.selectionEnd); ta.value = tpl; } else tpl += (tpl && !/\s$/.test(tpl) ? " " : "") + tk; draw(); emit(); },
      destroy: function () { unsub(); el.innerHTML = ""; }
    };
  }
  RH.register({ name: "rh-narrative", version: "1.0.0", deps: ["rh-core", "rh-values"], api: { render: render, resolve: resolve, tokens: tokens, toHtml: toHtml, injectCss: injectCss, CSS: CSS } });
})(typeof window !== "undefined" ? window : globalThis);

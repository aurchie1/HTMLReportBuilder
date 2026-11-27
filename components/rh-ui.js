/*!
 * rh-ui v1.0.0  (Report Hub)
 * Theme manager (auto/light/dark + per-report token overrides), toast, confirm modal, page-wide drop guard.
 * Dependencies: rh-core.  Needs a DOM (browser only).
 *
 * API
 *   UI.setTheme(mode, {save?, tokens?})   mode: "auto"|"light"|"dark"; tokens: {"--accent":"#..."} applied to :root
 *   UI.getTheme()                         -> {mode, resolved:"light"|"dark"}
 *   UI.initTheme(manifestTheme?)          -> restores saved choice (localStorage "rh-theme") else manifest else auto
 *   UI.toast(message, {kind:"ok|warn|bad|info", ms:3500})
 *   UI.confirm(title, message, {ok:"OK", cancel:"Cancel"}) -> Promise<boolean>
 *   UI.guardDrops()                       -> stops the browser navigating away when a file misses a dropzone
 *   UI.CSS                                -> base CSS string for toast/modal (inject with UI.injectCss())
 *
 * Usage
 *   RH.get("rh-ui").initTheme(manifest.theme); RH.get("rh-ui").toast("Saved", {kind:"ok"});
 */
(function (root) {
  "use strict";
  var RH = root.RH;
  if (!RH || !RH.core) throw new Error("rh-ui requires rh-core");
  var doc = root.document, esc = RH.escapeHtml, appliedTokens = [];

  var CSS = [
    ".rh-toasts{position:fixed;right:16px;bottom:16px;display:flex;flex-direction:column;gap:8px;z-index:1000}",
    ".rh-toast{background:var(--raised,#1a2332);color:var(--ink,#e6edf5);border:1px solid var(--line-2,#33425a);border-left:4px solid var(--info,#60a5fa);padding:10px 14px;border-radius:9px;font:13px var(--sans,system-ui);box-shadow:0 8px 24px rgba(0,0,0,.35);max-width:360px}",
    ".rh-toast.ok{border-left-color:var(--ok,#34d399)}.rh-toast.warn{border-left-color:var(--warn,#fbbf24)}.rh-toast.bad{border-left-color:var(--bad,#f87171)}",
    ".rh-modal-bg{position:fixed;inset:0;background:rgba(0,0,0,.55);display:grid;place-items:center;z-index:1001}",
    ".rh-modal{background:var(--panel,#121923);color:var(--ink,#e6edf5);border:1px solid var(--line-2,#33425a);border-radius:12px;padding:20px;width:min(440px,calc(100% - 32px));font:14px var(--sans,system-ui)}",
    ".rh-modal h2{margin:0 0 8px;font-size:16px}.rh-modal p{margin:0 0 16px;color:var(--muted,#93a3b8)}.rh-modal .rh-row{display:flex;gap:8px;justify-content:flex-end}"
  ].join("\n");
  function injectCss() {
    if (doc.getElementById("rh-ui-css")) return;
    var s = doc.createElement("style"); s.id = "rh-ui-css"; s.textContent = CSS; doc.head.appendChild(s);
  }

  function resolved(mode) {
    if (mode === "light" || mode === "dark") return mode;
    return root.matchMedia && root.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
  }
  var current = "auto";
  function setTheme(mode, o) {
    o = o || {}; current = mode;
    var r = doc.documentElement;
    if (mode === "auto") r.removeAttribute("data-theme"); else r.setAttribute("data-theme", mode);
    appliedTokens.forEach(function (k) { r.style.removeProperty(k); }); appliedTokens = [];
    Object.keys(o.tokens || {}).forEach(function (k) { if (/^--[\w-]+$/.test(k)) { r.style.setProperty(k, o.tokens[k]); appliedTokens.push(k); } });
    if (o.save) { try { localStorage.setItem("rh-theme", mode); } catch (e) {} }
    RH.emit("theme:change", { mode: mode, resolved: resolved(mode) });
  }
  function getTheme() { return { mode: current, resolved: resolved(current) }; }
  function initTheme(mt) {
    var saved = null; try { saved = localStorage.getItem("rh-theme"); } catch (e) {}
    setTheme(saved || (mt && mt.mode) || "auto", { tokens: mt && mt.tokens });
  }

  function toast(msg, o) {
    o = o || {}; injectCss();
    var box = doc.querySelector(".rh-toasts");
    if (!box) { box = doc.createElement("div"); box.className = "rh-toasts"; box.setAttribute("role", "status"); box.setAttribute("aria-live", "polite"); doc.body.appendChild(box); }
    var t = doc.createElement("div"); t.className = "rh-toast " + (o.kind || "info"); t.textContent = msg; box.appendChild(t);
    setTimeout(function () { t.remove(); }, o.ms || 3500);
  }

  function confirmDlg(title, message, o) {
    o = o || {}; injectCss();
    return new Promise(function (resolve) {
      var bg = doc.createElement("div"); bg.className = "rh-modal-bg";
      bg.innerHTML = '<div class="rh-modal" role="dialog" aria-modal="true" aria-label="' + esc(title) + '"><h2>' + esc(title) + "</h2><p>" + esc(message) +
        '</p><div class="rh-row"><button class="btn" data-r="0">' + esc(o.cancel || "Cancel") + '</button><button class="btn pri" data-r="1">' + esc(o.ok || "OK") + "</button></div></div>";
      function done(v) { doc.removeEventListener("keydown", key); bg.remove(); resolve(v); }
      function key(e) { if (e.key === "Escape") done(false); }
      bg.addEventListener("click", function (e) { var r = e.target.getAttribute && e.target.getAttribute("data-r"); if (r != null) done(r === "1"); else if (e.target === bg) done(false); });
      doc.addEventListener("keydown", key); doc.body.appendChild(bg); bg.querySelector('[data-r="1"]').focus();
    });
  }

  var guarded = false;
  function guardDrops() {
    if (guarded) return; guarded = true;
    ["dragover", "drop"].forEach(function (t) { root.addEventListener(t, function (e) { if (e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], "Files") >= 0) e.preventDefault(); }); });
  }

  RH.register({ name: "rh-ui", version: "1.0.0", deps: ["rh-core"],
    api: { setTheme: setTheme, getTheme: getTheme, initTheme: initTheme, toast: toast, confirm: confirmDlg, guardDrops: guardDrops, injectCss: injectCss, CSS: CSS } });
})(typeof window !== "undefined" ? window : globalThis);

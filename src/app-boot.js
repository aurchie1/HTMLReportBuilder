/* Report Hub application shell (v1.0). Not a reusable component: it wires the components together for the hub page and the report page.
 * Mode comes from <meta name="rh-mode">: "hub" (library + editor) or "report" (a single report opened from its own folder/file).
 * Everything is local: no network, no server. */
(function () {
  "use strict";
  var RH = window.RH, $ = function (id) { return document.getElementById(id); };
  var Cfg = RH.get("rh-config"), Pkg = RH.get("rh-package"), Ing = RH.get("rh-ingest"), Pr = RH.get("rh-profile"), Cl = RH.get("rh-clean"), G = RH.get("rh-grid"), B = RH.get("rh-bind"), P = RH.get("rh-panels"),
      V = RH.get("rh-values"), UI = RH.get("rh-ui"), St = RH.get("rh-store"), E = RH.get("rh-export"), Sm = RH.get("rh-sample"), Mp = RH.get("rh-map"), Src = RH.get("rh-sources"), Sq = RH.get("rh-sqlite"), Fl = RH.get("rh-filters"), Personal = RH.get("rh-personal"), esc = RH.escapeHtml;
  var modeMeta = document.querySelector('meta[name="rh-mode"]'), MODE = modeMeta ? modeMeta.content : "hub", cur = null, grids = {}, ctl = {}, editMode = true, unsub = null, filters = Fl ? Fl.create() : null, fsilent = false;

  /* ---------- shell ---------- */
  $("app").innerHTML = $("rh-shell").textContent;
  UI.guardDrops(); UI.initTheme();
  function syncThemeButtons() { var m = UI.getTheme().mode; Array.prototype.forEach.call(document.querySelectorAll(".seg button"), function (b) { b.setAttribute("aria-pressed", String(b.dataset.t === m)); }); }
  Array.prototype.forEach.call(document.querySelectorAll(".seg button"), function (b) { b.onclick = function () { UI.setTheme(b.dataset.t, { save: true }); syncThemeButtons(); }; }); syncThemeButtons();
  function toast(m, k) { UI.toast(m, { kind: k || "info", ms: k === "bad" ? 7000 : 3500 }); }
  function slug(s) { return String(s || "report").replace(/[^\w.-]+/g, "_").replace(/^_+|_+$/g, "") || "report"; }
  function utf8(s) { return RH.utf8(s); }
  function showView(v) {
    $("v-hub").hidden = v !== "hub"; $("v-personal").hidden = v !== "personal"; $("v-report").hidden = v !== "report";
    var nav = $("nav"); nav.innerHTML = "";
    var items = v === "hub" ? [["Reports", "v-hub"], ["Personal", "__personal"]] : v === "personal" ? [["Reports", "__hub"], ["Personal", "v-personal"]] : (MODE === "hub" ? [["← Hub", "__hub"], ["Personal", "__personal"]] : [["Personal", "__personal"]]).concat([["Data", "sec-data"], ["Analysis", "sec-analysis"], ["Summary", "sec-summary"], ["Export", "sec-export"]]);
    items.forEach(function (it, i) { var a = document.createElement("a"); a.textContent = it[0]; a.tabIndex = 0; a.setAttribute("role", "link"); if (i === 0 && v === "hub") a.className = "on";
      function go() { if (it[1] === "__hub") return v === "report" ? backToHub() : (showView("hub"), renderHub()); if (it[1] === "__personal") return showPersonal(); var el = $(it[1]); if (el) { if (el.tagName === "DETAILS") el.open = true; el.scrollIntoView({ behavior: "smooth", block: "start" }); } }
      a.onclick = go; a.onkeydown = function (e) { if (e.key === "Enter") go(); }; nav.appendChild(a); });
  }

  /* ---------- personal workspace ---------- */
  var personal = Personal ? Personal.create({ key: "rh.personal.v1" }) : null;
  function projectName(id) { var p = personal.get().projects.filter(function (x) { return x.id === id; })[0]; return p ? p.name : "Inbox"; }
  function itemActions(title, onComplete, onRemove) {
    var actions = document.createElement("div"); actions.className = "personal-actions";
    if (onComplete) { var ok = document.createElement("button"); ok.type = "button"; ok.title = "Toggle complete"; ok.textContent = "✓"; ok.onclick = onComplete; actions.appendChild(ok); }
    var rm = document.createElement("button"); rm.type = "button"; rm.title = "Delete " + title; rm.textContent = "×"; rm.onclick = onRemove; actions.appendChild(rm);
    return actions;
  }
  function renderPersonal() {
    if (!personal) { $("personal-stats").innerHTML = "<div class='personal-stat'><b>Unavailable</b><span>component missing</span></div>"; return; }
    var data = personal.get(), s = personal.stats();
    $("personal-stats").innerHTML = [
      ["tasks", s.tasks, "Open tasks"], ["overdue", s.overdue, "Overdue"], ["projects", s.projects, "Projects"], ["events", s.events, "Upcoming"], ["notes", s.notes, "Notes"]
    ].map(function (x) { return "<div class='personal-stat'><b>" + x[1] + "</b><span>" + esc(x[2]) + "</span></div>"; }).join("");
    var projectSelect = $("task-project"); projectSelect.innerHTML = data.projects.map(function (p) { return "<option value='" + esc(p.id) + "'>" + esc(p.name) + "</option>"; }).join("");
    $("task-count").textContent = s.tasks + " open";
    var taskList = $("task-list"); taskList.innerHTML = "";
    data.tasks.slice().sort(function (a, b) { return (a.status === "done") - (b.status === "done") || (a.due || "9999").localeCompare(b.due || "9999"); }).forEach(function (t) {
      var el = document.createElement("div"); el.className = "personal-item" + (t.status === "done" ? " done" : "");
      var main = document.createElement("div"); main.className = "personal-item-main"; main.innerHTML = "<div class='personal-item-title'>" + esc(t.title) + "</div><div class='personal-item-meta'>" + esc(projectName(t.project)) + " · " + esc(t.priority) + (t.due ? " · due " + esc(t.due) : "") + "</div>";
      el.appendChild(main); el.appendChild(itemActions("task", function () { personal.updateTask(t.id, { status: t.status === "done" ? "open" : "done" }); renderPersonal(); }, function () { personal.removeTask(t.id); renderPersonal(); }));
      taskList.appendChild(el);
    });
    if (!data.tasks.length) taskList.innerHTML = "<div class='empty'>No tasks yet.</div>";

    var eventList = $("event-list"); eventList.innerHTML = "";
    data.events.slice().sort(function (a, b) { return new Date(a.date) - new Date(b.date); }).forEach(function (e) {
      var el = document.createElement("div"); el.className = "personal-item";
      var d = new Date(e.date);
      el.innerHTML = "<div class='personal-item-main'><div class='personal-item-title'>" + esc(e.title) + "</div><div class='personal-item-meta'>" + esc(d.toLocaleString()) + "</div></div>";
      el.appendChild(itemActions("event", null, function () { personal.removeEvent(e.id); renderPersonal(); }));
      eventList.appendChild(el);
    });
    if (!data.events.length) eventList.innerHTML = "<div class='empty'>No upcoming events.</div>";

    var projectList = $("project-list"); projectList.innerHTML = "";
    data.projects.forEach(function (p) {
      var count = data.tasks.filter(function (t) { return t.project === p.id && t.status !== "done"; }).length;
      var el = document.createElement("div"); el.className = "personal-item"; el.innerHTML = "<div class='personal-item-main'><div class='personal-item-title'>" + esc(p.name) + "</div><div class='personal-item-meta'>" + count + " open tasks</div></div>";
      if (p.id !== "project-inbox") el.appendChild(itemActions("project", null, function () { personal.removeProject(p.id); renderPersonal(); }));
      projectList.appendChild(el);
    });

    var noteList = $("note-list"); noteList.innerHTML = "";
    data.notes.slice().sort(function (a, b) { return (b.updated || "").localeCompare(a.updated || ""); }).forEach(function (n) {
      var el = document.createElement("div"); el.className = "personal-item";
      el.innerHTML = "<div class='personal-item-main'><div class='personal-item-title'>" + esc(n.title) + "</div><div class='personal-item-meta personal-note'>" + esc(n.body) + "</div></div>";
      el.appendChild(itemActions("note", null, function () { personal.removeNote(n.id); renderPersonal(); }));
      noteList.appendChild(el);
    });
    if (!data.notes.length) noteList.innerHTML = "<div class='empty'>No notes yet.</div>";
  }
  function showPersonal() { showView("personal"); renderPersonal(); }

  $("task-form").onsubmit = function (e) { e.preventDefault(); try { personal.addTask({ title: $("task-title").value, project: $("task-project").value, due: $("task-due").value, priority: $("task-priority").value }); $("task-title").value = ""; $("task-due").value = ""; renderPersonal(); } catch (err) { toast(err.message, "bad"); } };
  $("event-form").onsubmit = function (e) { e.preventDefault(); try { personal.addEvent({ title: $("event-title").value, date: $("event-date").value }); $("event-title").value = ""; $("event-date").value = ""; renderPersonal(); } catch (err) { toast(err.message, "bad"); } };
  $("project-form").onsubmit = function (e) { e.preventDefault(); try { personal.addProject($("project-title").value); $("project-title").value = ""; renderPersonal(); } catch (err) { toast(err.message, "bad"); } };
  $("note-form").onsubmit = function (e) { e.preventDefault(); try { personal.addNote({ title: $("note-title").value, body: $("note-body").value }); $("note-title").value = ""; $("note-body").value = ""; renderPersonal(); } catch (err) { toast(err.message, "bad"); } };
  $("personal-clear").onclick = function () { if (!personal || !window.confirm("Clear all Personal Hub tasks, projects, events, and notes?")) return; personal.clear(); renderPersonal(); toast("Personal workspace cleared", "ok"); };
  $("personal-export").onclick = function () {
    if (!personal) return;
    var blob = new Blob([personal.exportJson()], { type: "application/json" }), a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = "personal-hub-" + new Date().toISOString().slice(0, 10) + ".json"; a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  };

  /* ---------- report state ---------- */
  function manifest() { return cur.pkg.manifest; }
  function dataEntry() { return manifest().data[0]; }
  function setStatus() { var s = $("r-status"); s.textContent = cur.dirty ? "unsaved changes" : "saved"; s.className = "chip " + (cur.dirty ? "warn" : "ok"); }
  var APP = "Report Hub " + RH.APP_VERSION;
  function touch() { if (!cur.dirty) { cur.dirty = true; manifest().meta.app = APP; manifest().meta.generated = new Date().toISOString(); $("r-gen").textContent = manifest().meta.generated.slice(0, 10); } setStatus(); }
function snapshot() { var m = JSON.parse(JSON.stringify(manifest())), f = filters ? filters.get() : {}; if (Object.keys(f).length) m.filters = f; else delete m.filters; return { manifest: m, files: cur.pkg.files }; }
  window.addEventListener("beforeunload", function (e) { if (cur && cur.dirty) { e.preventDefault(); e.returnValue = ""; } });

  function renderHeader() {
    var m = manifest(), d = dataEntry();
    $("r-title").value = m.meta.title; $("r-version").value = m.meta.version; $("r-author").value = m.meta.author; $("r-gen").textContent = (m.meta.generated || "").slice(0, 10) || "–";
    $("r-src").textContent = d ? d.file.split("/").pop() + (d.rows != null ? " · " + d.rows.toLocaleString() + " rows" : "") : "none yet";
    document.title = m.meta.title + " | Report Hub";
  }
  [["r-title", "title"], ["r-version", "version"], ["r-author", "author"]].forEach(function (p) { $(p[0]).oninput = function (e) { if (!cur) return; manifest().meta[p[1]] = e.target.value; touch(); if (p[1] === "title") document.title = e.target.value + " | Report Hub"; }; });

  function setEdit(on) {
    editMode = on; document.body.classList.toggle("view", !on); $("m-edit").setAttribute("aria-pressed", String(on)); $("m-view").setAttribute("aria-pressed", String(!on));
    ["r-title", "r-version", "r-author"].forEach(function (id) { $(id).readOnly = !on; });
  }
  $("m-edit").onclick = function () { setEdit(true); }; $("m-view").onclick = function () { setEdit(false); };

  /* ---------- data ---------- */
  function banner(msg) { var b = $("data-banner"); b.hidden = !msg; b.innerHTML = msg || ""; }
  function problemsChip(list) {
    var warn = list.filter(function (p) { return p.level !== "info"; }), c = $("r-problems"); c.hidden = !warn.length; if (!warn.length) return;
    c.className = "chip " + (warn.some(function (p) { return p.level === "error"; }) ? "bad" : "warn"); c.textContent = warn.length + " package issue" + (warn.length > 1 ? "s" : ""); c.title = warn.map(function (p) { return p.msg; }).join("\n");
  }
  async function loadData() {
    var d = dataEntry(); $("r-err").textContent = "";
    if (!d) { cur.raw = cur.frame = cur.prof = null; banner(""); $("data-file").textContent = "No data yet. Drop a file above."; $("quality").innerHTML = ""; $("preview").innerHTML = ""; $("schema").innerHTML = ""; $("clean").innerHTML = ""; renderSources(); return; }
    var bytes = cur.pkg.files[d.file];
    if (!bytes) { cur.raw = cur.frame = cur.prof = null; renderSources(); banner("Data file <b>" + esc(d.file) + "</b> was not found next to this report. Click <button class='btn' id='b-reconnect'>Reconnect folder</button> or drop the data file above." + (d.sha256 ? " Expected sha256 " + esc(d.sha256.slice(0, 12)) + "…" : "")); var rb = $("b-reconnect"); if (rb) rb.onclick = reconnect; return; }
    banner("");
    try {
      var pc = await parseEntry(d);
      cur.meta = pc.meta; d.rows = pc.frame.nrows; d.cleaning = d.cleaning || []; d.ingest = d.ingest || { types: {} };
      var ex = extras();
      for (var i = 0; i < ex.length; i++) { ex[i].ingest = ex[i].ingest || { types: {} }; try { await parseEntry(ex[i]); } catch (err) { cur.parsed[ex[i].id] = { error: "could not read: " + (err.message || err) }; } }
      combineSources(); d.schema = Pr.defaultSchema(cur.prof, d.schema);
      cur.sha = d.sha256 || RH.sha256Hex(bytes); applyClean(true);
    } catch (e) { cur.raw = cur.frame = null; renderSources(); $("r-err").textContent = "Could not read the data: " + (e.message || e); }
  }

  /* ---------- multiple sources: data[0] is the primary; data[1..] carry a `join` and are joined onto it in order ---------- */
  function extras() { return manifest().data.slice(1); }
  function entryById(id) { return manifest().data.filter(function (e) { return e.id === id; })[0]; }
  function labelOf(e) { return e.label || e.file.split("/").pop(); }
  async function parseEntry(e) {                                                       // parsed frames are cached until the bytes or type overrides change
    var bytes = cur.pkg.files[e.file]; if (!bytes) { delete cur.parsed[e.id]; return null; }
    var key = e.file + "|" + JSON.stringify((e.ingest && e.ingest.types) || {}), c = cur.parsed[e.id];
    if (c && c.frame && c.key === key && c.bytes === bytes) return c;
    var res = await Ing.load(new File([bytes], e.file.split("/").pop()), { types: (e.ingest && e.ingest.types) || {} });
    c = { key: key, bytes: bytes, frame: res.frame, columns: res.columns, meta: res.meta }; cur.parsed[e.id] = c; return c;
  }
  function combineSources() {
    var d = dataEntry(), pc = cur.parsed[d.id];
    var steps = extras().map(function (e) { var c = cur.parsed[e.id]; if (c && c.frame) e.rows = c.frame.nrows;
      return { id: e.id, frame: c && c.frame, join: e.join, missing: !cur.pkg.files[e.file] ? "file " + e.file + " not found (reconnect the folder or remove this source)" : c && c.error }; });
    var combo = Mp.combine({ id: d.id, frame: pc.frame }, steps);
    cur.combo = combo; cur.raw = combo.frame;
    cur.cols = combo.frame.names.map(function (nm) { var o = combo.origin[nm], c = o && cur.parsed[o.source]; return c && c.columns ? (c.columns[c.frame.names.indexOf(o.column)] || {}) : {}; });
    cur.prof = Pr.applyCoerced(Pr.profile(cur.raw), cur.cols, cur.raw.nrows);
  }
  function recombine() { var d = dataEntry(); if (!cur.parsed[d.id]) return; combineSources(); d.schema = Pr.defaultSchema(cur.prof, d.schema); applyClean(); renderHeader(); }
  function renderSources() {
    var wrap = $("src-wrap"), d = dataEntry(), pc = d && cur.parsed[d.id];
    if (!pc || !pc.frame || !cur.combo) { wrap.hidden = true; if (ctl.sources) { ctl.sources.destroy(); ctl.sources = null; } return; }
    wrap.hidden = false;
    ctl.sources = Src.render($("sources"), {
      primary: { id: d.id, label: labelOf(d), rows: pc.frame.nrows, cols: pc.frame.ncols, sql: d.sqlite && d.sqlite.query },
      onSql: Sq ? editQuery : null,
      extras: extras().map(function (e) { var c = cur.parsed[e.id]; return { id: e.id, label: labelOf(e), rows: c && c.frame ? c.frame.nrows : null, cols: c && c.frame ? c.frame.ncols : null, join: e.join, sql: e.sqlite && e.sqlite.query }; }),
      steps: cur.combo.steps, result: { rows: cur.raw.nrows, cols: cur.raw.ncols },
      onJoin: function (id, j) { entryById(id).join = j; touch(); recombine(); },
      onRemove: function (id) {
        var e = entryById(id); if (!e || !window.confirm("Remove the source '" + labelOf(e) + "'? Panels using its columns will show them as missing.")) return;
        manifest().data = manifest().data.filter(function (x) { return x !== e; }); delete cur.pkg.files[e.file]; delete cur.parsed[e.id]; touch(); recombine(); toast("Removed " + labelOf(e), "ok");
      } });
  }
  /* SQLite: the .db stays outside the report; only the query result (CSV) + {db, query, connection} are saved. db bytes are kept in memory for re-querying this session */
  async function sqliteFirst(f, prev) {
    if (!Sq || !RH.get("rh-sqljs") || !f) return null;
    var head = new Uint8Array(await f.slice(0, 16).arrayBuffer()); if (!Sq.isSqlite(head)) { if (Sq.isSqliteName(f.name)) throw new Error(f.name + " is not a SQLite database file."); return null; }
    var bytes = new Uint8Array(await f.arrayBuffer()); cur.dbs[f.name] = bytes;
    var r = await Sq.dialog({ name: f.name, bytes: bytes, query: prev && prev.query, connection: prev && prev.connection });
    if (!r) return { cancelled: true };
    var sq = { db: f.name, query: r.query }; if (r.connection) sq.connection = r.connection;
    return { file: r.file, label: f.name, meta: { sqlite: sq }, rows: r.result.rows.length };
  }
  function editQuery(id) {
    var e = entryById(id); if (!e || !e.sqlite) return;
    var run = function (bytes, name) {
      cur.dbs[name] = bytes;
      Sq.dialog({ name: name, bytes: bytes, query: e.sqlite.query, connection: e.sqlite.connection }).then(async function (r) {
        if (!r) return;
        cur.pkg.files[e.file] = new Uint8Array(await r.file.arrayBuffer()); e.sqlite = { db: name, query: r.query }; if (r.connection) e.sqlite.connection = r.connection;
        delete cur.parsed[e.id]; touch(); await loadData(); refreshPanels(); renderHeader(); toast("Re-ran the query: " + r.result.rows.length.toLocaleString() + " rows", "ok");
      }).catch(function (err) { toast(err.message, "warn"); });
    };
    if (cur.dbs[e.sqlite.db]) return run(cur.dbs[e.sqlite.db], e.sqlite.db);
    var inp = document.createElement("input"); inp.type = "file"; inp.accept = ".sqlite,.sqlite3,.db,.db3,.s3db,.sl3";   // must open inside the click gesture
    inp.onchange = function () { var f = inp.files[0]; if (f) f.arrayBuffer().then(function (b) { b = new Uint8Array(b); if (!Sq.isSqlite(b)) throw new Error(f.name + " is not a SQLite database file."); run(b, f.name); }).catch(function (err) { toast(err.message, "warn"); }); };
    toast("Choose " + e.sqlite.db + " to edit the query", "info"); inp.click();
  }
  function uniqueId(name) {
    var base = String(name || "source").replace(/\.[A-Za-z0-9]+$/, "").toLowerCase().replace(/[^a-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 30) || "source", id = base, k = 2;
    if (base === "data") id = base = "source";
    while (entryById(id) || Object.keys(cur.pkg.files).some(function (p) { return p.indexOf("data/" + id + ".") === 0; })) id = base + "_" + k++;
    return id;
  }
  async function addSource(file, label, meta) {
    if (!cur.raw) throw new Error("Load the primary data first; extra sources are joined onto it.");
    var bytes = new Uint8Array(await file.arrayBuffer()), ext = (/\.([A-Za-z0-9]+)$/.exec(file.name) || [0, "csv"])[1].toLowerCase(), id = uniqueId(label || file.name), path = "data/" + id + "." + ext;
    var e = { id: id, file: path, label: label || file.name, ingest: { types: {} }, join: { on: [], how: "left" } }; Object.assign(e, meta || {});
    cur.pkg.files[path] = bytes; manifest().data.push(e);
    var c;
    try { c = await parseEntry(e); } catch (err) { manifest().data.pop(); delete cur.pkg.files[path]; delete cur.parsed[id]; throw new Error("Could not read " + e.label + ": " + (err.message || err)); }
    var k = Mp.suggestKeys(cur.raw, c.frame)[0]; if (k) e.join.on = [{ left: k.left, right: k.right }];
    touch(); recombine();
    var st = cur.combo.steps.filter(function (s) { return s.id === id; })[0];
    toast(k && st && !st.error ? "Joined " + e.label + " on " + k.left + (k.left === k.right ? "" : " = " + k.right) + ". Check the match report under Sources & joins." : "Added " + e.label + ": choose the key columns to join on.", k ? "ok" : "warn");
  }
  function applyClean(initial) {
    var d = dataEntry(); if (!cur.raw) return;
    try { var r = Cl.apply(cur.raw, d.cleaning || []); cur.frame = r.frame; cur.cleanLog = r.log; $("r-err").textContent = ""; }
    catch (e) { cur.frame = cur.raw; cur.cleanLog = []; $("r-err").textContent = "Cleaning recipe problem: " + e.message + " (using ingested data)"; }
    renderIngestion(); if (!initial) { refreshPanels(); }
  }
  function renderIngestion() {
    var d = dataEntry(), m = cur.meta, raw = cur.raw, f = cur.frame, nx = extras().length;
    $("data-file").textContent = d.file + (nx ? " + " + nx + " joined source" + (nx > 1 ? "s" : "") : "") + " · " + raw.nrows.toLocaleString() + " rows × " + raw.ncols + " columns" + (f.nrows !== raw.nrows ? " → " + f.nrows.toLocaleString() + " after cleaning" : "") + " · parsed in " + m.ms + " ms · sha256 " + cur.sha.slice(0, 12) + "…";
    renderSources();
    Pr.renderQuality($("quality"), cur.prof); var extra = [];
    if (m.ragged) extra.push(m.ragged + " ragged rows padded/truncated"); if (m.blankLines) extra.push(m.blankLines + " blank lines skipped"); if (m.truncated) extra.push("truncated at maxRows");
    if (extra.length) $("quality").insertAdjacentHTML("afterbegin", "<div class='chips'>" + extra.map(function (x) { return "<span class='chip warn'>" + esc(x) + "</span>"; }).join("") + "</div>");
    var names = raw.names, rows = f.toRows(8), h = "<div class='scroll'><table><thead><tr>" + names.map(function (n) { return "<th>" + esc(n) + "</th>"; }).join("") + "</tr></thead><tbody>";
    rows.forEach(function (r) { h += "<tr>" + names.map(function (n) { var v = r[n], c = f.col(n); if (v === null) return "<td style='color:var(--faint)'>∅</td>"; if (c.type === "datetime") v = new Date(v).toISOString().slice(0, 19) + "Z"; return "<td class='" + (typeof v === "number" ? "n" : "") + "'>" + esc(String(v).slice(0, 40)) + "</td>"; }).join("") + "</tr>"; });
    $("preview").innerHTML = h + "</tbody></table></div>";
    if (ctl.schema) ctl.schema = null; ctl.schema = Pr.renderSchemaTable($("schema"), cur.prof, { schema: d.schema, onChange: function (schema, ch) {
      d.schema = schema; touch(); if (ch.key === "type") { var o = cur.combo && cur.combo.origin[ch.column], e = (o && entryById(o.source)) || d; e.ingest = e.ingest || { types: {} }; e.ingest.types[o ? o.column : ch.column] = ch.to; loadData().then(refreshPanels); } renderHeader(); } });
    if (ctl.clean) ctl.clean.destroy(); ctl.clean = Cl.render($("clean"), raw, d.cleaning, function (ops) { d.cleaning = ops; touch(); applyClean(); });
  }

  async function setDataFromFile(file, label, meta) {
    var bytes = new Uint8Array(await file.arrayBuffer()), ext = (/\.([A-Za-z0-9]+)$/.exec(file.name) || [0, "csv"])[1].toLowerCase(), first = !dataEntry();
    if (dataEntry()) { delete cur.pkg.files[dataEntry().file]; delete cur.parsed[dataEntry().id]; } var path = "data/data." + ext, mf = manifest();
    mf.data = [Object.assign({ id: "data", file: path, label: label || file.name, ingest: { types: {} }, cleaning: [], schema: [] }, meta || {})].concat(mf.data.slice(1));   // extra sources stay joined
    cur.pkg.files[path] = bytes; touch(); renderHeader(); await loadData(); renderHeader();
    if (first || (!grids.analysis || !grids.analysis.getLayout().length)) { mf.layout = []; mf.summary = []; startFromData(); } else refreshPanels(); renderHeader();
  }
  function startFromData() {
    if (!cur.frame) return; var s = P.starter(env.columns()); manifest().summary = s.summary; manifest().layout = s.layout; mountGrids();
  }
  async function reconnect() {
    try {
      if (!window.showDirectoryPicker) throw new Error("This browser cannot reopen folders; drop the data file onto the Data panel instead.");
      var files = await Pkg.readFolder(await window.showDirectoryPicker({ mode: "read" })), found = 0, miss = [];
      manifest().data.forEach(function (e) { var hit = files[e.file] || files[e.file.split("/").pop()]; if (hit) { cur.pkg.files[e.file] = hit; found++; } else if (!cur.pkg.files[e.file]) miss.push(e.file); });
      if (!found) throw new Error("'" + dataEntry().file + "' not found in that folder."); await loadData(); renderHeader(); refreshPanels(); toast(miss.length ? "Reconnected; still missing: " + miss.join(", ") : "Data reconnected", miss.length ? "warn" : "ok");
    } catch (e) { if (e && e.name !== "AbortError") toast(e.message, "warn"); }
  }
  (function () {                                                                      // data dropzone: we need the File itself (the app parses via loadData)
    var dz = $("r-drop"), inp = document.createElement("input"); inp.type = "file"; inp.hidden = true; inp.accept = ".csv,.tsv,.txt,.json,.ndjson,.jsonl,.sqlite,.sqlite3,.db,.db3,.s3db,.sl3"; dz.appendChild(inp); dz.tabIndex = 0; dz.setAttribute("role", "button");
    function go(f) { if (f) sqliteFirst(f, dataEntry() && dataEntry().sqlite).then(function (s) { if (s && s.cancelled) return; return s ? setDataFromFile(s.file, s.label, s.meta).then(function () { toast("Loaded " + s.rows.toLocaleString() + " rows from " + s.label, "ok"); }) : setDataFromFile(f); }).catch(function (e) { $("r-err").textContent = e.message; }); }
    function over(e) { e.preventDefault(); dz.classList.add("over"); } function out(e) { e.preventDefault(); dz.classList.remove("over"); }
    dz.addEventListener("dragenter", over); dz.addEventListener("dragover", over); dz.addEventListener("dragleave", out);
    dz.addEventListener("drop", function (e) { out(e); go(e.dataTransfer && e.dataTransfer.files[0]); });
    dz.addEventListener("click", function (e) { if (e.target !== inp) inp.click(); }); dz.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); inp.click(); } });
    inp.addEventListener("change", function () { go(inp.files[0]); inp.value = ""; });
    var Pa = RH.get("rh-paste");
    if (Pa) {
      var pasted = function (file, t) { setDataFromFile(file, "pasted data").then(function () { toast("Loaded " + t.rows.length.toLocaleString() + " pasted rows × " + t.names.length + " columns", "ok"); $("paste-wrap").open = false; }).catch(function (e) { $("r-err").textContent = e.message; }); };
      Pa.listen(dz, pasted); ctl.paste = Pa.box($("paste-box"), { onData: pasted });
    } else $("paste-wrap").hidden = true;
  })();
  (function () {                                                                      // "add another source" dropzone + paste box
    var dz = $("src-drop"), inp = document.createElement("input"), n = 0; inp.type = "file"; inp.hidden = true; inp.accept = ".csv,.tsv,.txt,.json,.ndjson,.jsonl,.sqlite,.sqlite3,.db,.db3,.s3db,.sl3"; dz.appendChild(inp); dz.tabIndex = 0; dz.setAttribute("role", "button");
    function go(f, label) { if (f) sqliteFirst(f).then(function (s) { if (s && s.cancelled) return; return s ? addSource(s.file, s.label, s.meta) : addSource(f, label); }).catch(function (e) { $("r-err").textContent = e.message; toast(e.message, "warn"); }); }
    function over(e) { e.preventDefault(); dz.classList.add("over"); } function out(e) { e.preventDefault(); dz.classList.remove("over"); }
    dz.addEventListener("dragenter", over); dz.addEventListener("dragover", over); dz.addEventListener("dragleave", out);
    dz.addEventListener("drop", function (e) { out(e); Array.prototype.forEach.call((e.dataTransfer && e.dataTransfer.files) || [], function (f) { go(f); }); });
    dz.addEventListener("click", function (e) { if (e.target !== inp) inp.click(); }); dz.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); inp.click(); } });
    inp.multiple = true; inp.addEventListener("change", function () { Array.prototype.forEach.call(inp.files, function (f) { go(f); }); inp.value = ""; });
    var Pa = RH.get("rh-paste");
    if (Pa) {
      var pasted = function (file) { n++; go(file, "pasted " + (n > 1 ? n : "source")); $("src-paste-wrap").open = false; ctl.srcPaste.setText(""); };
      Pa.listen(dz, pasted); ctl.srcPaste = Pa.box($("src-paste"), { onData: pasted, label: "Type or paste CSV, TSV, or JSON here to add it as another source." });
    } else $("src-paste-wrap").hidden = true;
  })();

  /* ---------- grids ---------- */
  var env = { getFrame: function (except) { var f = cur && cur.frame; return f && filters ? filters.apply(f, { except: except }) : f; }, columns: function () { return cur && cur.frame ? cur.frame.cols.map(function (c) { return { name: c.name, type: c.type }; }) : []; } };
  function mountGrid(key, el) {
    if (grids[key]) grids[key].destroy();
    grids[key] = G.mount($(el), { layout: manifest()[key === "analysis" ? "layout" : "summary"] || [], defaults: P.defaults, title: P.title,
      onChange: function (l) { manifest()[key === "analysis" ? "layout" : "summary"] = l; touch(); },
      render: function (p, body, api) { var inst = P.render(p, body, api, env); if (p.component === "rh-narrative") B.acceptValues(body, function (path, spec) { var h = body.children[1] && body.children[1].__narr; if (h) h.insertToken(path, spec); }); return inst; } });
  }
  function mountGrids() { mountGrid("analysis", "grid-analysis"); mountGrid("summary", "grid-summary"); renderTools(); }
  function refreshPanels() { ["analysis", "summary"].forEach(function (k) { var g = grids[k]; if (!g) return; g.getLayout().forEach(function (p) { var i = g.getInstance(p.id); if (i && i.refresh) i.refresh(); }); }); renderTools(); }
  if (filters) filters.subscribe(function () { if (fsilent || !cur) return; refreshPanels(); touch(); });
  function addComponent(c) { var g = (c === "rh-kpi" || c === "rh-narrative") ? grids.summary : grids.analysis; if (g) g.add({ component: c }); }
  var vt = 0;
  function renderTools() {
    B.palette($("pal"), P.list(), { onAdd: addComponent }); B.columnChips($("cols"), env.columns());
    clearTimeout(vt); vt = setTimeout(function () { B.valueChips($("vals"), V.paths().map(function (p) { var v = V.get(p); return { path: p, label: p, spec: Array.isArray(v) ? "ci sig3" : /\.n$/.test(p) ? "int" : /skew|rho/.test(p) ? "n2" : "sig3" }; })); }, 100);
  }

  /* ---------- open / close a report ---------- */
  async function openReport(pkg, o) {
    o = o || {}; if (unsub) { unsub(); unsub = null; }
    V.clear(); cur = { id: o.id || null, pkg: { manifest: Cfg.migrate(pkg.manifest), files: pkg.files || {} }, dirty: !!o.dirty, frame: null, raw: null, parsed: {}, combo: null, dbs: {} };
    if (filters) { fsilent = true; try { filters.fromJSON((pkg.manifest && pkg.manifest.filters) || {}); } catch (e) { filters.clearAll(); } fsilent = false; }
    showView("report"); renderHeader(); setStatus(); setEdit(o.edit !== false); $("r-save").hidden = MODE === "report"; $("r-back").hidden = MODE === "report"; problemsChip(o.problems || []);
    $("sec-data").open = !(o.collapseData);
    await loadData(); renderHeader();
    if (cur.frame && !manifest().layout.length && !manifest().summary.length) startFromData(); else mountGrids();
    unsub = V.subscribe(renderTools); window.scrollTo(0, 0);
  }
  function backToHub() { if (cur && cur.dirty && !window.confirm("You have unsaved changes. Leave without saving?")) return; cur = null; document.body.classList.remove("view"); document.title = "Report Hub"; showView("hub"); renderHub(); }
  $("r-back").onclick = backToHub;

  $("r-save").onclick = function () {
    var s = snapshot(); St.put({ id: cur.id, manifest: s.manifest, files: s.files }).then(function (id) { cur.id = id; cur.dirty = false; setStatus(); toast("Saved to this browser's hub", "ok"); }).catch(function (e) { toast(e.message, "bad"); });
  };

  /* ---------- exports ---------- */
  function pageParts() { return E.readParts(document); }
  $("x-folder").onclick = function () {
    var parts = pageParts(), s = snapshot();
    Pkg.saveFolder(s, { appHtml: function (m, f) { return E.folderHtml(parts, m, f); } }).then(function (mode) { cur.dirty = false; setStatus(); toast(mode === "folder" ? "Folder saved" : "Folder zip downloaded (this browser cannot write folders)", "ok"); }).catch(function (e) { if (e && e.name !== "AbortError") toast(e.message, "bad"); });
  };
  $("x-html").onclick = function () { try { var s = snapshot(); E.download(slug(s.manifest.meta.title) + ".html", E.standaloneHtml(s, pageParts()), "text/html"); toast("Standalone HTML downloaded", "ok"); } catch (e) { toast(e.message, "bad"); } };
  $("x-json").onclick = function () { var s = snapshot(), f = Pkg.buildFiles(s); E.download("manifest.json", f["manifest.json"], "application/json"); };
  $("x-csv").onclick = function () { if (!cur.frame) return toast("No data loaded", "warn"); E.download(slug(manifest().meta.title) + "_cleaned.csv", cur.frame.toCSV(), "text/csv"); };
  $("x-sqlite").onclick = function () {
    if (!cur.frame) return toast("No data loaded", "warn");
    E.sqliteBytes(cur.frame, { table: "data", schema: dataEntry().schema })
      .then(function (b) { E.download(slug(manifest().meta.title) + ".sqlite", b, "application/vnd.sqlite3"); toast("SQLite downloaded", "ok"); })
      .catch(function (e) { toast(e.message, "bad"); });
  };
  $("x-print").onclick = function () { E.print(); };

  /* ---------- hub ---------- */
  function fmtBytes(n) { return n > 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB"; }
  async function renderHub() {
    var list = []; try { list = await St.list(); } catch (e) { toast("Could not read the library: " + e.message, "bad"); }
    $("hub-meta").textContent = (St.mode() === "indexeddb" ? "stored in this browser (IndexedDB)" : "IndexedDB unavailable: reports live in memory only") + " · export a folder for a durable copy";
    var c = $("cards"); c.innerHTML = list.length ? "" : "<div class='empty'>No reports yet. Create the sample report, start a new one, or import a report folder.</div>";
    list.forEach(function (r) {
      var el = document.createElement("div"); el.className = "card"; el.innerHTML = "<h3>" + esc(r.title) + "</h3><div class='m'>v" + esc(r.version || "?") + (r.author ? " · " + esc(r.author) : "") + "</div><div class='m'>" + (r.rows != null ? r.rows.toLocaleString() + " rows · " : "") + fmtBytes(r.bytes) + " · updated " + esc((r.updated || "").slice(0, 16).replace("T", " ")) + "</div>" +
        "<div class='row'><button class='btn pri' data-a='open'>Open</button><button class='btn' data-a='export'>Export folder</button><button class='btn' data-a='dup'>Duplicate</button><button class='btn danger' data-a='del'>Delete</button></div>";
      el.querySelectorAll("button").forEach(function (b) { b.onclick = function () { cardAction(b.dataset.a, r); }; }); c.appendChild(el);
    });
  }
  async function cardAction(a, r) {
    try {
      var rec = await St.get(r.id); if (!rec) return renderHub();
      if (a === "open") { var parsed = Pkg.parseFiles(Object.assign({ "manifest.json": utf8(Cfg.serialize(rec.manifest)) }, rec.files), { mirrors: {} }); await openReport({ manifest: rec.manifest, files: rec.files }, { id: r.id, problems: parsed.problems, edit: true, collapseData: true }); }
      else if (a === "export") { var parts = pageParts(); await Pkg.saveFolder({ manifest: rec.manifest, files: rec.files }, { appHtml: function (m, f) { return E.folderHtml(parts, m, f); } }); toast("Exported", "ok"); }
      else if (a === "dup") { var m = JSON.parse(JSON.stringify(rec.manifest)); m.meta.title += " (copy)"; await St.put({ manifest: m, files: rec.files }); renderHub(); toast("Duplicated", "ok"); }
      else if (a === "del") { if (window.confirm("Delete '" + r.title + "' from this browser? Exported copies are not affected.")) { await St.remove(r.id); renderHub(); } }
    } catch (e) { if (e && e.name !== "AbortError") toast(e.message, "bad"); }
  }
  $("hub-ver").textContent = RH.APP_VERSION;
  $("hub-personal").onclick = showPersonal;
  $("hub-new").onclick = function () { openReport({ manifest: Cfg.defaults({ title: "Untitled report", generated: new Date().toISOString(), app: APP }), files: {} }, { dirty: true, edit: true }); };
  $("hub-sample").onclick = function () {
    var m = Cfg.defaults({ title: "Clinic wait-time analysis (synthetic)", version: "1.0.0", author: "Report Hub sample", generated: new Date().toISOString(), source: "synthetic_clinic.csv (seeded, no real data)", app: APP });
    m.data.push({ id: "clinic", file: "data/clinic.csv", ingest: { types: {} }, cleaning: [{ op: "dedupe" }, { op: "dropna", cols: ["wait_min"] }], schema: [] });
    openReport({ manifest: m, files: { "data/clinic.csv": utf8(Sm.csv()) } }, { dirty: true, edit: true });
  };
  async function importMap(files, label) {
    try {
      var r = Pkg.parseFiles(files, { mirrors: {} }), errs = r.problems.filter(function (p) { return p.level === "error"; });
      if (errs.length) throw new Error(errs[0].msg);
      var id = await St.put({ manifest: r.pkg.manifest, files: r.pkg.files }); toast("Imported " + (label || r.pkg.manifest.meta.title) + (r.problems.length ? " (" + r.problems.length + " note" + (r.problems.length > 1 ? "s" : "") + ")" : ""), r.problems.some(function (p) { return p.level === "warn"; }) ? "warn" : "ok"); await renderHub(); return id;
    } catch (e) { toast("Import failed: " + e.message, "bad"); }
  }
  async function importFileList(list) {
    var arr = Array.prototype.slice.call(list), files = {};
    if (arr.length === 1 && /\.zip$/i.test(arr[0].name)) { try { return importMap(await Pkg.unzip(new Uint8Array(await arr[0].arrayBuffer())), arr[0].name); } catch (e) { return toast("Import failed: " + e.message, "bad"); } }
    var prefix = null; arr.forEach(function (f) { if (f.webkitRelativePath) { var top = f.webkitRelativePath.split("/")[0]; prefix = prefix === null ? top : (prefix === top ? top : ""); } });
    for (var i = 0; i < arr.length; i++) { var f = arr[i], rel = f.webkitRelativePath ? f.webkitRelativePath.split("/").slice(1).join("/") : f.name; files[rel] = new Uint8Array(await f.arrayBuffer()); }
    if (!files["manifest.json"] && !files["manifest.js"]) return toast("Import failed: no manifest.json among the selected files", "bad");
    return importMap(files);
  }
  function entryFiles(entry, path, out) {
    return new Promise(function (res) {
      if (entry.isFile) entry.file(function (f) { out.push({ file: f, rel: path + f.name }); res(); }, function () { res(); });
      else { var rd = entry.createReader(), all = []; (function next() { rd.readEntries(function (es) { if (!es.length) return Promise.all(all.map(function (e) { return entryFiles(e, path + entry.name + "/", out); })).then(res); all = all.concat(Array.prototype.slice.call(es)); next(); }, function () { res(); }); })(); }
    });
  }
  async function importDrop(dt) {
    var items = dt.items && dt.items.length && dt.items[0].webkitGetAsEntry ? Array.prototype.slice.call(dt.items).map(function (i) { return i.webkitGetAsEntry(); }).filter(Boolean) : null;
    if (items && items.some(function (e) { return e.isDirectory; })) {
      var out = []; await Promise.all(items.map(function (e) { return entryFiles(e, "", out); })); var files = {}, top = items.length === 1 && items[0].isDirectory ? items[0].name + "/" : "";
      for (var i = 0; i < out.length; i++) { var rel = out[i].rel; if (top && rel.indexOf(top) === 0) rel = rel.slice(top.length); files[rel] = new Uint8Array(await out[i].file.arrayBuffer()); }
      return importMap(files);
    }
    return importFileList(dt.files);
  }
  var hd = $("hub-drop");
  ["dragenter", "dragover"].forEach(function (t) { hd.addEventListener(t, function (e) { e.preventDefault(); hd.classList.add("over"); }); });
  ["dragleave"].forEach(function (t) { hd.addEventListener(t, function () { hd.classList.remove("over"); }); });
  hd.addEventListener("drop", function (e) { e.preventDefault(); hd.classList.remove("over"); importDrop(e.dataTransfer); });
  hd.onclick = function () { $("hub-input").click(); }; hd.onkeydown = function (e) { if (e.key === "Enter") $("hub-input").click(); };
  $("hub-files").onclick = function () { $("hub-input").click(); }; $("hub-input").onchange = function (e) { importFileList(e.target.files); e.target.value = ""; };
  $("hub-folder").onclick = async function () {
    if (window.showDirectoryPicker) { try { return importMap(await Pkg.readFolder(await window.showDirectoryPicker({ mode: "read" }))); } catch (e) { if (e && e.name !== "AbortError") toast(e.message, "bad"); return; } }
    $("hub-dirinput").click();
  };
  $("hub-dirinput").onchange = function (e) { importFileList(e.target.files); e.target.value = ""; };

  /* ---------- start ---------- */
  window.__RH_APP__ = { openReport: openReport, importMap: importMap, renderHub: renderHub, state: function () { return cur; }, grids: function () { return grids; }, setEdit: setEdit, filters: filters };
  function startReportMode() {
    var m = null; try { m = Cfg.fromWindow(); } catch (e) { m = null; }
    if (!m) { showView("hub"); $("hub-meta").textContent = "This report page has no manifest.js next to it. Open the hub instead."; return; }
    var r = Pkg.parseFiles({ "manifest.json": utf8(Cfg.serialize(m)) }, { mirrors: window.__RH_DATA__ || {} });
    openReport({ manifest: r.pkg.manifest, files: r.pkg.files }, { problems: r.problems, edit: false, collapseData: true });
  }
  if (MODE === "report") startReportMode(); else { showView("hub"); renderHub(); }
})();

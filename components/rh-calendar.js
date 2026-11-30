/*!
 * rh-calendar v1.1.0  (Report Hub)
 * Month / week calendar for upcoming events or for visualising data by day (heat map).
 * All dates are epoch ms UTC, matching rh-ingest/rh-frame datetime columns; days are UTC days.
 * Dependencies: rh-core. Optional: rh-frame (fromFrame), rh-values (number formatting), rh-panels (adds the "rh-calendar" panel).
 *
 * Event shape: {start, end?, title?, value?, category?, row?}   start/end epoch ms; end is exclusive when it falls exactly on midnight
 *
 * Pure
 *   Cal.dayKey(t) -> "YYYY-MM-DD"            Cal.startOfDay(t)        Cal.addDays(t, n)       Cal.addMonths(t, n) (clamped to day 1)
 *   Cal.weekStart(t, firstDay=1)             firstDay: 0 = Sunday, 1 = Monday
 *   Cal.range(view, anchor, {weekStart}) -> {start, end, days:[t], title}   month = whole weeks covering the month (4-6 rows)
 *   Cal.bucket(events, start, end) -> {dayKey: [events]}   multi-day events appear on every day they touch (max 366 days)
 *   Cal.aggregate(buckets, fn) -> {dayKey: number}   fn: count | sum | mean | min | max (non-count ignore events without value)
 *   Cal.intensity(values) -> {lo, hi, of(v) -> 0..1}  0-based when all values are >= 0
 *   Cal.upcoming(events, now, {days=14, limit=10}) -> events not yet finished, sorted by start
 *   Cal.fromFrame(frame, {date, end?, label?, value?, category?}) -> events (rows with a missing date are skipped)
 * DOM
 *   Cal.render(el, {events, view:"month"|"week", date, weekStart:1, mode:"events"|"heat", agg:"count", maxPerDay:3,
 *                   showUpcoming:false, upcomingDays:14, upcomingLimit:10, now, format, onSelect(dayStart, events), onView(view)})
 *     -> {update(opts), setView(v), next(), prev(), today(), goTo(t), state() -> {view, start, end, focus}, destroy()}
 *   Keyboard: arrows move a day/week, PageUp/PageDown change period, Home/End go to week start/end, Enter/Space selects.
 * Limits: fromFrame builds one object per row (fine to ~200k rows); week view lists events per day (no hour grid).
 */
(function (root) {
  "use strict";
  var RH = root.RH;
  if (!RH || !RH.core) throw new Error("rh-calendar requires rh-core");
  var esc = RH.escapeHtml, DAY = 86400000, MAX_SPAN = 366;
  var MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  var WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  var AGG = ["count", "sum", "mean", "min", "max"];

  /* ---------- pure ---------- */
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function startOfDay(t) { return Math.floor(t / DAY) * DAY; }
  function dayKey(t) { var d = new Date(t); return d.getUTCFullYear() + "-" + pad(d.getUTCMonth() + 1) + "-" + pad(d.getUTCDate()); }
  function addDays(t, n) { return t + n * DAY; }
  function addMonths(t, n) { var d = new Date(t); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1); }
  function weekStart(t, first) { first = first == null ? 1 : first; var s = startOfDay(t), wd = new Date(s).getUTCDay(); return s - ((wd - first + 7) % 7) * DAY; }
  function shortDate(t) { var d = new Date(t); return MONTHS[d.getUTCMonth()].slice(0, 3) + " " + d.getUTCDate(); }

  function range(view, anchor, o) {
    var ws = o && o.weekStart != null ? o.weekStart : 1, start, end, title;
    if (view === "week") {
      start = weekStart(anchor, ws); end = addDays(start, 7);
      var a = new Date(start), b = new Date(end - DAY);
      if (a.getUTCFullYear() !== b.getUTCFullYear()) title = shortDate(start) + ", " + a.getUTCFullYear() + " – " + shortDate(end - DAY) + ", " + b.getUTCFullYear();
      else if (a.getUTCMonth() !== b.getUTCMonth()) title = shortDate(start) + " – " + shortDate(end - DAY) + ", " + a.getUTCFullYear();
      else title = shortDate(start) + " – " + b.getUTCDate() + ", " + a.getUTCFullYear();
    } else if (view === "month") {
      var first = addMonths(anchor, 0), next = addMonths(anchor, 1), d = new Date(first);
      start = weekStart(first, ws); end = addDays(weekStart(next - DAY, ws), 7);
      title = MONTHS[d.getUTCMonth()] + " " + d.getUTCFullYear();
    } else throw new Error("calendar view must be 'month' or 'week'");
    var days = []; for (var t = start; t < end; t += DAY) days.push(t);
    return { start: start, end: end, days: days, title: title };
  }

  function lastDay(e) {
    var s = startOfDay(e.start);
    if (e.end == null || !(e.end > e.start)) return s;
    var l = e.end === startOfDay(e.end) ? e.end - DAY : startOfDay(e.end);
    return Math.min(Math.max(l, s), s + (MAX_SPAN - 1) * DAY);
  }
  function bucket(events, start, end) {
    var out = {};
    for (var i = 0; i < events.length; i++) {
      var e = events[i]; if (e == null || e.start == null || e.start !== e.start) continue;
      var a = Math.max(startOfDay(e.start), start), b = Math.min(lastDay(e), end - DAY);
      for (var t = a; t <= b; t += DAY) { var k = dayKey(t); (out[k] || (out[k] = [])).push(e); }
    }
    for (var k2 in out) out[k2].sort(function (x, y) { return x.start - y.start; });
    return out;
  }
  function aggregate(buckets, fn) {
    fn = fn || "count"; if (AGG.indexOf(fn) < 0) throw new Error("calendar agg must be one of " + AGG.join(", "));
    var out = {};
    Object.keys(buckets).forEach(function (k) {
      var es = buckets[k];
      if (fn === "count") { out[k] = es.length; return; }
      var vs = es.map(function (e) { return e.value; }).filter(function (v) { return typeof v === "number" && v === v; });
      if (!vs.length) return;
      var s = 0, i; for (i = 0; i < vs.length; i++) s += vs[i];
      out[k] = fn === "sum" ? s : fn === "mean" ? s / vs.length : fn === "min" ? Math.min.apply(null, vs) : Math.max.apply(null, vs);
    });
    return out;
  }
  function intensity(values) {
    var ks = Object.keys(values), lo = Infinity, hi = -Infinity;
    ks.forEach(function (k) { var v = values[k]; if (v < lo) lo = v; if (v > hi) hi = v; });
    if (!ks.length) { lo = 0; hi = 0; } else if (lo >= 0) lo = 0;
    return { lo: lo, hi: hi, of: function (v) { if (v == null || v !== v) return 0; return hi === lo ? 1 : Math.max(0, Math.min(1, (v - lo) / (hi - lo))); } };
  }
  function upcoming(events, now, o) {
    o = o || {}; var days = o.days == null ? 14 : o.days, limit = o.limit == null ? 10 : o.limit, until = now + days * DAY;
    return events.filter(function (e) { if (e == null || e.start == null || e.start !== e.start) return false; var fin = e.end != null && e.end > e.start ? e.end : e.start; return fin >= now && e.start < until; })
      .sort(function (a, b) { return a.start - b.start; }).slice(0, limit);
  }
  function fromFrame(frame, b) {
    if (!b || !b.date) throw new Error("fromFrame needs a 'date' binding");
    var dc = frame.col(b.date); if (dc.type !== "datetime") throw new Error("calendar date column '" + b.date + "' must be datetime (is " + dc.type + ")");
    if (b.end && frame.col(b.end).type !== "datetime") throw new Error("calendar end column '" + b.end + "' must be datetime");
    var out = [];
    for (var i = 0; i < frame.nrows; i++) {
      var s = frame.value(b.date, i); if (s == null) continue;
      var e = { start: s, row: i };
      if (b.end) { var en = frame.value(b.end, i); if (en != null) e.end = en; }
      if (b.value) { var v = frame.value(b.value, i); if (v != null) e.value = typeof v === "boolean" ? (v ? 1 : 0) : v; }
      if (b.category) { var c = frame.value(b.category, i); if (c != null) e.category = String(c); }
      if (b.label) { var l = frame.value(b.label, i); if (l != null) e.title = String(l); }
      if (e.title == null) e.title = e.category != null ? e.category : (e.value != null ? String(e.value) : "Event");
      out.push(e);
    }
    return out;
  }

  /* ---------- DOM ---------- */
  var CSS = ".rh-cal{font:13px var(--sans,system-ui);color:var(--ink,#e6edf5);display:flex;gap:14px;flex-wrap:wrap}.rh-cal .main{flex:1 1 420px;min-width:0}" +
    ".rh-cal .bar{display:flex;align-items:center;gap:6px;margin-bottom:8px;flex-wrap:wrap}.rh-cal .bar h3{font:600 14px var(--sans,system-ui);margin:0 auto 0 6px}" +
    ".rh-cal button{background:var(--raised,#1a2332);color:var(--ink,#e6edf5);border:1px solid var(--line-2,#33425a);border-radius:6px;padding:3px 9px;font:12px var(--mono,monospace);cursor:pointer}" +
    ".rh-cal button[aria-pressed=true]{border-color:var(--accent,#2dd4bf);color:var(--accent,#2dd4bf)}.rh-cal button:focus-visible,.rh-cal .cell:focus-visible{outline:2px solid var(--accent,#2dd4bf);outline-offset:-2px}" +
    ".rh-cal .grid{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));border:1px solid var(--line,#243044);border-radius:8px;max-height:70vh;max-height:min(70vh,640px);overflow:auto;overscroll-behavior:contain}" +
    ".rh-cal .wd{position:sticky;top:0;z-index:2;background:var(--panel,#121923);font:10px var(--mono,monospace);text-transform:uppercase;letter-spacing:.08em;color:var(--muted,#93a3b8);padding:5px 6px;border-bottom:1px solid var(--line,#243044)}" +
    ".rh-cal .row{display:contents}.rh-cal .cell{position:relative;min-height:72px;padding:4px 6px;border-top:1px solid var(--line,#243044);border-left:1px solid var(--line,#243044);cursor:pointer;overflow:hidden}" +
    ".rh-cal.week .cell{min-height:180px}.rh-cal .cell.out{color:var(--faint,#5e6e84)}.rh-cal .cell.today .dn{background:var(--accent,#2dd4bf);color:#000;border-radius:10px;padding:0 6px}" +
    ".rh-cal .cell.sel{box-shadow:inset 0 0 0 2px var(--accent,#2dd4bf)}.rh-cal .heat{position:absolute;inset:0;background:var(--s1,#56b4e9);pointer-events:none}.rh-cal .cell.out .heat{opacity:.18!important}.rh-cal .cell>*:not(.heat){position:relative}" +
    ".rh-cal .dn{display:inline-block;font:12px var(--mono,monospace)}.rh-cal .hv{font:600 12px var(--mono,monospace);margin-top:4px}" +
    ".rh-cal .ev{display:block;margin-top:3px;padding:1px 5px;border-radius:4px;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;border-left:3px solid var(--c,#56b4e9);background:var(--raised,#1a2332)}" +
    ".rh-cal .more{font-size:11px;color:var(--muted,#93a3b8);margin-top:2px}.rh-cal .side{flex:0 1 240px;min-width:200px}.rh-cal .side h4{font:600 12px var(--sans,system-ui);margin:4px 0 8px;color:var(--muted,#93a3b8)}" +
    ".rh-cal .side ol{list-style:none;margin:0;padding:0}.rh-cal .side li{padding:6px 0;border-bottom:1px solid var(--line,#243044)}.rh-cal .side time{display:block;font:11px var(--mono,monospace);color:var(--muted,#93a3b8)}" +
    ".rh-cal .legend{display:flex;align-items:center;gap:6px;font:11px var(--mono,monospace);color:var(--muted,#93a3b8);margin-top:6px}.rh-cal .legend i{display:inline-block;width:60px;height:8px;background:linear-gradient(90deg,transparent,var(--s1,#56b4e9));border:1px solid var(--line,#243044)}";
  var PALETTE = ["#56b4e9", "#e69f00", "#009e73", "#f0e442", "#0072b2", "#d55e00", "#cc79a7", "#999999"];
  function injectCss() { if (root.document && !root.document.getElementById("rh-calendar-css")) { var s = root.document.createElement("style"); s.id = "rh-calendar-css"; s.textContent = CSS; root.document.head.appendChild(s); } }
  function hhmm(t) { var d = new Date(t); return d.getUTCHours() || d.getUTCMinutes() ? pad(d.getUTCHours()) + ":" + pad(d.getUTCMinutes()) : ""; }
  function fmtNum(v, f) { var V = RH.get("rh-values"); if (V && V.format) return V.format(v, f || "sig4"); return String(Math.round(v * 1000) / 1000); }

  function render(el, opts) {
    injectCss();
    var cur = Object.assign({ events: [], view: "month", weekStart: 1, mode: "events", agg: "count", maxPerDay: 3, showUpcoming: false, upcomingDays: 14, upcomingLimit: 10 }, opts);
    var nowT = function () { return cur.now != null ? cur.now : Date.now(); };
    var focus = startOfDay(cur.date != null ? cur.date : nowT()), selected = null, rng = null, buckets = {};
    el.classList.add("rh-cal");

    function color(cat) {
      if (cat == null) return PALETTE[0];
      if (!cur._cats) cur._cats = {};
      if (cur._cats[cat] == null) cur._cats[cat] = Object.keys(cur._cats).length;
      var i = cur._cats[cat] % PALETTE.length; return "var(--s" + (i + 1) + "," + PALETTE[i] + ")";
    }
    function evHtml(e) {
      var t = hhmm(e.start), tip = (t ? t + " " : "") + (e.title || "") + (e.value != null && e.title !== String(e.value) ? " (" + fmtNum(e.value, cur.format) + ")" : "");
      return "<span class='ev' style='--c:" + color(e.category) + "' title='" + esc(tip) + "'>" + (t ? "<b>" + t + "</b> " : "") + esc(e.title || "") + "</span>";
    }
    function draw() {
      rng = range(cur.view, focus, cur); buckets = bucket(cur.events || [], rng.start, rng.end);
      var heat = cur.mode === "heat", agg = heat ? aggregate(buckets, cur.agg) : null, sc = heat ? intensity(agg) : null;
      var todayK = dayKey(nowT()), anchorMonth = new Date(focus).getUTCMonth(), ws = cur.weekStart;
      var h = "<div class='main'><div class='bar'><button type='button' data-act='prev' aria-label='Previous " + cur.view + "'>‹</button><button type='button' data-act='today'>Today</button>" +
        "<button type='button' data-act='next' aria-label='Next " + cur.view + "'>›</button><h3 aria-live='polite'>" + esc(rng.title) + "</h3>" +
        "<button type='button' data-view='month' aria-pressed='" + (cur.view === "month") + "'>Month</button><button type='button' data-view='week' aria-pressed='" + (cur.view === "week") + "'>Week</button></div>" +
        "<div class='grid' role='grid' aria-label='" + esc(rng.title) + "'><div class='row' role='row'>";
      for (var w = 0; w < 7; w++) h += "<div class='wd' role='columnheader'>" + WD[(ws + w) % 7] + "</div>";
      h += "</div>";
      rng.days.forEach(function (t, i) {
        if (i % 7 === 0) h += (i ? "</div>" : "") + "<div class='row' role='row'>";
        var k = dayKey(t), es = buckets[k] || [], d = new Date(t), cls = "cell";
        if (cur.view === "month" && d.getUTCMonth() !== anchorMonth) cls += " out";
        if (k === todayK) cls += " today"; if (selected === t) cls += " sel";
        var label = WD[d.getUTCDay()] + " " + MONTHS[d.getUTCMonth()] + " " + d.getUTCDate() + ", " + d.getUTCFullYear() + ": ";
        h += "<div class='" + cls + "' role='gridcell' data-t='" + t + "' tabindex='" + (t === focus ? 0 : -1) + "' aria-selected='" + (selected === t) + "'";
        if (heat) {
          var v = agg[k]; label += v == null ? "no data" : cur.agg + " " + fmtNum(v, cur.format);
          h += " aria-label='" + esc(label) + "'>" + (v != null ? "<div class='heat' style='opacity:" + (0.12 + 0.78 * sc.of(v)).toFixed(3) + "'></div>" : "") +
            "<div class='dn'>" + d.getUTCDate() + "</div>" + (v != null ? "<div class='hv'>" + esc(fmtNum(v, cur.format)) + "</div>" : "") + "</div>";
        } else {
          label += es.length ? es.length + " event" + (es.length > 1 ? "s" : "") : "no events";
          var max = cur.view === "week" ? Infinity : cur.maxPerDay;
          h += " aria-label='" + esc(label) + "'><div class='dn'>" + d.getUTCDate() + "</div>" + es.slice(0, max).map(evHtml).join("") +
            (es.length > max ? "<div class='more'>+" + (es.length - max) + " more</div>" : "") + "</div>";
        }
      });
      h += "</div></div>";
      if (heat) h += "<div class='legend'>" + esc(fmtNum(sc.lo, cur.format)) + " <i></i> " + esc(fmtNum(sc.hi, cur.format)) + " (" + esc(cur.agg) + " per day)</div>";
      h += "</div>";
      if (cur.showUpcoming) {
        var up = upcoming(cur.events || [], nowT(), { days: cur.upcomingDays, limit: cur.upcomingLimit });
        h += "<aside class='side'><h4>Upcoming (next " + cur.upcomingDays + " days)</h4>" + (up.length ? "<ol>" + up.map(function (e) {
          var t = hhmm(e.start); return "<li><time>" + esc(WD[new Date(e.start).getUTCDay()] + " " + shortDate(e.start) + (t ? " " + t : "")) + "</time>" + evHtml(e) + "</li>";
        }).join("") + "</ol>" : "<p class='more'>Nothing scheduled.</p>") + "</aside>";
      }
      el.classList.toggle("week", cur.view === "week");
      el.innerHTML = h;
    }
    function focusCell() { var c = el.querySelector(".cell[data-t='" + focus + "']"); if (c && c.focus) c.focus(); }
    function moveTo(t, keepFocus) {
      t = startOfDay(t);
      var redraw = !rng || t < rng.start || t >= rng.end || (cur.view === "month" && new Date(t).getUTCMonth() !== new Date(focus).getUTCMonth());
      focus = t;
      if (redraw) draw(); else el.querySelectorAll(".cell").forEach(function (c) { c.tabIndex = +c.getAttribute("data-t") === t ? 0 : -1; });
      if (keepFocus) focusCell();
    }
    function step(n) { moveTo(cur.view === "week" ? addDays(focus, 7 * n) : addMonths(focus, n)); }
    function select(t) {
      selected = t; focus = t; draw(); focusCell();
      if (cur.onSelect) cur.onSelect(t, (buckets[dayKey(t)] || []).slice());
    }
    function setView(v) { if (v !== "month" && v !== "week") throw new Error("calendar view must be 'month' or 'week'"); if (v === cur.view) return; cur.view = v; draw(); if (cur.onView) cur.onView(v); }
    function onClick(e) {
      var b = e.target.closest ? e.target.closest("button") : null;
      if (b) { var act = b.getAttribute("data-act"), vw = b.getAttribute("data-view"); if (act === "prev") step(-1); else if (act === "next") step(1); else if (act === "today") moveTo(nowT()); else if (vw) setView(vw); return; }
      var c = e.target.closest ? e.target.closest(".cell") : null; if (c) select(+c.getAttribute("data-t"));
    }
    function onKey(e) {
      var c = e.target.closest ? e.target.closest(".cell") : null; if (!c) return;
      var t = +c.getAttribute("data-t"), map = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }, n = null;
      if (map[e.key] != null) n = addDays(t, map[e.key]);
      else if (e.key === "PageUp") n = cur.view === "week" ? addDays(t, -7) : addMonths(t, -1);
      else if (e.key === "PageDown") n = cur.view === "week" ? addDays(t, 7) : addMonths(t, 1);
      else if (e.key === "Home") n = weekStart(t, cur.weekStart);
      else if (e.key === "End") n = addDays(weekStart(t, cur.weekStart), 6);
      else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); select(t); return; }
      if (n != null) { e.preventDefault(); moveTo(n, true); }
    }
    el.addEventListener("click", onClick); el.addEventListener("keydown", onKey);
    draw();
    return {
      update: function (o) { if (o && o.events) cur._cats = null; Object.assign(cur, o); if (o && o.date != null) focus = startOfDay(o.date); draw(); },
      setView: setView, next: function () { step(1); }, prev: function () { step(-1); }, today: function () { moveTo(nowT()); }, goTo: function (t) { moveTo(t); },
      state: function () { return { view: cur.view, start: rng.start, end: rng.end, focus: focus, selected: selected, title: rng.title }; },
      destroy: function () { el.removeEventListener("click", onClick); el.removeEventListener("keydown", onKey); el.classList.remove("rh-cal", "week"); el.innerHTML = ""; }
    };
  }

  /* ---------- panel adapter (rh-panels shape) ---------- */
  function anchorFor(events, now) {
    if (!events.length) return now;
    var lo = Infinity, hi = -Infinity; events.forEach(function (e) { if (e.start < lo) lo = e.start; if (e.start > hi) hi = e.start; });
    return now >= lo && now <= hi + 14 * DAY ? now : hi;                 // data that ended long ago (or is in the future) opens on its last date
  }
  var ADAPTER = {
    label: "Calendar", desc: "events or daily values by week / month", span: 12,
    slots: [{ role: "date", label: "Date", accept: ["datetime"], required: true }, { role: "value", label: "Value", accept: ["numeric", "bool"] },
      { role: "label", label: "Label", accept: ["text", "category"] }, { role: "category", label: "Color by", accept: ["category", "bool"] }, { role: "end", label: "End", accept: ["datetime"] }],
    options: { view: "month", mode: "events", agg: "count", upcoming: false },
    schema: [{ key: "view", label: "view", type: "select", choices: ["month", "week"] }, { key: "mode", label: "mode", type: "select", choices: ["events", "heat"] },
      { key: "agg", label: "per day", type: "select", choices: AGG }, { key: "upcoming", label: "upcoming list", type: "checkbox" }],
    draw: function (el, c) {
      var ev = fromFrame(c.frame, c.bindings), o = c.options;
      return render(el, { events: ev, view: o.view || "month", mode: o.mode || "events", agg: o.agg || "count", showUpcoming: !!o.upcoming,
        date: anchorFor(ev, Date.now()), onView: function (v) { if (c.setOptions) c.setOptions({ view: v }); } });
    }
  };
  var P = RH.get("rh-panels"); if (P && P.ADAPTERS && !P.ADAPTERS["rh-calendar"]) P.ADAPTERS["rh-calendar"] = ADAPTER;

  RH.register({ name: "rh-calendar", version: "1.1.0", deps: ["rh-core"], api: {
    dayKey: dayKey, startOfDay: startOfDay, addDays: addDays, addMonths: addMonths, weekStart: weekStart, range: range, bucket: bucket, aggregate: aggregate,
    intensity: intensity, upcoming: upcoming, fromFrame: fromFrame, anchorFor: anchorFor, render: render, injectCss: injectCss, ADAPTER: ADAPTER, CSS: CSS } });
})(typeof window !== "undefined" ? window : globalThis);

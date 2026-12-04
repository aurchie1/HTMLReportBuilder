/*!
 * rh-personal v1.0.0 (Report Hub)
 * Browser-local personal organization data: projects, tasks, events, and notes.
 * Storage is isolated from report packages and uses localStorage where available.
 *
 * API
 *   Personal.create({key?, storage?, seed?}) -> store
 *   store.load/save/get/set/addTask/updateTask/removeTask/addProject/removeProject
 *   addEvent/removeEvent/addNote/removeNote/stats/exportJson/clear
 */
(function (root) {
  "use strict";
  var RH = root.RH;
  if (!RH) throw new Error("rh-personal requires rh-core");

  function uid(prefix) {
    var r = root.crypto && root.crypto.randomUUID ? root.crypto.randomUUID() : String(Date.now()) + "-" + Math.random().toString(36).slice(2);
    return prefix + "-" + r;
  }
  function defaults() {
    return { projects: [{ id: "project-inbox", name: "Inbox", color: "s1" }], tasks: [], events: [], notes: [] };
  }
  function create(o) {
    o = o || {};
    var key = o.key || "rh.personal.v1", storage = o.storage || null;
    if (!storage) {
      try { storage = root.localStorage; } catch (e) { storage = null; }
    }
    var memory = o.seed ? JSON.parse(JSON.stringify(o.seed)) : defaults();
    function load() {
      if (!storage) return memory;
      try { var raw = storage.getItem(key); if (raw) { var parsed = JSON.parse(raw); if (parsed && parsed.projects && parsed.tasks) memory = parsed; } }
      catch (e) { /* Keep the in-memory value when storage is unavailable or corrupted. */ }
      return memory;
    }
    function save() { if (storage) { try { storage.setItem(key, JSON.stringify(memory)); } catch (e) { throw new Error("Could not save the Personal Hub: " + e.message); } } return memory; }
    memory = load();
    function get() { return JSON.parse(JSON.stringify(memory)); }
    function set(next) { if (!next || !Array.isArray(next.projects) || !Array.isArray(next.tasks) || !Array.isArray(next.events) || !Array.isArray(next.notes)) throw new Error("Invalid Personal Hub data"); memory = JSON.parse(JSON.stringify(next)); return save(); }
    function add(collection, item) { memory[collection].push(item); save(); return item; }
    function stats(now) {
      now = now || new Date();
      var today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
      var open = memory.tasks.filter(function (t) { return t.status !== "done"; });
      var overdue = open.filter(function (t) { return t.due && new Date(t.due + "T00:00:00").getTime() < today; }).length;
      var upcoming = memory.events.filter(function (e) { return new Date(e.date).getTime() >= now.getTime(); }).length;
      return { tasks: open.length, overdue: overdue, projects: memory.projects.length, events: upcoming, notes: memory.notes.length };
    }
    return {
      load: load, save: save, get: get, set: set,
      addProject: function (name) { if (!String(name || "").trim()) throw new Error("Project name is required"); return add("projects", { id: uid("project"), name: String(name).trim(), color: "s" + (memory.projects.length % 7 + 1) }); },
      removeProject: function (id) { if (id === "project-inbox") throw new Error("The Inbox project cannot be removed"); memory.projects = memory.projects.filter(function (p) { return p.id !== id; }); memory.tasks.forEach(function (t) { if (t.project === id) t.project = "project-inbox"; }); save(); },
      addTask: function (task) { if (!String(task.title || "").trim()) throw new Error("Task title is required"); var t = { id: uid("task"), title: String(task.title).trim(), project: task.project || "project-inbox", due: task.due || "", priority: task.priority || "medium", status: "open", created: new Date().toISOString() }; return add("tasks", t); },
      updateTask: function (id, patch) { var t = memory.tasks.filter(function (x) { return x.id === id; })[0]; if (!t) throw new Error("Task not found"); Object.keys(patch || {}).forEach(function (k) { t[k] = patch[k]; }); save(); return t; },
      removeTask: function (id) { memory.tasks = memory.tasks.filter(function (t) { return t.id !== id; }); save(); },
      addEvent: function (event) { if (!String(event.title || "").trim() || !event.date) throw new Error("Event title and date are required"); var e = { id: uid("event"), title: String(event.title).trim(), date: event.date, created: new Date().toISOString() }; return add("events", e); },
      removeEvent: function (id) { memory.events = memory.events.filter(function (e) { return e.id !== id; }); save(); },
      addNote: function (note) { if (!String(note.title || note.body || "").trim()) throw new Error("Note content is required"); var n = { id: uid("note"), title: String(note.title || "Untitled").trim(), body: String(note.body || "").trim(), updated: new Date().toISOString() }; return add("notes", n); },
      removeNote: function (id) { memory.notes = memory.notes.filter(function (n) { return n.id !== id; }); save(); },
      stats: stats,
      exportJson: function () { return JSON.stringify(get(), null, 2); },
      clear: function () { memory = defaults(); save(); return memory; }
    };
  }

  RH.register({ name: "rh-personal", version: "1.0.0", deps: ["rh-core"], api: { create: create, defaults: defaults } });
})(typeof window !== "undefined" ? window : globalThis);

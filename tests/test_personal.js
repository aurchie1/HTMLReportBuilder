// Node runner: node tests/test_personal.js
const fs = require("fs"), vm = require("vm"), path = require("path"), assert = require("assert");
const dir = path.join(__dirname, "..", "components");
for (const f of ["rh-core.js", "rh-personal.js"]) vm.runInThisContext(fs.readFileSync(path.join(dir, f), "utf8"), { filename: f });

const Personal = globalThis.RH.get("rh-personal");
const data = {};
const storage = { getItem: k => data[k] || null, setItem: (k, v) => { data[k] = v; } };
const store = Personal.create({ key: "test.personal", storage: storage });

const inbox = store.get().projects[0];
const project = store.addProject("Home");
const task = store.addTask({ title: "Pay bills", project: project.id, due: "2026-12-01", priority: "high" });
assert.strictEqual(store.get().tasks.length, 1);
assert.strictEqual(store.get().tasks[0].project, project.id);

store.updateTask(task.id, { status: "done" });
assert.strictEqual(store.get().tasks[0].status, "done");

const event = store.addEvent({ title: "Dentist", date: "2026-12-10T09:30" });
const note = store.addNote({ title: "Groceries", body: "Milk\nEggs" });
const stats = store.stats(new Date("2026-12-03T12:00:00"));
assert.strictEqual(stats.projects, 2);
assert.strictEqual(stats.notes, 1);
assert.strictEqual(stats.tasks, 0);
assert.strictEqual(stats.events, 1);

const restored = Personal.create({ key: "test.personal", storage: storage });
assert.strictEqual(restored.get().tasks[0].title, "Pay bills");
assert.strictEqual(restored.get().events[0].title, "Dentist");

assert.doesNotThrow(() => restored.removeProject(project.id));
assert.strictEqual(restored.get().tasks[0].project, inbox.id);
restored.removeTask(task.id);
restored.removeEvent(event.id);
restored.removeNote(note.id);
assert.strictEqual(restored.get().tasks.length, 0);
assert.strictEqual(restored.get().events.length, 0);
assert.strictEqual(restored.get().notes.length, 0);
assert.throws(() => restored.removeProject(inbox.id), /cannot be removed/);

restored.clear();
assert.strictEqual(restored.exportJson().includes('"projects"'), true);
console.log("PASS rh-personal");

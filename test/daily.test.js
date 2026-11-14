const { test, beforeEach, afterEach, mock } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Daily = require("../daily.js");

const T0 = new Date(2026, 10, 14, 12, 0).getTime();
let dir, sent, counts, notes, store, d;

function make() {
  const handlers = {};
  const inst = Daily({
    app: { getPath: () => dir }, fs, path,
    ipcMain: { handle: (c, f) => (handlers[c] = f) },
    getStore: () => store,
    broadcast: (ch, p) => sent.push([ch, p]),
    count: (k, n = 1) => { counts[k] = (counts[k] || 0) + n; },
    notify: (n) => notes.push(n),
    firstTickMs: 10,
  });
  inst.handlers = handlers;
  return inst;
}

beforeEach(() => {
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: T0 });
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "daily-"));
  sent = []; counts = {}; notes = []; store = { name: "Biscuit", reminderNotify: true, focusMinutes: 25, breakMinutes: 5 };
  d = make();
});
afterEach(() => { d.stop(); mock.timers.reset(); });

const due = () => sent.filter(([c]) => c === "reminder:due").map(([, p]) => p);
const ends = () => sent.filter(([c]) => c === "focus:end").map(([, p]) => p);

test("a reminder goes off on time, once, with a notification", () => {
  const r = d.add({ text: "minum air", at: T0 + 10 * 60000 });
  assert.equal(r.ok, true);
  mock.timers.tick(9 * 60000);
  assert.equal(due().length, 0);
  mock.timers.tick(61000);
  assert.equal(due().length, 1);
  assert.equal(due()[0].text, "minum air");
  assert.equal(due()[0].late, false);
  assert.equal(notes.length, 1);
  assert.match(notes[0].title, /Biscuit/);
  assert.equal(counts.reminders, 1);
  assert.deepEqual(d.list(), [], "a one-off reminder is gone once it has gone off");
  mock.timers.tick(60 * 60000);
  assert.equal(due().length, 1);
});

test("an every-day reminder moves to the next day", () => {
  d.add({ text: "minum obat", at: T0 + 60000, repeat: "daily" });
  mock.timers.tick(2 * 60000);
  assert.equal(due().length, 1);
  assert.equal(d.list()[0].at, T0 + 60000 + 86400000);
});

test("saved to disk and read back after a restart; missed ones go off marked late", () => {
  d.add({ text: "rapat", at: T0 + 5 * 60000 });
  d.stop();
  assert.ok(fs.existsSync(path.join(dir, "reminders.json")));
  // the app was closed for an hour
  mock.timers.setTime(T0 + 65 * 60000);
  const again = make();
  mock.timers.tick(20);
  assert.equal(due().length, 1);
  assert.equal(due()[0].late, true);
  again.stop();
});

test("bad requests are refused", () => {
  assert.equal(d.add({ text: "x", at: "soon" }).error, "no-time");
  assert.equal(d.add({ text: "x", at: T0 - 3600000 }).error, "past");
  assert.equal(d.add({ text: "x".repeat(500), at: T0 + 60000 }).item.text.length, 200);
  assert.equal(d.remove("nope"), false);
});

test("snooze makes a fresh one-off reminder", () => {
  const r = d.snooze({ text: "angkat jemuran", minutes: 10 });
  assert.equal(r.item.at, T0 + 10 * 60000);
  assert.equal(r.item.snoozed, true);
});

test("notifications can be switched off", () => {
  store.reminderNotify = false;
  d.add({ text: "x", at: T0 + 1000 });
  mock.timers.tick(2000);
  assert.equal(due().length, 1);
  assert.equal(notes.length, 0);
});

test("a focus session, then a break", () => {
  const s = d.startFocus({ minutes: 25, label: "laporan" });
  assert.equal(s.phase, "focus");
  assert.equal(s.remainingMs, 25 * 60000);
  mock.timers.tick(25 * 60000 + 100);
  assert.deepEqual(ends()[0], { kind: "focus", minutes: 25, label: "laporan", breakMinutes: 5 });
  assert.equal(d.focusState().phase, "break");
  assert.equal(counts.focus, 1);
  assert.equal(counts.focusMinutes, 25);
  mock.timers.tick(5 * 60000 + 100);
  assert.deepEqual(ends()[1], { kind: "break" });
  assert.equal(d.focusState().phase, null);
});

test("stopping early still counts the minutes spent", () => {
  d.startFocus({ minutes: 50 });
  mock.timers.tick(12 * 60000 + 5000);
  assert.deepEqual(d.stopFocus(), { stopped: true });
  assert.equal(counts.focusMinutes, 12);
  assert.equal(d.focusState().phase, null);
  mock.timers.tick(60 * 60000);
  assert.equal(ends().length, 0);
});

test("no break when the break is set to zero", () => {
  store.breakMinutes = 0;
  d.startFocus({});
  mock.timers.tick(25 * 60000 + 100);
  assert.equal(d.focusState().phase, null);
  assert.equal(ends()[0].breakMinutes, 0);
});

test("the IPC handlers are there", async () => {
  for (const c of ["reminders:list", "reminders:add", "reminders:remove", "reminders:snooze", "focus:start", "focus:stop", "focus:get"]) {
    assert.equal(typeof d.handlers[c], "function", c);
  }
  const r = await d.handlers["reminders:add"]({}, { text: "a", at: T0 + 60000 });
  assert.equal((await d.handlers["reminders:list"]({}))[0].id, r.item.id);
  assert.equal(await d.handlers["reminders:remove"]({}, r.item.id), true);
});

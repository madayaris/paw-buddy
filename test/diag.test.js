/* The error log is always on; the usage counts only when switched on, and never hold content. */

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const D = require("../diag.js");

function setup(store) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "diag-"));
  const handlers = {}, listeners = {};
  let clip = "";
  const d = D({
    app: { getPath: () => dir, getVersion: () => "1.9.0" }, fs, path,
    ipcMain: { handle: (c, f) => (handlers[c] = f), on: (c, f) => (listeners[c] = f) },
    shell: { openPath: async () => "" }, clipboard: { writeText: (t) => (clip = t) },
    screen: { getCursorScreenPoint: () => ({ x: 0, y: 0 }) },
    getStore: () => store, isPetOut: () => true,
  });
  return { d, dir, handlers, listeners, clip: () => clip };
}

test("errors are written even with counting off; nothing is counted", () => {
  const store = { statsOn: false };
  const { d, dir, listeners } = setup(store);
  d.error("main uncaught", new Error("boom"));
  d.error("pet window", "Uncaught TypeError: x is not a function  (pet.js:12)");
  const log = fs.readFileSync(path.join(dir, "logs", "errors.log"), "utf8");
  assert.match(log, /v1\.9\.0 main uncaught: Error: boom/);
  assert.match(log, /pet window: Uncaught TypeError/);
  d.count("chats");
  listeners["diag:track"](null, "pets");
  d.flush();
  assert.ok(!fs.existsSync(path.join(dir, "stats.json")));
});

test("counts only, from the right places, and a summary to copy", async () => {
  const store = { statsOn: true };
  const { d, dir, handlers, listeners, clip } = setup(store);
  d.count("opens"); d.count("chats"); d.count("chats");
  d.count("reminders"); d.count("focus"); d.count("focusMinutes", 25); d.count("packs");
  listeners["diag:track"](null, "pets");
  listeners["diag:track"](null, "chats");        // a window may not count chats
  listeners["diag:track"](null, "reminders");    // nor reminders: those are counted in main
  listeners["diag:track"](null, "nonsense");
  d.error("x", "a new error");
  d.flush();
  const st = JSON.parse(fs.readFileSync(path.join(dir, "stats.json"), "utf8"));
  const day = Object.keys(st.days)[0];
  assert.deepEqual(st.days[day], { opens: 1, chats: 2, reminders: 1, focus: 1, focusMinutes: 25, packs: 1, pets: 1, errors: 1 });
  assert.ok(!/a new error/.test(JSON.stringify(st)), "no content in the counts");
  const sum = await handlers["diag:summary"]();
  assert.equal(sum.daysUsed, 1);
  assert.equal(sum.totals.focusMinutes, 25);
  await handlers["diag:copy"]();
  assert.equal(JSON.parse(clip()).installId, st.installId);
});

test("a day with only a reminder or a focus session counts as a day used", () => {
  assert.equal(D.usedOn({ reminders: 1 }), true);
  assert.equal(D.usedOn({ focus: 1 }), true);
  assert.equal(D.usedOn({ minutes: 2 }), false);
  assert.equal(D.usedOn({ minutes: 5 }), true);
});

test("the log rolls over past 1 MB", () => {
  const { d, dir } = setup({ statsOn: false });
  fs.mkdirSync(path.join(dir, "logs"), { recursive: true });
  fs.writeFileSync(path.join(dir, "logs", "errors.log"), "x".repeat(1_000_100));
  d.error("y", "after rotation");
  assert.ok(fs.existsSync(path.join(dir, "logs", "errors.1.log")));
  assert.ok(fs.statSync(path.join(dir, "logs", "errors.log")).size < 1000);
});

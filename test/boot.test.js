/* main.js boots against a stand-in Electron, wires every handler, and the new
   reminders, focus timer and character packs work end to end through IPC. */

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");

function boot(...args) {
  const r = spawnSync(process.execPath, [path.join(__dirname, "support", "boot-main.js"), ...args], { encoding: "utf8", timeout: 30000 });
  const line = (r.stdout || "").split("\n").find((l) => l.startsWith("RESULT "));
  assert.ok(line, "no result from boot-main.js\n" + r.stdout + r.stderr);
  const out = JSON.parse(line.slice(7));
  assert.equal(out.crashed, undefined, out.crashed);
  return out;
}

test("main process boots and wires its handlers", () => {
  const out = boot();
  for (const ch of ["state:get", "state:set", "ask:stream", "hotkey:apply", "diag:summary",
    "reminders:list", "reminders:add", "reminders:remove", "reminders:snooze",
    "focus:start", "focus:stop", "focus:get",
    "packs:list", "packs:import", "packs:apply", "packs:remove", "packs:export", "packs:restorePrevious",
    "motion:get", "motion:info", "motion:set", "motion:clear"]) {
    assert.ok(out.handlers.includes(ch), "missing handler " + ch);
  }
  assert.ok(out.ons.includes("diag:track"));
  for (const gone of ["image:make", "image:models", "image:save", "pose:make", "pose:engines"]) {
    assert.ok(!out.handlers.includes(gone), "still has " + gone);
  }
  assert.deepEqual(out.leftovers, [], "settings of removed features are dropped");
  assert.deepEqual(out.looks, { movement: "roam", chatTheme: "paper", name: "Biscuit" });
  assert.deepEqual(out.trayMoves, { label: "Cara bergerak",
    items: [["Jalan-jalan di layar", true], ["Di sekitar sini", false], ["Diam di tempat", false]] });
  assert.equal(out.afterTrayStay, "stay");
  assert.deepEqual(out.defaults, { focusMinutes: 25, breakMinutes: 5, reminderNotify: true, packId: "" });
  assert.equal(out.hotkeyOk, true);

  assert.equal(out.reminderAdded, true);
  assert.deepEqual(out.reminders, ["minum air"]);
  assert.equal(out.focus, "focus");
  assert.equal(out.trayFocus, "Hentikan fokus");     // the stand-in PC is Indonesian
  assert.equal(out.focusAfterStop, null);

  assert.equal(out.exported.ok, true);
  assert.deepEqual(out.zipNames, ["pack.json", "poses/idle.png", "poses/walk-1.png"]);
  assert.equal(out.imported.ok, true);
  assert.equal(out.imported.pack.id, "oyen");
  assert.equal(out.applied.ok, true);
  assert.deepEqual(out.afterApply, { name: "Oyen", packId: "oyen", idle: "data:image/png;base64," });
  assert.deepEqual(out.packs, ["_sebelumnya", "oyen"]);
  assert.deepEqual(out.counts, { reminders: 0, focus: 1, packs: 1 });
});

test("settings learn when Windows keeps the shortcut for something else", () => {
  const out = boot("--taken");
  assert.equal(out.hotkeyOk, false);
});

test("every module the app loads is packed into the installer", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const root = path.join(__dirname, "..");
  const files = require("../package.json").build.files;
  const seen = new Set();
  const walk = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const src = fs.readFileSync(path.join(root, file), "utf8");
    for (const m of src.matchAll(/require\("\.\/([\w.-]+\.js)"\)/g)) walk(m[1]);
  };
  walk("main.js");
  walk("preload.js");
  for (const f of seen) assert.ok(files.includes(f), `${f} is loaded but not in build.files`);
});

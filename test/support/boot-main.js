/* Boots main.js against the stand-in Electron in its own process, drives a few
   IPC calls, and prints what it saw as one line of JSON for boot.test.js. */

const fs = require("fs");
const path = require("path");
const zip = require("../../zip.js");
const { install } = require("./fake-electron.js");

const t = install({ takenShortcuts: process.argv.includes("--taken") ? ["CommandOrControl+Shift+Space"] : [] });
const call = (ch, ...args) => t.handlers[ch]({ sender: { isDestroyed: () => false, send() {} } }, ...args);
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

// settings saved by 1.9, with drawing and clips switched on
fs.writeFileSync(path.join(t.userData, "store.json"), JSON.stringify({
  name: "Biscuit", imageGen: true, videoGen: true, comfyUrl: "http://127.0.0.1:8189", comfyModel: "x.safetensors",
  imgSteps: 30, fluxUnet: "f", wanUnet: "w", vidFps: 24, poseEngine: "img2img", freeTextModel: true, drawTuning: 1,
}));

require("../../main.js");

(async () => {
  t.ready();
  await new Promise((r) => setTimeout(r, 300));
  const out = { handlers: Object.keys(t.handlers).sort(), ons: Object.keys(t.ons).sort() };

  const st = await call("state:get");
  out.hotkeyOk = st.hotkeyOk;
  out.leftovers = Object.keys(st).filter((k) => /^(imageGen|videoGen|comfy|img|flux|wan|vid|poseEngine|freeTextModel|drawTuning)/.test(k));
  out.looks = { movement: st.movement, chatTheme: st.chatTheme, name: st.name };
  const moves = t.trayTemplate.find((i) => i.submenu && i.submenu.some((x) => x.type === "radio" && /diam/i.test(x.label)));
  out.trayMoves = moves ? { label: moves.label, items: moves.submenu.map((x) => [x.label, x.checked]) } : null;
  if (moves) { moves.submenu[2].click(); out.afterTrayStay = (await call("state:get")).movement; await call("state:set", { movement: "roam" }); }
  out.defaults = { focusMinutes: st.focusMinutes, breakMinutes: st.breakMinutes, reminderNotify: st.reminderNotify, packId: st.packId };

  await call("state:set", { statsOn: true, name: "Oyen", personality: "Cuek tapi sayang.",
    poses: { idle: "data:image/png;base64," + PNG, walk: ["data:image/png;base64," + PNG] } });

  // reminders and focus
  const add = await call("reminders:add", { text: "minum air", at: Date.now() + 3600000 });
  out.reminderAdded = !!add.ok;
  out.reminders = (await call("reminders:list")).map((r) => r.text);
  await call("focus:start", { minutes: 25 });
  out.focus = (await call("focus:get")).phase;
  out.trayFocus = t.trayTemplate.map((i) => i.label).filter(Boolean).find((l) => /fokus|focus/i.test(l));
  await call("focus:stop");
  out.focusAfterStop = (await call("focus:get")).phase;

  // a pack: save the character, install it again, put it on
  const file = path.join(t.userData, "oyen.pawpack");
  t.saveDialog = { canceled: false, filePath: file };
  out.exported = await call("packs:export", {});
  out.zipNames = zip.read(fs.readFileSync(file)).map((e) => e.name).sort();
  t.openDialog = { canceled: false, filePaths: [file] };
  out.imported = await call("packs:import");
  await call("state:set", { name: "Someone else" });
  out.applied = await call("packs:apply", "oyen");
  const after = await call("state:get");
  out.afterApply = { name: after.name, packId: after.packId, idle: String(after.poses.idle).slice(0, 22) };
  out.packs = (await call("packs:list")).map((p) => p.id).sort();

  const s = await call("diag:summary");
  out.counts = { reminders: s.totals.reminders, focus: s.totals.focus, packs: s.totals.packs };

  console.log("RESULT " + JSON.stringify(out));
  process.exit(0);
})().catch((e) => { console.log("RESULT " + JSON.stringify({ crashed: String(e && e.stack || e) })); process.exit(1); });

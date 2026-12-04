/* ------------------------------------------------------------------ *
 *  diag.js — the error log, and the usage counts you can opt into.
 *
 *  logs\errors.log   every crash, uncaught error and broken window, with
 *                    the time and the app version. Always on, and it never
 *                    leaves this PC. It is what a bug report should carry.
 *  stats.json        only while Settings → "Count how I use it" is on:
 *                    per day, how many minutes the pet was out while you
 *                    were at the PC, and how many chats, voice turns, voice
 *                    chats, pets, files, drawings, clips, reminders that
 *                    went off, focus sessions and character packs put on.
 *                    Counts only —
 *                    never what was said, typed, sent or drawn.
 *
 *  Nothing here is sent anywhere. Settings can copy a summary to the
 *  clipboard, so a tester can paste it to the developer themselves. The
 *  summary gives active days as "days since first use", so retention can
 *  be worked out across testers without dates or content.
 * ------------------------------------------------------------------ */

const crypto = require("crypto");

const EVENTS = ["opens", "minutes", "chats", "voice", "convos", "pets", "files", "draws", "clips", "errors",
  "reminders", "focus", "focusMinutes", "packs"];
/* What a window may count; the rest are counted in the main process. */
const FROM_WINDOWS = new Set(["convos", "pets", "files"]);              // draws and clips went with drawing in 1.10
const USES = ["chats", "voice", "convos", "pets", "files", "draws", "clips", "reminders", "focus"];
const KEEP_DAYS = 400;
const MAX_LOG = 1_000_000;

const pad = (n) => String(n).padStart(2, "0");
const dayOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => dayOf(new Date());
const daysBetween = (a, b) => Math.round((Date.parse(b + "T00:00:00") - Date.parse(a + "T00:00:00")) / 864e5);

/** A day counts as used if the pet was talked to, petted or handed something, or out for 5+ busy minutes. */
const usedOn = (row) => !!row && (USES.some((k) => (row[k] || 0) > 0) || (row.minutes || 0) >= 5);

module.exports = function diag({ app, fs, path, ipcMain, shell, clipboard, screen, getStore, isPetOut }) {
  const logDir = () => path.join(app.getPath("userData"), "logs");
  const errFile = () => path.join(logDir(), "errors.log");
  const statsFile = () => path.join(app.getPath("userData"), "stats.json");
  const version = () => { try { return app.getVersion(); } catch { return "?"; } };

  /* ------------------------------ errors ------------------------------ */

  let lastLine = "";
  let repeats = 0;

  function textOf(e) {
    if (e && e.stack) return String(e.stack);
    if (typeof e === "string") return e;
    try { return JSON.stringify(e); } catch { return String(e); }
  }

  /** Write one problem to logs\errors.log. The same line in a tight loop is written once, then counted. */
  function error(where, e) {
    const line = `${where}: ${textOf(e)}`.slice(0, 4000);
    if (line === lastLine) { repeats++; return; }
    try {
      fs.mkdirSync(logDir(), { recursive: true });
      const f = errFile();
      try { if (fs.statSync(f).size > MAX_LOG) fs.renameSync(f, f.replace(/\.log$/, ".1.log")); } catch {}
      const before = repeats ? `  (the entry above happened ${repeats} more time${repeats === 1 ? "" : "s"})\n` : "";
      fs.appendFileSync(f, `${before}[${new Date().toISOString()}] v${version()} ${line}\n`);
    } catch {}
    lastLine = line;
    repeats = 0;
    count("errors");
  }

  /* ------------------------------ counts ------------------------------ */

  let stats = null;
  let dirty = false;
  let timer = null;

  const fresh = () => ({ v: 1, installId: crypto.randomUUID(), firstSeen: today(), version: version(), days: {} });

  function load() {
    if (stats) return stats;
    try { stats = JSON.parse(fs.readFileSync(statsFile(), "utf8")); } catch { stats = null; }
    if (!stats || typeof stats !== "object" || !stats.days || typeof stats.days !== "object") stats = fresh();
    return stats;
  }

  const counting = () => !!getStore().statsOn;

  function count(kind, n = 1) {
    if (!counting() || !EVENTS.includes(kind)) return;
    const s = load();
    const d = today();
    const row = s.days[d] || (s.days[d] = {});
    row[kind] = (row[kind] || 0) + n;
    s.version = version();
    dirty = true;
    if (!timer) timer = setTimeout(save, 5000);
  }

  function save() {
    clearTimeout(timer);
    timer = null;
    if (!dirty || !stats) return;
    const keys = Object.keys(stats.days).sort();
    while (keys.length > KEEP_DAYS) delete stats.days[keys.shift()];
    try {
      const tmp = statsFile() + ".tmp";
      fs.writeFileSync(tmp, JSON.stringify(stats, null, 1));
      fs.renameSync(tmp, statsFile());
      dirty = false;
    } catch (e) {
      console.error("[diag] could not save the counts:", e.message);
    }
  }

  /** What Settings shows and what "Copy the summary" puts on the clipboard. */
  function summary() {
    const s = load();
    const now = today();
    const keys = Object.keys(s.days).sort();
    const used = keys.filter((k) => usedOn(s.days[k]));
    const within = (n) => used.filter((k) => daysBetween(k, now) < n).length;
    const totals = {};
    for (const e of EVENTS) totals[e] = keys.reduce((sum, k) => sum + (s.days[k][e] || 0), 0);
    return {
      app: "Desk Pet",
      version: s.version || version(),
      installId: s.installId,
      counting: counting(),
      firstSeen: s.firstSeen,
      daysSinceFirst: daysBetween(s.firstSeen, now),
      daysUsed: used.length,
      usedLast7: within(7),
      usedLast30: within(30),
      usedOnDay: used.map((k) => daysBetween(s.firstSeen, k)),   // 0 = the first day; for D1 / D7 / D30
      totals,
      last30: keys.filter((k) => daysBetween(k, now) < 30).map((k) => ({ day: k, ...s.days[k] })),
    };
  }

  /* Minutes at the PC with the pet out: the cursor moved in the last minute. */
  let lastPt = null;
  const minuteTimer = setInterval(() => {
    let moved = false;
    try {
      const p = screen.getCursorScreenPoint();
      moved = !!lastPt && (p.x !== lastPt.x || p.y !== lastPt.y);
      lastPt = p;
    } catch {}
    if (moved && isPetOut()) count("minutes");
  }, 60_000);
  if (minuteTimer.unref) minuteTimer.unref();

  /* -------------------------------- ipc -------------------------------- */

  ipcMain.on("diag:track", (_e, kind) => { if (FROM_WINDOWS.has(kind)) count(kind); });
  ipcMain.handle("diag:summary", () => summary());
  ipcMain.handle("diag:copy", () => { clipboard.writeText(JSON.stringify(summary(), null, 2)); return true; });
  ipcMain.handle("diag:openLogs", async () => {
    try { fs.mkdirSync(logDir(), { recursive: true }); } catch {}
    return shell.openPath(logDir());
  });
  ipcMain.handle("diag:reset", () => {
    stats = fresh();
    dirty = true;
    save();
    return summary();
  });

  return { error, count, flush: save, summary };
};

module.exports.usedOn = usedOn;
module.exports.daysBetween = daysBetween;

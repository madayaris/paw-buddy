/* ------------------------------------------------------------------ *
 *  daily.js — reminders and the focus timer.
 *
 *  reminders.json   what to remind you of, and when. Kept in the main
 *                   process so a reminder still goes off while the pet
 *                   window is hidden or reloading, and comes back after
 *                   a restart. A reminder missed while the PC was off or
 *                   asleep goes off as soon as it is back, marked late.
 *  The focus timer  one session at a time: focus for N minutes, then a
 *                   short break. While it runs the pet keeps its idle
 *                   chatter to itself.
 *
 *  The pet window is told with "reminder:due", "focus" and "focus:end";
 *  a Windows notification goes out too, unless switched off in Settings.
 * ------------------------------------------------------------------ */

const When = require("./renderer/when.js");

const MAX_ITEMS = 200;
const MAX_TEXT = 200;
const LATE_MS = 2 * 60000;          // went off more than two minutes after its time: say it is late
const MAX_WAIT = 30000;             // look again at least this often (sleep and clock changes)

module.exports = function daily(ctx) {
  const { app, fs, path, ipcMain } = ctx;
  const now = ctx.now || (() => Date.now());
  const getStore = ctx.getStore;
  const broadcast = ctx.broadcast || (() => {});
  const count = ctx.count || (() => {});
  const notify = ctx.notify || (() => {});
  const changed = ctx.changed || (() => {});      // the tray menu shows the focus timer
  const tr = ctx.tr || ((s, v) => String(s).replace(/\{(\w+)\}/g, (m, k) => (v && v[k] !== undefined ? v[k] : m)));

  const file = () => path.join(app.getPath("userData"), "reminders.json");

  /* ----------------------------- reminders ----------------------------- */

  let items = load();
  let seq = 0;

  function load() {
    try {
      const j = JSON.parse(fs.readFileSync(file(), "utf8"));
      const list = Array.isArray(j) ? j : Array.isArray(j.items) ? j.items : [];
      return list.filter(valid).slice(0, MAX_ITEMS);
    } catch {
      return [];
    }
  }

  function valid(r) {
    return r && typeof r.id === "string" && Number.isFinite(r.at) && typeof r.text === "string";
  }

  function save() {
    try {
      fs.mkdirSync(path.dirname(file()), { recursive: true });
      const tmp = file() + ".tmp";
      fs.writeFileSync(tmp, JSON.stringify({ v: 1, items }, null, 1));
      fs.renameSync(tmp, file());
    } catch (e) {
      console.error("[daily] could not save the reminders:", e.message);
    }
  }

  const sorted = () => [...items].sort((a, b) => a.at - b.at);
  const newId = () => `r${now().toString(36)}${(++seq).toString(36)}`;

  /** Add one. req: { text, at, repeat }. Returns { ok, item } or { error }. */
  function add(req = {}) {
    const at = Number(req.at);
    const text = String(req.text ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_TEXT);
    const repeat = req.repeat === "daily" ? "daily" : null;
    if (!Number.isFinite(at)) return { error: "no-time" };
    if (at < now() - 60000 && !repeat) return { error: "past" };
    if (items.length >= MAX_ITEMS) return { error: "full" };
    const item = { id: newId(), text, at: repeat ? When.nextDaily(at, now() - 1) : at, repeat, created: now() };
    if (req.snoozed) item.snoozed = true;
    items.push(item);
    save();
    changedList();
    schedule();
    return { ok: true, item };
  }

  function remove(id) {
    const before = items.length;
    items = items.filter((r) => r.id !== id);
    if (items.length === before) return false;
    save();
    changedList();
    schedule();
    return true;
  }

  /** Again in a few minutes: a fresh one-off reminder with the same words. */
  function snooze(req = {}) {
    const minutes = Math.max(1, Math.min(240, Number(req.minutes) || 10));
    return add({ text: req.text, at: now() + minutes * 60000, snoozed: true });
  }

  const changedList = () => broadcast("reminders", sorted());

  function fire(r, t) {
    const late = t - r.at > LATE_MS;
    const due = { id: r.id, text: r.text, at: r.at, repeat: r.repeat, late };
    broadcast("reminder:due", due);
    count("reminders");
    const store = getStore();
    if (store.reminderNotify !== false) {
      notify({
        title: tr("{name} reminds you", { name: store.name || "Desk Pet" }),
        body: r.text || tr("This is the reminder you asked for."),
      });
    }
    return due;
  }

  /* ------------------------------- focus ------------------------------- */

  let focus = idle();

  function idle() { return { phase: null, endsAt: 0, minutes: 0, label: "", startedAt: 0, breakMinutes: 0 }; }

  function focusState() {
    return { ...focus, remainingMs: focus.phase ? Math.max(0, focus.endsAt - now()) : 0 };
  }

  function startFocus(req = {}) {
    const store = getStore();
    const minutes = clampMin(req.minutes ?? store.focusMinutes ?? 25, 1, 240);
    const breakMinutes = clampMin(req.breakMinutes ?? store.breakMinutes ?? 5, 0, 60);
    if (focus.phase === "focus") stopFocus(true);
    const t = now();
    focus = { phase: "focus", endsAt: t + minutes * 60000, minutes, label: String(req.label || "").slice(0, 80),
              startedAt: t, breakMinutes };
    count("focus");
    announce();
    schedule();
    return focusState();
  }

  /** Stop early. Minutes already spent focusing still count. */
  function stopFocus(quiet = false) {
    if (focus.phase === "focus") count("focusMinutes", Math.floor((now() - focus.startedAt) / 60000));
    const was = focus.phase;
    focus = idle();
    if (!quiet) announce();
    schedule();
    return { stopped: !!was };
  }

  function announce() {
    broadcast("focus", focusState());
    changed();
  }

  function endPhase(t) {
    if (focus.phase === "focus") {
      const done = { kind: "focus", minutes: focus.minutes, label: focus.label, breakMinutes: focus.breakMinutes };
      count("focusMinutes", focus.minutes);
      if (focus.breakMinutes > 0) {
        focus = { ...focus, phase: "break", endsAt: t + focus.breakMinutes * 60000, startedAt: t };
      } else {
        focus = idle();
      }
      broadcast("focus:end", done);
      if (getStore().reminderNotify !== false) {
        notify({
          title: tr("Focus done — {n} minutes", { n: done.minutes }),
          body: done.breakMinutes ? tr("Take a {n}-minute break.", { n: done.breakMinutes }) : tr("Nice work."),
        });
      }
    } else if (focus.phase === "break") {
      focus = idle();
      broadcast("focus:end", { kind: "break" });
    }
    announce();
  }

  /* ------------------------------- timing ------------------------------- */

  let timer = null;

  /** Everything that is due now goes off; repeating ones move to their next day. */
  function tick() {
    const t = now();
    const fired = [];
    let dirty = false;
    for (const r of sorted()) {
      if (r.at > t) break;
      fired.push(fire(r, t));
      if (r.repeat === "daily") r.at = When.nextDaily(r.at, t);
      else items = items.filter((x) => x !== r);
      dirty = true;
    }
    if (dirty) { save(); changedList(); }
    if (focus.phase && focus.endsAt <= t) endPhase(t);
    schedule();
    return fired;
  }

  function schedule() {
    clearTimeout(timer);
    const t = now();
    const next = Math.min(
      items.length ? Math.min(...items.map((r) => r.at)) : Infinity,
      focus.phase ? focus.endsAt : Infinity,
    );
    if (next === Infinity) { timer = null; return; }
    timer = setTimeout(tick, Math.max(200, Math.min(MAX_WAIT, next - t + 50)));
    if (timer.unref) timer.unref();
  }

  const clampMin = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(Number(v)) || lo));

  /* -------------------------------- ipc -------------------------------- */

  ipcMain.handle("reminders:list", () => sorted());
  ipcMain.handle("reminders:add", (_e, req) => add(req));
  ipcMain.handle("reminders:remove", (_e, id) => remove(String(id || "")));
  ipcMain.handle("reminders:snooze", (_e, req) => snooze(req));
  ipcMain.handle("focus:start", (_e, req) => startFocus(req || {}));
  ipcMain.handle("focus:stop", () => stopFocus());
  ipcMain.handle("focus:get", () => focusState());

  // reminders that came due while the app was closed go off once the pet is up
  const first = setTimeout(tick, ctx.firstTickMs ?? 4000);

  function stop() { clearTimeout(first); clearTimeout(timer); timer = null; }

  return { add, remove, snooze, list: sorted, tick, startFocus, stopFocus, focusState, stop, flush: save };
};

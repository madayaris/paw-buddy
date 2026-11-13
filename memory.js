/* ------------------------------------------------------------------ *
 *  Memory — what the pet remembers about you, the recent chat, and
 *  how close the two of you are. Everything lives in this PC's
 *  userData folder: memory.json and history.json.
 *
 *  Facts are written by the pet itself: after a conversation goes
 *  quiet, the cheap model reads the new turns and decides what is
 *  worth keeping, updating or forgetting.
 * ------------------------------------------------------------------ */

const MAX_FACTS = 250;
const MAX_HISTORY = 40;
const CONTEXT_FACTS = 28;
const CONTEXT_CHARS = 1800;

/* Bond: points needed for each level, and what each level is called. */
const LEVELS = [0, 40, 120, 300, 600];
const LEVEL_NAMES = ["New friend", "Pal", "Good friend", "Best friend", "Inseparable"];
const DAILY_CHAT_CAP = 40;   // points from chatting per day
const DAILY_PET_CAP = 10;    // points from petting per day

const STOP = new Set((
  "the and for you your are was were with that this have has had not but what when where which who why how " +
  "can could would should will just about into from they them their there then than also very really some " +
  "yang dan untuk dengan ini itu ada tidak bisa akan sudah belum saya aku kamu anda dia mereka kita kami " +
  "apa kapan mana siapa kenapa bagaimana juga lagi saja aja dong deh nih sih kok yah ya gue lo lu gw " +
  "user pet please tolong"
).split(/\s+/));

function words(s) {
  return String(s || "")
    .toLowerCase()
    .normalize("NFKD")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= 3 && !STOP.has(w));
}

/* Never keep anything that looks like a secret. */
const SECRETISH = /(password|passcode|kata sandi|\bpin\b|\bcvv\b|api[ _-]?key|sk-[a-z0-9]|\b(?:\d[ -]?){12,}\b)/i;

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

function makeId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

/** Pull the first {...} object out of a model reply and parse it. */
function parseJSON(text) {
  const s = String(text || "");
  const a = s.indexOf("{"), b = s.lastIndexOf("}");
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(s.slice(a, b + 1)); } catch { return null; }
}

function attach(ctx) {
  const { app, ipcMain, fs, path } = ctx;
  const ask = ctx.ask;                      // the main process's respond(payload)
  const broadcast = ctx.broadcast || (() => {});
  const getStore = ctx.getStore;

  const FILE = () => path.join(app.getPath("userData"), "memory.json");
  const HISTORY = () => path.join(app.getPath("userData"), "history.json");

  /* ------------------------------ storage ------------------------------ */

  let mem = null;
  function load() {
    if (mem) return mem;
    try { mem = JSON.parse(fs.readFileSync(FILE(), "utf8")) || {}; } catch { mem = {}; }
    mem.facts = Array.isArray(mem.facts) ? mem.facts.filter((f) => f && f.id && f.text) : [];
    mem.bond = { points: 0, day: "", chatToday: 0, petToday: 0, ...(mem.bond || {}) };
    return mem;
  }

  function writeJSON(file, obj) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 1));
    fs.renameSync(tmp, file);               // never leave a half-written file behind
  }

  let saveTimer = null;
  function save(now = false) {
    clearTimeout(saveTimer);
    const run = () => { try { writeJSON(FILE(), mem); } catch (e) { console.error("could not save memory:", e.message); } };
    if (now) run(); else saveTimer = setTimeout(run, 300);
  }

  /* ------------------------------- facts ------------------------------- */

  function list() {
    return load().facts
      .slice()
      .sort((x, y) => (y.updated || 0) - (x.updated || 0))
      .map(({ id, text, kind, updated }) => ({ id, text, kind, updated }));
  }

  /** The facts most worth knowing for this message: matching words first, then core facts, then recent ones. */
  function context(query) {
    const m = load();
    const q = new Set(words(query));
    const now = Date.now();
    const scored = m.facts.map((f) => {
      const hits = words(f.text).filter((w) => q.has(w)).length;
      const core = f.kind === "identity" || f.kind === "preference" || f.kind === "people" ? 2 : 0;
      const fresh = now - (f.updated || 0) < 7 * 864e5 ? 1 : 0;
      return { f, hits, score: hits * 3 + core + fresh };
    }).sort((x, y) => y.score - x.score || (y.f.updated || 0) - (x.f.updated || 0));

    const picked = [];
    let chars = 0;
    for (const s of scored) {
      if (picked.length >= CONTEXT_FACTS || chars + s.f.text.length > CONTEXT_CHARS) break;
      picked.push(s.f.text);
      chars += s.f.text.length + 3;
      if (s.hits) s.f.used = now;
    }
    return { facts: picked, bond: bondInfo() };
  }

  function forget(id) {
    const m = load();
    const before = m.facts.length;
    m.facts = m.facts.filter((f) => f.id !== id);
    if (m.facts.length !== before) { save(); broadcast("memory-changed", { count: m.facts.length }); }
    return { ok: true, count: m.facts.length };
  }

  function clearAll() {
    const m = load();
    m.facts = [];
    save(true);
    broadcast("memory-changed", { count: 0 });
    return { ok: true };
  }

  /** Apply what the model decided. Returns how many facts changed. */
  function apply(plan) {
    const m = load();
    const now = Date.now();
    let added = 0, updated = 0, removed = 0;
    // what was stored before this plan: an "add" of something just updated or removed is a contradiction
    const known = new Set(m.facts.map((f) => f.text.toLowerCase()));

    for (const id of Array.isArray(plan.remove) ? plan.remove : []) {
      const i = m.facts.findIndex((f) => f.id === String(id));
      if (i >= 0) { m.facts.splice(i, 1); removed++; }
    }
    for (const u of Array.isArray(plan.update) ? plan.update : []) {
      const f = m.facts.find((x) => x.id === String(u && u.id));
      const text = String((u && u.text) || "").trim().slice(0, 240);
      if (!f || !text || SECRETISH.test(text)) continue;
      f.text = text; f.updated = now; updated++;
    }
    for (const a of Array.isArray(plan.add) ? plan.add : []) {
      const text = String((typeof a === "string" ? a : a && a.text) || "").trim().slice(0, 240);
      if (!text || SECRETISH.test(text)) continue;
      const same = m.facts.find((f) => f.text.toLowerCase() === text.toLowerCase());
      if (same) { same.updated = now; continue; }
      if (known.has(text.toLowerCase())) continue;   // just updated or removed above
      const kind = String((a && a.kind) || "other").toLowerCase();
      m.facts.push({ id: makeId(), text, kind, created: now, updated: now });
      added++;
    }
    // over the limit: drop what has gone longest without being touched or used
    if (m.facts.length > MAX_FACTS) {
      m.facts.sort((x, y) => Math.max(y.updated || 0, y.used || 0) - Math.max(x.updated || 0, x.used || 0));
      m.facts.length = MAX_FACTS;
    }
    if (added || updated || removed) { save(); broadcast("memory-changed", { count: m.facts.length }); }
    return { added, updated, removed };
  }

  const LEARN_SYSTEM =
    "You keep the long-term memory of a desktop pet that is also its owner's assistant. " +
    "Read the new conversation and decide what is worth remembering for weeks: who the owner is, " +
    "people and pets in their life, what they like and dislike, how they like to be spoken to, " +
    "their work and ongoing projects, plans with dates, and things that happened to them. " +
    "Skip one-off requests, small talk, facts about the pet itself, and anything secret such as " +
    "passwords, card numbers or ID numbers. Write each fact as one short sentence in __LANG__, " +
    "about the owner in the third person. Do not repeat facts that are already stored. " +
    "If something new corrects or updates a stored fact, update it by id. If the owner asks the pet " +
    "to forget something, remove it. Reply with JSON only, exactly this shape: " +
    '{"add":[{"text":"...","kind":"identity|preference|people|work|plan|event|other"}],' +
    '"update":[{"id":"...","text":"..."}],"remove":["id"]}. ' +
    'When nothing is worth keeping, reply {"add":[],"update":[],"remove":[]}.';

  /** Read new conversation turns and update the memory. */
  async function learn(turns) {
    const s = getStore();
    if (!s.memoryOn) return { skipped: "off" };
    const clean = (Array.isArray(turns) ? turns : [])
      .filter((t) => t && t.text && (t.role === "user" || t.role === "assistant"))
      .slice(-16);
    if (!clean.some((t) => t.role === "user" && words(t.text).length >= 2)) return { skipped: "nothing" };

    const m = load();
    const stored = m.facts
      .slice()
      .sort((x, y) => (y.updated || 0) - (x.updated || 0))
      .slice(0, 120)
      .map((f) => `[${f.id}] ${f.text}`)
      .join("\n") || "(nothing yet)";
    const convo = clean
      .map((t) => `${t.role === "user" ? (s.ownerName || "Owner") : (s.name || "Pet")}: ${String(t.text).slice(0, 1500)}`)
      .join("\n");

    const r = await ask({
      cheap: true,
      maxTokens: 700,
      system: LEARN_SYSTEM.replace("__LANG__", s.uiLang === "id" ? "Bahasa Indonesia" : "the language the owner used"),
      messages: [{ role: "user", content: [{ type: "text", text: `Stored memory:\n${stored}\n\nNew conversation:\n${convo}` }] }],
    });
    if (!r || r.error) return { error: (r && r.error) || "failed" };
    const plan = parseJSON(r.text);
    if (!plan) return { error: "unreadable" };
    return apply(plan);
  }

  /* -------------------------------- bond -------------------------------- */

  function levelFor(points) {
    let lv = 1;
    LEVELS.forEach((need, i) => { if (points >= need) lv = i + 1; });
    return lv;
  }

  function bondInfo() {
    const b = load().bond;
    const level = levelFor(b.points);
    return {
      level,
      name: LEVEL_NAMES[level - 1],
      points: b.points,
      floor: LEVELS[level - 1],
      next: level < LEVELS.length ? LEVELS[level] : null,
    };
  }

  /** kind: "chat" | "pet". The first contact of each day is worth a bonus. */
  function addBond(kind) {
    const m = load();
    const b = m.bond;
    const before = levelFor(b.points);
    let gain = 0;
    if (b.day !== today()) { b.day = today(); b.chatToday = 0; b.petToday = 0; gain += 5; }
    if (kind === "chat" && b.chatToday < DAILY_CHAT_CAP) { b.chatToday += 2; gain += 2; }
    if (kind === "pet" && b.petToday < DAILY_PET_CAP) { b.petToday += 1; gain += 1; }
    b.points += gain;
    if (gain) save();
    const info = bondInfo();
    if (gain) broadcast("bond", info);
    return { ...info, gain, leveledUp: info.level > before };
  }

  /* ------------------------------- history ------------------------------- */

  function readHistory() {
    try {
      const h = JSON.parse(fs.readFileSync(HISTORY(), "utf8"));
      return Array.isArray(h) ? h.slice(-MAX_HISTORY) : [];
    } catch { return []; }
  }

  function saveHistory(items) {
    const keep = (Array.isArray(items) ? items : [])
      .filter((m) => m && (m.role === "user" || m.role === "assistant") && m.text)
      .slice(-MAX_HISTORY)
      .map((m) => ({ role: m.role, text: String(m.text).slice(0, 8000), names: m.names || undefined, sources: m.sources || undefined }));
    try { writeJSON(HISTORY(), keep); } catch (e) { console.error("could not save chat:", e.message); }
    return { ok: true };
  }

  /* --------------------------------- ipc --------------------------------- */

  ipcMain.handle("memory:list", () => list());
  ipcMain.handle("memory:context", (_e, q) => context(q));
  ipcMain.handle("memory:learn", (_e, turns) => learn(turns));
  ipcMain.handle("memory:forget", (_e, id) => forget(id));
  ipcMain.handle("memory:clear", () => clearAll());
  ipcMain.handle("bond:get", () => bondInfo());
  ipcMain.handle("bond:add", (_e, kind) => addBond(kind));
  ipcMain.handle("history:get", () => readHistory());
  ipcMain.handle("history:save", (_e, items) => saveHistory(items));
  ipcMain.handle("history:clear", () => saveHistory([]));

  return { list, context, learn, apply, forget, clearAll, bondInfo, addBond, readHistory, saveHistory, flush: () => { if (mem) save(true); } };
}

module.exports = attach;
module.exports.words = words;
module.exports.parseJSON = parseJSON;
module.exports.LEVELS = LEVELS;
module.exports.LEVEL_NAMES = LEVEL_NAMES;

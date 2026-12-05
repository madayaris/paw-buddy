/* ------------------------------------------------------------------ *
 *  packs.js — character packs: a whole pet in one file.
 *
 *  A .pawpack is a zip holding pack.json and the pose pictures:
 *
 *    pack.json
 *    {
 *      "format": "pawpack/1",
 *      "id": "kucing-oren",               a-z, 0-9 and dashes
 *      "name": "Oyen",
 *      "version": "1.0.0",
 *      "author": "…", "license": "CC BY 4.0", "description": "…",
 *      "language": "id",                  en | id | blank
 *      "personality": "…",
 *      "avoid": ["politik", "…"],          topics it steers away from
 *      "voice": { "openaiVoice": "coral", "elevenVoice": "…", "ttsServerVoice": "…", "ttsStyle": "…" },
 *      "poses": { "idle": "poses/idle.png", "walk": ["poses/walk-1.png", "poses/walk-2.png"], "talk": "…", … },
 *      "motion": { "idle": "motion/idle.webp", "walk": "motion/walk.webp", … },
 *                                         optional (1.11+): a looping animation per pose;
 *                                         older versions ignore it and use the photos
 *      "preview": "preview.png"           optional; the idle pose otherwise
 *    }
 *
 *  Installed packs live in userData\packs\<id>\. Putting one on keeps
 *  the character you had before in packs\_sebelumnya, so it can be put
 *  back with one click. Settings → Character packs drives all of this.
 *
 *  A pack only carries a character: its name, words, voice choice and
 *  pictures. Never code, keys, or any other setting.
 * ------------------------------------------------------------------ */

const zip = require("./zip.js");
const { moves } = require("./motion.js");

const FORMAT = "pawpack/1";
const PREVIOUS = "_sebelumnya";
const SLOTS = ["idle", "walk", "think", "talk", "sleep", "excited", "happy", "sad", "surprised"];
const MAX_FILE = 50 * 1024 * 1024;
const MAX_IMAGE = 10 * 1024 * 1024;
const MAX_MANIFEST = 64 * 1024;
const MAX_WALK = 4;
const VOICE_KEYS = { openaiVoice: 40, elevenVoice: 80, ttsServerVoice: 80, ttsStyle: 400 };
const MIME = { png: "image/png", jpg: "image/jpeg", webp: "image/webp", gif: "image/gif" };

class PackError extends Error {
  constructor(code, detail) { super(detail || code); this.code = code; }
}

/** What kind of picture the bytes really are — the name is not trusted. */
function sniff(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0x89 && buf.toString("latin1", 1, 4) === "PNG") return "png";
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpg";
  if (buf.toString("latin1", 0, 4) === "RIFF" && buf.toString("latin1", 8, 12) === "WEBP") return "webp";
  if (/^GIF8[79]a$/.test(buf.toString("latin1", 0, 6))) return "gif";
  return null;
}

const str = (v, max) => String(v ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim().slice(0, max);

function slug(v) {
  return String(v || "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
}

/**
 * Check pack.json against the files that came with it.
 * files: Map of path -> Buffer. Returns { manifest, images } where images maps the stored name to its bytes.
 */
function validate(raw, files, opts = {}) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new PackError("bad-manifest", "pack.json is not an object");
  if (raw.format !== undefined && raw.format !== FORMAT) throw new PackError("bad-format", `this pack is ${str(raw.format, 30)}; this version reads ${FORMAT}`);
  const name = str(raw.name, 40);
  if (!name) throw new PackError("bad-manifest", "the pack has no name");
  const id = slug(raw.id || name);
  if (id.length < 2) throw new PackError("bad-manifest", "the pack id must have at least two letters or digits");

  const images = new Map();
  const take = (ref, as) => {
    const p = typeof ref === "string" ? zip.cleanName(ref) : null;
    if (!p) throw new PackError("bad-image", `bad picture path: ${str(ref, 60)}`);
    const buf = files.get(p);
    if (!buf) throw new PackError("missing-image", `${p} is named in pack.json but is not in the pack`);
    if (buf.length > MAX_IMAGE) throw new PackError("too-big", `${p} is over 10 MB`);
    const kind = sniff(buf);
    if (!kind) throw new PackError("bad-image", `${p} is not a PNG, JPEG, WebP or GIF picture`);
    const stored = `${as}.${kind}`;
    images.set(stored, buf);
    return stored;
  };

  const poses = {};
  const src = raw.poses && typeof raw.poses === "object" ? raw.poses : {};
  for (const slot of SLOTS) {
    const v = src[slot];
    if (v === undefined || v === null || v === "") continue;
    if (slot === "walk") {
      const list = (Array.isArray(v) ? v : [v]).slice(0, MAX_WALK);
      poses.walk = list.map((r, i) => take(r, `poses/walk-${i + 1}`));
    } else {
      poses[slot] = take(Array.isArray(v) ? v[0] : v, `poses/${slot}`);
    }
  }
  if (!poses.idle && !opts.loose) throw new PackError("no-idle", "a pack needs at least the resting (idle) pose");

  // moving pictures: one looping animation per slot. One that turns out not to move is left out.
  const motion = {};
  const msrc = raw.motion && typeof raw.motion === "object" && !Array.isArray(raw.motion) ? raw.motion : {};
  for (const slot of SLOTS) {
    const v = msrc[slot];
    if (typeof v !== "string" || !v) continue;
    const stored = take(v, `motion/${slot}`);
    const buf = images.get(stored);
    if (sniff(buf) === "jpg" || !moves(buf, sniff(buf))) { images.delete(stored); continue; }
    motion[slot] = stored;
  }

  const voice = {};
  const v = raw.voice && typeof raw.voice === "object" ? raw.voice : {};
  for (const [k, max] of Object.entries(VOICE_KEYS)) { const s = str(v[k], max); if (s) voice[k] = s; }

  const manifest = {
    format: FORMAT,
    id,
    name,
    version: str(raw.version, 20) || "1.0.0",
    author: str(raw.author, 80),
    license: str(raw.license, 80),
    description: str(raw.description, 500),
    language: raw.language === "id" || raw.language === "en" ? raw.language : "",
    personality: str(raw.personality, 2000),
    avoid: (Array.isArray(raw.avoid) ? raw.avoid : []).map((a) => str(a, 120)).filter(Boolean).slice(0, 12),
    voice,
    poses,
    motion,
    preview: raw.preview ? take(raw.preview, "preview") : "",
  };
  return { manifest, images };
}

/** Pictures saved in Settings are data URLs; a pack keeps them as files. */
function fromDataUrl(url) {
  const m = /^data:image\/[a-z+.-]+;base64,([A-Za-z0-9+/=\s]+)$/i.exec(String(url || ""));
  if (!m) return null;
  const buf = Buffer.from(m[1], "base64");
  const kind = sniff(buf);
  return kind ? { buf, kind } : null;
}

const toDataUrl = (buf, kind) => `data:${MIME[kind]};base64,${buf.toString("base64")}`;

module.exports = function packs(ctx) {
  const { app, fs, path, ipcMain, dialog } = ctx;
  const getStore = ctx.getStore;
  const patchStore = ctx.patchStore;
  const count = ctx.count || (() => {});
  const getWin = ctx.getWin || (() => null);
  const tr = ctx.tr || ((x) => x);
  const motion = ctx.motion || null;                    // motion.js: the moving pictures on disk

  const root = () => path.join(app.getPath("userData"), "packs");
  const dirOf = (id) => {
    if (id !== PREVIOUS && slug(id) !== id) throw new PackError("bad-id", "bad pack id");
    return path.join(root(), id);
  };

  /* ------------------------------ on disk ------------------------------ */

  function readDir(id) {
    const dir = dirOf(id);
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, "pack.json"), "utf8"));
    const files = new Map();
    const want = [...Object.values(manifest.poses || {}).flat(), ...Object.values(manifest.motion || {}), manifest.preview]
      .filter((v) => typeof v === "string" && v);
    for (const rel of want) {
      const p = zip.cleanName(rel);
      if (p) files.set(p, fs.readFileSync(path.join(dir, p)));
    }
    // checked again: the folder may have been edited by hand. The kept previous character may have no pictures.
    return validate({ ...manifest, id }, files, { loose: id === PREVIOUS });
  }

  function writeDir(id, manifest, images) {
    const dir = dirOf(id);
    const tmp = dir + ".new";
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.mkdirSync(path.join(tmp, "poses"), { recursive: true });
    fs.mkdirSync(path.join(tmp, "motion"), { recursive: true });
    for (const [name, buf] of images) fs.writeFileSync(path.join(tmp, name), buf);
    fs.writeFileSync(path.join(tmp, "pack.json"), JSON.stringify({ ...manifest, id }, null, 2));
    fs.rmSync(dir, { recursive: true, force: true });
    fs.renameSync(tmp, dir);
  }

  /** The character in Settings right now, as a pack. */
  function current(meta = {}) {
    const s = getStore();
    const images = new Map();
    const poses = {};
    for (const slot of SLOTS) {
      const v = s.poses?.[slot];
      if (slot === "walk") {
        const list = (Array.isArray(v) ? v : []).map(fromDataUrl).filter(Boolean).slice(0, MAX_WALK);
        if (list.length) poses.walk = list.map((p, i) => { const n = `poses/walk-${i + 1}.${p.kind}`; images.set(n, p.buf); return n; });
      } else {
        const p = fromDataUrl(v);
        if (p) { const n = `poses/${slot}.${p.kind}`; images.set(n, p.buf); poses[slot] = n; }
      }
    }
    const moving = {};
    for (const [slot, m] of Object.entries(motion?.all() || {})) {
      if (!m.data || m.data.length > MAX_IMAGE) continue;
      const n = `motion/${slot}.${m.kind}`;
      images.set(n, m.data);
      moving[slot] = n;
    }
    const voice = {};
    for (const k of Object.keys(VOICE_KEYS)) if (s[k]) voice[k] = s[k];
    const name = str(meta.name || s.name, 40) || "Pet";
    const manifest = {
      format: FORMAT,
      id: slug(meta.id || name) || "pet",
      name,
      version: str(meta.version, 20) || "1.0.0",
      author: str(meta.author, 80),                    // never filled in from Settings: a pack may be shared
      license: str(meta.license, 80),
      description: str(meta.description, 500),
      language: s.uiLang === "id" ? "id" : "en",
      personality: str(s.personality, 2000),
      avoid: String(s.avoidTopics || "").split(/\n|;/).map((a) => str(a, 120)).filter(Boolean).slice(0, 12),
      voice,
      poses,
      motion: moving,
      preview: "",
    };
    return { manifest, images };
  }

  /* ---------------------------- what it does ---------------------------- */

  function list() {
    let ids = [];
    try { ids = fs.readdirSync(root(), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); } catch {}
    const s = getStore();
    const out = [];
    for (const id of ids) {
      if (id.endsWith(".new")) continue;
      try {
        const { manifest, images } = readDir(id);
        const pv = images.get(manifest.preview || manifest.poses.idle || "");
        out.push({
          id, name: manifest.name, version: manifest.version, author: manifest.author, license: manifest.license,
          description: manifest.description, language: manifest.language,
          poses: Object.keys(manifest.poses).length,
          moving: Object.keys(manifest.motion || {}).length,
          preview: pv && pv.length < 2_000_000 ? toDataUrl(pv, sniff(pv)) : "",
          current: id === s.packId,
          previous: id === PREVIOUS,
        });
      } catch {
        out.push({ id, name: id, broken: true, previous: id === PREVIOUS });
      }
    }
    return out.sort((a, b) => (a.previous - b.previous) || String(a.name).localeCompare(String(b.name)));
  }

  /** Install a .pawpack (or a .zip of one). Returns { ok, pack, replaced } or { error, detail }. */
  function importFile(file) {
    try {
      const st = fs.statSync(file);
      if (st.size > MAX_FILE) throw new PackError("too-big", "the pack is over 50 MB");
      const entries = zip.read(fs.readFileSync(file), { maxEntries: 64, maxEntryBytes: MAX_IMAGE, maxTotalBytes: 60 * 1024 * 1024 });
      let files = new Map(entries.map((e) => [e.name, e.data]));

      // a zipped folder: everything one level down
      if (!files.has("pack.json")) {
        const inner = [...files.keys()].find((k) => /^[^/]+\/pack\.json$/.test(k));
        if (!inner) throw new PackError("no-manifest", "there is no pack.json in it");
        const top = inner.slice(0, inner.indexOf("/") + 1);
        files = new Map([...files].filter(([k]) => k.startsWith(top)).map(([k, v]) => [k.slice(top.length), v]));
      }
      const mf = files.get("pack.json");
      if (mf.length > MAX_MANIFEST) throw new PackError("bad-manifest", "pack.json is over 64 KB");
      let raw;
      try { raw = JSON.parse(mf.toString("utf8").replace(/^﻿/, "")); }
      catch (e) { throw new PackError("bad-manifest", "pack.json is not valid JSON: " + e.message); }

      const { manifest, images } = validate(raw, files);
      if (manifest.id === PREVIOUS) throw new PackError("bad-id", "that pack id is reserved");
      const replaced = fs.existsSync(dirOf(manifest.id));
      writeDir(manifest.id, manifest, images);
      return { ok: true, replaced, pack: { id: manifest.id, name: manifest.name, author: manifest.author, license: manifest.license } };
    } catch (e) {
      return { error: e.code || "import", detail: e.message };
    }
  }

  /** Put a pack on. What was there before is kept in _sebelumnya. */
  function apply(id) {
    try {
      const { manifest, images } = readDir(id);       // read first: it may be _sebelumnya itself
      const before = current();
      if (Object.keys(before.manifest.poses).length || Object.keys(before.manifest.motion).length || before.manifest.personality) {
        writeDir(PREVIOUS, { ...before.manifest, id: PREVIOUS, name: getStore().packName || before.manifest.name }, before.images);
      }

      const poses = { idle: null, walk: [], think: null, talk: null, sleep: null, excited: null, happy: null, sad: null, surprised: null };
      for (const [slot, ref] of Object.entries(manifest.poses)) {
        const url = (n) => { const b = images.get(n); return toDataUrl(b, sniff(b)); };
        poses[slot] = Array.isArray(ref) ? ref.map(url) : url(ref);
      }
      const patch = {
        name: manifest.name,
        poses,
        packId: id === PREVIOUS ? "" : id,
        packName: id === PREVIOUS ? "" : manifest.name,
        avoidTopics: manifest.avoid.join("\n"),
      };
      if (manifest.personality) patch.personality = manifest.personality;
      Object.assign(patch, manifest.voice);
      // the moving pictures go with the character: the new set, or none
      if (motion) {
        const map = {};
        for (const [slot, ref] of Object.entries(manifest.motion || {})) { const b = images.get(ref); if (b) map[slot] = b; }
        motion.replaceAll(map);
      }
      patchStore(patch);
      count("packs");
      return { ok: true, name: manifest.name };
    } catch (e) {
      return { error: e.code || "apply", detail: e.message };
    }
  }

  function remove(id) {
    try {
      fs.rmSync(dirOf(id), { recursive: true, force: true });
      if (getStore().packId === id) patchStore({ packId: "", packName: "" });
      return { ok: true };
    } catch (e) {
      return { error: "remove", detail: e.message };
    }
  }

  /** Save the character in Settings as a .pawpack to share. */
  function exportTo(file, meta = {}) {
    const { manifest, images } = current(meta);
    if (!manifest.poses.idle) return { error: "no-idle", detail: "give it a resting pose first" };
    const entries = [{ name: "pack.json", data: JSON.stringify(manifest, null, 2) }];
    for (const [name, buf] of images) entries.push({ name, data: buf });
    fs.writeFileSync(file, zip.write(entries));
    return { ok: true, file };
  }

  /* -------------------------------- ipc -------------------------------- */

  ipcMain.handle("packs:list", () => list());
  ipcMain.handle("packs:import", async () => {
    const r = await dialog.showOpenDialog(getWin() || undefined, {
      title: tr("Install a character pack"),
      properties: ["openFile"],
      filters: [{ name: tr("Character pack"), extensions: ["pawpack", "zip"] }],
    });
    if (r.canceled || !r.filePaths[0]) return { cancelled: true };
    return importFile(r.filePaths[0]);
  });
  ipcMain.handle("packs:apply", (_e, id) => apply(String(id || "")));
  ipcMain.handle("packs:remove", (_e, id) => remove(String(id || "")));
  ipcMain.handle("packs:restorePrevious", () => apply(PREVIOUS));
  ipcMain.handle("packs:export", async (_e, meta) => {
    const name = slug(getStore().name) || "pet";
    const r = await dialog.showSaveDialog(getWin() || undefined, {
      title: tr("Save this character as a pack"),
      defaultPath: path.join(app.getPath("documents"), `${name}.pawpack`),
      filters: [{ name: tr("Character pack"), extensions: ["pawpack"] }],
    });
    if (r.canceled || !r.filePath) return { cancelled: true };
    try { return exportTo(r.filePath, meta || {}); }
    catch (e) { return { error: "export", detail: e.message }; }
  });

  return { list, importFile, apply, remove, exportTo, current, PREVIOUS };
};

module.exports.validate = validate;
module.exports.sniff = sniff;
module.exports.slug = slug;
module.exports.FORMAT = FORMAT;

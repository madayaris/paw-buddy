/* ------------------------------------------------------------------ *
 *  motion.js — moving pictures: one looping animation per pose.
 *
 *  Each pose slot (idle, walk, talk, …) can have a moving version next
 *  to its still photo: an animated WebP, GIF or PNG (APNG) that loops.
 *  They live as plain files in userData\motion\<slot>.<kind>, never in
 *  the settings file — they are a megabyte or two each, and the
 *  settings are written and sent to every window on each change.
 *
 *  The pet plays the moving version when there is one (and "Use the
 *  moving pictures" is on); the still photo stays as the fallback, for
 *  previews, and for packs made by older versions.
 * ------------------------------------------------------------------ */

const SLOTS = ["idle", "walk", "think", "talk", "sleep", "excited", "happy", "sad", "surprised"];
const KINDS = ["webp", "gif", "png"];
const MAX_CLIP = 16 * 1024 * 1024;
const MIME = { webp: "image/webp", gif: "image/gif", png: "image/png" };

/** What kind of picture the bytes really are. JPEG cannot move, so it is not taken. */
function sniff(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0x89 && buf.toString("latin1", 1, 4) === "PNG") return "png";
  if (buf.toString("latin1", 0, 4) === "RIFF" && buf.toString("latin1", 8, 12) === "WEBP") return "webp";
  if (/^GIF8[79]a$/.test(buf.toString("latin1", 0, 6))) return "gif";
  return null;
}

/** Does it actually move? (More than one frame.) A still picture is refused: that is what poses are for. */
function moves(buf, kind) {
  if (kind === "webp") {
    // animated WebP: a VP8X header with the animation flag, and ANMF frames
    return buf.toString("latin1", 12, 16) === "VP8X" && (buf[20] & 0x02) !== 0 && buf.indexOf("ANMF", 0, "latin1") > 0;
  }
  if (kind === "png") return buf.indexOf("acTL", 0, "latin1") > 0;                  // APNG
  if (kind === "gif") {
    // one graphic-control block per frame: two of them is enough to know it moves
    let n = 0;
    for (let p = buf.indexOf(0x21); p >= 0 && n < 2; p = buf.indexOf(0x21, p + 1)) {
      if (buf[p + 1] === 0xf9 && buf[p + 2] === 0x04) n++;
    }
    return n > 1;
  }
  return false;
}

const bytes = (v) => {
  if (Buffer.isBuffer(v)) return v;
  if (v instanceof Uint8Array) return Buffer.from(v.buffer, v.byteOffset, v.byteLength);
  if (v instanceof ArrayBuffer) return Buffer.from(v);
  return null;
};

module.exports = function motion(ctx) {
  const { app, fs, path, ipcMain } = ctx;
  const broadcast = ctx.broadcast || (() => {});
  const count = ctx.count || (() => {});

  const dir = () => path.join(app.getPath("userData"), "motion");
  const fileOf = (slot, kind) => path.join(dir(), `${slot}.${kind}`);

  /** Which slots have a moving picture: { slot: { kind, size } }. */
  function info() {
    const out = {};
    for (const slot of SLOTS) {
      for (const kind of KINDS) {
        try {
          const st = fs.statSync(fileOf(slot, kind));
          if (st.isFile() && st.size > 0) { out[slot] = { kind, size: st.size }; break; }
        } catch {}
      }
    }
    return out;
  }

  /** Every moving picture with its bytes: { slot: { kind, data } }. */
  function all() {
    const out = {};
    for (const [slot, { kind }] of Object.entries(info())) {
      try { out[slot] = { kind, mime: MIME[kind], data: fs.readFileSync(fileOf(slot, kind)) }; } catch {}
    }
    return out;
  }

  function clear(slot) {
    if (!SLOTS.includes(slot)) return { error: "bad-slot" };
    for (const kind of KINDS) fs.rmSync(fileOf(slot, kind), { force: true });
    return { ok: true };
  }

  /** Save one slot's moving picture. Checks it is a real animation and not too big. */
  function put(slot, raw) {
    if (!SLOTS.includes(slot)) return { error: "bad-slot", detail: "no such pose" };
    const buf = bytes(raw);
    if (!buf || !buf.length) return { error: "empty", detail: "the file is empty" };
    if (buf.length > MAX_CLIP) return { error: "too-big", detail: "a moving picture must be under 16 MB" };
    const kind = sniff(buf);
    if (!kind) return { error: "bad-image", detail: "use an animated WebP, GIF or PNG" };
    if (!moves(buf, kind)) return { error: "still", detail: "that picture does not move — put it in the pose slot instead" };
    fs.mkdirSync(dir(), { recursive: true });
    clear(slot);
    const tmp = fileOf(slot, kind) + ".new";
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, fileOf(slot, kind));
    return { ok: true, kind, size: buf.length };
  }

  /** Swap the whole set at once (a character pack going on). Slots not given are cleared. */
  function replaceAll(map) {
    for (const slot of SLOTS) clear(slot);
    const done = {};
    for (const [slot, buf] of Object.entries(map || {})) {
      const r = put(slot, buf);
      if (r.ok) done[slot] = r.kind;
    }
    changed();
    return done;
  }

  function changed() { broadcast("motion", info()); }

  ipcMain.handle("motion:get", () => {
    const out = {};
    for (const [slot, m] of Object.entries(all())) out[slot] = { mime: m.mime, data: new Uint8Array(m.data) };
    return out;
  });
  ipcMain.handle("motion:info", () => info());
  ipcMain.handle("motion:set", (_e, slot, data) => {
    try {
      const r = put(String(slot || ""), data);
      if (r.ok) { changed(); count("motion"); }
      return r;
    } catch (e) {
      return { error: "save", detail: e.message };
    }
  });
  ipcMain.handle("motion:clear", (_e, slot) => {
    try {
      const r = clear(String(slot || ""));
      if (r.ok) changed();
      return r;
    } catch (e) {
      return { error: "clear", detail: e.message };
    }
  });

  return { info, all, put, clear, replaceAll, dir, SLOTS };
};

module.exports.sniff = sniff;
module.exports.moves = moves;
module.exports.SLOTS = SLOTS;
module.exports.MAX_CLIP = MAX_CLIP;

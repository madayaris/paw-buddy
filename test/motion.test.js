const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const zip = require("../zip.js");
const Motion = require("../motion.js");
const Packs = require("../packs.js");

/* Just enough of each format for the checks: they read headers, not pixels. */
function chunk(id, body) {
  const len = Buffer.alloc(4);
  len.writeUInt32LE(body.length);
  return Buffer.concat([Buffer.from(id, "latin1"), len, body]);
}
function webp(animated) {
  const vp8x = Buffer.alloc(10);
  vp8x[0] = animated ? 0x12 : 0x10;                          // alpha (+ animation)
  const body = Buffer.concat([
    Buffer.from("WEBP", "latin1"),
    chunk("VP8X", vp8x),
    animated ? Buffer.concat([chunk("ANIM", Buffer.alloc(6)), chunk("ANMF", Buffer.alloc(24)), chunk("ANMF", Buffer.alloc(24))])
      : chunk("VP8L", Buffer.alloc(8)),
  ]);
  const size = Buffer.alloc(4);
  size.writeUInt32LE(body.length);
  return Buffer.concat([Buffer.from("RIFF", "latin1"), size, body]);
}
const GCE = Buffer.from([0x21, 0xf9, 0x04, 0x00, 0x05, 0x00, 0x00, 0x00]);
const gif = (frames) => Buffer.concat([Buffer.from("GIF89a", "latin1"), Buffer.alloc(7), ...Array(frames).fill(GCE), Buffer.from([0x3b])]);
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const APNG = Buffer.concat([PNG.subarray(0, 33), chunk("acTL", Buffer.alloc(8)), PNG.subarray(33)]);

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "motion-"));
  const handlers = {}, sent = [];
  const m = Motion({
    app: { getPath: () => dir }, fs, path,
    ipcMain: { handle: (c, f) => (handlers[c] = f) },
    broadcast: (ch, v) => sent.push([ch, v]),
  });
  return { dir, m, handlers, sent };
}

test("tells moving pictures from still ones", () => {
  assert.equal(Motion.sniff(webp(true)), "webp");
  assert.equal(Motion.moves(webp(true), "webp"), true);
  assert.equal(Motion.moves(webp(false), "webp"), false);
  assert.equal(Motion.moves(gif(3), "gif"), true);
  assert.equal(Motion.moves(gif(1), "gif"), false);
  assert.equal(Motion.moves(APNG, "png"), true);
  assert.equal(Motion.moves(PNG, "png"), false);
  assert.equal(Motion.sniff(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])), null, "a JPEG cannot move");
});

test("saves, lists, replaces and clears a slot's moving picture", async () => {
  const { dir, m, handlers, sent } = setup();
  assert.deepEqual(m.info(), {});

  const r = await handlers["motion:set"]({}, "idle", new Uint8Array(webp(true)));
  assert.equal(r.ok, true, r.detail);
  assert.ok(fs.existsSync(path.join(dir, "motion", "idle.webp")));
  assert.equal(sent.at(-1)[0], "motion");
  assert.deepEqual(Object.keys(sent.at(-1)[1]), ["idle"]);

  // a GIF in the same slot takes the WebP's place
  assert.equal((await handlers["motion:set"]({}, "idle", gif(4))).ok, true);
  assert.equal(fs.existsSync(path.join(dir, "motion", "idle.webp")), false);
  assert.equal(m.info().idle.kind, "gif");

  const got = await handlers["motion:get"]();
  assert.equal(got.idle.mime, "image/gif");
  assert.ok(got.idle.data instanceof Uint8Array);

  assert.equal((await handlers["motion:clear"]({}, "idle")).ok, true);
  assert.deepEqual(m.info(), {});
});

test("refuses what it should", async () => {
  const { handlers } = setup();
  assert.equal((await handlers["motion:set"]({}, "idle", webp(false))).error, "still");
  assert.equal((await handlers["motion:set"]({}, "idle", Buffer.from("hello there, not a picture"))).error, "bad-image");
  assert.equal((await handlers["motion:set"]({}, "../../evil", webp(true))).error, "bad-slot");
  assert.equal((await handlers["motion:set"]({}, "idle", new Uint8Array(0))).error, "empty");
  const big = Buffer.concat([webp(true), Buffer.alloc(Motion.MAX_CLIP)]);
  assert.equal((await handlers["motion:set"]({}, "idle", big)).error, "too-big");
});

test("a character pack carries the moving pictures, and putting one on swaps them", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "packs-motion-"));
  const ipc = { handle: () => {} };
  const motion = Motion({ app: { getPath: () => dir }, fs, path, ipcMain: ipc });
  let s = { name: "Pudar", personality: "Witty.", uiLang: "en", poses: { idle: "data:image/png;base64," + PNG.toString("base64") } };
  const packs = Packs({
    app: { getPath: () => dir }, fs, path, dialog: {}, ipcMain: ipc,
    getStore: () => s, patchStore: (p) => { s = { ...s, ...p }; return s; },
    motion,
  });

  motion.put("idle", webp(true));
  motion.put("walk", gif(3));
  const file = path.join(dir, "pudar.pawpack");
  assert.equal(packs.exportTo(file).ok, true);
  const names = zip.read(fs.readFileSync(file)).map((e) => e.name).sort();
  assert.deepEqual(names, ["motion/idle.webp", "motion/walk.gif", "pack.json", "poses/idle.png"]);
  const manifest = JSON.parse(zip.read(fs.readFileSync(file)).find((e) => e.name === "pack.json").data.toString());
  assert.deepEqual(manifest.motion, { idle: "motion/idle.webp", walk: "motion/walk.gif" });

  // a second character with no moving pictures, and one that claims a still picture moves
  const other = path.join(dir, "other.pawpack");
  fs.writeFileSync(other, zip.write([
    { name: "pack.json", data: JSON.stringify({ name: "Oyen", poses: { idle: "i.png" }, motion: { talk: "t.png", sleep: "nope.webp" } }) },
    { name: "i.png", data: PNG }, { name: "t.png", data: PNG }, { name: "nope.webp", data: webp(true) },
  ]));
  assert.equal(packs.importFile(other).ok, true);
  assert.equal(packs.apply("oyen").ok, true);
  assert.deepEqual(Object.keys(motion.info()), ["sleep"], "only the one that really moves comes along");

  // the character from before is kept, moving pictures and all, and comes back
  assert.equal(packs.apply(packs.PREVIOUS).ok, true);
  assert.deepEqual(Object.keys(motion.info()).sort(), ["idle", "walk"]);
  assert.equal(s.name, "Pudar");
  assert.equal(packs.list().find((p) => p.id === "oyen").moving, 1);
});

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const zip = require("../zip.js");
const Packs = require("../packs.js");

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40)]);

function setup(store = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "packs-"));
  const handlers = {};
  let s = { name: "Biscuit", personality: "Warm.", poses: {}, uiLang: "id", ...store };
  const p = Packs({
    app: { getPath: () => dir }, fs, path, dialog: {},
    ipcMain: { handle: (c, f) => (handlers[c] = f) },
    getStore: () => s,
    patchStore: (patch) => { s = { ...s, ...patch }; return s; },
  });
  const pack = (manifest, extra = []) => {
    const f = path.join(dir, "in.pawpack");
    fs.writeFileSync(f, zip.write([{ name: "pack.json", data: JSON.stringify(manifest) }, ...extra]));
    return f;
  };
  return { dir, p, pack, store: () => s, handlers };
}

const OYEN = {
  format: "pawpack/1", id: "kucing-oren", name: "Oyen", author: "Rina", license: "CC BY 4.0",
  personality: "Cuek tapi sayang.", avoid: ["politik", "mantan"],
  voice: { openaiVoice: "coral", ttsStyle: "santai", apiKey: "should never be read" },
  poses: { idle: "idle.png", walk: ["w1.png", "w2.jpg"], talk: "talk.png" },
};
const OYEN_FILES = [{ name: "idle.png", data: PNG }, { name: "w1.png", data: PNG }, { name: "w2.jpg", data: JPG }, { name: "talk.png", data: PNG }];

test("install, list and put on a pack — and switch back", () => {
  const { p, pack, store } = setup({ poses: { idle: "data:image/png;base64," + PNG.toString("base64") } });
  const r = p.importFile(pack(OYEN, OYEN_FILES));
  assert.equal(r.ok, true, r.detail);
  assert.deepEqual(r.pack, { id: "kucing-oren", name: "Oyen", author: "Rina", license: "CC BY 4.0" });

  const list = p.list();
  assert.equal(list.length, 1);
  assert.equal(list[0].name, "Oyen");
  assert.match(list[0].preview, /^data:image\/png;base64,/);

  assert.deepEqual(p.apply("kucing-oren"), { ok: true, name: "Oyen" });
  const s = store();
  assert.equal(s.name, "Oyen");
  assert.equal(s.personality, "Cuek tapi sayang.");
  assert.equal(s.packId, "kucing-oren");
  assert.equal(s.avoidTopics, "politik\nmantan");
  assert.equal(s.openaiVoice, "coral");
  assert.equal(s.apiKey, undefined, "only the known voice settings come along");
  assert.equal(s.poses.walk.length, 2);
  assert.match(s.poses.walk[1], /^data:image\/jpeg;base64,/);
  assert.equal(s.poses.sad, null);

  // the one before is kept, and can come back
  assert.ok(p.list().some((x) => x.previous));
  assert.deepEqual(p.apply(p.PREVIOUS), { ok: true, name: "Biscuit" });
  assert.equal(store().name, "Biscuit");
  assert.equal(store().packId, "");
  assert.equal(store().personality, "Warm.");
});

test("a zipped folder works too", () => {
  const { p, pack } = setup();
  const f = pack({ name: "x" }, []);   // replaced below
  fs.writeFileSync(f, zip.write([
    { name: "oyen/pack.json", data: JSON.stringify(OYEN) },
    ...OYEN_FILES.map((e) => ({ name: "oyen/" + e.name, data: e.data })),
  ]));
  assert.equal(p.importFile(f).ok, true);
});

test("bad packs are refused with a reason", () => {
  const { p, pack } = setup();
  const bad = (m, files, code) => {
    const r = p.importFile(pack(m, files));
    assert.equal(r.error, code, JSON.stringify(r));
  };
  bad({ ...OYEN }, [], "missing-image");
  bad({ ...OYEN, poses: { idle: "idle.png" } }, [{ name: "idle.png", data: Buffer.from("<script>alert(1)</script> not a picture") }], "bad-image");
  bad({ ...OYEN, poses: { idle: "../idle.png" } }, OYEN_FILES, "bad-image");
  bad({ ...OYEN, poses: { talk: "talk.png" } }, OYEN_FILES, "no-idle");
  bad({ ...OYEN, format: "pawpack/9" }, OYEN_FILES, "bad-format");
  bad({ ...OYEN, name: "" }, OYEN_FILES, "bad-manifest");
  // the folder that keeps the previous character cannot be overwritten by a pack
  assert.equal(p.importFile(pack({ ...OYEN, id: "_sebelumnya" }, OYEN_FILES)).pack.id, "sebelumnya");
  const f = path.join(path.dirname(pack(OYEN, OYEN_FILES)), "junk.pawpack");
  fs.writeFileSync(f, "this is not a zip file, just some text pretending to be one");
  assert.equal(p.importFile(f).error, "not-zip");
});

test("long text is cut, odd characters dropped", () => {
  const { manifest } = Packs.validate({
    name: "N".repeat(100), personality: "p".repeat(5000), description: "a\u0000b", avoid: Array(30).fill("x"),
    poses: { idle: "i.png" },
  }, new Map([["i.png", PNG]]));
  assert.equal(manifest.name.length, 40);
  assert.equal(manifest.personality.length, 2000);
  assert.equal(manifest.description, "ab");
  assert.equal(manifest.avoid.length, 12);
  assert.equal(manifest.id, "n".repeat(40));
  assert.equal(Packs.slug("Kucing Orén!"), "kucing-oren");
});

test("the character in Settings saves as a pack that installs elsewhere", () => {
  const a = setup({
    name: "Mochi", personality: "Lembut.", avoidTopics: "politik",
    poses: { idle: "data:image/png;base64," + PNG.toString("base64"), walk: ["data:image/png;base64," + PNG.toString("base64")] },
  });
  const file = path.join(a.dir, "mochi.pawpack");
  assert.equal(a.p.exportTo(file, {}).ok, true);
  const names = zip.read(fs.readFileSync(file)).map((e) => e.name).sort();
  assert.deepEqual(names, ["pack.json", "poses/idle.png", "poses/walk-1.png"]);
  const mf = JSON.parse(zip.read(fs.readFileSync(file)).find((e) => e.name === "pack.json").data);
  assert.equal(mf.author, "", "nothing personal is filled in");

  const b = setup();
  assert.equal(b.p.importFile(file).ok, true);
  assert.equal(b.p.apply("mochi").ok, true);
  assert.equal(b.store().name, "Mochi");
  assert.equal(b.store().avoidTopics, "politik");

  const empty = setup({ poses: {} });
  assert.equal(empty.p.exportTo(path.join(empty.dir, "x.pawpack")).error, "no-idle");
});

test("ids from outside cannot reach other folders", () => {
  const { p } = setup();
  assert.equal(p.remove("../../Windows").error, "remove");
  assert.equal(p.apply("..").error, "bad-id");
});

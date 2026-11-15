const { test } = require("node:test");
const assert = require("node:assert/strict");
const zlib = require("node:zlib");
const zip = require("../zip.js");

test("what is written can be read back, checksums and all", () => {
  const files = [
    { name: "pack.json", data: JSON.stringify({ name: "Oyen" }) },
    { name: "poses/idle.png", data: Buffer.alloc(6000, 7) },
    { name: "catatan ünï.txt", data: "halo" },
  ];
  const back = zip.read(zip.write(files));
  assert.deepEqual(back.map((e) => e.name), files.map((f) => f.name));
  assert.equal(back[1].data.length, 6000);
  assert.equal(back[0].data.toString(), "{\"name\":\"Oyen\"}");
  assert.equal(zip.crc32(Buffer.from("123456789")), 0xcbf43926);
});

/** A zip by hand, for the shapes the writer never makes. */
function rawZip(name, data, { method = 8, flags = 0x800, size } = {}) {
  const body = method === 8 ? zlib.deflateRawSync(data) : data;
  const n = Buffer.from(name);
  const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(flags, 6); local.writeUInt16LE(method, 8);
  local.writeUInt32LE(zip.crc32(data), 14); local.writeUInt32LE(body.length, 18); local.writeUInt32LE(size ?? data.length, 22); local.writeUInt16LE(n.length, 26);
  const cen = Buffer.alloc(46); cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(flags, 8); cen.writeUInt16LE(method, 10);
  cen.writeUInt32LE(zip.crc32(data), 16); cen.writeUInt32LE(body.length, 20); cen.writeUInt32LE(size ?? data.length, 24); cen.writeUInt16LE(n.length, 28);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10);
  end.writeUInt32LE(46 + n.length, 12); end.writeUInt32LE(30 + n.length + body.length, 16);
  return Buffer.concat([local, n, body, cen, n, end]);
}

test("paths that climb out of the folder are refused", () => {
  for (const bad of ["../evil.js", "a/../../evil.js", "/etc/passwd", "C:/Windows/x.dll", "..\\evil.js", "a/./b"]) {
    assert.throws(() => zip.read(rawZip(bad, Buffer.from("x"))), (e) => e.code === "bad-name", bad);
  }
});

test("encrypted, oversized, lying and broken entries are refused", () => {
  assert.throws(() => zip.read(rawZip("a.txt", Buffer.from("x"), { flags: 0x801 })), (e) => e.code === "unsupported");
  assert.throws(() => zip.read(rawZip("a.txt", Buffer.from("x"), { method: 12 })), (e) => e.code === "unsupported");
  assert.throws(() => zip.read(rawZip("big.bin", Buffer.alloc(2000)), { maxEntryBytes: 1000 }), (e) => e.code === "too-big");
  // claims 10 bytes, inflates to 100 000: a zip bomb in miniature
  assert.throws(() => zip.read(rawZip("bomb.bin", Buffer.alloc(100000), { size: 10 })), (e) => e.code === "corrupt");
  const good = rawZip("a.txt", Buffer.from("hello"), { method: 0 });
  const flipped = Buffer.from(good); flipped[30 + 5] ^= 0xff;            // one byte of the content changed
  assert.throws(() => zip.read(flipped), (e) => e.code === "corrupt");
  assert.throws(() => zip.read(Buffer.from("not a zip at all, honestly, not at all")), (e) => e.code === "not-zip");
});

test("too many files is refused before anything is unpacked", () => {
  const many = Array.from({ length: 70 }, (_, i) => ({ name: `f${i}.txt`, data: "x" }));
  assert.throws(() => zip.read(zip.write(many), { maxEntries: 64 }), (e) => e.code === "too-many");
});

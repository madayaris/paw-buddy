/* ------------------------------------------------------------------ *
 *  zip.js — just enough of the zip format for character packs.
 *
 *  read(buffer, limits)  -> [{ name, data }]   files only, folders skipped
 *  write([{ name, data }]) -> Buffer
 *
 *  Built on Node's own zlib, so nothing extra is installed. Reading is
 *  strict, because a pack can come from anyone: no encrypted entries,
 *  no zip64, no paths that climb out of the folder, a cap on the number
 *  and size of files, and every file's checksum is checked.
 * ------------------------------------------------------------------ */

const zlib = require("zlib");

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_END = 0x06054b50;

const DEFAULT_LIMITS = { maxEntries: 64, maxEntryBytes: 10 * 1024 * 1024, maxTotalBytes: 60 * 1024 * 1024 };

/* ------------------------------- crc-32 ------------------------------- */

const TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/* -------------------------------- names -------------------------------- */

/** A safe relative path inside the pack, or null. */
function cleanName(raw) {
  const name = String(raw).replace(/\\/g, "/");
  if (!name || name.length > 200) return null;
  if (name.startsWith("/") || /^[a-z]:/i.test(name)) return null;
  if (/[\x00-\x1f<>:"|?*]/.test(name)) return null;
  const parts = name.split("/");
  if (parts.some((p) => p === ".." || p === ".")) return null;
  return name;
}

class ZipError extends Error {
  constructor(code, detail) { super(detail || code); this.code = code; }
}

/* ------------------------------- reading ------------------------------- */

function read(buf, limits = {}) {
  const L = { ...DEFAULT_LIMITS, ...limits };
  if (!Buffer.isBuffer(buf) || buf.length < 22) throw new ZipError("not-zip", "too short to be a zip file");

  // the end record sits in the last 22 bytes plus up to 64 KB of comment
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--) {
    if (buf.readUInt32LE(i) === SIG_END) { end = i; break; }
  }
  if (end < 0) throw new ZipError("not-zip", "no zip directory found");

  const disk = buf.readUInt16LE(end + 4);
  const cdDisk = buf.readUInt16LE(end + 6);
  const count = buf.readUInt16LE(end + 10);
  const cdSize = buf.readUInt32LE(end + 12);
  const cdOffset = buf.readUInt32LE(end + 16);
  if (disk !== 0 || cdDisk !== 0) throw new ZipError("unsupported", "split zip files are not supported");
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) throw new ZipError("unsupported", "zip64 is not supported");
  if (count > L.maxEntries) throw new ZipError("too-many", `${count} files; at most ${L.maxEntries}`);
  if (cdOffset + cdSize > end) throw new ZipError("corrupt", "the zip directory points past the end");

  const out = [];
  const seen = new Set();
  let total = 0;
  let p = cdOffset;
  for (let i = 0; i < count; i++) {
    if (p + 46 > end || buf.readUInt32LE(p) !== SIG_CENTRAL) throw new ZipError("corrupt", "broken zip directory");
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const compSize = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const rawName = buf.toString(flags & 0x800 ? "utf8" : "latin1", p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extraLen + commentLen;

    if (rawName.endsWith("/")) continue;                     // a folder
    if (flags & 0x1) throw new ZipError("unsupported", "encrypted zip files are not supported");
    if (method !== 0 && method !== 8) throw new ZipError("unsupported", `compression method ${method} is not supported`);
    const name = cleanName(rawName);
    if (!name) throw new ZipError("bad-name", `unsafe file name: ${rawName.slice(0, 80)}`);
    if (seen.has(name.toLowerCase())) throw new ZipError("bad-name", `${name} appears twice`);
    seen.add(name.toLowerCase());
    if (size > L.maxEntryBytes) throw new ZipError("too-big", `${name} is ${size} bytes; at most ${L.maxEntryBytes}`);
    total += size;
    if (total > L.maxTotalBytes) throw new ZipError("too-big", "the files add up to too much");

    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== SIG_LOCAL) throw new ZipError("corrupt", `${name}: broken entry`);
    const start = localOffset + 30 + buf.readUInt16LE(localOffset + 26) + buf.readUInt16LE(localOffset + 28);
    if (start + compSize > buf.length) throw new ZipError("corrupt", `${name}: cut short`);
    const raw = buf.subarray(start, start + compSize);

    let data;
    try {
      data = method === 0 ? Buffer.from(raw) : zlib.inflateRawSync(raw, { maxOutputLength: Math.max(1, size) });
    } catch (e) {
      throw new ZipError("corrupt", `${name}: ${e.code === "ERR_BUFFER_TOO_LARGE" ? "bigger than it claims" : "could not be unpacked"}`);
    }
    if (data.length !== size) throw new ZipError("corrupt", `${name}: wrong size`);
    if (crc32(data) !== crc) throw new ZipError("corrupt", `${name}: checksum does not match`);
    out.push({ name, data });
  }
  return out;
}

/* ------------------------------- writing ------------------------------- */

function dosTime(d) {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
  const date = ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time, date };
}

function write(entries, when = new Date()) {
  const { time, date } = dosTime(when);
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const e of entries) {
    const name = cleanName(e.name);
    if (!name) throw new ZipError("bad-name", `unsafe file name: ${e.name}`);
    const data = Buffer.isBuffer(e.data) ? e.data : Buffer.from(String(e.data), "utf8");
    const deflated = zlib.deflateRawSync(data, { level: 9 });
    const store = deflated.length >= data.length;            // images are often smaller left as they are
    const body = store ? data : deflated;
    const nameBuf = Buffer.from(name, "utf8");
    const crc = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(SIG_LOCAL, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x800, 6);                           // names are UTF-8
    local.writeUInt16LE(store ? 0 : 8, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(SIG_CENTRAL, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x800, 8);
    central.writeUInt16LE(store ? 0 : 8, 10);
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(date, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);

    locals.push(local, nameBuf, body);
    centrals.push(central, nameBuf);
    offset += local.length + nameBuf.length + body.length;
  }
  const cd = Buffer.concat(centrals);
  const endRec = Buffer.alloc(22);
  endRec.writeUInt32LE(SIG_END, 0);
  endRec.writeUInt16LE(entries.length, 8);
  endRec.writeUInt16LE(entries.length, 10);
  endRec.writeUInt32LE(cd.length, 12);
  endRec.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, endRec]);
}

module.exports = { read, write, crc32, cleanName, ZipError, DEFAULT_LIMITS };

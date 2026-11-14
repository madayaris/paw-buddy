const { test } = require("node:test");
const assert = require("node:assert/strict");
const When = require("../renderer/when.js");

// Saturday 14 November 2026, 12:07 local time
const NOW = new Date(2026, 10, 14, 12, 7).getTime();
const at = (y, mo, d, h, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime();
const parse = (s) => When.parse(s, { now: NOW, name: "Biscuit" });

test("Indonesian reminders with a clock time", () => {
  assert.deepEqual(parse("ingatkan aku jam 3 sore rapat"), { at: at(2026, 11, 14, 15), text: "rapat", repeat: null, command: false });
  assert.equal(parse("ingatkan aku jam 3 rapat").at, at(2026, 11, 14, 15), "a bare 3 after noon is the afternoon");
  assert.equal(parse("ingatkan aku jam 11 tidur").at, at(2026, 11, 14, 23));
  assert.equal(parse("ingatkan aku jam 8 pagi").at, at(2026, 11, 15, 8), "a morning already gone is tomorrow");
  assert.equal(parse("ingatkan aku pukul 16.30 jemput adik").at, at(2026, 11, 14, 16, 30));
  assert.equal(parse("Biscuit, ingatkan aku besok pagi bayar listrik").at, at(2026, 11, 15, 8));
  assert.equal(parse("ingatkan aku besok jam 3 rapat").at, at(2026, 11, 15, 15));
  assert.equal(parse("ingatkan aku besok jam 3 pagi").at, at(2026, 11, 15, 3));
  assert.equal(parse("ingatkan aku lusa jam 7.30 pagi lari").at, at(2026, 11, 16, 7, 30));
  assert.equal(parse("ingatkan aku senin jam 10 meeting klien").at, at(2026, 11, 16, 10));
  assert.equal(parse("ingatkan aku nanti malam telpon ibu").at, at(2026, 11, 14, 20));
  assert.equal(parse("ingatkan aku besok").at, at(2026, 11, 15, 9), "a day alone means nine in the morning");
});

test("relative times", () => {
  assert.equal(parse("ingetin gue 30 menit lagi angkat jemuran").at, NOW + 30 * 60000);
  assert.equal(parse("ingetin gue 30 menit lagi angkat jemuran").text, "angkat jemuran");
  assert.equal(parse("ingatkan aku dalam setengah jam cek oven").at, NOW + 30 * 60000);
  assert.equal(parse("ingatkan aku sejam lagi").at, NOW + 60 * 60000);
  assert.equal(parse("remind me in 2 hours to stretch").at, NOW + 2 * 3600000);
  assert.equal(parse("remind me in 2 hours to stretch").text, "stretch");
  assert.equal(parse("/ingat 10m minum air").at, NOW + 10 * 60000);
  assert.equal(parse("/ingat 10m minum air").text, "minum air");
  assert.equal(parse("/remind 2h stand up").at, NOW + 2 * 3600000);
});

test("English reminders", () => {
  assert.equal(parse("remind me tomorrow at 9am to call Rina").at, at(2026, 11, 15, 9));
  assert.equal(parse("remind me tomorrow at 9am to call Rina").text, "call Rina");
  assert.equal(parse("can you remind me at 5pm to call mom").at, at(2026, 11, 14, 17));
  assert.equal(parse("set a reminder for friday 3pm dentist").at, at(2026, 11, 20, 15));
});

test("every day", () => {
  const r = parse("tolong ingatkan saya setiap hari jam 21.00 minum obat");
  assert.deepEqual(r, { at: at(2026, 11, 14, 21), text: "minum obat", repeat: "daily", command: false });
  assert.equal(parse("remind me at 5pm daily to walk").repeat, "daily");
  assert.equal(When.nextDaily(at(2026, 11, 10, 8), NOW), at(2026, 11, 15, 8));
});

test("what is not a reminder, or has no time", () => {
  assert.equal(parse("apa kabar"), null);
  assert.equal(parse("aku lupa jam berapa rapatnya"), null);
  assert.deepEqual(parse("ingatkan aku beli susu"), { error: "no-time", text: "beli susu", command: false });
  assert.deepEqual(parse("/ingat"), { list: true });
  assert.deepEqual(parse("/ingat daftar"), { list: true });
  assert.equal(parse("/ingat beli susu").error, "no-time");
  assert.equal(parse("/ingat beli susu").command, true);
});

test("focus sessions", () => {
  assert.deepEqual(When.parseFocus("/fokus 25"), { start: true, minutes: 25, label: "" });
  assert.deepEqual(When.parseFocus("/fokus"), { start: true, minutes: 25, label: "" });
  assert.deepEqual(When.parseFocus("fokus 50 menit nulis laporan"), { start: true, minutes: 50, label: "nulis laporan" });
  assert.deepEqual(When.parseFocus("yuk fokus 30 menit"), { start: true, minutes: 30, label: "" });
  assert.deepEqual(When.parseFocus("focus 45 min on emails"), { start: true, minutes: 45, label: "emails" });
  assert.deepEqual(When.parseFocus("/pomodoro 999"), { start: true, minutes: 240, label: "" });
  assert.deepEqual(When.parseFocus("/fokus stop"), { stop: true });
  assert.deepEqual(When.parseFocus("berhenti fokus"), { stop: true });
  assert.equal(When.parseFocus("fokus dong"), null);
  assert.equal(When.parseFocus("aku susah fokus"), null);
});

test("tags the AI writes", () => {
  const txt = "<mood>happy</mood>Siap! <remind at=\"2026-11-15T09:00\" repeat=\"daily\">minum obat</remind> " +
              "<remind in=\"20\">angkat jemuran</remind><focus minutes=\"30\"/>";
  const r = When.fromTags(txt, NOW);
  assert.deepEqual(r.remind, [
    { at: at(2026, 11, 15, 9), text: "minum obat", repeat: "daily" },
    { at: NOW + 20 * 60000, text: "angkat jemuran", repeat: null },
  ]);
  assert.deepEqual(r.focus, { start: true, minutes: 30, label: "" });
  assert.deepEqual(When.fromTags("ok <focus stop/>").focus, { stop: true });
  assert.deepEqual(When.fromTags("<remind at=\"soon\">x</remind>").remind, [], "no usable time: ignored");
});

test("telling a time back", () => {
  assert.equal(When.describe(at(2026, 11, 14, 15), "en", NOW), "today 15:00");
  assert.match(When.describe(at(2026, 11, 15, 9), "id", NOW), /^besok 09[.:]00$/);
  assert.match(When.describe(at(2026, 11, 17, 9), "en", NOW), /Tue.*17.*Nov.*09:00/);
});

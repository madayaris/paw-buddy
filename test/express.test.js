const { test } = require("node:test");
const assert = require("node:assert/strict");
const Express = require("../renderer/express.js");

test("private tags never show", () => {
  const t = "<mood>happy</mood>Siap, besok jam 9. <remind at=\"2026-11-15T09:00\">minum obat</remind>Semangat! <focus minutes=\"25\"/>";
  assert.equal(Express.stripTags(t), "Siap, besok jam 9. Semangat!");
  assert.equal(Express.stripTags("Done <focus stop/>"), "Done");
  assert.equal(Express.stripTags("<draw>a cat</draw>Here"), "Here");
});

test("half-written tags are held back while streaming", () => {
  assert.equal(Express.stripTags("Siap <remind at=\"2026-11", true), "Siap ");
  assert.equal(Express.stripTags("Siap <remind at=\"x\">minum", true), "Siap ");
  assert.equal(Express.stripTags("Ok <focus min", true), "Ok ");
  assert.equal(Express.stripTags("Ok <foc", true), "Ok ");
  assert.equal(Express.stripTags("<mood>hap", true), "");
});

test("the mood tag is read", () => {
  assert.equal(Express.parseMood("<mood>happy</mood>hi"), "happy");
});

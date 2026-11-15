/* Everything the app shows in English has a Bahasa Indonesia version. */

const { test } = require("node:test");
const assert = require("node:assert/strict");
const I18N = require("../renderer/i18n.js");
const S = require("./support/strings.js");

const PAGES = ["renderer/pet.html", "renderer/settings.html", "renderer/workshop.html"];
const SCRIPTS = ["renderer/pet.js", "renderer/settings.js", "renderer/workshop.js", "renderer/voice.js",
  "main.js", "daily.js", "packs.js"];

function missing(list) {
  return [...new Set(list)].filter((s) => !S.same(s) && !I18N.has(s));
}

test("every label, button and hint in the pages", () => {
  const out = PAGES.flatMap((f) => missing(S.fromHtml(f)).map((s) => `${f}: ${s}`));
  assert.deepEqual(out, [], "no Indonesian for:\n" + out.join("\n"));
});

test("every fixed line the scripts show or say", () => {
  const out = SCRIPTS.flatMap((f) => missing(S.fromJs(f)).map((s) => `${f}: ${s}`));
  assert.deepEqual(out, [], "no Indonesian for:\n" + out.join("\n"));
});

test("placeholders survive translation", () => {
  I18N.setLang("id");
  try {
    const keys = [...S.fromJs("renderer/pet.js"), ...S.fromJs("renderer/settings.js"), ...S.fromJs("main.js")].filter((k) => I18N.has(k));
    const bad = keys.filter((k) => {
      const want = (k.match(/\{\w+\}/g) || []).sort().join();
      const got = (I18N.t(k).match(/\{\w+\}/g) || []).sort().join();
      return want !== got;
    });
    assert.deepEqual(bad, [], "placeholders differ in:\n" + bad.join("\n"));
  } finally {
    I18N.setLang("en");
  }
});

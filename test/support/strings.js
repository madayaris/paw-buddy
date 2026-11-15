/* Finds every piece of English the app shows: text and hints in the pages, and
   the fixed strings the scripts pass to tr(), say() and note(). Used by i18n.test.js. */

const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..", "..");
const VOID = new Set(["input", "br", "img", "meta", "link", "hr", "source", "wbr"]);
const norm = (s) => String(s).replace(/\s+/g, " ").trim();
const decode = (s) => s.replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/&quot;/g, "\"").replace(/&#10;/g, "\n").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n));

/** Text nodes and placeholder / title / aria-label values, outside data-no-i18n. */
function fromHtml(file) {
  let html = fs.readFileSync(path.join(ROOT, file), "utf8")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<!doctype[^>]*>/i, "")
    .replace(/<(script|style|textarea)\b[^>]*>[\s\S]*?<\/\1>/gi, (m, tag) => {
      // a textarea's placeholder still counts; its content does not
      const open = m.match(/^<textarea\b[^>]*>/i);
      return open ? open[0] + "</textarea>" : "";
    });
  const out = [];
  const stack = [];
  const re = /<\/?([a-zA-Z0-9]+)([^>]*)>|([^<]+)/g;
  let m;
  while ((m = re.exec(html))) {
    if (m[3] !== undefined) {
      if (stack.some((x) => x.skip)) continue;
      const t = norm(decode(m[3]));
      if (t) out.push(t);
      continue;
    }
    const tag = m[1].toLowerCase();
    const closing = m[0].startsWith("</");
    if (closing) {
      while (stack.length && stack.pop().tag !== tag) {}
      continue;
    }
    const attrs = m[2];
    const skip = /\bdata-no-i18n\b/.test(attrs);
    if (!skip && !stack.some((x) => x.skip)) {
      for (const a of ["placeholder", "title", "aria-label"]) {
        const v = new RegExp(`\\b${a}="([^"]*)"`).exec(attrs);
        if (v && norm(decode(v[1]))) out.push(norm(decode(v[1])));
      }
    }
    if (!VOID.has(tag) && !attrs.trim().endsWith("/")) stack.push({ tag, skip });
  }
  return out;
}

/** Fixed strings handed to tr(), say(), note() and friends. */
function fromJs(file) {
  // "first half " +\n "second half": one string, as it is at run time
  const src = fs.readFileSync(path.join(ROOT, file), "utf8").replace(/"\s*\+\s*\n\s*"/g, "");
  const out = [];
  const lit = `"((?:[^"\\\\\\n]|\\\\.)*)"`;
  const pats = [
    new RegExp(`\\btr\\(\\s*${lit}`, "g"),
    new RegExp(`\\btr\\([^()"\\n]*?\\?\\s*${lit}\\s*:\\s*${lit}`, "g"),
    new RegExp(`\\bsay\\(\\s*${lit}`, "g"),
    new RegExp(`\\bnote\\(\\s*"[^"]+"\\s*,\\s*${lit}`, "g"),
    new RegExp(`\\bnote\\(\\s*"[^"]+"\\s*,[^()"\\n]*?\\?\\s*${lit}\\s*:\\s*${lit}`, "g"),
    new RegExp(`\\bspeakThen\\(\\s*${lit}`, "g"),
  ];
  for (const re of pats) {
    let m;
    while ((m = re.exec(src))) for (const g of m.slice(1)) if (g !== undefined) out.push(norm(JSON.parse(`"${g}"`)));
  }
  return out;
}

/* Names, numbers, examples and technical strings that read the same in both languages. */
const SAME = [
  /^[\s\d.,:;×x%+\-–—…·•|/\\()[\]{}?!*#@"'“”‘’→←↑↓↺✕✦♥♪●＋⏰↻]*$/,   // symbols and numbers only
  /^(https?:\/\/|[A-Z]:\\|sk-|af_heart|kokoro|Systran\/|gpt-|whisper-1|id_ID|eleven_|CommandOrControl)/,
  /^(OpenAI|ElevenLabs|Anthropic|ComfyUI|Ollama|LM Studio|Piper|piper\.exe|Desk Pet|Biscuit|Claude|SDXL|FLUX|WAN 2\.2|Juggernaut XL|Kokoro-FastAPI|Speaches)$/i,
  /^id$/, /^\{[a-z]+\}$/i,
  // language names, examples, model and file names, and words Indonesian borrows as they are
  /^(English|Bahasa Indonesia|Adam, Boss, Kak…|px|z|Zzz\.|Model|Sampler|Scheduler|Guidance —|Windows|Cloud — OpenAI)$/,
  /^(console\.anthropic\.com|Sonnet 5\.5|150k|models\/checkpoints|\/video|SDXL \/ SD|FLUX \/ Krea 2|you\/desk-pet)$/,
  /^llama3\.2 \/ qwen2\.5/,
];
const same = (s) => SAME.some((re) => re.test(s));

module.exports = { fromHtml, fromJs, same, ROOT };

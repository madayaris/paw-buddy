/* ------------------------------------------------------------------ *
 *  Express — how the pet feels, and how a reply becomes speech.
 *
 *  Pure helpers with no DOM and no IPC, so they can be tested in Node.
 *  In the pet window they are available as window.Express.
 *
 *  Moods   The model starts each reply with <mood>happy</mood>. The tag
 *          drives the animation and the tone of voice, and is never shown.
 *          Local models that ignore the instruction get a best guess.
 *
 *  Speech  SpeechChunker cuts a reply that is still streaming into
 *          sentences, so the voice can start on the first one while the
 *          rest is being written.
 * ------------------------------------------------------------------ */

(function (root) {
  const MOODS = ["happy", "excited", "love", "laugh", "sad", "surprised", "curious", "proud", "annoyed", "sleepy", "calm"];

  const ALIAS = {
    joy: "happy", glad: "happy", cheerful: "happy", playful: "happy", warm: "happy", senang: "happy",
    hype: "excited", thrilled: "excited", eager: "excited",
    affection: "love", loving: "love", sweet: "love", caring: "love",
    amused: "laugh", funny: "laugh", lol: "laugh",
    sorry: "sad", worried: "sad", gloomy: "sad", sedih: "sad", nervous: "sad",
    shocked: "surprised", amazed: "surprised", wow: "surprised", kaget: "surprised",
    thinking: "curious", thoughtful: "curious", confused: "curious", wondering: "curious",
    smug: "proud", confident: "proud",
    angry: "annoyed", grumpy: "annoyed", sassy: "annoyed", irritated: "annoyed",
    tired: "sleepy", bored: "sleepy",
    neutral: "calm", focused: "calm", serious: "calm", relaxed: "calm",
  };

  function normMood(word) {
    const w = String(word || "").trim().toLowerCase();
    if (MOODS.includes(w)) return w;
    return ALIAS[w] || null;
  }

  /* Local models often write the feeling as its own tag — <happy> … </happy>,
     or just <happy> up front — instead of <mood>happy</mood>. */
  const BARE_TAG = /<\/?\s*([a-z]{2,12})\s*\/?>/gi;
  const isMoodWord = (w) => !!normMood(w);

  /** The first finished <mood> tag in a reply (or a bare <happy> tag), or null. */
  function parseMood(text) {
    const t = String(text || "");
    const m = /<mood>\s*([a-z\- ]{2,20}?)\s*<\/mood>/i.exec(t);
    if (m) return normMood(m[1]);
    const b = /^\s*<\s*([a-z]{2,12})\s*\/?>/i.exec(t);
    return b ? normMood(b[1]) : null;
  }

  /** Remove the pet's private tags (<mood>, <draw>, <clip>, <remind>, <focus>). live=true while the reply is still streaming:
      then half-written tags at the end are held back too. */
  function stripTags(text, live = false) {
    let t = String(text || "");
    // still streaming "<mood>hap…": hold it back, or the bubble flashes the mood word
    if (live) t = t.replace(/<mood>(?:(?!<\/mood>)[\s\S])*$/i, "");
    t = t
      .replace(/<mood>[\s\S]*?<\/mood>/gi, "")
      .replace(/<draw>[\s\S]*?<\/draw>/gi, "")
      .replace(/<clip>[\s\S]*?<\/clip>/gi, "")
      .replace(/<remind\b[^>]*\/>/gi, "")
      .replace(/<remind\b[^>]*>[\s\S]*?<\/remind>/gi, "")
      .replace(/<\/?focus\b[^>]*>/gi, "")
      .replace(/<\/?\s*mood\s*>/gi, "")
      .replace(BARE_TAG, (tag, w) => (isMoodWord(w) ? "" : tag));
    if (live) {
      t = t.replace(/<mood>[\s\S]*$/i, "")
           .replace(/<draw>[\s\S]*$/i, "")
           .replace(/<clip>[\s\S]*$/i, "")
           .replace(/<remind\b[\s\S]*$/i, "")
           .replace(/<focus\b[^>]*$/i, "")
           .replace(/<\/?[a-z]{0,12}$/i, "");
      return t.replace(/^\s+/, "");
    }
    return t.trim();
  }

  /** For replies without a tag (local models): a cautious guess, or null. */
  function guessMood(text) {
    const t = String(text || "");
    if (/(\b(ha){2,}|\b(he){2,}h?\b|\bwk(wk)+|\blol\b|\blmao\b|ngakak|😂|🤣)/i.test(t)) return "laugh";
    if (/(\bsayangnya\b|\bunfortunately\b|\bsorry\b|\bmaaf\b|\bsedih\b|\bturut berduka\b|\bsad\b|😢|😞)/i.test(t)) return "sad";
    if (/(♥|❤|😍|🥰|\blove you\b|\bsayang\b|\bkangen\b|\bmiss you\b)/i.test(t)) return "love";
    if (/(\bwow\b|\bwhoa\b|\bwah\b|\bastaga\b|\bno way\b|\bseriously\?|\bserius\?|😮|😲)/i.test(t)) return "surprised";
    const bangs = (t.match(/!/g) || []).length;
    if (/(\byay\b|\bhore\b|\bmantap\b|\bkeren\b|\bawesome\b|\bcongrat|\bselamat\b|\bhebat\b|\bnice\b|\bgreat\b|🎉)/i.test(t)) {
      return bangs >= 2 ? "excited" : "happy";
    }
    if (bangs >= 3) return "excited";
    if (t.length < 160 && /\?\s*$/.test(t.trim())) return "curious";
    return null;
  }

  /** A rough check, used only to pick the language of a few spoken add-ons. */
  function looksIndonesian(text) {
    const hits = String(text || "").toLowerCase().match(/\b(yang|dan|ini|itu|aku|kamu|gue|lo|nya|dengan|untuk|tidak|nggak|gak|udah|sudah|bisa|aja|dong|kok|sih|ya)\b/g);
    return (hits || []).length >= 2;
  }

  /* ----------------------------- speech text ----------------------------- */

  /** Drop fenced code. A fence that is still open hides everything after it. */
  function withoutCode(text) {
    let t = String(text || "").replace(/```[\s\S]*?```/g, " ");
    const open = t.indexOf("```");
    if (open >= 0) t = t.slice(0, open);
    return t;
  }

  /** One piece of reply text as it should be said: no markdown, no links. */
  function cleanForSpeech(piece) {
    return String(piece || "")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/__([^_]+)__/g, "$1")
      .replace(/(^|\s)[*_]([^*_\n]+)[*_](?=\s|$|[.,!?])/g, "$1$2")
      .replace(/^\s{0,3}#{1,6}\s+/gm, "")
      .replace(/^\s*>\s?/gm, "")
      .replace(/^\s*[-*•]\s+/gm, "")
      .replace(/^\s*\d+[.)]\s+/gm, "")
      .replace(/\[([^\]]+)\]\((?:https?:\/\/)?[^)]+\)/g, "$1")
      .replace(/https?:\/\/\S+/g, "link")
      .replace(/[*_#|~]/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  const SAYABLE = /[\p{L}\p{N}]/u;

  /** Cuts streaming text into sentences that are ready to be spoken.
      push(fullTextSoFar) returns the new sentences; flush() returns the rest. */
  class SpeechChunker {
    constructor(opts = {}) {
      this.done = 0;               // characters of the speakable text already handed out
      this.sent = 0;               // characters already spoken, for the length cap
      this.count = 0;
      this.maxChars = opts.maxChars || 1200;
      this.capped = false;
      this.carry = "";             // a too-short sentence waiting for the next one
    }

    _emit(raw, out) {
      if (this.capped) return;
      const text = cleanForSpeech(this.carry + " " + raw);
      this.carry = "";
      if (!SAYABLE.test(text)) return;
      // after the first sentence, very short ones ride along with the next
      if (this.count > 0 && text.length < 24) { this.carry = text; return; }
      if (this.sent + text.length > this.maxChars) { this.capped = true; return; }
      this.sent += text.length;
      this.count++;
      out.push(text);
    }

    push(full) {
      const out = [];
      const speakable = withoutCode(full);
      let pending = speakable.slice(this.done);
      for (;;) {
        const cut = SpeechChunker.boundary(pending, this.count === 0 && !this.carry);
        if (cut < 0) break;
        this._emit(pending.slice(0, cut), out);
        this.done += cut;
        pending = pending.slice(cut);
      }
      return out;
    }

    flush(full) {
      const out = [];
      if (typeof full === "string") out.push(...this.push(full + "\n"));
      if (this.carry) {
        const text = this.carry;
        this.carry = "";
        if (!this.capped && this.sent + text.length <= this.maxChars) { this.sent += text.length; this.count++; out.push(text); }
      }
      return out;
    }

    /** Where the first complete sentence in s ends, or -1 if none is complete yet. */
    static boundary(s, first) {
      // a sentence ends with . ! ? … (and closing quotes) followed by whitespace, or at a line break
      const re = /([.!?…]+["'”’)\]]*)(\s)|(\n)/g;
      let m;
      while ((m = re.exec(s))) {
        const end = m.index + (m[3] ? 1 : m[1].length + 1);
        const before = s.slice(0, m.index + (m[1] ? m[1].length : 0)).trim();
        if (!before) continue;                                  // blank line or stray dot
        if (m[1] && /(^|\s)(e\.g|i\.e|dr|mr|mrs|ms|no|vs|dll|dsb|yth|tsb|jl|kec|kab)\.?$/i.test(before)) continue;
        if (m[1] && /\b\d+\.$/.test(before) && before.length < 4) continue;   // "1." starting a list line
        return end;
      }
      // nothing finished: break long runs at a comma so the voice is not left waiting
      const limit = first ? 70 : 200;
      if (s.length > limit) {
        const head = s.slice(0, limit + 40);
        const comma = Math.max(head.lastIndexOf(", "), head.lastIndexOf("; "), head.lastIndexOf(": "), head.lastIndexOf(" — "));
        if (comma > 25) return comma + 2;
        if (s.length > limit + 120) {
          const space = s.lastIndexOf(" ", limit + 40);
          if (space > 25) return space + 1;
        }
      }
      return -1;
    }
  }

  /* --------------------------- moods to motion --------------------------- */

  /** What each mood looks like. pose: which photo slots to try, in order.
      fx: the little particles. dur: seconds the motion lasts. */
  const LOOK = {
    happy:     { pose: ["happy", "excited"], fx: "sparkle", n: 3, dur: 2.2, tone: "cheerful and bright, with a smile in the voice" },
    excited:   { pose: ["excited", "happy"], fx: "sparkle", n: 5, dur: 2.4, tone: "excited and energetic, fast and bouncy" },
    love:      { pose: ["happy", "excited"], fx: "heart", n: 4, dur: 2.6, tone: "soft, warm and affectionate" },
    laugh:     { pose: ["happy", "excited"], fx: "note", n: 3, dur: 2.0, tone: "amused, laughing a little while speaking" },
    sad:       { pose: ["sad"], fx: "drop", n: 1, dur: 3.2, tone: "gentle, quiet and a little sad" },
    surprised: { pose: ["surprised", "excited"], fx: "bang", n: 1, dur: 1.6, tone: "surprised and wide-eyed" },
    curious:   { pose: ["think"], fx: "q", n: 1, dur: 2.0, tone: "curious and interested" },
    proud:     { pose: ["happy"], fx: "sparkle", n: 2, dur: 2.2, tone: "proud and a little smug" },
    annoyed:   { pose: ["surprised"], fx: "anger", n: 1, dur: 1.8, tone: "mildly exasperated, playful sass" },
    sleepy:    { pose: ["sleep"], fx: "z", n: 2, dur: 2.6, tone: "sleepy and slow, yawning slightly" },
    calm:      { pose: [], fx: null, n: 0, dur: 0, tone: "calm and natural" },
  };

  /** Extra movement for a mood, k = seconds since it started. Returns offsets. */
  function moodMotion(mood, k, dur) {
    const out = { dy: 0, rot: 0, sy: 1, s: 1 };
    if (!mood || !dur || k < 0 || k > dur) return out;
    const env = Math.min(1, k / 0.15) * Math.min(1, (dur - k) / 0.45);   // ease in, ease out
    switch (mood) {
      case "happy": out.dy = -Math.abs(Math.sin(k * 7)) * 10 * env; out.rot = Math.sin(k * 7) * 3 * env; break;
      case "excited": out.dy = -Math.abs(Math.sin(k * 10)) * 18 * env; out.rot = Math.sin(k * 10) * 4 * env; break;
      case "proud": out.s = 1 + 0.05 * env; out.dy = -2 * env; break;
      case "love": out.rot = Math.sin(k * 3) * 5 * env; out.dy = -Math.abs(Math.sin(k * 3)) * 4 * env; break;
      case "laugh": out.rot = Math.sin(k * 26) * 4 * env; out.sy = 1 + Math.sin(k * 26) * 0.03 * env; break;
      case "sad": out.sy = 1 - 0.07 * env; out.dy = 4 * env; out.rot = Math.sin(k * 1.6) * 1.5 * env; break;
      case "surprised": {
        const jump = k < 0.35 ? Math.sin((k / 0.35) * Math.PI) : 0;
        out.dy = -26 * jump; out.sy = 1 + 0.12 * jump + 0.03 * env; break;
      }
      case "curious": out.rot = 9 * env; break;
      case "annoyed": out.rot = k < 0.5 ? Math.sin(k * 40) * 3 * env : 0; out.sy = 1 - 0.03 * env; break;
      case "sleepy": out.sy = 1 - 0.04 * env; out.rot = Math.sin(k * 1.2) * 3 * env; break;
    }
    return out;
  }

  const api = {
    MOODS, LOOK, normMood, parseMood, stripTags, guessMood, looksIndonesian,
    withoutCode, cleanForSpeech, SpeechChunker, moodMotion,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Express = api;
})(typeof window !== "undefined" ? window : globalThis);

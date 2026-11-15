/* ------------------------------------------------------------------ *
 *  When — reads reminders and focus sessions out of what you type.
 *
 *  Pure helpers with no DOM and no IPC, so they can be tested in Node.
 *  In the pet window they are available as window.When.
 *
 *    When.parse("ingatkan aku jam 3 sore rapat")
 *      -> { at: <today 15:00>, text: "rapat", repeat: null }
 *    When.parse("/ingat 10m minum air")      -> in ten minutes
 *    When.parse("remind me tomorrow at 9am to call Rina")
 *    When.parseFocus("/fokus 25")            -> { start: true, minutes: 25 }
 *
 *  Works without the AI, so it works offline and on small local models.
 *  Anything it cannot read confidently is left to the AI, which can set a
 *  reminder with a <remind at="…">…</remind> tag (see stripTags in express.js).
 * ------------------------------------------------------------------ */

(function (root) {
  const MIN = 60000, HOUR = 3600000, DAY = 86400000;

  /* "ingatkan aku …", "tolong ingetin saya …", "remind me …", "set a reminder …" */
  const TRIGGER = new RegExp(
    "^(?:(?:tolong|please|pls|hey|hai|eh|coba|bisa|bisakah|boleh|can\\s+you|could\\s+you|would\\s+you)\\s+)?" +
    "(?:jangan\\s+lupa\\s+)?" +
    "(?:ingatkan|ingetin|ingatin|ingatkanlah|remind|(?:pasang|buat|bikin|set)\\s+(?:an?\\s+)?(?:pengingat|reminder))" +
    "(?:\\s+(?:aku|saya|gue|gw|guwe|ku|me|kami|kita|us))?\\b[,:]?\\s*",
    "i");
  const COMMAND = /^\/(?:ingat|ingatkan|pengingat|remind|reminder)\b\s*([\s\S]*)$/i;

  const UNIT = {
    detik: "s", second: "s", seconds: "s", sec: "s", secs: "s", s: "s",
    menit: "m", mnt: "m", minute: "m", minutes: "m", min: "m", mins: "m", m: "m",
    jam: "h", hour: "h", hours: "h", hr: "h", hrs: "h", h: "h", j: "h",
    hari: "d", day: "d", days: "d", d: "d",
  };
  const MS = { s: 1000, m: MIN, h: HOUR, d: DAY };
  const UNIT_WORDS = "detik|seconds?|secs?|menit|mnt|minutes?|mins?|jam|hours?|hrs?|hari|days?";
  const WORD_NUM = { setengah: 0.5, half: 0.5, se: 1, sejam: 1, semenit: 1, an: 1, a: 1, one: 1, satu: 1, dua: 2, two: 2, tiga: 3, three: 3, lima: 5, five: 5, sepuluh: 10, ten: 10, fifteen: 15, "lima belas": 15, twenty: 20, "dua puluh": 20, thirty: 30, "tiga puluh": 30 };
  const NUM = "(\\d+(?:[.,]\\d+)?|setengah|half(?:\\s+an?)?|an?|one|satu|dua|two|tiga|three|lima\\s+belas|lima|five|sepuluh|ten|fifteen|dua\\s+puluh|twenty|tiga\\s+puluh|thirty)";

  const WEEKDAYS = [
    ["minggu", "ahad", "sunday", "sun"], ["senin", "monday", "mon"], ["selasa", "tuesday", "tue", "tues"],
    ["rabu", "wednesday", "wed"], ["kamis", "thursday", "thu", "thurs"], ["jumat", "jum'at", "friday", "fri"],
    ["sabtu", "saturday", "sat"],
  ];

  /* When only a part of the day is given ("besok pagi"), this is the hour. */
  const PART_HOUR = { pagi: 8, morning: 8, siang: 12, noon: 12, afternoon: 15, sore: 16, petang: 18, evening: 19, malam: 20, tonight: 20, night: 20 };

  function num(word) {
    const w = String(word).toLowerCase().replace(/\s+/g, " ").trim();
    if (/^\d/.test(w)) return parseFloat(w.replace(",", "."));
    if (w in WORD_NUM) return WORD_NUM[w];
    if (/^half/.test(w)) return 0.5;
    return NaN;
  }

  /** The hour on a 24-hour clock, from "3" plus "sore" / "pm" / … */
  function hour24(h, part) {
    const p = String(part || "").toLowerCase().replace(/\./g, "");
    if (p === "pm") return h < 12 ? h + 12 : h;
    if (p === "am") return h === 12 ? 0 : h;
    if (p === "pagi" || p === "morning") return h === 12 ? 0 : h;
    if (p === "siang" || p === "noon") return h < 11 ? h + 12 : h;
    if (p === "sore" || p === "petang" || p === "afternoon" || p === "evening") return h < 12 ? h + 12 : h;
    if (p === "malam" || p === "night" || p === "tonight") return h === 12 ? 0 : h >= 6 && h < 12 ? h + 12 : h;
    return h;
  }

  /** Take what matched out of the sentence, so what is left is the thing to remember. */
  function cut(s, m) {
    return (s.slice(0, m.index) + " " + s.slice(m.index + m[0].length)).replace(/\s{2,}/g, " ").trim();
  }

  function startOfDay(t) { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); }

  /**
   * Read a reminder. Returns
   *   null                          — not a reminder at all
   *   { list: true }                — "/ingat" on its own: show what is coming up
   *   { error: "no-time", text }    — asked for a reminder but said no time
   *   { at, text, repeat, command } — at: ms since epoch, repeat: null | "daily"
   */
  function parse(input, opts = {}) {
    const now = opts.now ?? Date.now();
    let s = String(input || "").trim();
    if (!s) return null;

    // "Biscuit, ingatkan aku …" — the pet's name in front
    if (opts.name) {
      const nm = new RegExp("^" + String(opts.name).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "[,:!]?\\s+", "i");
      s = s.replace(nm, "");
    }

    let command = false;
    const c = COMMAND.exec(s);
    if (c) {
      command = true;
      s = c[1].trim();
      if (!s || /^(?:list|daftar|semua|all)$/i.test(s)) return { list: true };
    } else {
      const t = TRIGGER.exec(s);
      if (!t) return null;
      s = s.slice(t[0].length);
    }

    let rest = s;
    let at = null, repeat = null, m;

    // every day
    if ((m = /\b(?:setiap|tiap|saban)\s+hari\b|\bevery\s*day\b|\bdaily\b/i.exec(rest))) { repeat = "daily"; rest = cut(rest, m); }

    // in ten minutes / sepuluh menit lagi / 10m (commands only)
    const rel = [
      new RegExp("\\b(?:dalam|in|setelah|after)\\s+" + NUM + "\\s*(" + UNIT_WORDS + ")\\b(?:\\s+(?:lagi|dari\\s+sekarang|from\\s+now))?", "i"),
      new RegExp("\\b" + NUM + "\\s*(" + UNIT_WORDS + ")\\s+(?:lagi|dari\\s+sekarang|from\\s+now)\\b", "i"),
      /\b(sejam|semenit)\s+lagi\b/i,
    ];
    if (command) rel.push(/^(\d+(?:[.,]\d+)?)\s*(m|min|h|j|d|s)\b/i);
    for (const re of rel) {
      if (at !== null) break;
      if ((m = re.exec(rest))) {
        const n = m[2] === undefined ? 1 : num(m[1]);
        const unit = m[2] === undefined ? (m[1].toLowerCase() === "sejam" ? "h" : "m") : UNIT[m[2].toLowerCase()];
        if (n > 0 && unit) { at = now + n * MS[unit]; rest = cut(rest, m); }
      }
    }

    // which day
    let day = null;             // ms at the start of that day
    let partHour = null;        // "besok pagi"
    if (at === null) {
      if ((m = /\b(?:besok\s+lusa|lusa|day\s+after\s+tomorrow)\b/i.exec(rest))) { day = startOfDay(now) + 2 * DAY; rest = cut(rest, m); }
      else if ((m = /\b(?:besok|tomorrow|esok)\b/i.exec(rest))) { day = startOfDay(now) + DAY; rest = cut(rest, m); }
      else if ((m = /\b(?:hari\s+ini|today)\b/i.exec(rest))) { day = startOfDay(now); rest = cut(rest, m); }
      else if ((m = /\b(?:nanti\s+)?(?:malam\s+ini|nanti\s+malam|tonight)\b/i.exec(rest))) { day = startOfDay(now); partHour = 20; rest = cut(rest, m); }
      else if ((m = /\bnanti\s+(pagi|siang|sore|petang)\b/i.exec(rest))) { day = startOfDay(now); partHour = PART_HOUR[m[1].toLowerCase()]; rest = cut(rest, m); }
      else {
        for (let w = 0; w < 7 && day === null; w++) {
          const re = new RegExp("\\b(?:(?:hari|on|next|this)\\s+)?(?:" + WEEKDAYS[w].join("|") + ")(?:\\s+(?:depan|ini|next))?\\b", "i");
          if ((m = re.exec(rest))) {
            const today = new Date(startOfDay(now));
            let ahead = (w - today.getDay() + 7) % 7;
            if (ahead === 0) ahead = 7;
            day = startOfDay(now) + ahead * DAY;
            // a day later than the plain arithmetic across a daylight-saving change
            const d = new Date(day); d.setHours(0, 0, 0, 0); day = d.getTime();
            rest = cut(rest, m);
          }
        }
      }
    }

    // the time of day
    let hh = null, mm = 0, bare = false;   // bare: "jam 3" with no pagi / sore / am / pm
    if (at === null) {
      const clock = [
        /\b(?:jam|pukul|pkl\.?|at|@)\s*(\d{1,2})(?:[:.](\d{2}))?\s*(a\.?m\.?|p\.?m\.?|pagi|siang|sore|petang|malam)?(?![\d.:])/i,
        /\b(\d{1,2})[:.](\d{2})\s*(a\.?m\.?|p\.?m\.?|pagi|siang|sore|petang|malam)?(?!\d)/i,
        /\b(\d{1,2})\s*(a\.?m\.?|p\.?m\.?)(?![a-z])/i,
      ];
      for (const re of clock) {
        if ((m = re.exec(rest))) {
          const h = parseInt(m[1], 10);
          const minute = re === clock[2] ? 0 : parseInt(m[2] || "0", 10);
          const part = re === clock[2] ? m[2] : m[3];
          if (h <= 23 && minute <= 59) {
            hh = hour24(h, part);
            mm = minute;
            bare = !part && h >= 1 && h <= 11;
            rest = cut(rest, m);
            break;
          }
        }
      }
      if (hh === null && (m = /\b(pagi|siang|sore|petang|malam|morning|noon|afternoon|evening|tonight)\b/i.exec(rest)) && (day !== null || partHour !== null)) {
        partHour = PART_HOUR[m[1].toLowerCase()];
        rest = cut(rest, m);
      }
      if (hh === null && partHour !== null) { hh = partHour; mm = 0; }
      if (hh === null && day !== null && day > startOfDay(now)) { hh = 9; mm = 0; }   // "besok" alone: nine in the morning

      if (hh !== null) {
        const base = new Date(day ?? startOfDay(now));
        // on another day, a bare "jam 3" is far likelier the afternoon than the small hours
        if (bare && hh <= 6 && day !== null && day > startOfDay(now)) hh += 12;
        base.setHours(hh, mm, 0, 0);
        at = base.getTime();
        // "jam 3" said after three in the morning means three in the afternoon, while that is still ahead
        if (bare && at <= now + 30000 && (day === null || day === startOfDay(now))) {
          const pm = new Date(at); pm.setHours(hh + 12);
          if (pm.getTime() > now + 30000) at = pm.getTime();
        }
        // a time already gone today means tomorrow — unless a day was named
        if (day === null && at <= now + 30000) { const d = new Date(at); d.setDate(d.getDate() + 1); at = d.getTime(); }
      }
    }

    const text = cleanText(rest);
    if (at === null) return { error: "no-time", text, command };
    if (at <= now - 60000) return { error: "past", text, command };
    return { at, text, repeat, command };
  }

  /** What is left after the trigger and the time: the thing to remember. */
  function cleanText(s) {
    let t = String(s || "").trim();
    for (let i = 0; i < 3; i++) {
      t = t.replace(/^(?:untuk|utk|buat|agar|supaya|biar|kalau|kalo|bahwa|soal|tentang|to|that|about|for|on|ya|yah|dong|ntar|nanti|,|:|-)\s*/i, "").trim();
      t = t.replace(/\s*(?:ya|yah|dong|deh|please|pls|nanti|ok|oke|!|\.|,)+$/i, "").trim();
    }
    return t.slice(0, 200);
  }

  /**
   * Read a focus session.
   *   null                                 — not about focusing
   *   { start: true, minutes, label }      — "/fokus 25", "fokus 50 menit nulis laporan"
   *   { stop: true }                       — "/fokus stop", "berhenti fokus"
   */
  function parseFocus(input) {
    const s = String(input || "").trim();
    let m;
    if (/^\/(?:fokus|focus|pomodoro)\s+(?:stop|berhenti|selesai|udah|off|batal|cancel|end)\s*$/i.test(s) ||
        /^(?:stop|berhenti|selesai|udahan|akhiri|batalkan|end)\s+(?:fokus|focus|pomodoro)\b/i.test(s)) {
      return { stop: true };
    }
    if ((m = /^\/(?:fokus|focus|pomodoro)(?:\s+(\d{1,3})\s*(?:menit|min(?:utes?)?|m)?)?(?:\s+([\s\S]*))?$/i.exec(s))) {
      return focusResult(m[1], m[2]);
    }
    if ((m = /^(?:(?:ayo|yuk|mulai|start|let'?s|temani\s+(?:aku|saya|gue)|bantu\s+(?:aku|saya)|aku\s+mau|saya\s+mau|i\s+want\s+to)\s+)?(?:fokus|focus|pomodoro)\s+(?:selama\s+|for\s+)?(\d{1,3})\s*(?:menit|min(?:utes?)?|m)\b\s*([\s\S]*)$/i.exec(s))) {
      return focusResult(m[1], m[2]);
    }
    return null;
  }

  function focusResult(min, label) {
    const minutes = Math.max(1, Math.min(240, parseInt(min || "25", 10) || 25));
    return { start: true, minutes, label: cleanText(label || "").slice(0, 80) };
  }

  /** "today 15:30", "besok 09.00", "Sen, 17 Nov 09.00" — how a time is told back. */
  function describe(at, lang = "en", now = Date.now()) {
    const d = new Date(at);
    const id = lang === "id";
    const time = d.toLocaleTimeString(id ? "id-ID" : "en-GB", { hour: "2-digit", minute: "2-digit" });
    const days = Math.round((startOfDay(at) - startOfDay(now)) / DAY);
    if (days === 0) return (id ? "hari ini " : "today ") + time;
    if (days === 1) return (id ? "besok " : "tomorrow ") + time;
    const date = d.toLocaleDateString(id ? "id-ID" : "en-GB", { weekday: "short", day: "numeric", month: "short" });
    return date + " " + time;
  }

  /** The next time a daily reminder at the same clock time comes round, after `now`. */
  function nextDaily(at, now = Date.now()) {
    const d = new Date(at);
    while (d.getTime() <= now) d.setDate(d.getDate() + 1);
    return d.getTime();
  }

  /**
   * What the AI asked for with its private tags, so the pet can do it:
   *   <remind at="2026-11-15T09:00" repeat="daily">minum obat</remind>   (local time)
   *   <remind in="20">angkat jemuran</remind>                            (minutes from now)
   *   <focus minutes="25"/>   <focus stop/>
   * Returns { remind: [{ at, text, repeat }], focus: { start, minutes } | { stop } | null }.
   */
  function fromTags(text, now = Date.now()) {
    const out = { remind: [], focus: null };
    const t = String(text || "");
    const attr = (s, k) => { const m = new RegExp("\\b" + k + "\\s*=\\s*[\"']?([^\"'>\\s/]+)", "i").exec(s); return m ? m[1] : ""; };
    const re = /<remind\b([^>]*?)(?:\/>|>([\s\S]*?)<\/remind>)/gi;
    let m;
    while ((m = re.exec(t)) && out.remind.length < 5) {
      const attrs = m[1] || "";
      let at = NaN;
      const iso = attr(attrs, "at");
      const d = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{1,2}):(\d{2})/.exec(iso);
      if (d) at = new Date(+d[1], +d[2] - 1, +d[3], +d[4], +d[5], 0, 0).getTime();
      const mins = parseFloat(attr(attrs, "in"));
      if (!Number.isFinite(at) && mins > 0) at = now + mins * MIN;
      if (!Number.isFinite(at)) continue;
      const repeat = /^(daily|harian|every-?day)$/i.test(attr(attrs, "repeat")) ? "daily" : null;
      out.remind.push({ at, text: cleanText(String(m[2] || "").replace(/<[^>]*>/g, "")), repeat });
    }
    const f = /<focus\b([^>]*)>/i.exec(t);
    if (f) {
      if (/\bstop\b/i.test(f[1])) out.focus = { stop: true };
      else {
        const minutes = parseInt(attr(f[1], "minutes") || "25", 10);
        out.focus = { start: true, minutes: Math.max(1, Math.min(240, minutes || 25)), label: "" };
      }
    }
    return out;
  }

  const api = { parse, parseFocus, describe, nextDaily, cleanText, fromTags };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.When = api;
})(typeof window !== "undefined" ? window : globalThis);

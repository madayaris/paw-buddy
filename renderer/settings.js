const $ = (id) => document.getElementById(id);
const tr = (s, v) => I18N.t(s, v);
let cfg = null;

const SLOTS = [
  { key: "idle", label: "Resting", note: "standing or sitting" },
  { key: "walk", label: "Walking", note: "1–4 frames", multi: true },
  { key: "think", label: "Thinking", note: "while working" },
  { key: "talk", label: "Talking", note: "mouth open" },
  { key: "sleep", label: "Sleeping", note: "out of tokens" },
  { key: "excited", label: "Excited", note: "catching a file" },
  { key: "happy", label: "Happy", note: "laughing, pleased" },
  { key: "sad", label: "Sad", note: "sorry, bad news" },
  { key: "surprised", label: "Surprised", note: "wow!" },
];

/* ------------------------------- wiring ------------------------------- */

(async function init() {
  cfg = await window.pet.getState();
  I18N.setLang(cfg.uiLang);
  I18N.translatePage(document);
  fill();
  buildPoses();
  loadMoving();
  keyNote();
  usageNote();
  statsNote();
  refreshReminders();
  refreshPacks();
})();

$("min").onclick = () => window.pet.minimiseWindow();
$("close").onclick = () => window.pet.closeWindow();
$("quit").onclick = () => window.pet.quit();
$("consoleLink").onclick = (e) => { e.preventDefault(); window.pet.openExternal("https://console.anthropic.com/settings/keys"); };

function fill() {
  segOn("uiLang", cfg.uiLang === "id" ? "id" : "en");
  segOn("movement", cfg.movement || "roam");
  segOn("chatTheme", cfg.chatTheme || "paper");
  $("name").value = cfg.name;
  $("size").value = cfg.size; $("sizeVal").textContent = cfg.size;
  $("floor").value = cfg.floorOffset; $("floorVal").textContent = cfg.floorOffset;
  $("chatter").checked = cfg.chatter;
  $("every").value = cfg.chatterMinutes; $("everyVal").textContent = cfg.chatterMinutes;
  $("qs").value = cfg.quietStart;
  $("qe").value = cfg.quietEnd;
  $("nap").value = cfg.sleepAfterMinutes; $("napVal").textContent = cfg.sleepAfterMinutes;
  $("budget").value = cfg.dailyTokenBudget; $("budgetVal").textContent = fmt(cfg.dailyTokenBudget);
  $("taskModel").value = cfg.taskModel;
  $("chatterModel").value = cfg.chatterModel;
  $("startup").checked = cfg.launchOnStartup;
  $("autoStartServers").checked = cfg.autoStartServers !== false;
  $("statsOn").checked = !!cfg.statsOn;
  $("focusMinutes").value = cfg.focusMinutes || 25; $("focusVal").textContent = cfg.focusMinutes || 25;
  $("breakMinutes").value = cfg.breakMinutes ?? 5; $("breakVal").textContent = cfg.breakMinutes ?? 5;
  $("reminderNotify").checked = cfg.reminderNotify !== false;
  $("avoidTopics").value = cfg.avoidTopics || "";

  $("localUrl").value = cfg.localUrl || "";
  $("localModel").value = cfg.localModel || "";
  $("localKey").value = cfg.localKey || "";
  $("chatterLocal").checked = !!cfg.chatterLocal;
  $("fallbackLocal").checked = !!cfg.fallbackLocal;
  [...$("provider").children].forEach((b) => b.classList.toggle("on", b.dataset.v === cfg.provider));
  showBrain();

  fillVoice();

  $("ownerName").value = cfg.ownerName || "";
  $("personality").value = cfg.personality || "";
  $("webSearch").checked = cfg.webSearch !== false;
  $("memoryOn").checked = cfg.memoryOn !== false;
  refreshMemory();
  refreshBond();

  const sel = $("display");
  sel.replaceChildren();
  (cfg.displays || []).forEach((d) => {
    const o = document.createElement("option");
    o.value = d.id; o.textContent = d.label;
    if (String(d.id) === String(cfg.activeDisplay)) o.selected = true;
    sel.append(o);
  });
}

const fmt = (n) => (n === 0 ? tr("unlimited") : n >= 1000 ? Math.round(n / 1000) + "k" : String(n));

async function patch(p) { cfg = { ...cfg, ...(await window.pet.setState(p)) }; }

bindRange("size", "sizeVal", (v) => patch({ size: v }));
bindRange("floor", "floorVal", (v) => patch({ floorOffset: v }));
bindRange("every", "everyVal", (v) => patch({ chatterMinutes: v }));
bindRange("nap", "napVal", (v) => patch({ sleepAfterMinutes: v }));
bindRange("budget", "budgetVal", (v) => patch({ dailyTokenBudget: v }), fmt);

function bindRange(id, labelId, save, format) {
  const input = $(id), label = $(labelId);
  input.addEventListener("input", () => { label.textContent = (format || String)(+input.value); });
  input.addEventListener("change", () => save(+input.value));
}

$("name").addEventListener("change", () => patch({ name: $("name").value.trim() || "Pet" }));
$("ownerName").addEventListener("change", () => patch({ ownerName: $("ownerName").value.trim() }));
$("personality").addEventListener("change", () => patch({ personality: $("personality").value.trim() }));

/* Starting points for the personality box — meant to be edited, not picked. */
const PRESETS = {
  warm: "Warm and encouraging, the way a good friend talks. Playful when the moment allows, steady when things are hard.",
  witty: "Quick, clever and a little cheeky. Loves wordplay and dry one-liners, but always gets the actual answer right.",
  sassy: "Sassy but loyal. Teases me when I procrastinate, rolls its eyes at bad ideas, and cheers loudly when I finish things.",
  calm: "Calm and thoughtful. Speaks softly and simply, never rushes me, and is good at untangling messy problems.",
  hype: "My biggest fan. High energy, celebrates every small win, and talks me into starting the thing I am putting off.",
};
const PRESETS_ID = {
  warm: "Hangat dan menyemangati, seperti teman baik. Bercanda kalau suasananya pas, tenang saat keadaan sulit. Bicara bahasa Indonesia santai.",
  witty: "Cepat tanggap, cerdas, dan agak iseng. Suka permainan kata dan celetukan kering, tapi jawabannya selalu benar. Bicara bahasa Indonesia santai.",
  sassy: "Jutek tapi setia. Ngeledek kalau aku menunda kerjaan, memutar mata kalau ideku jelek, dan heboh kalau aku berhasil. Bicara bahasa Indonesia santai.",
  calm: "Tenang dan penuh pertimbangan. Bicaranya pelan dan sederhana, tidak pernah terburu-buru, dan pintar mengurai masalah yang ruwet.",
  hype: "Penggemar nomor satuku. Penuh energi, merayakan setiap kemenangan kecil, dan membujukku memulai hal yang terus kutunda. Bicara bahasa Indonesia santai.",
};
$("presets").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-p]"); if (!b) return;
  const text = (I18N.lang === "id" ? PRESETS_ID : PRESETS)[b.dataset.p];
  $("personality").value = text;
  patch({ personality: text });
});

/* The language switch: the page changes at once, and so does the pet. */
$("uiLang").addEventListener("click", async (e) => {
  const b = e.target.closest("button[data-v]"); if (!b) return;
  const lang = b.dataset.v;
  const p = { uiLang: lang };
  // hearing Indonesian is more reliable when the transcriber is told to expect it
  if (lang === "id" && !cfg.sttLanguage) p.sttLanguage = "id";
  await patch(p);
  cfg = { ...cfg, ...(await window.pet.getState()) };   // screen names come back in the new language
  I18N.setLang(lang);
  I18N.translatePage(document);
  fill();
  buildPoses();
  keyNote();
  usageNote();
  refreshReminders();
  refreshPacks();
});

$("webSearch").addEventListener("change", () => patch({ webSearch: $("webSearch").checked }));
$("memoryOn").addEventListener("change", () => patch({ memoryOn: $("memoryOn").checked }));

/* --------------------------- memory and bond --------------------------- */

async function refreshMemory() {
  const facts = await window.pet.memoryList().catch(() => []);
  const host = $("facts");
  host.replaceChildren();
  facts.forEach((f) => {
    const row = document.createElement("div");
    row.className = "fact";
    const t = document.createElement("span");
    t.textContent = f.text;
    const x = document.createElement("button");
    x.textContent = "×";
    x.title = tr("Forget this");
    x.onclick = async () => { await window.pet.memoryForget(f.id); refreshMemory(); };
    row.append(t, x);
    host.append(row);
  });
  note("memNote", facts.length
    ? (facts.length === 1 ? tr("1 thing remembered. Click × to make it forget one.")
                          : tr("{n} things remembered. Click × to make it forget one.", { n: facts.length }))
    : "Nothing remembered yet — just talk to it.");
}

async function refreshBond() {
  const b = await window.pet.bondGet().catch(() => null);
  if (!b) return;
  $("bondName").textContent = `♥ ${tr(b.name)}`;
  $("bondLevel").textContent = tr("Level {level} of 5", { level: b.level });
  const pct = b.next ? Math.round(((b.points - b.floor) / (b.next - b.floor)) * 100) : 100;
  $("bondBar").style.width = Math.max(3, Math.min(100, pct)) + "%";
}

$("forgetAll").onclick = async () => {
  if (!confirm(tr("Make it forget everything it remembers about you? This cannot be undone."))) return;
  await window.pet.memoryClear();
  refreshMemory();
};

window.pet.onMemoryChanged(() => refreshMemory());
window.pet.onBond(() => refreshBond());
$("chatter").addEventListener("change", () => patch({ chatter: $("chatter").checked }));
$("qs").addEventListener("change", () => patch({ quietStart: clampHour($("qs").value) }));
$("qe").addEventListener("change", () => patch({ quietEnd: clampHour($("qe").value) }));
$("taskModel").addEventListener("change", () => patch({ taskModel: $("taskModel").value }));
$("chatterModel").addEventListener("change", () => patch({ chatterModel: $("chatterModel").value }));
$("display").addEventListener("change", () => patch({ displayId: Number($("display").value) }));
$("startup").addEventListener("change", () => patch({ launchOnStartup: $("startup").checked }));
$("autoStartServers").addEventListener("change", () => patch({ autoStartServers: $("autoStartServers").checked }));
$("statsOn").addEventListener("change", async () => { await patch({ statsOn: $("statsOn").checked }); statsNote(); });

/* ------------------------- usage counts and logs ------------------------- */

async function statsNote(msg) {
  const note = $("statsNote");
  if (msg) { note.textContent = msg; return; }
  const s = await window.pet.diagSummary?.().catch(() => null);
  if (!s) { note.textContent = ""; return; }
  if (!s.counting && !s.daysUsed) { note.textContent = tr("Counting is off."); return; }
  if (!s.daysUsed) { note.textContent = tr("Nothing counted yet."); return; }
  note.textContent = tr("Used on {days} days so far — {week} of the last 7, {month} of the last 30. Since {first}.",
    { days: s.daysUsed, week: s.usedLast7, month: s.usedLast30, first: s.firstSeen }) +
    (s.counting ? "" : " " + tr("Counting is off."));
}

$("statsCopy").onclick = async () => {
  const ok = await window.pet.diagCopy?.().catch(() => false);
  statsNote(ok ? tr("Copied — paste it into a chat or an email.") : tr("Could not copy the summary."));
};
$("openLogs").onclick = () => window.pet.diagOpenLogs?.();
$("statsReset").onclick = async () => {
  if (!confirm(tr("Delete every count? The error log stays."))) return;
  await window.pet.diagReset?.().catch(() => null);
  statsNote(tr("Deleted."));
};
const clampHour = (v) => Math.max(0, Math.min(23, Number(v) || 0));

$("tol").addEventListener("input", () => { $("tolVal").textContent = $("tol").value; });

/* -------------------------------- key -------------------------------- */

$("saveKey").onclick = async () => {
  const v = $("key").value.trim();
  if (!v) return note("keyNote", "Paste a key first.", "bad");
  await window.pet.setKey(v);
  $("key").value = "";
  cfg.hasKey = true;
  note("keyNote", cfg.encrypted
    ? "Key saved and encrypted with your Windows account."
    : "Key saved. Windows encryption was unavailable, so it is stored as plain text.", "ok");
};

$("clearKey").onclick = async () => {
  await window.pet.setKey("");
  cfg.hasKey = false;
  note("keyNote", "Key removed. Your pet will still walk around, it just cannot think.", "ok");
};

function keyNote() {
  note("keyNote", cfg.hasKey ? "A key is saved." : "No key yet — your pet cannot answer anything until one is added.",
    cfg.hasKey ? "ok" : "bad");
}

function note(id, text, cls) {
  const n = $(id);
  n.textContent = tr(text);
  n.className = "note " + (cls || "");
}

async function usageNote() {
  const u = await window.pet.getUsage();
  const num = (x) => x.toLocaleString(I18N.lang === "id" ? "id-ID" : undefined);
  note("usageNote", u.budget
    ? tr("Used {a} of {b} tokens today.", { a: num(u.tokens), b: num(u.budget) })
    : tr("Used {a} tokens today. No limit set.", { a: num(u.tokens) }));
}
setInterval(usageNote, 15000);

/* ------------------------------- poses ------------------------------- */

function buildPoses() {
  const host = $("poses");
  host.replaceChildren();
  SLOTS.forEach((slot) => {
    const card = document.createElement("div");
    card.className = "pose";
    card.dataset.slot = slot.key;

    const box = document.createElement("div");
    box.className = "box";
    card.append(box);

    const cap = document.createElement("div");
    cap.className = "cap";
    const b = document.createElement("b");
    b.textContent = tr(slot.label);
    cap.append(b, document.createTextNode(tr(slot.note)));
    card.append(cap);

    const clear = document.createElement("button");
    clear.className = "clear";
    clear.textContent = "×";
    clear.onclick = (e) => {
      e.stopPropagation();
      const poses = { ...cfg.poses, [slot.key]: slot.multi ? [] : null };
      patch({ poses }).then(() => paint(card, slot));
    };
    card.append(clear);

    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.hidden = true;
    if (slot.multi) input.multiple = true;
    input.onchange = () => { handleUpload(card, slot, [...input.files]); input.value = ""; };
    card.append(input);
    card.onclick = () => input.click();

    // its moving picture: a looping animation played instead of the photo
    const mv = document.createElement("button");
    mv.className = "mv";
    const clip = document.createElement("input");
    clip.type = "file";
    clip.accept = "image/webp,image/gif,image/png";
    clip.hidden = true;
    clip.onchange = () => { addMoving(card, slot, clip.files[0]); clip.value = ""; };
    clip.onclick = (e) => e.stopPropagation();
    mv.onclick = (e) => {
      e.stopPropagation();
      if (e.target.classList.contains("x")) removeMoving(card, slot);
      else clip.click();
    };
    card.append(mv, clip);

    host.append(card);
    paint(card, slot);
  });
}

function paint(card, slot) {
  const val = cfg.poses?.[slot.key];
  const clip = moving[slot.key];
  const src = clip || (slot.multi ? (val && val[0]) : val);
  const box = card.querySelector(".box");
  box.replaceChildren();
  card.classList.toggle("moving", !!clip);
  const mv = card.querySelector(".mv");
  if (mv) {
    mv.replaceChildren();
    if (clip) {
      mv.append(document.createTextNode("▶ " + tr("moving")));
      const x = document.createElement("span");
      x.className = "x";
      x.textContent = "×";
      x.title = tr("Remove the moving picture");
      mv.append(x);
    } else {
      mv.textContent = "+ " + tr("moving");
    }
    mv.title = tr(clip ? "Replace the moving picture" : "Add a moving picture: an animated WebP, GIF or PNG that loops");
  }
  if (src) {
    const img = document.createElement("img");
    img.src = src;
    box.append(img);
    card.classList.add("filled");
    if (!clip && slot.multi && val.length > 1) {
      const n = document.createElement("div");
      n.className = "cap";
      n.textContent = tr("{n} frames", { n: val.length });
      box.append(n);
    }
  } else {
    const plus = document.createElement("div");
    plus.className = "plus";
    plus.textContent = "+";
    box.append(plus);
    card.classList.remove("filled");
  }
}

async function handleUpload(card, slot, files) {
  if (!files.length) return;
  card.classList.add("busy");
  try {
    const out = [];
    for (const f of files.slice(0, slot.multi ? 4 : 1)) {
      const url = await readDataURL(f);
      const img = await window.cutout.loadImage(url);
      out.push($("cut").checked
        ? window.cutout.cutout(img, Number($("tol").value))
        : window.cutout.shrink(img));
    }
    const poses = { ...cfg.poses, [slot.key]: slot.multi ? out : out[0] };
    await patch({ poses });
    paint(card, slot);
  } catch (e) {
    note("poseNote", e.message || "That photo would not open.", "bad");
  } finally {
    card.classList.remove("busy");
  }
}

/* ---------------------------- moving pictures ---------------------------- */

let moving = {};                                  // slot → blob: URL of its moving picture

async function loadMoving() {
  const got = await window.pet.motionGet().catch(() => ({}));
  const old = Object.values(moving);
  moving = {};
  for (const [slot, m] of Object.entries(got || {})) {
    if (m && m.data) moving[slot] = URL.createObjectURL(new Blob([m.data], { type: m.mime || "image/webp" }));
  }
  document.querySelectorAll("#poses .pose").forEach((card) => {
    const slot = SLOTS.find((s) => s.key === card.dataset.slot);
    if (slot) paint(card, slot);
  });
  old.forEach((u) => URL.revokeObjectURL(u));
  const n = Object.keys(moving).length;
  if (n) note("motionNote", n === 1 ? "1 pose has a moving picture." : tr("{n} poses have a moving picture.", { n }), "ok");
}
window.pet.onMotion(() => loadMoving());

const MOVE_ERRORS = {
  "too-big": "That file is too big — a moving picture must be under 16 MB.",
  "bad-image": "That is not an animated WebP, GIF or PNG.",
  still: "That picture does not move. Put still photos in the pose itself.",
  empty: "That file is empty.",
};

async function addMoving(card, slot, file) {
  if (!file) return;
  card.classList.add("busy");
  try {
    const buf = await file.arrayBuffer();
    const r = await window.pet.motionSet(slot.key, new Uint8Array(buf));
    if (r && r.error) note("motionNote", MOVE_ERRORS[r.error] || r.detail || "That file would not open.", "bad");
  } catch (e) {
    note("motionNote", e.message || "That file would not open.", "bad");
  } finally {
    card.classList.remove("busy");
  }
}

async function removeMoving(card, slot) {
  card.classList.add("busy");
  await window.pet.motionClear(slot.key).catch(() => null);
  card.classList.remove("busy");
}

const readDataURL = (file) =>
  new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result);
    r.onerror = () => rej(new Error("could not read " + file.name));
    r.readAsDataURL(file);
  });

window.pet.onState((s) => {
  const packChanged = !!cfg && (s.packId !== cfg.packId || s.name !== cfg.name);
  cfg = { ...cfg, ...s };
  if (packChanged) refreshPacks();
});


/* ------------------------------ the brain ------------------------------ */

function showBrain() {
  const local = cfg.provider === "local";
  $("anthropicBox").style.display = local ? "none" : "block";
  $("localBox").style.display = local ? "block" : "none";
  $("mixBox").style.display = local ? "none" : "block";
}

$("provider").addEventListener("click", async (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  [...$("provider").children].forEach((x) => x.classList.toggle("on", x === b));
  await patch({ provider: b.dataset.v });
  showBrain();
});

$("localUrl").addEventListener("change", () => patch({ localUrl: $("localUrl").value.trim() }));
$("localModel").addEventListener("change", () => patch({ localModel: $("localModel").value.trim() }));
$("localKey").addEventListener("change", () => patch({ localKey: $("localKey").value.trim() }));
$("chatterLocal").addEventListener("change", () => patch({ chatterLocal: $("chatterLocal").checked }));
$("fallbackLocal").addEventListener("change", () => patch({ fallbackLocal: $("fallbackLocal").checked }));

$("loadModels").onclick = async () => {
  await patch({ localUrl: $("localUrl").value.trim(), localKey: $("localKey").value.trim() });
  note("localNote", "Looking…");
  const r = await window.pet.localModels();
  if (r.error) return note("localNote", localProblem(r), "bad");
  if (!r.models.length) return note("localNote", "The server answered but has no models installed yet.", "bad");
  const list = $("modelList");
  list.replaceChildren();
  r.models.forEach((m) => {
    const o = document.createElement("option");
    o.value = m;
    list.append(o);
  });
  if (!$("localModel").value) {
    $("localModel").value = r.models[0];
    await patch({ localModel: r.models[0] });
  }
  note("localNote", r.models.length === 1
    ? tr("Found 1 model: {list}", { list: r.models[0] })
    : tr("Found {n} models: {list}", { n: r.models.length, list: r.models.join(", ") }), "ok");
};

$("testLocal").onclick = async () => {
  await patch({
    localUrl: $("localUrl").value.trim(),
    localModel: $("localModel").value.trim(),
    localKey: $("localKey").value.trim(),
  });
  note("localNote", "Asking it to say hello — the first reply can take a while as the model loads…");
  const r = await window.pet.localTest();
  if (r.error) return note("localNote", localProblem(r), "bad");
  note("localNote", tr("It answered: “{text}”. You are set.", { text: r.text.slice(0, 80) }), "ok");
};

function localProblem(r) {
  switch (r.error) {
    case "local-unset": return "Fill in the server address and a model name first.";
    case "local-down": return cfg.autoStartServers !== false
      ? tr("Nothing answered at {url}, and Desk Pet could not start it. Is Ollama installed? The details are in logs\\services.log.", { url: $("localUrl").value || tr("that address") })
      : tr("Nothing answered at {url}. Start Ollama or LM Studio, then try again.", { url: $("localUrl").value || tr("that address") });
    case "local-slow": return "It took too long to reply. Try a smaller model.";
    case "local-empty": return "It replied with nothing. Try another model.";
    case "local-http": return tr("The server said no — {detail}.", { detail: r.detail || "status " + r.status });
    default: return "Something went wrong reaching the local server.";
  }
}


/* ------------------------------- the voice ------------------------------- */

$("workshop").onclick = () => window.pet.openWorkshop();

const show = (id, v) => { $(id).style.display = v ? "" : "none"; };
const two = (v) => Number(v).toFixed(2);

function segOn(id, v) { [...$(id).children].forEach((b) => b.classList.toggle("on", b.dataset.v === v)); }
function onSeg(id, fn) {
  $(id).addEventListener("click", async (e) => {
    const b = e.target.closest("button[data-v]");
    if (!b) return;
    segOn(id, b.dataset.v);
    await fn(b.dataset.v);
    showVoice();
  });
}

function fillVoice() {
  $("voiceOn").checked = cfg.voiceOn !== false;
  segOn("voiceSource", cfg.voiceSource || "local");
  segOn("ttsCloud", cfg.ttsCloud || "openai");
  segOn("ttsLocal", cfg.ttsLocal || "system");
  $("openaiVoice").value = cfg.openaiVoice || "coral";
  $("ttsStyle").value = cfg.ttsStyle || "";
  $("elevenModel").value = cfg.elevenModel || "eleven_flash_v2_5";
  fillElevenSelect(cfg.elevenVoice ? [{ id: cfg.elevenVoice, name: cfg.elevenVoiceName || cfg.elevenVoice }] : []);
  $("moodVoice").checked = cfg.moodVoice !== false;
  $("voicePitch").value = cfg.voicePitch ?? 1; $("pitchVal").textContent = two(cfg.voicePitch ?? 1);
  $("ttsUrl").value = cfg.ttsUrl || "";
  $("ttsModel").value = cfg.ttsModel || "";
  $("ttsServerVoice").value = cfg.ttsServerVoice || "";
  $("ttsKey").value = cfg.ttsKey || "";
  $("piperExe").value = cfg.piperExe || "";
  $("piperModel").value = cfg.piperModel || "";
  $("ttsRate").value = cfg.ttsRate ?? 1; $("rateVal").textContent = two(cfg.ttsRate ?? 1);
  $("readReplies").checked = cfg.readAloud !== "spoken";
  $("speakChatter").checked = !!cfg.speakChatter;

  segOn("listenMode", cfg.listenMode || "ptt");
  $("hotkey").value = cfg.hotkey || "";
  if (cfg.hotkeyOk === false && cfg.listenMode !== "off") hotkeyNote({ ok: false, taken: true });
  $("wakeWord").checked = cfg.wakeWord !== false;
  $("wakeName").value = cfg.wakeName || "";
  $("wakeName").placeholder = cfg.name || "Biscuit";
  $("bargeIn").checked = !!cfg.bargeIn;
  $("micSensitivity").value = cfg.micSensitivity || 3; $("micVal").textContent = cfg.micSensitivity || 3;
  segOn("sttSource", cfg.sttSource || "cloud");
  $("sttCloudModel").value = cfg.sttCloudModel || "gpt-4o-mini-transcribe";
  $("sttUrl").value = cfg.sttUrl || "";
  $("sttModel").value = cfg.sttModel || "";
  $("sttKey").value = cfg.sttKey || "";
  $("sttLanguage").value = cfg.sttLanguage || "";
  $("convoFast").checked = !!cfg.convoFast;
  $("mouthFlap").checked = cfg.mouthFlap !== false;
  $("moodFx").checked = cfg.moodFx !== false;
  $("motionOn").checked = cfg.motionOn !== false;
  fillVoices();
  keyNotes();
  showVoice();
}

function showVoice() {
  const cloud = cfg.voiceSource === "cloud";
  show("voiceBox", cfg.voiceOn !== false);
  show("cloudBox", cloud);
  show("localVoiceBox", !cloud);
  show("openaiBox", cfg.ttsCloud !== "elevenlabs");
  show("elevenBox", cfg.ttsCloud === "elevenlabs");
  show("sysVoiceBox", (cfg.ttsLocal || "system") === "system");
  show("srvVoiceBox", cfg.ttsLocal === "server");
  show("piperBox", cfg.ttsLocal === "piper");
  show("hotkeyField", cfg.listenMode !== "off");
  show("handsBox", cfg.listenMode === "handsfree");
  show("wakeNameField", cfg.wakeWord !== false);
  show("sttCloudBox", cfg.sttSource !== "local");
  show("sttLocalBox", cfg.sttSource === "local");
  // hearing through OpenAI needs its key even when the voice is ElevenLabs or local, where that field is hidden
  show("sttKeyBox", !(cfg.voiceOn !== false && cloud && cfg.ttsCloud !== "elevenlabs"));
}

function keyNotes() {
  const k = cfg.hasKeys || {};
  note("openaiNote", k.openai ? "A key is saved." : "No key yet — get one at platform.openai.com.", k.openai ? "ok" : "bad");
  note("elevenNote", k.elevenlabs ? "A key is saved." : "No key yet — get one at elevenlabs.io.", k.elevenlabs ? "ok" : "bad");
  note("sttKeyNote", k.openai ? "Uses the OpenAI key you saved." : "No OpenAI key yet — hearing you through the cloud needs one.", k.openai ? "ok" : "bad");
}

async function saveNamedKey(name, inputId, noteId) {
  const v = $(inputId).value.trim();
  const ok = await window.pet.setKeyNamed(name, v);
  $(inputId).value = "";
  cfg.hasKeys = { ...(cfg.hasKeys || {}), [name]: !!v && ok !== false };
  keyNotes();
  if (!v) note(noteId || (name === "openai" ? "openaiNote" : "elevenNote"), "Key removed.", "ok");
}

function fillElevenSelect(list) {
  const sel = $("elevenVoice");
  sel.replaceChildren();
  if (!list.length) {
    const o = document.createElement("option");
    o.value = ""; o.textContent = tr("Press “Load my voices”");
    sel.append(o);
  }
  list.forEach((v) => {
    const o = document.createElement("option");
    o.value = v.id; o.textContent = v.name;
    sel.append(o);
  });
  sel.value = cfg.elevenVoice || (list[0] ? list[0].id : "");
}

function fillVoices() {
  const sel = $("voiceName");
  const list = window.speechSynthesis ? window.speechSynthesis.getVoices() : [];
  sel.replaceChildren();
  if (!list.length) {
    const o = document.createElement("option");
    o.textContent = tr("No Windows voices found");
    sel.append(o);
    return;
  }
  list.forEach((v) => {
    const o = document.createElement("option");
    o.value = v.name;
    o.textContent = `${v.name} — ${v.lang}`;
    if (v.name === cfg.voiceName) o.selected = true;
    sel.append(o);
  });
  if (!cfg.voiceName) sel.selectedIndex = 0;
}
if (window.speechSynthesis) window.speechSynthesis.onvoiceschanged = fillVoices;

$("voiceOn").addEventListener("change", async () => { await patch({ voiceOn: $("voiceOn").checked }); showVoice(); });
onSeg("voiceSource", async (v) => { await patch({ voiceSource: v }); segOn("sttSource", cfg.sttSource); });
onSeg("ttsCloud", (v) => patch({ ttsCloud: v }));
onSeg("ttsLocal", (v) => patch({ ttsLocal: v }));
onSeg("sttSource", (v) => patch({ sttSource: v }));
onSeg("listenMode", async (v) => {
  await patch({ listenMode: v });
  hotkeyNote(await window.pet.applyHotkey());
});

/** Say so when Windows would not hand over the shortcut; `told` also confirms a good one. */
function hotkeyNote(r, told) {
  if (!r || r.ok) {
    if (told) note("earNote", tr("Shortcut set to {hotkey}.", { hotkey: cfg.hotkey }), "ok");
    return;
  }
  note("earNote", r.detail
    ? tr("{hotkey} is not a shortcut Windows understands — try something like CommandOrControl+Shift+Space.", { hotkey: cfg.hotkey })
    : tr("Windows would not give up {hotkey}. Pick another combination.", { hotkey: cfg.hotkey }), "bad");
}

$("saveOpenai").onclick = () => saveNamedKey("openai", "openaiKey");
$("saveEleven").onclick = () => saveNamedKey("elevenlabs", "elevenKey");
$("saveSttOpenai").onclick = () => saveNamedKey("openai", "sttOpenaiKey", "sttKeyNote");

$("loadEleven").onclick = async () => {
  note("elevenNote", "Loading…");
  const r = await window.pet.elevenVoices();
  if (r.error) {
    return note("elevenNote", r.error === "no-eleven-key"
      ? "Save your ElevenLabs key first."
      : tr("ElevenLabs said no — {detail}.", { detail: r.detail || r.status || tr("check the key") }), "bad");
  }
  fillElevenSelect(r.voices);
  if (!cfg.elevenVoice && r.voices[0]) await patch({ elevenVoice: r.voices[0].id, elevenVoiceName: r.voices[0].name });
  note("elevenNote", r.voices.length === 1 ? tr("1 voice found.") : tr("{n} voices found.", { n: r.voices.length }), "ok");
};
$("elevenVoice").addEventListener("change", () => {
  const o = $("elevenVoice").selectedOptions[0];
  if (o && o.value) patch({ elevenVoice: o.value, elevenVoiceName: o.textContent });
});

const TEXT_FIELDS = ["ttsStyle", "ttsUrl", "ttsModel", "ttsServerVoice", "ttsKey", "piperExe", "piperModel",
  "wakeName", "sttUrl", "sttModel", "sttKey", "sttLanguage"];
TEXT_FIELDS.forEach((id) => $(id).addEventListener("change", () => patch({ [id]: $(id).value.trim() })));
["openaiVoice", "elevenModel", "voiceName", "sttCloudModel"].forEach((id) =>
  $(id).addEventListener("change", () => patch({ [id]: $(id).value })));
["moodVoice", "speakChatter", "bargeIn", "convoFast", "mouthFlap", "moodFx", "motionOn"].forEach((id) =>
  $(id).addEventListener("change", () => patch({ [id]: $(id).checked })));
$("wakeWord").addEventListener("change", async () => { await patch({ wakeWord: $("wakeWord").checked }); showVoice(); });
$("readReplies").addEventListener("change", () => patch({ readAloud: $("readReplies").checked ? "replies" : "spoken" }));

bindRange("ttsRate", "rateVal", (v) => patch({ ttsRate: v }), two);
bindRange("voicePitch", "pitchVal", (v) => patch({ voicePitch: v }), two);
bindRange("micSensitivity", "micVal", (v) => patch({ micSensitivity: v }));

$("pickPiper").onclick = async () => {
  const f = await window.pet.pickPath({ filters: [{ name: "Piper", extensions: ["exe"] }] });
  if (f) { $("piperExe").value = f; patch({ piperExe: f }); }
};
$("pickPiperModel").onclick = async () => {
  const f = await window.pet.pickPath({ filters: [{ name: "Piper voice", extensions: ["onnx"] }] });
  if (f) { $("piperModel").value = f; patch({ piperModel: f }); }
};

$("hotkey").addEventListener("change", async () => {
  await patch({ hotkey: $("hotkey").value.trim() });
  hotkeyNote(await window.pet.applyHotkey(), true);
});

$("testVoice").onclick = async () => {
  // save whatever is still being typed before it speaks
  const p = {};
  TEXT_FIELDS.forEach((id) => { p[id] = $(id).value.trim(); });
  ["openaiVoice", "elevenModel", "voiceName"].forEach((id) => { p[id] = $(id).value; });
  if ($("elevenVoice").value) p.elevenVoice = $("elevenVoice").value;
  await patch(p);
  note("voiceNote", cfg.ttsEngine === "off" ? "Speaking is switched off." : "Listen to your pet…");
  window.pet.testVoice();
};



/* --------------------------- poses from a sheet --------------------------- */
/* A ready-made sheet with every pose on it, cut up and checked before use. */

let candidates = [];      // [{ dataUrl, slot, bad }]

const readFile = (file) =>
  new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(new Error(tr("Could not read {name}.", { name: file.name })));
    r.readAsDataURL(file);
  });

function showPanel(which) {
  $("review").hidden = which !== "review";
}

/* ----------------------------- from a sheet ----------------------------- */

$("fromSheet").onclick = () => $("poseSheet").click();
$("poseSheet").onchange = async () => {
  const f = $("poseSheet").files[0];
  $("poseSheet").value = "";
  if (!f) return;
  showPanel(null);
  note("autoNote", "Taking the sheet apart…");
  try {
    const url = await readFile(f);
    const sprites = await window.posegen.sliceSheet(url, { tolerance: Number($("tol").value) || 46 });
    if (!sprites.length) {
      return note("autoNote", "No separate poses were found. The sheet needs a plain, even background behind every pose.", "bad");
    }
    candidates = sprites.map((sp, i) => ({ dataUrl: sp.dataUrl, slot: SLOTS[i] ? SLOTS[i].key : "skip" }));
    note("autoNote", sprites.length === 1 ? tr("Found 1 pose.") : tr("Found {n} poses.", { n: sprites.length }), "ok");
    drawReview();
  } catch (e) {
    note("autoNote", e.message || "That sheet would not open.", "bad");
  }
};

/* ------------------------------- review ------------------------------- */

function drawReview() {
  const host = $("reviewGrid");
  host.replaceChildren();
  candidates.forEach((c, i) => {
    const card = document.createElement("div");
    card.className = "pose";

    const box = document.createElement("div");
    box.className = "box";
    if (c.dataUrl) {
      const img = document.createElement("img");
      img.src = c.dataUrl;
      box.append(img);
    } else {
      const bad = document.createElement("div");
      bad.className = "bad";
      bad.textContent = c.bad || tr("failed");
      box.append(bad);
    }
    card.append(box);

    const sel = document.createElement("select");
    SLOTS.forEach((s) => {
      const o = document.createElement("option");
      o.value = s.key;
      o.textContent = tr(s.label);
      if (s.key === c.slot) o.selected = true;
      sel.append(o);
    });
    const skip = document.createElement("option");
    skip.value = "skip";
    skip.textContent = tr("Leave out");
    if (c.slot === "skip" || !c.dataUrl) skip.selected = true;
    sel.append(skip);
    sel.disabled = !c.dataUrl;
    sel.onchange = () => { candidates[i].slot = sel.value; };
    card.append(sel);

    host.append(card);
  });
  showPanel("review");
}

$("discardPoses").onclick = () => {
  candidates = [];
  showPanel(null);
  note("autoNote", "");
};

$("applyPoses").onclick = async () => {
  const poses = { ...cfg.poses };
  let n = 0;
  for (const c of candidates) {
    if (!c.dataUrl || c.slot === "skip") continue;
    const slot = SLOTS.find((s) => s.key === c.slot);
    poses[c.slot] = slot && slot.multi ? [c.dataUrl] : c.dataUrl;
    n++;
  }
  if (!n) return note("autoNote", "Nothing was assigned to a slot.", "bad");
  await patch({ poses });
  candidates = [];
  showPanel(null);
  buildPoses();
  note("autoNote", n === 1 ? tr("1 slot filled.") : tr("{n} slots filled.", { n }), "ok");
};


/* ------------------------- reminders and focus ------------------------- */

const lang = () => (I18N.lang === "id" ? "id" : "en");

async function refreshReminders(list) {
  const items = list || await window.pet.remindersList?.().catch(() => []) || [];
  const host = $("reminderList");
  host.replaceChildren();
  items.forEach((r) => {
    const row = document.createElement("div");
    row.className = "fact";
    const when = document.createElement("span");
    when.className = "when";
    when.textContent = When.describe(r.at, lang()) + (r.repeat === "daily" ? " ↻" : "");
    if (r.repeat === "daily") when.title = tr("every day");
    const t = document.createElement("span");
    t.textContent = r.text || tr("(no words)");
    const x = document.createElement("button");
    x.textContent = "×";
    x.title = tr("Delete this reminder");
    x.onclick = async () => { await window.pet.remindersRemove(r.id); refreshReminders(); };
    row.append(when, t, x);
    host.append(row);
  });
  if (!items.length) note("remNote", "No reminders yet.");
  else if ($("remNote").textContent === tr("No reminders yet.")) note("remNote", "");
}
window.pet.onReminders?.((list) => refreshReminders(list));

function defaultRemAt() {
  // the next full hour, as datetime-local wants it
  const d = new Date(Date.now() + 3600000);
  d.setMinutes(0, 0, 0);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:00`;
}
$("remAt").value = defaultRemAt();

$("remAdd").onclick = async () => {
  const text = $("remText").value.trim();
  const v = $("remAt").value;
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(v);
  if (!m) return note("remNote", "Pick a date and time first.", "bad");
  const at = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime();
  const r = await window.pet.remindersAdd({ text, at, repeat: $("remDaily").checked ? "daily" : null });
  if (!r || r.error) {
    return note("remNote", r && r.error === "past" ? "That time has already gone." :
                           r && r.error === "full" ? "That is the most reminders it can keep." : "That reminder could not be saved.", "bad");
  }
  $("remText").value = "";
  $("remDaily").checked = false;
  note("remNote", tr("Set for {when}.", { when: When.describe(r.item.at, lang()) }), "ok");
  refreshReminders();
};

bindRange("focusMinutes", "focusVal", (v) => patch({ focusMinutes: v }));
bindRange("breakMinutes", "breakVal", (v) => patch({ breakMinutes: v }));
$("reminderNotify").addEventListener("change", () => patch({ reminderNotify: $("reminderNotify").checked }));

/* ---------------------------- character packs ---------------------------- */

$("avoidTopics").addEventListener("change", () => patch({ avoidTopics: $("avoidTopics").value.trim() }));

function packProblem(r) {
  const d = r.detail ? ` (${r.detail})` : "";
  switch (r.error) {
    case "not-zip": case "corrupt": return tr("That file is not a working pack") + d + ".";
    case "too-big": case "too-many": return tr("That pack is too big") + d + ".";
    case "no-manifest": case "bad-manifest": case "bad-format": return tr("That pack's pack.json has a problem") + d + ".";
    case "missing-image": case "bad-image": case "no-idle": return tr("A picture in that pack has a problem") + d + ".";
    default: return tr("That did not work") + d + ".";
  }
}

async function refreshPacks() {
  const list = await window.pet.packsList?.().catch(() => []) || [];
  const host = $("packList");
  host.replaceChildren();
  $("packCurrent").textContent = cfg.packName
    ? tr("Wearing the pack “{name}”.", { name: cfg.packName })
    : tr("Your own character — made here in Settings.");
  for (const p of list) {
    const card = document.createElement("div");
    card.className = "pack" + (p.current ? " current" : "");
    const pic = document.createElement("div");
    pic.className = "pic";
    if (p.preview) { const img = document.createElement("img"); img.src = p.preview; img.alt = ""; pic.append(img); }
    else pic.textContent = "?";
    const info = document.createElement("div");
    info.className = "info";
    const b = document.createElement("b");
    b.textContent = p.previous ? tr("Your previous character") : p.name;
    info.append(b);
    if (p.broken) info.append(document.createTextNode(tr("Could not be read.")));
    else {
      const by = [p.author && tr("by {who}", { who: p.author }), p.license, p.version && "v" + p.version].filter(Boolean).join(" · ");
      if (!p.previous && by) info.append(document.createTextNode(by));
      if (p.description) { const d = document.createElement("div"); d.className = "desc"; d.textContent = p.description; info.append(d); }
    }
    const acts = document.createElement("div");
    acts.className = "acts";
    const use = document.createElement("button");
    use.className = "use";
    use.textContent = p.current ? tr("In use") : p.previous ? tr("Switch back") : tr("Use");
    use.disabled = !!p.current || !!p.broken;
    use.onclick = async () => {
      const r = p.previous ? await window.pet.packsRestore() : await window.pet.packsApply(p.id);
      if (r.error) return note("packNote", packProblem(r), "bad");
      cfg = { ...cfg, ...(await window.pet.getState()) };
      fill();
      buildPoses();
      note("packNote", tr("{name} is here.", { name: r.name }), "ok");
      refreshPacks();
    };
    const del = document.createElement("button");
    del.textContent = tr("Delete");
    del.onclick = async () => {
      if (!confirm(tr("Delete the pack “{name}” from this PC?", { name: p.previous ? tr("Your previous character") : p.name }))) return;
      await window.pet.packsRemove(p.id);
      refreshPacks();
    };
    acts.append(use, del);
    info.append(acts);
    card.append(pic, info);
    host.append(card);
  }
}

$("packInstall").onclick = async () => {
  const r = await window.pet.packsImport();
  if (!r || r.cancelled) return;
  if (r.error) return note("packNote", packProblem(r), "bad");
  note("packNote", tr(r.replaced ? "Updated “{name}”. Press Use to put it on." : "Installed “{name}”. Press Use to put it on.", { name: r.pack.name }), "ok");
  refreshPacks();
};

$("packExport").onclick = async () => {
  const r = await window.pet.packsExport({});
  if (!r || r.cancelled) return;
  if (r.error) return note("packNote", r.error === "no-idle" ? "Give it a resting pose first — a pack needs at least that one." : packProblem(r), "bad");
  note("packNote", tr("Saved to {file}. Send that file to share your character.", { file: r.file }), "ok");
};


/* ------------------------- how it moves, chat look ------------------------- */

onSeg("movement", (v) => patch({ movement: v }));
onSeg("chatTheme", (v) => patch({ chatTheme: v }));

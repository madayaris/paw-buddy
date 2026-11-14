const {
  app, BrowserWindow, ipcMain, screen, Tray, Menu,
  nativeImage, dialog, safeStorage, shell, globalShortcut, session, clipboard,
  Notification, powerMonitor,
} = require("electron");
const path = require("path");
const fs = require("fs");
const { spawn } = require("child_process");
const I18N = require("./renderer/i18n.js");     // the same dictionary the windows use
const tr = (s, v) => { I18N.setLang(store.uiLang); return I18N.t(s, v); };

/* ------------------------------------------------------------------ *
 *  Desk Pet — main process
 *  Owns: the see-through overlay window, the tray, settings storage,
 *  the API key, and every call to Anthropic (kept out of the renderer
 *  so there is no CORS dance and the key never enters a web page).
 * ------------------------------------------------------------------ */

const STORE_FILE = () => path.join(app.getPath("userData"), "store.json");
const KEY_FILE = () => path.join(app.getPath("userData"), "key.bin");

const DEFAULTS = {
  uiLang: "",               // en | id; blank follows the Windows display language on first run
  name: "Biscuit",
  size: 150,
  persona: "warm",          // the old three-way manner; kept so older settings still read
  personality: "",          // free text — who the pet is and how it talks
  ownerName: "",            // what it calls you
  webSearch: true,          // let Claude look things up online (Anthropic only)
  memoryOn: true,           // remember things about you between chats
  floorOffset: 6,          // px above the bottom of the work area
  displayId: null,          // null = primary display

  chatter: true,            // jokes / advice while idle
  chatterMinutes: 8,
  quietStart: 23,           // no chatter between these hours
  quietEnd: 7,

  sleepAfterMinutes: 30,    // nap when nothing happens
  dailyTokenBudget: 150000, // 0 = unlimited
  taskModel: "claude-sonnet-5-5",
  chatterModel: "claude-haiku-4-5-20251001",

  provider: "anthropic",    // "anthropic" | "local"
  localUrl: "http://127.0.0.1:11434/v1",
  localModel: "",
  localKey: "",
  chatterLocal: false,      // idle chatter on the local model, work on Anthropic
  fallbackLocal: false,     // when the budget runs out, keep going locally
  autoStartServers: true,   // start Ollama / LM Studio / ComfyUI with the pet, keep the model loaded

  // drawing
  imageGen: false,
  comfyStart: "",           // ComfyUI's run_nvidia_gpu.bat (or main.py / .exe), found or picked
  comfySearchedAt: 0,
  comfyUrl: "http://127.0.0.1:8188",
  comfyModel: "",
  imgWidth: 1024,
  imgHeight: 1024,
  imgSteps: 30,
  imgCfg: 4.5,
  imgSampler: "dpmpp_2m_sde",
  imgScheduler: "karras",
  imgHires: false,          // second pass: 1.5× bigger and sharper, roughly twice as slow
  imgArch: "sdxl",          // sdxl | flux
  fluxUnet: "",
  fluxT5: "",
  fluxClipL: "",
  fluxVae: "",
  fluxGuidance: 3.5,
  fluxDtype: "default",
  // poses from one photo (posegen.js)
  poseEngine: "",           // chosen on the first run, from what ComfyUI offers
  poseSteps: 20,
  poseDenoise: 0.6,         // img2img only: higher moves further from the photo
  poseTolerance: 46,        // how much of the sheet background to erase
  imgNegative: "blurry, low quality, watermark, text, extra limbs, deformed",
  freeTextModel: true,

  // short clips, via WAN 2.2 TI2V 5B
  videoGen: false,
  wanUnet: "",
  wanClip: "",
  wanVae: "",
  vidWidth: 640,
  vidHeight: 352,
  vidLength: 49,
  vidFps: 24,
  vidSteps: 20,
  vidCfg: 5,
  vidShift: 8,
  vidNegative: "blurry, low quality, distorted, watermark, text, static",

  // workshop + updates
  projectPath: "",
  updateUrl: "",
  autoCheckUpdates: true,
  lastUpdateCheck: 0,

  // voice — mouth
  voiceOn: true,            // speak out loud at all
  voiceSource: "local",     // cloud | local: the one switch; the ears follow it unless changed there
  ttsCloud: "openai",       // openai | elevenlabs
  ttsLocal: "system",       // system | server | piper
  ttsEngine: "system",      // worked out from the three above; what the pet actually uses
  voiceName: "",            // a Windows voice
  voicePitch: 1,            // Windows voices only
  ttsRate: 1,
  openaiVoice: "coral",
  openaiTtsModel: "gpt-4o-mini-tts",
  ttsStyle: "",             // extra speaking directions for OpenAI voices
  moodVoice: true,          // the tone of voice follows its mood (OpenAI voices)
  elevenVoice: "",          // an ElevenLabs voice_id
  elevenModel: "eleven_flash_v2_5",
  ttsUrl: "http://localhost:8880/v1",   // a neural speech server on this PC (Kokoro-FastAPI, Speaches…)
  ttsModel: "kokoro",
  ttsServerVoice: "af_heart",
  ttsKey: "",
  piperExe: "",
  piperModel: "",
  readAloud: "replies",     // replies: read every reply · spoken: only when you talk to it
  speakChatter: false,      // read idle chatter out loud too

  // voice — ears
  listenMode: "ptt",        // off | ptt | handsfree
  hotkey: "CommandOrControl+Shift+Space",
  wakeWord: true,           // hands-free only answers when its name comes first
  wakeName: "",             // blank uses its name
  bargeIn: false,           // talking over it stops it (headphones recommended)
  micSensitivity: 3,        // 1 quiet room … 6 noisy room
  sttSource: "cloud",       // cloud (OpenAI) | local (a Whisper server on this PC)
  sttCloudModel: "gpt-4o-mini-transcribe",
  sttUrl: "http://localhost:8000/v1",
  sttModel: "Systran/faster-whisper-small",
  sttKey: "",
  sttLanguage: "",
  convoFast: false,         // voice chat on the quicker chatter model

  // looks
  mouthFlap: true,          // flip between the Talking and Resting photos while it speaks
  moodFx: true,             // hearts, sparkles and the like

  // reminders and the focus timer (daily.js)
  focusMinutes: 25,
  breakMinutes: 5,
  reminderNotify: true,     // a Windows notification as well as the pet saying it

  // the character pack in use (packs.js); blank: made by hand in Settings
  packId: "",
  packName: "",
  avoidTopics: "",          // things the pet steers away from, one per line

  launchOnStartup: false,
  statsOn: false,           // count days, minutes, chats… on this PC (never content); off until switched on
  poses: { idle: null, walk: [], think: null, talk: null, sleep: null, excited: null, happy: null, sad: null, surprised: null },
  usage: { day: "", tokens: 0 },
};

let store = { ...DEFAULTS };
let extras = null;
let memory = null;
let diag = null;           // logs\errors.log and the opt-in usage counts (diag.js)
let services = null;        // local servers started with the pet (services.js)
let daily = null;           // reminders and the focus timer (daily.js)
let petWin = null;
let settingsWin = null;
let tray = null;
let workshopWin = null;
let cursorTimer = null;
let hitboxes = [];
let clickThrough = true;
let sleeping = false;
let convoOn = false;

/* ------------------------------- store ------------------------------- */

/* Drawing settings tuned for Juggernaut XL (its Civitai page recommends DPM++ 2M SDE,
   30–40 steps, CFG 3–6, and starting with an empty negative prompt). Applied once to
   settings saved before this change; fresh installs already start from DEFAULTS. */
const DRAW_TUNING = 1;
const TUNED_SDXL = {
  imgSteps: 30, imgCfg: 4.5, imgSampler: "dpmpp_2m_sde", imgScheduler: "karras",
  imgNegative: "", imgHires: true,
};

/* The brain upgrade: newer Claude models, and the old Warm/Brisk/Goofy choice
   turned into an editable personality. Applied once to older settings. */
const BRAIN_TUNING = 1;
const NEWER_MODEL = {
  "claude-sonnet-5": "claude-sonnet-5-5",
  "claude-opus-5": "claude-opus-5-5",
};
const PERSONA_TEXT = {
  warm: "Warm and encouraging, the way a good friend talks. Playful when the moment allows, steady when things are hard.",
  brisk: "Efficient and plain. Almost no small talk, a dry sense of humour at most.",
  goofy: "Playful and a little silly, quick with a joke, but never wrong about the facts.",
};

/* The voice upgrade (1.5): one Cloud / Local switch instead of two half-wired settings
   pages. Older settings are read the way the app was really behaving, then tidied. */
const VOICE_TUNING = 1;
const LEGACY_VOICE_KEYS = ["voiceOut", "voiceIn", "voiceRate", "speakReplies", "ttsVoice", "sttLang"];

function migrateVoice(raw) {
  const s = store;
  const eng = raw.ttsEngine || "system";
  s.voiceOn = eng !== "off";
  if (raw.voiceOut === "server") {
    s.voiceSource = "local"; s.ttsLocal = "server";
    if (raw.ttsVoice) s.ttsServerVoice = raw.ttsVoice;
  } else {
    s.ttsUrl = DEFAULTS.ttsUrl; s.ttsModel = DEFAULTS.ttsModel;   // never set up; start from Kokoro's defaults
    if (eng === "openai") { s.voiceSource = "cloud"; s.ttsCloud = "openai"; if (raw.ttsVoice) s.openaiVoice = raw.ttsVoice; }
    else if (eng === "elevenlabs") { s.voiceSource = "cloud"; s.ttsCloud = "elevenlabs"; if (raw.ttsVoice) s.elevenVoice = raw.ttsVoice; }
    else if (eng === "piper") { s.voiceSource = "local"; s.ttsLocal = "piper"; }
    else { s.voiceSource = "local"; s.ttsLocal = "system"; }
  }
  s.ttsRate = Number(raw.ttsRate ?? raw.voiceRate ?? 1) || 1;
  if (raw.readAloud === "none" || raw.readAloud === "off") s.readAloud = "spoken";
  else s.readAloud = "replies";
  s.speakChatter = raw.readAloud === "all" && raw.speakChatter !== false;
  if (typeof raw.wakeWord === "string") { s.wakeName = raw.wakeWord; s.wakeWord = true; }

  const url = String(raw.sttUrl || "");
  if (!url || /api\.openai\.com/i.test(url)) {
    s.sttSource = "cloud";
    if (/^(gpt-4o|whisper-1)/i.test(raw.sttModel || "")) s.sttCloudModel = raw.sttModel;
    s.sttUrl = DEFAULTS.sttUrl; s.sttModel = DEFAULTS.sttModel;
  } else {
    s.sttSource = "local";
  }
  s.sttLanguage = raw.sttLanguage || raw.sttLang || "";
  for (const k of LEGACY_VOICE_KEYS) delete s[k];
  s.voiceTuning = VOICE_TUNING;
}

/** The engine the pet speaks with follows from three settings. */
function deriveVoice() {
  store.ttsEngine = !store.voiceOn ? "off" : store.voiceSource === "cloud" ? store.ttsCloud : store.ttsLocal;
}

function loadStore() {
  try {
    const text = fs.readFileSync(STORE_FILE(), "utf8");
    const raw = JSON.parse(text);
    store = { ...DEFAULTS, ...raw };
    store.poses = { ...DEFAULTS.poses, ...(store.poses || {}) };
    store.usage = { ...DEFAULTS.usage, ...(store.usage || {}) };
    if ((store.drawTuning || 0) < DRAW_TUNING) {
      if (store.imgArch !== "flux") Object.assign(store, TUNED_SDXL); // FLUX shares steps/sampler keys
      store.drawTuning = DRAW_TUNING;
      saveStore();
    }
    if ((store.brainTuning || 0) < BRAIN_TUNING) {
      store.taskModel = NEWER_MODEL[store.taskModel] || store.taskModel;
      store.chatterModel = NEWER_MODEL[store.chatterModel] || store.chatterModel;
      if (!store.personality) store.personality = PERSONA_TEXT[store.persona] || PERSONA_TEXT.warm;
      store.brainTuning = BRAIN_TUNING;
      saveStore();
    }
    if ((store.voiceTuning || 0) < VOICE_TUNING) {
      migrateVoice(raw);
      saveStore();
    }
    // WAN 2.2 files once picked in the FLUX slots belong to the clip settings
    if (!store.wanUnet && /wan/i.test(store.fluxUnet || "") && store.imgArch !== "flux") {
      store.wanUnet = store.fluxUnet;
      store.wanClip = [store.fluxT5, store.fluxClipL].find((f) => /umt5/i.test(f || "")) || store.wanClip;
      store.wanVae = /wan/i.test(store.fluxVae || "") ? store.fluxVae : store.wanVae;
      store.fluxUnet = "";
      if (/umt5/i.test(store.fluxT5 || "")) store.fluxT5 = "";
      if (/umt5/i.test(store.fluxClipL || "")) store.fluxClipL = "";
      if (/wan/i.test(store.fluxVae || "")) store.fluxVae = "";
      saveStore();
    }
  } catch {
    store = { ...DEFAULTS, drawTuning: DRAW_TUNING, brainTuning: BRAIN_TUNING, voiceTuning: VOICE_TUNING, personality: PERSONA_TEXT.warm };
  }
  if (store.uiLang !== "en" && store.uiLang !== "id") {
    let loc = "";
    try { loc = app.getPreferredSystemLanguages?.()[0] || app.getLocale() || ""; } catch {}
    store.uiLang = /^(id|in)\b/i.test(loc) ? "id" : "en";
    saveStore();
  }
  deriveVoice();
}

let saveTimer = null;
function saveStore() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      fs.mkdirSync(path.dirname(STORE_FILE()), { recursive: true });
      fs.writeFileSync(STORE_FILE(), JSON.stringify(store));
    } catch (e) {
      console.error("could not save settings:", e.message);
    }
  }, 250);
}

function broadcast(channel, payload) {
  for (const w of [petWin, settingsWin, workshopWin]) {
    if (w && !w.isDestroyed()) w.webContents.send(channel, payload);
  }
}

/* ------------------------------ api keys ------------------------------ */
/* One encrypted file holding every key: anthropic, openai, elevenlabs. */

const KEYS_FILE = () => path.join(app.getPath("userData"), "keys.bin");
let keysCache = null;

function decode(buf) {
  const s = buf.toString("utf8");
  return s.startsWith("plain:") ? s.slice(6) : safeStorage.decryptString(buf);
}

function writeKeys(obj) {
  const s = JSON.stringify(obj);
  fs.mkdirSync(path.dirname(KEYS_FILE()), { recursive: true });
  if (safeStorage.isEncryptionAvailable()) fs.writeFileSync(KEYS_FILE(), safeStorage.encryptString(s));
  else fs.writeFileSync(KEYS_FILE(), Buffer.from("plain:" + s, "utf8"));
  keysCache = obj;
}

function readKeys() {
  if (keysCache) return keysCache;
  let obj = {};
  try {
    obj = JSON.parse(decode(fs.readFileSync(KEYS_FILE())));
  } catch {
    // migrate the single-key file from 1.0
    try {
      const k = decode(fs.readFileSync(KEY_FILE()));
      if (k) { obj = { anthropic: k }; writeKeys(obj); fs.rmSync(KEY_FILE(), { force: true }); }
    } catch {}
  }
  keysCache = obj;
  return obj;
}

function readKey(name = "anthropic") {
  return readKeys()[name] || null;
}

function saveKey(value, name = "anthropic") {
  try {
    const k = { ...readKeys() };
    if (value) k[name] = value; else delete k[name];
    writeKeys(k);
    return true;
  } catch (e) {
    console.error("could not save the key:", e.message);
    return false;
  }
}

/* ----------------------------- token budget ----------------------------- */

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

function rollDay() {
  if (store.usage.day !== today()) {
    store.usage = { day: today(), tokens: 0 };
    saveStore();
  }
}

function budgetLeft() {
  rollDay();
  if (!store.dailyTokenBudget) return Infinity;
  return store.dailyTokenBudget - store.usage.tokens;
}

function spend(usage) {
  rollDay();
  const n = (usage?.input_tokens || 0) + (usage?.output_tokens || 0);
  store.usage.tokens += n;
  saveStore();
  broadcast("usage", { tokens: store.usage.tokens, budget: store.dailyTokenBudget });
  if (budgetLeft() <= 0 && !store.fallbackLocal) broadcast("force-sleep", { reason: "budget" });
}

/* -------------------------------- api -------------------------------- */
/* Two brains. Anthropic over the network, or any OpenAI-compatible server
   running on this machine (Ollama, LM Studio, llama.cpp, Jan). */

async function withTimeout(ms, run) {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), ms);
  try { return await run(c.signal); } finally { clearTimeout(t); }
}

async function callAnthropic({ system, messages, model, maxTokens = 1000, cheap = false }) {
  const key = readKey();
  if (!key) return { error: "no-key" };
  if (budgetLeft() <= 0) return { error: "budget" };

  try {
    const res = await withTimeout(120000, (signal) =>
      fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        signal,
        headers: {
          "content-type": "application/json",
          "x-api-key": key,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: model || (cheap ? store.chatterModel : store.taskModel),
          max_tokens: maxTokens,
          system,
          messages,
        }),
      })
    );

    if (res.status === 429) {
      const wait = Number(res.headers.get("retry-after") || 60);
      return { error: "rate-limit", seconds: wait };
    }
    if (res.status === 401) return { error: "bad-key" };
    if (!res.ok) {
      let detail = "";
      try { detail = (await res.json())?.error?.message || ""; } catch {}
      return { error: "http", status: res.status, detail };
    }

    const data = await res.json();
    spend(data.usage);
    const text = (data.content || [])
      .filter((b) => b.type === "text")
      .map((b) => b.text)
      .join("\n")
      .trim();
    return { text };
  } catch (e) {
    return { error: e.name === "AbortError" ? "slow" : "network", detail: e.message };
  }
}

/* ------------------------------ local model ------------------------------ */

/* Windows answers "localhost" with the IPv6 address first, while Ollama, Kokoro and
   Whisper servers listen on 127.0.0.1 only — so "localhost" quietly reached nothing. */
const ipv4Loopback = (u) => u.replace(/^(https?:\/\/)localhost(?=[:/]|$)/i, "$1127.0.0.1");

function localBase() {
  let u = String(store.localUrl || "").trim().replace(/\/+$/, "");
  if (!u) return "";
  if (!/^https?:\/\//i.test(u)) u = "http://" + u;
  if (!/\/v1$/.test(u)) u += "/v1";
  return ipv4Loopback(u);
}

const localHeaders = () => ({
  "content-type": "application/json",
  ...(store.localKey ? { authorization: "Bearer " + store.localKey } : {}),
});

/** Anthropic-shaped blocks -> the OpenAI chat shape every local server speaks. */
function toOpenAI(system, messages) {
  const out = system ? [{ role: "system", content: system }] : [];
  for (const m of messages) {
    const parts = [];
    let pdfs = 0;
    for (const b of m.content || []) {
      if (b.type === "text") parts.push({ type: "text", text: b.text });
      else if (b.type === "image") {
        parts.push({
          type: "image_url",
          image_url: { url: `data:${b.source.media_type};base64,${b.source.data}` },
        });
      } else if (b.type === "document") pdfs++;
    }
    if (pdfs) {
      parts.push({
        type: "text",
        text: `[${pdfs} PDF was attached. A local model cannot read PDF files — say so plainly instead of guessing at the contents.]`,
      });
    }
    const onlyText = parts.every((p) => p.type === "text");
    out.push({
      role: m.role,
      content: onlyText ? parts.map((p) => p.text).join("\n\n") : parts,
    });
  }
  return out;
}

/* Local models trained as coding agents (Qwen coder builds and the like) sometimes
   "call" tools that do not exist here, writing <tool_call> or <function=…> blocks
   as plain text. The pet has no tools, so say so up front and strip any that slip out. */
const LOCAL_NO_TOOLS =
  "You have no tools: you cannot run commands or code, and you cannot open files. " +
  "Never write tool calls such as <tool_call> or <function=...>. Answer in plain words. " +
  "If an image was attached and you cannot see it, say so plainly.";

const NO_TOOLS_REPLY =
  "I tried to run a command, but I can't do that here. If you sent me a picture, " +
  "my local model may not be able to see it. A vision model like qwen2.5vl can, or switch me to Claude.";

function stripFakeToolCalls(text) {
  return String(text)
    .replace(/<tool_call>[\s\S]*?(?:<\/tool_call>|$)/gi, "")
    .replace(/<function=[\s\S]*?(?:<\/function>|$)/gi, "")
    .replace(/<\/?tool_call>/gi, "")
    .trim();
}

async function callLocalOnce({ system, messages, maxTokens = 1000, timeout = 180000 }) {
  const base = localBase();
  if (!base || !store.localModel) return { error: "local-unset" };
  system = (system ? system + "\n\n" : "") + LOCAL_NO_TOOLS;
  try {
    const res = await withTimeout(timeout, (signal) =>
      fetch(base + "/chat/completions", {
        method: "POST",
        signal,
        headers: localHeaders(),
        body: JSON.stringify({
          model: store.localModel,
          messages: toOpenAI(system, messages),
          max_tokens: maxTokens,
          temperature: 0.7,
          reasoning_effort: "none",
          stream: false,
        }),
      })
    );
    if (!res.ok) {
      let detail = "";
      try {
        const j = await res.json();
        detail = j?.error?.message || j?.error || "";
      } catch {}
      return { error: "local-http", status: res.status, detail: String(detail).slice(0, 220) };
    }
    const data = await res.json();
    let text = data?.choices?.[0]?.message?.content ?? "";
    if (Array.isArray(text)) text = text.map((p) => p?.text || "").join("");
    // reasoning models leak their scratchpad; the pet should not read it out loud
    text = String(text).replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
    // …and coder models leak pretend tool calls; the pet has none to run
    const triedTool = /<tool_call>|<function=/i.test(text);
    text = stripFakeToolCalls(text);
    if (!text && triedTool) text = NO_TOOLS_REPLY;
    return text ? { text, local: true } : { error: "local-empty" };
  } catch (e) {
    return { error: e.name === "AbortError" ? "local-slow" : "local-down", detail: e.message };
  }
}

/** Nothing listening? Start the local server (once) and ask again, instead of
    telling the user to go and open Ollama themselves. */
async function withLocalServer(ask, onStatus) {
  let r = await ask();
  if (r.error === "local-down" && services?.mayStartLocal()) {
    onStatus?.("starting-local");
    if (await services.ensureLocal("a message found it stopped")) r = await ask();
  }
  return r;
}
const callLocal = (opts) => withLocalServer(() => callLocalOnce(opts));

/* ------------------------------- streaming ------------------------------- */
/* Replies arrive a few words at a time, so the bubble starts filling (and,
   later, the voice starts talking) long before the whole answer is written. */

const { readSSE, LocalText } = require("./stream.js");

function webSearchTool() {
  let timezone = "";
  try { timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch {}
  const tool = { type: "web_search_20250305", name: "web_search", max_uses: 3 };
  if (timezone) tool.user_location = { type: "approximate", timezone };
  return tool;
}

/** onText(piece) gets each new piece of visible text; onStatus("searching") when it goes online.
    signal: aborting it stops the reply where it is (the pet was talked over). */
async function streamAnthropic({ system, messages, model, maxTokens = 1000, cheap = false, search = false }, onText, onStatus, signal) {
  const key = readKey();
  if (!key) return { error: "no-key" };
  if (budgetLeft() <= 0) return { error: "budget" };
  if (signal?.aborted) return { error: "cancelled", text: "" };

  const body = {
    model: model || (cheap ? store.chatterModel : store.taskModel),
    max_tokens: maxTokens,
    system,
    messages,
    stream: true,
  };
  if (search) body.tools = [webSearchTool()];

  const c = new AbortController();
  const timer = setTimeout(() => c.abort(), 180000);
  const onAbort = () => c.abort();
  signal?.addEventListener("abort", onAbort);
  let text = "", spent = false;
  const usage = { input_tokens: 0, output_tokens: 0 };
  try {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      signal: c.signal,
      headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
      body: JSON.stringify(body),
    });

    if (res.status === 429) return { error: "rate-limit", seconds: Number(res.headers.get("retry-after") || 60) };
    if (res.status === 401) return { error: "bad-key" };
    if (!res.ok) {
      let detail = "";
      try { detail = (await res.json())?.error?.message || ""; } catch {}
      // web search can be switched off for an organisation, or missing on a model: answer without it
      if (search && (res.status === 400 || res.status === 403)) {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        return streamAnthropic({ system, messages, model, maxTokens, cheap, search: false }, onText, onStatus, signal);
      }
      return { error: "http", status: res.status, detail };
    }

    let afterTool = false, failure = null, searches = 0;
    const sources = [];
    const addSource = (url, title) => {
      if (url && !sources.some((s) => s.url === url)) sources.push({ url, title: String(title || url).slice(0, 140) });
    };

    await readSSE(res.body, (ev) => {
      switch (ev.type) {
        case "message_start":
          usage.input_tokens = ev.message?.usage?.input_tokens || 0;
          break;
        case "content_block_start": {
          const b = ev.content_block || {};
          if (b.type === "server_tool_use") { searches++; afterTool = true; onStatus && onStatus("searching"); }
          if (b.type === "web_search_tool_result") afterTool = true;
          break;
        }
        case "content_block_delta": {
          const d = ev.delta || {};
          if (d.type === "text_delta" && d.text) {
            let piece = d.text;
            // the answer after a search is a new paragraph, not a continuation of "let me check"
            if (afterTool && text && !/\s$/.test(text)) piece = "\n\n" + piece;
            afterTool = false;
            text += piece;
            onText && onText(piece);
          } else if (d.type === "citations_delta" && d.citation) {
            addSource(d.citation.url, d.citation.title);
          }
          break;
        }
        case "message_delta":
          if (ev.usage?.output_tokens) usage.output_tokens = ev.usage.output_tokens;
          break;
        case "error":
          failure = ev.error || { message: "stream error" };
          return false;
      }
      return true;
    });

    spend(usage);
    spent = true;
    if (failure && !text) {
      return failure.type === "overloaded_error"
        ? { error: "http", status: 529, detail: "Anthropic is overloaded right now" }
        : { error: "http", detail: failure.message || "" };
    }
    return { text: text.trim(), sources, searches };
  } catch (e) {
    if (signal?.aborted) {
      // stopped part-way: the tokens up to here still count against today's budget
      if (!spent && usage.input_tokens) spend({ input_tokens: usage.input_tokens, output_tokens: Math.ceil(text.length / 4) });
      return { error: "cancelled", text: text.trim() };
    }
    return { error: e.name === "AbortError" ? "slow" : "network", detail: e.message };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

async function streamLocalOnce({ system, messages, maxTokens = 1000, timeout = 180000 }, onText, signal) {
  const base = localBase();
  if (!base || !store.localModel) return { error: "local-unset" };
  if (signal?.aborted) return { error: "cancelled", text: "" };
  system = (system ? system + "\n\n" : "") + LOCAL_NO_TOOLS;

  const c = new AbortController();
  const timer = setTimeout(() => c.abort(), timeout);
  const onAbort = () => c.abort();
  signal?.addEventListener("abort", onAbort);
  const lt = new LocalText();
  try {
    const res = await fetch(base + "/chat/completions", {
      method: "POST",
      signal: c.signal,
      headers: localHeaders(),
      body: JSON.stringify({
        model: store.localModel,
        messages: toOpenAI(system, messages),
        max_tokens: maxTokens,
        temperature: 0.7,
        reasoning_effort: "none",
        stream: true,
      }),
    });
    if (!res.ok) {
      let detail = "";
      try { const j = await res.json(); detail = j?.error?.message || j?.error || ""; } catch {}
      return { error: "local-http", status: res.status, detail: String(detail).slice(0, 220) };
    }

    await readSSE(res.body, (ev) => {
      const piece = ev?.choices?.[0]?.delta?.content;
      if (typeof piece === "string" && piece) {
        const fresh = lt.push(piece);
        if (fresh && onText) onText(fresh);
      }
      return true;
    });

    let text = lt.final();
    if (!text && /<tool_call>|<function=/i.test(lt.raw)) text = NO_TOOLS_REPLY;
    return text ? { text, local: true } : { error: "local-empty" };
  } catch (e) {
    if (signal?.aborted) return { error: "cancelled", text: lt.final(), local: true };
    return { error: e.name === "AbortError" ? "local-slow" : "local-down", detail: e.message };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

const streamLocal = (opts, onText, signal, onStatus) =>
  withLocalServer(() => streamLocalOnce(opts, onText, signal), onStatus);

/** Same routing as respond(), but streamed. */
async function respondStream(payload, onText, onStatus, signal) {
  const cheap = !!payload.cheap;
  const timeout = cheap ? 90000 : 180000;
  const search = !cheap && !!payload.search && !!store.webSearch;

  if (store.provider === "local") return streamLocal({ ...payload, timeout }, onText, signal, onStatus);

  if (cheap && store.chatterLocal && localBase() && store.localModel) {
    const r = await streamLocal({ ...payload, timeout }, onText, signal, onStatus);
    if (!r.error || r.error === "cancelled") return r;
  }

  const r = await streamAnthropic({ ...payload, search }, onText, onStatus, signal);
  if (r.error === "cancelled") return r;
  if (r.error === "rate-limit") broadcast("force-sleep", { reason: "rate-limit", seconds: r.seconds });

  const recoverable = ["budget", "rate-limit", "network", "slow", "http", "no-key"];
  if (r.error && store.fallbackLocal && recoverable.includes(r.error) && localBase() && store.localModel) {
    const l = await streamLocal({ ...payload, timeout }, onText, signal, onStatus);
    if (!l.error) return l;
  }
  return r;
}

/* --------------------------------- voice --------------------------------- */

async function safeErr(res) {
  try {
    const j = await res.json();
    return String(j?.error?.message || j?.detail?.message || j?.detail || j?.error || res.status).slice(0, 220);
  } catch {
    return "status " + res.status;
  }
}

/* How each mood should sound. OpenAI voices take these as speaking directions. */
const MOOD_TONE = {
  happy: "Sound cheerful and bright, with a smile in your voice.",
  excited: "Sound excited and full of energy.",
  love: "Sound soft, warm and affectionate.",
  laugh: "Sound amused, with a little laugh in your voice.",
  sad: "Sound gentle, quiet and a little sad.",
  surprised: "Sound genuinely surprised.",
  curious: "Sound curious and interested.",
  proud: "Sound proud and a little smug.",
  annoyed: "Sound mildly exasperated, with playful sass.",
  sleepy: "Sound sleepy and slow, close to a yawn.",
  calm: "",
};
const BASE_STYLE = "Speak naturally and expressively, like a lively friend chatting — not like an announcer.";

/** "localhost:8880" or "http://x/v1" or the full endpoint -> the full endpoint. */
function endpoint(raw, tail) {
  let u = String(raw || "").trim().replace(/\/+$/, "");
  if (!u) return "";
  if (!/^https?:\/\//i.test(u)) u = "http://" + u;
  u = ipv4Loopback(u);
  if (u.endsWith(tail)) return u;
  if (!/\/v\d+$/.test(u)) u += "/v1";
  return u + tail;
}

async function ttsOpenAI(text, opts = {}) {
  const key = readKey("openai");
  if (!key) return { error: "no-openai-key" };
  const model = store.openaiTtsModel || "gpt-4o-mini-tts";
  const body = {
    model,
    voice: store.openaiVoice || "coral",
    input: text,
    response_format: "mp3",
    speed: Math.max(0.5, Math.min(2, Number(store.ttsRate) || 1)),
  };
  if (/gpt-4o/.test(model)) {
    const tone = store.moodVoice !== false ? MOOD_TONE[opts.mood] || "" : "";
    body.instructions = [store.ttsStyle || BASE_STYLE, tone].filter(Boolean).join(" ");
  }
  try {
    const res = await withTimeout(45000, (signal) =>
      fetch("https://api.openai.com/v1/audio/speech", {
        method: "POST", signal,
        headers: { "content-type": "application/json", authorization: "Bearer " + key },
        body: JSON.stringify(body),
      })
    );
    if (!res.ok) return { error: "tts-http", status: res.status, detail: await safeErr(res) };
    return { audio: new Uint8Array(await res.arrayBuffer()), mime: "audio/mpeg" };
  } catch (e) {
    return { error: "tts-down", detail: e.message };
  }
}

async function ttsEleven(text, opts = {}) {
  const key = readKey("elevenlabs");
  if (!key) return { error: "no-eleven-key" };
  const voice = store.elevenVoice || "21m00Tcm4TlvDq8ikWAM";
  // lower stability = livelier delivery; the mood decides how lively
  const lively = { happy: 0.4, excited: 0.3, laugh: 0.3, love: 0.45, surprised: 0.35, annoyed: 0.4, sad: 0.6, calm: 0.55, sleepy: 0.6 };
  const stability = store.moodVoice !== false && lively[opts.mood] !== undefined ? lively[opts.mood] : 0.5;
  try {
    const res = await withTimeout(45000, (signal) =>
      fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=mp3_44100_128`, {
        method: "POST", signal,
        headers: { "xi-api-key": key, "content-type": "application/json" },
        body: JSON.stringify({
          text,
          model_id: store.elevenModel || "eleven_flash_v2_5",
          voice_settings: { stability, similarity_boost: 0.75, speed: Math.max(0.7, Math.min(1.2, Number(store.ttsRate) || 1)) },
        }),
      })
    );
    if (!res.ok) return { error: "tts-http", status: res.status, detail: await safeErr(res) };
    return { audio: new Uint8Array(await res.arrayBuffer()), mime: "audio/mpeg" };
  } catch (e) {
    return { error: "tts-down", detail: e.message };
  }
}

async function elevenVoices() {
  const key = readKey("elevenlabs");
  if (!key) return { error: "no-eleven-key" };
  try {
    const res = await withTimeout(15000, (signal) =>
      fetch("https://api.elevenlabs.io/v1/voices", { signal, headers: { "xi-api-key": key } })
    );
    if (!res.ok) return { error: "tts-http", status: res.status, detail: await safeErr(res) };
    const data = await res.json();
    return { voices: (data.voices || []).map((v) => ({ id: v.voice_id, name: v.name })) };
  } catch (e) {
    return { error: "tts-down", detail: e.message };
  }
}

/** Any OpenAI-compatible speech server on this PC: Kokoro-FastAPI, Speaches, openedai-speech… */
async function ttsServer(text) {
  const url = endpoint(store.ttsUrl, "/audio/speech");
  if (!url) return { error: "server-unset" };
  try {
    const res = await withTimeout(60000, (signal) =>
      fetch(url, {
        method: "POST", signal,
        headers: { "content-type": "application/json", ...(store.ttsKey ? { authorization: "Bearer " + store.ttsKey } : {}) },
        body: JSON.stringify({
          model: store.ttsModel || "kokoro",
          voice: store.ttsServerVoice || "af_heart",
          input: text,
          response_format: "mp3",
          speed: Math.max(0.5, Math.min(2, Number(store.ttsRate) || 1)),
        }),
      })
    );
    if (!res.ok) return { error: "tts-http", status: res.status, detail: await safeErr(res) };
    const type = res.headers.get("content-type") || "audio/mpeg";
    return { audio: new Uint8Array(await res.arrayBuffer()), mime: type };
  } catch (e) {
    return { error: "tts-down", detail: e.message };
  }
}

function ttsPiper(text) {
  return new Promise((resolve) => {
    if (!store.piperExe || !store.piperModel) return resolve({ error: "piper-unset" });
    const out = path.join(app.getPath("temp"), `deskpet-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.wav`);
    const rate = Math.max(0.5, Math.min(2, Number(store.ttsRate) || 1));
    let err = "", settled = false;
    const done = (v) => { if (!settled) { settled = true; resolve(v); } };
    let p;
    try {
      p = spawn(store.piperExe,
        ["--model", store.piperModel, "--output_file", out, "--length_scale", String((1 / rate).toFixed(2))],
        { windowsHide: true, cwd: path.dirname(store.piperExe) });
    } catch (e) {
      return done({ error: "piper-spawn", detail: e.message });
    }
    p.on("error", (e) => done({ error: "piper-spawn", detail: e.message }));
    p.stderr.on("data", (d) => { err += d; });
    p.on("close", (code) => {
      try {
        const buf = fs.readFileSync(out);
        fs.rmSync(out, { force: true });
        done({ audio: new Uint8Array(buf), mime: "audio/wav" });
      } catch {
        done({ error: "piper-failed", detail: (err || `exit ${code}`).slice(-200) });
      }
    });
    try { p.stdin.end(text + "\n"); } catch {}
  });
}

function tts(text, opts = {}) {
  switch (store.ttsEngine) {
    case "openai": return ttsOpenAI(text, opts);
    case "elevenlabs": return ttsEleven(text, opts);
    case "server": return ttsServer(text);
    case "piper": return ttsPiper(text);
    default: return Promise.resolve({ error: "system-voice" }); // handled in the renderer
  }
}

/** bytes: a 16 kHz mono WAV recorded by the pet. */
async function transcribe(bytes) {
  const cloud = store.sttSource !== "local";
  let url, key, model;
  if (cloud) {
    url = "https://api.openai.com/v1/audio/transcriptions";
    key = readKey("openai");
    model = store.sttCloudModel || "gpt-4o-mini-transcribe";
    if (!key) return { error: "no-key" };
  } else {
    url = endpoint(store.sttUrl, "/audio/transcriptions");
    key = store.sttKey || "";
    model = store.sttModel || "Systran/faster-whisper-small";
    if (!url) return { error: "stt-unset" };
  }

  const form = new FormData();
  form.append("file", new Blob([bytes], { type: "audio/wav" }), "speech.wav");
  form.append("model", model);
  form.append("response_format", "json");
  if (store.sttLanguage) form.append("language", store.sttLanguage);

  try {
    const res = await withTimeout(45000, (signal) =>
      fetch(url, { method: "POST", signal, headers: key ? { authorization: "Bearer " + key } : {}, body: form })
    );
    if (!res.ok) return { error: "stt-http", status: res.status, detail: await safeErr(res) };
    const data = await res.json();
    return { text: String(data.text || data.transcription || "") };
  } catch (e) {
    return { error: e.name === "AbortError" ? "stt-slow" : "stt-down", detail: e.message };
  }
}

/* ------------------------------- the router ------------------------------- */

async function respond(payload) {
  const cheap = !!payload.cheap;
  const timeout = cheap ? 90000 : 180000;

  if (store.provider === "local") {
    return callLocal({ ...payload, timeout });
  }

  // idle chatter can run locally while real work stays on Anthropic
  if (cheap && store.chatterLocal && localBase() && store.localModel) {
    const r = await callLocal({ ...payload, timeout });
    if (!r.error) return r;
  }

  const r = await callAnthropic(payload);
  if (r.error === "rate-limit") broadcast("force-sleep", { reason: "rate-limit", seconds: r.seconds });

  const recoverable = ["budget", "rate-limit", "network", "slow", "http", "no-key"];
  if (r.error && store.fallbackLocal && recoverable.includes(r.error) && localBase() && store.localModel) {
    const l = await callLocal({ ...payload, timeout });
    if (!l.error) return l;
  }
  return r;
}

/* ------------------------------ windows ------------------------------ */

function targetDisplay() {
  const all = screen.getAllDisplays();
  return all.find((d) => String(d.id) === String(store.displayId)) || screen.getPrimaryDisplay();
}

function createPetWindow() {
  const { workArea } = targetDisplay();
  petWin = new BrowserWindow({
    x: workArea.x,
    y: workArea.y,
    width: workArea.width,
    height: workArea.height,
    transparent: true,
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    skipTaskbar: true,
    hasShadow: false,
    fullscreenable: false,
    alwaysOnTop: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  petWin.setAlwaysOnTop(true, "screen-saver");
  petWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  petWin.setIgnoreMouseEvents(true, { forward: true });
  petWin.loadFile(path.join(__dirname, "renderer", "pet.html"));
  petWin.once("ready-to-show", () => petWin.show());
  petWin.on("closed", () => { petWin = null; });
}

function moveToDisplay() {
  if (!petWin) return;
  const { workArea } = targetDisplay();
  petWin.setBounds(workArea);
  petWin.webContents.send("resized");
}

function openWorkshop() {
  if (workshopWin && !workshopWin.isDestroyed()) { workshopWin.show(); workshopWin.focus(); return; }
  workshopWin = new BrowserWindow({
    width: 760, height: 800, minWidth: 560, minHeight: 520,
    frame: false, backgroundColor: "#F6EFDC", show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  workshopWin.loadFile(path.join(__dirname, "renderer", "workshop.html"));
  watch(workshopWin, "workshop");
  workshopWin.once("ready-to-show", () => workshopWin.show());
  workshopWin.on("closed", () => { workshopWin = null; });
}

function openSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.show();
    settingsWin.focus();
    return;
  }
  settingsWin = new BrowserWindow({
    width: 520,
    height: 760,
    minWidth: 460,
    minHeight: 560,
    frame: false,
    backgroundColor: "#F6EFDC",
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  settingsWin.loadFile(path.join(__dirname, "renderer", "settings.html"));
  watch(settingsWin, "settings");
  settingsWin.once("ready-to-show", () => settingsWin.show());
  settingsWin.on("closed", () => { settingsWin = null; });
}

/* --------------------------- cursor hit test --------------------------- */
/* The overlay is click-through everywhere except the boxes the renderer
   reports (pet, bubble, chat panel, menu). Polling the real cursor rather
   than relying on hover means drag-and-drop from Explorer lands properly. */

function startCursorLoop() {
  clearInterval(cursorTimer);
  let sentX = -1, sentY = -1, sentOver = null;
  cursorTimer = setInterval(() => {
    if (!petWin || petWin.isDestroyed() || !petWin.isVisible()) return;
    const pt = screen.getCursorScreenPoint();
    const b = petWin.getBounds();
    const x = pt.x - b.x;
    const y = pt.y - b.y;
    const inside = hitboxes.some(
      (r) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h
    );
    if (inside === clickThrough) {
      clickThrough = !inside;
      petWin.setIgnoreMouseEvents(clickThrough, { forward: true });
    }
    if (x !== sentX || y !== sentY || inside !== sentOver) {
      sentX = x;
      sentY = y;
      sentOver = inside;
      petWin.webContents.send("cursor", { x, y, over: inside });
    }
  }, 32);
}

/* -------------------------------- tray -------------------------------- */

function trayIcon() {
  const p = path.join(__dirname, "assets", "tray.png");
  const img = nativeImage.createFromPath(p);
  return img.isEmpty() ? nativeImage.createEmpty() : img;
}

function buildTray() {
  tray = new Tray(trayIcon());
  refreshTray();
  tray.setToolTip("Desk Pet");
  tray.on("double-click", () => petWin?.webContents.send("open-chat"));
}

function refreshTray() {
  if (!tray) return;
  const displays = screen.getAllDisplays();
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: tr("Talk to {name}", { name: store.name }), click: () => petWin?.webContents.send("open-chat") },
      { label: tr(convoOn ? "End voice chat" : "Voice chat — just talk"), click: () => petWin?.webContents.send("convo-toggle") },
      { label: tr("Send a file…"), click: () => pickFiles() },
      focusItem(),
      { type: "separator" },
      {
        label: tr(sleeping ? "Wake up" : "Take a nap"),
        click: () => petWin?.webContents.send(sleeping ? "wake" : "sleep-now"),
      },
      {
        label: tr(petWin?.isVisible() ? "Hide from desktop" : "Show on desktop"),
        click: () => {
          if (!petWin) return;
          petWin.isVisible() ? petWin.hide() : petWin.show();
          refreshTray();
        },
      },
      {
        label: tr("Move to screen"),
        submenu: displays.map((d, i) => ({
          label: tr("Screen {n} ({w}×{h})", { n: i + 1, w: d.size.width, h: d.size.height }),
          type: "radio",
          checked: String(d.id) === String(targetDisplay().id),
          click: () => { store.displayId = d.id; saveStore(); moveToDisplay(); },
        })),
      },
      { type: "separator" },
      { label: tr("Settings…"), click: openSettings },
      { label: tr("Workshop — teach it new tricks…"), click: openWorkshop },
      { label: tr("Quit"), click: () => app.quit() },
    ])
  );
}

/** Start a focus session from the tray, or stop the one running. */
function focusItem() {
  const f = daily ? daily.focusState() : { phase: null };
  if (f.phase === "focus") return { label: tr("Stop focusing"), click: () => daily?.stopFocus() };
  if (f.phase === "break") return { label: tr("End the break"), click: () => daily?.stopFocus() };
  return { label: tr("Focus for {n} minutes", { n: store.focusMinutes || 25 }), click: () => daily?.startFocus({}) };
}

/** A Windows notification; clicking it brings the pet and its chat forward. */
function notify({ title, body }) {
  try {
    if (!Notification.isSupported()) return;
    const n = new Notification({ title, body, icon: path.join(__dirname, "assets", "icon.png") });
    n.on("click", () => { if (!petWin || petWin.isDestroyed()) return; petWin.show(); petWin.webContents.send("open-chat"); });
    n.show();
  } catch (e) {
    diag?.error("notification", e);
  }
}

/* ------------------------------ file input ------------------------------ */

const TEXTY = /\.(txt|md|markdown|csv|tsv|json|ya?ml|xml|html?|css|js|jsx|ts|tsx|py|rb|go|rs|java|c|h|cpp|cs|php|sh|sql|log|ini|toml)$/i;

function readAsAttachment(file) {
  const name = path.basename(file);
  const ext = path.extname(file).toLowerCase();
  const buf = fs.readFileSync(file);
  if (ext === ".pdf") {
    if (buf.length > 20_000_000) throw new Error(tr("{name} is too large to send (20 MB max)", { name }));
    return { kind: "pdf", name, data: buf.toString("base64") };
  }
  if (/\.(jpe?g|png|gif|webp)$/i.test(ext)) {
    if (buf.length > 4_500_000) throw new Error(tr("{name} is too large to send (4.5 MB max)", { name }));
    const media =
      ext === ".png" ? "image/png" :
      ext === ".gif" ? "image/gif" :
      ext === ".webp" ? "image/webp" : "image/jpeg";
    return { kind: "image", name, media, data: buf.toString("base64") };
  }
  if (TEXTY.test(ext)) {
    if (buf.length > 400_000) throw new Error(tr("{name} is over the 400 KB reading limit", { name }));
    return { kind: "text", name, text: buf.toString("utf8") };
  }
  throw new Error(tr("{name} isn't a type I can open", { name }));
}

async function pickFiles() {
  const r = await dialog.showOpenDialog({
    title: tr("Give it to your pet"),
    properties: ["openFile", "multiSelections"],
  });
  if (r.canceled || !r.filePaths.length) return;
  const out = [];
  for (const f of r.filePaths.slice(0, 5)) {
    try { out.push(readAsAttachment(f)); } catch (e) { out.push({ kind: "error", name: e.message }); }
  }
  petWin?.webContents.send("files", out);
  petWin?.webContents.send("open-chat");
}

/* --------------------------------- ipc --------------------------------- */

ipcMain.handle("state:get", () => ({
  ...store,
  hasKey: !!readKey(),
  hasKeys: { anthropic: !!readKey("anthropic"), openai: !!readKey("openai"), elevenlabs: !!readKey("elevenlabs") },
  hotkeyOk: extras ? extras.hotkeyStatus().ok : true,     // false: Windows gave the shortcut to something else
  encrypted: safeStorage.isEncryptionAvailable(),
  displays: screen.getAllDisplays().map((d, i) => ({
    id: d.id, label: tr("Screen {n} ({w}×{h})", { n: i + 1, w: d.size.width, h: d.size.height }),
  })),
  activeDisplay: targetDisplay().id,
}));

const VOICE_SWITCHES = ["voiceOn", "voiceSource", "ttsCloud", "ttsLocal"];

/** Change settings, from Settings or from a character pack, and let every window know. */
function patchStore(patch) {
  const before = { displayId: store.displayId, launchOnStartup: store.launchOnStartup };
  patch = { ...(patch || {}) };
  delete patch.ttsEngine;                               // always worked out, never set directly
  // flipping the main Cloud / Local switch takes the ears along, unless they were set in the same breath
  if (patch.voiceSource && patch.sttSource === undefined) patch.sttSource = patch.voiceSource;
  store = { ...store, ...patch };
  if (VOICE_SWITCHES.some((k) => patch[k] !== undefined)) deriveVoice();
  saveStore();
  if (patch.displayId !== undefined && patch.displayId !== before.displayId) moveToDisplay();
  if (patch.launchOnStartup !== undefined && patch.launchOnStartup !== before.launchOnStartup) {
    app.setLoginItemSettings({ openAtLogin: !!patch.launchOnStartup, args: ["--hidden"] });
  }
  if (patch.hotkey !== undefined || patch.listenMode !== undefined) extras?.registerHotkey();
  services?.settingsChanged(patch);
  broadcast("state", store);
  refreshTray();
  return store;
}

ipcMain.handle("state:set", (_e, patch) => patchStore(patch));

ipcMain.on("hitboxes", (_e, boxes) => { hitboxes = boxes || []; });
ipcMain.on("sleeping", (_e, v) => { sleeping = !!v; refreshTray(); });
ipcMain.on("convo", (_e, v) => { convoOn = !!v; refreshTray(); });
ipcMain.on("open-settings", openSettings);
ipcMain.on("open-workshop", openWorkshop);
ipcMain.on("close-window", (e) => BrowserWindow.fromWebContents(e.sender)?.close());
ipcMain.on("minimise-window", (e) => BrowserWindow.fromWebContents(e.sender)?.minimize());
ipcMain.on("quit", () => app.quit());
ipcMain.on("hide-pet", () => { petWin?.hide(); refreshTray(); });
ipcMain.on("open-external", (_e, url) => {
  // only web links: a source link from a search result must never open a local file
  if (/^https?:\/\//i.test(String(url || ""))) shell.openExternal(String(url));
});

ipcMain.handle("key:set", (_e, k) => saveKey(k));
ipcMain.handle("key:has", () => !!readKey());
ipcMain.handle("keys:set", (_e, { name, value }) => saveKey(value, name));
ipcMain.handle("voice:tts", (_e, text, opts) => tts(String(text || "").slice(0, 4000), opts || {}));
ipcMain.handle("voice:stt", (_e, bytes) => { diag?.count("voice"); return transcribe(bytes); });
ipcMain.handle("voice:elevenVoices", () => elevenVoices());
ipcMain.on("voice:test", () => petWin?.webContents.send("speak-test"));
ipcMain.handle("path:pick", async (_e, opts) => {
  const r = await dialog.showOpenDialog({ properties: ["openFile"], filters: opts?.filters || [] });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle("files:pick", () => pickFiles());
ipcMain.handle("ask", (_e, payload) => respond(payload));
/* Replies being written right now, so one can be stopped when it is talked over. */
const streams = new Map();

ipcMain.handle("ask:stream", async (e, { id, payload }) => {
  diag?.count("chats");
  const send = (msg) => { if (!e.sender.isDestroyed()) e.sender.send("ask:delta", { id, ...msg }); };
  const ctl = new AbortController();
  streams.set(id, ctl);
  try {
    return await respondStream(payload || {}, (text) => send({ text }), (status) => send({ status }), ctl.signal);
  } finally {
    streams.delete(id);
  }
});
ipcMain.handle("ask:cancel", (_e, id) => {
  const c = streams.get(id);
  if (c) c.abort();
  return !!c;
});

async function listLocalModels() {
  const base = localBase();
  if (!base) return { error: "local-unset" };
  try {
    const res = await withTimeout(8000, (signal) =>
      fetch(base + "/models", { signal, headers: localHeaders() })
    );
    if (!res.ok) return { error: "local-http", status: res.status };
    const data = await res.json();
    const list = (data?.data || data?.models || [])
      .map((m) => m?.id || m?.name)
      .filter(Boolean);
    return { models: list };
  } catch (e) {
    return { error: "local-down", detail: e.message };
  }
}
ipcMain.handle("local:models", async () => {
  let r = await listLocalModels();
  if (r.error === "local-down" && services && store.autoStartServers !== false &&
      await services.ensureLocal("Settings asked for the model list")) r = await listLocalModels();
  return r;
});

ipcMain.handle("local:test", async () => {
  const r = await callLocal({
    system: "Reply with exactly: ready",
    messages: [{ role: "user", content: [{ type: "text", text: "ready?" }] }],
    maxTokens: 20,
    timeout: 150000,
  });
  return r;
});
ipcMain.handle("usage:get", () => { rollDay(); return { tokens: store.usage.tokens, budget: store.dailyTokenBudget }; });

/* -------------------------------- boot -------------------------------- */

// "--debug" is reserved by Node itself, so the flag has its own name
const DEBUG = process.argv.includes("--diag");
const log = (...a) => { if (DEBUG) console.log("[boot]", ...a); };

process.on("uncaughtException", (e) => { console.error("\n[main] uncaught:", e); diag?.error("main uncaught", e); });
process.on("unhandledRejection", (e) => { console.error("\n[main] unhandled:", e); diag?.error("main unhandled promise", e); });

/** Run one startup step out loud, and keep going if it falls over. */
function step(name, fn) {
  log(name + "…");
  try {
    const r = fn();
    log(name + " ok");
    return r;
  } catch (e) {
    console.error(`\n[boot] ${name} FAILED:`, e && e.stack ? e.stack : e, "\n");
    diag?.error(`startup step "${name}"`, e);
    return null;
  }
}

/** Renderer problems are invisible in a transparent window, so surface them. */
function watch(win, name) {
  if (!win) return;
  const wc = win.webContents;
  wc.on("console-message", (e, level, message, line, source) => {
    const msg = typeof message === "string" ? message : e && e.message;
    const src = source || (e && e.sourceId) || "";
    const ln = line || (e && e.lineNumber) || "";
    const lvl = typeof level === "number" ? level : e && e.level;
    const where = src ? `  (${String(src).split(/[\\/]/).pop()}:${ln})` : "";
    if (DEBUG || /error|not defined|cannot|failed/i.test(String(msg))) {
      console.log(`[${name}] ${msg}${where}`);
    }
    if (lvl === 3 || lvl === "error") diag?.error(`${name} window`, `${msg}${where}`);
  });
  wc.on("preload-error", (_e, file, err) => { console.error(`[${name}] preload crashed in ${file}:`, err); diag?.error(`${name} preload`, err); });
  wc.on("did-fail-load", (_e, code, desc) => { console.error(`[${name}] failed to load: ${code} ${desc}`); diag?.error(`${name} window`, `failed to load: ${code} ${desc}`); });
  wc.on("render-process-gone", (_e, d) => { console.error(`[${name}] renderer died:`, d && d.reason); diag?.error(`${name} window`, `renderer died: ${d && d.reason} (exit ${d && d.exitCode})`); });
  if (DEBUG) wc.openDevTools({ mode: "detach" });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => { petWin?.show(); openSettings(); });

  // Windows only shows notifications from an app with an id (the installer sets the same one)
  if (process.platform === "win32") app.setAppUserModelId("com.deskpet.app");

  app.whenReady().then(() => {
    log("electron ready, argv:", process.argv.slice(1).join(" ") || "(none)");

    step("load settings", loadStore);

    step("error log and usage counts", () => {
      diag = require("./diag.js")({
        app, fs, path, ipcMain, shell, clipboard, screen,
        getStore: () => store,
        isPetOut: () => !!petWin && !petWin.isDestroyed() && petWin.isVisible() && !sleeping,
      });
      diag.count("opens");
    });

    step("reminders and focus timer", () => {
      daily = require("./daily.js")({
        app, fs, path, ipcMain,
        getStore: () => store,
        broadcast,
        count: (kind, n) => diag?.count(kind, n),
        notify,
        changed: () => refreshTray(),
        tr,
      });
      powerMonitor.on("resume", () => daily?.tick());          // went off while the PC slept: now, marked late
      powerMonitor.on("unlock-screen", () => daily?.tick());
    });

    step("character packs", () => {
      require("./packs.js")({
        app, fs, path, ipcMain, dialog,
        getStore: () => store,
        patchStore,
        count: (kind, n) => diag?.count(kind, n),
        getWin: () => settingsWin && !settingsWin.isDestroyed() ? settingsWin : petWin,
        tr,
      });
    });

    step("microphone permissions", () => {
      const allow = (p) => p === "media" || p === "audioCapture";
      session.defaultSession.setPermissionRequestHandler((_wc, p, cb) => cb(allow(p)));
      session.defaultSession.setPermissionCheckHandler((_wc, p) => allow(p));
    });

    step("voice and workshop module", () => {
      extras = require("./voicedev.js")({
        app, ipcMain, dialog, globalShortcut, path, fs,
        getStore: () => store,
        saveStore,
        getPetWin: () => petWin,
      });
    });

    step("drawing module", () => require("./imagegen.js")({
      app, ipcMain, dialog, fs, path,
      getStore: () => store,
      getPetWin: () => petWin,
      ensureComfy: (why) => services?.ensureComfy(why),
      setDrawing: (on) => services?.setDrawing(on),
    }));

    step("memory module", () => { memory = require("./memory.js")({
      app, ipcMain, fs, path,
      getStore: () => store,
      ask: (payload) => respond(payload),
      broadcast,
    }); });

    step("pose module", () => require("./posegen.js")({
      ipcMain,
      getStore: () => store,
      getPetWin: () => petWin,
      broadcast,
      ensureComfy: (why) => services?.ensureComfy(why),
      setDrawing: (on) => services?.setDrawing(on),
      freeTextModel: () => services?.releaseModel(),
    }));

    step("local servers module", () => { services = require("./services.js")({
      app, fs, path,
      debug: DEBUG,
      getStore: () => store,
      setStore: (patch) => { store = { ...store, ...patch }; saveStore(); broadcast("state", store); },
    }); });

    step("pet window", () => { createPetWindow(); watch(petWin, "pet"); });
    step("tray icon", buildTray);
    step("cursor loop", startCursorLoop);
    step("screen events", () => {
      screen.on("display-metrics-changed", moveToDisplay);
      screen.on("display-removed", moveToDisplay);
    });
    step("global shortcut", () => extras && extras.registerHotkey());

    // Ollama, the model, ComfyUI: started and loaded in the background, so the pet shows at once
    setTimeout(() => step("local servers", () => services?.boot().catch((e) => console.error("[services]", e))), 1500);

    if (!readKey()) setTimeout(() => step("settings window", () => openSettings()), 900);

    setTimeout(() => {
      const b = petWin && !petWin.isDestroyed() ? petWin.getBounds() : null;
      console.log(
        b
          ? `[boot] pet window is ${petWin.isVisible() ? "VISIBLE" : "HIDDEN"} at ` +
            `x=${b.x} y=${b.y} ${b.width}x${b.height} — look along the bottom edge of that screen`
          : "[boot] there is NO pet window — the step above it failed"
      );
      if (!readKey()) console.log("[boot] no API key saved yet, so the settings window should be open");
    }, 2500);
  });

  app.on("window-all-closed", () => {}); // lives in the tray, so never auto-quit
  let leaving = false;
  app.on("before-quit", (e) => {
    clearInterval(cursorTimer); globalShortcut.unregisterAll(); memory?.flush(); diag?.flush(); daily?.stop();
    if (leaving || !services) return;
    // first let go of the GPU and stop the servers this app started (a few seconds at most)
    e.preventDefault();
    leaving = true;
    Promise.race([services.shutdown(), new Promise((r) => setTimeout(r, 7000))])
      .catch(() => {})
      .finally(() => app.quit());
  });
  app.on("will-quit", () => globalShortcut.unregisterAll());
}

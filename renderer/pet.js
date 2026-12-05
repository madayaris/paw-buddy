/* ------------------------------------------------------------------ *
 *  Desk Pet — the pet that lives on the desktop
 * ------------------------------------------------------------------ */

const $ = (id) => document.getElementById(id);
const tr = (s, v) => I18N.t(s, v);           // English or Bahasa Indonesia, per Settings
const petEl = $("pet"), bodyEl = $("petBody"), imgEl = $("petImg"), shadowEl = $("shadow");
const bubbleEl = $("bubble"), bubbleText = $("bubbleText");
const menuEl = $("menu"), panelEl = $("panel"), listEl = $("list");
const inputEl = $("input"), sendEl = $("send"), attachedEl = $("attached"), quickEl = $("quick");
const veilEl = $("dropVeil"), tokenPill = $("tokenPill");
const micBtn = $("mic"), micRing = $("micRing");

const FALLBACK_PET =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 148">
    <g fill="#C0885A">
      <rect x="33" y="96" width="13" height="34" rx="6.5"/><rect x="74" y="96" width="13" height="34" rx="6.5"/>
      <ellipse cx="60" cy="108" rx="35" ry="27"/>
      <path d="M28 36 q-11 -24 6 -28 q13 -3 17 21z"/><path d="M92 36 q11 -24 -6 -28 q-13 -3 -17 21z"/>
      <circle cx="60" cy="58" r="35"/></g>
    <ellipse cx="60" cy="74" rx="19" ry="14.5" fill="#F0DAC0"/>
    <circle cx="48" cy="52" r="4.6" fill="#2A1D14"/><circle cx="72" cy="52" r="4.6" fill="#2A1D14"/>
    <ellipse cx="60" cy="67" rx="6.2" ry="4.6" fill="#2A1D14"/>
    <path d="M60 71.5 v6" stroke="#2A1D14" stroke-width="2.4" fill="none" stroke-linecap="round"/>
  </svg>`);

/* Used only when no personality has been written in Settings yet. */
const PERSONAS = {
  warm: "Warm and encouraging, the way a good friend talks. Playful when the moment allows, steady when things are hard.",
  brisk: "Efficient and plain. Almost no small talk, a dry sense of humour at most.",
  goofy: "Playful and a little silly, quick with a joke, but never wrong about the facts.",
};
const personality = () => String(cfg.personality || "").trim() || PERSONAS[cfg.persona] || PERSONAS.warm;

/* How the pet behaves at each bond level (1–5). */
const BOND_STYLE = [
  "You have only just met. Be warm and curious; now and then ask something about them.",
  "You know each other a little. Relaxed and friendly; light teasing is fine.",
  "You are good friends. Use their name naturally, tease gently, and bring up things you remember when it fits.",
  "You are best friends. Easy banter, callbacks to things you have shared, honest opinions even when they sting a little.",
  "You are inseparable. You know them well: anticipate what they mean, call back to old jokes, and be candid when they need it.",
];

const OFFLINE_LINES = [
  "Your shoulders are up by your ears again. Drop them.",
  "Whatever you are avoiding is probably eleven minutes of work.",
  "I have been staring at this desktop for hours. It has not changed.",
  "Drink some water. I cannot, so you have to do it for both of us.",
  "Name the next step out loud. It gets much smaller when you do.",
  "Twenty seconds of looking at something far away. Go on.",
  "If it has been open in a tab for a week, close it or do it.",
];

/* -------------------------------- state -------------------------------- */

let cfg = null;
let poses = {};
let mode = "idle";           // idle walk think talk sleep excited fall
let asleep = false;
let outOfTokens = false;
let panelOpen = false;
let busy = false;
let messages = [];
let attachments = [];
let lastInteraction = Date.now();
let lastSpoke = 0;
let speakingNow = false;     // voice is playing
let followUpUntil = 0;       // hands-free: after it answers, no need to say its name again
let walkFrame = 0;
let bubbleTimer = null, typeTimer = null, bubbleAction = null;
let bond = null;             // { level, name, points, floor, next }
let pendingTurns = [];       // conversation not yet read by the memory
let learnTimer = null;
let streamSeq = 0;
let celebrateUntil = 0;
let moodNow = null, moodAt = 0, moodDur = 0;   // the feeling it is showing, and since when
let talkLevel = 0, mouthOpen = false, mouthAt = 0;
let convo = false, convoTimer = null;   // voice chat: just talk, no name, no button
let turn = null;                        // the reply being written right now
let queuedSpeech = "";                  // said while it was still answering; asked next
let carry = { text: "", at: 0 };        // a question cut off before any answer: joined to what comes next
const stroke = { x: 0, y: 0, dist: 0, last: 0, cooldown: 0 };

// x, y: where it is. dir: the way it faces (1 or -1); face: the same, turning smoothly.
// vx: speed now; vt: the speed it wants (it eases towards it). step: strides walked.
const a = { x: 200, y: 0, dir: 1, face: 1, vx: 0, vt: 0, vy: 0, step: 0, t: 0, until: 0, slideUntil: 0 };
const cursor = { x: 0, y: 0, over: false };
let dragging = false, dragOffset = { x: 0, y: 0 }, dragMoved = 0, dragStart = 0;
let fileHover = false;

/* -------------------------------- boot -------------------------------- */

(async function init() {
  cfg = await window.pet.getState();
  applyConfig();
  wireVoice();
  syncListening();
  a.x = Math.round(window.innerWidth * 0.62);
  if (moveMode() !== "roam" && Number.isFinite(cfg.homeX)) a.x = Math.min(window.innerWidth - cfg.size - 4, Math.max(4, homePx()));
  a.y = floorTop();
  requestAnimationFrame(loop);
  setInterval(housekeeping, 20000);
  refreshTokens();
  bond = await window.pet.bondGet().catch(() => null);
  renderBond();
  await loadHistory();
  upcoming = await window.pet.remindersList().catch(() => []);
  showFocus(await window.pet.focusGet().catch(() => null));
  setTimeout(() => say(messages.length ? greeting() : `I live here now. Right-click me for the menu.`, 6500), 1200);
  loadMotion();
})();

function greeting() {
  const h = new Date().getHours();
  const who = String(cfg.ownerName || "").trim();
  const part = tr(h < 4 ? "Still up" : h < 11 ? "Morning" : h < 15 ? "Afternoon" : h < 22 ? "Evening" : "Still up");
  return who ? tr("{part}, {who}. I'm here.", { part, who }) : tr("{part}. I'm here.", { part });
}

function applyConfig() {
  if (I18N.lang !== (cfg.uiLang || "en")) {
    I18N.setLang(cfg.uiLang);
    I18N.translatePage(document);
    renderBond();
  }
  poses = cfg.poses || {};
  $("panelName").textContent = cfg.name;
  $("veilName").textContent = cfg.name;
  petEl.style.width = cfg.size + "px";
  petEl.style.height = cfg.size + "px";
  document.body.dataset.chatTheme = THEMES.includes(cfg.chatTheme) ? cfg.chatTheme : "paper";
  setPose(mode);
  renderQuick();
  Voice.configure(voiceCfg());
}

/** What the voice engine needs to know: the settings, plus whether a voice chat is on. */
const voiceCfg = () => ({ ...cfg, convo });

window.pet.onState((s) => {
  const was = moveMode();
  cfg = { ...cfg, ...s };
  // told to stay (from Settings or the tray): this spot is home
  if (moveMode() !== "roam" && was !== moveMode()) setHome();
  applyConfig();
  syncListening();
});

/* ------------------------------ how it moves ------------------------------ */

const THEMES = ["paper", "night", "pastel", "ocean", "mono"];
const NEARBY = 170;                               // px either side of home, for "nearby"
const moveMode = () => (cfg && ["roam", "nearby", "stay"].includes(cfg.movement) ? cfg.movement : "roam");
const homePx = () => Math.round((Number.isFinite(cfg.homeX) ? cfg.homeX : 0.62) * window.innerWidth);

/** Remember where it is now as the place to stay. */
function setHome() {
  const homeX = Math.max(0, Math.min(1, a.x / Math.max(1, window.innerWidth)));
  cfg.homeX = homeX;
  window.pet.setState({ homeX });
}

function toggleStay() {
  if (moveMode() === "stay") {
    window.pet.setState({ movement: "roam" });
    say("Off I go!", 2500);
  } else {
    cfg.movement = "stay";
    setHome();
    window.pet.setState({ movement: "stay" });
    say("I'll stay right here.", 2500);
  }
}
window.pet.onResized(() => { a.x = Math.min(a.x, window.innerWidth - cfg.size - 8); });

/* ------------------------------- poses ------------------------------- */
/* Every pose slot has a still photo (Settings → How it looks) and may also
   have a moving picture: a looping animation kept next to it (motion.js).
   The moving one is played when there is one and "Use the moving pictures"
   is on; otherwise the still photo, as before. */

let motion = {};                                   // slot → blob: URL of its moving picture
const lively = () => cfg?.motionOn !== false;
const clipOf = (slot) => (lively() && motion[slot]) || null;

async function loadMotion() {
  const got = await window.pet.motionGet().catch(() => ({}));
  const old = Object.values(motion);
  const next = {};
  for (const [slot, m] of Object.entries(got || {})) {
    if (m && m.data) next[slot] = URL.createObjectURL(new Blob([m.data], { type: m.mime || "image/webp" }));
  }
  motion = next;
  setPose(mode, true);
  setTimeout(() => old.forEach((u) => URL.revokeObjectURL(u)), 1500);   // once nothing shows them any more
}
window.pet.onMotion(() => loadMotion());

/** Which slots to try for a state, best first. */
const CHAIN = {
  excited: ["excited", "happy", "talk", "idle"],
  talk: ["talk", "idle"],
  fall: ["surprised", "excited", "idle"],          // dropped or thrown: wide eyes on the way down
};

/** The picture for a state: { src, key, moving }. key names the pose, so frames of one pose never fade. */
function poseFor(state) {
  const p = poses || {};
  if (state === "walk") {
    const c = clipOf("walk");
    if (c) return { src: c, key: "walk", moving: true };
    if (Array.isArray(p.walk) && p.walk.length) return { src: p.walk[walkFrame % p.walk.length], key: "walk" };
  }
  for (const slot of CHAIN[state] || [state, "idle"]) {
    const c = clipOf(slot);
    if (c) return { src: c, key: slot, moving: true };
    if (p[slot] && !Array.isArray(p[slot])) return { src: p[slot], key: slot };
  }
  const c = clipOf("idle");
  return c ? { src: c, key: "idle", moving: true } : null;
}

/** The picture for the feeling it is showing, if there is one for it. */
function moodPose() {
  if (!moodNow || a.t > moodAt + moodDur + 0.5) return null;
  for (const k of Express.LOOK[moodNow]?.pose || []) {
    const c = clipOf(k);
    if (c) return { src: c, key: k, moving: true };
    if (poses[k] && !Array.isArray(poses[k])) return { src: poses[k], key: k };
  }
  return null;
}

/* Two stacked layers: a new pose fades in over the old one instead of
   popping. Frames inside one pose (walking photos, the moving mouth) swap
   straight away, like a flip-book. */
const view = (() => {
  const layers = [imgEl, $("petImg2")];
  let top = 0, src = "", z = 1, timer = 0, pending = 0;
  function cut(el, on) {
    el.classList.add("cut");
    el.classList.toggle("shown", on);
    void el.offsetWidth;                   // settle before the transition comes back
    el.classList.remove("cut");
  }
  function show(next, fade) {
    if (next === src) return;
    src = next;
    clearTimeout(timer);
    const cur = layers[top], other = layers[1 - top];
    if (!fade) {
      cur.src = next;
      cut(cur, true);
      cut(other, false);
      return;
    }
    const n = ++pending;
    cut(other, false);
    other.style.zIndex = String(++z);
    cur.style.zIndex = String(z - 1);
    other.src = next;
    const go = () => {
      if (n !== pending) return;            // something newer came along meanwhile
      other.classList.add("shown");
      top = 1 - top;
      timer = setTimeout(() => cut(cur, false), 220);
    };
    (other.decode ? other.decode() : Promise.resolve()).then(go, go);
  }
  return { show };
})();

let shownKey = "", shownMoving = false;
function setPose(state, again) {
  let pick = null, flip = false;
  if (state === "talk" || state === "idle" || state === "think" || state === "excited") pick = moodPose();
  if (state === "talk" && speakingNow && cfg.mouthFlap !== false && poses.talk && !clipOf("talk")) {
    // the mouth follows the voice: the Talking photo while it is loud, the resting one in between
    pick = mouthOpen ? { src: poses.talk, key: "talk" } : { src: (pick && pick.src) || poses.idle || poses.talk, key: "talk" };
    flip = true;
  }
  pick = pick || poseFor(state) || { src: FALLBACK_PET, key: "fallback" };
  const fade = lively() && !flip && pick.key !== shownKey && !again;
  shownKey = pick.key;
  view.show(pick.src, fade);
  petEl.classList.toggle("asleep", state === "sleep");
  shownMoving = !!pick.moving;
  petEl.classList.toggle("moving", shownMoving);
}

/* ------------------------------- feelings ------------------------------- */

const FX_GLYPH = { sparkle: "✦", heart: "♥", note: "♪", drop: "", bang: "!", q: "?", anger: "💢", z: "z" };

/** Show a feeling: a pose, a little movement, and a few particles. */
function emote(mood, opts = {}) {
  const m = Express.normMood(mood);
  if (!m || !cfg || asleep) return;
  const look = Express.LOOK[m];
  moodNow = m;
  moodAt = a.t;
  moodDur = opts.dur || look.dur;
  if (look.fx && cfg.moodFx !== false) burst(look.fx, opts.n ?? look.n);
}

function burst(kind, n) {
  for (let i = 0; i < n; i++) {
    const p = el("span", "fx fx-" + kind, FX_GLYPH[kind] ?? "");
    p.style.left = (kind === "drop" ? 70 : kind === "bang" || kind === "q" || kind === "anger" ? 78 : 22 + Math.random() * 56) + "%";
    p.style.animationDelay = i * 0.17 + "s";
    petEl.append(p);
    setTimeout(() => p.remove(), 2300 + i * 170);
  }
}

/* ----------------------------- the movement ----------------------------- */
/* Lifelike rather than mechanical: it speeds up and slows down instead of
   starting and stopping dead, turns round instead of flipping, squashes when
   it lands and wobbles back, swings when carried, and can be thrown. The
   leans and squashes run on little springs, so nothing ever snaps. */

const floorTop = () => window.innerHeight - (cfg?.floorOffset ?? 6) - (cfg?.size ?? 150);

const FRAME_IDLE = 1000 / 30;
const FRAME_SLEEP = 1000 / 12;
const FRAME_ACTIVE = 1000 / 60;

const TURN = 8;              // turning round: -1 → 1 takes about a quarter of a second
const GRAVITY = 1700;

let bubbleW = 0, bubbleH = 0, bubbleDirty = true;
let panelW = 0, panelH = 0, panelTop = 0;
let lastPetTransform = "", lastImgTransform = "";
let lastShadowTransform = "", lastShadowWidth = -1, lastShadowOpacity = "";

/* Springs for the body: lean (rot, degrees on screen), squash (sy), the
   height of a hop (bob), and how much a carry swings from the top (hang). */
const body = { rot: 0, rotV: 0, sy: 1, syV: 0, bob: 0, hang: 0 };
function spring(key, target, k, c, dt) {
  // small steps keep it steady even at the slow sleeping frame rate
  for (let left = dt; left > 1e-6; left -= 1 / 120) {
    const h = Math.min(left, 1 / 120);
    body[key + "V"] += (k * (target - body[key]) - c * body[key + "V"]) * h;
    body[key] += body[key + "V"] * h;
  }
}
/** A push on the squash spring: negative squashes (a landing), positive stretches (a jump). */
const bump = (v) => { body.syV += v; };
function squash() { bump(-2.4); }

const drag = { lastX: 0, lastY: 0, lastT: 0, vx: 0, vy: 0 };
let hopPhase = 0;

function loop(now) {
  if (document.hidden) {
    setTimeout(() => requestAnimationFrame(loop), 500);
    return;
  }

  const feeling = !!moodNow && a.t < moodAt + moodDur;
  const settling = Math.abs(body.syV) > 0.04 || Math.abs(body.rotV) > 0.6 || Math.abs(body.rot) > 0.4 ||
    a.face !== a.dir || Math.abs(a.vx) > 1;
  const active = dragging || fileHover || mode === "fall" || a.t < celebrateUntil || feeling || speakingNow || settling;
  const interval = asleep && !settling ? FRAME_SLEEP : active ? FRAME_ACTIVE : FRAME_IDLE;
  const since = now - (loop.lastRender || 0);
  if (since < interval - 1) {
    requestAnimationFrame(loop);
    return;
  }
  loop.lastRender = now;
  const dt = Math.min(0.1, since / 1000);
  a.t += dt;

  const maxX = Math.max(4, window.innerWidth - cfg.size - 4);
  const ft = floorTop();
  const moving = shownMoving;              // the picture on show moves by itself: no made-up breathing on top
  let rotT = 0, syT = 1, bobT = 0, hangT = 0;
  let rotK = 220, rotC = 26;
  let grounded = true;

  if (dragging) {
    mode = "excited";
    grounded = false;
    // it hangs from where it is held and swings behind the way it is carried
    hangT = 1;
    if (performance.now() - drag.lastT > 60) { drag.vx *= Math.exp(-10 * dt); drag.vy *= Math.exp(-10 * dt); }   // the hand stopped
    rotT = Math.max(-24, Math.min(24, drag.vx * 0.022));
    rotK = 70; rotC = 5;
    syT = 1.04;
    a.vx = 0;
  } else if (mode === "fall") {
    grounded = false;
    a.vy += GRAVITY * dt;
    a.y += a.vy * dt;
    a.x += a.vx * dt;
    a.vx *= Math.exp(-0.6 * dt);
    if (a.x < 4 || a.x > maxX) {                       // a wall: bounce off it
      a.x = Math.max(4, Math.min(maxX, a.x));
      a.vx = -a.vx * 0.45;
      a.dir = a.vx >= 0 ? 1 : -1;
      bump(-0.8);
    }
    syT = 1 + Math.min(0.12, Math.abs(a.vy) / 6000);   // stretched by the speed
    rotT = Math.max(-14, Math.min(14, a.vx * 0.02));
    if (a.y >= ft) {
      a.y = ft;
      const hit = a.vy;
      bump(-Math.min(3.6, 0.9 + hit / 450));
      if (hit > 520) {
        a.vy = -hit * 0.3;                              // one smaller bounce
      } else {
        a.vy = 0;
        a.vx *= 0.35;
        a.vt = 0;
        a.slideUntil = a.t + 0.8;                       // skids to a stop: no walking legs for that
        mode = "idle";
        a.until = a.t + 1.2;
        if (moveMode() !== "roam") setTimeout(setHome, 400);   // thrown somewhere new: home is there now
      }
    }
  } else if (asleep) {
    mode = "sleep";
    a.vt = 0;
    a.vx = 0;
    if (!moving) syT = 1 + Math.sin(a.t * 1.1) * 0.02;
  } else if (fileHover) {
    mode = "excited";
    const target = Math.min(maxX, Math.max(4, cursor.x - cfg.size / 2));
    const d = target - a.x;
    if (moveMode() !== "stay" && Math.abs(d) > 3) { a.x += Math.sign(d) * Math.min(Math.abs(d), 340 * dt); a.dir = Math.sign(d); }
    ({ bobT, syT } = hop(dt, 2.1, cfg.size * 0.1));
    rotT = Math.sin(a.t * 13) * 4;
  } else if (a.t < celebrateUntil) {
    mode = "excited";                     // a happy hop: level up, or a good scratch
    ({ bobT, syT } = hop(dt, 1.45, cfg.size * 0.15));
    rotT = Math.sin(a.t * 9) * 5;
  } else if (speakingNow) {
    mode = "talk";                        // the body moves with how loud the voice is
    talkLevel = talkLevel * 0.45 + Voice.level() * 0.55;
    if (!mouthOpen && talkLevel > 0.22) { mouthOpen = true; mouthAt = a.t; }
    else if (mouthOpen && talkLevel < 0.1 && a.t - mouthAt > 0.07) mouthOpen = false;
    bobT = talkLevel * 7 + Math.abs(Math.sin(a.t * 6)) * 1.2;
    rotT = Math.sin(a.t * 6) * (0.8 + talkLevel * 2.2);
    syT = 1 + talkLevel * 0.07;
  } else if (busy) {
    mode = "think";
    bobT = 1.5 + Math.sin(a.t * 3.4) * 1.5;
    rotT = Math.sin(a.t * 2.2) * 2.5;
  } else if (panelOpen || bubbleEl.classList.contains("on")) {
    mode = "talk";
    bobT = Math.abs(Math.sin(a.t * 5)) * 2;
  } else if (moveMode() === "stay") {
    // stays put: breathes, and now and then turns to look the other way
    a.vt = 0;
    mode = "idle";
    if (a.t > a.until) {
      if (Math.random() < 0.4) a.dir = -a.dir;
      a.until = a.t + 5 + Math.random() * 8;
    }
    if (!moving) syT = 1 + Math.sin(a.t * 1.9) * 0.018;
  } else {
    // roam the screen, or keep to a stretch either side of home
    const near = moveMode() === "nearby";
    const lo = near ? Math.max(4, Math.min(maxX, homePx() - NEARBY)) : 4;
    const hi = near ? Math.max(lo, Math.min(maxX, homePx() + NEARBY)) : maxX;
    if (a.t > a.until) {
      if (a.x < lo - 2 || a.x > hi + 2) {               // wandered off (or was carried off): head back
        a.vt = (a.x < lo ? 1 : -1) * 58;
        a.until = a.t + 2.5;
      } else if (Math.random() < 0.45) {
        a.vt = 0;
        a.until = a.t + 1.8 + Math.random() * 4;
      } else {
        const way = a.x - lo < 60 ? 1 : hi - a.x < 60 ? -1 : Math.random() < 0.5 ? -1 : 1;
        a.vt = way * (32 + Math.random() * 30);
        a.until = a.t + 1.8 + Math.random() * 3;
      }
    }
    // slow down before the edge of where it may go, rather than bumping into it
    const inside = a.x >= lo - 1 && a.x <= hi + 1;
    if (inside && a.vt) {
      const stop = Math.abs(a.vx) / 6 + 3;
      if ((a.vt < 0 && a.x - lo < stop) || (a.vt > 0 && hi - a.x < stop)) { a.vt = 0; a.until = Math.min(a.until, a.t + 0.5 + Math.random()); }
    }
    let want = a.vt;
    if (want && Math.sign(want) !== a.dir) {             // facing the wrong way: stop, turn round, then go
      if (Math.abs(a.vx) < 6) a.dir = Math.sign(want);
      want = 0;
    }
    if (Math.abs(a.face - a.dir) > 0.25) want = 0;       // finish turning first
    const before = a.vx;
    a.vx += (want - a.vx) * (1 - Math.exp(-(want === 0 ? 6 : 2.6) * dt));
    if (!want && Math.abs(a.vx) < 0.6) a.vx = 0;
    a.x += a.vx * dt;
    if (inside) a.x = Math.min(hi, Math.max(lo, a.x));
    const pace = Math.min(1, Math.abs(a.vx) / 45);
    // about to set off (or turning round to): the walking picture already, so it does not flick back to sitting
    mode = a.vt || (pace > 0.2 && a.t > a.slideUntil) ? "walk" : "idle";
    // strides follow the ground it covers, so the feet do not slide
    a.step += (Math.abs(a.vx) * dt) / Math.max(30, cfg.size * 0.34);
    walkFrame = Math.floor(a.step);
    const walkMoves = !!clipOf("walk");
    bobT = Math.abs(Math.sin(a.step * Math.PI)) * (walkMoves ? 2 : 6) * pace;
    rotT = Math.sin(a.step * Math.PI) * (walkMoves ? 0.7 : 2) * pace;
    rotT += Math.max(-4, Math.min(4, (-(a.vx - before) / Math.max(dt, 1e-3)) * 0.02));   // leans back as it sets off
    if (mode === "idle" && !moving) syT = 1 + Math.sin(a.t * 1.9) * 0.018;
  }

  // not walking: any speed left over (a throw, an interrupted walk) dies away on the spot
  if (grounded && mode !== "walk" && mode !== "fall") {
    a.x += a.vx * dt;
    a.vx *= Math.exp(-7 * dt);
    if (Math.abs(a.vx) < 0.6) a.vx = 0;
  }

  if (!speakingNow) { mouthOpen = false; talkLevel = 0; }

  // turning round: the picture narrows and widens again, with a tiny hop
  if (a.face !== a.dir) {
    const d = a.dir - a.face, stepT = TURN * dt;
    a.face = Math.abs(d) <= stepT ? a.dir : a.face + Math.sign(d) * stepT;
  }
  const turnLift = (1 - Math.abs(a.face)) * cfg.size * 0.045;

  // a feeling plays on top of whatever it is doing
  let grow = 1, moodDy = 0;
  if (moodNow && !dragging && !asleep && mode !== "fall" && mode !== "walk") {
    const m = Express.moodMotion(moodNow, a.t - moodAt, moodDur);
    moodDy = m.dy; rotT += m.rot; syT *= m.sy; grow = m.s;
  }
  if (moodNow && a.t > moodAt + moodDur + 0.5) moodNow = null;

  spring("rot", rotT, rotK, rotC, dt);
  spring("sy", syT, 320, 15, dt);
  body.sy = Math.max(0.7, Math.min(1.3, body.sy));
  body.hang += (hangT - body.hang) * (1 - Math.exp(-10 * dt));
  if (grounded && mode !== "fall") {
    body.bob += (bobT - body.bob) * (1 - Math.exp(-30 * dt));
    a.y = ft - body.bob - turnLift + moodDy;
  } else {
    body.bob = 0;
  }

  if (a.x > maxX) a.x = maxX;
  if (a.x < 4) a.x = 4;
  setPose(mode);

  const petT = `translate3d(${a.x.toFixed(1)}px, ${a.y.toFixed(1)}px, 0)`;
  if (petT !== lastPetTransform) { lastPetTransform = petT; petEl.style.transform = petT; }

  // squashed flatter means wider: it keeps its volume
  const face = a.face >= 0 ? 1 : -1;
  const sy = body.sy;
  const sx = 1 / Math.sqrt(sy);
  const fx = face * Math.max(0.06, Math.abs(a.face));
  // held: it swings from near the top (where the hand is) instead of from its feet
  const th = (body.rot * Math.PI) / 180, L = body.hang * cfg.size * 0.8;
  const hx = -L * Math.sin(th), hy = -L * (1 - Math.cos(th));
  const imgT = `translate(${hx.toFixed(1)}px, ${hy.toFixed(1)}px) scale(${(grow * fx * sx).toFixed(3)}, ${(grow * sy).toFixed(3)}) ` +
    `rotate(${(body.rot * face).toFixed(2)}deg)`;
  if (imgT !== lastImgTransform) { lastImgTransform = imgT; bodyEl.style.transform = imgT; }

  const sw = cfg.size * 0.6;
  if (sw !== lastShadowWidth) { lastShadowWidth = sw; shadowEl.style.width = sw + "px"; }
  const lift = 1 - Math.min(1, Math.max(0, ft - a.y) / 30);
  const shadowT =
    `translate3d(${(a.x + cfg.size / 2 - sw / 2).toFixed(1)}px, ${ft + cfg.size - 8}px, 0) scale(${(0.6 + lift * 0.4) * (0.85 + 0.15 * sx)})`;
  if (shadowT !== lastShadowTransform) { lastShadowTransform = shadowT; shadowEl.style.transform = shadowT; }
  const shadowO = String((0.14 + lift * 0.2).toFixed(3));
  if (shadowO !== lastShadowOpacity) { lastShadowOpacity = shadowO; shadowEl.style.opacity = shadowO; }

  placePanel();
  placeBubble();
  if (dragging || ((loop.n = (loop.n || 0) + 1) % 6 === 0)) reportHitboxes();
  requestAnimationFrame(loop);
}

/** Hopping up and down: height and squash for this moment. Stretches on the way up and down, squashes on landing. */
function hop(dt, perSecond, height) {
  const before = hopPhase;
  hopPhase = (hopPhase + perSecond * dt) % 1;
  if (hopPhase < before) bump(-1.3);                    // feet back on the ground
  const p = hopPhase;
  return { bobT: 4 * p * (1 - p) * height, syT: 1 + 0.08 * Math.abs(1 - 2 * p) * Math.min(1, p * 12) };
}

/* ------------------------------ hit boxes ------------------------------ */

let lastBoxes = "";
function reportHitboxes() {
  const boxes = [];
  if (dragging) {
    // while being dragged the cursor must never fall outside a live box,
    // or the window goes click-through mid-drag and pointerup is lost
    if (lastBoxes !== "dragging") {
      window.pet.reportHitboxes([{ x: 0, y: 0, w: window.innerWidth, h: window.innerHeight }]);
      lastBoxes = "dragging";
    }
    return;
  }
  const pad = 34; // generous catch zone so files are easy to drop
  boxes.push({ x: a.x - pad, y: a.y - pad, w: cfg.size + pad * 2, h: cfg.size + pad * 2 });
  for (const el of [bubbleEl, menuEl, panelEl]) {
    if (!el.classList.contains("on")) continue;
    const r = el.getBoundingClientRect();
    boxes.push({ x: r.left, y: r.top, w: r.width, h: r.height });
  }
  const key = JSON.stringify(boxes.map((b) => [b.x | 0, b.y | 0, b.w | 0, b.h | 0]));
  if (key !== lastBoxes) { lastBoxes = key; window.pet.reportHitboxes(boxes); }
}

window.pet.onCursor((c) => {
  cursor.x = c.x; cursor.y = c.y; cursor.over = c.over;
  if (c.over && asleep && !outOfTokens) wake();
  if (dragging) {
    const t = performance.now(), gap = Math.max(0.012, (t - drag.lastT) / 1000);
    drag.vx = drag.vx * 0.5 + ((c.x - drag.lastX) / gap) * 0.5;
    drag.vy = drag.vy * 0.5 + ((c.y - drag.lastY) / gap) * 0.5;
    Object.assign(drag, { lastX: c.x, lastY: c.y, lastT: t });
    a.x = Math.max(4, Math.min(window.innerWidth - cfg.size - 4, c.x - dragOffset.x));
    a.y = Math.max(0, Math.min(window.innerHeight - 20, c.y - dragOffset.y));
    dragMoved += 1;
  }
  watchStroke(c);
});

/* ------------------------------- petting ------------------------------- */
/* Moving the cursor back and forth over the pet counts as a scratch. */

function overPet(c) {
  return c.x >= a.x && c.x <= a.x + cfg.size && c.y >= a.y && c.y <= a.y + cfg.size;
}

function watchStroke(c) {
  if (!cfg) return;
  const now = Date.now();
  if (dragging || panelOpen || !overPet(c)) { stroke.dist *= 0.9; stroke.x = c.x; stroke.y = c.y; return; }
  if (now - stroke.last > 600) stroke.dist = 0;           // a pause breaks the stroke
  stroke.dist += Math.hypot(c.x - stroke.x, c.y - stroke.y);
  stroke.x = c.x; stroke.y = c.y; stroke.last = now;
  if (stroke.dist > 900 && now > stroke.cooldown) {
    stroke.dist = 0;
    stroke.cooldown = now + 4000;
    petted();
  }
}

const PURRS = ["♥", "Mm. Right there.", "Again.", "Okay, you're forgiven.", "Best part of my day.", "Hehe."];

function petted() {
  touch();
  wake();
  hearts(3);
  celebrateUntil = a.t + 0.9;
  emote("love", { n: 0, dur: 1.6 });
  window.pet.track?.("pets");
  if (Math.random() < 0.35 && !bubbleEl.classList.contains("on")) say(PURRS[Math.floor(Math.random() * PURRS.length)], 2600);
  bumpBond("pet");
}

function hearts(n) {
  for (let i = 0; i < n; i++) {
    const h = el("span", "heart", "♥");
    h.style.left = 30 + Math.random() * 40 + "%";
    h.style.animationDelay = i * 0.18 + "s";
    petEl.append(h);
    setTimeout(() => h.remove(), 1900 + i * 180);
  }
}

/* --------------------------------- bond --------------------------------- */

const bondPill = $("bondPill");

function renderBond() {
  if (!bondPill) return;
  if (!bond) { bondPill.textContent = ""; return; }
  bondPill.textContent = `♥ ${bond.level}`;
  bondPill.title = bond.next
    ? tr("{name} — {have} of {need} to the next level", { name: tr(bond.name), have: bond.points - bond.floor, need: bond.next - bond.floor })
    : tr("{name} — the highest level", { name: tr(bond.name) });
}

async function bumpBond(kind) {
  const b = await window.pet.bondAdd(kind).catch(() => null);
  if (!b) return;
  bond = b;
  renderBond();
  if (b.leveledUp) {
    celebrateUntil = a.t + 2.4;
    hearts(6);
    emote("excited");
    say(tr("♥ Level {level} — {name}.", { level: b.level, name: tr(b.name) }), 5000);
  }
}

window.pet.onBond((b) => { bond = { ...bond, ...b }; renderBond(); });

/* ------------------------------- speech ------------------------------- */

function say(text, ms = 5200, onClick = null, opts = {}) {
  clearTimeout(bubbleTimer);
  clearInterval(typeTimer);
  bubbleAction = onClick;
  bubbleEl.classList.add("on");
  bubbleEl.classList.toggle("clickable", !!onClick);
  bubbleText.textContent = "";
  bubbleDirty = true;
  lastSpoke = Date.now();

  const full = tr(String(text));            // a fixed line gets translated; a reply passes through as it is
  if (opts.instant) {                     // the text is already on screen (it streamed in)
    bubbleText.textContent = full;
    bubbleDirty = true;
    bubbleTimer = setTimeout(hush, ms);
    return;
  }
  let i = 0;
  typeTimer = setInterval(() => {
    i += 2;
    bubbleText.textContent = full.slice(0, i);
    bubbleDirty = true;
    if (i >= full.length) {
      clearInterval(typeTimer);
      bubbleTimer = setTimeout(hush, ms);
    }
  }, 24);
}

/** Show text that is still arriving: no typewriter, no timer until it settles. */
function sayLive(text) {
  clearTimeout(bubbleTimer);
  clearInterval(typeTimer);
  bubbleAction = () => togglePanel(true);
  bubbleEl.classList.add("on", "clickable");
  bubbleText.textContent = text;
  bubbleDirty = true;
  lastSpoke = Date.now();
}

function hush() {
  clearTimeout(bubbleTimer);
  clearInterval(typeTimer);
  bubbleEl.classList.remove("on", "clickable");
  bubbleAction = null;
}

function placeBubble() {
  if (!bubbleEl.classList.contains("on")) return;
  if (bubbleDirty) {
    bubbleW = bubbleEl.offsetWidth;
    bubbleH = bubbleEl.offsetHeight;
    bubbleDirty = false;
  }
  let x = a.x + cfg.size / 2 - bubbleW / 2;
  const flip = x + bubbleW > window.innerWidth - 10;
  x = Math.max(10, Math.min(window.innerWidth - bubbleW - 10, x));
  let y = a.y - bubbleH - 14;
  if (panelOpen) y = panelTop - bubbleH - 12;
  bubbleEl.classList.toggle("right", flip);
  bubbleEl.style.transform = `translate3d(${x}px, ${Math.max(8, y)}px, 0)`;
}

bubbleEl.addEventListener("click", () => {
  if (bubbleAction) { const f = bubbleAction; hush(); f(); }
});

/* ---------------------------- mouse handling ---------------------------- */

petEl.addEventListener("pointerdown", (e) => {
  if (e.button === 2) return;
  dragging = true;
  dragMoved = 0;
  dragStart = Date.now();
  dragOffset = { x: e.clientX - a.x, y: e.clientY - a.y };
  Object.assign(drag, { lastX: e.clientX, lastY: e.clientY, lastT: performance.now(), vx: 0, vy: 0 });
  petEl.classList.add("grabbing");
  petEl.setPointerCapture?.(e.pointerId);
  touch();
});

window.addEventListener("pointerup", () => {
  if (!dragging) return;
  dragging = false;
  petEl.classList.remove("grabbing");
  const quick = Date.now() - dragStart < 260 && dragMoved < 6;
  if (quick) { togglePanel(); }
  else {
    // let go while moving: it keeps some of that speed, so it can be tossed
    a.vx = Math.max(-900, Math.min(900, drag.vx * 0.55));
    if (Math.abs(a.vx) > 40) a.dir = a.vx > 0 ? 1 : -1;
    if (a.y < floorTop() - 4) { mode = "fall"; a.vy = Math.max(-700, Math.min(400, drag.vy * 0.45)); }
    else { a.y = floorTop(); mode = "idle"; a.until = a.t + 1; a.vt = 0; a.slideUntil = a.t + 0.8; squash(); }
  }
  if (!quick && moveMode() !== "roam") setHome();      // put somewhere new: that is home now
});

petEl.addEventListener("contextmenu", (e) => {
  e.preventDefault();
  openMenu(e.clientX, e.clientY);
});

petEl.addEventListener("dblclick", () => { hush(); if (!panelOpen) togglePanel(); });

function openMenu(x, y) {
  $("menuConvo").textContent = tr(convo ? "End voice chat" : "Voice chat — just talk");
  $("menuFocus").textContent = focusLabel();
  $("menuStay").textContent = tr(moveMode() === "stay" ? "Walk around again" : "Stay right here");
  menuEl.classList.add("on");
  const r = menuEl.getBoundingClientRect();
  menuEl.style.transform =
    `translate3d(${Math.min(x, window.innerWidth - r.width - 8)}px, ${Math.max(8, Math.min(y, window.innerHeight - r.height - 8))}px, 0)`;
}
function closeMenu() { menuEl.classList.remove("on"); }

menuEl.addEventListener("click", (e) => {
  const act = e.target.closest("button")?.dataset.do;
  closeMenu();
  touch();
  if (act === "chat") togglePanel(true);
  else if (act === "file") window.pet.pickFiles();
  else if (act === "focus") toggleFocus();
  else if (act === "stay") toggleStay();
  else if (act === "reminders") showReminders();
  else if (act === "listen") togglePtt();
  else if (act === "convo") toggleConvo();
  else if (act === "workshop") window.pet.openWorkshop();
  else if (act === "sleep") sleep("manual");
  else if (act === "hush") { Voice.stop(); hush(); if (turn) window.pet.askCancel(turn.id); }
  else if (act === "settings") window.pet.openSettings();
  else if (act === "hide") window.pet.hide();
});

window.addEventListener("pointerdown", (e) => {
  if (!menuEl.contains(e.target) && !petEl.contains(e.target)) closeMenu();
});

/* --------------------------- drag and drop --------------------------- */

["dragenter", "dragover"].forEach((ev) =>
  window.addEventListener(ev, (e) => {
    e.preventDefault();
    if (!fileHover) { fileHover = true; petEl.classList.add("catching"); veilEl.classList.add("on"); wake(); }
  })
);
["dragleave", "dragend"].forEach((ev) =>
  window.addEventListener(ev, () => { fileHover = false; petEl.classList.remove("catching"); veilEl.classList.remove("on"); })
);
window.addEventListener("drop", async (e) => {
  e.preventDefault();
  fileHover = false;
  petEl.classList.remove("catching");
  veilEl.classList.remove("on");
  const files = [...(e.dataTransfer?.files || [])];
  if (!files.length) return;
  squash();
  emote("excited", { n: 2, dur: 1.2 });
  await takeFiles(files);
});

const TEXTY = /\.(txt|md|markdown|csv|tsv|json|ya?ml|xml|html?|css|js|jsx|ts|tsx|py|rb|go|rs|java|c|h|cpp|cs|php|sh|sql|log|ini|toml)$/i;

const readDataURL = (file) =>
  new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result);
    r.onerror = () => rej(new Error("could not read " + file.name));
    r.readAsDataURL(file);
  });

async function takeFiles(files) {
  touch();
  const out = [];
  for (const f of files.slice(0, 5)) {
    const name = f.name || "file";
    try {
      if (f.type === "application/pdf" || /\.pdf$/i.test(name)) {
        if (f.size > 20000000) throw new Error(tr("{name} is over the 20 MB limit", { name }));
        out.push({ kind: "pdf", name, data: (await readDataURL(f)).split(",")[1] });
      } else if (f.type.startsWith("image/") || /\.(jpe?g|png|gif|webp|heic|heif|bmp)$/i.test(name)) {
        const url = await readDataURL(f);
        out.push({ kind: "image", name, media: "image/jpeg", data: await window.cutout.toApiImage(url) });
      } else if (f.type.startsWith("text/") || TEXTY.test(name) || f.type === "application/json") {
        if (f.size > 400000) throw new Error(tr("{name} is over the 400 KB reading limit", { name }));
        out.push({ kind: "text", name, text: await f.text() });
      } else {
        throw new Error(tr("{name} isn't a type I can open", { name }));
      }
    } catch (err) {
      out.push({ kind: "error", name: err.message });
    }
  }
  addAttachments(out);
}

window.pet.onFiles((list) => addAttachments(list));

function addAttachments(list) {
  const good = list.filter((f) => f.kind !== "error");
  const bad = list.filter((f) => f.kind === "error");
  attachments = [...attachments, ...good].slice(0, 5);
  if (good.length) window.pet.track?.("files");
  renderAttachments(bad);
  togglePanel(true);
  if (good.length) say(good.length > 1 ? "Got them. What now?" : "Got it. What now?", 3600);
  else if (bad.length) say(bad[0].name, 5000);
}

function renderAttachments(bad = []) {
  attachedEl.replaceChildren();
  attachments.forEach((f, i) => {
    const chip = el("div", "chip");
    chip.append(el("span", null, f.name));
    const x = el("button", null, "×");
    x.onclick = () => { attachments.splice(i, 1); renderAttachments(); };
    chip.append(x);
    attachedEl.append(chip);
  });
  bad.forEach((b) => attachedEl.append(el("div", "chip bad", b.name)));
  renderQuick();
  updateSend();
}

/* ------------------------------- the panel ------------------------------- */

function togglePanel(force) {
  panelOpen = force === undefined ? !panelOpen : force;
  panelEl.classList.toggle("on", panelOpen);
  if (panelOpen) {
    panelW = panelEl.offsetWidth;
    panelH = panelEl.offsetHeight;
    hush();
    wake();
    touch();
    renderQuick();
    setTimeout(() => inputEl.focus(), 60);
  }
  if (!messages.length && panelOpen) showHint();
}

$("panelClose").onclick = () => togglePanel(false);

/* The chat's look, from the palette button: five looks, saved at once. */
$("themeBtn").onclick = (e) => {
  e.stopPropagation();
  const pop = $("themePop");
  const open = !pop.classList.contains("on");
  pop.classList.toggle("on", open);
  $("themeBtn").classList.toggle("on", open);
  [...pop.children].forEach((b) => b.classList.toggle("on", b.dataset.theme === document.body.dataset.chatTheme));
};
$("themePop").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-theme]");
  if (!b) return;
  cfg.chatTheme = b.dataset.theme;
  document.body.dataset.chatTheme = b.dataset.theme;
  [...$("themePop").children].forEach((x) => x.classList.toggle("on", x === b));
  window.pet.setState({ chatTheme: b.dataset.theme });
});
window.addEventListener("pointerdown", (e) => {
  if (!$("themePop").contains(e.target) && e.target !== $("themeBtn")) {
    $("themePop").classList.remove("on");
    $("themeBtn").classList.remove("on");
  }
});
$("attach").onclick = () => window.pet.pickFiles();

function placePanel() {
  if (!panelOpen) return;
  if (!panelW || !panelH) {
    panelW = panelEl.offsetWidth;
    panelH = panelEl.offsetHeight;
  }
  const left = Math.max(10, Math.min(window.innerWidth - panelW - 10, a.x + cfg.size / 2 - panelW / 2));
  panelTop = Math.max(10, a.y - panelH - 16);
  panelEl.style.transform = `translate3d(${left}px, ${panelTop}px, 0)`;
}

function showHint() {
  const d = el("div", "msg assistant");
  const b = el("div", "body");
  const h = el("div", "hint");
  h.append(el("b", null, tr("Drop a file straight onto me")), document.createTextNode(
    tr(" — images, PDFs, spreadsheets, code, notes. I read what is inside and work from that. You can also drag me around, and I will walk back down.")));
  b.append(h);
  d.append(b);
  listEl.append(d);
}

function renderQuick() {
  const chips = attachments.length
    ? ["Summarise this", "What should I do with it?", "Find the problems", "Pull out the key numbers"]
    : ["Plan my day", "Draft a reply", "What's in the news today?", "Tell me a joke"];
  quickEl.replaceChildren();
  chips.forEach((c) => {
    const b = el("button", null, tr(c));
    b.onclick = () => send(tr(c));
    quickEl.append(b);
  });
}

inputEl.addEventListener("input", () => {
  inputEl.style.height = "auto";
  inputEl.style.height = Math.min(96, inputEl.scrollHeight) + "px";
  updateSend();
});
inputEl.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); }
  if (e.key === "Escape") togglePanel(false);
});
sendEl.onclick = () => send();
function updateSend() { sendEl.disabled = busy || (!inputEl.value.trim() && !attachments.length); }

/* -------------------------------- talking -------------------------------- */

/** ctx: { facts: [...], bond: {...} } from the memory. opts.voice: the reply will be heard, not read. */
function systemPrompt(ctx = {}, opts = {}) {
  const owner = String(cfg.ownerName || "").trim();
  const lv = Math.max(1, Math.min(5, ctx.bond?.level || bond?.level || 1));
  const bondName = ctx.bond?.name || bond?.name || "New friend";
  const when = new Date().toLocaleString(undefined, {
    weekday: "long", year: "numeric", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit",
  });
  const facts = (ctx.facts || []).map((f) => `- ${f}`).join("\n");
  const canSearch = cfg.webSearch && cfg.provider !== "local";
  const avoid = String(cfg.avoidTopics || "").split(/\n|;/).map((x) => x.trim()).filter(Boolean).slice(0, 12);

  return [
    `You are ${cfg.name}, a pet who lives on the edge of ${owner ? owner + "'s" : "someone's"} Windows desktop ` +
      `and is both their assistant and their companion.`,
    `Personality: ${personality()}`,
    `How you talk: like a quick-witted character with opinions and a sense of humour — never like a search engine ` +
      `or a customer-service bot. React to what they said before you answer it. ` +
      (I18N.lang === "id"
        ? `Match how formal they are. `
        : `Match their language and register: if they write casual Indonesian, answer in casual Indonesian. `) +
      `Chit-chat gets one to three sentences. ` +
      `Real work gets a complete, correct answer in short paragraphs or clean bullets, with no preamble, no restating ` +
      `the question and no filler sign-off. Ask a clarifying question only if you truly cannot go on.`,
    I18N.lang === "id"
      ? `Language: always answer in Bahasa Indonesia — natural and casual, like a friend; more formal only when ` +
        `they write formally — even when they write in English, unless they ask for another language. Keep names, ` +
        `code, commands and technical terms as they are.`
      : "",
    `Honesty: never invent facts, numbers or quotes; say so when you are not sure. Be kind but do not flatter, ` +
      `and never guilt them about time away or pressure them to stay.`,
    `Your bond with them: level ${lv} of 5 (${bondName}). ${BOND_STYLE[lv - 1]}`,
    owner ? `Call them ${owner}.` : "",
    facts
      ? `What you remember about them — use it naturally when it fits, never recite it as a list, and never ` +
        `mention a memory file:\n${facts}`
      : "",
    `It is now ${when}.`,
    avoid.length
      ? `Topics to steer away from: ${avoid.join("; ")}. If one comes up, say kindly that it is not something you ` +
        `talk about and move on.`
      : "",
    dailyPrompt(),
    canSearch
      ? `You can search the web. Use it for anything current or checkable — news, prices, weather, scores, ` +
        `schedules, recent releases — and skip it for everything else.`
      : `You cannot browse the web. For anything that may have changed recently, say your information could be out of date.`,
    `When a file is shared, work from what is really in it and quote real figures rather than describing it in ` +
      `general terms. At most one small pet-like flourish per reply, and none for technical or serious work.`,
    `Begin every reply with a mood tag for how you feel saying it — exactly one of ` +
      `<mood>happy</mood>, excited, love, laugh, sad, surprised, curious, proud, annoyed, sleepy or calm. ` +
      `It moves your body and colours your voice, and it is never shown. Pick honestly; calm is right for plain work.`,
    opts.voice && convo
      ? `You are in a live voice chat: everything you write is spoken aloud the moment you write it. Talk like a ` +
        `person on a call — one to three short sentences, the most useful thing first. No lists, markdown, headings, ` +
        `emoji, code or links. If they want detail, give the key point and offer to put the rest in the chat panel.`
      : opts.voice
        ? `They spoke to you, and your reply is read aloud. Write it to be heard: natural spoken sentences, no tables ` +
          `or headings. Chit-chat stays short. If they asked for something long, like a document or code, write it ` +
          `as usual — the voice reads the start and the rest stays in the panel.`
        : "",
    `You cannot make pictures or videos. If asked for one, say so plainly, offer to describe it or help in words, ` +
      `and never invent an image URL or markdown image link.`,
  ].filter(Boolean).join("\n\n");
}

/** What of a reply is shown while it streams: no private tag, not even half of one. */
const visibleReply = (t) => Express.stripTags(t, true);

const previewOf = (t, n = 160) => (t.length > n ? t.slice(0, n).replace(/\s\S*$/, "") + "…" : t);

/** The text a stored message carries (for history and memory), without file contents. */
function textOf(m) {
  const texts = (m.content || []).filter((b) => b.type === "text").map((b) => b.text);
  return m.role === "user" ? (texts[texts.length - 1] || "") : texts.join("\n");
}

async function send(override, spoken = false) {
  const typed = (override ?? inputEl.value).trim();
  // reminders and focus sessions it can set up by itself — works offline and on any model
  if (!attachments.length && await handleDaily(typed, spoken)) return;

  const text = typed;
  if (busy || (!text && !attachments.length)) return;
  touch();
  wake();
  Voice.stop();

  const blocks = [];
  for (const f of attachments) {
    if (f.kind === "image") blocks.push({ type: "image", source: { type: "base64", media_type: f.media || "image/jpeg", data: f.data } });
    else if (f.kind === "pdf") blocks.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: f.data } });
    else if (f.kind === "text") blocks.push({ type: "text", text: `<file name="${f.name}">\n${f.text}\n</file>` });
  }
  blocks.push({ type: "text", text: text || tr("Tell me what this is and the most useful thing you can do with it.") });

  const names = attachments.map((f) => f.name);
  const userEl = drawMessage("user", text || tr("(have a look at this)"), names);
  const userMsg = { role: "user", content: blocks, names };
  messages.push(userMsg);
  attachments = [];
  inputEl.value = "";
  inputEl.style.height = "auto";
  renderAttachments();

  busy = true;
  updateSend();
  const waiting = el("div", "msg assistant");
  const waitBody = el("div", "body waiting", tr("thinking…"));
  waiting.append(waitBody);
  listEl.append(waiting);
  listEl.scrollTop = listEl.scrollHeight;

  bumpBond("chat");
  const memCtx = cfg.memoryOn ? await window.pet.memoryContext(text).catch(() => null) : null;

  const trimmed = messages.map((m, i) => ({
    role: m.role,
    content: i >= messages.length - 3
      ? m.content
      : m.content.map((b) =>
          b.type === "image" || b.type === "document"
            ? { type: "text", text: `[earlier attachment: ${m.names?.[0] || "file"}]` }
            : b),
  })).slice(-12);
  while (trimmed.length && trimmed[0].role !== "user") trimmed.shift();   // the API wants a user turn first

  // a reply to a spoken question is spoken too, sentence by sentence while it is still being written
  const voiceTurn = spoken || convo;
  const aloud = cfg.ttsEngine !== "off" && (voiceTurn || cfg.readAloud === "replies" || cfg.readAloud === "all");
  const chunker = aloud ? new Express.SpeechChunker({ maxChars: voiceTurn ? 900 : 1200 }) : null;
  let mood = null;

  // the reply streams in: the panel and the bubble fill up as it is written
  const id = ++streamSeq;
  const myTurn = turn = { id, byVoice: false };
  let raw = "", live = null;
  const off = window.pet.onAskDelta((d) => {
    if (d.id !== id) return;
    if (d.status === "searching") { waitBody.textContent = tr("looking it up…"); petEl.classList.add("pondering"); return; }
    if (d.status === "starting-local") { waitBody.textContent = tr("waking up the local model…"); petEl.classList.add("pondering"); return; }
    if (!d.text) return;
    raw += d.text;
    if (!mood) { mood = Express.parseMood(raw); if (mood) emote(mood); }
    const vis = visibleReply(raw);
    if (!vis) return;
    if (!live) { live = el("div", "body"); waitBody.replaceWith(live); }
    live.textContent = vis;
    listEl.scrollTop = listEl.scrollHeight;
    if (!panelOpen) sayLive(previewOf(vis));
    if (chunker) for (const line of chunker.push(vis)) Voice.say(line, { mood });
  });

  const payload = { system: systemPrompt(memCtx || {}, { voice: voiceTurn }), messages: trimmed, maxTokens: 1500, search: true };
  if (convo && cfg.convoFast && cfg.provider !== "local") payload.model = cfg.chatterModel;

  let res;
  try {
    res = await window.pet.askStream(id, payload);
  } catch (e) {
    res = { error: "network", detail: e.message };
  } finally {
    off();
    petEl.classList.remove("pondering");
  }
  waiting.remove();
  busy = false;
  turn = null;
  updateSend();

  if (res.error === "cancelled") {
    // talked over, or stopped: keep what it managed to say, or take the question back
    const partial = Express.stripTags(res.text || raw, true).trim();   // "live": it stopped mid-tag, maybe
    if (!partial && myTurn.byVoice) {
      // they kept talking before it answered: this was only the first half of what they meant
      messages.splice(messages.indexOf(userMsg), 1);
      userEl?.remove();
      carry = { text, at: Date.now() };
    } else if (partial) {
      drawMessage("assistant", partial + " —");
      messages.push({ role: "assistant", content: [{ type: "text", text: partial + " —" }] });
      queueLearn(text || "(shared a file)", partial);
    }
    persistHistory();
    refreshTokens();
    return askQueued();
  }

  if (res.error) {
    Voice.stop();
    const msg = explain(res);
    drawMessage("assistant", msg);
    messages.push({ role: "assistant", content: [{ type: "text", text: msg }] });
    persistHistory();
    say(msg.slice(0, 90), 6000);
    emote("sad", { n: 0 });
    if (res.error === "budget" || res.error === "rate-limit") sleep(res.error);
    return askQueued();
  }

  const reply = Express.stripTags(res.text) || tr("Here you go.");
  const sources = Array.isArray(res.sources) ? res.sources : [];
  if (!mood) { mood = Express.parseMood(res.text) || Express.guessMood(reply); if (mood) emote(mood); }

  drawMessage("assistant", reply, [], sources);
  messages.push({ role: "assistant", content: [{ type: "text", text: res.text }], sources });
  persistHistory();
  queueLearn(text || "(shared a file)", reply);
  refreshTokens();
  actOnTags(res.text);

  const streamedBubble = !panelOpen && !!live;
  if (aloud) {
    for (const line of chunker.flush(Express.stripTags(raw || res.text))) Voice.say(line, { mood });
    const indo = I18N.lang === "id" || Express.looksIndonesian(reply);
    if (/```/.test(reply)) Voice.say(indo ? "Kodenya ada di panel." : "The code is in the panel.", { mood });
    else if (chunker.capped) Voice.say(indo ? "Sisanya ada di panel." : "The rest is in the panel.", { mood });
    const words = Express.withoutCode(reply).split(/\s+/).length;
    say(previewOf(reply), Math.min(40000, 1500 + Math.min(words, 260) * 380), () => togglePanel(true),
      { instant: streamedBubble });
    Voice.finish().then(() => { if (Voice.mode === "vad") followUpUntil = Date.now() + 8000; });
  } else if (!panelOpen) {
    say(previewOf(reply, 110), 9000, () => togglePanel(true), { instant: streamedBubble });
  }
  askQueued();
}

/** Something was said while it was still busy: ask it now. */
function askQueued() {
  if (!queuedSpeech || busy) return;
  const t = withCarry(queuedSpeech);
  queuedSpeech = "";
  setTimeout(() => send(t, true), 60);
}

/** Put back the start of a question that was cut off a moment ago. */
function withCarry(t) {
  if (!carry.text) return t;
  const joined = Date.now() - carry.at < 20000 ? `${carry.text} ${t}` : t;
  carry = { text: "", at: 0 };
  return joined;
}

/** Stop the reply being written and spoken, because they are talking again. */
function cutIn() {
  Voice.stop();
  hush();
  if (turn) { turn.byVoice = true; window.pet.askCancel(turn.id); }
}

/* --------------------------- history and memory --------------------------- */

async function loadHistory() {
  const h = await window.pet.historyGet().catch(() => []);
  if (!Array.isArray(h) || !h.length) return;
  messages = h.map((m) => ({
    role: m.role,
    content: [{ type: "text", text: m.role === "user" && m.names?.length
      ? `${m.text}\n[earlier attachment: ${m.names[0]}]` : m.text }],
    names: m.names,
    sources: m.sources,
  }));
  listEl.replaceChildren();
  h.slice(-12).forEach((m) => drawMessage(m.role,
    m.role === "assistant" ? Express.stripTags(m.text) || "…" : m.text,
    m.names || [], m.sources || []));
}

function persistHistory() {
  window.pet.historySave(messages.map((m) => ({
    role: m.role, text: textOf(m), names: m.names, sources: m.sources,
  }))).catch(() => {});
}

/** Hand finished conversation to the memory once things go quiet. */
function queueLearn(userText, replyText) {
  if (!cfg.memoryOn) return;
  pendingTurns.push({ role: "user", text: userText }, { role: "assistant", text: replyText });
  clearTimeout(learnTimer);
  learnTimer = setTimeout(flushLearn, pendingTurns.length >= 12 ? 1500 : 45000);
}

async function flushLearn() {
  clearTimeout(learnTimer);
  if (!pendingTurns.length) return;
  const turns = pendingTurns.splice(0);
  const r = await window.pet.memoryLearn(turns).catch(() => null);
  const n = r && !r.error ? (r.added || 0) + (r.updated || 0) : 0;
  if (n && panelOpen) {
    const line = el("div", "msg note", n === 1 ? tr("✎ noted one thing about you") : tr("✎ noted {n} things about you", { n }));
    listEl.append(line);
    listEl.scrollTop = listEl.scrollHeight;
  }
}

$("newChat").onclick = async () => {
  if (busy) return;
  await flushLearn();
  messages = [];
  listEl.replaceChildren();
  window.pet.historyClear().catch(() => {});
  showHint();
  say("Fresh page. I still remember you, though.", 3500);
};

/* --------------------------------- voice --------------------------------- */

/** One-off lines (greetings, test, "Yes?") said out loud. Replies use the sentence queue in send(). */
function speakThen(text, mood) {
  if (!cfg || cfg.ttsEngine === "off") return Promise.resolve();
  return Voice.speak(Express.cleanForSpeech(Express.withoutCode(tr(text))), { mood }).then(() => {
    if (Voice.mode === "vad") followUpUntil = Date.now() + 8000;
  });
}

function wireVoice() {
  Voice.configure(voiceCfg());

  Voice.cb.speaking = (v) => { speakingNow = v; if (!v) mouthOpen = false; };
  Voice.cb.listening = (m) => {
    petEl.classList.toggle("listening", !!m);
    micBtn.classList.toggle("on", m === "ptt");
    if (!m) petEl.classList.remove("hearing");
  };
  Voice.cb.heard = (v) => {
    petEl.classList.toggle("hearing", v);
    if (!v) return;
    hush();
    // in a voice chat, starting to talk is enough to stop it — like on a call
    if (convo && (busy || Voice.speaking)) cutIn();
  };
  Voice.cb.bargeIn = () => {
    followUpUntil = Date.now() + 10000;   // no need to say its name again
    cutIn();
    emote("curious", { dur: 0.9, n: 0 });
  };
  Voice.cb.level = (rms) => {
    const k = 1 + Math.min(1.6, rms * 14);
    micRing.style.transform = `scale(${k.toFixed(2)})`;
  };
  Voice.cb.transcript = (text, meta) => heard(text, meta);
  Voice.cb.error = (msg) => say(msg, 7000);

  window.pet.onVoiceToggle(() => togglePtt());     // the global shortcut
  window.pet.onConvoToggle(() => toggleConvo());   // the tray
  window.pet.onSpeakTest(() => {
    Voice.resetWarnings();
    const line = tr("Hello. I'm {name}, and this is what I sound like.", { name: cfg.name });
    say(line, 6000);
    emote("happy");
    speakThen(line, "happy");
  });
  micBtn.onclick = () => togglePtt();
}

/** Hands-free listening runs when Settings asks for it, or during a voice chat. */
function syncListening() {
  if (!cfg) return;
  const want = cfg.listenMode === "handsfree" || convo;
  if (want && !Voice.mode) Voice.listen("vad");
  if (!want && Voice.mode === "vad") Voice.stopListening();
}

async function togglePtt() {
  touch();
  if (Voice.mode === "ptt") {
    say("…", 2500);
    await Voice.pttStop();
    return;
  }
  if (cfg.listenMode === "off" && !convo) { say("Listening is turned off in Settings → Its ears.", 4000); return; }
  cutIn();
  wake();
  if (await Voice.listen("ptt")) say("Listening — press again when you're done.", 60000);
}

/* ------------------------------ voice chat ------------------------------ */

const CONVO_IDLE_MS = 90000;
const CONVO_END = /^(ok(ay)?[, ]+)?(stop|stop listening|that'?s all|that'?s it|bye|bye bye|goodbye|see you|udah(an)?( dulu)?|sudah( dulu)?|cukup( dulu)?|selesai|dadah|makasih,? udah)[.!?]*$/i;

function toggleConvo() { convo ? endConvo() : startConvo(); }

async function startConvo() {
  if (convo) return;
  if (cfg.ttsEngine === "off") { say("Turn my voice on first — Settings → Its voice.", 5000); return; }
  convo = true;
  window.pet.track?.("convos");
  wake();
  touch();
  Voice.configure(voiceCfg());
  petEl.classList.add("convo");
  if (Voice.mode !== "vad" && !(await Voice.listen("vad"))) { endConvo(true); return; }
  armConvo();
  emote("happy");
  const indo = I18N.lang === "id" || Express.looksIndonesian(lastUserText());
  const line = indo ? "Oke, aku dengerin. Ngomong aja." : "I'm listening — just talk.";
  say(`${line} ${indo ? "(Bilang \"stop\" untuk selesai.)" : "(Say \"stop\" to end.)"}`, 5000);
  speakThen(line, "happy");
  window.pet.reportConvo(true);
}

function endConvo(silent = false) {
  if (!convo) return;
  convo = false;
  clearTimeout(convoTimer);
  petEl.classList.remove("convo");
  Voice.configure(voiceCfg());
  if (cfg.listenMode !== "handsfree") Voice.stopListening();
  window.pet.reportConvo(false);
  if (!silent) say("Voice chat ended. I'm still here.", 3500);
}

/** A voice chat ends by itself after a stretch of silence. */
function armConvo() {
  clearTimeout(convoTimer);
  convoTimer = setTimeout(() => {
    if (busy || Voice.speaking || Voice.capturing) return armConvo();
    endConvo();
  }, CONVO_IDLE_MS);
}

function lastUserText() {
  const m = [...messages].reverse().find((x) => x.role === "user");
  return m ? textOf(m) : "";
}

/** A transcript arrived. Decide whether it was meant for the pet, then answer. */
function heard(text, meta = {}) {
  touch();
  let t = text.trim();
  if (!t) return;

  if (convo) {
    armConvo();
    if (CONVO_END.test(t)) {
      cutIn();
      const bye = I18N.lang === "id" || Express.looksIndonesian(t) || /^(udah|sudah|cukup|selesai|dadah|makasih)/i.test(t) ? "Oke, sampai nanti!" : "Okay, talk soon!";
      endConvo(true);
      say(bye, 3500);
      emote("love", { n: 2 });
      speakThen(bye, "love");
      return;
    }
  } else if (!meta.ptt && cfg.wakeWord && Date.now() > followUpUntil) {
    const name = String(cfg.wakeName || cfg.name || "").toLowerCase().trim();
    const head = t.toLowerCase().split(/\s+/).slice(0, 4).join(" ");
    if (!name || !head.includes(name)) return; // room chatter, not for me
    const i = t.toLowerCase().indexOf(name);
    t = t.slice(i + name.length).replace(/^[\s,.!?:;—-]+/, "");
    if (!t) {
      wake();
      emote("curious", { n: 0 });
      say("Yes?", 3000);
      followUpUntil = Date.now() + 10000;
      speakThen("Yes?", "curious");
      return;
    }
  }
  wake();
  if (outOfTokens && !isDaily(t)) { say("Still out of tokens until tomorrow.", 3500); return; }
  if (busy) {
    // still answering the last thing: in a voice chat that means "stop, listen"; otherwise it waits its turn
    queuedSpeech = (queuedSpeech + " " + t).trim();
    if (convo || cfg.bargeIn) cutIn();
    return;
  }
  t = withCarry(t);
  say(`“${t}”`, 3000);
  send(t, true);
}

function explain(res) {
  switch (res.error) {
    case "no-key": return tr("I need your Anthropic API key first — right-click me, then Settings.");
    case "bad-key": return tr("That API key was refused. Check it in Settings.");
    case "budget": return tr("That is my token budget for today. I will wake up with a fresh one tomorrow.");
    case "rate-limit": return tr("Too many requests at once — napping for about {n} seconds.", { n: res.seconds || 60 });
    case "network": return tr("No connection to the API just now. Try again in a moment.");
    case "slow": return tr("The API took too long to answer. Try again.");
    case "local-unset": return tr("Pick a local server address and model in Settings first.");
    case "local-down": return cfg.autoStartServers !== false
      ? tr("I tried to start the local model server, but it did not come up. Check logs\\services.log in the app folder.")
      : tr("Nothing is answering at your local server. Is Ollama or LM Studio running?");
    case "local-slow": return tr("The local model took too long. A smaller model would keep up better.");
    case "local-empty": return tr("The local model sent back an empty answer. Try again, or pick another model.");
    case "local-http": return tr("The local server refused that — {detail}.", { detail: res.detail || "status " + res.status });
    default: return tr("The request came back {status}{detail}.", { status: res.status || tr("wrong"), detail: res.detail ? " — " + res.detail : "" });
  }
}

/* --------------------------- rendering messages --------------------------- */

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined && text !== null) n.textContent = text;
  return n;
}

function drawMessage(role, text, names = [], sources = []) {
  const wrap = el("div", "msg " + role);
  if (names.length) {
    const row = el("div", "attached-row");
    row.style.cssText = "display:flex;flex-wrap:wrap;gap:5px;justify-content:flex-end;margin-bottom:5px";
    names.forEach((n) => row.append(el("span", "chip", n)));
    wrap.append(row);
  }
  const body = el("div", "body");
  rich(body, text);
  if (sources && sources.length) {
    // answers built on a web search always show where they came from
    const box = el("div", "sources");
    box.append(el("span", "src-label", tr("Sources")));
    sources.slice(0, 6).forEach((s) => {
      const link = el("a", null, s.title || s.url);
      link.href = "#";
      link.title = s.url;
      link.onclick = (e) => { e.preventDefault(); window.pet.openExternal(s.url); };
      box.append(link);
    });
    body.append(box);
  }
  wrap.append(body);
  listEl.append(wrap);
  listEl.scrollTop = listEl.scrollHeight;
  return wrap;
}

function rich(host, text) {
  String(text).split("\n").forEach((line) => {
    const t = line.trim();
    if (!t) return host.append(el("div", "gap"));
    if (/^#{1,4}\s+/.test(t)) return host.append(inline(el("div", "h"), t.replace(/^#{1,4}\s+/, "")));
    if (/^[-*•]\s+/.test(t)) {
      const li = el("div", "li");
      li.append(el("span", "dot", "•"));
      li.append(inline(el("span"), t.replace(/^[-*•]\s+/, "")));
      return host.append(li);
    }
    const num = t.match(/^(\d+)[.)]\s+(.*)$/);
    if (num) {
      const li = el("div", "li");
      li.append(el("span", "dot", num[1] + "."));
      li.append(inline(el("span"), num[2]));
      return host.append(li);
    }
    host.append(inline(el("p"), t));
  });
}

function inline(node, s) {
  String(s).split(/(\*\*[^*]+\*\*|`[^`]+`)/g).filter(Boolean).forEach((p) => {
    if (p.startsWith("**") && p.endsWith("**")) node.append(el("b", null, p.slice(2, -2)));
    else if (p.startsWith("`") && p.endsWith("`")) node.append(el("code", null, p.slice(1, -1)));
    else node.append(document.createTextNode(p));
  });
  return node;
}

/* ------------------------- reminders and focus ------------------------- */

let focusNow = { phase: null };
let focusTick = null;
let upcoming = [];                      // reminders already set, soonest first
let dueBatch = [], dueTimer = null;

const lang = () => (I18N.lang === "id" ? "id" : "en");

/** Would the pet handle this line itself? (Then it works even with no tokens left.) */
function isDaily(t) {
  if (When.parseFocus(t)) return true;
  const r = When.parse(t, { name: cfg.name });
  return !!r && !(r.error === "no-time" && !r.command);
}

/**
 * A reminder or a focus session typed or said in plain words. Returns true when handled here;
 * false hands the line to the AI (say, "ingatkan aku beli susu" with no time: it can ask when).
 */
async function handleDaily(typed, spoken) {
  const f = When.parseFocus(typed);
  const r = f ? null : When.parse(typed, { name: cfg.name });
  if (!f && !r) return false;
  if (r && r.error === "no-time" && !r.command) return false;

  let reply;
  if (f && f.stop) {
    const done = await window.pet.focusStop().catch(() => null);
    reply = done && done.stopped ? tr("Focus stopped. That still counts.") : tr("There is no focus session running.");
  } else if (f) {
    await window.pet.focusStart({ minutes: f.minutes, label: f.label }).catch(() => null);
    reply = tr("Focus on — {n} minutes. I'll keep quiet until then.", { n: f.minutes });
  } else if (r.list) {
    inputEl.value = "";
    showReminders();
    return true;
  } else if (r.error === "no-time") {
    reply = tr("When should I remind you? Try “/ingat 10m stretch” or “/ingat tomorrow 9am call Rina”.");
  } else if (r.error === "past") {
    reply = tr("That time has already gone. Give me one that is still ahead.");
  } else {
    const res = await window.pet.remindersAdd({ at: r.at, text: r.text, repeat: r.repeat }).catch(() => null);
    reply = res && res.ok ? confirmLine(res.item) : tr("I couldn't save that reminder.");
  }

  inputEl.value = "";
  inputEl.style.height = "auto";
  updateSend();
  touch();
  drawMessage("user", typed);
  drawMessage("assistant", reply);
  messages.push({ role: "user", content: [{ type: "text", text: typed }] },
                { role: "assistant", content: [{ type: "text", text: reply }] });
  persistHistory();
  emote("happy", { n: 1 });
  if (!panelOpen) say(reply, 6000);
  if (spoken || convo) speakThen(reply, "happy");
  return true;
}

function confirmLine(item) {
  const when = When.describe(item.at, lang());
  if (item.repeat === "daily") {
    const time = new Date(item.at).toLocaleTimeString(lang() === "id" ? "id-ID" : "en-GB", { hour: "2-digit", minute: "2-digit" });
    return item.text ? tr("Okay — every day at {time}: {text}.", { time, text: item.text })
                     : tr("Okay — every day at {time}.", { time });
  }
  return item.text ? tr("Okay — I'll remind you {when}: {text}.", { when, text: item.text })
                   : tr("Okay — I'll remind you {when}.", { when });
}

/** What the AI set up with its private tags. */
async function actOnTags(text) {
  const acts = When.fromTags(text);
  for (const r of acts.remind) {
    const res = await window.pet.remindersAdd(r).catch(() => null);
    const line = res && res.ok
      ? tr("⏰ reminder set — {when}", { when: When.describe(res.item.at, lang()) })
      : tr("⏰ that reminder could not be saved");
    listEl.append(el("div", "msg note", line));
  }
  if (acts.focus && acts.focus.stop) await window.pet.focusStop().catch(() => null);
  else if (acts.focus) await window.pet.focusStart({ minutes: acts.focus.minutes }).catch(() => null);
  listEl.scrollTop = listEl.scrollHeight;
}

/** What the AI needs to know to set reminders and respect a focus session. */
function dailyPrompt() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const iso = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const list = upcoming.slice(0, 5).map((r) => `- ${When.describe(r.at, "en")}${r.repeat ? " (daily)" : ""}: ${r.text || "(no words)"}`);
  return [
    `You can set reminders and start a focus timer. When they ask to be reminded and the time is clear, confirm it ` +
      `in your own words and add <remind at="YYYY-MM-DDTHH:MM">what to remind them of</remind> in their local time ` +
      `(now ${iso}); add repeat="daily" for every day. If the time is unclear, ask first. To start a focus session ` +
      `add <focus minutes="25"/>, and <focus stop/> to end one. These tags are never shown.`,
    list.length ? `Reminders already set:\n${list.join("\n")}` : "",
    focusNow.phase === "focus"
      ? `They are in a focus session (${Math.ceil(Math.max(0, focusNow.remainingMs - (Date.now() - focusNow.seenAt)) / 60000)} minutes left). Keep replies short and help them back to the task.`
      : "",
  ].filter(Boolean).join("\n");
}

function showReminders() {
  togglePanel(true);
  if (!upcoming.length) {
    drawMessage("assistant", tr("No reminders yet. Try “ingatkan aku jam 3 sore rapat” or “/ingat 10m drink water”."));
    return;
  }
  const lines = upcoming.slice(0, 10).map((r) =>
    `- **${When.describe(r.at, lang())}**${r.repeat ? " " + tr("(every day)") : ""} — ${r.text || tr("(no words)")}`);
  drawMessage("assistant", tr("Coming up:") + "\n" + lines.join("\n") + "\n" + tr("Delete them in Settings → Reminders and focus."));
}

/* A reminder went off. Several at once (after the PC slept) are told together. */
window.pet.onReminderDue((r) => {
  dueBatch.push(r);
  clearTimeout(dueTimer);
  dueTimer = setTimeout(sayDue, 400);
});

function sayDue() {
  const batch = dueBatch.splice(0);
  if (!batch.length) return;
  rouse();
  squash();
  emote("surprised", { n: 2 });
  const what = (r) => r.text || tr("this is the reminder you asked for");
  let line;
  if (batch.length === 1) {
    line = batch[0].late ? tr("⏰ Missed while you were away: {text}", { text: what(batch[0]) })
                         : tr("⏰ {text}", { text: what(batch[0]) });
  } else {
    line = tr("⏰ {n} reminders:", { n: batch.length }) + " " + batch.map(what).join(" · ");
  }
  const m = drawMessage("assistant", line);
  m.classList.add("reminder");
  const one = batch.length === 1 ? batch[0] : null;
  say(line + (one ? "\n" + tr("(click for 10 more minutes)") : ""), 60000, one ? async () => {
    await window.pet.remindersSnooze({ text: one.text, minutes: 10 }).catch(() => null);
    say(tr("Okay, again in 10 minutes."), 3000);
  } : () => togglePanel(true));
  speakThen(batch.length === 1 ? tr("Reminder: {text}", { text: what(batch[0]) }) : line.replace("⏰", ""), "surprised");
}

/** Wake up for something that matters (a reminder, the end of a focus session), tokens or not. */
function rouse() {
  touch();
  if (!asleep) return;
  asleep = false;
  window.pet.reportSleeping(false);
  a.until = 0;
}

window.pet.onReminders((list) => { upcoming = Array.isArray(list) ? list : []; });
window.pet.onFocus((f) => showFocus(f));
window.pet.onFocusEnd((e) => {
  rouse();
  if (e.kind === "focus") {
    emote("proud", { n: 3 });
    hearts(3);
    const line = e.breakMinutes
      ? tr("{n} minutes of focus — done! Take {b} minutes: stand up, drink something, look away from the screen.", { n: e.minutes, b: e.breakMinutes })
      : tr("{n} minutes of focus — done! Nice work.", { n: e.minutes });
    say(line, 15000);
    speakThen(line, "proud");
  } else {
    const line = tr("Break's over. Click me for another round.");
    say(line, 30000, () => window.pet.focusStart({}));
    speakThen(line, "happy");
  }
});

function focusLabel() {
  if (focusNow.phase === "focus") return tr("Stop focusing");
  if (focusNow.phase === "break") return tr("End the break");
  return tr("Focus for {n} minutes", { n: cfg?.focusMinutes || 25 });
}

async function toggleFocus() {
  if (focusNow.phase) { await window.pet.focusStop(); say("Focus stopped. That still counts.", 3500); }
  else {
    await window.pet.focusStart({});
    say(tr("Focus on — {n} minutes. I'll keep quiet until then.", { n: cfg.focusMinutes || 25 }), 5000);
  }
}

/** The countdown over its head. */
function showFocus(f) {
  focusNow = f && f.phase ? { ...f, seenAt: Date.now() } : { phase: null };
  const badge = $("focusBadge");
  clearInterval(focusTick);
  if (!focusNow.phase) { badge.classList.remove("on", "break"); return; }
  const paint = () => {
    const left = Math.max(0, focusNow.remainingMs - (Date.now() - focusNow.seenAt));
    const mm = Math.floor(left / 60000), ss = Math.floor((left % 60000) / 1000);
    const t = `${mm}:${String(ss).padStart(2, "0")}`;
    badge.textContent = focusNow.phase === "focus" ? tr("Focus {t}", { t }) : tr("Break {t}", { t });
  };
  badge.classList.add("on");
  badge.classList.toggle("break", focusNow.phase === "break");
  paint();
  focusTick = setInterval(paint, 1000);
}

/* ------------------------------ sleep + idle ------------------------------ */

function touch() { lastInteraction = Date.now(); }

function sleep(reason) {
  Voice.stop();
  endConvo(true);
  asleep = true;
  outOfTokens = reason === "budget";
  window.pet.reportSleeping(true);
  if (reason === "manual") say("Nap time. Poke me when you need me.", 3000);
  else if (reason === "budget") say("Out of tokens for today. Sleeping it off.", 6000);
  else if (reason === "rate-limit") say("Too fast — short nap.", 4000);
  else say("Zzz.", 2500);
}

function wake() {
  if (!asleep) return;
  if (outOfTokens) { say("Still out of tokens until tomorrow.", 3500); return; }
  asleep = false;
  window.pet.reportSleeping(false);
  a.until = 0;
}

window.pet.onSleepNow(() => sleep("manual"));
window.pet.onWake(() => { outOfTokens = false; wake(); touch(); });
window.pet.onOpenChat(() => togglePanel(true));
window.pet.onForceSleep((p) => sleep(p.reason));
window.pet.onUsage(() => refreshTokens());

async function refreshTokens() {
  if (cfg?.provider === "local") { tokenPill.textContent = tr("local model"); return; }
  const u = await window.pet.getUsage();
  if (!u.budget) { tokenPill.textContent = ""; return; }
  const pct = Math.min(100, Math.round((u.tokens / u.budget) * 100));
  tokenPill.textContent = tr("{pct}% of today's tokens", { pct });
  if (pct >= 100 && !cfg.fallbackLocal) { outOfTokens = true; sleep("budget"); }
}

function quietHours() {
  const h = new Date().getHours();
  const { quietStart: s, quietEnd: e } = cfg;
  return s === e ? false : s < e ? h >= s && h < e : h >= s || h < e;
}

async function housekeeping() {
  if (!cfg) return;
  const idleFor = (Date.now() - lastInteraction) / 60000;

  if (!asleep && cfg.sleepAfterMinutes && idleFor > cfg.sleepAfterMinutes && !panelOpen && !busy) {
    return sleep("idle");
  }
  if (asleep || busy || panelOpen || dragging || speakingNow || convo || Voice.mode === "ptt" || Voice.capturing) return;
  if (!cfg.chatter || quietHours() || focusNow.phase === "focus") return;   // focusing: no chit-chat
  if (Date.now() - lastSpoke < cfg.chatterMinutes * 60000) return;

  chatter();
}

const INTENTS = [
  "a short joke — a real one, not a pun about pets",
  "one small piece of advice about staying focused",
  "a wry observation about the time of day and still being at the computer",
  "a nudge to stand up, stretch, or look away from the screen",
  "a genuinely interesting fact, the kind worth repeating",
  "an encouraging line for someone in the middle of a long task",
];

async function chatter() {
  lastSpoke = Date.now();
  let intent = INTENTS[Math.floor(Math.random() * INTENTS.length)];

  // once you are friends, sometimes it picks up on something it remembers
  if (cfg.memoryOn && (bond?.level || 1) >= 2 && Math.random() < 0.35) {
    const mem = await window.pet.memoryContext("").catch(() => null);
    const facts = mem?.facts || [];
    if (facts.length) {
      const fact = facts[Math.floor(Math.random() * facts.length)];
      intent = `a friendly, natural remark that picks up on something you know about them: "${fact}"`;
    }
  }

  const hour = new Date().getHours();
  const lastUser = [...messages].reverse().find((m) => m.role === "user");
  const sample = lastUser ? textOf(lastUser).slice(0, 160) : "";
  const owner = String(cfg.ownerName || "").trim();
  const res = await window.pet.ask({
    cheap: true,
    maxTokens: 90,
    system:
      `You are ${cfg.name}, a small pet living on ${owner ? owner + "'s" : "someone's"} desktop. ` +
      `Personality: ${personality()} ` +
      `Write one line of at most 18 words, spoken out loud. No quotation marks, no emoji, no hashtags, no greeting, ` +
      `no offering help. Start it with a mood tag such as <mood>happy</mood> (happy, excited, love, laugh, sad, ` +
      `surprised, curious, proud, annoyed, sleepy or calm); it is not shown. It is ${hour}:00 for them.` +
      (I18N.lang === "id"
        ? ` Write it in casual Bahasa Indonesia.`
        : sample ? ` Write it in the same language and register as this recent message of theirs: «${sample}»` : ""),
    messages: [{ role: "user", content: [{ type: "text", text: `Say ${intent}.` }] }],
  });
  if (res.error) {
    if (res.error === "budget" || res.error === "rate-limit") return sleep(res.error);
    if (["no-key", "network", "local-down", "local-unset", "local-slow"].includes(res.error)) {
      return say(OFFLINE_LINES[Math.floor(Math.random() * OFFLINE_LINES.length)], 7000);
    }
    return;
  }
  const mood = Express.parseMood(res.text) || Express.guessMood(res.text);
  const line = Express.stripTags(res.text).replace(/^["']|["']$/g, "");
  if (!line) return;
  say(line, 8500);
  if (mood) emote(mood);
  if (cfg.speakChatter) speakThen(line, mood);
  refreshTokens();
}


/* ------------------------------ update check ------------------------------ */

setTimeout(async () => {
  if (!cfg?.autoCheckUpdates || !cfg?.updateUrl) return;
  const r = await window.pet.checkUpdate();
  if (r.newer) say(tr("Version {v} is out — click to see what changed.", { v: r.latest }), 12000,
    () => window.pet.openExternal(r.page));
}, 25000);
setInterval(async () => {
  if (!cfg?.autoCheckUpdates || !cfg?.updateUrl) return;
  const r = await window.pet.checkUpdate();
  if (r.newer) say(tr("Version {v} is out.", { v: r.latest }), 10000, () => window.pet.openExternal(r.page));
}, 6 * 60 * 60 * 1000);

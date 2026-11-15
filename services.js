/* ------------------------------------------------------------------ *
 *  Services — the local servers the pet leans on, started with it.
 *
 *  When Desk Pet opens it makes sure that what it is set to use is
 *  already answering, so the first message never meets a dead port:
 *
 *    Ollama     started hidden (`ollama serve`) when nothing listens on
 *               its port, then the model is loaded into the GPU with a
 *               one-token answer and kept loaded while the pet runs.
 *    LM Studio  `lms server start` when the address is on port 1234.
 *    ComfyUI    started hidden when drawing is on and its start file is
 *               known — found on the drives once, or picked in Settings.
 *               If another program's ComfyUI already holds the port and
 *               has none of the models picked in Settings, Desk Pet's own
 *               is started on the next free port and the address follows.
 *
 *  A heartbeat every few minutes keeps the model loaded and starts the
 *  server again if it stopped. A message that finds it stopped starts it
 *  too, then asks once more. Whatever Desk Pet started is stopped again
 *  when it quits (and its model is let go of, so a game gets the GPU);
 *  servers you started yourself are left running.
 *
 *  Everything it does goes to logs\services.log in the app folder, and
 *  what the servers print goes to logs\ollama.log and logs\comfyui.log.
 * ------------------------------------------------------------------ */

const comfycheck = require("./comfycheck.js");

module.exports = function services(ctx) {
  const { app, fs, path } = ctx;
  const { spawn } = require("child_process");
  const getStore = ctx.getStore;
  const setStore = ctx.setStore || (() => {});

  const WIN = process.platform === "win32";
  const KEEP_ALIVE = "30m";                  // refreshed long before it runs out
  const HEARTBEAT_MS = 4 * 60 * 1000;
  const LLM_START_WAIT = 60000;
  const COMFY_START_WAIT = 150000;           // custom nodes can make ComfyUI slow to open

  const logDir = () => path.join(app.getPath("userData"), "logs");
  const ownedFile = () => path.join(app.getPath("userData"), "services-owned.json");

  let owned = {};          // name -> { pid, image } for servers this app started
  let lmsStarted = "";     // the lms.exe that started LM Studio's server, if we did
  let warmedModel = "";    // the model this app keeps loaded in Ollama
  let drawing = false;     // ComfyUI has the GPU; do not load the text model back yet
  let stopping = false;
  let heartbeat = null;
  let changeTimer = null;
  const inflight = {};     // one start at a time per server

  /* ------------------------------ helpers ------------------------------ */

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function log(...a) {
    const line = `[${new Date().toISOString()}] ${a.map(String).join(" ")}`;
    if (ctx.debug) console.log("[services]", ...a);
    try {
      fs.mkdirSync(logDir(), { recursive: true });
      const f = path.join(logDir(), "services.log");
      rotate(f, 1024 * 1024);
      fs.appendFileSync(f, line + "\n");
    } catch {}
  }

  function rotate(file, max) {
    try {
      if (fs.statSync(file).size > max) fs.renameSync(file, file + ".old");
    } catch {}
  }

  const exists = (p) => { try { return !!p && fs.existsSync(p); } catch { return false; } };
  const has = (p) => fs.promises.access(p).then(() => true, () => false);

  function single(name, run) {
    if (!inflight[name]) inflight[name] = run().finally(() => { inflight[name] = null; });
    return inflight[name];
  }

  /** "localhost:11434/v1" -> "http://127.0.0.1:11434" (no /v1). Windows resolves
      localhost to IPv6 first, and these servers listen on IPv4 only. */
  function rootOf(raw) {
    let u = String(raw || "").trim().replace(/\/+$/, "");
    if (!u) return "";
    if (!/^https?:\/\//i.test(u)) u = "http://" + u;
    u = u.replace(/\/v\d+$/i, "");
    return u.replace(/^(https?:\/\/)localhost(?=[:/]|$)/i, "$1127.0.0.1");
  }
  const llmRoot = () => rootOf(getStore().localUrl);
  const comfyRoot = () => rootOf(getStore().comfyUrl);

  function onThisPC(u) {
    try {
      const h = new URL(u).hostname.replace(/^\[|\]$/g, "").toLowerCase();
      return ["localhost", "127.0.0.1", "::1", "0.0.0.0"].includes(h);
    } catch { return false; }
  }
  function portOf(u) {
    try {
      const x = new URL(u);
      return Number(x.port) || (x.protocol === "https:" ? 443 : 80);
    } catch { return 0; }
  }

  /** Does anything answer at this address? Any HTTP reply counts. */
  async function answers(url, ms = 2500) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(ms) });
      try { await r.arrayBuffer(); } catch {}
      return true;
    } catch { return false; }
  }

  async function isOllama(root) {
    try {
      const r = await fetch(root + "/api/version", { signal: AbortSignal.timeout(2500) });
      if (!r.ok) return false;
      const j = await r.json();
      return !!j?.version;
    } catch { return false; }
  }

  async function post(url, body, ms, headers = {}) {
    const r = await fetch(url, {
      method: "POST",
      signal: AbortSignal.timeout(ms),
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
    let text = "";
    try { text = await r.text(); } catch {}
    return { ok: r.ok, status: r.status, text };
  }

  /** Wait until the address answers. Gives up early if the process we started died. */
  async function waitFor(url, ms, child) {
    const end = Date.now() + ms;
    while (Date.now() < end && !stopping) {
      if (await answers(url, 2000)) return true;
      if (child && child.exitCode !== null) return answers(url, 2000);   // someone else's may be up
      await sleep(800);
    }
    return false;
  }

  /** Run a short command and collect what it prints. */
  function run(exe, args, ms = 10000, opts = {}) {
    return new Promise((resolve) => {
      let out = "", done = false;
      let p;
      const finish = (code) => { if (!done) { done = true; clearTimeout(t); resolve({ code, out }); } };
      const t = setTimeout(() => { try { p?.kill(); } catch {} finish(-1); }, ms);
      try {
        p = spawn(exe, args, { windowsHide: true, ...opts });
      } catch (e) { out = e.message; return finish(-1); }
      p.stdout?.on("data", (d) => { out += d; });
      p.stderr?.on("data", (d) => { out += d; });
      p.on("error", (e) => { out += e.message; finish(-1); });
      p.on("exit", (code) => finish(code));
    });
  }

  /** Start a long-running server: hidden, detached, its output in logs\<name>.log. */
  function launch(name, exe, args, opts = {}) {
    let out = "ignore";
    try {
      fs.mkdirSync(logDir(), { recursive: true });
      const f = path.join(logDir(), name + ".log");
      rotate(f, 5 * 1024 * 1024);
      out = fs.openSync(f, "a");
      fs.writeSync(out, `\n===== ${new Date().toISOString()}  ${exe} ${args.join(" ")}\n`);
    } catch {}
    let child = null;
    try {
      child = spawn(exe, args, {
        cwd: opts.cwd || path.dirname(exe),
        env: { ...process.env, ...(opts.env || {}) },
        detached: true,
        windowsHide: true,
        windowsVerbatimArguments: !!opts.verbatim,
        stdio: ["ignore", out, out],
      });
    } catch (e) {
      log(`${name}: could not start ${exe}: ${e.message}`);
    }
    if (typeof out === "number") { try { fs.closeSync(out); } catch {} }
    if (!child) return null;
    child.on("error", (e) => log(`${name}: could not start: ${e.message}`));
    child.on("exit", (code) => {
      if (owned[name]?.pid === child.pid) { delete owned[name]; saveOwned(); }
      if (!stopping) log(`${name} stopped (exit ${code}) — see logs\\${name}.log`);
    });
    child.unref();
    if (child.pid) {
      owned[name] = { pid: child.pid, image: path.basename(opts.image || exe).toLowerCase() };
      saveOwned();
    }
    return child;
  }

  /* --------------------------- who started what --------------------------- */
  /* Kept in a file, so a relaunch from the workshop still knows what is its own. */

  function loadOwned() {
    try { owned = JSON.parse(fs.readFileSync(ownedFile(), "utf8")) || {}; } catch { owned = {}; }
  }
  function saveOwned() {
    try {
      if (Object.keys(owned).length) fs.writeFileSync(ownedFile(), JSON.stringify(owned));
      else fs.rmSync(ownedFile(), { force: true });
    } catch {}
  }

  /** Is this pid still the program we started? Windows reuses pids. */
  async function stillOurs(o) {
    if (!o?.pid) return false;
    if (!WIN) { try { process.kill(o.pid, 0); return true; } catch { return false; } }
    const r = await run("tasklist", ["/FI", `PID eq ${o.pid}`, "/FO", "CSV", "/NH"], 5000);
    return r.out.toLowerCase().includes(`"${o.image}"`);
  }

  async function stop(name) {
    const o = owned[name];
    delete owned[name];
    saveOwned();
    if (!(await stillOurs(o))) return;
    log(`stopping ${name} (pid ${o.pid})`);
    if (WIN) await run("taskkill", ["/PID", String(o.pid), "/T", "/F"], 5000);
    else { try { process.kill(-o.pid); } catch { try { process.kill(o.pid); } catch {} } }
  }

  /* ----------------------------- the brain ----------------------------- */

  /** The local model is what the pet talks with, or what its idle chatter uses. */
  const localInUse = (s) => s.provider === "local" || !!s.chatterLocal;
  const localMayBeUsed = (s) => localInUse(s) || !!s.fallbackLocal;

  function findOllama() {
    const env = process.env;
    const name = WIN ? "ollama.exe" : "ollama";
    const list = [
      env.OLLAMA_EXE,
      env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, "Programs", "Ollama", name),
      env.ProgramFiles && path.join(env.ProgramFiles, "Ollama", name),
      ...String(env.PATH || "").split(path.delimiter).filter(Boolean).map((d) => path.join(d, name)),
      "/usr/local/bin/ollama", "/opt/homebrew/bin/ollama", "/usr/bin/ollama",
    ];
    return list.find(exists) || "";
  }

  function findLms() {
    const home = app.getPath("home");
    const name = WIN ? "lms.exe" : "lms";
    const list = [
      path.join(home, ".lmstudio", "bin", name),
      path.join(home, ".cache", "lm-studio", "bin", name),
      ...String(process.env.PATH || "").split(path.delimiter).filter(Boolean).map((d) => path.join(d, name)),
    ];
    return list.find(exists) || "";
  }

  /** Make sure the local model server answers; start it if it is ours to start. */
  function ensureLocal(reason = "") {
    return single("llm", async () => {
      const s = getStore();
      const root = llmRoot();
      if (!root) return false;
      if (await answers(root + "/")) return true;
      if (s.autoStartServers === false) { log("the local model server is down, and starting it is switched off"); return false; }
      if (!onThisPC(root)) { log(`nothing answers at ${root}, and it is not on this PC — nothing to start`); return false; }

      const port = portOf(root);
      let child = null;
      if (port === 11434) {
        const exe = findOllama();
        if (!exe) { log("Ollama is not installed anywhere I can find it"); return false; }
        // Ollama's own tray app may be starting its server at this very moment (both open at sign-in)
        if (WIN && (await run("tasklist", ["/FI", "IMAGENAME eq ollama app.exe", "/FO", "CSV", "/NH"], 5000)).out.toLowerCase().includes("ollama app.exe")) {
          log("Ollama's tray app is running — giving its server a moment");
          if (await waitFor(root + "/", 20000)) return true;
        }
        log(`starting Ollama${reason ? " (" + reason + ")" : ""}: ${exe} serve`);
        child = launch("ollama", exe, ["serve"]);
        if (!child) return false;
      } else if (port === 1234) {
        const lms = findLms();
        if (!lms) { log("LM Studio's lms tool is not installed anywhere I can find it"); return false; }
        log(`starting LM Studio's server${reason ? " (" + reason + ")" : ""}: ${lms} server start`);
        const r = await run(lms, ["server", "start", "--port", String(port)], LLM_START_WAIT);
        if (r.code === 0) lmsStarted = lms;
        else log("lms server start said:", r.out.trim().slice(0, 300));
      } else {
        log(`nothing answers at ${root}; I can only start Ollama (port 11434) and LM Studio (port 1234) myself`);
        return false;
      }

      const ok = await waitFor(root + "/", LLM_START_WAIT, child);
      log(ok ? "the local model server is up" : "the local model server did not come up — see logs\\ollama.log");
      return ok;
    });
  }

  /** Load the model into the GPU now, so the first message does not wait for it. */
  function warm(reason = "") {
    return single("warm", async () => {
      const s = getStore();
      if (s.autoStartServers === false || drawing || stopping) return false;
      const root = llmRoot();
      const model = String(s.localModel || "").trim();
      if (!root || !model) return false;

      // a different model now: let the old one go, it would only crowd the GPU
      if (warmedModel && warmedModel !== model && await isOllama(root)) {
        try { await post(root + "/api/generate", { model: warmedModel, keep_alive: 0 }, 8000); } catch {}
        warmedModel = "";
      }

      const t0 = Date.now();
      try {
        if (await isOllama(root)) {
          // one real token, so the weights are in and the first-run setup is done too
          const r = await post(root + "/api/generate", {
            model, prompt: "hi", stream: false, keep_alive: KEEP_ALIVE, options: { num_predict: 1 },
          }, 300000);
          if (!r.ok) { log(`could not load ${model}: ${r.status} ${r.text.slice(0, 200)}`); return false; }
          warmedModel = model;
        } else {
          const r = await post(root + "/v1/chat/completions", {
            model, messages: [{ role: "user", content: "hi" }], max_tokens: 1, stream: false,
          }, 300000, s.localKey ? { authorization: "Bearer " + s.localKey } : {});
          if (!r.ok) { log(`could not load ${model}: ${r.status} ${r.text.slice(0, 200)}`); return false; }
        }
        log(`${model} is loaded and ready (${((Date.now() - t0) / 1000).toFixed(1)}s${reason ? ", " + reason : ""})`);
        return true;
      } catch (e) {
        log(`loading ${model} failed: ${e.message}`);
        return false;
      }
    });
  }

  /** Every few minutes: still running? still loaded? */
  async function beat() {
    const s = getStore();
    if (s.autoStartServers === false || drawing || stopping || !localInUse(s)) return;
    const root = llmRoot();
    if (!root || !s.localModel) return;
    if (!(await answers(root + "/"))) {
      log("the local model server stopped answering — starting it again");
      if (await ensureLocal("it had stopped")) await warm("after a restart");
      return;
    }
    if (await isOllama(root)) {
      // no prompt: only (re)loads the model and pushes its unload time back
      try {
        await post(root + "/api/generate", { model: s.localModel, keep_alive: KEEP_ALIVE }, 300000);
        warmedModel = s.localModel;
      } catch {}
    }
  }

  /* ----------------------------- the hands ----------------------------- */

  /** A ComfyUI portable folder: its own python and ComfyUI\main.py. */
  async function portableIn(dir) {
    if (!(await has(path.join(dir, "python_embeded", "python.exe")))) return "";
    if (!(await has(path.join(dir, "ComfyUI", "main.py")))) return "";
    for (const n of ["run_nvidia_gpu.bat", "run_nvidia_gpu_fast_fp16_accumulation.bat", "run_nvidia_gpu_fast.bat", "run_amd_gpu.bat", "run_cpu.bat"]) {
      if (await has(path.join(dir, n))) return path.join(dir, n);
    }
    return path.join(dir, "ComfyUI", "main.py");
  }

  /** Look once for a ComfyUI portable folder on the drives and in the usual places. */
  async function findComfy() {
    const SKIP = /^(windows|program files( \(x86\))?|programdata|\$recycle\.bin|system volume information|recovery|perflogs|appdata|node_modules|\$.*|\..*)$/i;
    const queue = [];
    if (WIN) for (const d of "CDEFGHIJKLM") { const r = d + ":\\"; if (exists(r)) queue.push([r, 3]); }
    for (const k of ["desktop", "downloads", "documents", "home"]) {
      try { queue.push([app.getPath(k), 2]); } catch {}
    }
    let budget = 3000;

    async function children(dir) {
      try {
        return (await fs.promises.readdir(dir, { withFileTypes: true }))
          .filter((e) => e.isDirectory() && !SKIP.test(e.name))
          .map((e) => ({ name: e.name, full: path.join(dir, e.name) }));
      } catch { return []; }
    }
    async function underComfy(dir, depth) {
      const hit = await portableIn(dir);
      if (hit || depth <= 0) return hit;
      for (const c of await children(dir)) {
        const h = await underComfy(c.full, depth - 1);
        if (h) return h;
      }
      return "";
    }

    while (queue.length && budget-- > 0) {
      const [dir, left] = queue.shift();
      for (const c of await children(dir)) {
        if (/comfy/i.test(c.name)) {
          const hit = await underComfy(c.full, 2);
          if (hit) return hit;
        }
        if (left > 1) queue.push([c.full, left - 1]);
      }
    }
    return "";
  }

  /** The flags the user put on the main.py line of their .bat (say --lowvram). */
  function batFlags(bat) {
    try {
      const line = fs.readFileSync(bat, "utf8").split(/\r?\n/)
        .find((l) => /main\.py/i.test(l) && !/^\s*(rem\b|::)/i.test(l)) || "";
      const after = line.split(/main\.py/i)[1] || "";
      const parts = after.trim().split(/\s+/).filter(Boolean);
      const out = [];
      for (let i = 0; i < parts.length; i++) {
        const p = parts[i];
        if (/^--(port|disable-auto-launch|windows-standalone-build)$/i.test(p)) { if (/^--port$/i.test(p)) i++; continue; }
        if (/^[&|>]/.test(p)) break;
        out.push(p);
      }
      return out;
    } catch { return []; }
  }

  /** How to start ComfyUI from the file the user has: hidden, no browser tab. */
  function comfyPlan(file, atPort) {
    const f = path.resolve(file);
    const port = String(atPort || portOf(comfyRoot()) || 8188);
    const dir = path.dirname(f);
    const py = path.join(dir, "python_embeded", "python.exe");
    const main = path.join(dir, "ComfyUI", "main.py");
    if (/\.(bat|cmd)$/i.test(f) && exists(py) && exists(main)) {
      return {
        exe: py, cwd: dir, image: "python.exe",
        args: ["-s", main, "--windows-standalone-build", ...batFlags(f), "--disable-auto-launch", "--port", port],
      };
    }
    if (/main\.py$/i.test(f)) {
      const root = path.dirname(dir);
      const ownPy = path.join(root, "python_embeded", "python.exe");
      const venvPy = path.join(dir, ".venv", "Scripts", "python.exe");
      const pyExe = exists(ownPy) ? ownPy : exists(venvPy) ? venvPy : "python";
      return { exe: pyExe, cwd: exists(ownPy) ? root : dir, image: "python.exe", args: ["-s", f, "--disable-auto-launch", "--port", port] };
    }
    if (/\.(bat|cmd)$/i.test(f)) {
      return { exe: process.env.ComSpec || "cmd.exe", cwd: dir, image: "cmd.exe", verbatim: true, args: ["/d", "/s", "/c", `"${f}"`] };
    }
    if (/\.exe$/i.test(f)) return { exe: f, cwd: dir, args: [] };
    return null;
  }

  function ensureComfy(reason = "") {
    return single("comfy", async () => {
      const s = getStore();
      if (!s.imageGen) return false;
      const root = comfyRoot();
      if (!root) return false;
      if (await answers(root + "/system_stats")) {
        if (owned.comfyui || s.autoStartServers === false || !onThisPC(root)) return true;
        if (!(await someoneElses(root))) return true;
        return startOwnBeside(root, reason);
      }
      if (s.autoStartServers === false || !onThisPC(root)) return false;

      const file = await comfyStartFile();
      if (!file) return false;
      return startComfy(file, portOf(root), reason, root);
    });
  }

  /**
   * Is the ComfyUI answering here another program's rather than the one Desk Pet starts?
   * Yes when Desk Pet's is a portable install (its own python_embeded) but this one is not,
   * or when it has none of the models picked in Settings.
   */
  async function someoneElses(root) {
    const s = getStore();
    const start = String(s.comfyStart || "").trim();
    if (start && exists(path.join(path.dirname(path.resolve(start)), "python_embeded"))) {
      try {
        const r = await fetch(root + "/system_stats", { signal: AbortSignal.timeout(4000) });
        const j = await r.json();
        if (j?.system?.embedded_python === false) {
          log(`the ComfyUI at ${root} is not the portable one in ${path.dirname(path.resolve(start))} ` +
              `(ComfyUI ${j.system.comfyui_version || "?"}, ${j.system.deploy_environment || "own python"})`);
          return true;
        }
      } catch {}
    }
    return comfycheck.lacksPicked(root, s);
  }

  /** The ComfyUI start file from Settings, or one found on the drives (looked for once a day). */
  async function comfyStartFile() {
    const s = getStore();
    let file = String(s.comfyStart || "").trim();
    if (file && exists(file)) return file;
    const day = 24 * 3600 * 1000;
    if (Date.now() - (s.comfySearchedAt || 0) < day && !file) return "";   // looked already today
    log("looking for ComfyUI on this PC…");
    file = await findComfy();
    setStore({ comfyStart: file, comfySearchedAt: Date.now() });
    log(file ? `found ComfyUI: ${file}` : "no ComfyUI folder found — pick its start file in Settings");
    return file;
  }

  async function startComfy(file, port, reason, root) {
    const plan = comfyPlan(file, port);
    if (!plan) { log(`do not know how to start ${file}`); return false; }
    log(`starting ComfyUI${reason ? " (" + reason + ")" : ""}: ${plan.exe} ${plan.args.join(" ")}`);
    const child = launch("comfyui", plan.exe, plan.args, plan);
    if (!child) return false;
    const ok = await waitFor(root + "/system_stats", COMFY_START_WAIT, child);
    log(ok ? "ComfyUI is up" : "ComfyUI did not come up — see logs\\comfyui.log");
    return ok;
  }

  /**
   * Something answers on the ComfyUI port, but it has none of the models picked in Settings —
   * typically a ComfyUI another program started (ComfyUI Desktop, another app's own copy).
   * Leave it alone and use Desk Pet's own ComfyUI on the next free port instead.
   */
  async function startOwnBeside(root, reason) {
    const file = await comfyStartFile();
    if (!file) {
      log(`the ComfyUI at ${root} has none of the models picked in Settings, and there is no ComfyUI start file to run instead`);
      return true;   // let the request go; it will say which model is missing
    }
    log(`the ComfyUI at ${root} belongs to another program, or has none of the models picked in Settings — leaving it alone`);
    const first = portOf(root) || 8188;
    for (let port = first + 1; port <= first + 10; port++) {
      const alt = `http://127.0.0.1:${port}`;
      if (await answers(alt + "/system_stats")) {
        if (await someoneElses(alt)) continue;                // someone else's too
        moveComfy(root, alt, "found Desk Pet's ComfyUI already running there");
        return true;
      }
      log(`starting Desk Pet's own ComfyUI on port ${port}`);
      const ok = await startComfy(file, port, reason, alt);
      if (ok) moveComfy(root, alt, "started there");
      return ok;
    }
    log("no free port near " + first + " for a second ComfyUI");
    return true;
  }

  function moveComfy(from, to, why) {
    setStore({ comfyUrl: to });
    log(`ComfyUI address changed from ${from} to ${to} (${why})`);
  }

  /* ------------------------------ lifecycle ------------------------------ */

  async function bringUp(reason) {
    const s = getStore();
    if (s.autoStartServers === false) return;
    if (localInUse(s) && s.localModel) {
      if (await ensureLocal(reason)) await warm(reason);
    }
    if (s.imageGen) await ensureComfy(reason);
  }

  /** Once, after the pet is on screen. */
  async function boot() {
    loadOwned();
    // a pid from before a reboot may belong to something else now
    for (const name of Object.keys(owned)) {
      if (!(await stillOurs(owned[name]))) delete owned[name];
    }
    saveOwned();
    clearInterval(heartbeat);
    heartbeat = setInterval(() => { beat().catch(() => {}); }, HEARTBEAT_MS);
    if (getStore().autoStartServers === false) { log("Desk Pet opened; starting the local servers is switched off"); return; }
    log("Desk Pet opened — getting the local servers ready");
    await bringUp("Desk Pet opened");
  }

  /** Settings changed something these servers care about. */
  const WATCH = ["provider", "localUrl", "localModel", "chatterLocal", "autoStartServers", "imageGen", "comfyUrl", "comfyStart"];
  function settingsChanged(patch) {
    if (!patch || !WATCH.some((k) => patch[k] !== undefined)) return;
    clearTimeout(changeTimer);
    changeTimer = setTimeout(() => { bringUp("settings changed").catch(() => {}); }, 1200);
  }

  /** ComfyUI is about to draw (true) or has finished (false). */
  function setDrawing(on) {
    drawing = !!on;
    if (on) warmedModel = "";            // imagegen asks Ollama to let the model go
    else setTimeout(() => { if (!drawing && localInUse(getStore())) warm("after drawing").catch(() => {}); }, 1500);
  }

  /** Let the text model go now, so ComfyUI has the GPU (when "free the GPU" is on). */
  async function releaseModel() {
    const s = getStore();
    if (!s.freeTextModel) return;
    const root = llmRoot();
    const model = String(s.localModel || "").trim();
    if (!root || !model || !(await isOllama(root))) return;
    try { await post(root + "/api/generate", { model, keep_alive: 0 }, 8000); } catch {}
    warmedModel = "";
  }

  /** On quit: let go of the GPU, and stop what Desk Pet started. */
  async function shutdown() {
    stopping = true;
    clearInterval(heartbeat);
    clearTimeout(changeTimer);
    const root = llmRoot();
    if (warmedModel && root) {
      try { await post(root + "/api/generate", { model: warmedModel, keep_alive: 0 }, 2500); } catch {}
    }
    if (lmsStarted) await run(lmsStarted, ["server", "stop"], 4000);
    for (const name of Object.keys(owned)) await stop(name);
    log("Desk Pet closed — stopped what it had started");
  }

  return {
    boot, ensureLocal, ensureComfy, warm, settingsChanged, setDrawing, releaseModel, shutdown,
    mayStartLocal: () => getStore().autoStartServers !== false && localMayBeUsed(getStore()),
    // for tests
    _rootOf: rootOf, _batFlags: batFlags, _comfyPlan: comfyPlan, _portOf: portOf, _onThisPC: onThisPC,
  };
};

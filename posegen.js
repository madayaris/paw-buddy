/* ------------------------------------------------------------------ *
 *  Pose generation — one photo of the pet, every pose back.
 *
 *  Two engines, both driven through ComfyUI:
 *
 *    kontext   FLUX.1 Kontext dev. The right tool: it is an edit model,
 *              so it keeps the same animal and only changes the pose.
 *    img2img   Any SDXL checkpoint. Works with what is already installed,
 *              but the further the pose moves the more the pet drifts.
 *
 *  Node names differ between ComfyUI versions and between model families,
 *  and guessing them is how the whole evening gets lost. So every engine
 *  declares the nodes it needs and they are checked against the server
 *  before anything is submitted.
 * ------------------------------------------------------------------ */

const comfycheck = require("./comfycheck.js");

module.exports = function attach(ctx) {
  const { ipcMain } = ctx;
  const getStore = ctx.getStore;
  const petWin = () => ctx.getPetWin();

  async function withTimeout(ms, run) {
    const c = new AbortController();
    const t = setTimeout(() => c.abort(), ms);
    try { return await run(c.signal); } finally { clearTimeout(t); }
  }

  function base() {
    let u = String(getStore().comfyUrl || "").trim().replace(/\/+$/, "");
    if (!u) return "";
    if (!/^https?:\/\//i.test(u)) u = "http://" + u;
    return u.replace(/^(https?:\/\/)localhost(?=[:/]|$)/i, "$1127.0.0.1");   // ComfyUI listens on IPv4 only
  }

  /** Progress goes to every window: the run is started from Settings. */
  const progress = (msg) => {
    if (ctx.broadcast) ctx.broadcast("pose-progress", msg);
    else petWin()?.webContents.send("pose-progress", msg);
  };

  /** Let ComfyUI drop the model and working memory once the poses are in hand. */
  async function freeComfy(b) {
    if (!getStore().freeTextModel) return;
    try {
      await withTimeout(8000, (signal) => fetch(b + "/free", {
        method: "POST", signal,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ unload_models: true, free_memory: true }),
      }));
    } catch {}
  }

  /* ------------------------------- poses ------------------------------- */

  const POSES = [
    { slot: "idle",    label: "Resting",  what: "sitting calmly and facing the camera, alert, full body visible" },
    { slot: "walk",    label: "Walking",  what: "walking in profile from the side, mid-stride, all four legs visible" },
    { slot: "think",   label: "Thinking", what: "sitting with one front paw raised near its chin, head tilted, curious" },
    { slot: "talk",    label: "Talking",  what: "facing the camera with its mouth open as if speaking, lively" },
    { slot: "sleep",   label: "Sleeping", what: "curled up asleep on the ground, eyes closed, peaceful" },
    { slot: "excited", label: "Excited",  what: "up on its hind legs with both front paws raised high, delighted" },
    { slot: "happy",   label: "Happy",    what: "facing the camera, eyes bright, mouth open in a happy grin, pleased" },
    { slot: "sad",     label: "Sad",      what: "sitting with its head lowered and ears drooping, looking sorry" },
    { slot: "surprised", label: "Surprised", what: "sitting upright, eyes wide open, ears up, startled" },
  ];

  const BACKDROP =
    "Plain pure white seamless background, nothing else in frame, no shadow on the floor, " +
    "even soft studio lighting, sharp focus, photograph.";

  const promptFor = (p, engine) =>
    (engine === "kontext"
      ? `Keep exactly the same animal: same breed, same fur colour, same markings, same face. ` +
        `Redraw it ${p.what}. ${BACKDROP}`
      : `A pet ${p.what}. ${BACKDROP}`);

  /* ------------------------------ engines ------------------------------ */

  const ENGINES = {
    kontext: {
      label: "FLUX Kontext — keeps the pet looking like itself",
      nodes: ["UNETLoader", "DualCLIPLoader", "VAELoader", "LoadImage",
              "ReferenceLatent", "FluxGuidance", "CLIPTextEncode", "KSampler",
              "VAEEncode", "VAEDecode", "SaveImage"],
      ready(s) {
        const missing = [];
        if (!s.fluxUnet) missing.push("diffusion model");
        else if (!/kontext/i.test(s.fluxUnet)) missing.push("a FLUX Kontext diffusion model (the one picked under Its hands is " + s.fluxUnet + ")");
        if (!s.fluxT5) missing.push("T5 text encoder");
        if (!s.fluxClipL) missing.push("CLIP-L text encoder");
        if (!s.fluxVae) missing.push("VAE");
        return missing;
      },
      graph(s, prompt, image) {
        const seed = Math.floor(Math.random() * 1e15);
        const g = {
          "1": { class_type: "UNETLoader", inputs: { unet_name: s.fluxUnet, weight_dtype: s.fluxDtype || "default" } },
          "2": { class_type: "DualCLIPLoader", inputs: { clip_name1: s.fluxT5, clip_name2: s.fluxClipL, type: "flux" } },
          "3": { class_type: "VAELoader", inputs: { vae_name: s.fluxVae } },
          "4": { class_type: "LoadImage", inputs: { image } },
          "6": { class_type: "VAEEncode", inputs: { pixels: ["4", 0], vae: ["3", 0] } },
          "7": { class_type: "CLIPTextEncode", inputs: { text: prompt, clip: ["2", 0] } },
          "8": { class_type: "ReferenceLatent", inputs: { conditioning: ["7", 0], latent: ["6", 0] } },
          "9": { class_type: "FluxGuidance", inputs: { conditioning: ["8", 0], guidance: 2.5 } },
          "10": { class_type: "CLIPTextEncode", inputs: { text: "", clip: ["2", 0] } },
          "11": { class_type: "KSampler",
                  inputs: { seed, steps: s.poseSteps || 20, cfg: 1, sampler_name: "euler",
                            scheduler: "simple", denoise: 1, model: ["1", 0],
                            positive: ["9", 0], negative: ["10", 0], latent_image: ["6", 0] } },
          "12": { class_type: "VAEDecode", inputs: { samples: ["11", 0], vae: ["3", 0] } },
          "13": { class_type: "SaveImage", inputs: { filename_prefix: "pawpose", images: ["12", 0] } },
        };
        return g;
      },
    },

    img2img: {
      label: "SDXL img2img — uses the checkpoint you already have",
      nodes: ["CheckpointLoaderSimple", "LoadImage", "VAEEncode", "CLIPTextEncode",
              "KSampler", "VAEDecode", "SaveImage"],
      ready(s) {
        return s.comfyModel ? [] : ["checkpoint"];
      },
      graph(s, prompt, image) {
        const seed = Math.floor(Math.random() * 1e15);
        return {
          "1": { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: s.comfyModel } },
          "2": { class_type: "LoadImage", inputs: { image } },
          "3": { class_type: "VAEEncode", inputs: { pixels: ["2", 0], vae: ["1", 2] } },
          "4": { class_type: "CLIPTextEncode", inputs: { text: prompt, clip: ["1", 1] } },
          "5": { class_type: "CLIPTextEncode",
                 inputs: { text: s.imgNegative || "blurry, low quality, watermark, text, deformed",
                           clip: ["1", 1] } },
          "6": { class_type: "KSampler",
                 inputs: { seed, steps: s.poseSteps || 25, cfg: s.imgCfg || 7,
                           sampler_name: s.imgSampler || "dpmpp_2m",
                           scheduler: s.imgScheduler || "karras",
                           denoise: s.poseDenoise || 0.6,
                           model: ["1", 0], positive: ["4", 0], negative: ["5", 0],
                           latent_image: ["3", 0] } },
          "7": { class_type: "VAEDecode", inputs: { samples: ["6", 0], vae: ["1", 2] } },
          "8": { class_type: "SaveImage", inputs: { filename_prefix: "pawpose", images: ["7", 0] } },
        };
      },
    },
  };

  /* --------------------------- server checks --------------------------- */

  ipcMain.handle("pose:engines", async () => {
    await ctx.ensureComfy?.("asked for poses");
    const b = base();
    if (!b) return { error: "comfy-unset" };
    let known;
    try {
      const res = await withTimeout(12000, (signal) => fetch(b + "/object_info", { signal }));
      if (!res.ok) return { error: "comfy-http", status: res.status };
      known = new Set(Object.keys(await res.json()));
    } catch (e) {
      return { error: "comfy-down", detail: e.message };
    }
    const s = getStore();
    const out = [];
    for (const [id, e] of Object.entries(ENGINES)) {
      const missingModels = e.ready(s);
      // picked in Settings, but is the file in the ComfyUI that will run it?
      if (!missingModels.length) {
        const gone = await comfycheck.missingFiles(b, e.graph(s, "check", "check.png"));
        for (const m of gone) missingModels.push(`${m.value} (not in the ComfyUI at ${b})`);
      }
      out.push({ id, label: e.label, missingNodes: e.nodes.filter((n) => !known.has(n)), missingModels });
    }
    return { engines: out, server: b };
  });

  /* ------------------------- the generation run ------------------------- */

  /** ComfyUI will not read a data URL, so the photo is uploaded first. */
  async function uploadPhoto(b, dataUrl) {
    const m = /^data:([^;]+);base64,(.*)$/s.exec(String(dataUrl));
    if (!m) throw new Error("that photo is not a data URL");
    const buf = Buffer.from(m[2], "base64");
    const ext = m[1].includes("png") ? "png" : "jpg";
    const form = new FormData();
    form.append("image", new File([buf], `pawbuddy-source.${ext}`, { type: m[1] }));
    form.append("overwrite", "true");
    const res = await withTimeout(60000, (signal) =>
      fetch(b + "/upload/image", { method: "POST", signal, body: form })
    );
    if (!res.ok) throw new Error(`ComfyUI refused the upload (${res.status})`);
    const j = await res.json();
    return j.subfolder ? `${j.subfolder}/${j.name}` : j.name;
  }

  async function runGraph(b, graph) {
    const res = await withTimeout(30000, (signal) =>
      fetch(b + "/prompt", {
        method: "POST", signal,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ prompt: graph, client_id: "pawbuddy-pose" }),
      })
    );
    if (!res.ok) {
      let detail = "";
      try { detail = comfycheck.explain(await res.json()); } catch {}
      throw new Error(detail || `ComfyUI rejected the workflow (${res.status})`);
    }
    const id = (await res.json())?.prompt_id;
    if (!id) throw new Error("no prompt id came back");

    const began = Date.now();
    while (Date.now() - began < 1000 * 60 * 6) {
      await new Promise((r) => setTimeout(r, 900));
      const h = await withTimeout(10000, (signal) => fetch(`${b}/history/${id}`, { signal }));
      if (!h.ok) continue;
      const entry = (await h.json())?.[id];
      if (!entry) continue;
      if (entry.status?.status_str === "error") {
        throw new Error("the workflow errored — the ComfyUI window has the detail");
      }
      for (const node of Object.values(entry.outputs || {})) {
        const file = node?.images?.[0];
        if (!file) continue;
        const q = new URLSearchParams({
          filename: file.filename, subfolder: file.subfolder || "", type: file.type || "output",
        });
        const v = await withTimeout(60000, (signal) => fetch(`${b}/view?${q}`, { signal }));
        if (!v.ok) throw new Error("the finished image could not be fetched");
        return Buffer.from(await v.arrayBuffer()).toString("base64");
      }
    }
    throw new Error("that took too long");
  }

  ipcMain.handle("pose:make", async (_e, req) => {
    // ComfyUI needs the GPU: the text model is let go of now and loaded back afterwards
    await ctx.ensureComfy?.("asked for poses");
    ctx.setDrawing?.(true);
    await ctx.freeTextModel?.();
    try { return await makePoses(req); } finally { ctx.setDrawing?.(false); }
  });

  async function makePoses(req) {
    const s = getStore();
    const b = base();
    if (!b) return { error: "comfy-unset" };
    const engine = ENGINES[req?.engine];
    if (!engine) return { error: "engine-unknown" };
    const missing = engine.ready(s);
    if (missing.length) return { error: "engine-unready", detail: missing.join(", ") };
    // every file it names must be in this ComfyUI — otherwise all nine fail the same way
    const gone = await comfycheck.missingFiles(b, engine.graph(s, "check", "check.png"));
    if (gone.length) return { error: "engine-unready", detail: comfycheck.describeMissing(gone, b) };

    const only = Array.isArray(req.slots) && req.slots.length
      ? POSES.filter((p) => req.slots.includes(p.slot))
      : POSES;

    let image;
    try {
      image = await uploadPhoto(b, req.photo);
    } catch (e) {
      return { error: "upload", detail: e.message };
    }

    const results = [];
    for (let i = 0; i < only.length; i++) {
      const p = only[i];
      progress({ done: i, total: only.length, slot: p.slot, label: p.label });
      try {
        const data = await runGraph(b, engine.graph(s, promptFor(p, req.engine), image));
        results.push({ slot: p.slot, label: p.label, image: data, mime: "image/png" });
      } catch (e) {
        results.push({ slot: p.slot, label: p.label, failed: e.message });
      }
    }
    progress({ done: only.length, total: only.length });
    freeComfy(b);
    return { results, poses: POSES.map((p) => ({ slot: p.slot, label: p.label })) };
  }

  ipcMain.handle("pose:slots", () => POSES.map((p) => ({ slot: p.slot, label: p.label })));
};

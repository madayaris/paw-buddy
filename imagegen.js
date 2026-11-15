/* ------------------------------------------------------------------ *
 *  Drawing — talks to a ComfyUI server running on this machine.
 *
 *  ComfyUI takes a workflow graph rather than a plain prompt, so the
 *  standard text-to-image graph lives here and only the parts that
 *  change (prompt, size, seed, checkpoint) get filled in per request.
 * ------------------------------------------------------------------ */

const comfycheck = require("./comfycheck.js");

module.exports = function attach(ctx) {
  const { app, ipcMain, dialog, fs, path } = ctx;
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

  /** SDXL and friends: one checkpoint file carries model, CLIP and VAE. */
  function workflowSDXL(prompt, negative, s) {
    const seed = Math.floor(Math.random() * 1e15);
    const sampler = {
      seed, cfg: s.imgCfg || 4.5,
      sampler_name: s.imgSampler || "dpmpp_2m_sde",
      scheduler: s.imgScheduler || "karras",
      model: ["4", 0], positive: ["6", 0], negative: ["7", 0],
    };
    const g = {
      "4": { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: s.comfyModel } },
      "5": { class_type: "EmptyLatentImage",
             inputs: { width: s.imgWidth || 1024, height: s.imgHeight || 1024, batch_size: 1 } },
      "6": { class_type: "CLIPTextEncode", inputs: { text: prompt, clip: ["4", 1] } },
      "7": { class_type: "CLIPTextEncode", inputs: { text: negative || "", clip: ["4", 1] } },
      "3": { class_type: "KSampler",
             inputs: { ...sampler, steps: s.imgSteps || 30, denoise: 1, latent_image: ["5", 0] } },
      "8": { class_type: "VAEDecode", inputs: { samples: ["3", 0], vae: ["4", 2] } },
      "9": { class_type: "SaveImage", inputs: { filename_prefix: "deskpet", images: ["8", 0] } },
    };

    // Second pass ("hires fix"): enlarge the finished picture 1.5× and let the model
    // redraw fine detail at a light denoise. Uses only built-in ComfyUI nodes.
    if (s.imgHires) {
      g["10"] = { class_type: "ImageScaleBy",
                  inputs: { image: ["8", 0], upscale_method: "lanczos", scale_by: 1.5 } };
      g["11"] = { class_type: "VAEEncode", inputs: { pixels: ["10", 0], vae: ["4", 2] } };
      g["12"] = { class_type: "KSampler",
                  inputs: { ...sampler, steps: 15, denoise: 0.3, latent_image: ["11", 0] } };
      g["13"] = { class_type: "VAEDecodeTiled",
                  inputs: { samples: ["12", 0], vae: ["4", 2],
                            tile_size: 512, overlap: 64, temporal_size: 64, temporal_overlap: 8 } };
      g["9"].inputs.images = ["13", 0];
    }
    return g;
  }

  /** FLUX and Krea 2: the model, both text encoders and the VAE are separate
      files, so they get loaded separately and steered by FluxGuidance.
      CFG stays at 1 — FLUX ignores a negative prompt by design. */
  function workflowFlux(prompt, s) {
    const seed = Math.floor(Math.random() * 1e15);
    return {
      "1": { class_type: "UNETLoader",
             inputs: { unet_name: s.fluxUnet, weight_dtype: s.fluxDtype || "default" } },
      "2": { class_type: "DualCLIPLoader",
             inputs: { clip_name1: s.fluxT5, clip_name2: s.fluxClipL, type: "flux" } },
      "3": { class_type: "VAELoader", inputs: { vae_name: s.fluxVae } },
      "4": { class_type: "CLIPTextEncode", inputs: { text: prompt, clip: ["2", 0] } },
      "5": { class_type: "FluxGuidance",
             inputs: { conditioning: ["4", 0], guidance: s.fluxGuidance || 3.5 } },
      "6": { class_type: "CLIPTextEncode", inputs: { text: "", clip: ["2", 0] } },
      "7": { class_type: "EmptySD3LatentImage",
             inputs: { width: s.imgWidth || 1024, height: s.imgHeight || 1024, batch_size: 1 } },
      "8": { class_type: "KSampler",
             inputs: {
               seed, steps: s.imgSteps || 20, cfg: 1,
               sampler_name: s.imgSampler || "euler",
               scheduler: s.imgScheduler || "simple", denoise: 1,
               model: ["1", 0], positive: ["5", 0], negative: ["6", 0], latent_image: ["7", 0],
             } },
      "9": { class_type: "VAEDecode", inputs: { samples: ["8", 0], vae: ["3", 0] } },
      "10": { class_type: "SaveImage", inputs: { filename_prefix: "deskpet", images: ["9", 0] } },
    };
  }

  /** WAN 2.2 TI2V 5B: a short clip instead of a still. The model, the umT5
      encoder and the WAN VAE are separate files, the latent carries a frame
      count, and the frames are muxed into a video at the end. */
  function workflowWan(prompt, s) {
    const seed = Math.floor(Math.random() * 1e15);
    return {
      "1": { class_type: "UNETLoader", inputs: { unet_name: s.wanUnet, weight_dtype: "default" } },
      "2": { class_type: "CLIPLoader", inputs: { clip_name: s.wanClip, type: "wan" } },
      "3": { class_type: "VAELoader", inputs: { vae_name: s.wanVae } },
      "4": { class_type: "ModelSamplingSD3", inputs: { model: ["1", 0], shift: s.vidShift || 8 } },
      "5": { class_type: "CLIPTextEncode", inputs: { text: prompt, clip: ["2", 0] } },
      "6": { class_type: "CLIPTextEncode", inputs: { text: s.vidNegative || "", clip: ["2", 0] } },
      "7": { class_type: "Wan22ImageToVideoLatent",
             inputs: { vae: ["3", 0], width: s.vidWidth || 640, height: s.vidHeight || 352,
                       length: s.vidLength || 49, batch_size: 1 } },
      "8": { class_type: "KSampler",
             inputs: { seed, steps: s.vidSteps || 20, cfg: s.vidCfg || 5,
                       sampler_name: "uni_pc", scheduler: "simple", denoise: 1,
                       model: ["4", 0], positive: ["5", 0], negative: ["6", 0], latent_image: ["7", 0] } },
      "9": { class_type: "VAEDecode", inputs: { samples: ["8", 0], vae: ["3", 0] } },
      "10": { class_type: "CreateVideo", inputs: { images: ["9", 0], fps: s.vidFps || 24 } },
      "11": { class_type: "SaveVideo",
              inputs: { video: ["10", 0], filename_prefix: "deskpet", format: "auto", codec: "auto" } },
    };
  }

  function mimeFor(name) {
    const e = String(name || "").toLowerCase().split(".").pop();
    return {
      png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif",
      mp4: "video/mp4", webm: "video/webm", mkv: "video/x-matroska", avi: "video/x-msvideo",
    }[e] || "application/octet-stream";
  }

  function buildWorkflow(prompt, s, kind) {
    if (kind === "video") {
      if (!s.wanUnet || !s.wanClip || !s.wanVae) return null;
      return workflowWan(prompt, s);
    }
    if (s.imgArch === "flux") {
      if (!s.fluxUnet || !s.fluxT5 || !s.fluxClipL || !s.fluxVae) return null;
      return workflowFlux(prompt, s);
    }
    if (!s.comfyModel) return null;
    return workflowSDXL(prompt, s.imgNegative, s);
  }

  /** Ask Ollama to drop its model so the GPU has room to draw. */
  async function freeTextModel() {
    const s = getStore();
    if (!s.freeTextModel) return;
    let u = String(s.localUrl || "").trim().replace(/\/+$/, "").replace(/\/v\d+$/, "");
    if (!u || !/^https?:\/\//i.test(u)) return;
    u = u.replace(/^(https?:\/\/)localhost(?=[:/]|$)/i, "$1127.0.0.1");   // Ollama listens on IPv4 only
    try {
      await withTimeout(8000, (signal) =>
        fetch(u + "/api/generate", {
          method: "POST", signal,
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ model: s.localModel, keep_alive: 0, prompt: "" }),
        })
      );
    } catch (e) { /* not fatal, the draw can still work */ }
  }

  /** Let ComfyUI release the checkpoint and working memory once the picture is in hand. */
  async function freeComfy() {
    const s = getStore();
    if (!s.freeTextModel) return;
    const b = base();
    if (!b) return;
    try {
      await withTimeout(8000, (signal) =>
        fetch(b + "/free", {
          method: "POST", signal,
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ unload_models: true, free_memory: true }),
        })
      );
    } catch (e) { /* not fatal */ }
  }

  ipcMain.handle("image:models", async () => {
    await ctx.ensureComfy?.("Settings asked for the model lists");
    const b = base();
    if (!b) return { error: "comfy-unset" };
    try {
      const grab = async (node, field) => {
        try {
          const r = await withTimeout(10000, (signal) => fetch(`${b}/object_info/${node}`, { signal }));
          if (!r.ok) return [];
          const j = await r.json();
          const list = j?.[node]?.input?.required?.[field]?.[0];
          return Array.isArray(list) ? list : [];
        } catch (e) { return []; }
      };
      const [checkpoints, unets, clips, vaes] = await Promise.all([
        grab("CheckpointLoaderSimple", "ckpt_name"),
        grab("UNETLoader", "unet_name"),
        grab("DualCLIPLoader", "clip_name1"),
        grab("VAELoader", "vae_name"),
      ]);
      if (!checkpoints.length && !unets.length) return { error: "comfy-down" };
      return { models: checkpoints, checkpoints, unets, clips, vaes };
    } catch (e) {
      return { error: "comfy-down", detail: e.message };
    }
  });

  ipcMain.handle("image:make", async (_e, req) => {
    // ComfyUI may not be open yet: start it, and keep the text model out of the GPU while drawing
    await ctx.ensureComfy?.("asked to draw");
    ctx.setDrawing?.(true);
    try { return await makeImage(req); } finally { ctx.setDrawing?.(false); }
  });

  async function makeImage(req) {
    const s = getStore();
    const b = base();
    if (!b) return { error: "comfy-unset" };
    const prompt = String(req?.prompt || "").trim().slice(0, 1200);
    if (!prompt) return { error: "comfy-noprompt" };

    const kind = req?.kind === "video" ? "video" : "image";
    if (kind === "video" && !s.videoGen) return { error: "video-off" };
    const graph = buildWorkflow(prompt, s, kind);
    if (!graph) return { error: kind === "video" ? "wan-nomodel" : "comfy-nomodel" };
    const gone = await comfycheck.missingFiles(b, graph).catch(() => []);
    if (gone.length) return { error: "comfy-reject", detail: comfycheck.describeMissing(gone, b) };

    await freeTextModel();

    let id;
    try {
      const res = await withTimeout(30000, (signal) =>
        fetch(b + "/prompt", {
          method: "POST", signal,
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ prompt: graph, client_id: "deskpet" }),
        })
      );
      if (!res.ok) {
        let detail = "";
        try { detail = comfycheck.explain(await res.json()); } catch {}
        return { error: "comfy-reject", status: res.status, detail };
      }
      id = (await res.json())?.prompt_id;
      if (!id) return { error: "comfy-reject", detail: "no prompt id came back" };
    } catch (e) {
      return { error: "comfy-down", detail: e.message };
    }

    const began = Date.now();
    const limit = 1000 * 60 * (kind === "video" ? 30 : 5);
    while (Date.now() - began < limit) {
      await new Promise((r) => setTimeout(r, 900));
      try {
        const h = await withTimeout(10000, (signal) => fetch(`${b}/history/${id}`, { signal }));
        if (!h.ok) continue;
        const j = await h.json();
        const entry = j?.[id];
        if (!entry) continue;
        if (entry.status && entry.status.status_str === "error") {
          return { error: "comfy-failed", detail: "the workflow errored — check the ComfyUI window" };
        }
        const outputs = entry.outputs || {};
        for (const node of Object.values(outputs)) {
          const file = node?.images?.[0] || node?.videos?.[0] || node?.gifs?.[0];
          if (!file) continue;
          const q = new URLSearchParams({
            filename: file.filename,
            subfolder: file.subfolder || "",
            type: file.type || "output",
          });
          const v = await withTimeout(120000, (signal) => fetch(`${b}/view?${q}`, { signal }));
          if (!v.ok) return { error: "comfy-failed", detail: "the finished file could not be fetched" };
          const buf = Buffer.from(await v.arrayBuffer());
          freeComfy();
          const data = buf.toString("base64");
          return {
            data,
            image: data,                       // older name, kept so nothing breaks
            mime: kind === "video" ? mimeFor(file.filename) : "image/png",
            filename: file.filename,
            kind,
            seconds: Math.round((Date.now() - began) / 1000),
            prompt,
          };
        }
      } catch (e) { /* keep waiting */ }
      if ((Date.now() - began) % 5000 < 950) {
        petWin()?.webContents.send("image-progress", { seconds: Math.round((Date.now() - began) / 1000) });
      }
    }
    return { error: "comfy-slow", kind };
  }

  ipcMain.handle("image:save", async (_e, { data, name, mime }) => {
    const video = String(mime || "").startsWith("video/");
    const ext = video ? (String(mime).includes("webm") ? "webm" : "mp4") : "png";
    const r = await dialog.showSaveDialog({
      title: video ? "Save the clip" : "Save the picture",
      defaultPath: path.join(app.getPath(video ? "videos" : "pictures"), (name || "deskpet") + "." + ext),
      filters: [video ? { name: "Video", extensions: ["mp4", "webm"] } : { name: "PNG image", extensions: ["png"] }],
    });
    if (r.canceled || !r.filePath) return { cancelled: true };
    try {
      fs.writeFileSync(r.filePath, Buffer.from(data, "base64"));
      return { ok: true, path: r.filePath };
    } catch (e) {
      return { error: "write", detail: e.message };
    }
  });
};

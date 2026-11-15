/* ------------------------------------------------------------------ *
 *  comfycheck.js — what ComfyUI is able to run, in plain words.
 *
 *  ComfyUI turns a workflow down with "Prompt outputs failed validation"
 *  and puts the reason in node_errors: which node, which input, and
 *  which value it did not know. That used to be thrown away, so every
 *  pose came back with the same unreadable JSON. These helpers:
 *
 *    explain(json)            the reason, as a sentence
 *    missingFiles(base, g)    model files a workflow names that this
 *                             ComfyUI does not have, checked before
 *                             anything is sent
 *    lacksPicked(base, s)     does this ComfyUI have none of the models
 *                             picked in Settings? (then it is probably
 *                             another program's ComfyUI on the same port)
 * ------------------------------------------------------------------ */

/** Inputs that name a model file, by node type. LoadImage is left out: its file is uploaded first. */
const FILE_INPUTS = {
  CheckpointLoaderSimple: ["ckpt_name"],
  UNETLoader: ["unet_name"],
  UnetLoaderGGUF: ["unet_name"],
  DualCLIPLoader: ["clip_name1", "clip_name2"],
  CLIPLoader: ["clip_name"],
  VAELoader: ["vae_name"],
  LoraLoader: ["lora_name"],
  LoraLoaderModelOnly: ["lora_name"],
  UpscaleModelLoader: ["model_name"],
  ControlNetLoader: ["control_net_name"],
};

const short = (list, n = 6) =>
  !list || !list.length ? "none" : list.slice(0, n).join(", ") + (list.length > n ? ` and ${list.length - n} more` : "");

/** ComfyUI's refusal, as one readable sentence. */
function explain(j) {
  const parts = [];
  for (const [id, ne] of Object.entries(j?.node_errors || {})) {
    for (const e of ne?.errors || []) {
      const x = e.extra_info || {};
      if (e.type === "value_not_in_list") {
        const have = Array.isArray(x.input_config?.[0]) ? x.input_config[0] : null;
        parts.push(`${ne.class_type} (node ${id}): “${x.received_value}” is not in this ComfyUI` +
          (have ? ` — it has ${short(have)}` : ""));
      } else {
        parts.push(`${ne.class_type} (node ${id}): ${e.message}${e.details ? " — " + e.details : ""}`);
      }
    }
  }
  if (parts.length) return parts.slice(0, 4).join("; ");
  const err = j?.error;
  if (err && typeof err === "object") return [err.message, err.details].filter(Boolean).join(" — ") || "ComfyUI refused the workflow";
  return String(err || "ComfyUI refused the workflow");
}

async function listFor(base, node, field, timeoutMs = 10000) {
  const r = await fetch(`${base}/object_info/${node}`, { signal: AbortSignal.timeout(timeoutMs) });
  if (!r.ok) return null;
  const j = await r.json();
  const list = j?.[node]?.input?.required?.[field]?.[0] ?? j?.[node]?.input?.optional?.[field]?.[0];
  return Array.isArray(list) ? list : null;
}

/**
 * Model files the workflow names that the ComfyUI at `base` does not have.
 * Returns [{ node, input, value, have }]. Unknown node types and lists that
 * cannot be read are skipped: ComfyUI itself will still say if they are wrong.
 */
async function missingFiles(base, graph) {
  const cache = {};
  const out = [];
  for (const n of Object.values(graph || {})) {
    for (const input of FILE_INPUTS[n?.class_type] || []) {
      const value = n.inputs?.[input];
      if (typeof value !== "string" || !value) continue;
      const key = n.class_type + "." + input;
      if (!(key in cache)) {
        try { cache[key] = await listFor(base, n.class_type, input); } catch { cache[key] = null; }
      }
      const have = cache[key];
      if (have && !have.includes(value)) out.push({ node: n.class_type, input, value, have });
    }
  }
  return out;
}

function describeMissing(list, base) {
  return list.map((m) => `${m.value} (${m.input}) — this ComfyUI has ${short(m.have)}`).join("; ") +
    (base ? ` [ComfyUI at ${base}]` : "");
}

/** The models picked in Settings, as [node, input, value]. */
function picked(s) {
  const want = [];
  if (s.comfyModel) want.push(["CheckpointLoaderSimple", "ckpt_name", s.comfyModel]);
  if (s.fluxUnet) want.push(["UNETLoader", "unet_name", s.fluxUnet]);
  if (s.wanUnet) want.push(["UNETLoader", "unet_name", s.wanUnet]);
  return want;
}

/**
 * True when this ComfyUI answers but has none of the models picked in Settings.
 * False when it has at least one, when nothing is picked, or when it cannot tell.
 */
async function lacksPicked(base, s) {
  const want = picked(s);
  if (!want.length) return false;
  for (const [node, field, value] of want) {
    let have;
    try { have = await listFor(base, node, field, 8000); } catch { return false; }
    if (!have || have.includes(value)) return false;
  }
  return true;
}

module.exports = { explain, missingFiles, describeMissing, lacksPicked, picked, FILE_INPUTS };

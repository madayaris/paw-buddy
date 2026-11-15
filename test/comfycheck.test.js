/* When ComfyUI turns a workflow down, the reason reaches the person, and a ComfyUI
   that another program started on the same port is not mistaken for Desk Pet's own. */

const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const check = require("../comfycheck.js");

/** A stand-in ComfyUI that only knows the model files it is given. */
function fakeComfy(models, system = { comfyui_version: "test" }) {
  const server = http.createServer((req, res) => {
    const send = (code, body) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
    if (req.url === "/system_stats") return send(200, { system });
    const m = /^\/object_info\/(\w+)$/.exec(req.url);
    if (m) {
      const field = { CheckpointLoaderSimple: "ckpt_name", UNETLoader: "unet_name", VAELoader: "vae_name", DualCLIPLoader: "clip_name1" }[m[1]];
      if (!field) return send(200, {});
      return send(200, { [m[1]]: { input: { required: { [field]: [models[m[1]] || [], {}] } } } });
    }
    send(404, {});
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}
const servers = [];
after(() => servers.forEach((s) => s.close()));
const urlOf = (s) => `http://127.0.0.1:${s.address().port}`;

// what ComfyUI 0.29 answered on Adam's PC, word for word
const REFUSAL = {
  error: { type: "prompt_outputs_failed_validation", message: "Prompt outputs failed validation", details: "", extra_info: {} },
  node_errors: { 1: { class_type: "CheckpointLoaderSimple", dependent_outputs: ["8"], errors: [{
    type: "value_not_in_list", message: "Value not in list", details: "ckpt_name: 'juggernautXL_ragnarok.safetensors' not in []",
    extra_info: { input_name: "ckpt_name", input_config: [[], {}], received_value: "juggernautXL_ragnarok.safetensors" } }] } },
};

test("a refusal says which file is missing instead of raw JSON", () => {
  const msg = check.explain(REFUSAL);
  assert.match(msg, /CheckpointLoaderSimple/);
  assert.match(msg, /juggernautXL_ragnarok\.safetensors/);
  assert.match(msg, /it has none/);
  assert.doesNotMatch(msg, /prompt_outputs_failed_validation/);
  assert.equal(check.explain({ error: { message: "Bad", details: "why" } }), "Bad — why");
  assert.equal(check.explain({ error: "plain" }), "plain");
});

test("missing files are found before anything is sent", async () => {
  const s = await fakeComfy({ UNETLoader: ["z_image_turbo_bf16.safetensors"], VAELoader: ["ae.safetensors"] });
  servers.push(s);
  const graph = {
    1: { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: "juggernautXL_ragnarok.safetensors" } },
    2: { class_type: "VAELoader", inputs: { vae_name: "ae.safetensors" } },
    3: { class_type: "LoadImage", inputs: { image: "pawbuddy-source.png" } },
  };
  const gone = await check.missingFiles(urlOf(s), graph);
  assert.deepEqual(gone.map((g) => g.value), ["juggernautXL_ragnarok.safetensors"]);
  assert.match(check.describeMissing(gone, urlOf(s)), /juggernautXL_ragnarok\.safetensors \(ckpt_name\) — this ComfyUI has none/);
});

test("a ComfyUI with none of the picked models is told apart from Desk Pet's own", async () => {
  const theirs = await fakeComfy({ UNETLoader: ["z_image_turbo_bf16.safetensors"] });
  const ours = await fakeComfy({ CheckpointLoaderSimple: ["juggernautXL_ragnarok.safetensors"], UNETLoader: ["wan2.2_ti2v_5B_fp16.safetensors"] });
  servers.push(theirs, ours);
  const picked = { comfyModel: "juggernautXL_ragnarok.safetensors", wanUnet: "wan2.2_ti2v_5B_fp16.safetensors" };
  assert.equal(await check.lacksPicked(urlOf(theirs), picked), true);
  assert.equal(await check.lacksPicked(urlOf(ours), picked), false);
  assert.equal(await check.lacksPicked(urlOf(theirs), {}), false, "nothing picked: nothing to judge by");
});

test("services move to Desk Pet's own ComfyUI when another program holds the port", async () => {
  // two neighbouring ports: someone else's ComfyUI, and Desk Pet's own one port up
  let theirs, ours, base = 0;
  for (let p = 18500; p < 18600 && !ours; p += 2) {
    try {
      theirs = await listenAt(p, { UNETLoader: ["z_image_turbo_bf16.safetensors"] });
      ours = await listenAt(p + 1, { CheckpointLoaderSimple: ["juggernautXL_ragnarok.safetensors"] });
      base = p;
    } catch { theirs?.close(); theirs = null; }
  }
  servers.push(theirs, ours);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "svc-"));
  let store = { imageGen: true, comfyUrl: `http://127.0.0.1:${base}`, comfyStart: __filename, comfyModel: "juggernautXL_ragnarok.safetensors" };
  const svc = require("../services.js")({
    app: { getPath: () => dir }, fs, path,
    getStore: () => store, setStore: (p) => { store = { ...store, ...p }; },
  });
  assert.equal(await svc.ensureComfy("test"), true);
  assert.equal(store.comfyUrl, `http://127.0.0.1:${base + 1}`);
  const log = fs.readFileSync(path.join(dir, "logs", "services.log"), "utf8");
  assert.match(log, /belongs to another program, or has none of the models picked in Settings/);

  // and a ComfyUI that does have the picked model is used as it is
  store.comfyUrl = `http://127.0.0.1:${base + 1}`;
  assert.equal(await svc.ensureComfy("test"), true);
  assert.equal(store.comfyUrl, `http://127.0.0.1:${base + 1}`);
});

function listenAt(port, models, system) {
  return fakeComfy(models, system).then((s) => new Promise((resolve, reject) => {
    s.close(() => {
      const again = http.createServer(s.listeners("request")[0]);
      again.once("error", reject);
      again.listen(port, "127.0.0.1", () => resolve(again));
    });
  }));
}

test("a ComfyUI Desktop on the port is not taken for the portable one, even with the same models", async () => {
  let theirs, ours, base = 0;
  for (let p = 18700; p < 18800 && !ours; p += 2) {
    try {
      theirs = await listenAt(p, { CheckpointLoaderSimple: ["juggernautXL_ragnarok.safetensors"] },
        { comfyui_version: "0.29.0", embedded_python: false, deploy_environment: "local-desktop2-standalone" });
      ours = await listenAt(p + 1, { CheckpointLoaderSimple: ["juggernautXL_ragnarok.safetensors"] },
        { comfyui_version: "0.44.0", embedded_python: true });
      base = p;
    } catch { theirs?.close(); theirs = null; }
  }
  servers.push(theirs, ours);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "svc-"));
  const portable = path.join(dir, "ComfyUI_windows_portable");
  fs.mkdirSync(path.join(portable, "python_embeded"), { recursive: true });
  fs.writeFileSync(path.join(portable, "run_nvidia_gpu.bat"), "rem");
  let store = { imageGen: true, comfyUrl: `http://127.0.0.1:${base}`, comfyStart: path.join(portable, "run_nvidia_gpu.bat"),
                comfyModel: "juggernautXL_ragnarok.safetensors" };
  const svc = require("../services.js")({
    app: { getPath: () => dir }, fs, path,
    getStore: () => store, setStore: (p) => { store = { ...store, ...p }; },
  });
  assert.equal(await svc.ensureComfy("test"), true);
  assert.equal(store.comfyUrl, `http://127.0.0.1:${base + 1}`);
  assert.match(fs.readFileSync(path.join(dir, "logs", "services.log"), "utf8"), /local-desktop2-standalone/);
});

/* ------------------------------------------------------------------ *
 *  Workshop — the app editing its own source, with you in the loop.
 *
 *  It reads the project, asks the model for whole replacement files,
 *  shows you a diff, and only writes anything once you say so. Every
 *  write is backed up first and can be put straight back.
 * ------------------------------------------------------------------ */

const $ = (id) => document.getElementById(id);
const tr = (s, v) => I18N.t(s, v);
let cfg = null;
let snap = null;
let plan = null;

$("min").onclick = () => window.pet.minimiseWindow();
$("close").onclick = () => window.pet.closeWindow();

(async function init() {
  cfg = await window.pet.getState();
  I18N.setLang(cfg.uiLang);
  I18N.translatePage(document);
  $("updateUrl").value = cfg.updateUrl || "";
  $("autoCheck").checked = !!cfg.autoCheckUpdates;
  await refreshRoot();
  loadBackups();
})();

$("updateUrl").addEventListener("change", () =>
  window.pet.setState({ updateUrl: $("updateUrl").value.trim() }));
$("autoCheck").addEventListener("change", () =>
  window.pet.setState({ autoCheckUpdates: $("autoCheck").checked }));

/* ------------------------------- the source ------------------------------- */

async function refreshRoot() {
  snap = await window.pet.devSnapshot();
  if (snap.error === "no-root") {
    note("rootNote",
      "This build is packaged, so its own files are sealed inside the installer. " +
      "Point it at the folder you run npm start from and it can edit that instead.", "bad");
    return false;
  }
  if (snap.error) { note("rootNote", tr("Could not read the project:") + " " + snap.detail, "bad"); return false; }
  note("rootNote", `Editing ${snap.files.length} files in ${snap.root} — version ${snap.version}.`);
  return true;
}

$("pickRoot").onclick = async () => {
  const r = await window.pet.devPickRoot();
  if (r.cancelled) return;
  if (r.error === "not-project") return note("rootNote", "That folder has no package.json in it.", "bad");
  await refreshRoot();
};

/* ------------------------------- drafting ------------------------------- */

$("draft").onclick = async () => {
  const wish = $("wish").value.trim();
  if (!wish) return note("status", "Say what you want changed first.", "bad");
  if (!snap || snap.error) { if (!(await refreshRoot())) return; }

  $("draft").disabled = true;
  note("status", "Reading its own code and thinking. This takes a minute…");
  $("plan").hidden = true;

  const source = snap.files
    .filter((f) => f.text !== null)
    .map((f) => `<file path="${f.path}">\n${f.text}\n</file>`)
    .join("\n\n");

  const system =
    "You are editing the source of a small Electron desktop-pet app. You will be given every " +
    "editable file. Return ONLY a JSON object, no prose and no markdown fences, shaped exactly like:\n" +
    '{"summary":"one paragraph on what you changed and why","files":[{"path":"renderer/pet.js","contents":"THE COMPLETE NEW FILE"}]}\n' +
    "Rules: return the complete contents of every file you touch, never a fragment or a diff. " +
    "Touch as few files as possible. Never add npm dependencies. Keep the existing code style, " +
    "the contextBridge boundary, and the Content-Security-Policy in the HTML. If the request is " +
    "unclear or unsafe, return an empty files array and explain why in the summary.";

  const res = await window.pet.ask({
    maxTokens: 8000,
    system,
    messages: [{ role: "user", content: [{ type: "text", text: `${source}\n\nThe change I want:\n${wish}` }] }],
  });

  $("draft").disabled = false;
  if (res.error) return note("status", tr("The model could not answer:") + " " + (res.detail || res.error), "bad");

  try {
    const raw = res.text.replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
    plan = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1));
  } catch (e) {
    return note("status", "The reply was not clean JSON. Try wording the request more narrowly.", "bad");
  }
  if (!plan.files || !plan.files.length) {
    return note("status", plan.summary || "It decided not to change anything.", "bad");
  }
  note("status", "");
  showPlan();
};

$("discard").onclick = () => { plan = null; $("plan").hidden = true; };

function showPlan() {
  $("summary").textContent = plan.summary || "";
  const host = $("diffs");
  host.replaceChildren();
  for (const f of plan.files) {
    const before = snap.files.find((x) => x.path === f.path)?.text ?? "";
    const card = document.createElement("div");
    card.className = "file";
    const h = document.createElement("h3");
    h.append(document.createTextNode(f.path));
    const em = document.createElement("em");
    em.textContent = before ? "edited" : "new file";
    h.append(em);
    card.append(h, diffView(before, f.contents));
    host.append(card);
  }
  $("plan").hidden = false;
  $("plan").scrollIntoView({ behavior: "smooth", block: "start" });
}

$("apply").onclick = async () => {
  if (!plan) return;
  $("apply").disabled = true;
  const r = await window.pet.devApply(plan.files);
  $("apply").disabled = false;
  if (r.error) return note("status", tr("Nothing was written:") + " " + (r.detail || r.error), "bad");
  note("status", `${r.count} file(s) rewritten. The old ones are in backup ${r.backup}.`, "ok");
  $("plan").hidden = true;
  plan = null;
  await refreshRoot();
  loadBackups();
  if (confirm(tr("Restart Desk Pet now so the change takes effect?"))) window.pet.devRelaunch();
};

/* --------------------------------- diff --------------------------------- */
/* Plain longest-common-subsequence over lines. Long runs of untouched
   code collapse so the interesting parts stay on screen. */

function diffView(before, after) {
  const A = String(before).split("\n");
  const B = String(after).split("\n");
  const box = document.createElement("div");
  box.className = "diff";

  const N = A.length, M = B.length;
  if (N * M > 4000000) {
    const p = document.createElement("div");
    p.className = "skip";
    p.textContent = tr("This file is too large to diff — it will be replaced wholesale.");
    box.append(p);
    return box;
  }

  const dp = [];
  for (let i = 0; i <= N; i++) dp.push(new Uint32Array(M + 1));
  for (let i = N - 1; i >= 0; i--) {
    for (let j = M - 1; j >= 0; j--) {
      dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const rows = [];
  let i = 0, j = 0;
  while (i < N && j < M) {
    if (A[i] === B[j]) { rows.push(["same", A[i]]); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { rows.push(["del", A[i]]); i++; }
    else { rows.push(["add", B[j]]); j++; }
  }
  while (i < N) rows.push(["del", A[i++]]);
  while (j < M) rows.push(["add", B[j++]]);

  let run = 0;
  rows.forEach((r, idx) => {
    if (r[0] === "same") {
      const near = rows.slice(Math.max(0, idx - 3), idx + 4).some((x) => x[0] !== "same");
      if (!near) { run++; return; }
    }
    if (run) {
      const s = document.createElement("div");
      s.className = "skip";
      s.textContent = `⋯ ${run} unchanged line${run > 1 ? "s" : ""}`;
      box.append(s);
      run = 0;
    }
    const d = document.createElement("div");
    d.className = r[0];
    d.textContent = (r[0] === "add" ? "+ " : r[0] === "del" ? "- " : "  ") + r[1];
    box.append(d);
  });
  if (run) {
    const s = document.createElement("div");
    s.className = "skip";
    s.textContent = `⋯ ${run} unchanged lines`;
    box.append(s);
  }
  return box;
}

/* ------------------------------- backups ------------------------------- */

async function loadBackups() {
  const r = await window.pet.devBackups();
  const host = $("backups");
  host.replaceChildren();
  if (!r.backups.length) {
    const p = document.createElement("p");
    p.className = "note";
    p.textContent = tr("Nothing backed up yet.");
    host.append(p);
    return;
  }
  r.backups.forEach((b) => {
    const row = document.createElement("div");
    row.className = "backup";
    const label = document.createElement("div");
    label.textContent = b.name.replace("T", " ").slice(0, 19);
    const count = document.createElement("span");
    count.textContent = `${b.files} file${b.files > 1 ? "s" : ""}`;
    const btn = document.createElement("button");
    btn.textContent = tr("Restore");
    btn.onclick = async () => {
      if (!confirm(`Put back the ${b.files} file(s) from ${b.name}?`)) return;
      const res = await window.pet.devRestore(b.name);
      if (res.error) return note("status", tr("Restore failed:") + " " + (res.detail || res.error), "bad");
      note("status", `${res.count} file(s) restored.`, "ok");
      await refreshRoot();
      if (confirm(tr("Restart Desk Pet now?"))) window.pet.devRelaunch();
    };
    const right = document.createElement("div");
    right.style.cssText = "display:flex;gap:10px;align-items:center";
    right.append(count, btn);
    row.append(label, right);
    host.append(row);
  });
}

/* ------------------------------- updates ------------------------------- */

$("checkNow").onclick = async () => {
  await window.pet.setState({ updateUrl: $("updateUrl").value.trim() });
  note("updateNote", "Looking…");
  const r = await window.pet.checkUpdate();
  if (r.error === "update-unset") return note("updateNote", "Set a release feed first.", "bad");
  if (r.error) return note("updateNote", tr("Could not reach the feed:") + " " + (r.detail || r.status), "bad");
  if (!r.newer) return note("updateNote", `You are on ${r.current}, which is the newest.`, "ok");
  note("updateNote", `Version ${r.latest} is out — you have ${r.current}.`, "ok");
  if (r.page && confirm(`Version ${r.latest} is available. Open the download page?`)) {
    window.pet.openExternal(r.page);
  }
};

function note(id, text, cls) {
  const n = $(id);
  n.textContent = tr(text);
  n.className = "note " + (cls || "");
}

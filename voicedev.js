/* ------------------------------------------------------------------ *
 *  Voice, self-development and updates.
 *  Kept out of main.js so the window plumbing there stays readable.
 * ------------------------------------------------------------------ */

module.exports = function attach(ctx) {
  const { app, ipcMain, dialog, globalShortcut, path, fs } = ctx;
  const getStore = ctx.getStore;
  const saveStore = ctx.saveStore;
  const petWin = () => ctx.getPetWin();

  async function withTimeout(ms, run) {
    const c = new AbortController();
    const t = setTimeout(() => c.abort(), ms);
    try { return await run(c.signal); } finally { clearTimeout(t); }
  }

  /* ---------------------------- the hotkey ---------------------------- */

  let currentHotkey = "";
  let lastResult = { ok: true };
  function registerHotkey() {
    const s = getStore();
    if (currentHotkey) { globalShortcut.unregister(currentHotkey); currentHotkey = ""; }
    if (s.listenMode === "off" || !s.hotkey) return (lastResult = { ok: true });
    try {
      const ok = globalShortcut.register(s.hotkey, () => petWin()?.webContents.send("voice-toggle"));
      if (ok) currentHotkey = s.hotkey;
      lastResult = { ok, taken: !ok };
    } catch (e) {
      lastResult = { ok: false, detail: e.message };   // not a shortcut Windows understands
    }
    return lastResult;
  }
  /** How the last attempt went, for the settings window. */
  const hotkeyStatus = () => lastResult;
  ipcMain.handle("hotkey:apply", () => registerHotkey());

  /* ------------------------ the workshop (self-dev) ------------------------ */

  const ALLOWED = new Set([".js", ".css", ".html", ".json", ".md"]);
  // build output, other copies of the project (backup-1.7, deskpet-old.zip) and git's own files stay untouched
  const BLOCKED = /(^|[\\/])(node_modules|\.git|\.github|dist|out|release|backups?|backup[-_ ][^\\/]*|[^\\/]*\.zip)([\\/]|$)/i;

  function projectRoot() {
    const s = getStore();
    if (s.projectPath && fs.existsSync(s.projectPath)) return s.projectPath;
    return app.isPackaged ? "" : app.getAppPath();
  }

  function safePath(rel) {
    const root = projectRoot();
    if (!root) throw new Error("No project folder is set.");
    const abs = path.resolve(root, rel);
    const inside = path.resolve(root) + path.sep;
    if (!abs.startsWith(inside)) throw new Error(`${rel} sits outside the project folder.`);
    if (BLOCKED.test(path.relative(root, abs))) throw new Error(`${rel} is in a folder that stays untouched.`);
    if (!ALLOWED.has(path.extname(abs).toLowerCase())) throw new Error(`${rel} is not an editable file type.`);
    return abs;
  }

  function walk(dir, root, out = []) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, entry.name);
      const rel = path.relative(root, abs);
      if (BLOCKED.test(rel)) continue;
      if (entry.isDirectory()) walk(abs, root, out);
      else if (ALLOWED.has(path.extname(entry.name).toLowerCase())) {
        out.push({ path: rel.split(path.sep).join("/"), size: fs.statSync(abs).size });
      }
    }
    return out;
  }

  ipcMain.handle("dev:snapshot", () => {
    const root = projectRoot();
    if (!root) return { error: "no-root", packaged: app.isPackaged };
    try {
      const files = walk(root, root);
      let total = 0;
      const withText = files.map((f) => {
        if (f.size > 160000 || total > 900000) return { ...f, text: null };
        total += f.size;
        return { ...f, text: fs.readFileSync(path.join(root, f.path), "utf8") };
      });
      return { root, files: withText, version: app.getVersion(), packaged: app.isPackaged };
    } catch (e) {
      return { error: "read", detail: e.message };
    }
  });

  ipcMain.handle("dev:pickRoot", async () => {
    const r = await dialog.showOpenDialog({
      title: "Where is the Desk Pet source folder?",
      properties: ["openDirectory"],
    });
    if (r.canceled || !r.filePaths[0]) return { cancelled: true };
    const root = r.filePaths[0];
    if (!fs.existsSync(path.join(root, "package.json"))) return { error: "not-project" };
    const s = getStore();
    s.projectPath = root;
    saveStore();
    return { root };
  });

  const backupDir = () => path.join(app.getPath("userData"), "backups");

  ipcMain.handle("dev:apply", (_e, files) => {
    try {
      const root = projectRoot();
      if (!root) return { error: "no-root" };
      const targets = files.map((f) => ({ abs: safePath(f.path), rel: f.path, contents: f.contents }));

      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const dest = path.join(backupDir(), stamp);
      for (const t of targets) {
        if (!fs.existsSync(t.abs)) continue;
        const to = path.join(dest, t.rel);
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.copyFileSync(t.abs, to);
      }
      for (const t of targets) {
        fs.mkdirSync(path.dirname(t.abs), { recursive: true });
        fs.writeFileSync(t.abs, t.contents, "utf8");
      }
      return { ok: true, backup: stamp, count: targets.length };
    } catch (e) {
      return { error: "write", detail: e.message };
    }
  });

  ipcMain.handle("dev:backups", () => {
    try {
      if (!fs.existsSync(backupDir())) return { backups: [] };
      return {
        backups: fs.readdirSync(backupDir()).sort().reverse().slice(0, 20).map((name) => ({
          name,
          files: walkAll(path.join(backupDir(), name)).length,
        })),
      };
    } catch {
      return { backups: [] };
    }
  });

  function walkAll(dir, out = []) {
    if (!fs.existsSync(dir)) return out;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) walkAll(abs, out);
      else out.push(abs);
    }
    return out;
  }

  ipcMain.handle("dev:restore", (_e, name) => {
    try {
      const root = projectRoot();
      if (!root) return { error: "no-root" };
      const from = path.join(backupDir(), path.basename(name));
      if (!fs.existsSync(from)) return { error: "missing" };
      let n = 0;
      for (const abs of walkAll(from)) {
        const rel = path.relative(from, abs).split(path.sep).join("/");
        fs.copyFileSync(abs, safePath(rel));
        n++;
      }
      return { ok: true, count: n };
    } catch (e) {
      return { error: "write", detail: e.message };
    }
  });

  ipcMain.handle("dev:relaunch", () => {
    app.relaunch();
    app.exit(0);
  });

  /* ------------------------------ updates ------------------------------ */

  function cmp(a, b) {
    const pa = String(a).replace(/^v/, "").split(/[.-]/).map((n) => parseInt(n, 10) || 0);
    const pb = String(b).replace(/^v/, "").split(/[.-]/).map((n) => parseInt(n, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      if ((pa[i] || 0) > (pb[i] || 0)) return 1;
      if ((pa[i] || 0) < (pb[i] || 0)) return -1;
    }
    return 0;
  }

  ipcMain.handle("update:check", async () => {
    const s = getStore();
    let url = String(s.updateUrl || "").trim();
    if (!url) return { error: "update-unset", current: app.getVersion() };
    if (/^[\w.-]+\/[\w.-]+$/.test(url)) url = `https://api.github.com/repos/${url}/releases/latest`;
    try {
      const res = await withTimeout(15000, (signal) =>
        fetch(url, { signal, headers: { accept: "application/json", "user-agent": "desk-pet" } })
      );
      if (!res.ok) return { error: "update-http", status: res.status };
      const j = await res.json();
      const latest = j.tag_name || j.version || j.latest || "";
      const page = j.html_url || j.url || j.page || "";
      if (!latest) return { error: "update-shape" };
      s.lastUpdateCheck = Date.now();
      saveStore();
      const current = app.getVersion();
      return { current, latest, page, newer: cmp(latest, current) > 0, notes: String(j.body || "").slice(0, 600) };
    } catch (e) {
      return { error: "update-down", detail: e.message };
    }
  });

  return { registerHotkey, hotkeyStatus };
};

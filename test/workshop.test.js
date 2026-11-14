/* The workshop never touches build output, git, or old copies of the project. */

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

test("snapshot skips node_modules, dist, .git, backup folders and zips", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "proj-"));
  const put = (rel, text = "x") => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };
  put("package.json", "{}"); put("main.js"); put("renderer/pet.js"); put("renderer/backup.js");
  put("node_modules/a/index.js"); put("dist/x.js"); put(".git/config.json"); put(".github/workflows/ci.json");
  put("backup-1.7/main.js"); put("backup_old/main.js"); put("backups/main.js"); put("deskpet-old.zip");
  const handlers = {};
  const store = { projectPath: root, listenMode: "off" };
  require("../voicedev.js")({
    app: { isPackaged: false, getAppPath: () => root, getPath: () => root, getVersion: () => "1.9.0" },
    ipcMain: { handle: (c, f) => (handlers[c] = f) }, dialog: {}, globalShortcut: {},
    path, fs, getStore: () => store, saveStore() {}, getPetWin: () => null,
  });
  const snap = await handlers["dev:snapshot"]();
  assert.deepEqual(snap.files.map((f) => f.path).sort(), ["main.js", "package.json", "renderer/backup.js", "renderer/pet.js"]);
  const r = await handlers["dev:apply"]({}, [{ path: "backup-1.7/main.js", contents: "evil" }]);
  assert.equal(r.error, "write");
  const out = await handlers["dev:apply"]({}, [{ path: "../outside.js", contents: "evil" }]);
  assert.equal(out.error, "write");
});

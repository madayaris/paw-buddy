/* A stand-in for Electron, so main.js and its modules can boot under plain Node.
   Anything not written out here answers with another harmless stand-in. */

const fs = require("fs");
const os = require("os");
const path = require("path");
const Module = require("module");

function any(name = "x") {
  const f = function () { return any(name + "()"); };
  return new Proxy(f, {
    get(_t, k) {
      if (k === Symbol.toPrimitive) return () => "";
      if (k === "then") return undefined;
      if (k === "isDestroyed") return () => false;
      if (k === "isVisible") return () => true;
      if (k === "getBounds") return () => ({ x: 0, y: 0, width: 100, height: 100 });
      if (k === "id") return 1;
      return any(name + "." + String(k));
    },
    construct() { return any("new " + name); },
  });
}

function install(opts = {}) {
  const userData = opts.userData || fs.mkdtempSync(path.join(os.tmpdir(), "deskpet-"));
  const t = {
    userData,
    handlers: {}, ons: {}, sent: [], notifications: [], winEvents: [],
    trayTemplate: null, shortcuts: new Set(), takenShortcuts: new Set(opts.takenShortcuts || []),
    openDialog: { canceled: true, filePaths: [] }, saveDialog: { canceled: true },
    ready: null,
  };

  class BrowserWindow {
    constructor() {
      this.webContents = {
        on: (ev, fn) => t.winEvents.push([ev, fn]),
        send: (ch, payload) => t.sent.push([ch, payload]),
        isDestroyed: () => false,
        openDevTools() {},
      };
    }
    loadFile() {} once() {} on() {} show() {} focus() {} hide() {} minimize() {} close() {}
    isDestroyed() { return false; } isVisible() { return true; }
    getBounds() { return { x: 0, y: 0, width: 300, height: 300 }; }
    setBounds() {} setIgnoreMouseEvents() {} setAlwaysOnTop() {} setVisibleOnAllWorkspaces() {}
    static fromWebContents() { return null; }
  }

  class Notification {
    constructor(o) { this.o = o; }
    static isSupported() { return true; }
    on() {}
    show() { t.notifications.push(this.o); }
  }

  const display = {
    id: 1, workArea: { x: 0, y: 0, width: 1920, height: 1040 }, bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    size: { width: 1920, height: 1080 }, scaleFactor: 1,
  };

  const app = {
    getPath: () => userData, getVersion: () => "1.9.0", requestSingleInstanceLock: () => true,
    whenReady: () => new Promise((r) => (t.ready = r)), on() {}, quit() {}, setLoginItemSettings() {},
    getLocale: () => "id", getPreferredSystemLanguages: () => ["id-ID"], isPackaged: false,
    getAppPath: () => path.join(__dirname, "..", ".."), setAppUserModelId() {}, commandLine: { appendSwitch() {} },
  };

  const electron = new Proxy({
    app: new Proxy(app, { get: (o, k) => (k in o ? o[k] : any("app." + String(k))) }),
    BrowserWindow,
    Notification,
    ipcMain: { handle: (c, f) => (t.handlers[c] = f), on: (c, f) => (t.ons[c] = f), removeHandler() {} },
    screen: {
      getPrimaryDisplay: () => display, getAllDisplays: () => [display], getCursorScreenPoint: () => ({ x: 5, y: 5 }),
      on() {}, getDisplayMatching: () => display,
    },
    safeStorage: { isEncryptionAvailable: () => false, encryptString: (s) => Buffer.from(s), decryptString: (b) => b.toString() },
    clipboard: { writeText: (x) => (t.clipboard = x) },
    shell: { openPath: async () => "", openExternal() {} },
    globalShortcut: {
      register: (k) => { if (t.takenShortcuts.has(k)) return false; t.shortcuts.add(k); return true; },
      unregister: (k) => t.shortcuts.delete(k),
      unregisterAll: () => t.shortcuts.clear(),
    },
    powerMonitor: { on() {} },
    Menu: { buildFromTemplate: (tpl) => { t.trayTemplate = tpl; return {}; }, setApplicationMenu() {} },
    Tray: class { setContextMenu() {} setToolTip() {} on() {} },
    nativeImage: { createFromPath: () => ({ isEmpty: () => true }), createEmpty: () => ({}) },
    dialog: {
      showOpenDialog: async () => t.openDialog,
      showSaveDialog: async () => t.saveDialog,
      showMessageBox: async () => ({ response: 0 }),
    },
    session: { defaultSession: { setPermissionRequestHandler() {}, setPermissionCheckHandler() {} } },
  }, { get: (o, k) => (k in o ? o[k] : any(String(k))) });

  const load = Module._load;
  Module._load = function (req) { return req === "electron" ? electron : load.apply(this, arguments); };
  t.electron = electron;
  return t;
}

module.exports = { install };

const { contextBridge, ipcRenderer } = require("electron");

const on = (channel) => (fn) => {
  const handler = (_e, payload) => fn(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.off(channel, handler);
};

contextBridge.exposeInMainWorld("pet", {
  getState: () => ipcRenderer.invoke("state:get"),
  setState: (patch) => ipcRenderer.invoke("state:set", patch),
  ask: (payload) => ipcRenderer.invoke("ask", payload),
  askStream: (id, payload) => ipcRenderer.invoke("ask:stream", { id, payload }),
  askCancel: (id) => ipcRenderer.invoke("ask:cancel", id),
  onAskDelta: on("ask:delta"),

  memoryList: () => ipcRenderer.invoke("memory:list"),
  memoryContext: (query) => ipcRenderer.invoke("memory:context", query),
  memoryLearn: (turns) => ipcRenderer.invoke("memory:learn", turns),
  memoryForget: (id) => ipcRenderer.invoke("memory:forget", id),
  memoryClear: () => ipcRenderer.invoke("memory:clear"),
  onMemoryChanged: on("memory-changed"),
  bondGet: () => ipcRenderer.invoke("bond:get"),
  bondAdd: (kind) => ipcRenderer.invoke("bond:add", kind),
  onBond: on("bond"),
  historyGet: () => ipcRenderer.invoke("history:get"),
  historySave: (items) => ipcRenderer.invoke("history:save", items),
  historyClear: () => ipcRenderer.invoke("history:clear"),
  setKey: (k) => ipcRenderer.invoke("key:set", k),
  hasKey: () => ipcRenderer.invoke("key:has"),
  pickFiles: () => ipcRenderer.invoke("files:pick"),
  getUsage: () => ipcRenderer.invoke("usage:get"),
  localModels: () => ipcRenderer.invoke("local:models"),
  localTest: () => ipcRenderer.invoke("local:test"),

  applyHotkey: () => ipcRenderer.invoke("hotkey:apply"),

  devSnapshot: () => ipcRenderer.invoke("dev:snapshot"),
  devPickRoot: () => ipcRenderer.invoke("dev:pickRoot"),
  devApply: (files) => ipcRenderer.invoke("dev:apply", files),
  devBackups: () => ipcRenderer.invoke("dev:backups"),
  devRestore: (name) => ipcRenderer.invoke("dev:restore", name),
  devRelaunch: () => ipcRenderer.invoke("dev:relaunch"),
  checkUpdate: () => ipcRenderer.invoke("update:check"),
  openWorkshop: () => ipcRenderer.send("open-workshop"),
  setKeyNamed: (name, value) => ipcRenderer.invoke("keys:set", { name, value }),
  tts: (text, opts) => ipcRenderer.invoke("voice:tts", text, opts),
  stt: (bytes) => ipcRenderer.invoke("voice:stt", bytes),
  elevenVoices: () => ipcRenderer.invoke("voice:elevenVoices"),
  testVoice: () => ipcRenderer.send("voice:test"),
  pickPath: (opts) => ipcRenderer.invoke("path:pick", opts),

  // the opt-in usage counts and the error log (diag.js) — counts only, never content
  track: (kind) => ipcRenderer.send("diag:track", kind),
  diagSummary: () => ipcRenderer.invoke("diag:summary"),
  diagCopy: () => ipcRenderer.invoke("diag:copy"),
  diagOpenLogs: () => ipcRenderer.invoke("diag:openLogs"),
  diagReset: () => ipcRenderer.invoke("diag:reset"),

  // reminders and the focus timer (daily.js)
  remindersList: () => ipcRenderer.invoke("reminders:list"),
  remindersAdd: (req) => ipcRenderer.invoke("reminders:add", req),
  remindersRemove: (id) => ipcRenderer.invoke("reminders:remove", id),
  remindersSnooze: (req) => ipcRenderer.invoke("reminders:snooze", req),
  focusStart: (req) => ipcRenderer.invoke("focus:start", req),
  focusStop: () => ipcRenderer.invoke("focus:stop"),
  focusGet: () => ipcRenderer.invoke("focus:get"),
  onReminderDue: on("reminder:due"),
  onReminders: on("reminders"),
  onFocus: on("focus"),
  onFocusEnd: on("focus:end"),

  // character packs (packs.js)
  packsList: () => ipcRenderer.invoke("packs:list"),
  packsImport: () => ipcRenderer.invoke("packs:import"),
  packsApply: (id) => ipcRenderer.invoke("packs:apply", id),
  packsRemove: (id) => ipcRenderer.invoke("packs:remove", id),
  packsExport: (meta) => ipcRenderer.invoke("packs:export", meta),
  packsRestore: () => ipcRenderer.invoke("packs:restorePrevious"),

  // moving pictures, one loop per pose (motion.js)
  motionGet: () => ipcRenderer.invoke("motion:get"),
  motionInfo: () => ipcRenderer.invoke("motion:info"),
  motionSet: (slot, data) => ipcRenderer.invoke("motion:set", slot, data),
  motionClear: (slot) => ipcRenderer.invoke("motion:clear", slot),
  onMotion: on("motion"),

  reportHitboxes: (boxes) => ipcRenderer.send("hitboxes", boxes),
  reportSleeping: (v) => ipcRenderer.send("sleeping", v),
  reportConvo: (v) => ipcRenderer.send("convo", v),
  openSettings: () => ipcRenderer.send("open-settings"),
  closeWindow: () => ipcRenderer.send("close-window"),
  minimiseWindow: () => ipcRenderer.send("minimise-window"),
  quit: () => ipcRenderer.send("quit"),
  hide: () => ipcRenderer.send("hide-pet"),
  openExternal: (url) => ipcRenderer.send("open-external", url),

  onCursor: on("cursor"),
  onState: on("state"),
  onFiles: on("files"),
  onOpenChat: on("open-chat"),
  onSleepNow: on("sleep-now"),
  onWake: on("wake"),
  onForceSleep: on("force-sleep"),
  onUsage: on("usage"),
  onResized: on("resized"),
  onVoiceToggle: on("voice-toggle"),
  onSpeakTest: on("speak-test"),
  onConvoToggle: on("convo-toggle"),
});

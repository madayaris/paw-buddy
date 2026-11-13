/* ------------------------------------------------------------------ *
 *  Streaming helpers — small, pure, and easy to test.
 *
 *  readSSE   turns a fetch() body of server-sent events into objects.
 *  LocalText cleans what a local model streams: hides <think> notes
 *            and the pretend tool calls coder models like to write.
 * ------------------------------------------------------------------ */

/** Feed every `data:` payload of a server-sent-event stream to onData.
    Stops early when onData returns false. "[DONE]" ends the stream. */
async function readSSE(body, onData) {
  const reader = body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true }).replace(/\r\n/g, "\n");
      let cut;
      while ((cut = buf.indexOf("\n\n")) >= 0) {
        const chunk = buf.slice(0, cut);
        buf = buf.slice(cut + 2);
        if (handle(chunk, onData) === false) return;
      }
    }
    buf += dec.decode();
    if (buf.trim()) handle(buf, onData);
  } finally {
    try { reader.releaseLock(); } catch {}
  }
}

function handle(chunk, onData) {
  const data = chunk
    .split("\n")
    .filter((l) => l.startsWith("data:"))
    .map((l) => l.slice(5).replace(/^ /, ""))
    .join("\n");
  if (!data) return true;
  if (data.trim() === "[DONE]") return false;
  let obj;
  try { obj = JSON.parse(data); } catch { return true; } // half a line or a comment
  return onData(obj);
}

/* Things a local model writes that the pet should never show or say. */
const HIDDEN = [
  [/<think>[\s\S]*?(?:<\/think>|$)/gi, ""],
  [/<tool_call>[\s\S]*?(?:<\/tool_call>|$)/gi, ""],
  [/<function=[\s\S]*?(?:<\/function>|$)/gi, ""],
  [/<\/?tool_call>/gi, ""],
];

/** Collects a local model's raw stream and hands out only the visible part,
    a piece at a time, so the bubble never flashes a half-open <think> tag. */
class LocalText {
  constructor() { this.raw = ""; this.shown = ""; }

  /** Add raw text; returns the newly visible text (possibly ""). */
  push(piece) {
    this.raw += piece;
    const vis = LocalText.clean(this.raw, true);
    if (!vis.startsWith(this.shown)) return "";   // an edit behind us; wait for the end
    const fresh = vis.slice(this.shown.length);
    this.shown = vis;
    return fresh;
  }

  /** Everything visible, once the stream has ended. */
  final() { return LocalText.clean(this.raw, false); }

  static clean(raw, live) {
    let t = String(raw);
    for (const [re, to] of HIDDEN) t = t.replace(re, to);
    // mid-stream, hold back a tag that is still being written ("<thi", "<tool_c", "<func")
    if (live) t = t.replace(/<[a-z_=/]{0,12}$/i, "");
    return live ? t.replace(/^\s+/, "") : t.trim();
  }
}

module.exports = { readSSE, LocalText };

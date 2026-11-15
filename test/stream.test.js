const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readSSE, LocalText } = require("../stream.js");

test("local model text hides <think> and pretend tool calls", () => {
  const lt = new LocalText();
  let shown = "";
  for (const piece of ["<thi", "nk>planning…</think>Hal", "o! <tool_c", "all>{}</tool_call> Apa kabar?"]) shown += lt.push(piece);
  assert.equal(shown, "Halo!  Apa kabar?");
  assert.equal(lt.final(), "Halo!  Apa kabar?");
});

test("server-sent events are read a payload at a time", async () => {
  const enc = new TextEncoder();
  const body = new ReadableStream({
    start(c) {
      c.enqueue(enc.encode("data: {\"a\":1}\n\nda"));
      c.enqueue(enc.encode("ta: {\"a\":2}\r\n\r\n: comment\n\ndata: [DONE]\n\ndata: {\"a\":3}\n\n"));
      c.close();
    },
  });
  const got = [];
  await readSSE(body, (o) => { got.push(o.a); });
  assert.deepEqual(got, [1, 2]);
});

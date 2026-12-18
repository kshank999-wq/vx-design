import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { GatewayClient } from "../src/remote.ts";

test("a call sent on as a batch is asked about until done, and its purpose goes straight to a batch next time", async () => {
  const seen: { path: string; body: any }[] = [];
  let polls = 0;
  const server = createServer(async (req, res) => {
    let raw = ""; for await (const c of req) raw += c;
    const body = JSON.parse(raw || "{}");
    seen.push({ path: req.url!, body });
    if (req.url === "/v1/ai") {
      res.setHeader("content-type", "application/x-ndjson");
      res.end(`{"text":"{\\"n"}\n${JSON.stringify({ result: { pending: { batch: "msgbatch_9", constrained: true } } })}\n`);
    } else if (req.url === "/v1/ai/poll") {
      polls++;
      if (polls === 1) { res.statusCode = 503; res.end("{}"); return; }
      res.end(JSON.stringify(polls < 3 ? { result: { pending: body.pending } }
        : { result: { output: { n: 1 }, assistantMessage: null, usage: { model: "m", inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, batch: true }, spend: "ok" } }));
    } else { res.statusCode = 404; res.end("{}"); }
  });
  await new Promise<void>((r) => server.listen(0, r));
  const port = (server.address() as { port: number }).port;
  try {
    const g = new GatewayClient(`http://127.0.0.1:${port}`, "vxd_x");
    g.pollMs = 5;
    const texts: string[] = [];
    const req = { execution_id: "e1", request: { purpose: "circuit_design", system: "long prompt", messages: [{ role: "user", content: "x" }], schema: { type: "object" } } };
    const r = await g.ai(req, (t) => texts.push(t));
    assert.deepEqual(r.output, { n: 1 });
    assert.equal(polls, 3, "a busy reply is asked again");
    const poll = seen.find((s) => s.path === "/v1/ai/poll")!.body;
    assert.deepEqual(poll.pending, { batch: "msgbatch_9", constrained: true });
    assert.equal(poll.request.system, undefined, "the prompt is not sent again");
    assert.ok(texts.some((t) => /batch/.test(t)));
    assert.ok(g.longPurposes.has("circuit_design"));
  } finally { server.close(); }
});

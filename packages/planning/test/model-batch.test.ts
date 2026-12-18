import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { ClaudeModel, DeadlineError, usageCost } from "../src/index.ts";

const Out = z.object({ nets: z.array(z.string()) });
const usage = { input_tokens: 1000, output_tokens: 2000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };

test("a call stopped by its signal throws a DeadlineError with an estimated cost and what it asked with", async () => {
  const stop = new AbortController();
  const client = { beta: { messages: { stream: (_p: unknown, opts?: { signal?: AbortSignal }) => {
    const handlers: Record<string, (d: string) => void> = {};
    return {
      on(ev: string, f: (d: string) => void) { handlers[ev] = f; },
      currentMessage: { usage: { input_tokens: 500, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } },
      finalMessage: () => new Promise((_r, rej) => {
        handlers.text?.("x".repeat(400));
        opts?.signal?.addEventListener("abort", () => rej(new Error("Request was aborted.")));
      }),
    };
  } } } };
  const p = new ClaudeModel({ client: client as never, effort: "xhigh", maxTokens: 64000 })
    .generate({ purpose: "circuit_design", system: "S", messages: [{ role: "user", content: "x" }], schema: Out, signal: stop.signal });
  setTimeout(() => stop.abort(), 10);
  await assert.rejects(p, (e: unknown) => {
    assert.ok(e instanceof DeadlineError);
    assert.deepEqual(e.attempt, { maxTokens: 64000, effort: "xhigh", constrained: true });
    assert.equal(e.usage?.inputTokens, 500);
    assert.ok((e.usage?.outputTokens ?? 0) >= 100 && e.usage?.estimated);
    return true;
  });
});

test("a batch is sent with the same request and its reply is read, checked and billed at half price", async () => {
  const sent: any[] = [];
  let status = "in_progress";
  const client = { beta: { messages: { batches: {
    create: async (b: any) => { sent.push(b); return { id: "msgbatch_1" }; },
    retrieve: async () => ({ processing_status: status }),
    results: async () => (async function* () {
      yield { custom_id: "other", result: { type: "succeeded", message: {} } };
      yield { custom_id: "exec-1", result: { type: "succeeded", message: { model: "claude-opus-5-5", usage, stop_reason: "end_turn",
        content: [{ type: "thinking", thinking: "" }, { type: "text", text: '{"nets":["VBUS","GND"]}' }] } } };
    })(),
  } } } };
  const m = new ClaudeModel({ client: client as never, effort: "high", maxTokens: 64000 });
  const req = { purpose: "circuit_design", system: "S", messages: [{ role: "user" as const, content: "x" }], schema: Out };
  assert.equal(await m.submitBatch(req, "exec-1", { maxTokens: 128000, effort: "medium", constrained: true }), "msgbatch_1");
  const params = sent[0].requests[0].params;
  assert.equal(sent[0].requests[0].custom_id, "exec-1");
  assert.equal(params.max_tokens, 128000);
  assert.equal(params.output_config.effort, "medium");
  assert.equal(params.output_config.format.type, "json_schema");
  assert.equal(typeof params.output_config.format.parse, "undefined");
  assert.equal(await m.batchResult(req, "msgbatch_1", "exec-1", true), null, "not done yet");
  status = "ended";
  const r = await m.batchResult(req, "msgbatch_1", "exec-1", true);
  assert.deepEqual(r?.output, { nets: ["VBUS", "GND"] });
  assert.equal(r?.usage.batch, true);
  assert.equal(usageCost(r!.usage), usageCost({ ...r!.usage, batch: false }) / 2);
});

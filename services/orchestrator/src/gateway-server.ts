#!/usr/bin/env node
/**
 * The gateway as a plain Node server, for local testing (in production it runs as the website's /api/gateway routes
 * on Vercel):
 *
 *   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... ANTHROPIC_API_KEY=... node services/orchestrator/src/gateway-server.ts
 *
 * Environment: PORT (default 8080); VX_LLM=offline for the offline stand-in (tests).
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { OfflineModel } from "@vx/planning";
import { Gateway, gatewayHandler } from "./gateway.ts";

/** Serves a web (Request → Response) handler from Node's http server, streaming the reply as it is written. */
export function nodeHandler(handle: (req: Request) => Promise<Response>) {
  return async (req: IncomingMessage, res: ServerResponse) => {
    try {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
      const hasBody = req.method !== "GET" && req.method !== "HEAD";
      const r = await handle(new Request(`http://${req.headers.host ?? "localhost"}${req.url ?? "/"}`,
        { method: req.method, headers, body: hasBody ? Buffer.concat(chunks) : undefined }));
      res.writeHead(r.status, Object.fromEntries(r.headers));
      if (r.body) for await (const c of r.body as unknown as AsyncIterable<Uint8Array>) res.write(c);
      res.end();
    } catch (e) {
      if (!res.headersSent) res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: (e as Error).message }));
    }
  };
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) { console.error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required"); process.exit(2); }
  if (process.env.VX_LLM !== "offline" && !process.env.ANTHROPIC_API_KEY) { console.error("ANTHROPIC_API_KEY is required (or VX_LLM=offline)"); process.exit(2); }
  const g = new Gateway(url, key, process.env.VX_LLM === "offline" ? () => new OfflineModel() : undefined);
  const port = Number(process.env.PORT ?? 8080);
  const server = createServer(nodeHandler(gatewayHandler(g)));
  server.requestTimeout = 0;      // AI calls stream for many minutes
  server.headersTimeout = 60_000;
  server.listen(port, () => console.log(`VX Design gateway listening on :${port}`));
}

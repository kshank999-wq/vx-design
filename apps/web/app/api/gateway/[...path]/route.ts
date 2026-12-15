import { gatewayHandler } from "@vx/orchestrator/gateway";
import { getGateway } from "@/lib/gateway";

// The desktop app's service (see lib/gateway.ts). AI steps stream for as long as the plan allows.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 800;

async function handle(req: Request): Promise<Response> {
  const g = getGateway();
  if (!g) return Response.json({ error: "the service for the desktop app is not set up yet" }, { status: 503 });
  return gatewayHandler(g, "/api/gateway")(req);
}

export { handle as GET, handle as POST, handle as PUT };

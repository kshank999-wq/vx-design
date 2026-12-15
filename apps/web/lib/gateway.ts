import "server-only";
import { Gateway } from "@vx/orchestrator/gateway";

/**
 * The service the desktop app talks to, running inside this website. It holds the service key and the AI key
 * (Vercel environment variables) and lets each connected computer reach only its owner's projects.
 */
let one: Gateway | null = null;
export function getGateway(): Gateway | null {
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return (one ??= new Gateway(url, key));
}

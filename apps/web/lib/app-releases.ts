import "server-only";
import { headers } from "next/headers";
import { latestRelease as newest } from "@vx/orchestrator/gateway";
import { getGateway } from "@/lib/gateway";

export interface AppRelease { version: string; url: string; file_name: string; sha256: string; size_bytes: number; signed: boolean;
  published_at: string; notes: string | null }

/**
 * Where installed apps reach the service. Normally this website's own /api/gateway; VX_GATEWAY_URL overrides it.
 * Null while the service is not set up (no service key on the server).
 */
export async function gatewayUrl(): Promise<string | null> {
  const set = process.env.VX_GATEWAY_URL?.replace(/\/$/, "");
  if (set) return set;
  if (!getGateway()) return null;
  const site = process.env.VX_SITE_URL?.replace(/\/$/, "");
  if (site) return `${site}/api/gateway`;
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  if (!host) return null;
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");
  return `${proto}://${host}/api/gateway`;
}

/** The newest published desktop app release (null if none, or the service is not set up). */
export async function latestRelease(platform = "windows"): Promise<AppRelease | null> {
  const g = getGateway();
  if (!g) return null;
  try { return await newest(g, platform); } catch { return null; }
}

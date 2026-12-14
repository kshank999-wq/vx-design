import "server-only";

export interface AppRelease { version: string; url: string; file_name: string; sha256: string; size_bytes: number; signed: boolean;
  published_at: string; notes: string | null }

/** Where installed apps reach the service (the gateway). Not a secret. */
export const gatewayUrl = () => process.env.VX_GATEWAY_URL?.replace(/\/$/, "") ?? null;

/** The newest published desktop app release, from the gateway (which keeps the release list). */
export async function latestRelease(platform = "windows"): Promise<AppRelease | null> {
  const g = gatewayUrl();
  if (!g) return null;
  try {
    const r = await fetch(`${g}/v1/releases/latest?platform=${platform}`, { next: { revalidate: 120 }, signal: AbortSignal.timeout(8000) });
    return r.ok ? ((await r.json()) as AppRelease) : null;
  } catch { return null; }
}

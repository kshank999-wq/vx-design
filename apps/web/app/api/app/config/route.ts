import { NextResponse } from "next/server";
import { gatewayUrl } from "@/lib/app-releases";

/** GET /api/app/config — what the desktop app needs to reach the service. The app knows only this website's address. */
export async function GET() {
  const gateway = await gatewayUrl();
  if (!gateway) return NextResponse.json({ error: "the service for the desktop app is not set up yet" }, { status: 503 });
  return NextResponse.json({ gateway_url: gateway, connect_url: "/connect", download_url: "/download" },
    { headers: { "cache-control": "public, max-age=300" } });
}

import { NextResponse } from "next/server";
import { latestRelease } from "@/lib/app-releases";

/**
 * GET /api/app/latest — the newest desktop app release. Public: the download page and the app's update check use it.
 * The app installs an update only if its SHA-256 matches and it is signed by the same publisher as the app itself.
 */
export async function GET() {
  const r = await latestRelease("windows");
  if (!r) return NextResponse.json({ error: "no release published yet" }, { status: 404 });
  return NextResponse.json(r, { headers: { "cache-control": "public, max-age=120" } });
}

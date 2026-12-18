import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

/** Downloads a file from the VX Design parts library (signed in; only while the file is in the library). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  if (!claims?.claims) return NextResponse.json({ error: "Sign in to download from the parts library." }, { status: 401 });
  const { data } = await supabase.rpc("library_file", { p_id: id });
  const f = (data as { storage_path: string; filename: string }[] | null)?.[0];
  if (!f) return NextResponse.json({ error: "That file is not in the parts library." }, { status: 404 });
  const { data: signed, error } = await supabase.storage.from("project-files").createSignedUrl(f.storage_path, 300, { download: f.filename });
  if (error || !signed) return NextResponse.json({ error: error?.message ?? "The file could not be read." }, { status: 500 });
  return NextResponse.redirect(signed.signedUrl);
}

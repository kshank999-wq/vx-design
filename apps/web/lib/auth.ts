import "server-only";
import { redirect } from "next/navigation";
import { createClient } from "./supabase/server";

/** A same-site path to return to after signing in (never another site). */
export function safeNext(v: unknown): string | null {
  return typeof v === "string" && v.startsWith("/") && !v.startsWith("//") && !v.includes("\\") && v.length < 300 ? v : null;
}

/** The signed-in user, or off to sign in (and back to `next` afterwards). */
export async function requireUser(next?: string) {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const sub = data?.claims?.sub;
  if (!sub) redirect(safeNext(next) ? `/login?next=${encodeURIComponent(next!)}` : "/login");
  return { supabase, userId: sub as string, email: (data!.claims.email as string | undefined) ?? "" };
}

/** Redirects back to `path` with an error banner message. */
export function fail(path: string, error: unknown): never {
  const message = error instanceof Error ? error.message : typeof error === "object" && error && "message" in error
    ? String((error as { message: unknown }).message) : String(error);
  redirect(`${path}${path.includes("?") ? "&" : "?"}error=${encodeURIComponent(message.slice(0, 400))}`);
}

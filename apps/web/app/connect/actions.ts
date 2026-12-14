"use server";
import { redirect } from "next/navigation";
import { fail, requireUser } from "@/lib/auth";

/** Allow (or turn down) the computer showing this code: it then works on this account's projects only. */
export async function decideConnect(form: FormData) {
  const code = String(form.get("code") ?? "").slice(0, 20);
  const approve = form.get("decision") === "approve";
  const name = String(form.get("name") ?? "").trim().slice(0, 80) || null;
  const { supabase } = await requireUser(`/connect?code=${encodeURIComponent(code)}`);
  const { data, error } = await supabase.rpc("computer_connect_decide", { p_user_code: code, p_approve: approve, p_device_name: name });
  if (error) fail(`/connect?code=${encodeURIComponent(code)}`, error);
  const who = (data as { device_name?: string } | null)?.device_name ?? "The computer";
  redirect(`/account/computers?notice=${encodeURIComponent(approve
    ? `${who} is connected. It shows below within a few seconds, once the app picks up the connection; from then on it picks up steps from your projects.`
    : `${who} was not connected.`)}`);
}

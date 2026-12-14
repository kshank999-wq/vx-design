"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { fail, requireUser } from "@/lib/auth";

/** Disconnect a computer: its app stops at once, and any step it was doing goes back to the queue. */
export async function disconnectComputer(form: FormData) {
  const id = String(form.get("device_id") ?? "");
  const { supabase } = await requireUser("/account/computers");
  const { error } = await supabase.rpc("computer_disconnect", { p_device_id: id });
  if (error) fail("/account/computers", error);
  revalidatePath("/account/computers");
  redirect(`/account/computers?notice=${encodeURIComponent("Disconnected. Any step it was working on goes back to the queue.")}`);
}

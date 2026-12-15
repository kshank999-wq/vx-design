"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { fail, requireUser } from "@/lib/auth";

/** Only paths inside this project are accepted as the page to come back to. */
const back = (projectId: string, from: string) => (from.startsWith(`/projects/${projectId}`) ? from.split("?")[0]! : `/projects/${projectId}/plan`);

/** Cancel the plan being written (waiting for a worker, or with one). Asking again is then possible. */
export async function cancelPlanRequest(projectId: string, requestId: string, from: string) {
  const path = back(projectId, from);
  const { supabase } = await requireUser();
  const { error } = await supabase.rpc("cancel_plan_request", { p_id: requestId });
  if (error) fail(path, error);
  revalidatePath(`/projects/${projectId}`, "layout");
  redirect(`${path}?notice=${encodeURIComponent("Canceled. Nothing from it is kept; you can ask for the plan again.")}`);
}

/** Stop everything on the project: the plan being written and every run. Finished work is kept. */
export async function stopEverything(projectId: string, from: string) {
  const path = back(projectId, from);
  const { supabase } = await requireUser();
  const { data, error } = await supabase.rpc("stop_project_work", { p_project: projectId });
  if (error) fail(path, error);
  const n = data as { plan_requests: number; runs: number };
  const what = [n.plan_requests ? `${n.plan_requests} plan being written` : "", n.runs ? `${n.runs} run${n.runs === 1 ? "" : "s"}` : ""].filter(Boolean).join(" and ");
  revalidatePath(`/projects/${projectId}`, "layout");
  redirect(`${path}?notice=${encodeURIComponent(what
    ? `Stopped ${what}. Finished work is kept. To start again: "Start it again" on the run, or ask for the plan again on the plan page.`
    : "Nothing was running.")}`);
}

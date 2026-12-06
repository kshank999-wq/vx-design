"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { fail, requireUser } from "@/lib/auth";
import { askAndPost } from "@/lib/chat";
import { QREF } from "@/lib/question-ref";
import { z } from "zod";
import { ClaudeModel, MeteredModel } from "@vx/planning";
import { projectCostSink, projectSpendGuard } from "@/lib/model";

/** Answers a question raised by finished work: one of its choices, a written answer, the recommendation, or set aside. */
export async function answerQuestion(projectId: string, questionId: string, form: FormData) {
  const path = `/projects/${projectId}/questions`;
  const { supabase } = await requireUser();
  const choice = String(form.get("answer") ?? "");
  const custom = String(form.get("custom") ?? "").trim();
  const dismiss = choice === "__dismiss";
  if (choice === "__custom" && !custom) fail(path, "Write your answer first, or pick one of the choices.");
  // Text typed in the box wins (Enter in the box submits with the first button, which may be a choice).
  const answer: string | null = choice === "__recommended" || dismiss ? null : custom || choice || null;
  const { error } = await supabase.rpc("answer_question", { p_question: questionId, p_answer: answer, p_dismiss: dismiss });
  if (error) fail(path, error);
  revalidatePath(path);
  revalidatePath(`/projects/${projectId}/workspace`);
  redirect(`${path}?notice=${encodeURIComponent(dismiss ? "Question set aside." : "Saved: the next steps will follow your answer.")}`);
}

/** Takes VX Design's recommendation for every open question at once. */
export async function acceptAllRecommendations(projectId: string) {
  const path = `/projects/${projectId}/questions`;
  const { supabase } = await requireUser();
  const { data: open } = await supabase.from("project_questions").select("id").eq("project_id", projectId).eq("status", "open");
  let n = 0;
  for (const q of open ?? []) {
    const { error } = await supabase.rpc("answer_question", { p_question: q.id, p_answer: null, p_dismiss: false });
    if (error) fail(path, error);
    n++;
  }
  revalidatePath(path);
  revalidatePath(`/projects/${projectId}/workspace`);
  redirect(`${path}?notice=${encodeURIComponent(`${n} recommendation(s) accepted. You can change any answer below.`)}`);
}

/**
 * "I have a question about this": asks the design assistant about one open question before answering it. The
 * assistant gets the question, why it matters, the choices and the recommendation, and is asked to explain in plain
 * words; the exchange is kept in the project chat and shown under the question.
 */
export async function askAboutQuestion(projectId: string, questionId: string, form: FormData) {
  const path = `/projects/${projectId}/questions`;
  const { supabase, userId } = await requireUser();
  const ask = String(form.get("ask") ?? "").trim();
  if (ask.length < 2) fail(path, "Type what you would like to know first.");
  const { data: q } = await supabase.from("project_questions").select("id, question, why, recommendation, options").eq("id", questionId).eq("project_id", projectId).maybeSingle();
  if (!q) fail(path, "That question was not found.");
  const choices = ((q.options as string[] | null) ?? []).map((o) => `- ${o}`).join("\n");
  const message = `${QREF(questionId)} About the question "${q.question}"` +
    (q.why ? ` (why it matters: ${q.why})` : "") + `. VX Design recommends: ${q.recommendation}.` +
    (choices ? `\nThe choices are:\n${choices}` : "") +
    `\n\nMy question: ${ask}\n\nPlease explain in plain, everyday words what this means for the project, what each choice would lead to (cost, time, risk), and why the recommendation is suggested.`;
  const err = await askAndPost(supabase, userId, projectId, message.slice(0, 4000));
  if (err) fail(path, err);
  revalidatePath(path);
  redirect(`${path}?notice=${encodeURIComponent("Answered below the question.")}#q-${questionId}`);
}

const Effects = z.object({ effects: z.array(z.string().describe("One plain sentence: what happens if the owner picks this choice, and roughly the effect on cost or time")) });

/**
 * "Explain the choices": for a question raised before choices came with their effects, the design agent writes one
 * plain sentence per choice (what happens if you pick it, cost and time). Stored on the question, so it is asked once.
 */
export async function explainChoices(projectId: string, questionId: string) {
  const path = `/projects/${projectId}/questions`;
  const { supabase } = await requireUser();
  const [{ data: q }, { data: project }] = await Promise.all([
    supabase.from("project_questions").select("id, question, why, recommendation, options, status").eq("id", questionId).eq("project_id", projectId).maybeSingle(),
    supabase.from("projects").select("name, description").eq("id", projectId).maybeSingle(),
  ]);
  if (!q) fail(path, "That question was not found.");
  const options = (q.options as string[] | null) ?? [];
  if (!options.length) fail(path, "This question has no choices to explain; ask about it instead.");
  let effects: string[];
  if (process.env.VX_LLM === "offline" || !process.env.ANTHROPIC_API_KEY) {
    effects = options.map((o, i) => i === 0 ? "This is what VX Design recommends, so the work already follows it: nothing changes."
      : `The steps after your answer follow "${o}" instead of the recommendation; earlier finished work stays as it is.`);
  } else {
    try {
      const model = new MeteredModel(new ClaudeModel({ effort: "low", maxTokens: 1500, model: process.env.VX_ASSISTANT_MODEL }), projectCostSink(projectId), projectSpendGuard(projectId));
      const { output } = await model.generate({
        purpose: "question_choices",
        system: "You explain a product decision to its owner, who is usually not an engineer. For each choice, in the given order, write one short plain sentence: what happens to the product if they pick it, and roughly how it affects cost or time (say 'about the same' when it does not). No jargon, no prices you cannot know.",
        messages: [{ role: "user", content: `Product: ${project?.name ?? ""}. ${project?.description ?? ""}\n\nQuestion: ${q.question}\nWhy it matters: ${q.why ?? ""}\nRecommended: ${q.recommendation}\nChoices:\n${options.map((o, i) => `${i + 1}. ${o}`).join("\n")}` }],
        schema: Effects,
      });
      effects = output.effects.slice(0, options.length);
    } catch (e) {
      fail(path, `The design agent could not explain the choices right now (${(e as Error).message}). Try "I have a question about this" instead.`);
    }
  }
  const { error } = await supabase.rpc("set_question_option_effects", { p_question: questionId, p_effects: effects.map((e) => e.slice(0, 400)) });
  if (error) fail(path, error);
  revalidatePath(path);
  redirect(`${path}?notice=${encodeURIComponent("Each choice now says what it leads to.")}#q-${questionId}`);
}

import { ProjectNav, type NavGroup } from "@/components/ProjectNav";
import { proposalStates } from "@/lib/plan-proposals";
import { LiveRunStrip } from "@/components/LiveRunStrip";
import { requireUser } from "@/lib/auth";
import { ChatDock } from "@/components/ChatDock";
import { sendMessage } from "./workspace/actions";
import { getLocale } from "@/lib/i18n";
import { navWords } from "@/lib/nav-words";

/** Every project page gets the project menu (staff only: clients work in the workspace). */
export default async function ProjectLayout({ children, params }: { children: React.ReactNode; params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  const { supabase, userId } = await requireUser();
  const [{ data: project }, { data: me }, { data: msgs }] = await Promise.all([
    supabase.from("projects").select("name").eq("id", projectId).maybeSingle(),
    supabase.from("project_members").select("role").eq("project_id", projectId).eq("user_id", userId).maybeSingle(),
    supabase.from("project_messages").select("id, author_kind, body, data, created_at").eq("project_id", projectId).order("id", { ascending: false }).limit(8),
  ]);
  const proposals = await proposalStates(supabase, projectId, msgs ?? []);
  if (!project || !me || me.role === "client") return <>{children}</>;
  const b = `/projects/${projectId}`;
  const locale = await getLocale();
  const { groups: G, items: I } = navWords(locale);
  const staff = me.role !== "viewer";
  const groups: NavGroup[] = [
    { label: G.define, items: [{ href: `${b}/setup`, label: I.setup }, { href: `${b}/risks`, label: I.risks }, { href: `${b}/wizard`, label: I.wizard },
      { href: `${b}/concepts`, label: I.concepts }, { href: `${b}/trades`, label: I.trades }, { href: `${b}/build-vs-buy`, label: I.buy }, { href: `${b}/stages`, label: I.stages }] },
    { label: G.design, items: [{ href: `${b}/mechanical`, label: I.mechanical }, { href: `${b}/models`, label: I.models },
      ...(staff ? [{ href: `${b}/flux`, label: I.flux }, { href: `${b}/optimize`, label: I.optimize }] : [])] },
    { label: G.make, items: [...(staff ? [{ href: `${b}/manufacturing`, label: I.manufacturing }, { href: `${b}/assembly`, label: I.assembly },
      { href: `${b}/dfm`, label: I.dfm }, { href: `${b}/rfqs`, label: I.rfqs }] : []),
      { href: `${b}/releases`, label: I.releases }, { href: `${b}/production`, label: I.production }, { href: `${b}/inspection`, label: I.inspection }] },
    { label: G.prove, items: [{ href: `${b}/validation`, label: I.validation }, { href: `${b}/compliance`, label: I.compliance }, { href: `${b}/lifecycle`, label: I.lifecycle }] },
  ];
  return <><ProjectNav base={b} name={project.name} groups={groups} locale={locale} /><LiveRunStrip projectId={projectId} />{children}
    <ChatDock locale={locale} projectId={projectId} messages={msgs ?? []} action={sendMessage.bind(null, projectId, null)} proposals={proposals} canDraft={me.role === "owner" || me.role === "engineer"} /></>;
}

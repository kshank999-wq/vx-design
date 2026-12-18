import type { Metadata } from "next";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { Suspense } from "react";
import { ScrollKeeper } from "@/components/ScrollKeeper";
import { ThemeToggle } from "@/components/ThemeToggle";
import { ReadAloud } from "@/components/ReadAloud";
import { TopNav } from "@/components/TopNav";
import { signOut } from "./login/actions";
import "./globals.css";
import { LanguagePicker } from "@/components/LanguagePicker";
import { chrome } from "@/lib/chrome";
import { getLocale } from "@/lib/i18n";
import { LocaleProvider } from "@/components/LocaleProvider";
import { LOCALES } from "@/lib/locale";
import { cookies, headers } from "next/headers";
import { ChatDock } from "@/components/ChatDock";
import { proposalStates } from "@/lib/plan-proposals";
import { sendMessage } from "./projects/[projectId]/workspace/actions";

export const metadata: Metadata = {
  title: "VX Design",
  description: "Spec-driven electronics and hardware engineering platform",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const email = data?.claims?.email as string | undefined;
  // Owners/engineers see the supplier directory; anyone with RFQs addressed to their confirmed email sees the portal.
  const [{ data: directory }, { data: invites }, { data: admin }] = email
    ? await Promise.all([supabase.rpc("is_directory_user"), supabase.rpc("supplier_rfqs").select("recipient_id").limit(1), supabase.rpc("is_platform_admin")])
    : [{ data: false }, { data: [] }, { data: false }];
  const locale = await getLocale();
  const t = chrome(locale);
  const links = [
    ...(email ? [{ href: "/projects", label: t.projects }, { href: "/knowledge", label: t.knowledge }, { href: "/library", label: t.partsLibrary }] : []),
    ...(directory ? [{ href: "/suppliers", label: t.suppliers }] : []),
    ...((invites as unknown[] | null)?.length ? [{ href: "/supplier", label: t.supplierPortal }] : []),
    ...(email ? [{ href: "/account", label: t.account }] : []),
    ...(email ? [{ href: "/help", label: t.help }] : []),
    { href: "/download", label: t.download },
    ...(admin ? [{ href: "/admin/earnings", label: t.admin }] : []),
  ];
  // The design agent's chat, on the left of every screen: the project being viewed, else the last one opened.
  const path = (await headers()).get("x-vx-path") ?? "";
  const inPath = /^\/projects\/([0-9a-f-]{36})(\/|$)/.exec(path)?.[1];
  const chatProjectId = email ? inPath ?? (await cookies()).get("vx-last-project")?.value ?? null : null;
  const chat = chatProjectId ? await (async () => {
    const [{ data: project }, { data: me }, { data: msgs }] = await Promise.all([
      supabase.from("projects").select("id, name").eq("id", chatProjectId).maybeSingle(),
      supabase.from("project_members").select("role").eq("project_id", chatProjectId).eq("user_id", data!.claims!.sub as string).maybeSingle(),
      supabase.from("project_messages").select("id, author_kind, body, data, created_at").eq("project_id", chatProjectId).order("id", { ascending: false }).limit(30),
    ]);
    if (!project || !me) return null;
    return { project, role: me.role as string, msgs: msgs ?? [], proposals: await proposalStates(supabase, chatProjectId, msgs ?? []) };
  })().catch(() => null) : null;
  const initials = (email ?? "").split("@")[0]!.split(/[._-]+/).filter(Boolean).slice(0, 2).map((x) => x[0]!.toUpperCase()).join("") || "?";
  return (
    <html lang={LOCALES[locale].tag} suppressHydrationWarning>
      <head>
        {/* Apply a saved light/dark choice before the page paints. */}
        <script dangerouslySetInnerHTML={{ __html: "try{var t=localStorage.getItem('vx-theme');if(t)document.documentElement.dataset.theme=t}catch(e){}" }} />
      </head>
      <body>
        <LocaleProvider locale={locale}>
        <header className="topbar">
          <Link href="/projects" className="brand" aria-label={t.home}><img src="/logo.png" alt="VX Design" width={291} height={96} /></Link>
          <TopNav links={links} label={t.main} />
          <div className="top-actions">
            <ReadAloud />
            <LanguagePicker locale={locale} label={t.language} />
            <ThemeToggle />
            {email && <>
              <span className="top-sep" />
              <span className="avatar" title={email}>{initials}</span>
              <span className="muted small top-email">{email}</span>
              <form action={signOut}><button className="btn btn-link" type="submit">{t.signOut}</button></form>
            </>}
          </div>
        </header>
        {chat ? (
          <div className="app-shell">
            <ChatDock locale={locale} projectId={chat.project.id} projectName={chat.project.name} messages={chat.msgs}
              action={sendMessage.bind(null, chat.project.id, null)} proposals={chat.proposals} canDraft={chat.role === "owner" || chat.role === "engineer"} />
            <div className="app-main">{children}</div>
          </div>
        ) : children}
        <Suspense fallback={null}><ScrollKeeper /></Suspense>
        </LocaleProvider>
      </body>
    </html>
  );
}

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
    ...(email ? [{ href: "/projects", label: t.projects }, { href: "/knowledge", label: t.knowledge }] : []),
    ...(directory ? [{ href: "/suppliers", label: t.suppliers }] : []),
    ...((invites as unknown[] | null)?.length ? [{ href: "/supplier", label: t.supplierPortal }] : []),
    ...(email ? [{ href: "/account", label: t.account }] : []),
    ...(email ? [{ href: "/help", label: t.help }] : []),
    ...(admin ? [{ href: "/admin/earnings", label: t.admin }] : []),
  ];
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
        {children}
        <Suspense fallback={null}><ScrollKeeper /></Suspense>
        </LocaleProvider>
      </body>
    </html>
  );
}

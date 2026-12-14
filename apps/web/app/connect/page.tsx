import Link from "next/link";
import { Banner } from "@/components/Banner";
import { SubmitButton } from "@/components/SubmitButton";
import { requireUser } from "@/lib/auth";
import { decideConnect } from "./actions";

export const metadata = { title: "Connect a computer" };

type Info = { device_name: string; os: string | null; app_version: string | null; status: string; expires_at: string };

/** Opened by the VX Design app (its Connect button). Signed-out visitors sign in and come back here. */
export default async function ConnectPage({ searchParams }: { searchParams: Promise<{ code?: string; error?: string }> }) {
  const { code: raw, error } = await searchParams;
  const code = typeof raw === "string" ? raw.slice(0, 20) : "";
  const { supabase } = await requireUser(`/connect?code=${encodeURIComponent(code)}`);
  const { data, error: e } = code ? await supabase.rpc("computer_connect_info", { p_user_code: code }) : { data: null, error: null };
  const info = data as Info | null;

  return (
    <main className="narrow">
      <h1>Connect a computer</h1>
      <Banner error={error} />
      {!code || e || !info ? (
        <p className="card" data-testid="connect-expired">This code has expired or was already used. In the VX Design app on your computer,
          click <strong>Connect</strong> again.</p>
      ) : info.status !== "pending" ? (
        <p className="card" data-testid="connect-done">{info.device_name} has already been {info.status === "denied" ? "turned down" : "connected"}.
          See <Link href="/account/computers">your computers</Link>.</p>
      ) : (
        <form action={decideConnect} className="card stack" data-testid="connect-form">
          <input type="hidden" name="code" value={code} />
          <p>The VX Design app on <strong>{info.device_name}</strong>{info.os ? <> ({info.os})</> : null} wants to work on your projects.</p>
          <p className="small muted">Check that the app shows the code <strong data-testid="connect-code">{code}</strong>. Once connected, it picks up
            design steps from projects you created, using its own copy of KiCad for circuit and board work. It sees nothing of anyone
            else&apos;s projects, and it holds no AI key: AI work is done by VX Design and billed to your account at cost, as it is now.
            You can disconnect it at any time.</p>
          <label>Name for this computer<input name="name" defaultValue={info.device_name} maxLength={80} /></label>
          <div className="row">
            <SubmitButton name="decision" value="approve" pendingText="Connecting…" data-testid="connect-approve">Connect</SubmitButton>
            <SubmitButton name="decision" value="deny" variant="secondary" pendingText="Working…">Don&apos;t connect</SubmitButton>
          </div>
        </form>
      )}
    </main>
  );
}

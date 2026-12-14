import Link from "next/link";
import { Banner } from "@/components/Banner";
import { SubmitButton } from "@/components/SubmitButton";
import { requireUser } from "@/lib/auth";
import { disconnectComputer } from "./actions";

export const metadata = { title: "Your computers" };

interface Device { id: string; name: string; os: string | null; app_version: string | null; capabilities: Record<string, unknown> | null;
  created_at: string; last_seen_at: string | null; revoked_at: string | null }

const when = (t: string | null) => (t ? new Date(t).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "never");
const online = (t: string | null) => !!t && Date.now() - new Date(t).getTime() < 2 * 60_000;

/** The computers connected to this account (the VX Design app), and a way to disconnect each. */
export default async function ComputersPage({ searchParams }: { searchParams: Promise<{ error?: string; notice?: string }> }) {
  const { error, notice } = await searchParams;
  const { supabase } = await requireUser("/account/computers");
  const { data } = await supabase.from("worker_devices").select("id, name, os, app_version, capabilities, created_at, last_seen_at, revoked_at")
    .order("created_at", { ascending: false });
  const devices = (data ?? []) as Device[];
  const active = devices.filter((d) => !d.revoked_at), gone = devices.filter((d) => d.revoked_at);

  return (
    <main>
      <p className="crumbs"><Link href="/account">Account</Link> /</p>
      <h1>Your computers</h1>
      <Banner error={error} notice={notice} />
      <p>The VX Design app runs design steps on your own Windows computer. Each
        computer works only on projects you created. <Link href="/download">Download the app</Link>, open it and click <strong>Connect</strong>.</p>
      <section className="card" data-testid="computers">
        <h2>Connected</h2>
        {!active.length && <p className="muted">No computers yet.</p>}
        {active.length > 0 && (
          <table className="small"><thead><tr><th>Name</th><th>Status</th><th>App</th><th>Can do</th><th>Connected</th><th /></tr></thead>
            <tbody>{active.map((d) => (
              <tr key={d.id} data-testid="computer-row">
                <td>{d.name}{d.os ? <span className="muted"> · {d.os}</span> : null}</td>
                <td>{online(d.last_seen_at) ? <strong>Online</strong> : <span className="muted">Last seen {when(d.last_seen_at)}</span>}</td>
                <td>{d.app_version ?? "—"}</td>
                <td>{kicadText(d.capabilities as { kicad?: string | null; kicad_found?: string | null } | null)}</td>
                <td>{when(d.created_at)}</td>
                <td><form action={disconnectComputer}><input type="hidden" name="device_id" value={d.id} />
                  <SubmitButton variant="danger" pendingText="Disconnecting…">Disconnect</SubmitButton></form></td>
              </tr>))}</tbody></table>
        )}
      </section>
      {gone.length > 0 && (
        <details className="card"><summary>Disconnected ({gone.length})</summary>
          <ul className="small">{gone.map((d) => <li key={d.id}>{d.name}: disconnected {when(d.revoked_at)}</li>)}</ul></details>
      )}
    </main>
  );
}

function kicadText(c: { kicad?: string | null; kicad_found?: string | null } | null): string {
  if (c?.kicad) return `All steps (KiCad ${c.kicad})`;
  if (c?.kicad_found) return `All but circuit and board steps (KiCad ${c.kicad_found} installed)`;
  return "All but circuit and board steps";
}

import Link from "next/link";
import { latestRelease } from "@/lib/app-releases";

export const metadata = { title: "Download the VX Design app" };
export const revalidate = 120;

const mb = (n: number) => `${(n / 1024 / 1024).toFixed(0)} MB`;

/** The desktop app: runs design steps on a subscriber's own Windows computer. Public page. */
export default async function DownloadPage() {
  const r = await latestRelease("windows");
  return (
    <main className="narrow">
      <h1>The VX Design app</h1>
      <p>Runs your projects&apos; design steps on your own Windows computer: architecture, power, mechanical, documentation and the rest. It
        sits in the system tray, starts with Windows, and updates itself.</p>
      {r ? (
        <section className="card stack" data-testid="download">
          <p><a className="btn btn-primary" href={r.url} data-testid="download-link">Download for Windows</a></p>
          <p className="small muted">Version {r.version} · {mb(r.size_bytes)} · {r.signed ? "signed by the publisher" : "unsigned test build"} ·
            released {new Date(r.published_at).toLocaleDateString(undefined, { dateStyle: "medium" })}</p>
          <p className="small muted">SHA-256 <code style={{ wordBreak: "break-all" }}>{r.sha256}</code></p>
          {r.notes && <p className="small">{r.notes}</p>}
        </section>
      ) : (
        <p className="card muted" data-testid="download-none">The first release is on its way. Check back soon.</p>
      )}
      <section className="card">
        <h2>Getting started</h2>
        <ol>
          <li>Run the installer (Windows 10 or 11, 64-bit). No administrator rights needed.</li>
          <li>The app looks for KiCad (version 9 or later) and offers to install it if it is missing. For now, circuit and board steps still run on VX Design&apos;s own KiCad computers; your computer takes every other step.</li>
          <li>Click <strong>Connect</strong>. Your browser opens this site: check the code matches and click Connect.</li>
          <li>That&apos;s it. While the app runs, it picks up steps from your projects. Manage it under <Link href="/account/computers">your computers</Link>.</li>
        </ol>
        <p className="small muted">The app holds no AI key and sees only your own projects. AI work is done by VX Design and billed to your
          account at cost, as it is when our computers do the work.</p>
      </section>
    </main>
  );
}

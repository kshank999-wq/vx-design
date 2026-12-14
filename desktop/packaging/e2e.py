"""End-to-end test of the VX Design app as a subscriber gets it, against a stand-in for vx-design.com and its service.

    python packaging/e2e.py -- python -m vxdesign                (from source, any platform; needs build/runtime)
    python packaging/e2e.py -- "C:\\...\\VXDesign.exe"             (the built or installed app)
    python packaging/e2e.py --update-installer Setup.exe -- "%LOCALAPPDATA%\\Programs\\VX Design\\VXDesign.exe"

1. Connect: the app starts with no connection, asks for one, and the stand-in approves it as if the subscriber clicked
   Connect in the browser. The connection is saved; KiCad's presence is reported with the request.
2. Work: the bundled worker starts with only the device token (no database or AI key in its environment), says who it
   is, checks in with the app's version, and polls the queue.
3. Pause and resume: pausing stops the worker; resuming starts it again.
4. One copy: starting the app again doesn't start a second one; --quit stops the running one (and its worker).
5. Disconnected: when the service stops accepting the computer, the worker stops, and the app forgets the connection
   and says so.
6. (--update-installer, Windows) Update: the stand-in publishes a newer version; the app downloads it, checks it, runs
   the installer silently, and the installer starts the app again, still connected.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "tests"))
sys.path.insert(0, str(HERE.parent))

from fakegateway import FakeGateway  # noqa: E402


def wait_for(what: str, fn, timeout: float = 120.0, every: float = 0.5):
    deadline = time.time() + timeout
    while time.time() < deadline:
        got = fn()
        if got:
            return got
        time.sleep(every)
    raise AssertionError(f"timed out waiting for {what}")


def status(home: Path):
    """Ask the running app for its status over its local command port."""
    from vxdesign import core

    reply = core.Instance(core.Paths(home)).send("status", timeout=5)
    return (reply or {}).get("data")


def command(home: Path, cmd: str):
    from vxdesign import core

    return core.Instance(core.Paths(home)).send(cmd, timeout=5)


def tail(home: Path) -> str:
    out = []
    for name in ("vx-design.log", "worker.log"):
        log = home / "logs" / name
        out.append(f"--- {name}\n" + (log.read_text(encoding="utf-8", errors="replace")[-4000:] if log.exists() else "(none)"))
    return "\n".join(out)


class Run:
    def __init__(self, cmd: list[str], base: Path, site: str):
        self.cmd, self.home = cmd, base / "app-home"
        self.env = {k: v for k, v in os.environ.items() if not k.startswith(("SUPABASE", "ANTHROPIC", "VX_GATEWAY"))}
        self.env.update(VX_APP_HOME=str(self.home), VX_SITE=site, VX_UPDATE_DELAY="3", WORKER_POLL_MS="1000")
        # Keys that must never reach the worker even if they are in the app's own environment.
        self.env.update(SUPABASE_SERVICE_ROLE_KEY="must-not-reach-the-worker", ANTHROPIC_API_KEY="must-not-reach-the-worker")

    def start(self, *args: str) -> subprocess.Popen:
        return subprocess.Popen(self.cmd + list(args), env=self.env)

    def call(self, *args: str, timeout: float = 60) -> int:
        return subprocess.run(self.cmd + list(args), env=self.env, timeout=timeout).returncode


def worker_env_clean(home: Path) -> None:
    """The worker's log must show it started in device mode, and it must not have been handed any key."""
    log = (home / "logs" / "worker.log").read_text(encoding="utf-8", errors="replace")
    assert 'connected as "Test computer"' in log, log[-2000:]
    assert "must-not-reach-the-worker" not in log


def basic(cmd: list[str]) -> None:
    api = FakeGateway(approve_after=2)
    with tempfile.TemporaryDirectory() as tmp:
        base = Path(tmp)
        run = Run(cmd, base, api.url)
        proc = run.start("--headless", "--connect")
        try:
            print("1. connect")
            wait_for("the connect request", lambda: api.requests)
            req = api.requests[0]
            assert req["device_name"] and req["app_version"] and "kicad_found" in req["capabilities"], req
            cfg = wait_for("the saved connection", lambda: (run.home / "computer.json").exists() and json.loads(
                (run.home / "computer.json").read_text()))
            assert cfg["token"] == api.device_token and cfg["gateway"] == api.url, cfg

            print("2. work")
            first = wait_for("the worker's check-in", lambda: api.checkins(), timeout=120)[0]
            worker_id, disciplines, tools = first["args"]
            assert worker_id == f"device:{api.device_id}", worker_id
            assert "engineering" not in disciplines and "architecture" in disciplines, disciplines
            assert tools.get("app") == req["app_version"], tools
            wait_for("queue polls", lambda: sum(c["method"] == "claimFair" for c in api.calls) >= 2)
            worker_env_clean(run.home)
            s = wait_for("a ready status", lambda: (lambda x: x if x and x["worker"]["running"] else None)(status(run.home)))
            assert s["connected"] and s["device_name"] == "Test computer", s

            print("3. pause and resume")
            command(run.home, "pause")
            wait_for("the worker to stop", lambda: not (status(run.home) or {"worker": {"running": True}})["worker"]["running"])
            n = len(api.calls)
            time.sleep(3)
            assert len(api.calls) == n, "a paused app must not poll the queue"
            command(run.home, "resume")
            wait_for("the worker to start again", lambda: len(api.calls) > n, timeout=60)

            print("4. one copy")
            assert run.call("--background", timeout=30) == 0
            assert proc.poll() is None, "the first copy must keep running"
            assert run.call("--quit", timeout=90) == 0
            assert proc.wait(60) == 0
            n = len(api.calls)
            time.sleep(3)
            assert len(api.calls) == n, "quitting must stop the worker too"

            print("5. disconnected")
            proc = run.start("--headless")
            wait_for("the restarted worker", lambda: len(api.calls) > n + 2, timeout=120)
            api.revoked = True
            s = wait_for("the disconnected status", lambda: (lambda x: x if x and x.get("revoked") else None)(
                status(run.home)), timeout=90)
            assert not s["connected"] and not (run.home / "computer.json").exists(), s
            assert run.call("--quit", timeout=90) == 0
            assert proc.wait(60) == 0
        except BaseException:
            print(tail(run.home))
            raise
        finally:
            if proc.poll() is None:
                proc.kill()
            api.close()
    print("basic: ok")


def update(cmd: list[str], installer: Path) -> None:
    """The installed app updates itself to a 'newer' release (the same installer, published as version 99.0.0)."""
    data = installer.read_bytes()
    api = FakeGateway()
    api.files["setup.exe"] = data
    api.release = {"version": "99.0.0", "url": api.url + "/files/setup.exe", "file_name": installer.name,
                   "sha256": hashlib.sha256(data).hexdigest(), "size_bytes": len(data), "signed": False,
                   "published_at": "2026-12-14T00:00:00Z", "notes": None}
    with tempfile.TemporaryDirectory() as tmp:
        base = Path(tmp)
        run = Run(cmd, base, api.url)
        run.home.mkdir(parents=True)
        (run.home / "computer.json").write_text(json.dumps({"gateway": api.url, "token": api.device_token,
                                                            "device_id": api.device_id, "device_name": "Test computer"}))
        proc = run.start("--headless")
        try:
            first = wait_for("the app to start", lambda: (run.home / "instance.json").exists() and json.loads(
                (run.home / "instance.json").read_text())["pid"])
            print("6. update: waiting for the app to install the new version and restart")
            assert proc.wait(300) == 0, "the app should quit to let the installer run"
            api.release = None  # the restarted app is still this version: don't offer it the same update again
            log = run.home / "logs" / "update-install.log"
            wait_for("the installer to finish", lambda: log.exists() and "Installation process succeeded" in
                     log.read_text(encoding="utf-8", errors="replace"), timeout=300, every=2)
            second = wait_for("the app to start again", lambda: (run.home / "instance.json").exists() and (
                json.loads((run.home / "instance.json").read_text())["pid"] != first) and status(run.home), timeout=120)
            assert second["connected"], second
            assert run.call("--quit", timeout=90) == 0
        except BaseException:
            print(tail(run.home))
            log = run.home / "logs" / "update-install.log"
            if log.exists():
                print(log.read_text(encoding="utf-8", errors="replace")[-4000:])
            raise
        finally:
            if proc.poll() is None:
                proc.kill()
            api.close()
    print("update: ok")


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--update-installer", type=Path)
    p.add_argument("cmd", nargs=argparse.REMAINDER)
    args = p.parse_args()
    cmd = [c for c in args.cmd if c != "--"]
    if not cmd:
        p.error("give the command that starts the app after --")
    if args.update_installer:
        update(cmd, args.update_installer)
    else:
        basic(cmd)


if __name__ == "__main__":
    main()

"""Everything the VX Design app does apart from drawing: settings, the log file, one copy at a time, connecting this
computer, running the worker, finding KiCad, and updating itself.

The design work is done by the bundled worker (runtime\\node.exe running runtime\\worker.mjs), started here as a child
process with only this computer's own token: it holds no database key and no AI key. VX Design's service (the gateway)
answers it only for projects of the account that connected this computer, makes the AI calls and records their cost.

Nothing here imports tkinter or pystray, so it runs (and is tested) anywhere. Paths default to
%LOCALAPPDATA%\\VX Design on Windows; VX_APP_HOME overrides that (tests).
"""
from __future__ import annotations

import hashlib
import json
import logging
import os
import platform
import re
import secrets
import shutil
import socket
import socketserver
import subprocess
import sys
import threading
import time
import traceback
import urllib.error
import urllib.parse
import urllib.request
from collections import deque
from logging.handlers import RotatingFileHandler
from pathlib import Path

from . import VERSION
from .engpack import EngineeringPack

APP_NAME = "VX Design"
EXE_NAME = "VXDesign.exe"
MUTEX_NAME = "VXDesignDesktopApp"  # the installer waits for this to go away before replacing files
DEFAULT_SITE = "https://vx-design.com"
UPDATE_FIRST_CHECK = 90.0  # seconds after start
UPDATE_INTERVAL = 3600.0
RUN_KEY = r"Software\Microsoft\Windows\CurrentVersion\Run"
KICAD_DOWNLOAD = "https://www.kicad.org/download/windows/"
FROZEN = bool(getattr(sys, "frozen", False))  # the installed app, not from source

_log = logging.getLogger("vxdesign")


def log(msg: str) -> None:
    _log.info(msg)
    if not FROZEN and sys.stdout:
        try:
            print(f"[{time.strftime('%H:%M:%S')}] {msg}", flush=True)
        except (OSError, ValueError):
            pass


def app_home() -> Path:
    env = os.environ.get("VX_APP_HOME")
    if env:
        return Path(env)
    if os.name == "nt":
        return Path(os.environ.get("LOCALAPPDATA") or Path.home() / "AppData" / "Local") / APP_NAME
    return Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local" / "share") / APP_NAME


class Paths:
    def __init__(self, home: Path | None = None):
        self.home = Path(home or app_home())
        self.config = self.home / "computer.json"  # this computer's connection (its token)
        self.settings = self.home / "settings.json"
        self.logs = self.home / "logs"
        self.log_file = self.logs / "vx-design.log"
        self.worker_log = self.logs / "worker.log"
        self.updates = self.home / "updates"
        self.work = self.home / "work"  # the worker's scratch files
        self.instance = self.home / "instance.json"
        self.lock = self.home / "instance.lock"

    def ensure(self) -> "Paths":
        for d in (self.home, self.logs, self.updates, self.work):
            d.mkdir(parents=True, exist_ok=True)
        return self


# --------------------------------------------------------------------------------------------------
# Settings
# --------------------------------------------------------------------------------------------------
DEFAULTS: dict = {"site": DEFAULT_SITE, "paused": False, "auto_update": True, "tray_tip_shown": False,
                  "kicad_offer_dismissed": False}


class Settings:
    def __init__(self, path: Path):
        self.path = path
        self._lock = threading.Lock()
        self._data = dict(DEFAULTS)
        try:
            for k, v in json.loads(path.read_text(encoding="utf-8")).items():
                if k in DEFAULTS and isinstance(v, type(DEFAULTS[k])):
                    self._data[k] = v
        except (OSError, ValueError):
            pass

    def get(self, key: str):
        with self._lock:
            return self._data[key]

    def set(self, **values) -> None:
        with self._lock:
            for k, v in values.items():
                if k not in DEFAULTS:
                    raise KeyError(k)
                self._data[k] = v
            self.path.parent.mkdir(parents=True, exist_ok=True)
            tmp = self.path.with_suffix(".tmp")
            tmp.write_text(json.dumps(self._data, indent=2), encoding="utf-8")
            tmp.replace(self.path)

    @property
    def site(self) -> str:
        return (os.environ.get("VX_SITE") or self.get("site") or DEFAULT_SITE).rstrip("/")


# --------------------------------------------------------------------------------------------------
# Log file
# --------------------------------------------------------------------------------------------------
def setup_logging(paths: Paths) -> logging.Logger:
    """Everything goes to logs\\vx-design.log (2 MB, five old files kept); the worker's own output to worker.log."""
    if _log.handlers:
        return _log
    _log.setLevel(logging.INFO)
    _log.propagate = False
    handler = RotatingFileHandler(paths.log_file, maxBytes=2_000_000, backupCount=5, encoding="utf-8", delay=True)
    handler.setFormatter(logging.Formatter("%(asctime)s %(message)s", "%Y-%m-%d %H:%M:%S"))
    _log.addHandler(handler)

    def excepthook(kind, value, tb):
        _log.error("unexpected error:\n%s", "".join(traceback.format_exception(kind, value, tb)))

    sys.excepthook = excepthook
    threading.excepthook = lambda a: excepthook(a.exc_type, a.exc_value, a.exc_traceback)
    return _log


# --------------------------------------------------------------------------------------------------
# One copy at a time
# --------------------------------------------------------------------------------------------------
class Instance:
    """The first copy holds a lock file and listens on 127.0.0.1 for commands from later copies: opening the app again
    brings the running window forward ('show'), and the installer and updater ask it to 'quit'. The port and a random
    token sit in instance.json, which only this Windows user can read."""

    def __init__(self, paths: Paths):
        self.paths = paths
        self._lockf = None
        self._mutex = None
        self._server: socketserver.TCPServer | None = None
        self.token = secrets.token_hex(16)

    def acquire(self) -> bool:
        self.paths.home.mkdir(parents=True, exist_ok=True)
        f = open(self.paths.lock, "a+b")
        try:
            if os.name == "nt":
                import msvcrt

                f.seek(0)
                msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl

                fcntl.flock(f.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            f.close()
            return False
        self._lockf = f
        if os.name == "nt":
            import ctypes

            self._mutex = ctypes.windll.kernel32.CreateMutexW(None, False, MUTEX_NAME)
        return True

    def listen(self, handle) -> None:
        token = self.token

        class Handler(socketserver.StreamRequestHandler):
            def handle(self):
                try:
                    msg = json.loads(self.rfile.readline(4096) or b"{}")
                    if not secrets.compare_digest(str(msg.get("token", "")), token):
                        return
                    answer = handle(str(msg.get("cmd", "")))
                    self.wfile.write(json.dumps({"ok": True, "data": answer}).encode() + b"\n")
                except Exception as e:  # a bad request never takes the app down
                    log(f"instance command failed: {e!r}")

        socketserver.TCPServer.allow_reuse_address = False
        self._server = socketserver.ThreadingTCPServer(("127.0.0.1", 0), Handler)
        self._server.daemon_threads = True
        threading.Thread(target=self._server.serve_forever, daemon=True, name="instance").start()
        info = {"port": self._server.server_address[1], "token": token, "pid": os.getpid()}
        tmp = self.paths.instance.with_suffix(".tmp")
        tmp.write_text(json.dumps(info), encoding="utf-8")
        tmp.replace(self.paths.instance)

    def send(self, cmd: str, timeout: float = 5.0):
        try:
            info = json.loads(self.paths.instance.read_text(encoding="utf-8"))
            with socket.create_connection(("127.0.0.1", int(info["port"])), timeout=timeout) as s:
                s.sendall(json.dumps({"token": info["token"], "cmd": cmd}).encode() + b"\n")
                data = b""
                while not data.endswith(b"\n"):
                    chunk = s.recv(65536)
                    if not chunk:
                        break
                    data += chunk
            return json.loads(data or b"null")
        except (OSError, ValueError, KeyError):
            return None

    def running_elsewhere(self) -> bool:
        probe = Instance(self.paths)
        if probe.acquire():
            probe.release()
            return False
        return True

    def release(self) -> None:
        if self._server:
            self._server.shutdown()
            self._server.server_close()
            self._server = None
            try:
                self.paths.instance.unlink()
            except OSError:
                pass
        if self._lockf:
            self._lockf.close()
            self._lockf = None
        if self._mutex:
            import ctypes

            ctypes.windll.kernel32.CloseHandle(self._mutex)
            self._mutex = None


# --------------------------------------------------------------------------------------------------
# Start at sign-in (Windows)
# --------------------------------------------------------------------------------------------------
def launch_command() -> str:
    return f'"{sys.executable}" --background'


def autostart_enabled() -> bool | None:
    if os.name != "nt":
        return None
    import winreg

    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, RUN_KEY) as k:
            winreg.QueryValueEx(k, APP_NAME)
            return True
    except OSError:
        return False


def set_autostart(on: bool) -> None:
    if os.name != "nt":
        return
    import winreg

    with winreg.CreateKey(winreg.HKEY_CURRENT_USER, RUN_KEY) as k:
        if on:
            winreg.SetValueEx(k, APP_NAME, 0, winreg.REG_SZ, launch_command())
        else:
            try:
                winreg.DeleteValue(k, APP_NAME)
            except FileNotFoundError:
                pass


# --------------------------------------------------------------------------------------------------
# Talking to vx-design.com and the service
# --------------------------------------------------------------------------------------------------
class ApiError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(f"{status}: {message}")
        self.status, self.message = status, message


def http_json(method: str, url: str, body: dict | None = None, token: str | None = None, timeout: float = 30):
    headers = {"User-Agent": f"VXDesign/{VERSION}", "Accept": "application/json"}
    data = None
    if body is not None:
        data = json.dumps(body).encode()
        headers["Content-Type"] = "application/json"
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            raw = r.read()
            return json.loads(raw) if raw else None
    except urllib.error.HTTPError as e:
        try:
            msg = json.loads(e.read()).get("error") or e.reason
        except (ValueError, AttributeError):
            msg = e.reason
        raise ApiError(e.code, str(msg)) from None


def service_url(site: str) -> str:
    """The service's address, as vx-design.com publishes it (VX_GATEWAY overrides it, for tests)."""
    if os.environ.get("VX_GATEWAY"):
        return os.environ["VX_GATEWAY"].rstrip("/")
    cfg = http_json("GET", f"{site}/api/app/config", timeout=20) or {}
    url = str(cfg.get("gateway_url") or "")
    if not url.startswith("https://") and not url.startswith("http://127.0.0.1") and not url.startswith("http://localhost"):
        raise ApiError(503, "vx-design.com did not give the service's address")
    return url.rstrip("/")


class ConnectFailed(Exception):
    def __init__(self, reason: str, message: str):
        super().__init__(message)
        self.reason = reason


def device_name() -> str:
    return (platform.node() or "Windows computer").strip()[:80] or "Windows computer"


def os_name() -> str:
    if os.name == "nt":
        rel = platform.release()
        try:  # Windows 11 still reports release 10; its build number tells them apart
            if rel == "10" and int(platform.version().split(".")[-1]) >= 22000:
                rel = "11"
        except ValueError:
            pass
        return f"Windows {rel}"
    return f"{platform.system()} {platform.release()}"


def connect_device(site: str, on_link, stop: threading.Event, capabilities: dict) -> dict:
    """Ask the service for a connection request, hand its link to on_link(url, code) (the app opens it in the browser),
    and wait while the subscriber, signed in to vx-design.com, clicks Connect. Returns the connection to save."""
    gateway = service_url(site)
    req = http_json("POST", f"{gateway}/v1/connect/start", {"device_name": device_name(), "os": os_name(),
                                                            "app_version": VERSION, "capabilities": capabilities})
    url = f"{site}/connect?code={urllib.parse.quote(req['user_code'])}"
    on_link(url, req["user_code"])
    deadline = time.time() + 15 * 60
    interval = max(2.0, float(req.get("interval") or 3))
    while not stop.wait(interval):
        if time.time() > deadline:
            raise ConnectFailed("expired", "The request expired. Click Connect to try again.")
        try:
            res = http_json("POST", f"{gateway}/v1/connect/poll", {"device_code": req["device_code"]})
        except (OSError, ApiError) as e:
            log(f"waiting for the browser: {e}")
            continue
        status = (res or {}).get("status")
        if status == "approved":
            log(f"connected as \"{res['device_name']}\"")
            return {"gateway": gateway, "device_id": res["device_id"], "device_name": res["device_name"],
                    "token": res["device_token"]}
        if status == "denied":
            raise ConnectFailed("denied", "The connection was turned down in the browser.")
        if status == "expired":
            raise ConnectFailed("expired", "The request expired. Click Connect to try again.")
    raise ConnectFailed("cancelled", "Connecting was cancelled.")


# --------------------------------------------------------------------------------------------------
# KiCad
# --------------------------------------------------------------------------------------------------
KICAD_MIN = (9, 0)


def kicad_candidates() -> list[Path]:
    """Where KiCad's command-line tool is, newest version first (the standard installer's folders, then PATH)."""
    out: list[Path] = []
    if os.environ.get("VX_KICAD_CLI"):
        out.append(Path(os.environ["VX_KICAD_CLI"]))
    if os.name == "nt":
        for base in {os.environ.get("ProgramFiles", r"C:\Program Files"), os.environ.get("LOCALAPPDATA", "") + r"\Programs"}:
            root = Path(base) / "KiCad"
            if root.is_dir():
                vers = sorted((p for p in root.iterdir() if p.is_dir() and re.match(r"^\d+\.\d+$", p.name)),
                              key=lambda p: tuple(int(x) for x in p.name.split(".")), reverse=True)
                out += [v / "bin" / "kicad-cli.exe" for v in vers]
    found = shutil.which("kicad-cli")
    if found:
        out.append(Path(found))
    return out


def find_kicad() -> dict | None:
    """{'version': '10.0.1', 'cli': path} for the newest KiCad (9 or later) on this computer, or None."""
    for cli in kicad_candidates():
        if not cli.exists():
            continue
        try:
            out = subprocess.run([str(cli), "version"], capture_output=True, text=True, timeout=60,
                                 creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)).stdout.strip()
        except (OSError, subprocess.SubprocessError):
            continue
        m = re.search(r"(\d+)\.(\d+)(?:\.(\d+))?", out)
        if m and (int(m.group(1)), int(m.group(2))) >= KICAD_MIN:
            return {"version": m.group(0), "cli": str(cli)}
    return None


def install_kicad() -> str:
    """Start KiCad's installer. With winget (Windows 10 and 11 have it), KiCad's own signed installer runs and asks
    Windows for permission; otherwise kicad.org's download page opens. Returns what happened, for the window."""
    winget = shutil.which("winget") if os.name == "nt" else None
    if winget:
        subprocess.Popen([winget, "install", "--id", "KiCad.KiCad", "-e", "--source", "winget",
                          "--accept-package-agreements", "--accept-source-agreements"],
                         creationflags=getattr(subprocess, "CREATE_NEW_CONSOLE", 0))
        return "winget"
    import webbrowser

    webbrowser.open(KICAD_DOWNLOAD)
    return "browser"


# --------------------------------------------------------------------------------------------------
# The worker (runtime\node.exe runtime\worker.mjs)
# --------------------------------------------------------------------------------------------------
def runtime_dir() -> Path:
    """The bundled worker: next to VXDesign.exe when installed; desktop\\build\\runtime from source."""
    if os.environ.get("VX_RUNTIME"):
        return Path(os.environ["VX_RUNTIME"])
    if FROZEN:
        return Path(sys.executable).resolve().parent / "runtime"
    return Path(__file__).resolve().parents[1] / "build" / "runtime"


def worker_command() -> list[str]:
    rt = runtime_dir()
    node = rt / ("node.exe" if os.name == "nt" else "node")
    if not node.exists():
        node = Path(shutil.which("node") or "node")
    return [str(node), str(rt / "worker.mjs")]


STEP_START = re.compile(r"\] (\w{8}) starting attempt (\d+) of (\S+)")
STEP_DONE = re.compile(r"\] (\w{8}) finished: (.+)$")
STEP_NOTE = re.compile(r"\] (\w{8}) step (\w+): started")


class Worker:
    """Runs the bundled worker as a child process and follows what it says: which step it is on, and what it finished.
    Stopping writes "stop" on its input: the step in hand goes back to the queue (to resume here or elsewhere)."""

    def __init__(self, paths: Paths):
        self.paths = paths
        self.proc: subprocess.Popen | None = None
        self.current: dict | None = None
        self.recent: deque = deque(maxlen=8)
        self.message = ""
        self.kicad_line = ""
        self.exit_code: int | None = None
        self._lock = threading.Lock()

    @property
    def running(self) -> bool:
        return bool(self.proc and self.proc.poll() is None)

    def start(self, cfg: dict, kicad: dict | None, engineering: dict | None = None) -> None:
        if self.running:
            return
        env = {k: v for k, v in os.environ.items() if not k.startswith(("SUPABASE", "ANTHROPIC", "VX_LLM"))}
        env.update(VX_GATEWAY_URL=cfg["gateway"], VX_DEVICE_TOKEN=cfg["token"], VX_STDIN_CONTROL="1",
                   VX_APP_VERSION=VERSION, TMPDIR=str(self.paths.work), TEMP=str(self.paths.work),
                   TMP=str(self.paths.work), NODE_NO_WARNINGS="1")
        # Circuit, board and manufacturing steps run here once the engineering pack is set up beside KiCad 10
        # (engpack.py); until then they go to other workers and this computer takes every other step.
        if engineering:
            env.update(engineering)
        else:
            env["VX_ENGINEERING"] = os.environ.get("VX_ENGINEERING", "off")
        if kicad:
            env["VX_KICAD_FOUND"] = kicad["version"]
        flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        self.exit_code, self.message, self.current = None, "", None
        self.proc = subprocess.Popen(worker_command(), env=env, cwd=str(self.paths.work), stdin=subprocess.PIPE,
                                     stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8",
                                     errors="replace", bufsize=1, creationflags=flags)
        threading.Thread(target=self._read, args=(self.proc,), daemon=True, name="worker-output").start()
        log("worker started")

    def _read(self, proc: subprocess.Popen) -> None:
        out = RotatingFileHandler(self.paths.worker_log, maxBytes=5_000_000, backupCount=3, encoding="utf-8")
        out.setFormatter(logging.Formatter("%(asctime)s %(message)s", "%Y-%m-%d %H:%M:%S"))
        for line in proc.stdout:  # type: ignore[union-attr]
            line = line.rstrip()
            if not line:
                continue
            out.emit(logging.LogRecord("worker", logging.INFO, "", 0, line, None, None))
            self._follow(line)
        out.close()
        code = proc.wait()
        with self._lock:
            self.exit_code, self.current = code, None
        log(f"worker stopped (exit code {code})")

    def _follow(self, line: str) -> None:
        with self._lock:
            if m := STEP_START.search(line):
                self.current = {"id": m.group(1), "task": m.group(3), "attempt": int(m.group(2)), "since": time.time(),
                                "step": ""}
            elif (m := STEP_NOTE.search(line)) and self.current and self.current["id"] == m.group(1):
                self.current["step"] = m.group(2)
            elif m := STEP_DONE.search(line):
                task = self.current["task"] if self.current and self.current["id"] == m.group(1) else m.group(1)
                self.recent.appendleft({"task": task, "result": m.group(2), "at": time.time()})
                self.current = None
            elif "connected as" in line or "KiCad" in line and "connected" in line:
                self.kicad_line = line
            elif line.startswith("not connected"):
                self.message = line

    def stop(self, wait: float = 20.0) -> None:
        p = self.proc
        if not p or p.poll() is not None:
            return
        try:
            p.stdin.write("stop\n")  # type: ignore[union-attr]
            p.stdin.flush()  # type: ignore[union-attr]
        except (OSError, ValueError):
            pass
        try:
            p.wait(wait)
        except subprocess.TimeoutExpired:
            log("the worker did not stop in time; ending it")
            p.kill()
            p.wait(10)

    def snapshot(self) -> dict:
        with self._lock:
            return {"running": self.running, "current": dict(self.current) if self.current else None,
                    "recent": list(self.recent), "exit_code": self.exit_code}


# --------------------------------------------------------------------------------------------------
# Updates
# --------------------------------------------------------------------------------------------------
class UpdateError(Exception):
    pass


def parse_version(v: str) -> tuple:
    try:
        return tuple(int(x) for x in str(v).split("."))
    except ValueError:
        return (0,)


def authenticode(path: Path) -> dict:
    """Windows' own check of a file's digital signature: {'status': 'Valid'|..., 'subject': signer}."""
    script = ("$s = Get-AuthenticodeSignature -LiteralPath $env:VX_FILE; "
              "@{status = [string]$s.Status; subject = [string]$s.SignerCertificate.Subject} | ConvertTo-Json")
    out = subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script],
                         env={**os.environ, "VX_FILE": str(path)}, capture_output=True, text=True, timeout=120,
                         creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    try:
        data = json.loads(out.stdout)
        return {"status": data.get("status") or "", "subject": data.get("subject") or ""}
    except ValueError:
        return {"status": "Unknown", "subject": ""}


def common_name(subject: str) -> str:
    for part in subject.split(","):
        k, _, v = part.strip().partition("=")
        if k.upper() == "CN":
            return v.strip().strip('"')
    return ""


def signer_trusted(own: dict, theirs: dict, also_trusted=()) -> bool:
    """An update must carry a valid signature from this app's own publisher, or from one this build also trusts."""
    if theirs.get("status") != "Valid" or not theirs.get("subject"):
        return False
    if theirs["subject"] == own.get("subject"):
        return True
    name = common_name(theirs["subject"])
    return bool(name) and name in set(also_trusted)


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


class Updater:
    """Finds a newer release on vx-design.com, downloads it, checks it, and runs its installer silently. A download is
    used only if its size and SHA-256 match what was published and, when this copy is signed, it carries a valid
    signature from the same publisher (Windows checks it), so a tampered or look-alike file is never run."""

    def __init__(self, paths: Paths, site):
        self.paths = paths
        self.site = site  # callable: the website's address
        self._lock = threading.Lock()
        self.state = {"status": "idle", "message": "", "available": None, "checked_at": None}
        self._own: dict | None = None

    def public(self) -> dict:
        with self._lock:
            return dict(self.state)

    def _set(self, **kw) -> None:
        with self._lock:
            self.state.update(kw)

    @staticmethod
    def can_install() -> bool:
        return FROZEN and os.name == "nt"

    def check(self) -> dict | None:
        self._set(status="checking", message="")
        try:
            rel = http_json("GET", f"{self.site()}/api/app/latest") or {}
        except ApiError as e:
            if e.status == 404:
                self._set(status="current", message="", available=None, checked_at=time.time())
                return None
            self._set(status="failed", message=f"Update check failed ({e.status})", checked_at=time.time())
            return None
        except (OSError, ValueError) as e:
            self._set(status="failed", message=f"Update check failed: {e}", checked_at=time.time())
            return None
        if parse_version(rel.get("version", "")) > parse_version(VERSION):
            self._set(status="available", message=f"Version {rel['version']} is available", available=rel,
                      checked_at=time.time())
            return rel
        self._set(status="current", message="", available=None, checked_at=time.time())
        return None

    def _url_allowed(self, url: str) -> bool:
        u = urllib.parse.urlparse(url)
        if u.scheme == "https":
            return True
        site = urllib.parse.urlparse(self.site())  # plain http only for a local test server
        return u.scheme == "http" and site.scheme == "http" and u.hostname in ("127.0.0.1", "localhost")

    def download(self, rel: dict) -> Path:
        url, size, want = rel.get("url", ""), int(rel.get("size_bytes") or 0), str(rel.get("sha256", "")).lower()
        if not self._url_allowed(url) or size <= 0 or len(want) != 64:
            raise UpdateError("The release information is incomplete")
        self.paths.updates.mkdir(parents=True, exist_ok=True)
        dest = self.paths.updates / f"VX-Design-Setup-{rel['version']}.exe"
        for old in self.paths.updates.iterdir():
            if old != dest:
                try:
                    old.unlink()
                except OSError:
                    pass
        if dest.exists() and dest.stat().st_size == size and sha256_file(dest) == want:
            return dest
        self._set(status="downloading", message=f"Downloading version {rel['version']}")
        part = dest.with_suffix(".part")
        h, got = hashlib.sha256(), 0
        req = urllib.request.Request(url, headers={"User-Agent": f"VXDesign/{VERSION}"})
        with urllib.request.urlopen(req, timeout=60) as resp, open(part, "wb") as out:
            while True:
                chunk = resp.read(1 << 20)
                if not chunk:
                    break
                got += len(chunk)
                if got > size:
                    break
                h.update(chunk)
                out.write(chunk)
        if got != size or h.hexdigest() != want:
            part.unlink(missing_ok=True)
            raise UpdateError("The download did not match the published file; it was deleted")
        part.replace(dest)
        return dest

    def verify_signature(self, path: Path) -> None:
        if os.name != "nt":
            return
        if self._own is None:
            self._own = authenticode(Path(sys.executable)) if FROZEN else {"status": "NotSigned"}
        if self._own.get("status") != "Valid":
            return  # an unsigned (development) build can only check the SHA-256
        from . import build_info

        if not signer_trusted(self._own, authenticode(path), getattr(build_info, "ALSO_TRUSTED", ())):
            path.unlink(missing_ok=True)
            raise UpdateError("The update is not signed by VX Design, so it was not installed")

    def install(self, path: Path) -> None:
        """Start the installer on its own; the app quits right after so its files can be replaced. The installer
        starts the new version when it has finished."""
        flags = (subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP) if os.name == "nt" else 0
        self._set(status="installing", message="Installing the update")
        subprocess.Popen([str(path), "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART", "/RELAUNCH",
                          f"/LOG={self.paths.logs / 'update-install.log'}"], creationflags=flags, close_fds=True,
                         cwd=str(self.paths.updates))


# --------------------------------------------------------------------------------------------------
# The app's brain
# --------------------------------------------------------------------------------------------------
class Controller:
    """Connects this computer, keeps the worker running (restarting it after a crash), finds KiCad, and keeps the
    update check going. The window (or the headless runner) calls these methods and redraws from snapshot()."""

    def __init__(self, paths: Paths, settings: Settings, on_change=None, on_quit=None):
        self.paths = paths
        self.settings = settings
        self.on_change = on_change or (lambda: None)
        self.on_quit = on_quit or (lambda: None)
        self._lock = threading.RLock()
        self._connect: dict | None = None
        self.revoked = False
        self.worker = Worker(paths)
        self.kicad: dict | None = None
        self.kicad_checked = False
        self.kicad_changed = False
        self.pack = EngineeringPack(paths.home, runtime_dir())
        self.hold = threading.Event()  # an update is waiting: hand back the work and stop
        self.quitting = threading.Event()
        self.updater = Updater(paths, lambda: self.settings.site)
        self._started = False
        self.problem = ""

    # ---- state -----------------------------------------------------------------------------------
    def config(self) -> dict | None:
        try:
            cfg = json.loads(self.paths.config.read_text(encoding="utf-8"))
            return cfg if cfg.get("token") and cfg.get("gateway") else None
        except (OSError, ValueError):
            return None

    def _save_config(self, cfg: dict) -> None:
        self.paths.home.mkdir(parents=True, exist_ok=True)
        tmp = self.paths.config.with_suffix(".tmp")
        tmp.write_text(json.dumps(cfg, indent=2), encoding="utf-8")
        if os.name != "nt":
            os.chmod(tmp, 0o600)
        tmp.replace(self.paths.config)

    def snapshot(self) -> dict:
        cfg = self.config() or {}
        with self._lock:
            connect = {k: v for k, v in self._connect.items() if k != "stop"} if self._connect else None
        return {"version": VERSION, "site": self.settings.site, "connected": bool(cfg),
                "device_name": cfg.get("device_name"), "revoked": self.revoked, "connect": connect,
                "worker": self.worker.snapshot(), "problem": self.problem,
                "kicad": self.kicad, "kicad_checked": self.kicad_checked, "engineering": self.pack.status(self.kicad),
                "paused": bool(self.settings.get("paused")), "holding_for_update": self.hold.is_set(),
                "auto_update": bool(self.settings.get("auto_update")), "update": self.updater.public()}

    # ---- running ---------------------------------------------------------------------------------
    def start(self, updates: bool = True) -> None:
        if self._started:
            return
        self._started = True
        threading.Thread(target=self._supervise, daemon=True, name="supervise").start()
        threading.Thread(target=self.check_kicad, daemon=True, name="kicad").start()
        if updates:
            threading.Thread(target=self._update_loop, daemon=True, name="updates").start()

    def check_kicad(self) -> dict | None:
        before = (self.kicad or {}).get("version")
        self.kicad = find_kicad()
        self.kicad_checked = True
        log(f"KiCad {self.kicad['version']} found" if self.kicad else "KiCad not found")
        self._ensure_pack()
        if (self.kicad or {}).get("version") != before and self.worker.running:
            # The running worker told vx-design.com what it saw when it started; restart it (between steps) so the
            # site learns about the KiCad that was just installed or removed.
            self.kicad_changed = True
        self.on_change()
        return self.kicad

    def _ensure_pack(self) -> None:
        """Sets up the circuit and board tools beside KiCad (in the background) when they are not ready yet."""
        kicad = self.kicad
        if not kicad or self.pack.ready_for(kicad) or self.pack.status(kicad)["state"] in ("unsupported", "installing"):
            return

        def run() -> None:
            log("setting up the circuit and board tools beside KiCad")
            ok = self.pack.install(kicad, lambda m: (log(m), self.on_change()))
            if ok and self.worker.running:
                self.kicad_changed = True  # restart between steps so the worker takes circuit and board steps
            self.on_change()

        threading.Thread(target=run, daemon=True, name="engineering-pack").start()

    def setup_engineering_again(self) -> None:
        """The window's "Try again" after a failed setup."""
        self.pack.state = "missing"
        self._ensure_pack()

    def _engineering_env(self) -> dict | None:
        return self.pack.env(self.kicad) if self.kicad and self.pack.ready_for(self.kicad) else None

    def _supervise(self) -> None:
        """Keep the worker running while connected and not paused; restart it after a crash (waiting longer each time)."""
        backoff, began = 5.0, time.time()
        while not self.quitting.is_set():
            cfg = self.config()
            want = bool(cfg) and not self.settings.get("paused") and not self.hold.is_set()
            if want and not self.worker.running and not self.kicad_checked and time.time() - began < 90:
                pass  # the KiCad check is still running: start once it is done, so the site hears what it found
            elif want and not self.worker.running:
                code = self.worker.exit_code
                if code == 3:  # the service no longer accepts this computer
                    log("vx-design.com no longer accepts this computer (it was disconnected)")
                    self._forget()
                    self.revoked = True
                    self.worker.exit_code = None
                    self.on_change()
                    continue
                if code not in (None, 0):
                    self.problem = "The worker stopped unexpectedly; restarting it (details are in the log)"
                    self.on_change()
                    if self.quitting.wait(backoff):
                        return
                    backoff = min(backoff * 2, 300.0)
                try:
                    self.worker.start(cfg, self.kicad, self._engineering_env())  # type: ignore[arg-type]
                    self.problem = ""
                except OSError as e:
                    self.problem = f"Could not start the worker: {e}"
                    log(self.problem)
                self.on_change()
            elif not want and self.worker.running:
                self.worker.stop()
                self.on_change()
            elif self.worker.running and self.worker.snapshot()["current"]:
                backoff = 5.0  # it is doing real work again
            elif self.worker.running and self.kicad_changed:
                self.kicad_changed = False
                log("restarting the worker so vx-design.com sees the KiCad change and it can use the circuit and board tools")
                self.worker.stop()  # the next pass starts it again with the new KiCad details
                self.on_change()
            self.quitting.wait(1.0)

    def _forget(self) -> None:
        try:
            self.paths.config.unlink()
        except FileNotFoundError:
            pass

    # ---- connecting ------------------------------------------------------------------------------
    def begin_connect(self, open_browser) -> None:
        """Start connecting: opens vx-design.com in the browser, where the subscriber (signed in) clicks Connect."""
        with self._lock:
            if self._connect and self._connect.get("state") in ("starting", "waiting"):
                if self._connect.get("url"):
                    open_browser(self._connect["url"])
                return
            stop = threading.Event()
            self._connect = {"state": "starting", "url": None, "code": None, "message": "", "stop": stop}

        def on_link(url: str, code: str) -> None:
            with self._lock:
                if self._connect:
                    self._connect.update(state="waiting", url=url, code=code)
            self.on_change()
            try:
                open_browser(url)
            except Exception as e:  # noqa: BLE001
                log(f"could not open the browser: {e}")

        def run() -> None:
            failure = None
            try:
                caps = {"kicad": None, "kicad_found": (self.kicad or {}).get("version")}
                cfg = connect_device(self.settings.site, on_link, stop, caps)
                self._save_config(cfg)
            except ConnectFailed as e:
                failure = None if e.reason == "cancelled" else str(e)
            except ApiError as e:
                failure = f"VX Design could not start connecting: {e.message}"
            except (OSError, TimeoutError) as e:
                log(f"connect failed: {e}")
                failure = "Can't reach vx-design.com. Check this computer's internet connection and try again."
            with self._lock:
                self._connect = {"state": "failed", "url": None, "code": None, "message": failure} if failure else None
            if not failure and self.config():
                self.revoked = False
            self.on_change()

        threading.Thread(target=run, daemon=True, name="connect").start()
        self.on_change()

    def cancel_connect(self) -> None:
        with self._lock:
            c, self._connect = self._connect, None
        if c and c.get("stop"):
            c["stop"].set()
        self.on_change()

    def disconnect(self) -> None:
        """Forget this computer's connection (the subscriber can also remove it under Your computers on the site)."""
        self.worker.stop()
        self._forget()
        self.on_change()

    # ---- settings the window changes -------------------------------------------------------------
    def set_paused(self, paused: bool) -> None:
        self.settings.set(paused=bool(paused))
        log("paused" if paused else "resumed")
        self.on_change()

    def set_auto_update(self, on: bool) -> None:
        self.settings.set(auto_update=bool(on))
        log("automatic updates " + ("on" if on else "off"))
        self.on_change()

    # ---- updates ---------------------------------------------------------------------------------
    def _update_loop(self) -> None:
        if self.quitting.wait(float(os.environ.get("VX_UPDATE_DELAY") or UPDATE_FIRST_CHECK)):
            return
        while True:
            try:
                self.check_for_update(install=bool(self.settings.get("auto_update")))
            except Exception:  # noqa: BLE001
                log("update check failed\n" + traceback.format_exc())
            if self.quitting.wait(UPDATE_INTERVAL):
                return

    def check_for_update(self, install: bool) -> dict | None:
        rel = self.updater.check()
        self.on_change()
        if not rel or not install or not self.updater.can_install():
            return rel
        try:
            path = self.updater.download(rel)
            self.updater.verify_signature(path)
        except (UpdateError, OSError) as e:
            log(f"update {rel.get('version')} not installed: {e}")
            self.updater._set(status="failed", message=str(e))
            self.on_change()
            return rel
        # Wait for the step in hand to finish (up to 30 minutes), then hand anything left back to the queue.
        deadline = time.time() + 30 * 60
        while self.worker.snapshot()["current"] and time.time() < deadline and not self.quitting.is_set():
            time.sleep(5)
        if self.quitting.is_set():
            return rel
        self.hold.set()
        self.worker.stop()
        self.on_change()
        log(f"installing version {rel['version']}; the app restarts when it is done")
        try:
            self.updater.install(path)
        except OSError as e:
            self.hold.clear()
            self.updater._set(status="failed", message=f"Could not start the installer: {e}")
            self.on_change()
            return rel
        self.request_quit()
        return rel

    def install_update_now(self) -> None:
        threading.Thread(target=lambda: self.check_for_update(install=True), daemon=True, name="update-now").start()

    # ---- quitting --------------------------------------------------------------------------------
    def request_quit(self) -> None:
        self.quitting.set()
        self.on_quit()

    def shutdown(self) -> None:
        self.quitting.set()
        self.cancel_connect()
        self.worker.stop()


TASK_WORDS = {"architecture": "Architecture", "power": "Power", "mechanical": "Mechanical", "thermal": "Thermal",
              "components": "Components", "documentation": "Documentation", "verification": "Verification"}


def task_label(key: str) -> str:
    return key.replace("-", " ").replace("_", " ").strip().capitalize() or "A design step"


def describe(s: dict) -> tuple[str, str, str]:
    """(colour, headline, detail) for the window, the tray tooltip and the tray icon's dot."""
    if s.get("connect"):
        c = s["connect"]
        if c.get("state") == "failed":
            return "red", "Couldn't connect", c.get("message", "")
        return "blue", "Finish connecting in your browser", (f"Code {c['code']}" if c.get("code") else "Starting")
    if not s.get("connected"):
        if s.get("revoked"):
            return "red", "Disconnected", "This computer was disconnected on vx-design.com. Connect it again to keep working."
        return "grey", "Not connected", "Connect this computer to your VX Design account"
    w = s.get("worker") or {}
    if s.get("holding_for_update"):
        return "blue", "Updating", "Installing the new version; the app restarts by itself"
    if s.get("paused"):
        return "grey", "Paused", "Not taking design steps. Click Resume to continue."
    if s.get("problem"):
        return "red", "Restarting", s["problem"]
    cur = w.get("current")
    if cur:
        mins = int((time.time() - cur.get("since", time.time())) // 60)
        what = task_label(cur.get("task", ""))
        return "blue", f"Working: {what}", (f"{cur.get('step') or 'starting'}" + (f" · {mins} min" if mins else "")
                                             + (f" · attempt {cur['attempt']}" if cur.get("attempt", 1) > 1 else ""))
    if w.get("running"):
        return "green", "Ready", "Waiting for design steps from your projects"
    return "grey", "Starting", ""


# --------------------------------------------------------------------------------------------------
# Self-test (run by the build on the packaged app, and by support: VXDesign.exe --selftest --out report.json)
# --------------------------------------------------------------------------------------------------
def selftest(paths: Paths, ui: bool = True) -> dict:
    checks: list[dict] = []

    def check(name: str, fn) -> None:
        try:
            detail = fn()
            checks.append({"name": name, "ok": True, "detail": detail if isinstance(detail, str) else ""})
        except Exception as e:  # noqa: BLE001 - every failure is reported
            checks.append({"name": name, "ok": False, "detail": f"{type(e).__name__}: {e}"})

    def runtime():
        node, script = worker_command()
        if not Path(script).exists():
            raise RuntimeError(f"missing {script}")
        out = subprocess.run([node, "--version"], capture_output=True, text=True, timeout=60,
                             creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        if out.returncode != 0 or not out.stdout.startswith("v"):
            raise RuntimeError(out.stderr or out.stdout)
        return f"node {out.stdout.strip()}"

    def worker_loads():
        # Without a connection the worker must say so and stop (exit 3): proves the bundle loads and runs.
        env = {k: v for k, v in os.environ.items() if not k.startswith(("SUPABASE", "ANTHROPIC"))}
        env.update(VX_GATEWAY_URL="http://127.0.0.1:9", VX_DEVICE_TOKEN="vxd_selftest", VX_ENGINEERING="off")
        out = subprocess.run(worker_command(), env=env, capture_output=True, text=True, timeout=120,
                             creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        if out.returncode == 0:
            raise RuntimeError("the worker should not have run without a connection")
        if "Cannot find module" in out.stderr or "SyntaxError" in out.stderr:
            raise RuntimeError(out.stderr[-800:])
        return f"exit {out.returncode}"

    def writable():
        paths.ensure()
        probe = paths.home / "selftest.tmp"
        probe.write_text("ok")
        probe.unlink()
        return str(paths.home)

    def kicad():
        k = find_kicad()
        return f"KiCad {k['version']}" if k else "not installed (optional)"

    check("runtime", runtime)
    check("worker", worker_loads)
    check("app folder", writable)
    check("kicad", kicad)
    if ui:
        def window():
            import tkinter

            root = tkinter.Tk()
            root.withdraw()
            root.update()
            root.destroy()
            return f"Tk {tkinter.TkVersion}"

        def tray():
            import importlib

            from . import icon

            importlib.import_module("pystray")
            icon.app_icon(64)
            return "ok"

        check("window", window)
        check("tray", tray)
    return {"ok": all(c["ok"] for c in checks), "version": VERSION, "frozen": FROZEN, "platform": platform.platform(),
            "checks": checks}

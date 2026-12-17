"""The engineering pack: what this computer needs, beside KiCad, to do circuit, board and manufacturing steps.

The Docker engineering worker has these built in; on a person's computer the app sets them up by itself, in its own
folder, the first time it finds KiCad 10 (and again when KiCad or the pack's requirements change):

  * KiKit and shapely (manufacturing files, board geometry), installed for KiCad's own Python, which has pcbnew;
  * Freerouting, the autorouter (checked against its published SHA-1);
  * a Java runtime for Freerouting (Eclipse Temurin, checked against the SHA-256 Adoptium publishes);
  * CadQuery for 3D enclosures, when KiCad's Python can take it (else enclosure steps stay with other workers).

Nothing is installed outside the app's folder and KiCad is never changed. VX Design's own KiCad automation (vx_eng)
ships inside the app (runtime\\engineering) and is updated with it.
"""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import subprocess
import threading
import urllib.request
import zipfile
from pathlib import Path
from typing import Callable

PACK_VERSION = "3"  # raise when the requirements below change: the pack is set up again
KICAD_MAJOR = 10    # the engine is written for KiCad 10's files and pcbnew
# The same versions as the Docker engineering worker (services/engineering/Dockerfile and Dockerfile.worker).
# KiCad 10 on Windows ships Python 3.11; gerbonara 1.6 needs 3.12, so 3.11 takes 1.5.0 (same LayerStack API).
REQUIREMENTS = ["kikit==1.8.1", "shapely==2.2.0", "gerbonara==1.6.3; python_version >= '3.12'", "gerbonara==1.5.0; python_version < '3.12'"]
ENCLOSURE_REQUIREMENTS = ["cadquery==2.8.0"]
FREEROUTING_VERSION = "2.5.0"
FREEROUTING_SHA1 = "a9133705bd3f589ddcaa2acce4dbcfd2cd8ac640"
FREEROUTING_URL = (f"https://repo1.maven.org/maven2/app/freerouting/freerouting/{FREEROUTING_VERSION}/"
                   f"freerouting-{FREEROUTING_VERSION}-executable.jar")
JAVA_FEATURE = 25
JAVA_API = (f"https://api.adoptium.net/v3/assets/latest/{JAVA_FEATURE}/hotspot"
            "?architecture=x64&image_type=jre&os=windows&vendor=eclipse")
GET_PIP = "https://bootstrap.pypa.io/get-pip.py"
NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)
# KiCad's Python on Windows ignores PYTHONPATH: code run in it puts the pack's folders on sys.path itself (VX_SYS_PATH).
# The worker starts the engine the same way (services/orchestrator/src/engineering.ts, ENGINE_START).
PATH_START = "import os, sys; sys.path[:0] = [p for p in os.environ.get('VX_SYS_PATH', '').split(os.pathsep) if p]; "
ENGINE_START = PATH_START + "import runpy; sys.argv[0] = 'vx_eng'; runpy.run_module('vx_eng', run_name='__main__', alter_sys=True)"


def engine_command(python: str | Path, *args: str) -> list[str]:
    """KiCad's Python running VX Design's KiCad automation with these arguments."""
    return [str(python), "-c", ENGINE_START, *args]


class PackError(Exception):
    pass


def kicad_layout(cli: str | Path) -> dict[str, Path]:
    """KiCad's own folders, from its kicad-cli: bin (kicad-cli, python.exe with pcbnew) and share\\kicad (libraries)."""
    bin_dir = Path(cli).resolve().parent
    share = bin_dir.parent / "share" / "kicad"
    return {"bin": bin_dir, "python": bin_dir / ("python.exe" if os.name == "nt" else "python3"), "share": share,
            "symbols": share / "symbols", "footprints": share / "footprints", "models": share / "3dmodels"}


def _download(url: str, dest: Path, timeout: float = 120) -> Path:
    dest.parent.mkdir(parents=True, exist_ok=True)
    part = dest.with_suffix(dest.suffix + ".part")
    req = urllib.request.Request(url, headers={"user-agent": "VX-Design-app"})
    with urllib.request.urlopen(req, timeout=timeout) as r, open(part, "wb") as out:
        shutil.copyfileobj(r, out, 1 << 20)
    part.replace(dest)
    return dest


def _digest(path: Path, algo: str) -> str:
    h = hashlib.new(algo)
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


class EngineeringPack:
    """Sets up and describes the pack in <app home>\\engineering."""

    def __init__(self, home: Path, runtime: Path):
        self.dir = Path(home) / "engineering"
        self.runtime = Path(runtime)
        self.site = self.dir / "site"
        self.pip_dir = self.dir / "pip"
        self.jar = self.dir / "freerouting.jar"
        self.jre = self.dir / "jre"
        self.manifest = self.dir / "pack.json"
        self.state = "missing"   # missing | installing | ready | failed | unsupported
        self.message = ""
        self.enclosure = False
        self._lock = threading.Lock()
        self._read()

    # --- what is here ---------------------------------------------------------------------------
    @property
    def engine_dir(self) -> Path:
        """The folder holding VX Design's KiCad automation (vx_eng), shipped with the app."""
        return self.runtime / "engineering"

    def java(self) -> Path:
        return self.jre / "bin" / ("java.exe" if os.name == "nt" else "java")

    def _read(self) -> dict:
        try:
            m = json.loads(self.manifest.read_text())
        except (OSError, ValueError):
            return {}
        self.enclosure = bool(m.get("enclosure"))
        return m

    def ready_for(self, kicad: dict | None) -> bool:
        """Set up for this KiCad, with every file in place."""
        if not kicad or not supported(kicad):
            return False
        m = self._read()
        return (m.get("pack") == PACK_VERSION and m.get("kicad") == kicad.get("version") and self.jar.exists()
                and self.java().exists() and (self.engine_dir / "vx_eng" / "__init__.py").exists()
                and kicad_layout(kicad["cli"])["python"].exists())

    def status(self, kicad: dict | None) -> dict:
        if self.state != "installing":
            if not kicad:
                self.state, self.message = "missing", ""
            elif not supported(kicad):
                self.state = "unsupported"
                self.message = f"KiCad {kicad['version']} is too old for circuit and board steps: install KiCad {KICAD_MAJOR}."
            elif self.ready_for(kicad):
                self.state = "ready"
                self.message = "Circuit, board and manufacturing steps run here" + (
                    ", and 3D enclosures." if self.enclosure else ". 3D enclosure steps run on other workers.")
        return {"state": self.state, "message": self.message, "enclosure": self.enclosure}

    # --- setting it up --------------------------------------------------------------------------
    def install(self, kicad: dict, progress: Callable[[str], None] = lambda s: None) -> bool:
        """Sets the pack up for this KiCad; True when ready. Safe to call again: finished parts are kept."""
        if not self._lock.acquire(blocking=False):
            return False
        try:
            self.state = "installing"
            lay = kicad_layout(kicad["cli"])
            if not lay["python"].exists():
                raise PackError(f"KiCad's Python was not found beside kicad-cli ({lay['python']})")
            if not (self.engine_dir / "vx_eng" / "__init__.py").exists():
                raise PackError("this copy of the app does not include the KiCad automation; update the app")
            self.dir.mkdir(parents=True, exist_ok=True)
            self._say(progress, "Installing KiKit and shapely for KiCad's Python…")
            self._pip(lay["python"], REQUIREMENTS)
            self._say(progress, "Downloading the Freerouting autorouter…")
            self._freerouting()
            self._say(progress, "Downloading a Java runtime for the autorouter…")
            self._java()
            self._say(progress, "Checking the tools work together…")
            self._check(kicad)
            self._say(progress, "Installing the 3D enclosure tools (large download)…")
            try:
                self._pip(lay["python"], ENCLOSURE_REQUIREMENTS)
                self.enclosure = self._imports(kicad, "cadquery")
            except PackError:
                self.enclosure = False
            self.manifest.write_text(json.dumps({"pack": PACK_VERSION, "kicad": kicad["version"], "enclosure": self.enclosure}))
            self.state = "ready"
            self.status(kicad)
            progress(self.message)
            return True
        except (PackError, OSError, subprocess.SubprocessError, ValueError) as e:
            self.state, self.message = "failed", f"Setting up the circuit and board tools failed: {e}"
            progress(self.message)
            return False
        finally:
            self._lock.release()

    def _say(self, progress: Callable[[str], None], msg: str) -> None:
        self.message = msg
        progress(msg)

    def _run(self, args: list[str], timeout: float, env: dict | None = None) -> subprocess.CompletedProcess:
        return subprocess.run(args, capture_output=True, text=True, timeout=timeout, creationflags=NO_WINDOW, env=env)

    def _pip_env(self) -> dict:
        env = dict(os.environ)
        if self.pip_dir.exists():
            env["PYTHONPATH"] = env["VX_SYS_PATH"] = str(self.pip_dir)
        return env

    @staticmethod
    def _pip_cmd(python: Path, *args: str) -> list[str]:
        """pip in KiCad's Python, or the pack's own pip (put on sys.path by hand: PYTHONPATH is ignored there)."""
        return [str(python), "-c", PATH_START + "import runpy; sys.argv[0] = 'pip'; runpy.run_module('pip', run_name='__main__', alter_sys=True)", *args]

    def _pip(self, python: Path, reqs: list[str]) -> None:
        if self._run(self._pip_cmd(python, "--version"), 120, self._pip_env()).returncode != 0:
            # KiCad's Python without pip: pip itself goes into the pack, not into KiCad's folder.
            get_pip = _download(GET_PIP, self.dir / "get-pip.py")
            r = self._run([str(python), str(get_pip), "--no-warn-script-location", "--target", str(self.pip_dir)], 900)
            if r.returncode != 0:
                raise PackError(f"pip could not be set up: {(r.stderr or r.stdout).strip()[-300:]}")
        r = self._run([*self._pip_cmd(python, "install"), "--disable-pip-version-check", "--no-input", "--upgrade",
                       "--no-warn-script-location", "--target", str(self.site), *reqs], 3600, self._pip_env())
        if r.returncode != 0:
            raise PackError(f"installing {', '.join(reqs)} failed: {(r.stderr or r.stdout).strip()[-400:]}")

    def _freerouting(self) -> None:
        if self.jar.exists() and _digest(self.jar, "sha1") == FREEROUTING_SHA1:
            return
        _download(FREEROUTING_URL, self.jar)
        if _digest(self.jar, "sha1") != FREEROUTING_SHA1:
            self.jar.unlink(missing_ok=True)
            raise PackError("the Freerouting download did not match its published checksum")

    def _java(self) -> None:
        if self.java().exists():
            return
        req = urllib.request.Request(JAVA_API, headers={"user-agent": "VX-Design-app", "accept": "application/json"})
        with urllib.request.urlopen(req, timeout=60) as r:
            assets = json.load(r)
        pkg = next((a["binary"]["package"] for a in assets if a["binary"]["package"]["name"].endswith(".zip")), None)
        if not pkg:
            raise PackError("no Java runtime download was offered")
        z = _download(pkg["link"], self.dir / pkg["name"], timeout=600)
        if _digest(z, "sha256") != pkg["checksum"]:
            z.unlink(missing_ok=True)
            raise PackError("the Java download did not match its published checksum")
        tmp = self.dir / "jre.unpack"
        shutil.rmtree(tmp, ignore_errors=True)
        with zipfile.ZipFile(z) as zf:
            zf.extractall(tmp)
        top = next(p for p in tmp.iterdir() if p.is_dir())
        shutil.rmtree(self.jre, ignore_errors=True)
        top.replace(self.jre)
        shutil.rmtree(tmp, ignore_errors=True)
        z.unlink(missing_ok=True)

    def _imports(self, kicad: dict, module: str) -> bool:
        r = self._run([str(kicad_layout(kicad["cli"])["python"]), "-c", PATH_START + f"import {module}"], 300, {**os.environ, **self.env(kicad)})
        return r.returncode == 0

    def _check(self, kicad: dict) -> None:
        env = {**os.environ, **self.env(kicad)}
        lay = kicad_layout(kicad["cli"])
        r = self._run(engine_command(lay["python"], "version"), 300, env)
        if r.returncode != 0:
            raise PackError(f"the KiCad automation did not start: {(r.stderr or r.stdout).strip()[-400:]}")
        for module in ("pcbnew", "kikit", "shapely", "gerbonara"):
            if not self._imports(kicad, module):
                raise PackError(f"KiCad's Python cannot load {module}")
        j = self._run([str(self.java()), "-version"], 120)
        if j.returncode != 0:
            raise PackError("the Java runtime does not start")

    # --- what the worker gets -------------------------------------------------------------------
    def env(self, kicad: dict) -> dict[str, str]:
        """Environment for the worker (and the engine it starts) to do circuit, board and manufacturing steps here."""
        lay = kicad_layout(kicad["cli"])
        models = lay["models"] if lay["models"].is_dir() else self.dir / "3dmodels"
        path = os.pathsep.join([str(lay["bin"]), str(self.java().parent), os.environ.get("PATH", "")])
        return {
            "VX_ENGINEERING": "on",
            "VX_ENG_DIR": str(self.engine_dir),
            "VX_PYTHON": str(lay["python"]),
            "VX_PYTHONPATH": os.pathsep.join(str(p) for p in (self.site, self.pip_dir) if p.exists()),
            "PYTHONPATH": os.pathsep.join(str(p) for p in (self.engine_dir, self.site, self.pip_dir) if p.exists()),
            "VX_SYS_PATH": os.pathsep.join(str(p) for p in (self.engine_dir, self.site, self.pip_dir) if p.exists()),
            "PYTHONUTF8": "1",
            "PATH": path,
            "FREEROUTING_JAR": str(self.jar),
            "FREEROUTING_VERSION": FREEROUTING_VERSION,
            "KICAD_SYMBOL_DIR": str(lay["symbols"]), "KICAD_FOOTPRINT_DIR": str(lay["footprints"]),
            "KICAD10_SYMBOL_DIR": str(lay["symbols"]), "KICAD10_FOOTPRINT_DIR": str(lay["footprints"]),
            "VX_3DMODEL_CACHE": str(models),
            "VX_LIB_INDEX": str(self.dir / "kicad-lib-index.json"),
            # No ngspice program on Windows (KiCad has it only as a library), and enclosures need CadQuery.
            "VX_ENGINEERING_SKIP": ",".join(["simulation"] + ([] if self.enclosure else ["enclosure"])),
        }


def supported(kicad: dict) -> bool:
    try:
        return int(str(kicad.get("version", "0")).split(".")[0]) >= KICAD_MAJOR
    except ValueError:
        return False

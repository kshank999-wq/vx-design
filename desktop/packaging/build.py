"""Build the VX Design Windows app and its installer (run from the desktop folder, on Windows).

    python packaging/build.py runtime              -> build/runtime/{node.exe, worker.mjs}  (also works on Linux/macOS
                                                      for testing from source: it then fetches that system's Node)
    python packaging/build.py app [--commit SHA]   -> dist/VXDesign/VXDesign.exe (+ its libraries and runtime\\)
    python packaging/build.py installer            -> dist/VX-Design-Setup-<version>.exe
    python packaging/build.py version              -> prints the version

The worker is the same code as the Docker workers (services/orchestrator/src/main.ts), bundled into one file with
esbuild and run by a pinned copy of Node.js whose download is checked against its published SHA-256. The build signs
nothing itself: the workflow signs the exe files between the app and installer steps, and the installer after.
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import tarfile
import urllib.request
import zipfile
from pathlib import Path

DESKTOP = Path(__file__).resolve().parents[1]
REPO = DESKTOP.parent
ORCH = REPO / "services" / "orchestrator"
BUILD = DESKTOP / "build"
DIST = DESKTOP / "dist"
RUNTIME = BUILD / "runtime"

NODE_VERSION = "22.24.0"  # same major version as the Docker workers (node:22-slim)
NODE_SHA256 = {  # from https://nodejs.org/dist/v22.24.0/SHASUMS256.txt
    "win-x64.zip": "4263b6f719b291ceec663d4416100e745429f3981e76eb97d362409e635e3366",
}
ESBUILD = "esbuild@0.25.10"


def version() -> str:
    m = re.search(r'^VERSION = "(\d+\.\d+\.\d+)"', (DESKTOP / "vxdesign" / "__init__.py").read_text(), re.M)
    if not m:
        sys.exit('VERSION = "x.y.z" not found in vxdesign/__init__.py')
    return m.group(1)


def version_info(v: str) -> str:
    """The details Windows shows in the file's Properties and in Task Manager."""
    nums = tuple(int(x) for x in v.split(".")) + (0,)
    return f"""VSVersionInfo(
  ffi=FixedFileInfo(filevers={nums}, prodvers={nums}, mask=0x3f, flags=0x0, OS=0x40004, fileType=0x1,
                    subtype=0x0, date=(0, 0)),
  kids=[
    StringFileInfo([StringTable('040904B0', [
      StringStruct('CompanyName', 'VX Design'),
      StringStruct('FileDescription', 'VX Design'),
      StringStruct('FileVersion', '{v}'),
      StringStruct('InternalName', 'VXDesign'),
      StringStruct('LegalCopyright', 'VX Design'),
      StringStruct('OriginalFilename', 'VXDesign.exe'),
      StringStruct('ProductName', 'VX Design'),
      StringStruct('ProductVersion', '{v}')])]),
    VarFileInfo([VarStruct('Translation', [1033, 1200])])
  ]
)
"""


def bundle_worker(out: Path) -> None:
    """services/orchestrator/src/main.ts and everything it imports, as one ES module file."""
    npx = shutil.which("npx") or shutil.which("npx.cmd")
    if not npx:
        sys.exit("npx (Node.js) is needed to bundle the worker")
    banner = "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);"
    subprocess.run([npx, "-y", ESBUILD, "src/main.ts", "--bundle", "--platform=node", "--target=node22", "--format=esm",
                    f"--outfile={out}", f"--banner:js={banner}", "--log-level=warning"], cwd=ORCH, check=True,
                   shell=os.name == "nt")
    text = out.read_text(encoding="utf-8")
    if "gateway.ts" in text or "SUPABASE_SERVICE_ROLE_KEY" in text and "VX_DEVICE_TOKEN" not in text:
        sys.exit("the worker bundle looks wrong (gateway code inside, or no device mode)")
    print(f"bundled the worker: {out} ({out.stat().st_size / 1e6:.1f} MB)")


def node_dist() -> tuple[str, str]:
    """(archive name, the node binary's path inside it) for the machine the app is being built for."""
    if os.name == "nt":
        return f"node-v{NODE_VERSION}-win-x64.zip", f"node-v{NODE_VERSION}-win-x64/node.exe"
    arch = {"x86_64": "x64", "amd64": "x64", "aarch64": "arm64", "arm64": "arm64"}[platform.machine().lower()]
    osname = "darwin" if sys.platform == "darwin" else "linux"
    return f"node-v{NODE_VERSION}-{osname}-{arch}.tar.gz", f"node-v{NODE_VERSION}-{osname}-{arch}/bin/node"


def fetch_node(dest: Path) -> None:
    name, inner = node_dist()
    base = f"https://nodejs.org/dist/v{NODE_VERSION}"
    cache = BUILD / "cache" / name
    want = NODE_SHA256.get(name.split(f"node-v{NODE_VERSION}-", 1)[1])
    if not want:  # a test build on another system: take the hash from the published list
        with urllib.request.urlopen(f"{base}/SHASUMS256.txt", timeout=60) as r:
            sums = dict(reversed(line.split()) for line in r.read().decode().splitlines() if line.strip())
        want = sums[name]
    if not cache.exists() or hashlib.sha256(cache.read_bytes()).hexdigest() != want:
        cache.parent.mkdir(parents=True, exist_ok=True)
        print(f"downloading {base}/{name}")
        with urllib.request.urlopen(f"{base}/{name}", timeout=300) as r:
            data = r.read()
        got = hashlib.sha256(data).hexdigest()
        if got != want:
            sys.exit(f"{name}: SHA-256 {got} does not match the published {want}")
        cache.write_bytes(data)
    data = cache.read_bytes()
    if name.endswith(".zip"):
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            dest.write_bytes(z.read(inner))
        lic = f"node-v{NODE_VERSION}-win-x64/LICENSE"
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            (dest.parent / "NODE-LICENSE.txt").write_bytes(z.read(lic))
    else:
        with tarfile.open(fileobj=io.BytesIO(data)) as t:
            dest.write_bytes(t.extractfile(inner).read())  # type: ignore[union-attr]
        dest.chmod(0o755)
    print(f"Node.js {NODE_VERSION}: {dest}")


def build_runtime() -> Path:
    shutil.rmtree(RUNTIME, ignore_errors=True)
    RUNTIME.mkdir(parents=True)
    bundle_worker(RUNTIME / "worker.mjs")
    fetch_node(RUNTIME / ("node.exe" if os.name == "nt" else "node"))
    (RUNTIME / "package.json").write_text('{"type": "module"}\n', encoding="utf-8")
    # VX Design's KiCad automation (the same as the Docker engineering worker's), run by KiCad's own Python (engpack.py).
    shutil.copytree(REPO / "services" / "engineering" / "vx_eng", RUNTIME / "engineering" / "vx_eng",
                    ignore=shutil.ignore_patterns("__pycache__", "*.pyc"))
    return RUNTIME


def build_app(commit: str) -> None:
    v = version()
    BUILD.mkdir(exist_ok=True)
    build_runtime()
    sys.path.insert(0, str(DESKTOP))
    from vxdesign import icon

    icon.save_ico(str(BUILD / "vxdesign.ico"))
    (BUILD / "version_info.txt").write_text(version_info(v), encoding="utf-8")
    info = DESKTOP / "vxdesign" / "build_info.py"
    original = info.read_text(encoding="utf-8")
    also = json.loads((DESKTOP / "packaging" / "signing.json").read_text(encoding="utf-8")).get("also_trusted") or []
    info.write_text(f'# Written by packaging/build.py\nCOMMIT = "{commit[:40]}"\nCHANNEL = "release"\n'
                    f'ALSO_TRUSTED: tuple = {tuple(str(x) for x in also)!r}\n', encoding="utf-8")
    try:
        shutil.rmtree(DIST / "VXDesign", ignore_errors=True)
        subprocess.run([sys.executable, "-m", "PyInstaller", "--noconfirm", "--clean", "--distpath", str(DIST),
                        "--workpath", str(BUILD / "pyinstaller"), str(DESKTOP / "packaging" / "VXDesign.spec")],
                       cwd=DESKTOP, check=True)
    finally:
        info.write_text(original, encoding="utf-8")
    shutil.copytree(RUNTIME, DIST / "VXDesign" / "runtime")
    exe = DIST / "VXDesign" / ("VXDesign.exe" if os.name == "nt" else "VXDesign")
    size = sum(f.stat().st_size for f in (DIST / "VXDesign").rglob("*") if f.is_file())
    print(f"built {exe} (version {v}, {size / 1e6:.0f} MB on disk)")


def iscc() -> str:
    for c in (os.environ.get("ISCC"), shutil.which("iscc"),
              r"C:\Program Files (x86)\Inno Setup 6\ISCC.exe", r"C:\Program Files\Inno Setup 6\ISCC.exe"):
        if c and Path(c).exists():
            return c
    sys.exit("Inno Setup 6 (ISCC.exe) not found. Install it: choco install innosetup")


def build_installer() -> None:
    v = version()
    if not (DIST / "VXDesign" / "VXDesign.exe").exists():
        sys.exit("Build the app first: python packaging/build.py app")
    subprocess.run([iscc(), f"/DAppVersion={v}", f"/DSourceDir={DIST / 'VXDesign'}", f"/DOutputDir={DIST}",
                    f"/DIconFile={BUILD / 'vxdesign.ico'}", str(DESKTOP / "packaging" / "installer.iss")], check=True)
    out = DIST / f"VX-Design-Setup-{v}.exe"
    print(f"built {out} ({out.stat().st_size / 1e6:.1f} MB)")


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("what", choices=["runtime", "app", "installer", "version"])
    p.add_argument("--commit", default=os.environ.get("GITHUB_SHA", "local"))
    a = p.parse_args()
    if a.what == "version":
        print(version())
    elif a.what == "runtime":
        build_runtime()
    elif a.what == "app":
        build_app(a.commit)
    else:
        build_installer()


if __name__ == "__main__":
    main()

"""Sets up the engineering pack beside the KiCad installed on this computer and runs a real circuit through it:
schematic and ERC, board layout and routing with DRC, and the manufacturing package. Used by the Windows workflow
(on a runner with KiCad 10 installed) and by hand on a subscriber's computer:

    python packaging/engineering_test.py            (from the desktop folder, after: python packaging/build.py runtime)
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

DESKTOP = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(DESKTOP))

from vxdesign.core import find_kicad, runtime_dir  # noqa: E402
from vxdesign.engpack import EngineeringPack, engine_command, kicad_layout  # noqa: E402


def run_engine(kicad: dict, env: dict, *args: str) -> dict:
    p = subprocess.run(engine_command(kicad_layout(kicad["cli"])["python"], *args), capture_output=True, text=True,
                       env={**os.environ, **env}, timeout=3600)
    if p.returncode != 0:
        raise SystemExit(f"vx_eng {args[0]} failed ({p.returncode}):\n{p.stderr[-4000:]}\n{p.stdout[-2000:]}")
    return json.loads(p.stdout.strip().splitlines()[-1])


def main() -> None:
    kicad = find_kicad()
    if not kicad:
        raise SystemExit("KiCad was not found")
    print(f"KiCad {kicad['version']} at {kicad['cli']}")
    home = Path(tempfile.mkdtemp(prefix="vx-pack-"))
    pack = EngineeringPack(home, runtime_dir())
    if not pack.install(kicad, lambda m: print(f"  {m}", flush=True)):
        raise SystemExit(pack.message)
    env = pack.env(kicad)
    print("enclosure tools:", pack.enclosure)
    print("engine:", run_engine(kicad, env, "version"))
    fx = pack.engine_dir / "vx_eng" / "fixtures"
    out = home / "out"
    sch = run_engine(kicad, env, "build", "--spec", str(fx / "ldo_led.json"), "--out", str(out / "sch"))
    print("schematic:", {k: sch.get(k) for k in ("ok", "stage", "erc")})
    assert sch.get("ok"), sch
    board = run_engine(kicad, env, "layout-build", "--spec", str(fx / "ldo_led.json"), "--layout", str(fx / "ldo_led_layout.json"),
                       "--out", str(out / "pcb"))
    print("board:", {k: board.get(k) for k in ("ok", "stage", "drc")})
    assert board.get("ok"), json.dumps(board)[:4000]
    project = out / "pcb" / board["files"]["project_zip"] if "files" in board and board["files"].get("project_zip") else None
    if project is None:
        zips = sorted((out / "pcb").glob("*.zip"))
        assert zips, "no KiCad project zip from the board build"
        project = zips[0]
    fab = run_engine(kicad, env, "fab-package", "--project", str(project), "--out", str(out / "fab"))
    print("manufacturing package:", {k: fab.get(k) for k in ("ok", "stage")}, sorted((fab.get("files") or {}).keys()))
    assert fab.get("ok"), json.dumps(fab)[:4000]
    print("The circuit, board and manufacturing tools work with this KiCad.")


if __name__ == "__main__":
    main()

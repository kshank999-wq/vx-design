"""The engineering pack: what the worker gets, and when the pack counts as ready."""
from __future__ import annotations

import json
import os
import tempfile
import unittest
from pathlib import Path

from vxdesign import engpack
from vxdesign.engpack import EngineeringPack, supported


class EngineeringPackTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.bin = self.tmp / "KiCad" / "10.0" / "bin"
        self.bin.mkdir(parents=True)
        (self.bin / ("python.exe" if os.name == "nt" else "python3")).write_text("")
        (self.tmp / "KiCad" / "10.0" / "share" / "kicad" / "symbols").mkdir(parents=True)
        self.kicad = {"version": "10.0.8", "cli": str(self.bin / "kicad-cli.exe")}
        self.runtime = self.tmp / "runtime"
        (self.runtime / "engineering" / "vx_eng").mkdir(parents=True)
        (self.runtime / "engineering" / "vx_eng" / "__init__.py").write_text("")
        self.pack = EngineeringPack(self.tmp / "home", self.runtime)

    def test_only_kicad_10_or_newer_runs_circuit_and_board_steps(self):
        self.assertTrue(supported({"version": "10.0.8"}))
        self.assertFalse(supported({"version": "9.0.4"}))
        self.assertEqual(self.pack.status({"version": "9.0.4", "cli": "x"})["state"], "unsupported")

    def test_ready_only_when_set_up_for_this_kicad_with_every_file(self):
        self.assertFalse(self.pack.ready_for(self.kicad))
        self.pack.dir.mkdir(parents=True)
        self.pack.jar.write_text("jar")
        self.pack.java().parent.mkdir(parents=True)
        self.pack.java().write_text("")
        self.pack.manifest.write_text(json.dumps({"pack": engpack.PACK_VERSION, "kicad": "10.0.8", "enclosure": False}))
        self.assertTrue(self.pack.ready_for(self.kicad))
        self.assertEqual(self.pack.status(self.kicad)["state"], "ready")
        self.assertFalse(self.pack.ready_for({**self.kicad, "version": "10.0.9"}))  # KiCad changed: set up again

    def test_the_worker_gets_kicads_python_libraries_and_the_tools(self):
        self.pack.site.mkdir(parents=True)
        env = self.pack.env(self.kicad)
        self.assertEqual(env["VX_ENGINEERING"], "on")
        self.assertEqual(Path(env["VX_PYTHON"]).parent, self.bin.resolve())
        self.assertEqual(Path(env["VX_ENG_DIR"]).resolve(), (self.runtime / "engineering").resolve())
        self.assertIn(str(self.pack.site), env["VX_PYTHONPATH"])
        self.assertTrue(env["PATH"].startswith(str(self.bin.resolve())))
        self.assertTrue(env["KICAD10_SYMBOL_DIR"].endswith(os.path.join("share", "kicad", "symbols")))
        self.assertEqual(env["VX_ENGINEERING_SKIP"], "simulation,enclosure")
        self.pack.enclosure = True
        self.assertEqual(self.pack.env(self.kicad)["VX_ENGINEERING_SKIP"], "simulation")

    def test_a_copy_without_the_automation_says_so(self):
        pack = EngineeringPack(self.tmp / "home2", self.tmp / "empty-runtime")
        self.assertFalse(pack.install(self.kicad))
        self.assertEqual(pack.state, "failed")
        self.assertIn("update the app", pack.message)


if __name__ == "__main__":
    unittest.main()

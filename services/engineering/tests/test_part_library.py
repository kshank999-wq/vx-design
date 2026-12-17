"""The project's part library (the makers' KiCad files the owner uploaded) is read next to KiCad's own libraries."""
from __future__ import annotations

import os
import tempfile
import unittest
from pathlib import Path

from vx_eng import library
from vx_eng.library import Library, copy_project_lib, footprint_lib_dir, symbol_lib_file

SYM = '''(kicad_symbol_lib
\t(version 20220914)
\t(generator "vx_design")
\t(symbol "DM1AA-SF-PEJ(82)" (in_bom yes) (on_board yes)
    (property "Reference" "J" (at 0 0 0))
    (symbol "DM1AA-SF-PEJ(82)_1_1"
      (pin bidirectional line (at 0 0 0) (length 2.54) (name "DAT2") (number "1"))
      (pin power_in line (at 0 2.54 0) (length 2.54) (name "VDD") (number "4"))
    )
  )
)
'''
FP = '(footprint "HIROSE_DM1AA" (layer "F.Cu")\n  (pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu"))\n  (pad "4" smd rect (at 1 0) (size 1 1) (layers "F.Cu"))\n)\n'


class PartLibraryTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        (self.tmp / "sym").mkdir()
        (self.tmp / "fp").mkdir()
        part = self.tmp / "part"
        (part / "VX_Parts.pretty").mkdir(parents=True)
        (part / "3dmodels").mkdir()
        (part / "VX_Parts.kicad_sym").write_text(SYM)
        (part / "VX_Parts.pretty" / "HIROSE_DM1AA.kicad_mod").write_text(FP)
        (part / "3dmodels" / "DM1AA.step").write_text("ISO-10303-21;")
        self.env = {k: os.environ.get(k) for k in ("VX_PART_LIB_DIR", "VX_LIB_INDEX")}
        os.environ["VX_PART_LIB_DIR"] = str(part)
        library.INDEX_CACHE = self.tmp / "index.json"

    def tearDown(self):
        for k, v in self.env.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v

    def test_symbols_footprints_and_pads_come_from_the_project_library(self):
        lib = Library(self.tmp / "sym", self.tmp / "fp")
        self.assertTrue(lib.has_symbol("VX_Parts:DM1AA-SF-PEJ(82)"))
        self.assertTrue(lib.has_footprint("VX_Parts:HIROSE_DM1AA"))
        self.assertEqual({p.number for p in lib.symbol("VX_Parts:DM1AA-SF-PEJ(82)").pins}, {"1", "4"})
        self.assertEqual(lib.footprint_pads("VX_Parts:HIROSE_DM1AA"), {"1", "4"})
        self.assertEqual(symbol_lib_file("VX_Parts").name, "VX_Parts.kicad_sym")
        self.assertEqual(footprint_lib_dir("Connector").name, "Connector.pretty")

    def test_the_library_travels_inside_a_project_that_uses_it(self):
        out = self.tmp / "out"
        out.mkdir()
        self.assertEqual(copy_project_lib(out, {"Device"}), [])
        files = copy_project_lib(out, {"Device", "VX_Parts"})
        self.assertEqual(files, ["VX_Parts.kicad_sym", "VX_Parts.pretty/HIROSE_DM1AA.kicad_mod", "3dmodels/DM1AA.step"])
        self.assertTrue((out / "VX_Parts.pretty" / "HIROSE_DM1AA.kicad_mod").exists())


if __name__ == "__main__":
    unittest.main()

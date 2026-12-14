# PyInstaller recipe for VXDesign.exe (a windowed app in one folder). Run through packaging/build.py, which first
# writes build/vxdesign.ico and build/version_info.txt, and afterwards copies build/runtime (node.exe + worker.mjs)
# next to the exe.
import os

from PyInstaller.utils.hooks import collect_submodules

DESKTOP = os.path.abspath(os.path.join(SPECPATH, ".."))  # noqa: F821 - SPECPATH is set by PyInstaller
BUILD = os.path.join(DESKTOP, "build")

a = Analysis(
    [os.path.join(DESKTOP, "VXDesign.py")],
    pathex=[DESKTOP],
    binaries=[],
    datas=[],
    hiddenimports=collect_submodules("vxdesign") + collect_submodules("pystray"),
    excludes=["matplotlib", "numpy", "IPython", "jupyter", "notebook", "pytest", "PyQt5", "PyQt6", "PySide2",
              "PySide6", "pandas", "sphinx", "tests", "cryptography", "lxml", "yaml", "PIL.ImageQt", "tkinter.test",
              "lib2to3", "pydoc_data", "xmlrpc"],
    noarchive=False,
)
pyz = PYZ(a.pure)
exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="VXDesign",
    console=False,
    icon=os.path.join(BUILD, "vxdesign.ico"),
    version=os.path.join(BUILD, "version_info.txt"),
    upx=False,
)
coll = COLLECT(exe, a.binaries, a.datas, name="VXDesign", upx=False)

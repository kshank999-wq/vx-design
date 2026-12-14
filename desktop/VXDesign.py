"""Entry point for the packaged Windows app (PyInstaller builds VXDesign.exe from this file)."""
import multiprocessing
import sys

if __name__ == "__main__":
    multiprocessing.freeze_support()
    from vxdesign.app import main

    sys.exit(main())

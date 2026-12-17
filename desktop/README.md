# VX Design for Windows

The desktop app subscribers install to run their projects' design steps on their own computer. It sits in the tray,
starts with Windows, connects to the subscriber's account in the browser (no keys to type), and updates itself.

- `vxdesign/`: the app (tkinter window + pystray tray). `core.py` holds everything but drawing.
- The worker is the same code as the Docker workers (`services/orchestrator/src/main.ts`), bundled by esbuild into
  `runtime/worker.mjs` and run by a pinned Node.js (`runtime/node.exe`). It runs in device mode: it holds only this
  computer's device token, and VX Design's gateway answers it for the connecting account's projects only, makes the
  AI calls and records their cost (billed at cost on the account).
- **Rule: everything a computer needs to work as a worker comes with the app.** What the app may install by itself, it
  installs (into its own folder, never changing other programs); what it may not (KiCad, which needs Windows'
  permission) it detects, offers to install, and says plainly in the window what is missing. A new tool a step needs
  is added here, not left for the subscriber to find.
- KiCad: detected (9 or later) and offered for install. With KiCad 10 the app sets up its engineering pack beside it
  (`vxdesign/engpack.py`: KiKit and shapely for KiCad's Python, Freerouting, a Java runtime, CadQuery when it fits) and
  then takes circuit, board and manufacturing steps with VX Design's KiCad automation (`runtime/engineering/vx_eng`,
  the same as the Docker engineering worker). Simulation stays on the Docker workers (no ngspice program on Windows).
  `python packaging/engineering_test.py` sets the pack up and runs a real circuit through it
  (`.github/workflows/windows-engineering.yml` does so on Windows with KiCad 10 installed).

Build and test (the GitHub workflow `.github/workflows/windows-app.yml` does all of this on Windows, signs the exe and
installer with Azure Artifact Signing, and publishes from the release branch):

    python packaging/build.py runtime                  # worker bundle + Node (any OS, for running from source)
    python -m unittest discover -s tests               # app logic
    python packaging/e2e.py -- python -m vxdesign      # the app end to end against a stand-in service
    python packaging/build.py app                      # Windows: dist/VXDesign/
    python packaging/build.py installer                # Windows: dist/VX-Design-Setup-<version>.exe

Release a new version by raising `VERSION` in `vxdesign/__init__.py`.

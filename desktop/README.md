# VX Design for Windows

The desktop app subscribers install to run their projects' design steps on their own computer. It sits in the tray,
starts with Windows, connects to the subscriber's account in the browser (no keys to type), and updates itself.

- `vxdesign/`: the app (tkinter window + pystray tray). `core.py` holds everything but drawing.
- The worker is the same code as the Docker workers (`services/orchestrator/src/main.ts`), bundled by esbuild into
  `runtime/worker.mjs` and run by a pinned Node.js (`runtime/node.exe`). It runs in device mode: it holds only this
  computer's device token, and VX Design's gateway answers it for the connecting account's projects only, makes the
  AI calls and records their cost (billed at cost on the account).
- KiCad: detected (9 or later) and offered for install. For now this computer takes every step except circuit and
  board steps (`VX_ENGINEERING=off`), which stay on VX Design's KiCad workers.

Build and test (the GitHub workflow `.github/workflows/windows-app.yml` does all of this on Windows, signs the exe and
installer with Azure Artifact Signing, and publishes from the release branch):

    python packaging/build.py runtime                  # worker bundle + Node (any OS, for running from source)
    python -m unittest discover -s tests               # app logic
    python packaging/e2e.py -- python -m vxdesign      # the app end to end against a stand-in service
    python packaging/build.py app                      # Windows: dist/VXDesign/
    python packaging/build.py installer                # Windows: dist/VX-Design-Setup-<version>.exe

Release a new version by raising `VERSION` in `vxdesign/__init__.py`.

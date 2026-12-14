"""Start the VX Design app.

  VXDesign.exe                 open the window (or bring the running one forward)
  VXDesign.exe --background    start in the tray only (used at Windows sign-in)
  VXDesign.exe --quit          ask the running app to quit (used by the installer and uninstaller)
  VXDesign.exe --selftest --out report.json
                               check the bundled worker and libraries, write a report (used by the build and support)
  VXDesign.exe --headless [--connect]
                               run without a window (automated tests); --connect starts connecting if needed
"""
from __future__ import annotations

import argparse
import json
import sys
import threading
import time

from . import VERSION, core


def parse(argv):
    p = argparse.ArgumentParser(prog="VXDesign", description="VX Design")
    p.add_argument("--background", action="store_true")
    p.add_argument("--after-update", action="store_true")
    p.add_argument("--quit", action="store_true")
    p.add_argument("--selftest", action="store_true")
    p.add_argument("--no-ui-check", action="store_true", help="selftest: skip the window and tray checks")
    p.add_argument("--out")
    p.add_argument("--headless", action="store_true")
    p.add_argument("--connect", action="store_true")
    args, _unknown = p.parse_known_args(argv)  # tolerate extra arguments from shortcuts
    return args


def quit_running(inst: core.Instance, wait: float = 60.0) -> bool:
    """Ask the running copy to quit and wait until it has. True if none is left running."""
    inst.send("quit")
    deadline = time.time() + wait
    while time.time() < deadline:
        if not inst.running_elsewhere():
            return True
        time.sleep(0.5)
    return not inst.running_elsewhere()


def run_headless(ctl: core.Controller, inst: core.Instance, connect: bool) -> None:
    done = threading.Event()
    ctl.on_quit = done.set

    def handle(cmd: str):
        if cmd == "quit":
            done.set()
        elif cmd == "status":
            return ctl.snapshot()
        elif cmd == "pause":
            ctl.set_paused(True)
        elif cmd == "resume":
            ctl.set_paused(False)
        return None

    inst.listen(handle)
    ctl.start()
    if connect and not ctl.config():
        ctl.begin_connect(lambda url: core.log(f"Open this link and click Connect: {url}"))
    while not done.wait(1):
        pass
    ctl.shutdown()


def main(argv=None) -> int:
    args = parse(sys.argv[1:] if argv is None else argv)
    paths = core.Paths()
    if args.selftest:
        report = core.selftest(paths, ui=not args.no_ui_check)
        text = json.dumps(report, indent=2)
        if args.out:
            with open(args.out, "w", encoding="utf-8") as f:
                f.write(text)
        elif sys.stdout:
            print(text)
        return 0 if report["ok"] else 1
    paths.ensure()
    inst = core.Instance(paths)
    if args.quit:
        return 0 if quit_running(inst) else 1
    if not inst.acquire():
        if not args.background:
            inst.send("show")
        return 0
    try:
        core.setup_logging(paths)
        core.log(f"VX Design {VERSION} starting ({'installed' if core.FROZEN else 'from source'})")
        ctl = core.Controller(paths, core.Settings(paths.settings))
        if args.headless:
            run_headless(ctl, inst, args.connect)
        else:
            try:
                from . import ui
            except ImportError as e:  # no tkinter: keep working without a window
                core.log(f"no window available ({e}); running in the background")
                run_headless(ctl, inst, args.connect)
            else:
                ui.run(ctl, inst, show=not args.background, after_update=args.after_update)
        core.log("VX Design stopped")
    finally:
        inst.release()
    return 0


if __name__ == "__main__":
    sys.exit(main())

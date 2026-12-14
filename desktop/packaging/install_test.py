"""Install the built installer on this (Windows) machine the way a subscriber would, test the installed app, update it,
and uninstall it. Run by the Windows build after the installer is made:

    python packaging/install_test.py dist\\VX-Design-Setup-<version>.exe
"""
from __future__ import annotations

import os
import subprocess
import sys
import time
import winreg
from pathlib import Path

HERE = Path(__file__).resolve().parent
APP_ID = "{CFD4A91A-8F85-4F83-9A74-F47C367A71E4}_is1"
RUN_KEY = r"Software\Microsoft\Windows\CurrentVersion\Run"
UNINSTALL_KEY = rf"Software\Microsoft\Windows\CurrentVersion\Uninstall\{APP_ID}"
APP_DIR = Path(os.environ["LOCALAPPDATA"]) / "Programs" / "VX Design"
EXE = APP_DIR / "VXDesign.exe"
SHORTCUT = Path(os.environ["APPDATA"]) / "Microsoft" / "Windows" / "Start Menu" / "Programs" / "VX Design.lnk"


def reg(key: str, name: str | None) -> str | None:
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, key) as k:
            return winreg.QueryValueEx(k, name)[0] if name else ""
    except OSError:
        return None


def step(msg: str) -> None:
    print(f"\n== {msg}", flush=True)


def run(cmd: list, timeout: float = 600) -> None:
    print(" ".join(str(c) for c in cmd), flush=True)
    subprocess.run([str(c) for c in cmd], check=True, timeout=timeout)


def main() -> None:
    setup = Path(sys.argv[1]).resolve()
    logs = Path(os.environ.get("RUNNER_TEMP", ".")) / "install-logs"
    logs.mkdir(exist_ok=True)

    step("silent install (as the website's download would be installed, without clicking)")
    run([setup, "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART", "/TASKS=autostart", f"/LOG={logs / 'install.log'}"])
    assert EXE.exists(), f"{EXE} missing"
    assert (APP_DIR / "runtime" / "node.exe").exists() and (APP_DIR / "runtime" / "worker.mjs").exists(), "worker missing"
    assert SHORTCUT.exists(), f"{SHORTCUT} missing"
    run_value = reg(RUN_KEY, "VX Design")
    assert run_value == f'"{EXE}" --background', run_value
    assert reg(UNINSTALL_KEY, "DisplayVersion"), "not listed in Installed apps"
    print("installed to", APP_DIR, "| start at sign-in:", run_value)

    step("self-test of the installed app")
    report = logs / "selftest.json"
    rc = subprocess.run([EXE, "--selftest", "--out", report], timeout=300).returncode
    print(report.read_text(encoding="utf-8"))
    assert rc == 0, "self-test failed"

    step("end to end with the installed app")
    run([sys.executable, HERE / "e2e.py", "--", EXE], timeout=900)

    step("self-update of the installed app")
    run([sys.executable, HERE / "e2e.py", "--update-installer", setup, "--", EXE], timeout=900)
    assert reg(RUN_KEY, "VX Design"), "an update must keep the start-at-sign-in setting"

    step("silent uninstall")
    uninstaller = reg(UNINSTALL_KEY, "UninstallString").strip('"')
    run([uninstaller, "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART", f"/LOG={logs / 'uninstall.log'}"])
    deadline = time.time() + 120
    while time.time() < deadline and (EXE.exists() or reg(UNINSTALL_KEY, None) is not None
                                      or reg(RUN_KEY, "VX Design") is not None):
        time.sleep(1)  # the uninstaller finishes from a copy of itself
    try:
        assert not EXE.exists(), "app still installed"
        assert not SHORTCUT.exists(), "Start menu shortcut left behind"
        assert reg(RUN_KEY, "VX Design") is None, "start-at-sign-in entry left behind"
        assert reg(UNINSTALL_KEY, None) is None, "still listed in Installed apps"
    except AssertionError:
        log = logs / "uninstall.log"
        print(log.read_text(encoding="utf-8", errors="replace")[-6000:] if log.exists() else "(no uninstall log)")
        raise
    print("\ninstall test: ok")


if __name__ == "__main__":
    main()

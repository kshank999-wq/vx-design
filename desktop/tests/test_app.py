"""Unit tests for the VX Design app's logic (no window needed): python -m unittest discover -s tests"""
from __future__ import annotations

import hashlib
import json
import os
import stat
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from vxdesign import VERSION, core  # noqa: E402
from fakegateway import FakeGateway  # noqa: E402


class Temp(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.home = Path(self._tmp.name)
        self.paths = core.Paths(self.home).ensure()

    def tearDown(self):
        self._tmp.cleanup()


class SettingsTest(Temp):
    def test_defaults_and_bad_values(self):
        self.paths.settings.write_text(json.dumps({"paused": "yes", "auto_update": False, "unknown": 1}))
        s = core.Settings(self.paths.settings)
        self.assertFalse(s.get("paused"))  # wrong type: default kept
        self.assertFalse(s.get("auto_update"))
        s.set(paused=True)
        self.assertTrue(core.Settings(self.paths.settings).get("paused"))
        with self.assertRaises(KeyError):
            s.set(nope=1)

    def test_site_override(self):
        s = core.Settings(self.paths.settings)
        with mock.patch.dict(os.environ, {"VX_SITE": "http://127.0.0.1:9/"}):
            self.assertEqual(s.site, "http://127.0.0.1:9")


class VersionsAndSigning(unittest.TestCase):
    def test_parse_version(self):
        self.assertGreater(core.parse_version("0.10.0"), core.parse_version("0.9.9"))
        self.assertEqual(core.parse_version("junk"), (0,))

    def test_signer_trusted(self):
        own = {"status": "Valid", "subject": "CN=VC Entertainment, O=VC Entertainment, C=US"}
        self.assertTrue(core.signer_trusted(own, dict(own)))
        self.assertFalse(core.signer_trusted(own, {"status": "NotSigned", "subject": ""}))
        self.assertFalse(core.signer_trusted(own, {"status": "HashMismatch", "subject": own["subject"]}))
        other = {"status": "Valid", "subject": "CN=Someone Else, C=US"}
        self.assertFalse(core.signer_trusted(own, other))
        self.assertTrue(core.signer_trusted(own, other, ("Someone Else",)))


class DescribeTest(unittest.TestCase):
    def base(self, **kw):
        s = {"connect": None, "connected": True, "revoked": False, "paused": False, "problem": "",
             "holding_for_update": False, "worker": {"running": True, "current": None, "recent": []}}
        s.update(kw)
        return s

    def test_states(self):
        self.assertEqual(core.describe(self.base())[:2], ("green", "Ready"))
        self.assertEqual(core.describe(self.base(paused=True))[1], "Paused")
        self.assertEqual(core.describe(self.base(connected=False))[1], "Not connected")
        self.assertEqual(core.describe(self.base(connected=False, revoked=True))[0], "red")
        self.assertIn("ABCD", core.describe(self.base(connect={"state": "waiting", "code": "ABCD-EFGH"}))[2])
        cur = {"task": "power", "step": "design", "since": time.time() - 120, "attempt": 2}
        colour, head, detail = core.describe(self.base(worker={"running": True, "current": cur, "recent": []}))
        self.assertEqual((colour, head), ("blue", "Working: Power"))
        self.assertIn("2 min", detail)
        self.assertIn("attempt 2", detail)


class KicadTest(Temp):
    def test_finds_new_enough_kicad(self):
        cli = self.home / ("kicad-cli.bat" if os.name == "nt" else "kicad-cli")
        for ver, want in (("10.0.8", "10.0.8"), ("8.0.4", None)):
            cli.write_text(f"@echo {ver}\n" if os.name == "nt" else f"#!/bin/sh\necho {ver}\n")
            cli.chmod(cli.stat().st_mode | stat.S_IEXEC)
            with mock.patch.dict(os.environ, {"VX_KICAD_CLI": str(cli), "PATH": ""}):
                got = core.find_kicad()
            self.assertEqual(got and got["version"], want)

    def test_check_again_marks_the_worker_for_a_restart(self):
        ctl = core.Controller(self.paths, core.Settings(self.paths.settings))
        with mock.patch.object(core.Worker, "running", new_callable=mock.PropertyMock, return_value=True), \
             mock.patch.object(core, "find_kicad", return_value={"version": "10.0.8", "cli": "x"}):
            ctl.check_kicad()
            self.assertTrue(ctl.kicad_changed, "a newly found KiCad restarts the worker so the site sees it")
            ctl.kicad_changed = False
            ctl.check_kicad()
            self.assertFalse(ctl.kicad_changed, "the same KiCad again changes nothing")


class WorkerTest(Temp):
    def test_environment_has_no_keys_and_follows_steps(self):
        script = self.home / "fake_worker.py"
        script.write_text(
            "import os, sys, json\n"
            "print(json.dumps({k: v for k, v in os.environ.items() if k.startswith(('VX_', 'SUPABASE', 'ANTHROPIC'))}))\n"
            "print('[device:x] 1234abcd starting attempt 1 of power')\n"
            "print('[device:x] 1234abcd step design: started')\n"
            "sys.stdout.flush()\n"
            "line = sys.stdin.readline()\n"
            "print('[device:x] 1234abcd finished: succeeded')\n"
            "sys.exit(0 if line.strip() == 'stop' else 5)\n")
        w = core.Worker(self.paths)
        env = {"SUPABASE_SERVICE_ROLE_KEY": "secret", "ANTHROPIC_API_KEY": "secret", "VX_LLM": "offline"}
        with mock.patch.dict(os.environ, env), mock.patch.object(core, "worker_command",
                                                                  return_value=[sys.executable, str(script)]):
            w.start({"gateway": "http://127.0.0.1:1", "token": "vxd_t"}, {"version": "10.0.8", "cli": "x"})
            deadline = time.time() + 20
            while time.time() < deadline and not (w.snapshot()["current"] or {}).get("step"):
                time.sleep(0.1)
            cur = w.snapshot()["current"]
            self.assertEqual((cur["task"], cur["step"]), ("power", "design"))
            w.stop(wait=20)
        deadline = time.time() + 10
        while time.time() < deadline and w.snapshot()["exit_code"] is None:
            time.sleep(0.1)
        snap = w.snapshot()
        self.assertEqual(snap["exit_code"], 0, "the worker should be asked to stop with 'stop' on its input")
        self.assertEqual(snap["recent"][0]["task"], "power")
        seen = json.loads(self.paths.worker_log.read_text().splitlines()[0].split(" ", 2)[2])
        self.assertNotIn("SUPABASE_SERVICE_ROLE_KEY", seen)
        self.assertNotIn("ANTHROPIC_API_KEY", seen)
        self.assertNotIn("VX_LLM", seen)
        self.assertEqual(seen["VX_DEVICE_TOKEN"], "vxd_t")
        self.assertEqual(seen["VX_ENGINEERING"], "off")
        self.assertEqual(seen["VX_KICAD_FOUND"], "10.0.8")
        self.assertEqual(seen["VX_APP_VERSION"], VERSION)


class UpdaterTest(Temp):
    def setUp(self):
        super().setUp()
        self.api = FakeGateway()
        self.data = b"MZ" + os.urandom(5000)
        self.api.files["setup.exe"] = self.data
        self.updater = core.Updater(self.paths, lambda: self.api.url)

    def tearDown(self):
        self.api.close()
        super().tearDown()

    def release(self, **kw):
        r = {"version": "99.0.0", "url": self.api.url + "/files/setup.exe", "sha256": hashlib.sha256(self.data).hexdigest(),
             "size_bytes": len(self.data)}
        r.update(kw)
        return r

    def test_check(self):
        self.assertIsNone(self.updater.check())  # nothing published
        self.api.release = self.release()
        self.assertEqual(self.updater.check()["version"], "99.0.0")
        self.api.release = self.release(version=VERSION)
        self.assertIsNone(self.updater.check())

    def test_download_checks_size_and_hash(self):
        path = self.updater.download(self.release())
        self.assertEqual(path.read_bytes(), self.data)
        with self.assertRaises(core.UpdateError):
            self.updater.download(self.release(version="99.0.1", sha256="0" * 64))
        self.assertFalse(list(self.paths.updates.glob("*99.0.1*")), "a bad download must be deleted")
        with self.assertRaises(core.UpdateError):
            self.updater.download(self.release(version="99.0.2", size_bytes=10))
        with self.assertRaises(core.UpdateError):  # plain http to anywhere but this computer
            self.updater.download(self.release(url="http://example.com/setup.exe"))


class ConnectTest(Temp):
    def test_connect_and_cancel(self):
        api = FakeGateway(approve_after=2)
        try:
            links = []
            cfg = core.connect_device(api.url, lambda url, code: links.append((url, code)), threading.Event(),
                                      {"kicad_found": None})
            self.assertEqual(cfg["token"], api.device_token)
            self.assertEqual(links[0], (f"{api.url}/connect?code=ABCD-EFGH", "ABCD-EFGH"))
            self.assertEqual(api.requests[0]["app_version"], VERSION)

            api.approve_after, api.polls = 10_000, 0
            stop = threading.Event()
            stop.set()
            with self.assertRaises(core.ConnectFailed) as e:
                core.connect_device(api.url, lambda *_: None, stop, {})
            self.assertEqual(e.exception.reason, "cancelled")
        finally:
            api.close()

    def test_controller_connects_and_forgets_when_revoked(self):
        api = FakeGateway(approve_after=1)
        try:
            with mock.patch.dict(os.environ, {"VX_SITE": api.url}):
                ctl = core.Controller(self.paths, core.Settings(self.paths.settings))
                ctl.begin_connect(lambda url: None)
                deadline = time.time() + 30
                while time.time() < deadline and not ctl.config():
                    time.sleep(0.2)
                self.assertTrue(ctl.snapshot()["connected"])
                self.assertIsNone(ctl.snapshot()["connect"])
                ctl.disconnect()
                self.assertFalse(ctl.snapshot()["connected"])
        finally:
            api.close()


class InstanceTest(Temp):
    def test_one_copy_and_commands(self):
        a, b = core.Instance(self.paths), core.Instance(self.paths)
        self.assertTrue(a.acquire())
        try:
            self.assertFalse(b.acquire())
            a.listen(lambda cmd: {"echo": cmd} if cmd == "status" else None)
            self.assertTrue(b.running_elsewhere())
            self.assertEqual(b.send("status")["data"], {"echo": "status"})
        finally:
            a.release()
        self.assertFalse(b.running_elsewhere())


if __name__ == "__main__":
    unittest.main()

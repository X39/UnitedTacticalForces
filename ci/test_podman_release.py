"""Exercise the actual release shell with isolated storage and a recording Podman CLI."""
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import tempfile
import unittest

import podman_release as release


PODMAN = """#!/usr/bin/env python3
import json, os, sys
from pathlib import Path
f = Path(os.environ["HOME"]) / "store.json"
store = json.loads(f.read_text()) if f.exists() else {"container": {}, "volume": {}, "network": {}}
args = sys.argv[1:]
def stop(code=0):
    f.write_text(json.dumps(store))
    sys.exit(code)
if args == ["info"] or args == ["info", "--format"]: stop()
kind, cmd, *rest = args + [""] if len(args) == 1 else args
if cmd == "exists":
    if kind == "image": stop()
    stop(0 if rest[0] in store[kind] else 1)
if cmd == "inspect" and kind in ("network", "volume"):
    print("10.55.0.0/24" if ".Subnets" in rest[1] else "1"); stop()
if cmd == "create":
    store[kind][rest[-1]] = 1; stop()
if kind == "run":
    name=args[args.index("--name")+1]
    if name in store["container"]: stop(125)
    store["container"][name] = True; print(name); stop()
if kind == "inspect":
    print("true" if ".State.Running" in args[2] else "1"); stop()
if kind == "exec":
    if "pg_dump" in args[-1]:
        if os.environ.get("FAIL_BACKUP"): stop(1)
        print("synthetic backup")
    if "SELECT" in args[-1]: print("utf_application")
    stop()
if kind == "volume" and cmd == "export": print("synthetic volume"); stop()
if kind == "stop": store["container"][args[-1]] = False; stop()
if kind == "start": store["container"][args[-1]] = True; stop()
if kind == "rename": store["container"][args[2]] = store["container"].pop(args[1]); stop()
if kind == "rm": del store["container"][args[-1]]; stop()
raise SystemExit("Unexpected Podman command class: " + kind)
"""


class PodmanReleaseTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.home = Path(temporary.name)
        bin_dir = self.home / "bin"
        bin_dir.mkdir()
        (bin_dir / "podman").write_text(PODMAN)
        (bin_dir / "podman").chmod(0o755)
        self.env = {**os.environ, "HOME": str(self.home), "PATH": str(bin_dir) + os.pathsep + os.environ["PATH"]}
        self.state = self.home / ".local/share/utf-release"
        self.ids = ["a"*64, "b"*64, "c"*40, "sha256:" + "d"*64, "127.0.0.1"]

    def shell(self, action, *args, data="", ok=True, **env):
        result = subprocess.run(["sh", "-c", release.SHELL, "utf-release", action, *args], input=data, text=True,
                                capture_output=True, env={**self.env, **env})
        self.assertEqual(result.returncode == 0, ok, result.stderr)
        return result.stdout.strip()

    def test_blank_install_repeat_and_missing_volume(self):
        self.assertEqual(self.shell("inspect"), "empty")
        self.shell("prepare")
        private = (self.state / "api.env").read_bytes()
        self.assertIn(b"Username=utf_application", private)
        self.shell("configure", data=release.bindings({"UTF_SMTP_PASSWORD": "fake-secret"}))
        self.shell("switch", *self.ids)
        self.shell("accepted")
        self.assertEqual(self.shell("inspect"), "managed")
        self.shell("prepare")
        self.shell("configure")
        self.assertIn("fake-secret", (self.state / "integrations.env").read_text())
        self.shell("switch", *self.ids, FAIL_BACKUP="1", ok=False)
        store_file = self.home / "store.json"
        store = json.loads(store_file.read_text())
        self.assertTrue(store["container"]["utf-api"])
        self.assertTrue(store["container"]["utf-web"])
        self.shell("switch", *self.ids)
        self.shell("accepted")
        self.assertEqual((self.state / "api.env").read_bytes(), private)
        self.assertEqual(len(list((self.state / "backups").glob("*/database.dump"))), 2)
        store = json.loads(store_file.read_text())
        self.assertIn("utf-api-previous", store["container"])
        del store["volume"]["utf-postgres-data"]
        store_file.write_text(json.dumps(store))
        self.shell("prepare", ok=False)
        self.assertNotIn("utf-postgres-data", json.loads(store_file.read_text())["volume"])

    def test_partial_legacy_and_leftover_volumes_stop_before_initialization(self):
        old = self.home / ".config/mozaic-deploy/targets/utf"
        old.mkdir(parents=True)
        self.shell("inspect", ok=False)
        for file in ("api.env", "database.service", "database.pgpass", "database-ca.crt"):
            (old / file).write_text("fixture")
        self.assertEqual(self.shell("inspect"), "legacy")
        self.shell("prepare", ok=False)
        self.assertFalse(self.state.exists())
        old.rename(self.home / "retained")
        store_file = self.home / "store.json"
        store = json.loads(store_file.read_text())
        store["volume"]["mozaic-app-utf-data"] = 1
        store_file.write_text(json.dumps(store))
        self.shell("prepare", ok=False)
        self.assertFalse(self.state.exists())

    def test_original_account_blocks_empty_initialization_from_new_login(self):
        identity = self.home / "bin/id"
        identity.write_text("#!/bin/sh\ncase \"$*\" in '-un') echo common-deploy;; '-u utf-deploy') echo 1200;; *) exit 1;; esac\n")
        identity.chmod(0o755)
        self.shell("inspect", ok=False)
        self.shell("prepare", ok=False)
        self.assertFalse(self.state.exists())

    def test_lock_requires_complete_acknowledgement_before_timeout(self):
        env = {"PATH": os.defpath, "HTTP_PROXY": ""}
        script = "import os,sys,time; sys.stdout.write('l'); sys.stdout.flush(); time.sleep(20)"
        started = time.monotonic()
        with self.assertRaisesRegex(ValueError, "timed out"):
            with release.lock([sys.executable, "-c", script], env, timeout=0.25):
                self.fail("partial lock acknowledgement")
        self.assertLess(time.monotonic() - started, 5)
        success = "import sys; print('locked', flush=True); sys.stdin.buffer.read()"
        with release.lock([sys.executable, "-c", success], env):
            pass

    def test_external_inputs_are_optional_and_reject_env_injection(self):
        self.assertEqual(release.bindings({}), "")
        self.assertEqual(release.gateway_address({}), "127.0.0.1")
        self.assertEqual(release.gateway_address({"UTF_WEB_BIND_ADDRESS":"fd00::1"}), "[fd00::1]")
        with self.assertRaises(ValueError):
            release.bindings({"UTF_SMTP_PASSWORD":"secret\nNEW=1"})
        with self.assertRaises(ValueError):
            release.https_payload({"DEPLOY_TLS_CERTIFICATE":"fixture"})
        self.assertIsNone(release.https_payload({}))


if __name__ == "__main__":
    unittest.main()

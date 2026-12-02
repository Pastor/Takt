#!/usr/bin/env python3
"""Проверяет подготовку и откат архива stand.sh с локальными заменами Docker/HTTP."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parent.parent

DOCKER = r'''#!/usr/bin/env python3
import os, shutil, sys
from pathlib import Path
s = Path(os.environ["FAKE_STATE"])
a = sys.argv[1:]
with (s / "calls").open("a") as log:
    log.write(" ".join(a) + "\n")
if a[0] == "compose":
    if a[1:] == ["version"]: pass
    elif "ps" in a: print("old-container")
    elif "up" in a: (s / "current").write_text((s / "tag").read_text())
    elif "build" in a:
        if os.environ.get("FAKE_MUTATE_BACKUP"):
            (Path(os.environ["FAKE_MUTATE_BACKUP"]) / "0.65.0/takt.wasm").write_bytes(b"changed during build")
    elif "logs" in a: pass
    else: raise SystemExit("unexpected compose: " + repr(a))
elif a[0] == "inspect": print("old-image")
elif a[0] == "create": print("raw-container")
elif a[0] == "cp":
    source = s / ("live" if a[1].startswith("old-container:") else "new")
    shutil.copytree(source, a[2])
elif a[0] == "build": shutil.copytree(Path(a[-1]) / "wasm", s / "prepared")
elif a[:2] == ["image", "tag"]: (s / "tag").write_text("live" if a[2] == "old-image" else "prepared")
elif a[0] == "rm" or a[:2] == ["image", "rm"]: pass
else: raise SystemExit("unexpected docker: " + repr(a))
'''

CURL = r'''#!/usr/bin/env python3
import os, sys
from pathlib import Path
s = Path(os.environ["FAKE_STATE"])
if sys.argv[-1].endswith("/health"): print("ok")
else:
    current = (s / "current").read_text()
    if current == "prepared" and os.environ.get("FAKE_BAD_RELEASE"):
        print("wrong index")
    else: sys.stdout.write((s / current / "index.json").read_text())
'''


def archive(root, versions, *, stamp):
    root.mkdir()
    for version, payload in versions.items():
        directory = root / version
        directory.mkdir()
        manifest = {"takt_lang": version, "built_at": stamp}
        for name, description in [("takt.wasm", manifest), ("takt-export.wasm", {})]:
            data = f"{payload}/{name}".encode()
            (directory / name).write_bytes(data)
            description.update(size=len(data), sha256=hashlib.sha256(data).hexdigest())
            if name == "takt-export.wasm":
                description["file"] = name
                manifest["export"] = description
        (directory / "manifest.json").write_text(json.dumps(manifest))
    (root / "index.json").write_text(json.dumps({"latest": max(versions), "versions": list(versions)}))


class StandArchive(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary.name)
        self.tree, self.state, self.bin = (self.root / name for name in ("tree", "state", "bin"))
        for path in (self.tree / "scripts", self.tree / "web/deploy", self.state, self.bin):
            path.mkdir(parents=True)
        for name in ("stand.sh", "merge-wasm.py", "compress-wasm.sh"):
            shutil.copyfile(ROOT / "scripts" / name, self.tree / "scripts" / name)
        shutil.copyfile(ROOT / "web/deploy/wasm.Dockerfile", self.tree / "web/deploy/wasm.Dockerfile")
        for name, source in [("docker", DOCKER), ("curl", CURL), ("sleep", "#!/bin/sh\nexit 0\n")]:
            target = self.bin / name
            target.write_text(source)
            target.chmod(0o755)
        archive(self.state / "live", {"0.66.0": "current"}, stamp="live")
        archive(self.state / "new", {"0.67.0": "candidate"}, stamp="new")
        archive(self.state / "backup", {"0.65.0": "older", "0.66.0": "current"}, stamp="backup")
        (self.state / "current").write_text("live")
        self.env = {**os.environ, "PATH": f"{self.bin}:{os.environ['PATH']}", "FAKE_STATE": str(self.state)}
        self.env.pop("TAKT_WASM_ARCHIVE", None)
        self.env.pop("FAKE_BAD_RELEASE", None)
        self.env.pop("FAKE_MUTATE_BACKUP", None)

    def tearDown(self):
        self.temporary.cleanup()

    def run_stand(self, archive_path=None, **extra):
        env = {**self.env, **extra}
        if archive_path is not None:
            env["TAKT_WASM_ARCHIVE"] = str(archive_path)
        return subprocess.run(["bash", str(self.tree / "scripts/stand.sh"), "up"],
                              env=env, text=True, capture_output=True, check=False)

    def calls(self):
        path = self.state / "calls"
        return path.read_text() if path.exists() else ""

    def assert_no_switch(self, result):
        self.assertNotEqual(result.returncode, 0, result.stdout)
        self.assertNotIn(" up ", self.calls())
        self.assertEqual((self.state / "current").read_text(), "live")

    def test_without_backup_retains_existing_behaviour(self):
        result = self.run_stand()
        self.assertEqual(result.returncode, 0, result.stderr)
        index = json.loads((self.state / "prepared/index.json").read_text())
        self.assertEqual(index, {"latest": "0.67.0", "versions": ["0.66.0", "0.67.0"]})

    def test_backup_enters_prepared_image_and_live_metadata_wins(self):
        before = {(origin, str(p.relative_to(self.state / origin))): p.read_bytes()
                  for origin in ("backup", "live")
                  for p in (self.state / origin).rglob("*") if p.is_file()}
        result = self.run_stand(self.state / "backup")
        self.assertEqual(result.returncode, 0, result.stderr)
        prepared = self.state / "prepared"
        self.assertEqual(json.loads((prepared / "index.json").read_text()),
                         {"latest": "0.67.0", "versions": ["0.65.0", "0.66.0", "0.67.0"]})
        for version, origin in [("0.65.0", "backup"), ("0.66.0", "live"), ("0.67.0", "new")]:
            for name in ("takt.wasm", "takt-export.wasm", "manifest.json"):
                self.assertEqual((prepared / version / name).read_bytes(),
                                 (self.state / origin / version / name).read_bytes())
        self.assertEqual(before, {(origin, str(p.relative_to(self.state / origin))): p.read_bytes()
                                 for origin in ("backup", "live")
                                 for p in (self.state / origin).rglob("*") if p.is_file()})
        self.assertIn("rm -v raw-container", self.calls())

    def test_backup_path_can_contain_spaces(self):
        backup = self.state / "backup archive"
        (self.state / "backup").rename(backup)
        result = self.run_stand(backup)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue((self.state / "prepared/0.65.0/manifest.json").is_file())

    def test_build_uses_a_validated_snapshot_of_the_backup(self):
        backup = self.state / "backup"
        expected = (backup / "0.65.0/takt.wasm").read_bytes()
        result = self.run_stand(backup, FAKE_MUTATE_BACKUP=str(backup))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertNotEqual((backup / "0.65.0/takt.wasm").read_bytes(), expected)
        self.assertEqual((self.state / "prepared/0.65.0/takt.wasm").read_bytes(), expected)

    def test_bad_backup_path_is_rejected_before_docker(self):
        for path in (self.state / "missing", self.state / "current"):
            with self.subTest(path=path):
                result = self.run_stand(path)
                self.assert_no_switch(result)
                self.assertIn("TAKT_WASM_ARCHIVE", result.stderr)
                self.assertEqual(self.calls(), "")

    def test_invalid_manifest_and_symlinks_are_rejected_before_docker(self):
        (self.state / "backup/0.65.0/takt.wasm").write_bytes(b"bad digest")
        self.assert_no_switch(self.run_stand(self.state / "backup"))
        self.assertEqual(self.calls(), "")
        (self.state / "backup/index.json").write_text("{invalid JSON")
        self.assert_no_switch(self.run_stand(self.state / "backup"))
        self.assertEqual(self.calls(), "")
        (self.state / "link").symlink_to(self.state / "live", target_is_directory=True)
        self.assert_no_switch(self.run_stand(self.state / "link"))
        self.assertEqual(self.calls(), "")

    def test_valid_conflicting_version_is_rejected_before_switch(self):
        archive(self.state / "conflict", {"0.66.0": "different"}, stamp="conflict")
        result = self.run_stand(self.state / "conflict")
        self.assert_no_switch(result)
        self.assertIn("уже опубликован другой модуль", result.stderr)
        self.assertNotIn("image tag", self.calls())
        self.assertIn("rm -v raw-container", self.calls())

    def test_failed_release_rolls_back_to_original_live_archive(self):
        result = self.run_stand(self.state / "backup", FAKE_BAD_RELEASE="1")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Прежний образ снова обслуживает запросы", result.stderr)
        self.assertEqual((self.state / "current").read_text(), "live")
        self.assertIn("--no-deps server", self.calls())


if __name__ == "__main__":
    unittest.main()

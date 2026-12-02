#!/usr/bin/env python3
"""Регрессии объединения неизменных WASM и подготовки кодирований."""
import gzip
import hashlib
import importlib.util
import json
import shutil
import stat
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("merge_wasm", ROOT / "scripts/merge-wasm.py")
merge_wasm = importlib.util.module_from_spec(spec)
spec.loader.exec_module(merge_wasm)


def archive(root, versions):
    root.mkdir()
    (root / "index.json").write_text(json.dumps({"latest": versions[-1], "versions": versions}))
    for version in versions:
        directory = root / version
        directory.mkdir()
        descriptions = []
        for name in merge_wasm.MODULES:
            data = b"\x00asm\x01\x00\x00\x00" + (version + name).encode() * 20
            (directory / name).write_bytes(data)
            descriptions.append({"file": name, "size": len(data), "sha256": hashlib.sha256(data).hexdigest()})
        manifest = {"takt_lang": version, "built_at": "published", **descriptions[0], "export": descriptions[1]}
        (directory / "manifest.json").write_text(json.dumps(manifest))


class Sidecars(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.candidate = self.root / "candidate"
        self.published = self.root / "published"
        archive(self.candidate, ["0.63.0"])
        archive(self.published, ["0.62.4", "0.63.0"])

    def test_merge_keeps_new_sidecar_when_published_has_none(self):
        module = self.candidate / "0.63.0/takt.wasm"
        subprocess.run(["brotli", "-f", "-q", "11", str(module)], check=True)
        expected = module.with_suffix(".wasm.br").read_bytes()
        merge_wasm.merge(self.candidate, self.published, index_only=False)
        sidecar = module.with_suffix(".wasm.br")
        self.assertTrue(sidecar.exists(), "merge удалил новый Brotli уже опубликованной версии")
        self.assertEqual(sidecar.read_bytes(), expected)


    def prepare(self):
        merge_wasm.merge(self.candidate, self.published, index_only=False)
        subprocess.run(["sh", str(ROOT / "scripts/compress-wasm.sh"), str(self.candidate)], check=True)

    def immutable(self, root):
        return {str(p.relative_to(root)): p.read_bytes() for p in root.rglob("*")
                if p.is_file() and p.name != "index.json" and p.suffix in (".wasm", ".json")}

    def verify_encoded(self):
        originals = [p for p in self.candidate.rglob("*") if p.suffix in (".wasm", ".json")]
        self.assertEqual(len(originals), 7)
        for original in originals:
            with self.subTest(file=str(original)):
                self.assertEqual(gzip.decompress(Path(str(original) + ".gz").read_bytes()), original.read_bytes())
                decoded = subprocess.check_output(["brotli", "-d", "-c", str(original) + ".br"])
                self.assertEqual(decoded, original.read_bytes())

    def test_missing_and_corrupt_sidecars_rebuilt_for_all_versions(self):
        before = self.immutable(self.published)
        for root in (self.candidate, self.published):
            for module in root.rglob("*.wasm"):
                Path(str(module) + ".gz").write_bytes(b"corrupt gzip")
                Path(str(module) + ".br").write_bytes(b"corrupt brotli")
        # Старая версия приходит только из published, новая имеет другую дату.
        manifest = self.candidate / "0.63.0/manifest.json"
        manifest.write_text(manifest.read_text().replace("published", "candidate"))
        self.prepare()
        self.assertEqual(self.immutable(self.candidate), before)
        self.verify_encoded()

    def test_repeat_is_byte_identical(self):
        self.prepare()
        before = {str(p.relative_to(self.candidate)): p.read_bytes()
                  for p in self.candidate.rglob("*") if p.is_file()}
        self.prepare()
        self.assertEqual({str(p.relative_to(self.candidate)): p.read_bytes()
                          for p in self.candidate.rglob("*") if p.is_file()}, before)
        self.verify_encoded()

    def test_private_backup_becomes_readable_public_archive_without_source_changes(self):
        def snapshot(root):
            return {str(p.relative_to(root)): (stat.S_IMODE(p.stat().st_mode),
                                               p.read_bytes() if p.is_file() else None)
                    for p in [root, *root.rglob("*")]}

        for root in (self.candidate, self.published):
            for path in [root, *root.rglob("*")]:
                path.chmod(0o700 if path.is_dir() else 0o600)
        source = snapshot(self.published)
        parent_mode = stat.S_IMODE(self.root.stat().st_mode)
        unrelated = self.root / "private-note"
        unrelated.write_bytes(b"private")
        unrelated.chmod(0o600)

        merge_wasm.merge(self.candidate, self.published, index_only=False)
        payloads = {str(p.relative_to(self.candidate)): p.read_bytes()
                    for p in self.candidate.rglob("*") if p.is_file()}
        subprocess.run(["sh", str(ROOT / "scripts/compress-wasm.sh"), str(self.candidate)], check=True)

        for path in [self.candidate, *self.candidate.rglob("*")]:
            with self.subTest(path=str(path.relative_to(self.candidate))):
                self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o755 if path.is_dir() else 0o644)
        for name, data in payloads.items():
            self.assertEqual((self.candidate / name).read_bytes(), data)
        self.assertEqual(snapshot(self.published), source)
        self.assertEqual(stat.S_IMODE(self.root.stat().st_mode), parent_mode)
        self.assertEqual(stat.S_IMODE(unrelated.stat().st_mode), 0o600)
        self.assertEqual(unrelated.read_bytes(), b"private")
        self.verify_encoded()

    def test_valid_manifest_cannot_replace_published_module(self):
        module = self.candidate / "0.63.0/takt-export.wasm"
        module.write_bytes(module.read_bytes() + b"different")
        manifest = module.parent / "manifest.json"
        doc = json.loads(manifest.read_text())
        doc["export"].update(size=module.stat().st_size,
                             sha256=hashlib.sha256(module.read_bytes()).hexdigest())
        manifest.write_text(json.dumps(doc))
        with self.assertRaisesRegex(ValueError, "уже опубликован другой модуль"):
            self.prepare()

    def test_corrupt_published_payload_stops_before_compression(self):
        (self.published / "0.62.4/takt.wasm").write_bytes(b"wrong")
        with self.assertRaisesRegex(ValueError, "SHA-256 или размер"):
            self.prepare()

    def test_compressor_failure_is_not_accepted(self):
        import os
        bin_dir = self.root / "bin"
        bin_dir.mkdir()
        for name in ("gzip", "cmp", "chmod", "find", "sh", "mktemp", "rm"):
            (bin_dir / name).symlink_to(shutil.which(name))
        (bin_dir / "brotli").write_text("#!/bin/sh\nexit 0\n")
        (bin_dir / "brotli").chmod(0o755)
        result = subprocess.run(["/bin/sh", str(ROOT / "scripts/compress-wasm.sh"), str(self.candidate)],
                                env={**os.environ, "PATH": str(bin_dir)}, capture_output=True)
        self.assertNotEqual(result.returncode, 0, "Пустой результат декодирования был принят")

    def test_missing_compressor_stops_before_writing(self):
        import os
        bin_dir = self.root / "empty-bin"
        bin_dir.mkdir()
        result = subprocess.run(["/bin/sh", str(ROOT / "scripts/compress-wasm.sh"), str(self.candidate)],
                                env={**os.environ, "PATH": str(bin_dir)}, capture_output=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(b"brotli", result.stderr)
        self.assertFalse(list(self.candidate.rglob("*.gz")))


if __name__ == "__main__":
    unittest.main()

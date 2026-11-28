#!/usr/bin/env python3
"""Регрессии объединения неизменных WASM и подготовки кодирований."""
import gzip
import hashlib
import importlib.util
import json
import shutil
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


if __name__ == "__main__":
    unittest.main()

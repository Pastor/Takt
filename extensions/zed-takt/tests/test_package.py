"""Exercise artifact selection without recompiling Cargo dependencies in unit tests."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]


class Package(unittest.TestCase):
    def test_custom_target_artifact_wins_over_stale_default(self):
        for relative in [False, True]:
            with self.subTest(relative=relative), tempfile.TemporaryDirectory() as tmp:
                base = Path(tmp)
                root = base/'extension'
                shutil.copytree(ROOT, root, ignore=shutil.ignore_patterns('target', '__pycache__', 'Cargo.lock'))
                stale = root/'target/wasm32-wasip2/release/zed_takt.wasm'
                stale.parent.mkdir(parents=True); stale.write_bytes(b'stale')
                tools = base/'bin'; tools.mkdir()
                cargo = tools/'cargo'
                cargo.write_text('''#!/usr/bin/env python3
import json,os,pathlib
p=pathlib.Path(os.environ['CARGO_TARGET_DIR']).resolve()/'wasm32-wasip2/release/zed_takt.wasm'
p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(b'fresh-component')
print(json.dumps({'reason':'compiler-artifact','target':{'name':'zed_takt','kind':['cdylib']},'filenames':[str(p)]}))
''')
                cargo.chmod(0o755)
                target = 'custom-target' if relative else str(base/'custom-target')
                env = dict(os.environ, PATH=str(tools)+os.pathsep+os.environ['PATH'], CARGO_TARGET_DIR=target)
                result = subprocess.run(['bash', str(root/'scripts/package.sh'), str(base/'package')], env=env, capture_output=True, text=True)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual((base/'package/extension.wasm').read_bytes(), b'fresh-component')

import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / 'scripts/palettes.py'


class Profiles(unittest.TestCase):
    def run_installer(self, path, *args):
        return subprocess.run([sys.executable, str(SCRIPT), '--settings', str(path), *args],
                              capture_output=True, text=True)

    def test_two_independent_profiles_switch_restart_and_preserve_user_settings(self):
        with tempfile.TemporaryDirectory() as tmp:
            paths = [Path(tmp)/name/'settings.json' for name in ['first', 'second']]
            original = {'theme': {'mode': 'dark', 'light': 'My Light', 'dark': 'My Dark'},
                        'languages': {'Rust': {'semantic_tokens': 'combined'}},
                        'profiles': {'Personal': {'settings': {'vim_mode': True}}},
                        'global_lsp_settings': {'semantic_token_rules': [{'token_type': 'variable', 'foreground_color': '#123456'}]},
                        'theme_overrides': {'My Dark': {'editor.background': '#010203', 'syntax': {'keyword': {'color': '#abcdef'}}}}}
            for path in paths:
                path.parent.mkdir(); path.write_text('// own settings\n'+json.dumps(original)[:-1]+',}')
                result = self.run_installer(path)
                self.assertEqual(result.returncode, 0, result.stderr)
                saved = json.loads(path.read_text())
                for key in ['theme', 'global_lsp_settings']:
                    self.assertEqual(saved[key], original[key])
                self.assertEqual(saved['languages']['Rust'], original['languages']['Rust'])
                self.assertEqual(saved['languages']['Takt']['semantic_tokens'], 'full')
                self.assertEqual(saved['theme_overrides']['My Dark']['syntax']['keyword'], {'color': '#abcdef'})
                self.assertEqual(saved['theme_overrides']['My Dark']['syntax']['takt.keyword']['color'], '#e0b08a')
                self.assertEqual(saved['profiles']['Personal'], original['profiles']['Personal'])
                for profile in saved['profiles'].values():
                    self.assertNotIn('theme', profile['settings'])
                before = path.read_bytes()
                self.assertEqual(self.run_installer(path).returncode, 0)
                self.assertEqual(path.read_bytes(), before)
            untouched = paths[1].read_bytes()
            for choice, light, dark in [('a','#6a4a8c','#c58af9'), ('b','#315e8b','#9ebfdf'), ('c','#874b2a','#e0b08a')]:
                self.assertEqual(self.run_installer(paths[0], '--palette', choice).returncode, 0)
                saved = json.loads(paths[0].read_text())
                self.assertEqual(saved['theme_overrides']['My Light']['syntax']['takt.keyword']['color'], light)
                self.assertEqual(saved['theme_overrides']['My Dark']['syntax']['takt.keyword']['color'], dark)
                self.assertEqual(paths[1].read_bytes(), untouched)

    def test_theme_transition_refreshes_only_canonical_profiles(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)/'settings.json'
            original = {'theme': {'light': 'One Light', 'dark': 'One Dark'},
                        'global_lsp_settings': {'semantic_token_rules': [{'token_type': 'keyword', 'foreground_color': '#123456'}]},
                        'theme_overrides': {'Other Dark': {'syntax': {'keyword': {'color': '#abcdef'}}}},
                        'languages': {'Rust': {'semantic_tokens': 'combined'}}}
            path.write_text(json.dumps(original))
            self.assertEqual(self.run_installer(path).returncode, 0)
            previous = json.loads(path.read_text())
            args = ('--palette', 'b', '--light-theme', 'Other Light', '--dark-theme', 'Other Dark')
            changed = self.run_installer(path, *args)
            self.assertEqual(changed.returncode, 0, changed.stderr)
            saved = json.loads(path.read_text())
            for key in ['theme', 'global_lsp_settings']:
                self.assertEqual(saved[key], original[key])
            self.assertEqual(saved['languages']['Rust'], original['languages']['Rust'])
            self.assertEqual(saved['theme_overrides']['One Dark'], previous['theme_overrides']['One Dark'])
            self.assertEqual(saved['theme_overrides']['Other Dark']['syntax']['keyword'], {'color': '#abcdef'})
            self.assertEqual(saved['theme_overrides']['Other Dark']['syntax']['takt.keyword']['color'], '#9ebfdf')
            for profile in saved['profiles'].values():
                self.assertEqual(set(profile['settings']['theme_overrides']), {'Other Light', 'Other Dark'})
            before = path.read_bytes()
            self.assertEqual(self.run_installer(path, *args).returncode, 0)
            self.assertEqual(path.read_bytes(), before)
            # A modified generated profile is personal, even if just one color changed.
            name = next(iter(saved['profiles']))
            saved['profiles'][name]['settings']['theme_overrides']['Other Dark']['syntax']['takt.keyword']['color'] = '#123456'
            path.write_text(json.dumps(saved))
            before = path.read_bytes()
            self.assertNotEqual(self.run_installer(path, '--light-theme', 'Third Light', '--dark-theme', 'Third Dark').returncode, 0)
            self.assertEqual(path.read_bytes(), before)

    def test_explicit_user_semantic_off_and_overrides_remain_authoritative(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)/'settings.json'
            path.write_text(json.dumps({'theme': {'light': 'One Light', 'dark': 'One Dark'},
                                       'languages': {'Takt': {'semantic_tokens': 'off'}}}))
            self.assertEqual(self.run_installer(path).returncode, 0)
            self.assertEqual(json.loads(path.read_text())['languages']['Takt']['semantic_tokens'], 'off')

    def test_invalid_or_ambiguous_settings_are_never_changed(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)/'settings.json'
            for source in ['{broken}', '{"theme":"One Dark"}', '{"theme":{"light":"Same","dark":"Same"}}']:
                path.write_text(source)
                self.assertNotEqual(self.run_installer(path).returncode, 0)
                self.assertEqual(path.read_text(), source)
                self.assertEqual(list(path.parent.glob('*.bak*')), [])

    def test_jsonc_strings_are_not_mistaken_for_comments(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)/'settings.json'
            path.write_text('{/*x*/"url":"https://host/a/*b*/", "list":["x,}",],}')
            result = self.run_installer(path, '--light-theme', 'One Light', '--dark-theme', 'One Dark')
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(json.loads(path.read_text())['url'], 'https://host/a/*b*/')
            self.assertEqual(json.loads(path.read_text())['list'], ['x,}'])


if __name__ == '__main__':
    unittest.main()

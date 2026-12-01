"""Contract checks; native Zed acceptance is deliberately a separate check."""
import json
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]
CONTRACT = ROOT.parents[1] / 'editor/syntax-palettes.json'


class Palettes(unittest.TestCase):
    def test_packaged_contract_is_canonical(self):
        self.assertEqual(json.loads(CONTRACT.read_text()),
                         json.loads((ROOT / 'palettes/syntax-palettes.json').read_text()))

    def test_rules_are_language_local_with_specific_rules_first(self):
        rules = json.loads((ROOT / 'languages/takt/semantic_token_rules.json').read_text())
        self.assertEqual(rules[0]['token_modifiers'], ['port'])
        self.assertEqual(rules[1]['token_modifiers'], ['readonly'])
        for rule in rules:
            self.assertTrue(rule['style'][0].startswith('takt.'))
            self.assertNotIn('foreground_color', rule)
        by_type = {r['token_type']: r for r in rules if not r.get('token_modifiers')}
        self.assertEqual(by_type['enumMember']['style'][0], 'takt.constant')
        self.assertEqual(by_type['parameter']['style'][0], 'takt.parameter')



if __name__ == '__main__':
    unittest.main()

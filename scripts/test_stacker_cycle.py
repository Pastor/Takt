#!/usr/bin/env python3
"""Приёмочные проверки цикла вил; ожидания не снимаются с трассы модели."""
import json
from pathlib import Path
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
PROJECT = ROOT / 'examples/projects/stacker-source'
SIM = ROOT / 'target/precheck/debug/takt-sim'


class StackerCycleTest(unittest.TestCase):
    def test_authored_scenarios_and_all_state_interlocks(self):
        from verify_stacker_cycle import verify_scenarios
        verify_scenarios(json.loads((PROJECT / 'takt-project.json').read_text()))

    def test_no_success_before_retraction_feedback(self):
        # На старой модели датчик груза немедленно поднимает lift_done.
        # Новый интерфейс обязан отдельно принимать подтверждения положения.
        steps = [
            {'in_ports': {'task_valid': False, 'task_type': 0, 'task_stack_no': 5,
                          'task_row_no': 3, 'task_section_no': 7,
                          'pos_stack': 0, 'pos_row': 0, 'pos_section': 0,
                          'sense_loaded': False, 'sense_at_charge': True,
                          'sense_battery_low': False, 'sense_fork_retracted': True,
                          'sense_fork_extended': False, 'pos_lift': 0, 'fault_reset': False}},
            {'in_ports': {'task_valid': True}}, {},
            {'in_ports': {'pos_row': 1, 'pos_section': 1, 'sense_at_charge': False}},
            {},
            {'in_ports': {'sense_fork_retracted': False, 'sense_fork_extended': True}},
            {'in_ports': {'pos_lift': 1, 'sense_loaded': True}},
            {'in_ports': {'sense_fork_extended': False},
             'guard': {'out': {'cmd_move_enable': False}, 'vars': {'lift_done': False}}},
            {'guard': {'out': {'cmd_move_enable': False}, 'vars': {'lift_done': False}}},
        ]
        with tempfile.TemporaryDirectory() as tmp:
            scenario = Path(tmp) / 'retraction.json'
            scenario.write_text(json.dumps(steps))
            run = subprocess.run([str(SIM), str(PROJECT / 'stacker.takt'), '-s', str(scenario)],
                                 capture_output=True, text=True)
        self.assertEqual(run.returncode, 0, run.stderr + run.stdout)


if __name__ == '__main__':
    unittest.main()

"""Геометрия учебного склада TAKT-792 и независимые ожидания проезда.

X меняется только на поперечном проезде Y=0. Вдоль штабеля меняется Y,
после остановки в плане — Z. Один шаг изменяет одну координату на единицу.
Это сценарная модель привода; контроллер по-прежнему выдаёт конечную цель.
"""
from copy import deepcopy
from pathlib import Path
import json
import re
import zipfile


def ensure_project(root=None):
    """Развернуть исходники из отслеживаемого ZIP в игнорируемую рабочую папку.

    Существующую папку не переписываем: в ней могут быть авторские правки.
    generated/ и media/ здесь не нужны — это вход компилятора, не выгрузка.
    """
    root = Path(root) if root is not None else Path(__file__).resolve().parents[1]
    source = root / 'examples/projects/stacker-source'
    if source.is_dir():
        return source
    project = root / 'examples/projects/stacker'
    if project.exists():
        return project
    with zipfile.ZipFile(root / 'examples/projects/stacker-project.zip') as archive:
        manifest = archive.read('takt-project.json')
        names = [entry['name'] for entry in json.loads(manifest)['files']]
        if not all(re.fullmatch(r'[A-Za-z_][A-Za-z0-9_.-]{0,63}', name) for name in names):
            raise ValueError('Недопустимое имя исходника в архиве штабелятора')
        sources = {name: archive.read('src/' + name) for name in names}
    project.mkdir(parents=True)
    (project / 'takt-project.json').write_bytes(manifest)
    for name, data in sources.items():
        (project / name).write_bytes(data)
    return project

POSITION = ('pos_stack', 'pos_section', 'pos_row')
# Позиционный формат симулятора использует алфавитный порядок, не декларации.
OUTPUTS = tuple(sorted(('cmd_target_stack', 'cmd_target_row', 'cmd_target_section',
                       'cmd_fork', 'cmd_ack', 'cmd_done', 'cmd_aborted', 'cmd_reject')))


def route(start, end):
    """Все показания пути, кроме стартового; последнее равно end."""
    p = list(start)
    points = []

    def axis(index, value):
        while p[index] != value:
            p[index] += 1 if value > p[index] else -1
            points.append(p.copy())

    if p[0] != end[0]:
        axis(1, 0)
        axis(0, end[0])
    axis(1, end[1])
    axis(2, end[2])
    return points


def travel_expectation(previous, inputs):
    """Ожидания нового такта выводятся из авторского предыдущего guard.

    Привод ещё не прибыл: движение и вилы не меняют состояние/выходы.
    При аварийном возврате приёмник может обработать уже выданную отмену.
    Никакие ожидаемые значения не берутся из фактической трассы симулятора.
    """
    guard = deepcopy(previous['guard'])
    if isinstance(guard['out'], dict):
        guard['out'] = [guard['out'][key] for key in OUTPUTS]
    states = previous['_states'].copy()
    assert states[1].startswith('Moving') or states[1] == 'EmergencyCharge', states
    if states[0] == 'TaskActive' and guard['vars']['movement_result']:
        states[0] = 'WaitingForRelease'
        guard['vars']['busy'] = 0
    elif states[0] == 'WaitingForRelease' and not inputs['task_valid']:
        states[0] = 'WaitingForTask'
    return {'guard': guard, '_states': states}

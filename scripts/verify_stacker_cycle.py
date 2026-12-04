#!/usr/bin/env python3
"""Независимые проверки фактической трассы полного цикла штабелятора."""
import json
from pathlib import Path
import re
import subprocess

ROOT = Path(__file__).resolve().parents[1]
PROJECT = ROOT/'examples/projects/stacker-source'
SIM = ROOT/'target/precheck/debug/takt-sim'
LINE = re.compile(r'Шаг\s+(\d+)(?: \([^)]*\))?:\s+\[([^\]]+)\]\s+in:(.*?)\s+out:(.*?)\s+vars:(.*)')


def values(text):
    return {k: (v == 'true' if v in ('true', 'false') else int(v))
            for k, v in re.findall(r'(\w+)=(true|false|-?\d+)', text)}


def verify_scenarios(manifest):
    visited=set();steps=0;negative=0;compared=0
    for entry in manifest['files']:
        if entry['kind']!='scenario':continue
        name=entry['name'];scenario=json.loads((PROJECT/name).read_text())
        result=subprocess.run([str(SIM),str(PROJECT/'stacker.takt'),'-s',str(PROJECT/name)],capture_output=True,text=True)
        failure=scenario[-1].get('_failure')
        assert result.returncode==(1 if failure else 0),(name,result.stderr)
        if failure:
            # _failure сохраняет смысловую метку проверки для каталога сценариев.
            # Короткий Guard (: условие;) безымянный: SIM-025 не содержит метку.
            assert 'нарушен инвариант (SIM-025)' in result.stderr,(name,failure,result.stderr)
            assert f'на шаге {len(scenario)}:' in result.stderr,(name,result.stderr)
            negative+=1
        else:
            assert not result.stderr.strip(),(name,result.stderr)
        frames=[m for m in LINE.finditer(result.stdout)]
        assert len(frames)==len(scenario)-bool(failure),(name,len(frames),len(scenario))
        previous=None
        for step,m in zip(scenario,frames):
            n=int(m[1]);states=m[2].split(', ');i=values(m[3]);o=values(m[4]);v=values(m[5]);visited.update(states)
            assert set(step.get('_expect',[]))<=set(states),(name,n,step.get('_expect'),states)
            # Интерлоки проверяются по реальной обратной связи на КАЖДОМ такте,
            # независимо от частных ожидаемых значений JSON и Guard модели.
            if o['cmd_move_enable']:
                assert i['sense_fork_retracted']==1 and i['sense_fork_extended']==0,(name,n,'вилы не убраны')
                assert not v['lift_busy'] and not v['lift_error'],(name,n,'активный/неисправный подъёмник')
                assert not o['cmd_lift_enable'] and not o['cmd_fork_enable'],(name,n,'совмещены приводы')
                assert i['sense_loaded']==i['pos_lift'],(name,n,'высота груза')
            if v['lift_done']:
                assert i['sense_fork_retracted'] and not i['sense_fork_extended'],(name,n,'ложное подтверждение')
                assert not o['cmd_move_enable'] and not o['cmd_fork_enable'],(name,n,'подтверждение в движении')
            if o['cmd_done']:
                assert not i['sense_loaded'] and not i['pos_lift'] and i['sense_fork_retracted'],(name,n,'ложный успех')
                assert not o['cmd_aborted'] and not o['cmd_fault'],(name,n,'успех при аварии')
            if 'LiftFault' in states:
                assert not o['cmd_lift_enable'] and not o['cmd_fork_enable'],(name,n,'привод при ошибке')
            if 'MovementFault' in states:
                assert not o['cmd_move_enable'] and not o['cmd_done'] and o['cmd_aborted'],(name,n,'движение при ошибке')
            if previous:
                pi,po=previous
                delta=[abs(i[k]-pi[k]) for k in ('pos_stack','pos_section','pos_row')]
                # Guard-сценарии о смещении обрываются до этой строки.
                assert sum(delta)<=1,(name,n,'скачок координат')
                if delta[0]:assert not i['pos_section'] and not pi['pos_section'],(name,n,'X вне прохода')
                if sum(delta):assert po['cmd_move_enable'],(name,n,'сценарный привод игнорирует блокировку')
                if i['pos_lift']!=pi['pos_lift'] and i['pos_lift']<=1:
                    # Ручное восстановление после аварии обозначено fault_reset
                    # или внешним снятием аварийного груза на зарядке.
                    recovery=i['fault_reset'] or (i['sense_at_charge'] and pi['sense_loaded'] and not i['sense_loaded'])
                    assert po['cmd_lift_enable'] or recovery,(name,n,'ход Z без разрешения')
            previous=(i,o);steps+=1;compared+=len(step['guard']['out'])+len(step['guard'].get('vars',{}))
    source=(PROJECT/'stacker.takt').read_text()
    declared=set(re.findall(r'^    (?:start|state) (\w+)\s*\{',source,re.M))
    assert visited==declared,('непокрытые состояния',declared-visited,'неизвестные',visited-declared)
    print(f'Сценарии: {48-negative} успешных, {negative} ожидаемых Guard; {steps} тактов; {compared} частных сравнений; {len(visited)}/{len(declared)} состояний')
    return visited


if __name__=='__main__':verify_scenarios(json.loads((PROJECT/'takt-project.json').read_text()))

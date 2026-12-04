#!/usr/bin/env python3
"""Авторские сценарии TAKT-816: планируем входы и ожидания, не читаем трассу.

Запуск обновляет только исходники сценариев и манифест. Симулятор вызывается
отдельной проверкой; его результаты никогда не становятся ожиданиями.
"""
from copy import deepcopy
import json
import re
from pathlib import Path
from stacker_routes import route, POSITION

ROOT = Path(__file__).resolve().parents[1]
PROJECT = ROOT / 'examples/projects/stacker-source'
INITIAL = dict(task_valid=0, task_type=0, task_stack_no=5, task_row_no=3,
               task_section_no=7, pos_stack=0, pos_row=0, pos_section=0,
               sense_loaded=0, sense_at_charge=1, sense_battery_low=0,
               sense_fork_retracted=1, sense_fork_extended=0, pos_lift=0,
               fault_reset=0)


class Scenario:
    def __init__(self, **initial):
        self.inputs = INITIAL | initial
        self.steps = []
        self.tick(self.inputs, out={'cmd_move_enable': 0, 'cmd_done': 0},
                  states=['MovementIdle'], note='Инициализация')

    def tick(self, inputs=None, out=None, vars=None, states=None, note='Ожидание обратной связи', failure=None):
        self.inputs.update(inputs or {})
        step = {'_step': note, 'in_ports': deepcopy(inputs or {}),
                'guard': {'out': {'cmd_done': 0} | (out or {})}}
        if vars:
            step['guard']['vars'] = vars
        if states:
            step['_expect'] = states
        if failure:
            step['_failure'] = failure
            step.pop('guard')
        self.steps.append(step)
        return self

    def hold(self, count, **kwargs):
        for _ in range(count):
            self.tick(**kwargs)
        return self

    def dispatch(self, kind=0, cell=(5, 7, 3)):
        x, y, z = cell
        self.tick(dict(task_valid=1, task_type=kind, task_stack_no=x,
                       task_section_no=y, task_row_no=z),
                  out={'cmd_ack': 1, 'cmd_move_enable': 0}, states=['DispatchMove'], note='Приём задания')
        moving = 'MovingToPickup' if kind == 0 else 'MovingToStorage'
        self.tick(out={'cmd_ack': 0, 'cmd_move_enable': 1}, states=[moving], note='Начало маршрута')
        return self

    def travel(self, end, arrival, **intermediate):
        points = route(tuple(self.inputs[k] for k in POSITION), end)
        if not points:
            points = [end]
        for i, point in enumerate(points):
            inputs = dict(zip(POSITION, point)) | {'sense_at_charge': int(tuple(point) == (0, 0, 0))}
            inputs.update(intermediate)
            last = i == len(points)-1
            self.tick(inputs, out={'cmd_move_enable': 0 if last else 1},
                      states=[arrival] if last else None, note='Прибытие' if last else 'Шаг маршрута')
        return self

    def extend(self, delay=0):
        self.tick(out={'cmd_move_enable': 0, 'cmd_fork': 1, 'cmd_fork_enable': 1},
                  states=['ForkExtending'], note='Выдвижение: ход Z в исходной точке')
        self.hold(delay, inputs={'sense_fork_retracted': 0, 'sense_fork_extended': 0},
                  out={'cmd_move_enable': 0}, states=['ForkExtending'], note='Вилы ещё не выдвинуты')
        self.tick({'sense_fork_retracted': 0, 'sense_fork_extended': 1},
                  out={'cmd_move_enable': 0, 'cmd_lift_enable': 1, 'cmd_fork_enable': 0},
                  states=['LiftTransferring'], note='Подтверждено выдвижение, технологический ход Z')
        return self

    def transfer(self, loaded, delay=0):
        self.hold(delay, out={'cmd_move_enable': 0, 'cmd_lift_enable': 1},
                  states=['LiftTransferring'], note='Ожидание высоты и датчика груза')
        self.tick({'pos_lift': loaded, 'sense_loaded': loaded},
                  out={'cmd_move_enable': 0, 'cmd_fork': 0, 'cmd_fork_enable': 1, 'cmd_lift_enable': 0},
                  vars={'lift_done': 0}, states=['ForkRetracting'], note='Ход Z и передача груза подтверждены, убрать вилы')
        return self

    def retract(self, delay=0):
        self.hold(delay, inputs={'sense_fork_extended': 0, 'sense_fork_retracted': 0},
                  out={'cmd_move_enable': 0, 'cmd_fork': 0}, vars={'lift_done': 0},
                  states=['ForkRetracting'], note='Команда уборки не равна подтверждению')
        self.tick({'sense_fork_extended': 0, 'sense_fork_retracted': 1},
                  out={'cmd_move_enable': 0, 'cmd_fork_enable': 0}, vars={'lift_done': 1},
                  states=['LiftDone'], note='Подтверждён возврат вил')
        return self

    def operation(self, loaded, delay=0):
        return self.extend(delay).transfer(loaded, delay).retract(delay)

    def start_carry(self, kind):
        self.tick(out={'cmd_move_enable': 1}, vars={'lift_done': 0},
                  states=['MovingToCell' if kind == 0 else 'MovingToDropoff', 'LiftIdle'], note='Перевозка разрешена после подтверждения возврата')
        return self

    def finish(self, release=True):
        self.tick(out={'cmd_done': 1, 'cmd_move_enable': 0}, states=['TaskCompleting'], note='Полный цикл завершён')
        self.tick({'task_valid': 0} if release else {}, out={'cmd_done': 0, 'cmd_move_enable': 1}, states=['ReturningToCharge'], note='Возврат на зарядку')
        self.travel((0, 0, 0), 'MovementIdle')
        self.hold(2, out={'cmd_move_enable': 0})
        return self

    def job(self, kind=0, cell=(5, 7, 3), delay=0, release=True):
        self.dispatch(kind, cell)
        self.travel((0, 1, 1) if kind == 0 else cell, 'LiftPositioning')
        self.operation(1, delay).start_carry(kind)
        self.travel(cell if kind == 0 else (11, 1, 1), 'LiftPositioning')
        self.operation(0, delay).finish(release)
        return self

    def grip_start(self, cell=(5, 7, 3)):
        return self.dispatch(0, cell).travel((0, 1, 1), 'LiftPositioning')

    def fault(self, count=22, lift=True, code=None):
        self.hold(count, out={'cmd_move_enable': 0}, note='Истечение времени ожидания')
        self.tick(out={'cmd_move_enable': 0, 'cmd_aborted': 1, 'cmd_fault': (code if code is not None else (2 if lift else 10))},
                  states=['MovementFault'], note='Ошибка зафиксирована, успех запрещён')
        return self


def cases():
    result = {}
    def add(name, s):
        result['stacker_' + name + '.json'] = s.steps

    add('01_inbound', Scenario().job())
    add('02_outbound', Scenario().job(1))
    add('03_roundtrip', Scenario().job().job(1))
    for name, kind in [('04_inbound_corners', 0), ('05_outbound_corners', 1)]:
        s=Scenario()
        for cell in [(1,1,1),(10,20,10),(1,20,10),(10,1,1)]: s.job(kind,cell)
        add(name,s)
    add('06_axis_routes', Scenario().job(cell=(10,20,10)).job(1,(1,20,1)))
    s=Scenario().grip_start();s.tick({'task_type':1,'task_row_no':10,'task_stack_no':10}, out={'cmd_move_enable':0},vars={'tgt_row':3,'tgt_stack':5},states=['ForkExtending']);s.tick({'sense_fork_retracted':0,'sense_fork_extended':1},states=['LiftTransferring']);s.transfer(1).retract().start_carry(0).travel((5,7,3),'LiftPositioning').operation(0).finish();add('07_busy_updates',s)
    s=Scenario().job(release=False);s.hold(4,out={'cmd_ack':0,'cmd_move_enable':0},states=['WaitingForRelease','MovementIdle']);s.tick({'task_valid':0});s.hold(2);s.job();add('08_held_request',s)
    s=Scenario().job().job(1);add('09_request_edges',s)
    s=Scenario()
    for cell in [(0,1,1),(11,1,1),(1,0,1),(1,21,1),(1,1,0),(1,1,11)]:
        x,y,z=cell;s.hold(2);s.tick({'task_valid':1,'task_stack_no':x,'task_row_no':z,'task_section_no':y},out={'cmd_reject':1,'cmd_move_enable':0},states=['RejectingTask']);s.tick({'task_valid':0},out={'cmd_reject':0})
    add('10_invalid_addresses',s)
    s=Scenario(sense_loaded=1,pos_lift=1);s.hold(2);s.tick({'task_valid':1},out={'cmd_move_enable':0,'cmd_ack':0,'cmd_reject':1},states=['RejectingTask']);add('11_initial_load',s)
    s=Scenario();s.tick({'sense_battery_low':1},states=['AbortWaiting'],out={'cmd_aborted':1,'cmd_move_enable':0});s.tick(states=['EmergencyCharge']);s.tick({'sense_battery_low':0},states=['MovementIdle']);add('12_low_battery_idle',s)
    for name,kind in [('13_inbound_abort',0),('14_outbound_abort',1)]:
        s=Scenario().dispatch(kind);s.tick({'sense_battery_low':1},out={'cmd_aborted':1,'cmd_move_enable':0},states=['AbortWaiting']);s.tick(states=['EmergencyCharge']);s.tick({'sense_battery_low':0,'task_valid':0});s.hold(3);add(name,s)
    s=Scenario().dispatch();s.hold(5,out={'cmd_move_enable':1},states=['MovingToPickup']);s.travel((0,1,1),'LiftPositioning').operation(1).start_carry(0).travel((5,7,3),'LiftPositioning').operation(0).finish();add('15_partial_position',s)
    add('16_delayed_grip',Scenario().job(delay=3))
    add('17_delayed_release',Scenario().job(1,delay=3))
    s=Scenario();s.tick({'task_valid':1,'sense_battery_low':1},out={'cmd_ack':0,'cmd_move_enable':0,'cmd_aborted':1},states=['AbortWaiting']);add('18_battery_priority',s)
    s=Scenario()
    for n in range(6): s.job(n%2,((n%10)+1,(n%20)+1,(n%10)+1))
    add('19_long_shift',s)
    s=Scenario().grip_start().extend().transfer(1).retract();s.tick({'sense_battery_low':1,'task_valid':0},states=['AbortWaiting']);s.tick(states=['EmergencyCharge']);s.tick({'sense_battery_low':0});s.travel((0,0,0),'MovementIdle');s.hold(3,out={'cmd_move_enable':0,'cmd_ack':0});s.tick({'sense_loaded':0,'pos_lift':0});s.hold(2);s.job();add('20_loaded_recovery',s)
    for name,port,value,failure in [('21_bad_stack','pos_stack',12,'SensorStackRange'),('22_bad_row','pos_row',11,'SensorRowRange'),('23_bad_section','pos_section',21,'SensorSectionRange'),('24_false_charge','pos_stack',1,'ChargeSensorConsistent')]:
        s=Scenario();s.tick({port:value},failure=failure,note='Неверный датчик: ожидается Guard');add(name,s)
    for name,kind in [('25_lost_load',0),('26_lost_load',1)]:
        s=Scenario().dispatch(kind).travel((0,1,1) if kind==0 else (5,7,3),'LiftPositioning').operation(1).start_carry(kind);s.tick({'sense_loaded':0},out={'cmd_move_enable':0,'cmd_aborted':1},states=['MovementFault']);add(name,s)
    for name,kind,failure in [('27_pickup_drift',0,'HoldWaitingForkAtPickup'),('28_cell_drift',1,'HoldWaitingForkAtStorage')]:
        s=Scenario().dispatch(kind).travel((0,1,1) if kind==0 else (5,7,3),'LiftPositioning');s.tick({'pos_row':2},failure=failure,note='Смещение во время работы вил: ожидается Guard');add(name,s)
    s=Scenario().grip_start().extend();s.tick({'sense_fork_extended':0});s.fault(code=1);add('29_extension_sensor_loss',s)
    s=Scenario().grip_start();s.tick(states=['ForkExtending']);s.tick({'sense_fork_retracted':0});s.fault();add('30_extension_timeout',s)
    s=Scenario().grip_start().extend();s.fault();add('31_transfer_timeout',s)
    s=Scenario().grip_start().extend().transfer(1);s.tick({'sense_fork_extended':0});s.fault();add('32_retraction_timeout',s)
    s=Scenario().grip_start().extend();s.tick({'pos_lift':1},out={'cmd_move_enable':0},states=['LiftTransferring']);s.fault();add('33_load_sensor_timeout',s)
    s=Scenario().grip_start();s.tick({'pos_lift':1},states=['LiftPositioning']);s.fault();add('34_position_timeout',s)
    s=Scenario().grip_start().extend().transfer(1).retract(delay=5).start_carry(0);add('35_delayed_retraction',s)
    s=Scenario().grip_start();s.tick({'sense_fork_extended':1},out={'cmd_move_enable':0},states=['LiftFault']);s.tick(out={'cmd_aborted':1,'cmd_move_enable':0},states=['MovementFault']);add('36_contradictory_sensors',s)
    s=Scenario().dispatch();s.tick({'sense_fork_retracted':0},out={'cmd_move_enable':0},states=['MovementFault']);add('37_motion_interlock',s)
    s=Scenario().dispatch();s.hold(80);s.tick(out={'cmd_move_enable':0,'cmd_aborted':1,'cmd_fault':10},states=['MovementFault']);add('38_motion_timeout',s)
    for name,phase in [('39_cancel_position','position'),('40_cancel_extension','extend'),('41_cancel_transfer','transfer'),('42_cancel_retraction','retract')]:
        s=Scenario().grip_start()
        if phase in ('extend','transfer','retract'): s.tick(states=['ForkExtending'])
        if phase in ('transfer','retract'): s.tick({'sense_fork_retracted':0,'sense_fork_extended':1},states=['LiftTransferring'])
        if phase=='retract':s.transfer(1)
        s.tick({'sense_battery_low':1,'task_valid':0},out={'cmd_move_enable':0,'cmd_aborted':1},vars={'lift_done':0},states=['AbortWaiting'])
        if phase=='transfer':s.transfer(1)
        s.tick({'sense_fork_extended':0,'sense_fork_retracted':1},out={'cmd_move_enable':0},vars={'lift_done':0},states=['LiftCancelled'])
        s.hold(2);add(name,s)
    s=Scenario().grip_start();s.tick(states=['ForkExtending']);s.tick({'sense_fork_retracted':0});s.fault();s.tick({'fault_reset':1,'task_valid':0},out={'cmd_move_enable':0},states=['LiftFault','MovementFault']);s.tick({'sense_fork_retracted':1},out={'cmd_move_enable':0},states=['LiftIdle']);s.hold(2);s.tick({'fault_reset':0});s.travel((0,0,0),'MovementIdle');s.hold(3);s.job();add('43_fault_reset',s)
    s=Scenario().grip_start().extend().transfer(1);s.tick({'sense_loaded':0},states=['LiftFault']);s.tick(out={'cmd_move_enable':0,'cmd_aborted':1},states=['MovementFault']);add('44_load_loss_retracting',s)
    s=Scenario().dispatch();s.travel((0,1,1),'LiftPositioning');s.tick({'pos_lift':2},states=['LiftFault']);s.tick(out={'cmd_move_enable':0,'cmd_aborted':1},states=['MovementFault']);add('45_invalid_lift_position',s)
    s=Scenario().grip_start().extend().transfer(1).retract();s.tick({'task_valid':0},states=['MovingToCell']);s.travel((5,7,3),'LiftPositioning');s.extend();s.hold(22);s.tick(out={'cmd_move_enable':0,'cmd_fault':2,'cmd_aborted':1},states=['MovementFault']);add('46_release_timeout',s)
    s=Scenario().grip_start();s.tick(states=['ForkExtending']);s.hold(19, inputs={'sense_fork_retracted':0},states=['ForkExtending']);s.tick({'sense_fork_extended':1},states=['LiftTransferring']);add('47_confirmation_deadline',s)
    s=Scenario().grip_start();s.tick(states=['ForkExtending']);s.hold(20, inputs={'sense_fork_retracted':0});s.tick({'sense_fork_extended':1},out={'cmd_move_enable':0},states=['LiftFault']);add('48_confirmation_too_late',s)
    return result


def write():
    all_cases = cases()
    for name, steps in all_cases.items():
        flags=set(re.findall(r'^(?:in|out|var) (\w+): bool\b', (PROJECT/'stacker.takt').read_text(), re.M))
        for step in steps:
            if step.get('_step') == 'Движение по соседнему узлу':
                step['_step'] = 'Шаг маршрута'
            if step.get('in_ports') == {}:
                step.pop('in_ports')
            for group in (step.get('in_ports', {}), step.get('guard', {}).get('out', {}), step.get('guard', {}).get('vars', {})):
                for key, value in group.items():
                    if key in flags:
                        group[key]=bool(value)
        (PROJECT/name).write_text(json.dumps(steps,ensure_ascii=False,separators=(',',':'))+'\n')
    manifest=json.loads((PROJECT/'takt-project.json').read_text())
    manifest['files']=[x for x in manifest['files'] if x['kind']!='scenario']+[
        {'name':n,'kind':'scenario'} for n in sorted(all_cases)]
    manifest['takt_lang']='0.70.1'
    manifest['generated_target']=None
    manifest['description']='Полный учебный цикл штабелятора TAKT-816: подъём, вилы, подтверждения, блокировки и таймауты.'
    manifest['main_scenario']='stacker_03_roundtrip.json'
    manifest['run_frequencies']={n:10 for n in all_cases}
    manifest['run_delays']={n:0.3 for n in all_cases}
    manifest['run_watch']['stacker.takt'] += [n for n in ['cmd_move_enable','cmd_lift_target','cmd_lift_enable','cmd_fork_enable','cmd_fault'] if n not in manifest['run_watch']['stacker.takt']]
    (PROJECT/'takt-project.json').write_text(json.dumps(manifest,ensure_ascii=False,separators=(',',':'))+'\n')
    print(f'{len(all_cases)} сценариев, {sum(map(len,all_cases.values()))} тактов')

if __name__=='__main__':write()

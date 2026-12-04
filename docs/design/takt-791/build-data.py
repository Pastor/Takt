#!/usr/bin/env python3
"""Вход макета: реальные отсчёты 28 сценариев, без подмены ожиданий трассой."""
import hashlib,json,re,subprocess,sys
from pathlib import Path
ROOT=Path(__file__).resolve().parents[3]
sys.path.insert(0,str(ROOT/'scripts'))
from stacker_routes import ensure_project
P=ensure_project(ROOT)
BIN=ROOT/'target/precheck/debug/takt-sim'
DATA=[]
manifest=json.loads((P/'takt-project.json').read_text())
titles=dict(re.findall(r'^\| \[([^\]]+)\]\([^)]+\) \| \d+ \| ([^|]+) \|', (P/'README.md').read_text(),re.M))
for path in sorted(P.glob('stacker_*.json')):
    steps=json.loads(path.read_text())
    hz=manifest['run_frequencies'][path.name]
    run=subprocess.run([str(BIN),str(P/'stacker.takt'),'-s',str(path),'--tick-hz',str(hz)],capture_output=True,text=True)
    failure=steps[-1].get('_failure')
    assert run.returncode==(1 if failure else 0),(path,run.stderr)
    if failure:assert f"'{failure}' (SIM-025)" in run.stderr
    frames=[]
    for line in run.stdout.splitlines():
        m=re.match(r'Шаг\s+(\d+).*?\[([^\]]+)\]\s+in:(.*?)\s+out:(.*?)\s+vars:(.*)',line)
        if not m:continue
        read=lambda text:{key:int(value) for key,value in re.findall(r'(\w+)=(-?\d+)',text)}
        i,o,v=read(m[3]),read(m[4]),read(m[5]);n=int(m[1])
        frames.append(dict(n=n,ms=(n-1)*1000/hz,p=[i['pos_stack'],i['pos_section'],i['pos_row']],
          target=[o['cmd_target_stack'],o['cmd_target_section'],o['cmd_target_row']],
          load=i['sense_loaded'],fork=o['cmd_fork'],low=i['sense_battery_low'],
          ack=o['cmd_ack'],done=o['cmd_done'],abort=o['cmd_aborted'],reject=o['cmd_reject'],
          busy=v['busy'],op=v['lift_op'],forkRetracted=i['sense_fork_retracted'],forkExtended=i['sense_fork_extended'],lift=i['pos_lift'],moveEnable=o['cmd_move_enable'],driveFault=o['cmd_fault'],states=m[2].split(', '),note=steps[n-1].get('_step','Промежуточный отсчёт проезда')))
    assert len(frames)==len(steps)-(1 if failure else 0),path
    if failure:
        f=dict(frames[-1]);inp=steps[-1].get('in_ports',{})
        f.update(n=len(steps),ms=(len(steps)-1)*1000/hz,fault=failure,note=steps[-1]['_step'],
          received=[inp.get('pos_stack',f['p'][0]),inp.get('pos_section',f['p'][1]),inp.get('pos_row',f['p'][2])])
        frames.append(f)
    DATA.append(dict(id=path.stem.removeprefix('stacker_'),file=path.name,
       title=titles[path.name].strip(),failure=failure,frames=frames))
text='window.STACKER_MODEL_SHA256='+json.dumps(hashlib.sha256((P/'stacker.takt').read_bytes()).hexdigest())+';\nwindow.STACKER_SCENARIOS='+json.dumps(DATA,ensure_ascii=False,separators=(',',':'))+';\n'
(Path(__file__).parent/'trace-data.js').write_text(text)
print(len(DATA),'scenarios;',sum(len(x['frames']) for x in DATA),'frames;',len(text.encode()),'bytes')

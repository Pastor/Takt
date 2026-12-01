import json,os,pathlib,shutil,signal,subprocess,time
base=pathlib.Path('/private/tmp/takt774-runtime')
root=pathlib.Path('/Users/pastor/.codex/worktrees/6a9d/Takt')
results=[]
for label,palette,appearance,profile in [('default-c-dark',None,'dark','one'),('a-dark','a','dark','one'),('a-restart',None,'dark','one'),('b-light','b','light','two'),('b-restart',None,'light','two')]:
    data=base/profile; config=data/'config/settings.json'; config.parent.mkdir(parents=True,exist_ok=True)
    package=data/'extensions/installed/takt'
    if not package.exists():
        shutil.copytree('/private/tmp/takt774-package',package)
        s={'theme':{'mode':appearance,'light':'One Light','dark':'One Dark'},'telemetry':{'diagnostics':False,'metrics':False},'auto_update':False,'session':{'trust_all_worktrees':True},'lsp':{'takt-lsp':{'binary':{'path':str(base/'lsp-proxy.py')}}}}
        config.write_text(json.dumps(s))
    command=['python3',str(root/'extensions/zed-takt/scripts/palettes.py'),'--settings',str(config)]
    if palette:command+=['--palette',palette]
    if label.endswith('restart'):
        pass
    else:
        subprocess.run(command,check=True,stdout=subprocess.DEVNULL)
    wire=base/'lsp-wire.jsonl';wire.write_text('')
    log=base/(label+'.log')
    with log.open('w') as output:
        proc=subprocess.Popen(['sandbox-exec','-f',str(base/'sandbox.sb'),'/usr/bin/env','ZED_STATELESS=1','RUST_LOG=info','CFFIXED_USER_HOME='+str(base/'home'),'/Applications/Zed.app/Contents/MacOS/zed','--user-data-dir',str(data),str(base/'project/roles.takt')],stdout=output,stderr=subprocess.STDOUT,start_new_session=True)
        try:
            rows=[]
            for _ in range(120):
                time.sleep(.1)
                try:rows=[json.loads(x) for x in wire.read_text().splitlines()]
                except json.JSONDecodeError:continue
                if any(r['direction']=='from-server' and r['message'].get('id')==2 and 'result' in r['message'] for r in rows):break
            token=next((r['message']['result'] for r in rows if r['direction']=='from-server' and r['message'].get('id')==2),None)
            result={'case':label,'nativeTokens':len(token['data'])//5 if token else None,'nativeRenderedFrame':'Rendered first frame' in log.read_text(),'settingsKeyword':json.loads(config.read_text())['theme_overrides'][('One Dark' if appearance=='dark' else 'One Light')]['syntax']['takt.keyword']['color'],'errors':[x for x in log.read_text().splitlines() if 'Failed to load extension: takt' in x or 'failed to parse semantic token rules' in x]}
            results.append(result)
            (base/(label+'-wire.json')).write_text(json.dumps(rows,indent=2))
        finally:
            os.killpg(proc.pid,signal.SIGTERM)
            proc.wait(timeout=8)
(base/'native-results.json').write_text(json.dumps(results,indent=2))
print(json.dumps(results,indent=2))

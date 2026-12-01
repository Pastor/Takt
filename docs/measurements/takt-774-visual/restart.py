import subprocess,os,json,pathlib,signal,sys
b=pathlib.Path('/private/tmp/takt774-visual')
if (b/'process.json').exists():
    pid=json.loads((b/'process.json').read_text())['pid']
    try:os.killpg(pid,signal.SIGTERM)
    except ProcessLookupError:pass
settings=b/'data/config/settings.json'
s=json.loads(settings.read_text());s['theme']['mode']=sys.argv[1]
s['languages']['Rust']={'enable_language_server':False}
settings.write_text(json.dumps(s,indent=2))
subprocess.run(['python3','/Users/pastor/.codex/worktrees/9e04/Takt/extensions/zed-takt/scripts/palettes.py','--settings',str(settings),'--palette',sys.argv[2]],check=True)
if len(sys.argv)>3:
 s=json.loads(settings.read_text());s.setdefault('global_lsp_settings',{})['semantic_token_rules']=[{'token_type':'keyword','foreground_color':'#ff00ff'}];settings.write_text(json.dumps(s,indent=2))
env=dict(os.environ,ZED_STATELESS='1',RUST_LOG='info',CFFIXED_USER_HOME=str(b/'home'),XDG_CONFIG_HOME=str(b/'config'),XDG_CACHE_HOME=str(b/'cache'),XDG_DATA_HOME=str(b/'data'))
with (b/('native-'+sys.argv[1]+'-'+sys.argv[2]+'.log')).open('w') as out:
 p=subprocess.Popen(['sandbox-exec','-f',str(b/'sandbox.sb'),str(b/'Takt774Visual.app/Contents/MacOS/zed'),'--user-data-dir',str(b/'data'),str(b/'project/roles.takt')],env=env,stdout=out,stderr=subprocess.STDOUT,start_new_session=True)
(b/'process.json').write_text(json.dumps({'pid':p.pid,'pgid':p.pid}));print(p.pid)

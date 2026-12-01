import json,os,pathlib,shutil,signal,subprocess,time
base=pathlib.Path('/private/tmp/takt774-runtime')
data=base/'schema-control';shutil.copytree(base/'one',data,dirs_exist_ok=True)
(data/'extensions/installed/takt/languages/takt/semantic_token_rules.json').write_text('[{"token_modifiers":"port"}]')
log=base/'schema-control.log'
with log.open('w') as output:
    p=subprocess.Popen(['sandbox-exec','-f',str(base/'sandbox.sb'),'/usr/bin/env','ZED_STATELESS=1','RUST_LOG=info','CFFIXED_USER_HOME='+str(base/'home'),'/Applications/Zed.app/Contents/MacOS/zed','--user-data-dir',str(data),str(base/'project/roles.takt')],stdout=output,stderr=subprocess.STDOUT,start_new_session=True)
    try:
        for _ in range(80):
            time.sleep(.1)
            if 'failed to parse semantic token rules' in log.read_text():break
        matched=[line for line in log.read_text().splitlines() if 'failed to parse semantic token rules' in line or 'invalid type: string' in line]
        print(json.dumps({'expectedNativeRejection':bool(matched),'diagnostic':matched},indent=2))
        (base/'schema-control.json').write_text(json.dumps({'expectedNativeRejection':bool(matched),'diagnostic':matched},indent=2))
    finally:
        os.killpg(p.pid,signal.SIGTERM);p.wait(timeout=8)

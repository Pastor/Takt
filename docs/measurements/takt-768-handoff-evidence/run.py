from pathlib import Path
import os,subprocess,hashlib,json
root=Path('/private/tmp/takt-768-handoff-scanner')
ide=Path('/Users/pastor/Applications/RustRover.app/Contents')
plugin=Path('/Users/pastor/Library/Application Support/JetBrains/RustRover2026.3/plugins/intellij-takt')
jars=list((ide/'lib').rglob('*.jar'))+list(plugin.rglob('*.jar'))
cp=os.pathsep.join(map(str,jars))
jdk=Path('/opt/homebrew/opt/openjdk@25/libexec/openjdk.jdk/Contents/Home/bin')
r=subprocess.run([str(jdk/'javac'),'-d',str(root),str(root/'ScannerProbe.java')],capture_output=True)
(root/'javac.log').write_bytes(r.stdout+r.stderr)
assert r.returncode==0
r=subprocess.run([str(jdk/'java'),'-cp',str(root)+os.pathsep+cp,'ScannerProbe',str(root/'probe.takt')],capture_output=True)
(root/'result.txt').write_bytes(r.stdout+r.stderr)
(root/'run.json').write_text(json.dumps({'exit':r.returncode,'jars':[{'path':str(j),'sha256':hashlib.sha256(j.read_bytes()).hexdigest()} for j in plugin.rglob('*.jar')],'java':str(jdk/'java'),'classpath':list(map(str,jars))},indent=2))
print('exit',r.returncode); print((r.stdout+r.stderr).decode())

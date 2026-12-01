import subprocess,json,pathlib,select,time
root=pathlib.Path(__file__).resolve().parents[3]; out=root/'docs/measurements/takt-769'
p=subprocess.Popen(['/Users/pastor/.local/bin/takt-lsp'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
def send(x):
 b=json.dumps(x).encode();p.stdin.write(f'Content-Length: {len(b)}\r\n\r\n'.encode()+b);p.stdin.flush()
def read():
 h={}
 while True:
  l=p.stdout.readline()
  if l==b'\r\n':break
  if not l:raise RuntimeError('LSP closed')
  k,v=l.decode().split(':',1);h[k.lower()]=v.strip()
 return json.loads(p.stdout.read(int(h['content-length'])))
def response(i):
 while True:
  r=read()
  if r.get('id')==i:return r
send({'jsonrpc':'2.0','id':1,'method':'initialize','params':{'processId':None,'rootUri':root.as_uri(),'capabilities':{'textDocument':{'semanticTokens':{'requests':{'full':True},'tokenTypes':[],'tokenModifiers':[],'formats':['relative']}}}}})
init=response(1);(out/'lsp-initialize.json').write_text(json.dumps(init,ensure_ascii=False,indent=2))
send({'jsonrpc':'2.0','method':'initialized','params':{}})
sources={'roles':'''type Level = u8;
enum Mode { Idle, Work = 4 }
model Demo {
    parameter step: u8 := 1;
    const LIMIT: Level := 20;
    in sensor: u8;
    out valve: u8;
    inout bus: u8;
    var count: Level := 0;
    var mode: Mode := Idle;
    fn clamp(value: u8) -> u8 { return value; }
    start Ready {
        always {
            count := clamp(sensor) + step;
            valve <- count;
            bus -> count;
            mode := Work;
            debug("готово");
        }
        ref Done: count >= LIMIT;
    }
    state Done {}
}
start Main = Demo;
''','shadow':'fn same(x: u8) -> u8 { return x; }\nmodel M { var same: u8 := 0; start S { always { same := 1; } } }\nstart Main = M;\n','incomplete':'model Demo { var bit: u8 := 1; fn clamp(x: u8) -> u8 { return x; } start S { always { clamp(\n'}
sources['main']= (out/'main.takt').read_text()
legend=init['result']['capabilities']['semanticTokensProvider']['legend']['tokenTypes'];allrows={}
for n,s in sources.items():
 fixture='probe-roles.takt' if n=='roles' else n+'.takt'
 uri=(out/fixture).as_uri();(out/fixture).write_text(s)
 send({'jsonrpc':'2.0','method':'textDocument/didOpen','params':{'textDocument':{'uri':uri,'languageId':'takt','version':1,'text':s}}})
 send({'jsonrpc':'2.0','id':2,'method':'textDocument/semanticTokens/full','params':{'textDocument':{'uri':uri}}})
 r=response(2); rows=[];line=col=0;d=r['result']['data']
 for j in range(0,len(d),5):
  dl,dc,length,t,mod=d[j:j+5];line+=dl;col=dc if dl else col+dc
  text=s.splitlines()[line].encode('utf-16-le')[col*2:(col+length)*2].decode('utf-16-le')
  rows.append({'line':line+1,'column':col,'text':text,'role':legend[t],'modifiers':mod})
 allrows[n]=rows
(out/'lsp-probes.json').write_text(json.dumps(allrows,ensure_ascii=False,indent=2));p.terminate()
print(init['result'].get('serverInfo')); print({n:len(v) for n,v in allrows.items()})
print([x for x in allrows['roles'] if x['text'] in ['Level','LIMIT','step','sensor','valve','bus','value','Ready','clamp','Mode','debug']])

#!/usr/bin/env python3
import subprocess,sys,threading,json
p=subprocess.Popen(['/Users/pastor/sync/repositories/github/Pastor/Takt/target/coordinator/debug/takt-lsp'],stdin=subprocess.PIPE,stdout=subprocess.PIPE)
lock=threading.Lock()
def forward(src,dst,direction):
    while True:
        header=b''
        while not header.endswith(b'\r\n\r\n'):
            c=src.read(1)
            if not c:return
            header+=c
        length=int(next(x.split(b':',1)[1] for x in header.split(b'\r\n') if x.lower().startswith(b'content-length:')))
        body=src.read(length)
        with lock:
            with open('/private/tmp/takt774-visual/lsp-wire.jsonl','a') as log:log.write(json.dumps({'direction':direction,'message':json.loads(body)})+'\n')
        dst.write(header+body);dst.flush()
threading.Thread(target=forward,args=(sys.stdin.buffer,p.stdin,'to-server'),daemon=True).start()
forward(p.stdout,sys.stdout.buffer,'from-server')

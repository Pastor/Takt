#!/usr/bin/env python3
"""Локальный просмотр макета; наружу не слушает, читает только макет и его стили."""
from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
from pathlib import Path
from urllib.parse import unquote,urlsplit
ROOT=Path(__file__).resolve().parents[3]
class Handler(SimpleHTTPRequestHandler):
 def __init__(self,*args,**kwargs):super().__init__(*args,directory=str(ROOT),**kwargs)
 def do_GET(self):
  name=unquote(urlsplit(self.path).path)
  resolved=(ROOT/name.lstrip('/')).resolve()
  allowed=(ROOT/'docs/design/takt-791') in resolved.parents or resolved==ROOT/'web/static/app.css' or (ROOT/'web/static/font') in resolved.parents
  if not allowed:self.send_error(404);return
  super().do_GET()
 def log_message(self,*args):pass
server=ThreadingHTTPServer(('127.0.0.1',0),Handler)
print(f'http://127.0.0.1:{server.server_port}/docs/design/takt-791/index.html',flush=True)
server.serve_forever()

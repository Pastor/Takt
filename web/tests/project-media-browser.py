#!/usr/bin/env python3
"""Просмотр GIF: выбор вида, бинарная загрузка, узкий экран и очистка сессии.
Запуск: python3 web/tests/project-media-browser.py (Playwright + Chromium).
HTTP API здесь имитируется; настоящие права и архивы проверяет server/tests/media.rs.
"""
import json
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import unquote, urlsplit
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[2]
GIF = (ROOT/'web/server/tests/fixtures/media.gif').read_bytes()
FIXTURE = b'''<!doctype html><html lang="ru"><link rel="stylesheet" href="/web/static/app.css">
<style>body{display:block;margin:0}.work{position:relative;width:100vw;height:100vh;display:block}</style>
<main class="work"><button id="anchor">Project</button></main><script type="module">
import {ProjectMedia} from '/web/static/project-media.js';import * as api from '/web/static/api.js';
import {use} from '/web/static/i18n.js';
use('ru',await(await fetch('/web/static/i18n/ru.json')).json());
api.configure({storage:{getItem:()=>JSON.stringify({access:'synthetic-access',refresh:'synthetic-refresh',login:'owner',role:'user'})}});
window.api=api;window.gallery=new ProjectMedia(document.querySelector('#anchor'));gallery.setProject({id:'fixture'},'owner');
</script></html>'''

class Handler(SimpleHTTPRequestHandler):
    def __init__(self,*args,**kwargs):super().__init__(*args,directory=str(ROOT),**kwargs)
    def do_GET(self):
        if self.path=='/fixture':
            self.send_response(200);self.send_header('Content-Type','text/html; charset=utf-8');self.end_headers();self.wfile.write(FIXTURE)
        elif self.path.startswith('/web/static/'):super().do_GET()
        else:self.send_error(404)
    def log_message(self,*args):pass

def main():
    server=ThreadingHTTPServer(('127.0.0.1',0),Handler);Thread(target=server.serve_forever,daemon=True).start()
    names=[f'{style}__01_inbound.gif' for style in ['operational','gost','diagnostic']]+['operational__02_outbound.gif']
    items={name:dict(name=name,size_bytes=len(GIF),width=2,height=2,frames=2,version=1) for name in names}
    uploads=[];errors=[];delayed=[];delay_names=set()
    try:
        with sync_playwright() as pw:
            browser=pw.chromium.launch(headless=True);page=browser.new_page(viewport={'width':1280,'height':900})
            page.on('pageerror',lambda e:errors.append(str(e)))
            def api(route):
                req=route.request;assert req.headers.get('authorization')=='Bearer synthetic-access'
                path=urlsplit(req.url).path;name=unquote(path.rsplit('/',1)[-1])
                if path.endswith('/media'):route.fulfill(json=list(items.values()));return
                if req.method=='GET':
                    if name in delay_names:delayed.append(route);return
                    route.fulfill(body=GIF,content_type='image/gif');return
                if req.method=='PUT':
                    assert req.post_data_buffer==GIF;uploads.append(name)
                    items[name]=dict(name=name,size_bytes=len(GIF),width=2,height=2,frames=2,version=1)
                    route.fulfill(json=items[name]);return
                if req.method=='DELETE':del items[name];route.fulfill(status=204);return
                raise AssertionError(req.method)
            page.route('**/api/projects/fixture/media**',api)
            worker=(ROOT/'web/static/gif-worker.js').read_text()
            page.route('**/gif-worker.js',lambda route:route.fulfill(body="const post=self.postMessage.bind(self);self.postMessage=(...args)=>setTimeout(()=>post(...args),120);\n"+worker,content_type='text/javascript'))
            page.goto(f'http://127.0.0.1:{server.server_port}/fixture')
            page.get_by_role('button',name='GIF проекта',exact=True).click()
            image=page.locator('.project-media canvas');expect(image).to_be_visible()
            expect(page.locator('[data-field=scenario] option')).to_have_count(2)
            expect(page.locator('[data-field=style] option')).to_have_count(3)
            page.locator('[data-field=style]').select_option('gost__01_inbound.gif')
            expect(image).to_have_attribute('aria-label','gost__01_inbound.gif')
            toolbar=page.locator('.project-media .gif-toolbar');expect(toolbar).to_be_visible()
            for speed in ['0.25','0.5','1','1.5','2']:
                toolbar.locator('select').select_option(speed)
                assert page.evaluate('gallery.viewer.clock.speed')==float(speed)
            toolbar.locator('button').nth(0).click()
            assert not page.evaluate('gallery.viewer.clock.playing')
            paused=page.evaluate('gallery.viewer.clock.index');page.wait_for_timeout(180)
            assert page.evaluate('gallery.viewer.clock.index')==paused
            toolbar.locator('button').nth(0).click();assert page.evaluate('gallery.viewer.clock.playing')
            toolbar.locator('button').nth(1).click()
            assert page.evaluate('gallery.viewer.clock.index===0&&!gallery.viewer.clock.playing')
            toolbar.locator('button').nth(2).click();assert page.evaluate('gallery.viewer.clock.playing')
            expect(page.locator('[data-action=replay]')).to_be_enabled()
            page.get_by_role('button',name='Повторить',exact=True).click()
            assert page.evaluate('gallery.viewer.clock.playing')
            area=page.locator('.project-media .gif-viewer').bounding_box();grip=toolbar.locator('.tool-grip').bounding_box();before=toolbar.bounding_box()
            page.mouse.move(grip['x']+grip['width']/2,grip['y']+grip['height']/2);page.mouse.down()
            dock=page.locator('.project-media [data-dock="tr"]').bounding_box()
            assert dock is not None
            page.mouse.move(dock['x']+dock['width']/2,dock['y']+dock['height']/2,steps=5);page.mouse.up()
            moved=toolbar.bounding_box()
            assert moved['y']<before['y'] and moved['x']>=area['x'] and moved['x']+moved['width']<=area['x']+area['width']+1
            page.locator('[data-field=scenario]').select_option('02_outbound');expect(image).to_have_attribute('aria-label','operational__02_outbound.gif')
            page.locator('.project-media input').set_input_files({'name':'operational__03_roundtrip.gif','mimeType':'image/gif','buffer':GIF})
            expect(page.locator('[data-field=scenario] option')).to_have_count(3);assert uploads==['operational__03_roundtrip.gif']
            page.set_viewport_size({'width':390,'height':844})
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
            page.screenshot(path='/tmp/takt797-media-narrow.png')
            page.get_by_role('button',name='Закрыть',exact=True).click();expect(page.locator('.project-media')).to_be_hidden()
            page.evaluate("gallery.setProject({id:'fixture'},'view');gallery.open()")
            expect(image).to_be_visible();expect(page.locator('[data-action=upload]')).to_be_hidden()
            page.evaluate("document.dispatchEvent(new Event('takt-resource-close'))");expect(page.locator('.project-media')).to_be_hidden()
            assert page.evaluate('gallery.viewer.clock===null')
            page.evaluate('gallery.open()');expect(image).to_be_visible()
            # Поздний A не заменяет уже открытый B.
            delay_names.add('gost__01_inbound.gif')
            page.locator('[data-field=scenario]').select_option('01_inbound')
            page.locator('[data-field=style]').select_option('gost__01_inbound.gif')
            page.wait_for_timeout(40);assert delayed
            page.locator('[data-field=style]').select_option('diagnostic__01_inbound.gif')
            expect(image).to_be_visible();expect(image).to_have_attribute('aria-label','diagnostic__01_inbound.gif')
            delayed.pop(0).fulfill(body=GIF,content_type='image/gif');page.wait_for_timeout(160)
            expect(image).to_have_attribute('aria-label','diagnostic__01_inbound.gif')
            # Уход на модель во время fetch оставляет панель закрытой.
            page.locator('[data-field=style]').select_option('gost__01_inbound.gif');page.wait_for_timeout(40)
            page.evaluate("document.dispatchEvent(new Event('takt-resource-close'))")
            delayed.pop(0).fulfill(body=GIF,content_type='image/gif');page.wait_for_timeout(160)
            expect(page.locator('.project-media')).to_be_hidden();assert page.evaluate('gallery.viewer.clock===null&&gallery.viewer.worker===null')
            delay_names.clear();page.evaluate('gallery.open()')
            page.wait_for_function('gallery.viewer.worker!==null')
            page.evaluate('window.staleWorkerCallback=gallery.viewer.worker.onmessage;gallery.show("diagnostic__01_inbound.gif")')
            expect(image).to_be_visible();expect(image).to_have_attribute('aria-label','diagnostic__01_inbound.gif')
            page.evaluate('staleWorkerCallback({data:{error:true}})');expect(image).to_be_visible()
            # Logout во время разбора прекращает worker, таймер не появляется.
            page.evaluate('gallery.show("operational__01_inbound.gif")')
            page.wait_for_function('gallery.viewer.worker!==null')
            page.evaluate('api.configure({storage:{getItem:()=>null}})');expect(page.locator('.project-media')).to_be_hidden()
            page.wait_for_timeout(180);assert page.evaluate('gallery.viewer.clock===null&&gallery.viewer.worker===null')
            assert not errors,errors;browser.close()
            print('PASS: media GIF selection, five speeds, pause/resume/reset/restart, docking, upload, narrow, close/session cleanup')
    finally:server.shutdown()

if __name__=='__main__':main()

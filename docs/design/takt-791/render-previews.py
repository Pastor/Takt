#!/usr/bin/env python3
"""Отрисовать макет и GIF: один roundtrip для выбора либо --all для всех 48.
Требуются Playwright/Chromium и Pillow. Данные обновляет build-data.py.
"""
import argparse,base64,io,json,zipfile
from pathlib import Path
from PIL import Image
from gif_palette import export_palette,indexed
from playwright.sync_api import sync_playwright
HERE=Path(__file__).resolve().parent
parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument('--subframes',type=int,choices=[1,4],default=4,help='кадров на шаг движения')
parser.add_argument('--all',action='store_true',help='48 операционных сценариев и по 28 ЕСКД/диагностических')
parser.add_argument('--scenario',default='03_roundtrip',help='идентификатор одного сценария, например 19_long_shift')
parser.add_argument('--style',choices=['all','operational','gost','diagnostic'],default='all')
args=parser.parse_args()
OUT=HERE/'previews';OUT.mkdir(exist_ok=True)
with sync_playwright() as pw:
    browser=pw.chromium.launch(headless=True)
    page=browser.new_page(viewport={'width':1440,'height':1200},device_scale_factor=1)
    errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    page.goto((HERE/'index.html').as_uri());page.evaluate('document.fonts.ready')
    assert page.locator('#scenario option').count()==48
    page.locator('[data-style=gost]').click();assert page.locator('[data-style=gost]').get_attribute('aria-pressed')=='true'
    page.locator('#next').click();assert page.evaluate('STACKER_MOCKUP.state().index')==6
    page.locator('#previous').click();assert page.evaluate('STACKER_MOCKUP.state().index')==5
    page.locator('#play').click();page.wait_for_timeout(800);assert page.evaluate('STACKER_MOCKUP.state().index')>=6
    page.locator('#play').click();assert not page.evaluate('STACKER_MOCKUP.state().playing')
    cases=page.evaluate('STACKER_MOCKUP.scenarios')
    styles=page.evaluate('STACKER_MOCKUP.styles')
    for case in cases:
        page.select_option('#scenario',case['id'])
        assert page.evaluate('STACKER_MOCKUP.state().index')==0
        for style in styles:
            page.evaluate('([id,n,style])=>STACKER_MOCKUP.setFrame(id,n,0,style)',[case['id'],case['length']-1,style])
            name=page.locator('#stage svg').get_attribute('aria-label')
            if case['failure']:assert case['failure'] in name
            assert 'undefined' not in page.locator('#stage').inner_html()
            assert 'NaN' not in page.locator('#stage').inner_html()
    # Одинаковый момент во всех вариантах, независимый от начального выбора вкладки.
    page.evaluate("STACKER_MOCKUP.setFrame('03_roundtrip',8,0.6,'operational')")
    assert 'translate(' in page.locator('#stage svg g').get_attribute('transform')
    page.screenshot(path=str(OUT/'desktop.png'),full_page=True)
    page.locator('.comparison').screenshot(path=str(OUT/'comparison.png'))
    page.set_viewport_size({'width':390,'height':1000})
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    page.screenshot(path=str(OUT/'narrow.png'),full_page=True)
    page.set_viewport_size({'width':1260,'height':891})
    page.goto((HERE/'index.html').as_uri()+'?export=1');page.evaluate('document.fonts.ready')
    # Растеризуем тот же SVG прямо в браузере. Встроенные шрифты сохраняют
    # кириллицу в SVG-изображении; не нужно снимать тысячи экранных кадров.
    font_dir=HERE.parents[2]/'web/static/font'
    font_css=''.join("@font-face{font-family:'"+name+"';src:url(data:font/woff2;base64,"+base64.b64encode((font_dir/file).read_bytes()).decode()+") format('woff2');}" for name,file in [('Fira Code Web','FiraCode-Regular.woff2'),('GOST Type A','GOST2.304-81TypeA-Slanted.woff2')])
    page.evaluate('css=>window.EXPORT_FONT_CSS=css',font_css)
    def raster(id,tick,blend,style):
        encoded=page.evaluate('''async ([id,t,f,style])=>{
          STACKER_MOCKUP.setFrame(id,t,f,style);
          const svg=document.querySelector('#stage svg').cloneNode(true);
          svg.setAttribute('width','1008');svg.setAttribute('height','713');
          const css=document.createElementNS('http://www.w3.org/2000/svg','style');
          css.textContent=window.EXPORT_FONT_CSS;svg.prepend(css);
          const url=URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)],{type:'image/svg+xml'}));
          try {
            const img=new Image();img.src=url;await img.decode();
            const canvas=document.createElement('canvas');canvas.width=1008;canvas.height=713;
            canvas.getContext('2d').drawImage(img,0,0);return canvas.toDataURL('image/png').split(',')[1];
          } finally {URL.revokeObjectURL(url);}
        }''',[id,tick,blend,style])
        return Image.open(io.BytesIO(base64.b64decode(encoded))).convert('RGB')
    chosen=cases if args.all else [c for c in cases if c['id']==args.scenario]
    if not chosen:parser.error('неизвестный сценарий: '+args.scenario)
    picked=styles if args.style=='all' else [args.style]
    trace=json.loads((HERE/'trace-data.js').read_text().split('window.STACKER_SCENARIOS=',1)[1].rstrip(';\n'))
    source_frames={c['id']:c['frames'] for c in trace}
    for style in picked:
        folder=OUT/style;folder.mkdir(exist_ok=True)
        page.evaluate('style=>STACKER_MOCKUP.setFrame("03_roundtrip",8,0.6,style)',style)
        png=page.locator('#stage').screenshot()
        (folder/'sample.png').write_bytes(png)
        if style=='gost':
            im=Image.open(io.BytesIO(png)).convert('RGB')
            pixels=im.get_flattened_data() if hasattr(im,'get_flattened_data') else im.getdata()
            assert all(r==g==b for r,g,b in pixels),'Чертёж должен быть монохромным'
        # Общая палитра даёт GIF сохранять только изменившиеся прямоугольники.
        # Независимая квантизация каждого кадра меняла индексы неизменного фона.
        palette=export_palette(style,png,(HERE/'mockup.js').read_text())
        for case in chosen:
            if style != 'operational' and int(case['id'][:2]) > 28:
                continue
            frames=[];durations=[]
            for tick in range(case['length']):
                observed=source_frames[case['id']];last=tick==case['length']-1
                moving=not last and not observed[tick].get('fault') and not observed[tick+1].get('fault') and observed[tick]['p']!=observed[tick+1]['p']
                # Неподвижный такт не растеризуем четыре раза. Его длительность
                # остаётся той же, а все реальные шаги пути сохраняются.
                blends=[0,.25,.5,.75] if moving and args.subframes==4 else [0]
                for blend in blends:
                    # GIF 1008×713: надписи остаются читаемыми, файл пригоден для просмотра.
                    im=indexed(raster(case['id'],tick,blend,style),palette)
                    frames.append(im);durations.append(1500 if last else 40 if moving and args.subframes==4 else 160)
            dest=folder/(case['id']+'.gif')
            frames[0].save(dest,save_all=True,append_images=frames[1:],duration=durations,loop=0,optimize=True,disposal=1,transparency=255)
            check=Image.open(dest);assert check.n_frames>1
            print(style,case['id'],check.n_frames,dest.stat().st_size,flush=True)
    assert not errors,errors
    browser.close()
with zipfile.ZipFile(OUT/'gif-variants.zip','w',compression=zipfile.ZIP_DEFLATED) as z:
    for p in sorted(OUT.glob('*/*.gif')):z.write(p,p.relative_to(OUT))
print('PASS: 48 scenarios, 104 GIF, playback, boundaries, narrow layout, monochrome drawing',flush=True)

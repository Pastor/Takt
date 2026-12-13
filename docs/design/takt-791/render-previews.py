#!/usr/bin/env python3
"""Проверить макет и сохранить PNG общего вида, узкого экрана и оформлений.
Требуются Playwright/Chromium и Pillow. Данные обновляет build-data.py.
"""
import argparse,io
from pathlib import Path
from PIL import Image
from playwright.sync_api import sync_playwright
HERE=Path(__file__).resolve().parent
parser=argparse.ArgumentParser(description=__doc__)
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
    picked=styles if args.style=='all' else [args.style]
    for style in picked:
        folder=OUT/style;folder.mkdir(exist_ok=True)
        page.evaluate('style=>STACKER_MOCKUP.setFrame("03_roundtrip",8,0.6,style)',style)
        png=page.locator('#stage').screenshot()
        (folder/'sample.png').write_bytes(png)
        if style=='gost':
            im=Image.open(io.BytesIO(png)).convert('RGB')
            pixels=im.get_flattened_data() if hasattr(im,'get_flattened_data') else im.getdata()
            assert all(r==g==b for r,g,b in pixels),'Чертёж должен быть монохромным'
    assert not errors,errors
    browser.close()
print('PASS: 48 scenarios, PNG previews, playback, boundaries, narrow layout, monochrome drawing',flush=True)

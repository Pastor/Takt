// Настоящий клиент и WASM; только учётная запись и тестовый проект локальны.
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TAKT_PLAYWRIGHT_PATH || 'playwright');
const root = fileURLToPath(new URL('../static/', import.meta.url));
const wasm = process.env.TAKT_VERIFY_WASM || fileURLToPath(new URL('../../target/precheck/wasm32-unknown-unknown/wasm/takt_wasm.wasm', import.meta.url));
const out = process.env.TAKT_UI_ARTIFACTS || '/private/tmp/takt-767-ui';
await mkdir(out,{recursive:true});
const server = createServer(async (request,response) => {
  try {
    const name = new URL(request.url,'http://localhost').pathname;
    if(name === '/version.json') { response.setHeader('Content-Type','application/json'); response.end(JSON.stringify({wasm:'/takt.wasm'})); return; }
    if(name.startsWith('/api/')) {
      response.setHeader('Content-Type','application/json');
      const project = {id:'local-toolbar',name:'Toolbar',level:'owner',files:[]};
      if(name === '/api/projects') { response.end(JSON.stringify([project])); return; }
      if(name === '/api/projects/local-toolbar') { response.end(JSON.stringify(project)); return; }
      response.end(JSON.stringify(name==='/api/me'?{login:'local-test',role:'user',has_password:true,used_bytes:0,quota_bytes:100000}:[])); return;
    }
    const local = name==='/takt.wasm'?wasm:path.resolve(root,'.'+(name==='/'?'/index.html':decodeURIComponent(name)));
    if(local!==wasm && !local.startsWith(root)) { response.writeHead(403).end(); return; }
    const types={'.html':'text/html','.js':'text/javascript','.json':'application/json','.css':'text/css','.wasm':'application/wasm','.svg':'image/svg+xml'};
    response.setHeader('Content-Type',types[path.extname(local)]||'application/octet-stream');
    response.end(await readFile(local));
  }catch {response.writeHead(404).end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({headless:true, ...(process.env.TAKT_CHROMIUM ? {executablePath:process.env.TAKT_CHROMIUM}:{})});
try {
  for (const width of [1440, 375]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, locale: 'ru-RU' });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => {
      localStorage.setItem('takt.lang', 'ru');
      localStorage.setItem('takt.session.v1', JSON.stringify({access:'local',refresh:'local',login:'local-test',role:'user'}));
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.getElementById('version').textContent.includes('0.19.0'));
    if (width === 375) await page.locator('button[data-mode=tree]').click();
    await page.locator('[data-project=local-toolbar]').dblclick();
    if (width === 375) await page.locator('button[data-mode=source]').click();
    await page.locator('#pickscenario').waitFor({state:'visible'});
    await page.locator('#editor').fill('start A;');
    const button = page.locator('#showverify');
    assert.equal(await button.count(), 1);
    assert.equal(await page.locator('.bar-tools #showverify').count(), 0);
    assert.equal(await button.evaluate(n => n.parentElement.matches('.pane-source > .pane-toolbar') && n.previousElementSibling.id === 'pickscenario'), true);
    const panel = page.locator('#verify-panel');
    for (const lang of ['en', 'ru']) {
      // Реальный повторный перевод DOM не должен уничтожать иконку.
      await page.evaluate(async lang => {
        const i18n = await import('/i18n.js');
        await i18n.load(lang);
        i18n.apply();
      }, lang);
      const dict = JSON.parse(await readFile(path.join(root, 'i18n', `${lang}.json`), 'utf8'));
      const name = dict['verify.title'];
      {
        assert.equal(await button.getAttribute('aria-label'), name);
        assert.equal(await button.getAttribute('data-tip'), name);
        await page.mouse.move(0, 0);
        await button.hover();
        await page.locator('.tip').waitFor({ state: 'visible' });
        assert.equal(await page.locator('.tip').innerText(), name);
        await page.mouse.move(0, 0);
        assert.equal(await button.innerText(), '');
        assert.equal(await button.locator('svg').count(), 1);
        const box = await button.boundingBox();
        const peer = await page.locator('#pickscenario').boundingBox();
        assert.equal(box.width, peer.width);
        assert.equal(box.height, peer.height);
        assert.equal(box.y, peer.y);
        assert.ok(box.x > peer.x && box.x - peer.x - peer.width <= 8);
        assert.ok(box.x >= 0 && box.x + box.width <= width);
      }
      await page.screenshot({path:path.join(out, `toolbar-${lang}-${width}.png`)});
      assert.equal(await button.getAttribute('aria-pressed'), 'false');
      await button.click();
      assert.equal(await panel.isVisible(), true);
      assert.equal(await button.getAttribute('aria-pressed'), 'true');
      await page.keyboard.press('Escape');
      assert.equal(await panel.isVisible(), false);
      assert.equal(await button.getAttribute('aria-pressed'), 'false');
      assert.equal(await button.evaluate(n => n === document.activeElement), true);
      await page.keyboard.press('Enter');
      assert.equal(await panel.isVisible(), true);
      // Фокус удерживается внутри панели при прямом и обратном обходе.
      for (const key of ['Tab', 'Shift+Tab']) {
        await page.keyboard.press(key);
        assert.equal(await panel.evaluate(n => n.contains(document.activeElement)), true);
      }
      await panel.getByRole('button', { name: dict['verify.close'], exact: true }).click();
      assert.equal(await button.getAttribute('aria-pressed'), 'false');
      await page.keyboard.press('Space');
      assert.equal(await panel.isVisible(), true);
      await page.screenshot({ path: path.join(out, `panel-${lang}-${width}.png`) });
      await page.keyboard.press('Escape');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      assert.deepEqual(errors, []);
    }
    await page.close();
  }
  console.log('PASS: adjacent model toolbar buttons, absent from page toolbar, 1440/375, ru/en, localization, mouse, Enter/Space, Escape/close, focus, overflow');
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}

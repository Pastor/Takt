// Настоящий локальный UI/API + два собственных пользователя. Без подмены API.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TAKT_PLAYWRIGHT_PATH || '/Users/pastor/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base = process.env.TAKT_UI_URL || 'http://127.0.0.1:58772/';
const artifacts = process.env.TAKT_UI_ARTIFACTS || new URL('../../target/ui-artifacts/takt-772/', import.meta.url).pathname;
await mkdir(artifacts, {recursive:true});
const canonical = JSON.parse(await readFile(new URL('../../editor/syntax-palettes.json', import.meta.url)));
const browser = await chromium.launch({ headless:true, executablePath: process.env.TAKT_CHROMIUM || '/Users/pastor/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell' });
const errors = [];
const observations = [];
const unique = Date.now().toString(36);
const people = [`palette_${unique}_one`, `palette_${unique}_two`];
// Только одноразовые локальные тестовые аккаунты; пароль/токены в отчёт не попадают.
const password = `local-palette-${unique}`;
const context = await browser.newContext({viewport:{width:1440,height:900},colorScheme:'light',serviceWorkers:'block'});
const page = await context.newPage();
page.on('pageerror', error => errors.push(error.message));
const source = await readFile(new URL('./data/syntax-palette.takt', import.meta.url), 'utf8');
await page.addInitScript(source => {
  if (!localStorage.getItem('takt.wrap')) localStorage.setItem('takt.wrap','1');
  if (!localStorage.getItem('takt.draft.v1')) localStorage.setItem('takt.draft.v1', JSON.stringify({source}));
}, source);
const value = () => page.locator('html').getAttribute('data-syntax-palette');
async function ready(target = page) {
  await target.waitForFunction(() => document.querySelector('#editor')?.getAttribute('contenteditable') === 'true');
}
async function enter(login, register = false, target = page) {
  await target.locator('#session').click();
  await target.locator('#login').fill(login);
  await target.locator('#password').fill(password);
  await target.locator(register ? '#signup' : '#signin').click();
  await target.waitForFunction(login => JSON.parse(localStorage.getItem('takt.session.v1') || 'null')?.login === login, login);
  await target.waitForFunction(() => document.querySelector('#signin-modal').hidden);
}
async function leave() {
  await page.locator('#session').click();
  await page.waitForFunction(() => document.body.dataset.auth === 'out');
}
async function settings() {
  await page.locator('#settings').click();
  await page.locator('[data-tab="page"]').click();
}
function choice(id) { return page.locator('[role="radiogroup"][aria-labelledby="set-page:syntaxPalette"] [role="radio"]').nth(['a','b','c'].indexOf(id)); }
async function pick(id) {
  const saved = page.waitForResponse(response => response.url().endsWith('/api/me/syntax-palette') && response.request().method() === 'PUT');
  await choice(id).click();
  assert.equal((await saved).status(), 200);
  await page.waitForFunction(id => document.documentElement.dataset.syntaxPalette === id, id);
  assert.equal(await choice(id).getAttribute('aria-checked'), 'true');
}
async function closeSettings() { await page.locator('#scheme-save').click(); }
try {
  await page.goto(base);
  await ready();
  assert.equal(await value(), 'c');
  await enter(people[0], true);
  await page.waitForFunction(() => document.querySelectorAll('#editor .tok-port').length > 0 && document.querySelectorAll('#editor .tok-parameter').length > 0 && document.querySelectorAll('#editor .tok-constant').length > 0);
  assert.equal(await value(), 'c');
  await settings();
  await pick('a');
  await closeSettings();
  await page.reload(); await ready();
  await page.waitForFunction(() => document.documentElement.dataset.syntaxPalette === 'a');
  // Второй браузерный профиль читает выбор аккаунта с сервера.
  const other = await browser.newContext({serviceWorkers:'block'});
  const remote = await other.newPage();
  remote.on('pageerror', error => errors.push(error.message));
  await remote.goto(base); await ready(remote); await enter(people[0], false, remote);
  await remote.waitForFunction(() => document.documentElement.dataset.syntaxPalette === 'a');
  await other.close();
  // Второй пользователь в том же браузере получает C, затем сохраняет B.
  await leave();
  await page.waitForFunction(() => document.documentElement.dataset.syntaxPalette === 'c');
  await enter(people[1], true);
  assert.equal(await value(), 'c');
  await settings(); await pick('b'); await closeSettings();
  await leave();
  await page.waitForFunction(() => document.documentElement.dataset.syntaxPalette === 'c');
  await enter(people[0]);
  await page.waitForFunction(() => document.documentElement.dataset.syntaxPalette === 'a');
  // Один и тот же настоящий код + все роли renderer по контракту на всех темах.
  for (const lang of ['ru', 'en']) {
    await page.locator('#lang').selectOption(lang);
    await page.waitForFunction(lang => document.documentElement.lang === lang, lang);
    for (const width of [1440,375]) {
      await page.setViewportSize({width,height:width === 375 ? 812 : 900});
      for (const theme of ['light','dark']) {
        await page.emulateMedia({colorScheme:theme});
        await page.waitForFunction(theme => document.documentElement.dataset.theme === theme, theme);
        const shell = await page.locator('body').evaluate(node => ({ink:getComputedStyle(node).color,background:getComputedStyle(node).backgroundColor}));
        for (const palette of canonical.palettes) {
          await settings();
          await pick(palette.id);
          if (theme === 'light' && palette.id === 'c') await page.screenshot({path:`${artifacts}/settings-${width}-${lang}.png`});
          await closeSettings();
          const result = await page.evaluate(async ({palette,theme}) => {
            const scripts = [...document.scripts];
            const url = new URL('./editor.js', scripts.find(node => node.src.endsWith('/boot.js')).src);
            const {paintCode,tokenRole} = await import(url.href);
            const {spans} = await import(new URL('./bridge.js',url).href);
            const {SYNTAX} = await import(new URL('./syntax-colors.js',url).href);
            const types = ['keyword','type','class','function','parameter','variable','variable','variable','string','number','comment','operator','enumMember'];
            const masks = [0,0,0,0,0,0,4,2,0,0,0,0,0];
            const data = types.flatMap((type,i) => [i ? 1 : 0,0,1,SYNTAX.tokenTypes.indexOf(type),masks[i]]);
            const marks = spans({token_types:SYNTAX.tokenTypes,data});
            const container = document.createElement('pre');
            container.append(paintCode(types.map(() => 'x').join('\n'),marks));
            document.body.append(container);
            const colors = [...container.querySelectorAll('.tok')].map((node,i) => ({role:tokenRole(marks[i]),color:getComputedStyle(node).color}));
            container.remove();
            return {colors,theme:document.documentElement.dataset.theme,palette:document.documentElement.dataset.syntaxPalette,
              overflow:document.documentElement.scrollWidth > innerWidth,
              wrap:localStorage.getItem('takt.wrap'),
              actualCodeTokens:document.querySelectorAll('#editor .tok').length,
              actualRoles:Object.fromEntries(['port','parameter','constant'].map(role => [role,document.querySelectorAll(`#editor .tok-${role}`).length])),
              shell:{ink:getComputedStyle(document.body).color,background:getComputedStyle(document.body).backgroundColor}};
          }, {palette,theme});
          assert.equal(result.theme,theme);
          assert.equal(result.palette,palette.id);
          assert.equal(result.overflow,false);
          assert.equal(result.wrap,'1','other page settings survive palette changes');
          assert.ok(result.actualCodeTokens > 0);
          for (const count of Object.values(result.actualRoles)) assert.ok(count > 0,'fresh WASM produces real port/parameter/readonly');
          assert.deepEqual(result.shell,shell,'code palette does not repaint shell');
          for (const {role,color} of result.colors) {
            const hex = palette[theme][role];
            const expected = `rgb(${[1,3,5].map(i => parseInt(hex.slice(i,i+2),16)).join(', ')})`;
            assert.equal(color,expected,`${palette.id}/${theme}/${role}`);
          }
          observations.push({width,lang,theme,palette:palette.id,roles:result.colors.length,actualRoles:result.actualRoles,overflow:result.overflow});
          await page.screenshot({path:`${artifacts}/code-${width}-${lang}-${palette.id}-${theme}.png`});
        }
      }
    }
  }
  // Задерживаем настоящий GET старого аккаунта, пропускаем ответ после нового входа.
  let held;
  const fetched = new Promise(resolve => { held = resolve; });
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let finished;
  const delivered = new Promise(resolve => { finished = resolve; });
  let first = true;
  await page.route('**/api/me/syntax-palette', async route => {
    if (!first || route.request().method() !== 'GET') return route.continue();
    first = false;
    const response = await route.fetch();
    held();
    await gate;
    await route.fulfill({response});
    finished();
  });
  await page.reload(); await ready(); await fetched;
  await leave();
  await enter(people[1]);
  await page.waitForFunction(() => document.documentElement.dataset.syntaxPalette === 'b');
  release(); await delivered;
  // После доставки Promise обработан в странице до чтения DOM.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
  assert.equal(await value(),'b');
  await page.unroute('**/api/me/syntax-palette');
  // Вход/выход не переносят палитру гостю, кнопки гостя явно недоступны.
  await leave();
  assert.equal(await value(),'c');
  assert.equal(await page.locator('#settings').isVisible(),false);
  assert.deepEqual(errors,[]);
  await writeFile(`${artifacts}/browser-check.json`,JSON.stringify({observations,errors,accountIsolation:true,reload:true,newBrowser:true,lateResponse:true},null,2)+'\n');
  console.log(JSON.stringify({combinations:observations.length,rolesPerCombination:13,accountIsolation:true,reload:true,newBrowser:true,lateResponse:true,errors}));
} finally { await browser.close(); }

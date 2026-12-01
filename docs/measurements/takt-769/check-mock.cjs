// Узкая проверка статического макета; никаких внешних страниц и учётных записей.
const { chromium } = require(process.env.TAKT_PLAYWRIGHT || '/Users/pastor/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const fs = require('node:fs');
const path = require('node:path');
(async () => {
 const root=path.resolve(__dirname,'../../..');
 const browser=await chromium.launch({headless:true, executablePath:process.env.TAKT_CHROMIUM || "/Users/pastor/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell"});
 const context=await browser.newContext({viewport:{width:1680,height:1200},deviceScaleFactor:1});
 const page=await context.newPage(); const errors=[];page.on('pageerror',e=>errors.push(String(e)));page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
 await page.goto('file://'+root+'/docs/design/takt-769-syntax-colors.html');await page.evaluate(()=>document.fonts.ready);
 const evidence=[];
 function contrast(a,b) {
  function lum(c) {const v=c.match(/[\d.]+/g).slice(0,3).map(Number).map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4});return v[0]*.2126+v[1]*.7152+v[2]*.0722}
  const [lo,hi]=[lum(a),lum(b)].sort((x,y)=>x-y);return (hi+.05)/(lo+.05);
 }
 for (const theme of ['light','dark']) {
  await page.locator('button[data-theme="'+theme+'"]').click();
  await page.waitForFunction(() => getComputedStyle(document.querySelector('select')).backgroundColor === (document.documentElement.dataset.theme==='dark'?'rgb(36, 40, 31)':'rgb(251, 251, 247)'));
  await page.evaluate(() => Promise.all(document.getAnimations().map(a=>a.finished)));
  const controls=await page.locator('select,button').evaluateAll(es=>es.map(e=>{const c=document.createElement('canvas').getContext('2d');function rgb(v){c.fillStyle=v;c.fillRect(0,0,1,1);return 'rgb('+[...c.getImageData(0,0,1,1).data].slice(0,3).join(', ')+')'}return {text:e.textContent.trim(),color:rgb(getComputedStyle(e).color),background:rgb(getComputedStyle(e).backgroundColor)}}));
  for(const control of controls) {control.contrast=contrast(control.color,control.background);if(control.contrast<4.5)throw new Error('control contrast '+JSON.stringify(control))}
  evidence.push({theme,controls});
  for (const variant of ['all','a','b','c']) {
   await page.locator('#variant').selectOption(variant);
   const state=await page.evaluate(()=>({theme:document.documentElement.dataset.theme,variant:document.querySelector('#variant').value,visible:[...document.querySelectorAll('article')].filter(x=>getComputedStyle(x).display!=='none').length,overflow:document.documentElement.scrollWidth>innerWidth,font:document.fonts.check('14px "Fira Code Web"'),background:getComputedStyle(document.querySelector('pre')).backgroundColor,bodyBackground:getComputedStyle(document.body).backgroundColor,portDecoration:getComputedStyle(document.querySelector('.r-port')).textDecorationStyle,legend:[...document.querySelectorAll('details')].map(d=>d.open)}));
   if(state.visible!==(variant==='all'?3:1)||state.overflow||!state.font)throw new Error(JSON.stringify(state));
   evidence.push(state);await page.screenshot({path:path.join(__dirname,(variant==='all'?'overview':variant)+'-'+theme+'.png'),fullPage:true});
  }
 }
 await page.setViewportSize({width:375,height:812});await page.locator('#variant').selectOption('all');
 const narrow=await page.evaluate(()=>({width:innerWidth,overflow:document.documentElement.scrollWidth>innerWidth,columns:getComputedStyle(document.querySelector('#grid')).gridTemplateColumns}));
 if(narrow.overflow)throw new Error('narrow overflow');evidence.push(narrow);
 await page.screenshot({path:path.join(__dirname,'narrow-dark.png'),fullPage:true});
 await page.keyboard.press('Tab');evidence.push({keyboardFocus:await page.evaluate(()=>document.activeElement.tagName)});
 if(errors.length)throw new Error(errors.join('\n'));
 fs.writeFileSync(path.join(__dirname,'browser-check.json'),JSON.stringify({browser:await browser.version(),errors,evidence},null,2)+'\n');
 await browser.close();console.log('PASS: 8 desktop states, narrow layout, font, no console errors');
})().catch(e=>{console.error(e);process.exit(1)});

// Полный клиент + настоящий локальный API. Никаких route/mock/подмены fetch.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir, readFile } from "node:fs/promises";
const require = createRequire(import.meta.url);
const {chromium} = require(process.env.TAKT_PLAYWRIGHT_PATH || "playwright");
const base = process.env.TAKT_CONFLICT_URL;
assert.equal(base,"https://pastor.axatel.ru/takt");
const out = process.env.TAKT_UI_ARTIFACTS || "/private/tmp/takt-748-ui";
await mkdir(out,{recursive:true});
const tag = `qa2854web${Date.now().toString(36)}`;
const password = `test-${tag}-only`;
async function api(path, token, method="GET", body, status=200) {
  const response = await fetch(`${base}/api/${path}`, {method,headers:{"Content-Type":"application/json",...(token?{Authorization:`Bearer ${token}`}:{})},...(body?{body:JSON.stringify(body)}:{})});
  const data = await response.json().catch(()=>null);
  assert.equal(response.status,status,JSON.stringify({path,data})); return data;
}
async function user(name) {return api("register",null,"POST",{login:name,password},201);}
console.log("Creating local test users");
const owner = await user(`${tag}o`), editor = await user(`${tag}e`);
const token = owner.access_token;
const p = await api("projects",token,"POST",{name:"Conflict regression"},201);
const path = `projects/${p.id}`;
const file = `${path}/files/model.takt`;
const source = (n)=>`model Counter { out value: u8; start Run { always { value := ${n}; } } }\nstart Main = Counter;\n`;
let revision = (await api(file,token,"PUT",{text:source(1)},200)).revision;
await api(path,token,"PATCH",{main_file:"model.takt"});
await api(`${path}/grants/${tag}e`,token,"PUT",{level:"edit"});
console.log("Opening two browser clients", p.id);
const browser = await chromium.launch({headless:true,...(process.env.TAKT_CHROMIUM ? {executablePath:process.env.TAKT_CHROMIUM}:{})});
const errors=[];
try {
  async function client(pair,login) {
    const context = await browser.newContext({viewport:{width:1440,height:1000},acceptDownloads:true,locale:"ru-RU"});
    await context.addInitScript(({pair,login})=>{
      localStorage.setItem("takt.lang","ru");
      localStorage.setItem("takt.session.v1",JSON.stringify({access:pair.access_token,refresh:pair.refresh_token,login,role:"user"}));
    },{pair,login});
    const page=await context.newPage(); page.on("pageerror",e=>errors.push(String(e)));page.on("response",r=>console.log("NET",r.status(),r.url().split("?")[0]));page.on("worker",w=>console.log("WORKER",w.url()));
    console.log("Loading client",login);
    await page.goto(`${base}/`);
    await page.waitForFunction(()=>document.getElementById("editor")?.getAttribute("contenteditable")==="true" && document.getElementById("version").textContent.includes("0.19.0"));
    await page.locator(`[data-project="${p.id}"]`).dblclick();
    await page.locator("#save").waitFor({state:"visible"});
    return {context,page};
  }
  const a=await client(editor,`${tag}e`), b=await client(owner,`${tag}o`);
  const page=a.page;
  async function edit(page,text) {await page.locator("#editor").fill(text);}
  async function editorText(page) {
    return page.locator("#editor").evaluate(root=>{
      const lines=root.querySelectorAll(".line");
      return lines.length ? [...lines].map(line=>line.textContent).join("\n") : root.innerText;
    });
  }
  async function save(page) {
    const reply=page.waitForResponse(r=>r.url().endsWith(`/api/${file}`)&&r.request().method()==="PUT");
    await page.locator("#save").click();return reply;
  }
  async function compare(page) {
    await page.locator("#revision-comparison pre.revision-server").waitFor();
    await page.waitForFunction(()=>!document.getElementById("overwrite").disabled);
  }
  // Два реальных UI-клиента прочитали одну ревизию; B сохраняет первым.
  console.log("Both clients ready");
  await edit(page,source(2)); await edit(b.page,source(3));
  assert.equal((await save(b.page)).status(),200);
  assert.equal((await save(page)).status(),409);
  if(process.env.TAKT_EXPECT_BASELINE_FAILURE) {
    assert.equal(await page.locator("#revision-comparison").count(),1,"REGRESSION: конфликт не содержит сравнения текстов");
  }
  await compare(page);
  assert.equal(await page.locator(".revision-local").first().textContent(),source(2));
  assert.equal(await page.locator(".revision-server").first().textContent(),source(3));
  assert.match(await page.locator(".revision-lines").textContent(),/- .*value := 2/);
  assert.match(await page.locator(".revision-lines").textContent(),/\+ .*value := 3/);
  // Экспорт точен, отмена не пишет сервер и не меняет редактор.
  const downloadPromise=page.waitForEvent("download"); await page.locator("#conflict-export").click();
  const download=await downloadPromise; assert.equal(download.suggestedFilename(),"model.takt");
  assert.equal(await readFile(await download.path(),"utf8"),source(2));
  await page.locator("#conflict-cancel").click();
  assert.equal(await page.locator("#conflict").isVisible(),false);
  assert.equal(await editorText(page),source(2));
  assert.equal((await api(file,token)).text,source(3));
  assert.equal((await save(page)).status(),409); await compare(page);
  // Сервер снова изменяется, пока открыт diff: старая перезапись получает 409.
  let body=await api(file,token);
  await api(file,token,"PUT",{text:source(4),revision:body.revision});
  const race=page.waitForResponse(r=>r.url().endsWith(`/api/${file}`)&&r.request().method()==="PUT");
  await page.locator("#overwrite").click(); assert.equal((await race).status(),409); await compare(page);
  assert.equal(await page.locator(".revision-server").first().textContent(),source(4));
  for (const width of [1440,375]) {
    await page.setViewportSize({width,height:1000});
    await page.screenshot({path:`${out}/conflict-${width}.png`,fullPage:true});
    const geometry = await page.locator("#conflict").evaluate(e=>({width:e.clientWidth,scroll:e.scrollWidth,children:[...e.querySelectorAll("*")].filter(n=>n.scrollWidth>e.clientWidth).map(n=>({tag:n.tagName,id:n.id,width:n.clientWidth,scroll:n.scrollWidth}))}));
    assert.ok(geometry.scroll<=geometry.width+1,JSON.stringify(geometry));
  }
  await page.setViewportSize({width:1440,height:1000});
  // Явное согласие пишет показанную ревизию и локальный текст.
  const written=page.waitForResponse(r=>r.url().endsWith(`/api/${file}`)&&r.request().method()==="PUT");
  await page.locator("#overwrite").click();assert.equal((await written).status(),200);
  await page.waitForFunction(()=>document.getElementById("conflict").hidden);
  assert.equal((await api(file,token)).text,source(2));
  // Перечитывание выбирает свежий сервер и сохраняет права проверки GET.
  await edit(page,source(5)); body=await api(file,token);
  await api(file,token,"PUT",{text:source(6),revision:body.revision});
  await save(page);await compare(page);await page.locator("#reread").click();
  await page.waitForFunction(text=>[...document.querySelectorAll("#editor .line")].map(e=>e.textContent).join("\n")===text,source(6));
  // Правка локального текста во время diff требует нового просмотра перед PUT.
  await edit(page,source(10)); body=await api(file,token);
  await api(file,token,"PUT",{text:source(11),revision:body.revision});
  await save(page);await compare(page);
  await edit(page,source(12));await page.locator("#overwrite").click();await compare(page);
  assert.equal((await api(file,token)).text,source(11));
  assert.equal(await page.locator("pre.revision-local").textContent(),source(12));
  await page.locator("#conflict-cancel").click();
  // Восстановленный черновик: отмена тоже не присваивает серверную ревизию.
  await page.waitForFunction(({id,text})=>{
    const drafts=JSON.parse(localStorage.getItem("takt.draft.v2")||"{}");
    return drafts[id+"\u0000model.takt"]?.source===text;
  },{id:p.id,text:source(12)});
  await page.reload();await compare(page);
  assert.equal(await page.locator("pre.revision-local").textContent(),source(12));
  await page.locator("#conflict-cancel").click();
  assert.equal((await save(page)).status(),409);await compare(page);
  await page.locator("#reread").click();
  await page.waitForFunction(()=>document.getElementById("conflict").hidden);
  // Безопасный вывод внешнего текста, даже похожего на HTML.
  const unsafe='// <img src=x onerror="window.diffExecuted=true">\n'+source(7);
  await edit(page,unsafe);body=await api(file,token);
  await api(file,token,"PUT",{text:'// <script>window.diffExecuted=true</script>\n'+source(8),revision:body.revision});
  await save(page);await compare(page);
  assert.equal(await page.locator("#revision-comparison img, #revision-comparison script").count(),0);
  assert.equal(await page.evaluate(()=>window.diffExecuted),undefined);
  // Отзыв доступа во время diff не позволяет записать ни прочитать новый текст.
  await api(`${path}/grants/${tag}e`,token,"DELETE",null,204);
  const forbidden=page.waitForResponse(r=>r.url().endsWith(`/api/${file}`)&&r.request().method()==="PUT");
  await page.locator("#overwrite").click();assert.ok([403,404].includes((await forbidden).status()));
  assert.equal((await api(file,token)).text.includes("value := 8"),true);
  await page.waitForFunction(()=>document.getElementById("revision-comparison").textContent.includes("Серверная версия недоступна"));
  await page.locator("#conflict-cancel").click();
  // Повторное чтение после отзыва прав также запрещено сервером.
  await api(`${path}/grants/${tag}e`,token,"PUT",{level:"edit"});
  body=await api(file,token);await api(file,token,"PUT",{text:source(13),revision:body.revision});
  await save(page);await compare(page);
  await api(`${path}/grants/${tag}e`,token,"DELETE",null,204);
  const rereadDenied=page.waitForResponse(r=>r.url().endsWith(`/api/${file}`)&&r.request().method()==="GET");
  await page.locator("#reread").click();assert.ok([403,404].includes((await rereadDenied).status()));
  await page.waitForFunction(()=>document.getElementById("revision-comparison").textContent.includes("Серверная версия недоступна"));
  assert.equal(await editorText(page),unsafe);
  await page.locator("#conflict-cancel").click();
  // Новый конфликт после возврата edit, затем потеря доступа перед обновлением diff.
  await api(`${path}/grants/${tag}e`,token,"PUT",{level:"edit"});
  body=await api(file,token);await api(file,token,"PUT",{text:source(9),revision:body.revision});
  await save(page);await compare(page);
  await api(`${path}/grants/${tag}e`,token,"DELETE",null,204);
  await page.locator("#conflict-retry").click();
  await page.waitForFunction(()=>document.getElementById("revision-comparison").textContent.includes("Серверная версия недоступна"));
  assert.equal(await page.locator("#overwrite").isDisabled(),true);
  assert.equal(await page.locator("#reread").isDisabled(),true);
  const exportFailed=page.waitForEvent("download");await page.locator("#conflict-export").click();
  assert.equal(await readFile(await (await exportFailed).path(),"utf8"),unsafe);
  await page.locator("#conflict-cancel").click();
  assert.equal(await editorText(page),unsafe);
  // Сценарий использует тот же diff, но сохраняется собственной ревизией/именем.
  await api(`${path}/grants/${tag}e`,token,"PUT",{level:"edit"});
  const scenarioPath=`${path}/files/model.json`;
  await api(scenarioPath,token,"PUT",{text:"[{}]"});
  const c=await client(owner,`${tag}o`);
  await c.page.locator('[data-file="model.json"]').dblclick();
  await c.page.locator("#scenario").fill("[]");
  body=await api(scenarioPath,token);
  await api(scenarioPath,token,"PUT",{text:"[{},{}]",revision:body.revision});
  let scenarioReply=c.page.waitForResponse(r=>r.url().endsWith(`/api/${scenarioPath}`)&&r.request().method()==="PUT");
  await c.page.locator("#save").click();assert.equal((await scenarioReply).status(),409);await compare(c.page);
  assert.equal(await c.page.locator("pre.revision-local").textContent(),"[]");
  assert.equal(await c.page.locator("pre.revision-server").textContent(),"[{},{}]");
  const scenarioExport=c.page.waitForEvent("download");await c.page.locator("#conflict-export").click();
  assert.equal((await scenarioExport).suggestedFilename(),"model.json");
  body=await api(scenarioPath,token);
  await api(scenarioPath,token,"PUT",{text:"[{},{},{}]",revision:body.revision});
  scenarioReply=c.page.waitForResponse(r=>r.url().endsWith(`/api/${scenarioPath}`)&&r.request().method()==="PUT");
  await c.page.locator("#overwrite").click();assert.equal((await scenarioReply).status(),409);await compare(c.page);
  await c.page.locator("#reread").click();
  await c.page.waitForFunction(()=>document.getElementById("conflict").hidden);
  assert.equal((await api(scenarioPath,token)).text,"[{},{},{}]");
  await c.context.close();
  assert.deepEqual(errors,[]);
  console.log("PASS: full local UI/API, two clients, repeat conflict, overwrite, reread, cancel/export, access revoked, safe text, 1440/375");
} finally {
  await browser.close();await api(path,token,"DELETE",null,204);for(const pair of [owner,editor]) await api("revoke",null,"POST",{refresh_token:pair.refresh_token},204);console.log("CLEANUP project deleted, sessions revoked; empty accounts retained (no account-delete endpoint)");
}

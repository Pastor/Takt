"""Воспроизводимый статический HTML-макет. Не продуктовый классификатор."""
from pathlib import Path
import re,json,html
root=Path(__file__).resolve().parents[3];out=Path(__file__).parent
roles=['keyword','type','class','function','parameter','variable','port','constant','string','number','comment','operator']
labels=['Ключевое слово','Тип / enum','Модель / состояние','Функция','Параметр','Переменная','Порт in / out / inout','Константа / enumMember','Строка / import path','Число','Комментарий','Оператор']
palettes=[
 {'id':'a','name':'A · Чертёжная','note':'Рекомендуется: продолжает web-палитру; бирюзовые типы отделены от синих функций.','light':['#6a4a8c','#24665b','#24665b','#205c8a','#6c542d','#2e332b','#23636e','#833f69','#446238','#855018','#62685e','#5a6154'],'dark':['#c58af9','#78cbb6','#78cbb6','#87bce8','#d4bb8c','#e3e5dc','#79ccd8','#e79bc4','#9bc58e','#e0ad7e','#9da396','#abb4a3']},
 {'id':'b','name':'B · Графитовая','note':'Меньше цветовых акцентов: управление — синее, функции и обмен — хвойные.','light':['#315e8b','#525d69','#525d69','#275d59','#525d69','#2e332b','#275d59','#6e4a83','#5f633a','#6e4a83','#62685e','#5a6154'],'dark':['#9ebfdf','#b1bac5','#b1bac5','#8bc8b9','#b1bac5','#e3e5dc','#8bc8b9','#c1aadf','#c0c58f','#c1aadf','#9da396','#abb4a3']},
 {'id':'c','name':'C · Медная','note':'Тёплое управление и числа; типы — лавандовые, обмен — бирюзовый.','light':['#874b2a','#544f8c','#544f8c','#7a475d','#6a5944','#2e332b','#21666b','#7b5430','#4c663a','#7b5430','#62685e','#5a6154'],'dark':['#e0b08a','#b9afe4','#b9afe4','#d6a3bd','#c8baa2','#e3e5dc','#82c7cd','#d7b882','#adc796','#d7b882','#9da396','#abb4a3']}]
def luminance(h):
 a=[int(h[i:i+2],16)/255 for i in (1,3,5)];a=[v/12.92 if v<=.04045 else ((v+.055)/1.055)**2.4 for v in a];return sum(v*w for v,w in zip(a,[.2126,.7152,.0722]))
def contrast(a,b):
 x,y=sorted([luminance(a),luminance(b)]);return (y+.05)/(x+.05)
measure=[]
for p in palettes:
 for theme,bg in [('light','#EDEDE7'),('dark','#1C1F1A')]:
  p[theme]=dict(zip(roles,p[theme]));measure += [dict(variant=p['id'],theme=theme,role=r,foreground=c,background=bg,ratio=round(contrast(c,bg),3)) for r,c in p[theme].items()]
assert min(x['ratio'] for x in measure)>=4.5
(out/'palettes.json').write_text(json.dumps(palettes,ensure_ascii=False,indent=2)+'\n');(out/'contrast.json').write_text(json.dumps(measure,ensure_ascii=False,indent=2)+'\n')
keywords=set('import from start model type enum parameter const in out inout var fn return always ref state'.split())
names={**dict.fromkeys(['Level','Mode','u8'],'type'),**dict.fromkeys(['Demo','Main','Ready','Done'],'class'),**dict.fromkeys(['clamp','debug'],'function'),**dict.fromkeys(['step','value'],'parameter'),**dict.fromkeys(['LIMIT','Idle','Work'],'constant'),**dict.fromkeys(['sensor','valve','bus'],'port')}
pattern=re.compile(r'//[^\n]*|"(?:\\.|[^"\\])*"|\b[A-Za-z_]\w*\b|\b\d+\b|:=|->|<-|>=|[=+*<>]')
def markup(text):
 result='';at=0
 for m in pattern.finditer(text):
  v=m.group();r='comment' if v.startswith('//') else 'string' if v.startswith('"') else 'keyword' if v in keywords else 'number' if v.isdigit() else names.get(v,'variable' if v[0].isalpha() else 'operator')
  result+=html.escape(text[at:m.start()])+f'<span class="r-{r}" data-role="{r}">{html.escape(v)}</span>';at=m.end()
 return result+html.escape(text[at:])
css='\n'.join(f'.palette-{p["id"]} {{'+''.join(f'--syntax-{r}:{c};' for r,c in p['light'].items())+'}' for p in palettes)
css+='\n'+'\n'.join(f':root[data-theme="dark"] .palette-{p["id"]} {{'+''.join(f'--syntax-{r}:{c};' for r,c in p['dark'].items())+'}' for p in palettes)
css+='\n'+'\n'.join(f'.r-{r} {{color:var(--syntax-{r})}}' for r in roles)
cards=''
for p in palettes:
 code=''.join(f'<div class="filename">{f}</div><pre aria-label="{f}"><code>{markup((out/f).read_text().rstrip())}</code></pre>' for f in ['main.takt','roles.takt'])
 legend=''.join(f'<div><span class="r-{r}">{label}</span><code data-hex="{r}"></code></div>' for r,label in zip(roles,labels))
 cards+=f'<article class="palette-{p["id"]}" data-variant="{p["id"]}"><div class="card-title"><h2>{p["name"]}</h2><p>{p["note"]}</p></div>{code}<details><summary>Роли и цвета</summary><div class="legend">{legend}</div></details></article>'
page='''<!doctype html>
<html lang="ru" data-theme="light"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>TAKT-769 — варианты подсветки</title><link rel="stylesheet" href="../../web/static/app.css">
<style>
html,body {height:auto;overflow:auto} body {display:block;margin:0;padding:var(--gap-lg);font-family:var(--font-ui);background:var(--surface);color:var(--on-surface)}
main {max-width:110rem;margin:auto} h1 {font-size:var(--text-xl);margin:0 0 var(--gap)} h2 {font-size:var(--text-lg);margin:0 0 var(--gap)} p {font-size:var(--text-sm);line-height:1.6;margin:0} header {margin-bottom:var(--gap-lg)}
.toolbar {display:flex;align-items:center;gap:var(--gap-lg);flex-wrap:wrap;margin:var(--gap-lg) 0} label {display:flex;align-items:center;gap:var(--gap);font-size:var(--text-sm)}
select {font:inherit;height:var(--h-control);color:var(--on-surface-raised);background:var(--surface-raised);border:1px solid var(--border);border-radius:var(--radius);padding:0 var(--gap)}
.seg {display:inline-flex;border:1px solid var(--border);border-radius:var(--radius);overflow:hidden}.seg button {border:0;border-radius:0}.seg button[aria-pressed="true"] {background:var(--surface-yes);color:var(--on-surface-yes)}
button:focus-visible,select:focus-visible,summary:focus-visible {outline:2px solid var(--accent);outline-offset:2px}
.grid {display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:var(--gap-lg)} article {min-width:0;border:1px solid var(--border);border-radius:var(--radius);overflow:hidden;background:var(--surface);color:var(--on-surface)} article[hidden] {display:none}
.card-title {padding:var(--gap-lg);background:var(--surface-raised);color:var(--on-surface-raised);min-height:6rem}.filename {padding:var(--gap-half) var(--gap-lg);font-size:var(--text-xs);background:var(--surface-sunken);color:var(--on-surface-sunken);border-block:1px solid var(--border)}
pre {font:var(--text-md)/1.65 var(--font-code);margin:0;padding:var(--gap) var(--gap-lg);overflow:auto;tab-size:4} code {font-family:var(--font-code)} .r-port {text-decoration:underline dotted;text-underline-offset:.2em}.r-class {font-weight:600}
details {padding:var(--gap-lg);border-top:1px solid var(--border);font-size:var(--text-sm)} summary {cursor:pointer;color:var(--on-surface-soft)} .legend {display:grid;gap:var(--gap);padding-top:var(--gap-lg)} .legend div {display:flex;justify-content:space-between;gap:var(--gap)} .legend code {color:var(--on-surface-soft);font-size:var(--text-xs)}
.grid.single {grid-template-columns:minmax(0,1fr);max-width:75rem;margin:auto}.grid.single article {display:grid;grid-template-columns:2fr 1fr}.grid.single article[hidden] {display:none}.grid.single .card-title,.grid.single .filename,.grid.single pre {grid-column:1}.grid.single details {grid-column:2;grid-row:1 / span 5;border-left:1px solid var(--border);border-top:0}.grid.single .card-title {min-height:0}
a {color:var(--on-surface);text-underline-offset:.2em} footer {margin-top:var(--gap-lg);font-size:var(--text-sm);line-height:1.6;color:var(--on-surface-soft)}
@media(max-width:1000px) {.grid {grid-template-columns:1fr}.grid.single article {display:block}.card-title {min-height:0}.grid.single details {border-left:0;border-top:1px solid var(--border)}}
'''+css+'''</style>
<main><header><h1>Подсветка Takt · три варианта</h1><p>Предложение для выбора · язык 0.19.0 · ещё не внедрено в Zed, IntelliJ IDEA или web.</p>
<p>Одинаковые роли и код во всех вариантах. Порты подчёркнуты точками; модели и состояния выделены насыщенностью.</p>
<div class="toolbar"><label>Показать <select id="variant"><option value="all">Обзор трёх</option><option value="a">A · Чертёжная</option><option value="b">B · Графитовая</option><option value="c">C · Медная</option></select></label><div class="seg" aria-label="Тема"><button type="button" data-theme="light" aria-pressed="true">Светлая</button><button type="button" data-theme="dark" aria-pressed="false">Тёмная</button></div></div></header>
<div class="grid" id="grid">'''+cards+'''</div><footer>Рекомендация: A — сохраняет знакомые роли web и делает типы заметными, как в IntelliJ.<br>Точный RGB предполагается для отдельной палитры Takt. В общей теме IDE сохраняются роли и настройки пользователя.<br>Контраст всех предложенных чернил на фоне редактора ≥ 4.5:1. <span id="minimum"></span> Легенда раскрывается под каждым вариантом.<br><a href="../measurements/takt-769-syntax-colors.md">Аудит и договор ролей</a></footer></main>
<script>
'use strict';
const palettes = '''+json.dumps(palettes,ensure_ascii=False)+''';
const minima = '''+json.dumps({t:round(min(x['ratio'] for x in measure if x['theme']==t),2) for t in ['light','dark']})+''';
function update() {
 const theme=document.documentElement.dataset.theme;
 for (const card of document.querySelectorAll('article')) {
  const selected=document.querySelector('#variant').value;
  card.hidden=selected!=='all'&&selected!==card.dataset.variant;
  card.querySelector('details').open=selected!=='all';
  const palette=palettes.find(p=>p.id===card.dataset.variant);
  for (const hex of card.querySelectorAll('[data-hex]')) hex.textContent=palette[theme][hex.dataset.hex];
 }
 document.querySelector('#grid').classList.toggle('single',document.querySelector('#variant').value!=='all');
 document.querySelector('#minimum').textContent='Минимум в этой теме: '+minima[theme]+':1.';
}
for (const button of document.querySelectorAll('button[data-theme]')) button.addEventListener('click',()=> {
 document.documentElement.dataset.theme=button.dataset.theme;
 for (const peer of document.querySelectorAll('button[data-theme]')) peer.setAttribute('aria-pressed',String(peer===button));
 update();
});
document.querySelector('#variant').addEventListener('change',update);update();
</script></html>'''
(root/'docs/design/takt-769-syntax-colors.html').write_text(page)
print('Minimum contrast',min(x['ratio'] for x in measure))

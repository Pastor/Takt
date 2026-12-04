/* TAKT-791. Один носитель геометрии для интерактивного макета, PNG и GIF.
 * Никакой физики: p[] — реальные отсчёты X/Y/Z. Между отсчётами допустима
 * только явно помеченная интерполяция соседних узлов прохода.
 * Поперечный проезд — Y=0; вдоль штабелей меняется Y, подъём — отдельно.
 */
(() => {
  'use strict';
  const scenarios = window.STACKER_SCENARIOS;
  const exportMode = new URLSearchParams(location.search).has('export');
  if (!Array.isArray(scenarios) || scenarios.length !== 48) throw new Error('Нужны 48 сценариев');
  const styles = {
    operational: { name:'Операционный план', description:'Крупный маркер штабелятора, видимая цель и контрастный груз. Для ежедневного просмотра GIF.', bg:'#f8faf9', panel:'#ffffff', ink:'#263442', soft:'#667989', grid:'#dbe3e6', accent:'#176d9c', tint:'#e5f2f7', load:'#c48b23', alarm:'#b64435', success:'#387a59', font:'Fira Code Web' },
    gost: { name:'Чертёж ЕСКД', description:'Только чёрные линии на белом. Типы линий, чертёжный шрифт, рамка и основная надпись.', bg:'#ffffff', panel:'#ffffff', ink:'#000000', soft:'#000000', grid:'#000000', accent:'#000000', tint:'#ffffff', load:'#000000', alarm:'#000000', success:'#000000', font:'GOST Type A' },
    diagnostic: { name:'Диагностический вид', description:'История пути и лента фаз помогают сопоставить движение с датчиками и отказами.', bg:'#111c26', panel:'#182632', ink:'#dbe9ee', soft:'#8aa2b4', grid:'#304452', accent:'#76cce5', tint:'#1b3847', load:'#e1b45e', alarm:'#ef9c85', success:'#87c1a0', font:'Fira Code Web' },
  };
  const labels = {ReturningToCharge:'Возврат на зарядку',AbortWaiting:'Безопасная отмена',MovementFault:'Останов: ошибка',MovementIdle:'Простой / цель — зарядка',DispatchMove:'Выбор маршрута',MovingToPickup:'Движение к приёмке',WaitingForkAtPickup:'Захват на приёмке',MovingToCell:'Перевозка в ячейку',WaitingForkAtCell:'Укладка в ячейку',MovingToStorage:'Движение к ячейке',WaitingForkAtStorage:'Захват в ячейке',MovingToDropoff:'Перевозка на выдачу',WaitingForkAtDropoff:'Передача на выдаче',TaskCompleting:'Задание выполнено',EmergencyCharge:'Отмена / возврат к зарядке'};
  const esc = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const point = p => [145 + p[0]*48, 165 + p[1]*23];
  const pad = n => String(n).padStart(2,'0');
  let scenarioIndex = 2, index = 5, fraction = 0, variant = 'operational', playing = false;
  let rate = 1, smooth = true, lastTime = 0, paintTime = 0;
  const $ = id => { const el=document.getElementById(id); if (!el) throw new Error(`Нет ${id}`); return el; };

  /** @param {string} style @param {object} scenario @param {number} at @param {number} blend */
  function scene(style, scenario, at, blend=0) {
    const c=styles[style], draft=style==='gost', dark=style==='diagnostic';
    const f=scenario.frames[at], next=scenario.frames[Math.min(at+1,scenario.frames.length-1)];
    const distance=f.p.reduce((sum,p,i)=>sum+Math.abs(p-next.p[i]),0);
    if(!f.fault&&!next.fault&&distance>1)throw new Error(`Скачок координат ${scenario.id}:${f.n}`);
    const moving=blend>0 && !f.fault && !next.fault && distance>0;
    const visual=moving?f.p.map((v,i)=>v+(next.p[i]-v)*blend):f.p;
    const [mx,my]=point(visual), [tx,ty]=point(f.target);
    const main=draft?2.1:1.8, thin=draft?0.75:1;
    const s=[];
    const text=(x,y,value,size=18,color=c.ink,extra='')=>s.push(`<text x="${x}" y="${y}" font-size="${size}" fill="${color}" ${extra}>${esc(value)}</text>`);
    const line=(x1,y1,x2,y2,color=c.grid,width=thin,dash='')=>s.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="${width}" ${dash?`stroke-dasharray="${dash}"`:''}/>`);
    const rect=(x,y,w,h,fill='none',stroke=c.grid,width=thin,extra='')=>s.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}" stroke="${stroke}" stroke-width="${width}" ${extra}/>`);
    const wrap=(value,width=28)=>{const rows=['']; for(const word of value.split(' ')){let n=rows.length-1;if((rows[n]+' '+word).trim().length>width&&rows[n])rows.push(word);else rows[n]=(rows[n]+' '+word).trim();} return rows;};
    s.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1260 891" role="img" aria-label="${esc(c.name)}, ${esc(scenario.title)}, такт ${f.n}. X=${f.p[0]}, Y=${f.p[1]}, Z=${f.p[2]}. ${esc(f.fault||labels[f.states[1]]||'')}" style="font-family:'${c.font}',monospace;font-weight:400"><defs><pattern id="hatch-${style}" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="7" stroke="${c.ink}" stroke-width="0.75"/></pattern><clipPath id="mapclip-${style}"><rect x="100" y="145" width="650" height="505"/></clipPath></defs>`);
    rect(0,0,1260,891,c.bg,c.bg,0);
    if(draft) {
      rect(60,15,1185,861,'none',c.ink,main);
      text(82,55,'План работы штабелятора. Вид сверху',26);
      text(82,86,`Сценарий ${scenario.id.slice(0,2)} · кадр ${f.n}/${scenario.frames.length}`,19);
      text(965,56,'ЕСКД / МАКЕТ',22);
      line(80,105,1225,105,c.ink,thin);
    } else {
      text(52,48,dark?'03 / ИСТОРИЯ И ДИАГНОСТИКА':'01 / ОПЕРАЦИОННЫЙ ПЛАН',17,c.soft);
      text(52,87,'Штабелятор · вид сверху',30);
      text(1196,46,`ТАКТ ${pad(f.n)} / ${scenario.frames.length}`,18,c.ink,'text-anchor="end"');
      text(1196,81,`t = ${(f.ms/1000).toFixed(1)} c`,18,c.soft,'text-anchor="end"');
      line(52,107,1208,107);
    }
    text(362,139,'X · НОМЕР ШТАБЕЛЯ',16,c.soft,'text-anchor="middle"');
    text(91,428,'Y · НОМЕР СЕКЦИИ',16,c.soft,'transform="rotate(-90 91 428)" text-anchor="middle"');
    // Физически различимые штабели слева от каждого продольного прохода.
    // X — адрес обслуживаемого штабеля; датчик задаёт ось прохода, а не
    // движение сквозь ячейки. Заполненность по этой модели неизвестна.
    rect(119,150,596,27,draft?'none':c.tint,c.soft,thin);
    text(710,145,'ПРОЕЗД Y=0',13,c.soft,'text-anchor="end"');
    for(let x=1;x<=10;x++) {
      const axis=145+x*48,rack=axis-36;
      rect(rack,176.5,18,460,draft?'none':c.tint,c.ink,main);
      // Две стойки и явные границы секций заметны и в небольшом GIF.
      line(rack+3,176.5,rack+3,636.5,c.ink,thin);
      line(rack+15,176.5,rack+15,636.5,c.ink,thin);
      text(axis-27,669,pad(x),15,c.ink,'text-anchor="middle"');
      line(axis,179,axis,647,c.soft,draft?thin:.7,draft?'12 4 2 4':'3 5');
      for(let y=1;y<=20;y++) {
        const py=165+y*23-11.5;
        line(rack,py,rack+18,py,c.ink,thin);
        if(y%5===0)line(rack,py+23,rack+18,py+23,c.ink,main);
      }
    }
    for(let y=1;y<=20;y++) text(119,170+y*23,y,14,c.soft,'text-anchor="end"');
    // Боковые станции — те же адреса, что в Takt, без выдуманных препятствий.
    rect(126,146,38,38,c.bg,c.soft,thin); text(145,172,'З',21,c.ink,'text-anchor="middle"');
    rect(125,179,40,22,c.bg,c.soft,thin); text(145,196,'П',17,c.ink,'text-anchor="middle"');
    rect(653,179,40,22,c.bg,c.soft,thin); text(673,196,'В',17,c.ink,'text-anchor="middle"');
    text(127,686,'З — зарядка 0,0',16,c.soft); text(360,686,'П — приёмка 0,1',16,c.soft); text(602,686,'В — выдача 11,1',16,c.soft);
    if(draft) {
      line(113,165,716,165,c.ink,thin,'18 4 3 4');
      line(145,145,145,656,c.ink,thin,'18 4 3 4');
    }
    // История состоит только из пройденных дискретных отсчётов.
    const past=[];
    for(let j=0;j<=at;j++) {const q=point(scenario.frames[j].p);if(!past.length||past.at(-1).join()!=q.join())past.push(q);}
    if(past.length>1) s.push(`<polyline points="${past.map(p=>p.join(',')).join(' ')}" fill="none" stroke="${c.accent}" stroke-width="${draft?0.75:dark?3:2}" ${draft?'stroke-dasharray="12 4 2 4 2 4"':'opacity="0.35"'} clip-path="url(#mapclip-${style})"/>`);
    if(dark) {
      const latest=new Map();
      for(let j=0;j<=at;j++)latest.set(scenario.frames[j].p.slice(0,2).join(','),{q:point(scenario.frames[j].p),n:scenario.frames[j].n});
      for(const {q,n} of [...latest.values()].slice(-6)) {
        s.push(`<circle cx="${q[0]}" cy="${q[1]}" r="4" fill="${c.accent}" opacity="0.55"/>`);
        text(q[0]+24,q[1]-12,`т${n}`,13,c.soft);
      }
    }
    // Команда цели тоже показана по проходам, без диагонального среза штабелей.
    if(Math.hypot(tx-mx,ty-my)>4) {
      const route=[visual];
      if(visual[0]!==f.target[0])route.push([visual[0],0,visual[2]],[f.target[0],0,visual[2]]);
      route.push(f.target);
      s.push(`<polyline data-route="target" points="${route.map(p=>point(p).join(',')).join(' ')}" fill="none" stroke="${c.accent}" stroke-width="${draft?thin:1.6}" stroke-dasharray="7 6"/>`);
    }
    const targetColor=f.fault?c.alarm:c.accent;
    s.push(`<path d="M${tx-23},${ty-13}h10 M${tx-23},${ty-13}v7 M${tx+23},${ty-13}h-10 M${tx+23},${ty-13}v7 M${tx-23},${ty+13}h10 M${tx-23},${ty+13}v-7 M${tx+23},${ty+13}h-10 M${tx+23},${ty+13}v-7" fill="none" stroke="${targetColor}" stroke-width="${main}"/>`);
    // Условный корпус и две вилы. Ориентация не датчик: сохраняется на плане.
    s.push(`<g transform="translate(${mx.toFixed(2)} ${my.toFixed(2)})">`);
    for(const x of [-12,9])for(const y of [-9,6])rect(x,y,3,4,c.ink,c.ink,thin);
    rect(-9,-10,18,20,draft?c.bg:c.accent,c.accent,main,draft?'':'rx="2"');
    line(-9,-6,-9-(f.fork?19:4),-6,draft?c.ink:c.accent,main);
    line(-9,6,-9-(f.fork?19:4),6,draft?c.ink:c.accent,main);
    if(f.load)rect(-6,-7,12,14,draft?`url(#hatch-${style})`:c.load,draft?c.ink:c.load,thin);
    else text(0,5,'М',12,draft?c.ink:c.bg,'text-anchor="middle"');
    if(f.fault){line(-26,-18,26,18,c.alarm,main);line(26,-18,-26,18,c.alarm,main);}
    s.push('</g>');
    // Правая полоса не перекрывает план. Груз и высота читаются независимо.
    if(!draft)rect(800,137,408,555,c.panel,dark?c.panel:c.grid,thin,'rx="8"');
    const col=824;
    text(col,166,f.fault?'ОСТАНОВ ПО ПРОВЕРКЕ':'СОСТОЯНИЕ',15,f.fault?c.alarm:c.soft);
    const stage=f.fault?`Недостоверный такт: ${f.fault}`:labels[f.states[1]];
    const liftLabels={LiftIdle:'Ожидание',LiftPositioning:'Подготовка Z',ForkExtending:'Выдвижение',LiftTransferring:'Перенос груза',ForkRetracting:'Возврат вил',LiftDone:'Возврат подтверждён',LiftCancelling:'Отмена: вернуть вилы',LiftCancelled:'Отмена завершена',LiftFault:'Ошибка подъёмника'};
    wrap(stage,25).forEach((row,j)=>text(col,202+j*27,row,22,f.fault?c.alarm:c.ink));
    line(col,253,1184,253,c.grid,thin);
    text(col,282,f.fault?'ПОСЛЕДНИЙ ДОСТОВЕРНЫЙ КАДР':'ПОЛОЖЕНИЕ / ЦЕЛЬ',f.fault?13:15,c.soft);
    text(col,315,`X ${pad(f.p[0])}   Y ${pad(f.p[1])}`,25);
    text(col,346,`Цель: X ${pad(f.target[0])}  Y ${pad(f.target[1])}`,18,c.soft);
    text(col,389,`Высота Z = ${pad(f.p[2])} / 10`,23);
    text(col,418,`Цель Z: ${f.target[2]} · ход: ${f.lift}`,17,c.soft);
    text(col,441,liftLabels[f.states[2]]||f.states[2],15,c.soft);
    for(let z=0;z<=10;z++) {
      const gy=616-z*15;
      rect(1143,gy,24,11,z===f.p[2]?(draft?`url(#hatch-${style})`:c.accent):'none',c.grid,thin);
      if(z===0||z===5||z===10)text(1180,gy+10,z,13,c.soft);
    }
    const stats=[['Груз',f.load?'НА ВИЛАХ':'НЕТ'],['Вилы',f.forkExtended?'ВЫДВИНУТЫ':f.forkRetracted?'УБРАНЫ':'В ХОДЕ'],['Батарея',f.low?'РАЗРЯЖЕНА':'НОРМА'],['Задание',f.busy?'АКТИВНО':'СВОБОДЕН']];
    stats.forEach(([name,value],j)=>{text(col,469+j*46,name,15,c.soft);text(col,490+j*46,value,18,j===2&&f.low?c.alarm:c.ink);});
    if(f.fault) text(127,721,`Входные координаты: ${(f.received||f.p).join(' / ')}; выходы не пересчитаны`,16,c.alarm);
    else text(127,721,moving?`Между отсчётами ${f.n} и ${next.n} · интерполяция`:`Отсчёт ${f.n}: положение подтверждено входами сценария`,16,c.soft);
    if(draft) {
      // Лист А3: рамка 20 мм слева и 5 мм по остальным сторонам, 3 px/мм.
      // Основная надпись размером 185×55 мм; масштаб Б/М (нет физических размеров).
      const bx=690,by=711;rect(bx,by,555,165,'none',c.ink,main);
      line(bx,by+60,bx+555,by+60,c.ink,thin);line(bx,by+105,bx+555,by+105,c.ink,thin);
      line(bx+340,by,bx+340,by+165,c.ink,thin);line(bx+410,by,bx+410,by+60,c.ink,thin);line(bx+480,by,bx+480,by+60,c.ink,thin);
      text(bx+12,by+30,'ТАКТ.791.001 · ВИД СВЕРХУ',22);text(bx+12,by+85,'Штабелятор. План перемещения',21);text(bx+12,by+135,'Учебная модель / координатная проекция',17);
      text(bx+350,by+20,'Лит.',15);text(bx+420,by+20,'Масса',15);text(bx+490,by+20,'Масштаб',15);
      text(bx+350,by+47,'М',21);text(bx+430,by+47,'—',21);text(bx+490,by+47,'Б/М',21);
      text(bx+350,by+86,`Кадр ${f.n}/${scenario.frames.length}`,20);text(bx+350,by+135,'Лист 1   Листов 1',17);
      text(83,764,'Условные обозначения',19);
      text(83,797,'М — штабелятор; штриховка — груз',17);
      text(83,825,'Уголки — цель; штрихпунктир — путь',17);
      text(83,854,'Координаты заданы отсчётами, не мм',17);
    } else {
      const events=[['ПРИНЯТО',f.ack],['ВЫПОЛНЕНО',f.done],['ОТМЕНЕНО',f.abort],['ОТКАЗ',f.reject]];
      events.forEach(([name,on],j)=>{const x=127+j*270;rect(x,750,250,43,on?(j>=2?c.alarm:c.success):c.bg,on?'none':c.grid,thin,'rx="4"');text(x+125,778,name,16,on?c.bg:c.soft,'text-anchor="middle"');});
      if(dark) {
        const w=1080/scenario.frames.length;
        scenario.frames.forEach((step,j)=>{const color=step.fault?c.alarm:step.fork?c.load:step.busy?c.accent:c.grid;rect(127+j*w,818,Math.max(.5,w-1),12,j<=at?color:c.grid,'none',0);});
        text(127,859,'Лента фаз: движение / вилы / ожидание / останов',15,c.soft);
      } else {
        text(127,840,`Сценарий ${scenario.id.slice(0,2)} · ${scenario.title.slice(0,64)}`,16,c.soft);
        text(1208,870,'Цвет + форма: груз, цель, текущее положение',13,c.soft,'text-anchor="end"');
      }
    }
    s.push('</svg>');return s.join('');
  }

  function draw() {
    const scenario=scenarios[scenarioIndex], f=scenario.frames[index];
    $('stage').innerHTML=scene(variant,scenario,index,smooth?fraction:0);
    // При выгрузке нужен один кадр; скрытые три миниатюры не строим заново.
    if(exportMode)return;
    $('scrub').max=String(scenario.frames.length-1);$('scrub').value=String(index);
    $('step').textContent=`Такт ${index+1} / ${scenario.frames.length}`;
    $('variant-name').textContent=styles[variant].name;$('variant-description').textContent=styles[variant].description;
    $('motion-note').textContent=f.fault?`Останов: ${f.fault}`:fraction>0&&smooth?'Переход между отсчётами':'Положение по трассе';
    $('play').textContent=playing?'Пауза':'Пуск';
    document.querySelectorAll('[data-style]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.style===variant)));
    $('comparison').innerHTML=Object.entries(styles).map(([key,c])=>`<div class="mini" data-preview="${key}" role="button" tabindex="0" aria-label="Выбрать ${c.name}">${scene(key,scenario,index,smooth?fraction:0)}<p>${c.name}</p></div>`).join('');
  }
  function stop(){playing=false;fraction=0;}
  function chooseStyle(value){if(!styles[value])throw new Error('Неизвестный вариант');variant=value;draw();}
  function chooseScenario(value){const n=scenarios.findIndex(s=>s.id===value);if(n<0)throw new Error('Неизвестный сценарий');stop();scenarioIndex=n;index=0;$('scenario').value=value;draw();}
  scenarios.forEach((s,i)=>{const option=document.createElement('option');option.value=s.id;option.textContent=`${s.id.slice(0,2)} · ${s.title}${s.failure?' · проверка отказа':''}`;option.selected=i===scenarioIndex;$('scenario').append(option);});
  document.querySelectorAll('[data-style]').forEach(b=>b.addEventListener('click',()=>chooseStyle(b.dataset.style)));
  $('scenario').addEventListener('change',event=>chooseScenario(event.target.value));
  $('play').addEventListener('click',()=>{if(index===scenarios[scenarioIndex].frames.length-1)index=0;playing=!playing;lastTime=performance.now();draw();});
  $('restart').addEventListener('click',()=>{stop();index=0;draw();});
  $('previous').addEventListener('click',()=>{stop();index=Math.max(0,index-1);draw();});
  $('next').addEventListener('click',()=>{stop();index=Math.min(scenarios[scenarioIndex].frames.length-1,index+1);draw();});
  $('scrub').addEventListener('input',event=>{stop();index=Number(event.target.value);draw();});
  $('speed').addEventListener('change',event=>{rate=Number(event.target.value);});
  $('smooth').addEventListener('change',event=>{smooth=event.target.checked;fraction=0;draw();});
  $('comparison').addEventListener('click',event=>{const pick=event.target.closest('[data-preview]');if(pick)chooseStyle(pick.dataset.preview);});
  $('comparison').addEventListener('keydown',event=>{if(event.key==='Enter'||event.key===' '){const pick=event.target.closest('[data-preview]');if(pick){event.preventDefault();chooseStyle(pick.dataset.preview);}}});
  function animate(time){const delta=Math.min(200,Math.max(0,time-lastTime));lastTime=time;if(playing){fraction+=delta*rate/650;if(fraction>=1){index++;fraction=0;if(index>=scenarios[scenarioIndex].frames.length-1){index=scenarios[scenarioIndex].frames.length-1;playing=false;}}if(time-paintTime>80){draw();paintTime=time;}}requestAnimationFrame(animate);}
  window.STACKER_MOCKUP={
    styles:Object.keys(styles), scenarios:scenarios.map(s=>({id:s.id,length:s.frames.length,failure:s.failure})),
    setFrame(id,at,blend=0,style=variant){stop();const s=scenarios.findIndex(x=>x.id===id);if(s<0)throw new Error(id);scenarioIndex=s;index=Math.max(0,Math.min(scenarios[s].frames.length-1,at));fraction=Math.max(0,Math.min(.999,blend));variant=style;$('scenario').value=id;draw();return {position:scenarios[s].frames[index].p,style,index};},
    state:()=>({scenario:scenarios[scenarioIndex].id,index,variant,playing,fraction}),
  };
  if(exportMode)document.body.classList.add('export-mode');
  draw();requestAnimationFrame(animate);
})();

'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');
const mineflayer = require('mineflayer');
const { pathfinder, Movements, goals } = require('mineflayer-pathfinder');
const { mineflayer: startViewer } = require('prismarine-viewer');
const { createWorker } = require('tesseract.js');

const APP_NAME = 'TeneSnoser';
const HOST = '127.0.0.1', PORT = 3000;
const config = { host: '195.58.152.21', port: 25792, version: '', auth: 'offline' };
const bots = new Map();
let nextId = 1, logs = [], workerPromise = null;

function loadConfig() {
  try {
    for (const raw of fs.readFileSync(path.join(__dirname, 'BlacksSnoser_config.txt'), 'utf8').split(/\r?\n/)) {
      const line = raw.trim(), i = line.indexOf('=');
      if (!line || line.startsWith('#') || i < 0) continue;
      const k = line.slice(0, i).trim().toLowerCase(), v = line.slice(i + 1).trim();
      if (k === 'host') config.host = v;
      if (k === 'port' && Number.isInteger(+v)) config.port = +v;
      if (k === 'version') config.version = v;
      if (k === 'authtype') config.auth = v;
    }
  } catch {}
}
loadConfig();
function log(s) { const line = '[' + new Date().toLocaleTimeString() + '] ' + s; logs.push(line); if (logs.length > 250) logs.shift(); console.log(line); }
function get(id) { const b = bots.get(String(id)); if (!b || !b.bot) throw Error('Бот не найден или отключён.'); return b; }
function pub(b) {
  const p = b.bot && b.bot.entity && b.bot.entity.position;
  return { id:b.id, username:b.username, state:b.state, viewerPort:b.viewerPort, viewerStatus:b.viewerStatus, following:b.following,
    position:p ? {x:+p.x.toFixed(1),y:+p.y.toFixed(1),z:+p.z.toFixed(1)} : null };
}
function stop(b) { try { b.bot.clearControlStates(); } catch {} try { b.bot.pathfinder.setGoal(null); } catch {} b.following=''; }
function connect(d) {
  const username = String(d.username || '').trim(), host = String(d.host || config.host).trim();
  const port = Number(d.port || config.port), auth = d.auth || config.auth, version = String(d.version || config.version || '').trim();
  if (!/^[A-Za-z0-9_]{3,16}$/.test(username)) throw Error('Ник должен быть 3–16 символов: латиница, цифры и _.');
  if ([...bots.values()].some(b => b.username.toLowerCase() === username.toLowerCase() && b.state !== 'Отключён')) throw Error('Такой ник уже подключён.');
  if (!host || host.length > 253 || !Number.isInteger(port) || port < 1 || port > 65535) throw Error('Некорректный адрес или порт.');
  if (!['offline','microsoft'].includes(auth)) throw Error('Тип авторизации должен быть offline или microsoft.');
  const id = String(nextId++), entry = {id,username,state:'Подключение…',bot:null,viewerPort:31000+Number(id),viewerStatus:'Ожидание появления в мире',following:''};
  bots.set(id,entry);
  const opts = {host,port,username,auth}; if (version) opts.version=version;
  log('#'+id+' '+username+': подключение к '+host+':'+port);
  const bot = mineflayer.createBot(opts); entry.bot=bot; bot.loadPlugin(pathfinder);
  bot.on('login',()=>{entry.state='Авторизация';log('#'+id+': login');});
  bot.once('spawn',async()=>{
    entry.state='В сети'; log('#'+id+': появился в мире');
    try { bot.pathfinder.setMovements(new Movements(bot,require('minecraft-data')(bot.version))); } catch(e) { log('Pathfinder: '+e.message); }
    try { await startViewer(bot,{port:entry.viewerPort,firstPerson:true,viewDistance:8}); entry.viewerStatus='Камера запущена'; log('#'+id+': камера доступна на http://127.0.0.1:'+entry.viewerPort); } catch(e) { entry.viewerStatus='Ошибка: '+e.message; log('#'+id+': камера не запустилась — '+e.message); }
  });
  bot.on('kicked',r=>log('#'+id+': кик — '+(typeof r==='string'?r:JSON.stringify(r))));
  bot.on('error',e=>log('#'+id+': '+e.message));
  bot.on('message',m=>log('#'+id+' ← '+m.toString()));
  bot.on('end',r=>{entry.state='Отключён';entry.bot=null;entry.following='';entry.viewerStatus='Бот отключён';log('#'+id+': соединение закрыто ('+(r||'без причины')+')');});
  return pub(entry);
}
function disconnect(id) {
  const b=bots.get(String(id)); if(!b) throw Error('Бот не найден.');
  if(b.bot){stop(b);const bot=b.bot;b.bot=null;try{bot.quit('Отключение из GUI');}catch{}}
  b.state='Отключён';b.following='';log('#'+id+': отключён');
}
function chat(d) {
  const msg=String(d.message||'').trim(); if(!msg||msg.length>256) throw Error('Сообщение должно содержать 1–256 символов.');
  const list=d.all?[...bots.values()].filter(b=>b.bot&&b.bot.player):[get(d.id)];
  if(!list.length) throw Error('Нет подключённых ботов.');
  for(const b of list) if(b.bot&&b.bot.player){b.bot.chat(msg);log('#'+b.id+' → '+msg);}
}
function move(d) {
  const b=get(d.id), key=String(d.direction);
  if(!b.bot.entity) throw Error('Бот ещё не появился в мире.');
  if(!['forward','back','left','right','jump','sneak'].includes(key)) throw Error('Недопустимое движение.');
  const ms=Math.max(100,Math.min(2000,Number(d.duration)||500));
  b.bot.setControlState(key,true);setTimeout(()=>{if(b.bot)try{b.bot.setControlState(key,false);}catch{}},ms);
}
function follow(d) {
  const b=get(d.id), name=String(d.player||'').trim(), distance=Math.max(2,Math.min(12,Number(d.distance)||3));
  const player=b.bot.players[name]; if(!name||!player||!player.entity) throw Error('Игрок не указан или не виден боту.');
  b.bot.pathfinder.setGoal(new goals.GoalFollow(player.entity,distance),true);b.following=name;
}
async function ocrWorker() {
  if(!workerPromise) workerPromise=(async()=>{const w=await createWorker('eng');await w.setParameters({tessedit_char_whitelist:'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'});return w;})();
  return workerPromise;
}
async function recognize(d) {
  const m=String(d.image||'').match(/^data:image\/(?:png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/);
  if(!m||m[1].length>8000000) throw Error('Нужен PNG/JPG/WebP размером до 6 МБ.');
  const w=await ocrWorker(), result=await w.recognize(Buffer.from(m[1],'base64'));
  const text=result.data.text.replace(/\s+/g,'').trim(), confidence=Math.round(result.data.confidence||0);
  log('OCR: '+text+' ('+confidence+'%)');return {text,confidence};
}

const html = [
'<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>TeneSnoser</title>',
'<style>:root{color-scheme:dark;--bg:#090e1b;--panel:#121b2e;--line:#263653;--txt:#eaf0ff;--muted:#91a2c2;--purple:#8b70ff;--green:#32c48d}*{box-sizing:border-box}body{margin:0;background:radial-gradient(ellipse at 15% 0,#1b2850 0,transparent 42%),var(--bg);color:var(--txt);font:14px/1.45 system-ui,Segoe UI,sans-serif}main{max-width:1250px;margin:auto;padding:25px 18px}.head{display:flex;justify-content:space-between;margin-bottom:20px}h1{font-size:24px;margin:0}h2{font-size:15px;margin:0 0 13px}.muted,small{color:var(--muted);font-size:12px}.layout{display:grid;grid-template-columns:300px 1fr;gap:15px}.card{background:linear-gradient(180deg,var(--panel),#0c1425);border:1px solid var(--line);border-radius:15px;padding:16px;margin-bottom:15px;min-width:0}input,select{width:100%;padding:10px;background:#080f1e;color:var(--txt);border:1px solid var(--line);border-radius:9px}label{display:block;color:var(--muted);font-size:12px;margin:9px 0 5px}button{border:0;border-radius:9px;padding:10px 13px;background:var(--purple);color:white;font-weight:650;cursor:pointer}button.secondary{background:#263653}button.danger{background:#a8324b}button.green{background:#147d60}.row,.actions{display:flex;gap:8px;align-items:center;margin-top:10px}.row>*{flex:1;min-width:0}.actions{flex-wrap:wrap}.botlist{display:grid;gap:7px}.bot{padding:10px;border:1px solid var(--line);border-radius:10px;background:#0a1324;cursor:pointer}.bot.active{border-color:var(--purple)}.bot strong,.bot span,.bot small{display:block}.tag{color:var(--green)}.tabs{display:flex;gap:7px;flex-wrap:wrap;margin-bottom:12px}.tabs button{background:#202d48}.tabs button.active{background:var(--purple)}.camera{height:420px;border:1px solid var(--line);border-radius:10px;background:#050914}.camera iframe{width:100%;height:100%;border:0}.logs{height:170px;overflow:auto;background:#070c16;border:1px solid var(--line);border-radius:9px;padding:10px;font:11px/1.6 monospace;white-space:pre-wrap}.movegrid{display:grid;grid-template-columns:repeat(3,1fr);gap:7px;max-width:290px}.movegrid button{background:#263653}.hide{display:none!important}.preview{display:grid;grid-template-columns:1fr 1fr;gap:12px}.preview img,.preview canvas{width:100%;max-height:230px;object-fit:contain;background:#050914;border:1px solid var(--line);border-radius:9px}@media(max-width:800px){.layout{grid-template-columns:1fr}.camera{height:300px}}</style></head><body><main>',
'<div class="head"><div><h1>TENESNOSER <small>CONTROL PANEL</small></h1><div class="muted">Mineflayer · camera · follow · center OCR</div></div><div class="muted" id="summary">Ботов: 0</div></div><div class="layout"><aside>',
'<section class="card"><h2>Добавить бота</h2><label>Сервер</label><input id="host"><div class="row"><div><label>Порт</label><input id="port" type="number" value="25565"></div><div><label>Авторизация</label><select id="auth"><option value="offline">offline</option><option value="microsoft">microsoft</option></select></div></div><label>Версия Minecraft</label><select id="version"><option value="">Авто (определить сервер)</option><option>26.4.1</option><option>26.4</option><option>26.3</option><option>26.2</option><option>26.1.2</option><option>26.1.1</option><option>26.1</option><option>1.21.11</option><option>1.21.10</option><option>1.21.9</option><option>1.21.8</option><option>1.21.7</option><option>1.21.6</option><option>1.21.5</option><option>1.21.4</option><option>1.21.3</option><option>1.21.1</option><option>1.21</option><option>1.20.6</option><option>1.20.4</option><option>1.20.2</option><option>1.20.1</option><option>1.19.4</option><option>1.19.2</option><option>1.18.2</option><option>1.16.5</option></select><small>Выбери точную версию сервера или оставь «Авто».</small><label>Ник</label><input id="username" maxlength="16" placeholder="BotName01"><div class="actions"><button id="add">Подключить</button></div><p class="muted">Нет фиксированного программного лимита; фактическое число зависит от ПК, сети и правил сервера.</p></section>',
'<section class="card"><h2>Боты</h2><div class="botlist" id="bots"><small>Пока нет ботов</small></div><div class="actions"><button class="secondary" id="stopAll">Стоп всем</button></div></section></aside><div>',
'<section class="card"><h2>Камера</h2><div class="muted" id="camInfo">Выбери бота</div><div class="camera"><iframe id="camera" title="Камера"></iframe></div></section>',
'<section class="card"><div class="tabs"><button class="active" data-tab="control">Управление</button><button data-tab="chat">Чат</button><button data-tab="follow">Follow</button><button data-tab="captcha">CAPTCHA OCR</button></div>',
'<div id="tab-control"><h2>Движение</h2><div class="movegrid"><i></i><button data-move="forward">▲ Вперёд</button><i></i><button data-move="left">◀ Влево</button><button data-move="back">▼ Назад</button><button data-move="right">Вправо ▶</button></div><div class="actions"><button class="secondary" data-move="jump">Прыжок</button><button class="secondary" data-move="sneak">Shift</button><button class="danger" id="stopOne">Стоп</button></div></div>',
'<div id="tab-chat" class="hide"><h2>Ручной чат</h2><label>Сообщение</label><input id="message" maxlength="256"><div class="actions"><button id="sendOne">От выбранного</button><button class="secondary" id="sendAll">От всех</button></div><small>Автоматической рассылки нет.</small></div>',
'<div id="tab-follow" class="hide"><h2>Следовать за игроком</h2><label>Ник</label><input id="player"><label>Дистанция</label><input id="distance" type="number" min="2" max="12" value="3"><div class="actions"><button id="follow">Следовать</button><button class="secondary" id="unfollow">Остановить</button></div></div>',
'<div id="tab-captcha" class="hide"><h2>OCR центральной области карты</h2><p class="muted">Загрузи скриншот карты: будет вырезан центральный квадрат.</p><label>Изображение</label><input id="captchaFile" type="file" accept="image/png,image/jpeg,image/webp"><div class="preview"><div><small>Оригинал</small><img id="original" alt="Исходник"></div><div><small>Центр</small><canvas id="crop"></canvas></div></div><div class="actions"><button id="recognize">Распознать центр</button></div><label>Проверь ответ</label><div class="row"><input id="ocrText" placeholder="Буквы и цифры"><button class="green" id="sendCaptcha">Отправить</button></div><small id="ocrConfidence">OCR запускается при первом использовании.</small></div></section>',
'<section class="card"><h2>Логи</h2><div class="logs" id="logs"></div></section></div></div></main>',
'<script>const $=id=>document.getElementById(id);let selected=null,bots=[];async function api(u,d){const r=await fetch(u,{method:d?"POST":"GET",headers:{"Content-Type":"application/json"},body:d?JSON.stringify(d):undefined});const j=await r.json();if(!r.ok)throw Error(j.error||"Ошибка");return j}function err(e){alert(e.message)}',
'function render(){ $("bots").innerHTML="";for(const b of bots){const d=document.createElement("div");d.className="bot"+(b.id===selected?" active":"");const t=document.createElement("strong"),s=document.createElement("span"),i=document.createElement("small"),x=document.createElement("button");t.textContent="#"+b.id+" "+b.username;s.className="tag";s.textContent=b.state;i.textContent=b.following?"Следует за "+b.following:"";x.className="danger";x.textContent="Отключить";x.style.marginTop="7px";x.onclick=async e=>{e.stopPropagation();try{await api("/api/disconnect",{id:b.id});if(selected===b.id){selected=null;$("camera").src=""}refresh()}catch(z){err(z)}};d.append(t,s,i,x);d.onclick=()=>select(b.id);$("bots").append(d)}$("summary").textContent="Ботов: "+bots.length}',
'function select(id){selected=id;render();const b=bots.find(x=>x.id===id);if(b){$("camInfo").textContent=b.username+" · "+b.state+" · "+(b.viewerStatus||"камера запускается");$("camera").src=b.viewerStatus==="Камера запущена"?"http://127.0.0.1:"+b.viewerPort+"/":""}}async function refresh(){try{const s=await api("/api/status");bots=s.bots;render();if(selected){const b=bots.find(x=>x.id===selected);if(b){$("camInfo").textContent=b.username+" · "+b.state+" · "+(b.viewerStatus||"камера запускается");if(b.viewerStatus==="Камера запущена"&&!$("camera").src)$("camera").src="http://127.0.0.1:"+b.viewerPort+"/";}}$("logs").textContent=s.logs.join("\\n");$("logs").scrollTop=$("logs").scrollHeight}catch{}}',
'$("add").onclick=async()=>{try{const r=await api("/api/connect",{host:$("host").value,port:$("port").value,auth:$("auth").value,version:$("version").value,username:$("username").value});$("username").value="";await refresh();select(r.bot.id)}catch(e){err(e)}};$("stopAll").onclick=async()=>{try{await api("/api/stop-all",{});refresh()}catch(e){err(e)}};$("stopOne").onclick=async()=>{if(!selected)return alert("Выбери бота");try{await api("/api/stop",{id:selected})}catch(e){err(e)}};',
'document.querySelectorAll("[data-move]").forEach(x=>x.onclick=async()=>{if(!selected)return alert("Выбери бота");try{await api("/api/move",{id:selected,direction:x.dataset.move,duration:500})}catch(e){err(e)}});$("sendOne").onclick=async()=>{if(!selected)return alert("Выбери бота");try{await api("/api/chat",{id:selected,message:$("message").value});refresh()}catch(e){err(e)}};$("sendAll").onclick=async()=>{try{await api("/api/chat",{all:true,message:$("message").value});refresh()}catch(e){err(e)}};',
'$("follow").onclick=async()=>{if(!selected)return alert("Выбери бота");try{await api("/api/follow",{id:selected,player:$("player").value,distance:$("distance").value})}catch(e){err(e)}};$("unfollow").onclick=async()=>{if(!selected)return alert("Выбери бота");try{await api("/api/stop",{id:selected})}catch(e){err(e)}};document.querySelectorAll("[data-tab]").forEach(x=>x.onclick=()=>{document.querySelectorAll("[data-tab]").forEach(y=>y.classList.toggle("active",y===x));["control","chat","follow","captcha"].forEach(k=>$("tab-"+k).classList.toggle("hide",k!==x.dataset.tab))});',
'let imageData=null;$("captchaFile").onchange=()=>{const f=$("captchaFile").files[0];if(!f)return;const r=new FileReader();r.onload=()=>{imageData=r.result;$("original").src=imageData;const im=new Image();im.onload=()=>{const side=Math.floor(Math.min(im.width,im.height)*.42),sx=Math.floor((im.width-side)/2),sy=Math.floor((im.height-side)/2),c=$("crop"),ctx=c.getContext("2d");c.width=side;c.height=side;ctx.imageSmoothingEnabled=false;ctx.drawImage(im,sx,sy,side,side,0,0,side,side)};im.src=imageData};r.readAsDataURL(f)};',
'$("recognize").onclick=async()=>{if(!$("crop").width)return alert("Сначала загрузи скриншот");try{const r=await api("/api/ocr",{image:$("crop").toDataURL("image/png")});$("ocrText").value=r.text;$("ocrConfidence").textContent="Уверенность OCR: "+r.confidence+"%. Проверь текст."}catch(e){err(e)}};$("sendCaptcha").onclick=async()=>{if(!selected)return alert("Выбери бота");try{await api("/api/chat",{id:selected,message:$("ocrText").value});refresh()}catch(e){err(e)}};try{const cfg=await api("/api/config");$("host").value=cfg.host;$("port").value=cfg.port;$("auth").value=cfg.auth;$("version").value=cfg.version||""}catch{}setInterval(refresh,2000);refresh();</script></body></html>'
].join('\n');

function send(res,status,obj){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(obj))}
function body(req){return new Promise((resolve,reject)=>{let s='';req.on('data',c=>{s+=c;if(s.length>12000000){reject(Error('Слишком большой запрос'));req.destroy()}});req.on('end',()=>{try{resolve(s?JSON.parse(s):{})}catch{reject(Error('Некорректный JSON'))}});req.on('error',reject)})}
const server=http.createServer(async(req,res)=>{
  const u=new URL(req.url,'http://'+HOST+':'+PORT);
  if(req.method==='GET'&&u.pathname==='/'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'self' 'unsafe-inline' http://127.0.0.1:*; img-src 'self' data: blob:; connect-src 'self'; frame-src http://127.0.0.1:*"});return res.end(html)}
  if(req.method==='GET'&&u.pathname==='/api/status')return send(res,200,{bots:[...bots.values()].map(pub),logs});
  if(req.method==='GET'&&u.pathname==='/api/config')return send(res,200,{host:config.host,port:config.port,auth:config.auth,version:config.version});
  if(req.method!=='POST')return send(res,404,{error:'Не найдено'});
  try{const d=await body(req);
    if(u.pathname==='/api/connect')return send(res,200,{bot:connect(d)});
    if(u.pathname==='/api/disconnect'){disconnect(d.id);return send(res,200,{ok:true})}
    if(u.pathname==='/api/chat'){chat(d);return send(res,200,{ok:true})}
    if(u.pathname==='/api/move'){move(d);return send(res,200,{ok:true})}
    if(u.pathname==='/api/follow'){follow(d);return send(res,200,{ok:true})}
    if(u.pathname==='/api/stop'){stop(get(d.id));return send(res,200,{ok:true})}
    if(u.pathname==='/api/stop-all'){for(const b of bots.values())if(b.bot)stop(b);return send(res,200,{ok:true})}
    if(u.pathname==='/api/ocr')return send(res,200,await recognize(d));
    return send(res,404,{error:'Не найдено'});
  }catch(e){log('API: '+e.message);return send(res,400,{error:e.message})}
});
server.listen(PORT,HOST,()=>log('GUI: http://'+HOST+':'+PORT));
process.on('SIGINT',async()=>{for(const b of bots.values())if(b.bot){try{stop(b);b.bot.quit('Завершение')}catch{}}try{const w=await workerPromise;await w.terminate()}catch{}server.close(()=>process.exit(0))});

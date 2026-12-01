// ExamMyDS - Simulasi Ujian dengan Kunci Otomatis
// Jalankan: node server.js   -> buka http://IP:3000  |  admin: http://IP:3000/admin
const http = require('http'), fs = require('fs'), crypto = require('crypto');
const PORT = process.env.PORT || 3000;
const ADMIN_PASS = process.env.ADMIN_PASS || 'admin123';   // GANTI!
const DURATION = 10 * 60;                                   // detik

// Format soal (bisa diedit dari /admin -> Kelola Soal):
// tiap soal dipisah 1 baris kosong; pilihan A. B. C. D.; lalu "Jawaban: X"
const DEFAULT_TEXT = `Hasil dari 3/4 + 2/3 adalah...
A. 5/7
B. 17/12
C. 5/12
D. 7/6
Jawaban: B

Nilai x yang memenuhi 2x + 5 = 17 adalah...
A. 4
B. 5
C. 6
D. 7
Jawaban: C

Hasil dari 2^5 + 3^2 adalah...
A. 41
B. 19
C. 25
D. 34
Jawaban: A

Luas lingkaran dengan jari-jari 7 cm (pi = 22/7) adalah... cm^2
A. 44
B. 49
C. 154
D. 308
Jawaban: C

Akar-akar dari x^2 - 5x + 6 = 0 adalah...
A. 2 dan 3
B. 1 dan 6
C. -2 dan -3
D. -1 dan 6
Jawaban: A

sqrt(144) + sqrt(81) = ...
A. 19
B. 23
C. 25
D. 21
Jawaban: D

Jika f(x) = 3x - 2, maka f(4) = ...
A. 8
B. 14
C. 12
D. 10
Jawaban: D`;

function parseQ(text) {
  const out = [], blocks = String(text).split(/\n\s*\n/).map(b => b.trim()).filter(Boolean);
  for (let n = 0; n < blocks.length; n++) {
    const q = [], o = []; let a = -1;
    for (const l of blocks[n].split('\n').map(x => x.trim()).filter(Boolean)) {
      let m;
      if ((m = l.match(/^jawaban\s*:\s*([A-Za-z])/i))) a = m[1].toUpperCase().charCodeAt(0) - 65;
      else if ((m = l.match(/^([A-Ha-h])[.)]\s*(.*)$/))) o.push(m[2]);
      else if (!o.length) q.push(l);
    }
    if (!q.length || o.length < 2 || a < 0 || a >= o.length)
      return { error: 'Soal nomor ' + (n + 1) + ' tidak valid (cek teks soal, pilihan A/B/C/D, dan baris "Jawaban: X")' };
    out.push({ q: q.join('\n'), o, a });
  }
  return out.length ? { list: out } : { error: 'Belum ada soal' };
}
let QTEXT = DEFAULT_TEXT;
try { QTEXT = JSON.parse(fs.readFileSync('./questions.json', 'utf8')).text || DEFAULT_TEXT; } catch (e) {}
let QUESTIONS = (parseQ(QTEXT).list || parseQ(DEFAULT_TEXT).list);

const DB = './data.json';
let sessions = {};
try { sessions = JSON.parse(fs.readFileSync(DB, 'utf8')); } catch (e) {}
const save = () => { try { fs.writeFileSync(DB, JSON.stringify(sessions)); } catch (e) {} };
const adminTokens = new Set();

const state = s => ({
  id: s.id, name: s.name, locked: s.locked, finished: s.finished, score: s.finished ? s.score : null,
  total: QUESTIONS.length, endsAt: s.endsAt, answers: s.answers,
  questions: (!s.locked && !s.finished) ? QUESTIONS.map(({ q, o }) => ({ q, o })) : [],
});
const send = (res, code, data, type) => {
  res.writeHead(code, { 'Content-Type': type || 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(type ? data : JSON.stringify(data));
};
const body = req => new Promise(r => {
  let b = ''; req.on('data', c => { b += c; if (b.length > 1e6) req.destroy(); });
  req.on('end', () => { try { r(JSON.parse(b || '{}')); } catch (e) { r({}); } });
});
const isAdmin = req => /(?:^|;\s*)adm=([a-f0-9]+)/.test(req.headers.cookie || '') && adminTokens.has(RegExp.$1);
const score = s => QUESTIONS.reduce((n, q, i) => n + (s.answers[i] === q.a ? 1 : 0), 0);

const STUDENT_HTML = String.raw`<!doctype html><html lang="id"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>ExamMyDS</title>
<style>
*{box-sizing:border-box}body{margin:0;font-family:system-ui,sans-serif;background:#f1f5f9;color:#0f172a}
.wrap{max-width:640px;margin:0 auto;padding:20px}.card{background:#fff;border-radius:14px;padding:22px;box-shadow:0 2px 10px #0001}
h1{margin:0 0 6px;font-size:22px}input{width:100%;padding:12px;margin:8px 0;border:1px solid #cbd5e1;border-radius:8px;font-size:16px}
button{background:#2563eb;color:#fff;border:0;padding:12px 18px;border-radius:8px;font-size:16px;cursor:pointer}
button.sec{background:#e2e8f0;color:#0f172a}.opt{display:block;padding:12px;margin:8px 0;border:1px solid #cbd5e1;border-radius:8px;cursor:pointer}
.opt.sel{background:#dbeafe;border-color:#2563eb}.bar{display:flex;justify-content:space-between;margin-bottom:12px;font-weight:600}
.nav{display:flex;gap:6px;flex-wrap:wrap;margin:14px 0}.nav button{padding:8px 12px;background:#e2e8f0;color:#0f172a}.nav button.done{background:#bbf7d0}
.lock{background:#7f1d1d;color:#fff;text-align:center;padding:40px 22px}.lock h1{font-size:28px}.muted{color:#64748b;font-size:14px}
</style></head><body><div class="wrap" id="app"></div>
<script>
var app=document.getElementById('app'),S=null,cur=0,inExam=false,id=localStorage.getItem('eid'),timer=null,poll=null;
function api(p,b){return fetch(p,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b||{})}).then(function(r){return r.json()});}
function get(p){return fetch(p,{cache:'no-store'}).then(function(r){return r.json()});}
function esc(t){var d=document.createElement('div');d.textContent=t;return d.innerHTML;}
function fmt(t){return esc(t).replace(/sqrt\(([^)]*)\)/g,'√($1)').replace(/\^(\{[^}]*\}|-?[A-Za-z0-9]+)/g,function(m,x){return '<sup>'+x.replace(/[{}]/g,'')+'</sup>';}).replace(/\*/g,'×').replace(/\n/g,'<br>');}

// ===== ALARM "TET-NET" =====
var ac=null,alarmOn=false,alarmO=null,vibT=null;
function initAudio(){try{if(!ac)ac=new (window.AudioContext||window.webkitAudioContext)();if(ac.state==='suspended')ac.resume();}catch(e){}}
function startAlarm(){
  if(alarmOn)return;alarmOn=true;initAudio();
  try{
    var o=ac.createOscillator(),g=ac.createGain(),t0=ac.currentTime;
    o.type='square';g.gain.value=0.6;o.connect(g);g.connect(ac.destination);
    for(var i=0;i<6000;i++)o.frequency.setValueAtTime(i%2?700:1000,t0+i*0.3); // tet-net selama 30 menit
    o.start();alarmO=o;
  }catch(e){}
  vibT=setInterval(function(){if(navigator.vibrate)navigator.vibrate(250);},500);
}
function stopAlarm(){alarmOn=false;clearInterval(vibT);try{if(alarmO){alarmO.stop();alarmO=null;}}catch(e){}}
document.addEventListener('pointerdown',function(){initAudio();if(S&&S.locked&&!alarmOn)startAlarm();});

function viewLogin(){
  inExam=false;
  app.innerHTML='<div class="card"><h1>ExamMyDS - Simulasi Ujian</h1><p class="muted">Durasi '+Math.round(('+DUR+')/60)+' menit. Dilarang berpindah tab/aplikasi atau keluar dari halaman ujian: layar akan <b>terkunci</b> dan hanya admin yang bisa membuka.</p>'+
  '<input id="nm" placeholder="Nama lengkap"><input id="kl" placeholder="Kelas / No. peserta"><button id="go">Mulai Ujian</button></div>';
  document.getElementById('go').onclick=function(){
    var n=document.getElementById('nm').value.trim(),k=document.getElementById('kl').value.trim();
    if(!n){alert('Isi nama dulu');return;}
    initAudio();
    try{document.documentElement.requestFullscreen&&document.documentElement.requestFullscreen();}catch(e){}
    api('/api/start',{name:n,kelas:k}).then(function(s){id=s.id;localStorage.setItem('eid',id);load(s);});
  };
}
function load(s){
  S=s;clearInterval(timer);clearInterval(poll);
  if(!s.locked)stopAlarm();
  if(s.finished)return viewDone();
  if(s.locked)return viewLocked();
  viewExam();
}
function viewLocked(){
  inExam=false;clearInterval(timer);startAlarm();
  app.innerHTML='<div class="card lock"><h1>🔒 UJIAN TERKUNCI</h1><p>Kamu terdeteksi keluar dari halaman ujian.</p><p><b>Silakan menuju admin/pengawas untuk membuka kunci.</b></p><p class="muted" style="color:#fecaca">Halaman ini akan terbuka otomatis setelah admin membuka kunci.</p></div>';
  clearInterval(poll);
  poll=setInterval(function(){get('/api/state?id='+id).then(function(s){if(!s.locked){clearInterval(poll);load(s);}});},2000);
}
function viewDone(){
  inExam=false;clearInterval(timer);clearInterval(poll);
  app.innerHTML='<div class="card"><h1>Ujian Selesai</h1><p>Nama: <b>'+esc(S.name)+'</b></p><p style="font-size:28px">Nilai: <b>'+S.score+' / '+S.total+'</b></p><button class="sec" id="nw">Peserta baru</button></div>';
  document.getElementById('nw').onclick=function(){localStorage.removeItem('eid');id=null;viewLogin();};
}
function viewExam(){
  inExam=true;var q=S.questions[cur];
  var h='<div class="card"><div class="bar"><span>Soal '+(cur+1)+' / '+S.questions.length+'</span><span id="tm"></span></div><p style="font-size:18px">'+fmt(q.q)+'</p>';
  q.o.forEach(function(o,i){h+='<label class="opt'+(S.answers[cur]===i?' sel':'')+'" data-i="'+i+'">'+String.fromCharCode(65+i)+'. '+fmt(o)+'</label>';});
  h+='<div class="nav">';S.questions.forEach(function(_,i){h+='<button data-n="'+i+'" class="'+(S.answers[i]!=null?'done':'')+'">'+(i+1)+'</button>';});
  h+='</div><button id="fin">Kumpulkan Jawaban</button></div>';
  app.innerHTML=h;
  [].forEach.call(app.querySelectorAll('.opt'),function(el){el.onclick=function(){var v=+el.dataset.i;S.answers[cur]=v;api('/api/answer',{id:id,i:cur,v:v});viewExam();};});
  [].forEach.call(app.querySelectorAll('.nav button'),function(el){el.onclick=function(){cur=+el.dataset.n;viewExam();};});
  document.getElementById('fin').onclick=function(){if(confirm('Yakin kumpulkan?'))submit();};
  tick();clearInterval(timer);timer=setInterval(tick,1000);
}
function tick(){
  var left=Math.max(0,Math.round((S.endsAt-Date.now())/1000)),el=document.getElementById('tm');
  if(el)el.textContent='⏱ '+Math.floor(left/60)+':'+('0'+left%60).slice(-2);
  if(left<=0){clearInterval(timer);submit();}
}
function submit(){inExam=false;api('/api/submit',{id:id}).then(function(s){load(s);});}

// ===== KUNCI OTOMATIS =====
function lockNow(){
  if(!inExam||!S||S.locked||S.finished)return;
  S.locked=true;
  navigator.sendBeacon('/api/lock',new Blob([JSON.stringify({id:id})],{type:'application/json'}));
  viewLocked();
}
document.addEventListener('visibilitychange',function(){if(document.hidden)lockNow();});
window.addEventListener('blur',lockNow);
window.addEventListener('pagehide',lockNow);
document.addEventListener('fullscreenchange',function(){if(!document.fullscreenElement)lockNow();});
document.addEventListener('contextmenu',function(e){if(inExam)e.preventDefault();});

if(id){get('/api/state?id='+id).then(function(s){if(s&&s.id){load(s);}else{localStorage.removeItem('eid');viewLogin();}}).catch(viewLogin);}
else viewLogin();
</script></body></html>`.replace('+DUR+', DURATION);

const ADMIN_HTML = String.raw`<!doctype html><html lang="id"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Admin - ExamMyDS</title>
<style>*{box-sizing:border-box}body{margin:0;font-family:system-ui,sans-serif;background:#f1f5f9;color:#0f172a;padding:20px}
.card{background:#fff;border-radius:14px;padding:20px;box-shadow:0 2px 10px #0001;max-width:960px;margin:0 auto;overflow-x:auto}
input{padding:10px;border:1px solid #cbd5e1;border-radius:8px;font-size:16px}button{background:#2563eb;color:#fff;border:0;padding:8px 14px;border-radius:8px;cursor:pointer}
button.r{background:#dc2626}table{width:100%;border-collapse:collapse;margin-top:12px}th,td{text-align:left;padding:8px;border-bottom:1px solid #e2e8f0;font-size:14px}
.b{padding:2px 8px;border-radius:99px;font-size:12px;color:#fff}.lk{background:#dc2626}.ok{background:#16a34a}.fn{background:#64748b}</style></head><body>
<div class="card" id="app"></div><script>
var app=document.getElementById('app'),t=null;
function esc(x){var d=document.createElement('div');d.textContent=x==null?'':x;return d.innerHTML;}
function login(msg){clearInterval(t);app.innerHTML='<h2>Admin ExamMyDS</h2><input type="password" id="pw" placeholder="Password admin"> <button id="go">Masuk</button><p style="color:#dc2626">'+(msg||'')+'</p>';
 var f=function(){fetch('/admin/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:document.getElementById('pw').value})}).then(function(r){return r.json()}).then(function(d){d.ok?dash():login('Password salah')});};
 document.getElementById('go').onclick=f;document.getElementById('pw').onkeydown=function(e){if(e.key==='Enter')f();};}
function act(p,b){return fetch(p,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b||{})}).then(function(){refresh()});}
var view='list';
function refresh(){if(view!=='list')return;fetch('/admin/api/list',{cache:'no-store'}).then(function(r){if(r.status===401){login();throw 0}return r.json()}).then(function(L){
 var lk=L.filter(function(s){return s.locked}).length;
 var h='<h2>Admin ExamMyDS</h2><p>Peserta: <b>'+L.length+'</b> | Terkunci: <b style="color:#dc2626">'+lk+'</b> <button id="ua">Buka semua kunci</button> <button id="qs">Kelola Soal</button> <button class="r" id="lo">Keluar</button></p>';
 h+='<table><tr><th>Nama</th><th>Kelas</th><th>Status</th><th>Pelanggaran</th><th>Nilai</th><th></th></tr>';
 L.forEach(function(s){var st=s.locked?'<span class="b lk">TERKUNCI</span>':s.finished?'<span class="b fn">SELESAI</span>':'<span class="b ok">UJIAN</span>';
  h+='<tr><td>'+esc(s.name)+'</td><td>'+esc(s.kelas)+'</td><td>'+st+'</td><td>'+s.violations+'</td><td>'+(s.finished?s.score+'/'+s.total:'-')+'</td><td>'+
  (s.locked?'<button data-u="'+s.id+'">Buka kunci</button> ':'')+'<button class="r" data-d="'+s.id+'">Hapus</button></td></tr>';});
 app.innerHTML=h+'</table>';
 document.getElementById('ua').onclick=function(){act('/admin/api/unlock',{all:true})};
 document.getElementById('qs').onclick=soal;
 document.getElementById('lo').onclick=function(){fetch('/admin/logout',{method:'POST'}).then(function(){login()})};
 [].forEach.call(app.querySelectorAll('[data-u]'),function(b){b.onclick=function(){act('/admin/api/unlock',{id:b.dataset.u})}});
 [].forEach.call(app.querySelectorAll('[data-d]'),function(b){b.onclick=function(){if(confirm('Hapus peserta?'))act('/admin/api/delete',{id:b.dataset.d})}});
 }).catch(function(){});}
function soal(){
 view='soal';clearInterval(t);
 fetch('/admin/api/questions').then(function(r){return r.json()}).then(function(d){
  app.innerHTML='<h2>Kelola Soal</h2><p style="font-size:14px;color:#475569">Pisahkan tiap soal dengan <b>satu baris kosong</b>. Tulis pilihan <b>A. B. C. D.</b> lalu baris <b>Jawaban: B</b>. Pangkat: x^2 atau 2^{10}, akar: sqrt(16), kali: *, pecahan: 3/4.</p><textarea id="qt" style="width:100%;height:400px;font-family:monospace;font-size:14px;padding:10px"></textarea><p><button id="sv">Simpan soal</button> <button class="r" id="bk">Kembali</button> <span id="ms"></span></p><p style="font-size:13px;color:#dc2626">Jangan ubah soal saat ujian sedang berlangsung.</p>';
  document.getElementById('qt').value=d.text;
  document.getElementById('sv').onclick=function(){
   fetch('/admin/api/questions',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:document.getElementById('qt').value})}).then(function(r){return r.json()}).then(function(x){
    var m=document.getElementById('ms');m.style.color=x.ok?'#16a34a':'#dc2626';m.textContent=x.ok?('Tersimpan: '+x.count+' soal'):x.error;});
  };
  document.getElementById('bk').onclick=function(){view='list';dash();};
 });
}
function dash(){refresh();clearInterval(t);t=setInterval(refresh,2000);}
dash();
</script></body></html>`;

http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x'), p = u.pathname;
  try {
    if (req.method === 'GET' && p === '/') return send(res, 200, STUDENT_HTML, 'text/html; charset=utf-8');
    if (req.method === 'GET' && (p === '/admin' || p === '/admin/')) return send(res, 200, ADMIN_HTML, 'text/html; charset=utf-8');

    // ---- API siswa ----
    if (p === '/api/start' && req.method === 'POST') {
      const b = await body(req), id = crypto.randomBytes(8).toString('hex');
      sessions[id] = { id, name: String(b.name || '').slice(0, 60), kelas: String(b.kelas || '').slice(0, 30),
        locked: false, finished: false, violations: 0, answers: {}, score: 0, endsAt: Date.now() + DURATION * 1000 };
      save(); return send(res, 200, state(sessions[id]));
    }
    if (p === '/api/state' && req.method === 'GET') {
      const s = sessions[u.searchParams.get('id')];
      return s ? send(res, 200, state(s)) : send(res, 404, {});
    }
    if (p === '/api/lock' && req.method === 'POST') {
      const s = sessions[(await body(req)).id];
      if (s && !s.finished && !s.locked) { s.locked = true; s.violations++; save(); }
      return send(res, 200, { ok: true });
    }
    if (p === '/api/answer' && req.method === 'POST') {
      const b = await body(req), s = sessions[b.id];
      if (s && !s.locked && !s.finished && QUESTIONS[b.i] && Number.isInteger(b.v)) { s.answers[b.i] = b.v; save(); }
      return send(res, 200, { ok: true });
    }
    if (p === '/api/submit' && req.method === 'POST') {
      const s = sessions[(await body(req)).id];
      if (!s) return send(res, 404, {});
      if (!s.finished) { s.finished = true; s.locked = false; s.score = score(s); save(); }
      return send(res, 200, state(s));
    }

    // ---- Admin ----
    if (p === '/admin/login' && req.method === 'POST') {
      const b = await body(req);
      if (b.password === ADMIN_PASS) {
        const t = crypto.randomBytes(16).toString('hex'); adminTokens.add(t);
        res.setHeader('Set-Cookie', 'adm=' + t + '; HttpOnly; Path=/; SameSite=Strict');
        return send(res, 200, { ok: true });
      }
      return send(res, 200, { ok: false });
    }
    if (p === '/admin/logout') { res.setHeader('Set-Cookie', 'adm=; Max-Age=0; Path=/'); return send(res, 200, { ok: true }); }
    if (p.startsWith('/admin/api/')) {
      if (!isAdmin(req)) return send(res, 401, { error: 'unauthorized' });
      if (p === '/admin/api/list') return send(res, 200, Object.values(sessions).map(s => ({
        id: s.id, name: s.name, kelas: s.kelas, locked: s.locked, finished: s.finished,
        violations: s.violations, score: s.score, total: QUESTIONS.length })));
      if (p === '/admin/api/questions' && req.method === 'GET') return send(res, 200, { text: QTEXT });
      const b = await body(req);
      if (p === '/admin/api/questions') {
        const r = parseQ(b.text);
        if (r.error) return send(res, 200, { ok: false, error: r.error });
        QUESTIONS = r.list; QTEXT = String(b.text);
        try { fs.writeFileSync('./questions.json', JSON.stringify({ text: QTEXT })); } catch (e) {}
        return send(res, 200, { ok: true, count: QUESTIONS.length });
      }
      if (p === '/admin/api/unlock') {
        Object.values(sessions).forEach(s => { if (b.all || s.id === b.id) s.locked = false; });
        save(); return send(res, 200, { ok: true });
      }
      if (p === '/admin/api/delete') { delete sessions[b.id]; save(); return send(res, 200, { ok: true }); }
    }
    send(res, 404, { error: 'not found' });
  } catch (e) { send(res, 500, { error: 'server error' }); }
}).listen(PORT, '0.0.0.0', () => console.log('ExamMyDS jalan di http://IP-KOMPUTER:' + PORT + '  | admin: /admin'));

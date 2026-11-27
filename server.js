const http = require('http'), fs = require('fs');
const { WebSocketServer } = require('ws');

const html = fs.readFileSync(__dirname + '/index.html');
const srv = http.createServer((q, r) => {
  if (q.url.startsWith('/ping')) { r.writeHead(200); return r.end('ok'); }
  if (q.url.startsWith('/couple')) { // عکس دو نفره: فایل couple.jpg (یا png / jpeg / webp) کنار server.js
    const T = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
    for (const e in T) { const f = __dirname + '/couple.' + e;
      if (fs.existsSync(f)) { r.writeHead(200, { 'Content-Type': T[e], 'Cache-Control': 'public, max-age=3600' }); return r.end(fs.readFileSync(f)); } }
    r.writeHead(404); return r.end();
  }
  r.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  r.end(html);
});
process.on('uncaughtException', e => console.log('ERR', e));
const wss = new WebSocketServer({ server: srv });
wss.on('error', e => console.log('WSS ERR', e));

// بازی دو نفره: فقط صندلی‌های ۰ (چپ) و ۲ (راست) فعال‌اند
const ACT = [0, 2];
const ab = (p, s) => (p * 10 + s) % 40;
const fresh = () => ({ started: false, turn: 0, dice: 0, win: -1, pcs: Array(16).fill(-1) });
const rooms = new Map();
const humans = R => R.P.filter(s => s.ws).length;
const next = t => (t + 2) % 4;
const mkRoom = code => ({ code, S: fresh(), chat: [], t: Date.now(),
  P: [0, 1, 2, 3].map(() => ({ id: null, name: '', ws: null, w: 0, l: 0 })) });
function create() {
  if (rooms.size >= 300) return null;
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let c;
  do { c = ''; for (let i = 0; i < 5; i++) c += A[Math.floor(Math.random() * A.length)]; } while (rooms.has(c));
  const R = mkRoom(c); rooms.set(c, R); return R;
}
const nm = (R, k) => R.P[k].name || (ACT.includes(k) ? 'منتظر عشقم…' : '');

function can(R, p, i, d) {
  const S = R.S, s = S.pcs[p * 4 + i]; let t;
  if (s < 0) { if (d != 6) return null; t = 0; }
  else { t = s + d; if (t > 43) return null; }
  for (let j = 0; j < 4; j++) if (j != i && S.pcs[p * 4 + j] == t) return null;
  if (t < 40) // خانه شروع هر بازیکن برای حریف قفل است
    for (let q = 0; q < 4; q++) if (q != p)
      for (let j = 0; j < 4; j++) if (S.pcs[q * 4 + j] == 0 && ab(q, 0) == ab(p, t)) return null;
  return t;
}

function send(R, note, by, die) {
  R.t = Date.now();
  const extra = { n: humans(R), left: 0, names: R.P.map((s, k) => nm(R, k)), bots: R.P.map(s => !s.ws), stats: R.P.map(s => [s.w, s.l]) };
  R.P.forEach((s, k) => s.ws && s.ws.readyState == 1 &&
    s.ws.send(JSON.stringify({ me: k, room: R.code, S: { ...R.S, ...extra }, chat: R.chat, note, by, die })));
}

function doRoll(R, p) {
  const S = R.S, d = 1 + Math.floor(Math.random() * 6);
  let any = false;
  for (let i = 0; i < 4; i++) if (can(R, p, i, d) != null) any = true;
  if (any) { S.dice = d; return send(R); }
  if (d != 6) S.turn = next(S.turn);
  send(R, nm(R, p) + ' عدد ' + d + ' آورد؛ حرکت مجاز وجود نداشت' + (d == 6 ? ' و نوبت تکرار می‌شود.' : '.'), p, d);
}

function doMove(R, p, i) {
  const S = R.S, d = S.dice, t = can(R, p, i, d);
  if (t == null) return;
  S.pcs[p * 4 + i] = t;
  if (t < 40)
    for (let q = 0; q < 4; q++) if (q != p)
      for (let j = 0; j < 4; j++) {
        const s2 = S.pcs[q * 4 + j];
        if (s2 >= 0 && s2 < 40 && ab(q, s2) == ab(p, t)) S.pcs[q * 4 + j] = -1;
      }
  if ([0, 1, 2, 3].every(j => S.pcs[p * 4 + j] >= 40)) {
    S.win = p;
    R.P.forEach((s, k) => { if (s.ws) k == p ? s.w++ : s.l++; });
  } else if (d != 6) S.turn = next(S.turn);
  S.dice = 0;
  send(R);
}

wss.on('connection', ws => {
  console.log('ws connected');
  ws.on('error', e => console.log('WS ERR', e.message));
  let R = null, me = -1;
  const err = t => ws.send(JSON.stringify({ err: t }));

  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }

    if (m.t == 'join') {
      console.log('join', m.mode);
      const id = String(m.id).slice(0, 40);
      const name = String(m.name || '').trim().slice(0, 20) || 'عشقم';
      let room = null;
      if (m.mode == 'create') room = create();
      else {
        const c = String(m.code || '').trim().toUpperCase().slice(0, 8);
        room = rooms.get(c);
        if (!room && m.re && c) { room = mkRoom(c); rooms.set(c, room); }
        if (!room) return err('کد بازی نامعتبر است.');
      }
      if (!room) return err('ظرفیت سرور تکمیل است؛ کمی بعد دوباره تلاش کنید.');
      let k = ACT.find(s => room.P[s].id === id);
      if (k === undefined) k = ACT.find(s => !room.P[s].ws && !room.P[s].id);
      if (k === undefined) k = ACT.find(s => !room.P[s].ws);
      if (k === undefined) return err('این بازی مخصوص دو نفر است و ظرفیتش پر شده 💔');
      if (R && R !== room && me >= 0 && R.P[me].ws === ws) { R.P[me].ws = null; send(R); }
      R = room;
      const old = R.P[k].ws;
      const w = Math.max(0, parseInt(m.w) || 0), l = Math.max(0, parseInt(m.l) || 0);
      const keep = R.P[k].id === id && R.P[k].w + R.P[k].l >= w + l;
      R.P[k] = { id, name, ws, w: keep ? R.P[k].w : w, l: keep ? R.P[k].l : l }; me = k;
      if (old && old !== ws) old.close();
      return send(R);
    }
    if (!R || me < 0) return;
    const S = R.S;

    if (m.t == 'chat') {
      const text = String(m.text || '').trim().slice(0, 200);
      if (!text) return;
      R.chat.push({ f: me, n: R.P[me].name, text }); R.chat = R.chat.slice(-40);
      return send(R);
    }
    if (m.t == 'start') {
      if (humans(R) < 2) return send(R, 'صبر کن تا عشقت هم وارد بازی شود 💕');
      if (!S.started && S.win < 0) { S.started = true; S.turn = Math.random() < .5 ? 0 : 2; send(R); }
      return;
    }
    if (m.t == 'reset') { if (S.win >= 0) { R.S = fresh(); send(R); } return; }

    if (!S.started || S.turn != me || S.win >= 0) return;
    if (m.t == 'roll' && !S.dice) doRoll(R, me);
    if (m.t == 'move' && S.dice) doMove(R, me, +m.i);
  });

  ws.on('close', () => {
    if (R && me >= 0 && R.P[me].ws === ws) { R.P[me].ws = null; send(R); }
  });
});

// پاک‌سازی بازی‌های خالی و قدیمی (بیش از ۳۰ دقیقه بدون کاربر)
setInterval(() => {
  for (const [c, R] of rooms) if (!humans(R) && Date.now() - R.t > 30 * 60 * 1000) rooms.delete(c);
}, 5 * 60 * 1000);

srv.listen(process.env.PORT || 3000, () => console.log('server is running'));

/* Servidor multijugador de Bloquelandia (Isla libre)
 * - Sirve el juego (index.html) y un WebSocket en /ws
 * - Salas con código y contraseña opcional; hasta 8 jugadores por sala
 * - Reenvía posiciones, chat y cambios de bloques; guarda los cambios de la sala para quien entra tarde
 * - v7: reenvía la comida que llevan en la mano y la animación de comer (fd, pk, pb)
 * - v6: reenvía las armas dimensionales (tridente, pollo, abuelas), el tsunami, los NPC compartidos y el tipo de arma (tr)
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const MAX_PLAYERS = 8;
const MAX_ROOMS = 200;
const MAX_EDITS = 60000;
const FILE = path.join(__dirname, 'index.html');

/* Versión del servidor: súbela cada vez que cambies este archivo; el juego la compara y avisa en rojo si el servidor está desactualizado */
const SERVER_V = 7;
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
let html = null, htmlGz = null, buildStamp = '';
function loadHtml() {
  /* __BUILD__ se reemplaza solo por la fecha y hora (UTC) en que se publicó este index.html: así la etiqueta cambia sola en cada versión nueva */
  const t = fs.statSync(FILE).mtime;
  const p2 = (n) => String(n).padStart(2, '0');
  buildStamp = t.getUTCDate() + ' ' + MESES[t.getUTCMonth()] + ' ' + p2(t.getUTCHours()) + ':' + p2(t.getUTCMinutes()) + ' UTC';
  html = Buffer.from(fs.readFileSync(FILE, 'utf8').split('__BUILD__').join(buildStamp), 'utf8');
  htmlGz = zlib.gzipSync(html, { level: 9 });
}
loadHtml();

const server = http.createServer((req, res) => {
  const url = (req.url || '/').split('?')[0];
  if (url === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('ok · servidor v' + SERVER_V + ' · index.html publicado ' + buildStamp + ' (apariencia, helicóptero compartido, C-4, tanques, armas dimensionales, tsunami, NPC compartidos)');
    return;
  }
  if (url === '/' || url === '/index.html') {
    const gz = /\bgzip\b/.test(req.headers['accept-encoding'] || '');
    const head = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' };
    if (gz) head['Content-Encoding'] = 'gzip';
    res.writeHead(200, head);
    res.end(gz ? htmlGz : html);
    return;
  }
  /* música del baile y sonidos (.mp3, .ogg, .wav, .m4a, .webm junto al HTML), con soporte de rangos para que el navegador pueda reproducir y buscar */
  const AUDIO = { mp3: 'audio/mpeg', mpeg: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav', m4a: 'audio/mp4', webm: 'audio/webm' };
  const am = /^\/[\w.\-]+\.(mp3|mpeg|ogg|wav|m4a|webm)$/i.exec(url);
  if (am) {
    const f = path.join(__dirname, url.slice(1));
    fs.stat(f, (err, st) => {
      if (err || !st.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('No encontrado'); return; }
      const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
      let start = 0, end = st.size - 1, code = 200;
      if (m && (m[1] || m[2])) {
        if (m[1]) { start = parseInt(m[1], 10); if (m[2]) end = Math.min(end, parseInt(m[2], 10)); }
        else { start = Math.max(0, st.size - parseInt(m[2], 10)); }
        if (start > end || start >= st.size) { res.writeHead(416, { 'Content-Range': 'bytes */' + st.size }); res.end(); return; }
        code = 206;
      }
      const head = { 'Content-Type': AUDIO[am[1].toLowerCase()] || 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1, 'Cache-Control': 'public, max-age=86400' };
      if (code === 206) head['Content-Range'] = 'bytes ' + start + '-' + end + '/' + st.size;
      res.writeHead(code, head);
      fs.createReadStream(f, { start, end }).pipe(res);
    });
    return;
  }
  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('No encontrado');
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 32 * 1024 });

/** rooms: code -> { code, seed, salt, pwHash, players: Map(id -> player), edits: Map, nextId, killTimer } */
const rooms = new Map();

const hashPw = (pw, salt) => crypto.scryptSync(pw, salt, 32);
const cleanRoom = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
const cleanName = (s) => String(s || 'Jugador').replace(/[\u0000-\u001f<>&]/g, '').trim().slice(0, 16) || 'Jugador';
const cleanLook = (k) => {
  if (!k || typeof k !== 'object') return null;
  const i = (v, lo, hi) => Math.max(lo, Math.min(hi, v | 0));
  return { h: i(k.h, 0, 7), c: i(k.c, 0, 0xffffff), b: i(k.b, 0, 4), s: i(k.s, 0, 99), p: i(k.p, 0, 99), z: i(k.z, 0, 99), t: i(k.t, 0, 99) };
};
const num = (v, lo, hi, d = 0) => (typeof v === 'number' && isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);

/* limpia cualquier valor de un evento: solo números, textos cortos, listas y objetos pequeños */
const cleanVal = (v, d = 0) => {
  if (typeof v === 'number') return isFinite(v) ? Math.max(-1e6, Math.min(1e6, v)) : 0;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'string') return v.replace(/[\u0000-\u001f<>&]/g, '').slice(0, 24);
  if (Array.isArray(v) && d < 3) return v.slice(0, 200).map((x) => cleanVal(x, d + 1));
  if (v && typeof v === 'object' && d < 2) {
    const o = {};
    let n = 0;
    for (const k of Object.keys(v)) {
      if (++n > 16) break;
      if (!/^[A-Za-z0-9]{1,6}$/.test(k)) continue;
      o[k] = cleanVal(v[k], d + 1);
    }
    return o;
  }
  return 0;
};
const cleanEv = (m) => {
  const o = {};
  let n = 0;
  for (const k of Object.keys(m)) {
    if (k === 't' || k === 'k' || k === 'id') continue;
    if (!/^[A-Za-z0-9]{1,6}$/.test(k)) continue;
    if (++n > 24) break;
    o[k] = cleanVal(m[k], 0);
  }
  return o;
};

function send(ws, obj) {
  if (ws.readyState === 1) ws.send(JSON.stringify(obj));
}
function broadcast(room, obj, exceptId) {
  const data = JSON.stringify(obj);
  for (const p of room.players.values()) {
    if (p.id !== exceptId && p.ws.readyState === 1) p.ws.send(data);
  }
}

function scheduleKill(room) {
  clearTimeout(room.killTimer);
  if (room.players.size === 0) {
    room.killTimer = setTimeout(() => {
      if (room.players.size === 0) rooms.delete(room.code);
    }, 10 * 60 * 1000);
  }
}

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  let me = null, room = null;
  let bucket = 160, last = Date.now();

  ws.on('message', (raw) => {
    const now = Date.now();
    bucket = Math.min(160, bucket + (now - last) / 8);
    last = now;
    if (--bucket < 0) return; // límite de mensajes por segundo
    let m;
    try { m = JSON.parse(raw.toString()); } catch (e) { return; }
    if (!m || typeof m.t !== 'string') return;

    if (!me) {
      if (m.t !== 'join') return;
      const code = cleanRoom(m.room);
      if (code.length < 3) return send(ws, { t: 'err', m: 'El código de sala necesita al menos 3 letras o números' });
      const pw = String(m.pw || '').slice(0, 24);
      let r = rooms.get(code);
      if (m.create) {
        if (r) return send(ws, { t: 'err', m: 'Esa sala ya existe: elige otro código o pulsa «Unirme»' });
        if (rooms.size >= MAX_ROOMS) return send(ws, { t: 'err', m: 'El servidor está lleno, inténtalo más tarde' });
        const salt = crypto.randomBytes(16);
        r = {
          code,
          seed: Math.floor(Math.random() * 2147483000) + 1,
          salt,
          pwHash: pw ? hashPw(pw, salt) : null,
          players: new Map(),
          edits: new Map(),
          nextId: 1,
          ownerId: 0,
          tod: null,
          killTimer: null,
        };
        rooms.set(code, r);
      } else {
        if (!r) return send(ws, { t: 'err', m: 'Esa sala no existe. Pide el código a quien la creó o crea una nueva' });
        if (r.pwHash) {
          const ok = pw && crypto.timingSafeEqual(hashPw(pw, r.salt), r.pwHash);
          if (!ok) return send(ws, { t: 'err', m: 'Contraseña incorrecta' });
        }
      }
      if (r.players.size >= MAX_PLAYERS) return send(ws, { t: 'err', m: 'La sala está llena (máximo ' + MAX_PLAYERS + ')' });
      clearTimeout(r.killTimer);
      room = r;
      me = {
        id: r.nextId++,
        ws,
        name: cleanName(m.name),
        col: Math.max(0, Math.min(0xffffff, m.col | 0)) || 0x1e88e5,
        lk: cleanLook(m.lk),
      };
      const others = [...r.players.values()].map((p) => ({ id: p.id, name: p.name, col: p.col, lk: p.lk }));
      const edits = [];
      for (const [k, v] of r.edits) {
        const [x, y, z] = k.split(',').map(Number);
        edits.push([x, y, z, v]);
      }
      if (!r.players.size || !r.players.has(r.ownerId)) r.ownerId = me.id; // el creador (o el primero que queda) manda
      r.players.set(me.id, me);
      send(ws, { t: 'welcome', v: SERVER_V, id: me.id, room: r.code, seed: r.seed, players: others, edits, owner: r.ownerId, tod: r.tod, ns: r.ns ? 1 : 0 });
      broadcast(r, { t: 'join', p: { id: me.id, name: me.name, col: me.col, lk: me.lk } }, me.id);
      return;
    }

    if (m.t === 'lk') {
      me.lk = cleanLook(m.lk);
      broadcast(room, { t: 'lk', id: me.id, lk: me.lk }, me.id);
    } else if (m.t === 'st') {
      const out = {
        t: 'st', id: me.id,
        x: num(m.x, -1e5, 1e5), y: num(m.y, -100, 500), z: num(m.z, -1e5, 1e5),
        f: num(m.f, -20, 20), sp: num(m.sp, 0, 100),
        g: Math.max(0, Math.min(9, m.g | 0)), a: m.a ? 1 : 0, s: m.s ? 1 : 0, dn: m.dn ? 1 : 0, ps: m.ps ? 1 : 0, fl: (m.fl | 0) & 65535, dk: (m.dk | 0) & 15, rx: num(m.rx, -7, 7), rz: num(m.rz, -7, 7), bd: Math.max(0, Math.min(65535, m.bd | 0)), c: 0,
        tr: Math.max(0, Math.min(7, m.tr | 0)), // arma dimensional en mano: 1 tridente, 2 pollo, 3 abuela
        fd: Math.max(0, Math.min(1023, m.fd | 0)), // comida de la rueda que lleva en la mano (id)
        pk: Math.max(0, Math.min(15, m.pk | 0)), pb: Math.max(0, Math.min(15, m.pb | 0)), // comiendo en pupusería/café: tipo y número de mordidas
      };
      const c = m.c;
      if (c && typeof c === 'object') {
        out.c = {
          n: String(c.n || 'sedán').slice(0, 20), k: num(c.k, 0, 0xffffff),
          L: num(c.L, 1, 20, 4), W: num(c.W, 1, 6, 2), p: c.p ? 1 : 0,
          x: num(c.x, -1e5, 1e5), z: num(c.z, -1e5, 1e5), h: num(c.h, -20, 20), y: num(c.y, -100, 500, 12),
          tu: num(c.tu, -7, 7), gp: num(c.gp, -1, 1), // torreta y cañón del tanque
        };
      }
      if (m.ph && typeof m.ph === 'object') {
        out.ph = { x: num(m.ph.x, -1e5, 1e5), y: num(m.ph.y, -100, 500, 40), z: num(m.ph.z, -1e5, 1e5), h: num(m.ph.h, -20, 20) };
      }
      if (Array.isArray(m.pa)) {
        out.pa = m.pa.slice(0, 3).filter((a) => a && typeof a === 'object').map((a) => ({
          n: String(a.n || 'avioneta').slice(0, 20), k: num(a.k, 0, 0xffffff),
          L: num(a.L, 1, 20, 4), W: num(a.W, 1, 6, 2),
          x: num(a.x, -1e5, 1e5), z: num(a.z, -1e5, 1e5), h: num(a.h, -20, 20), y: num(a.y, -100, 500, 12),
        }));
      }
      if (Array.isArray(m.e)) {
        const list = [];
        for (const e of m.e.slice(0, 60)) {
          if (!Array.isArray(e) || e.length < 4) continue;
          const x = e[0] | 0, y = e[1] | 0, z = e[2] | 0, v = e[3] | 0;
          if (x < 0 || y < 0 || z < 0 || x > 4000 || z > 4000 || y > 200 || v < 0 || v > 400) continue;
          list.push([x, y, z, v]);
          if (room.edits.size < MAX_EDITS || room.edits.has(x + ',' + y + ',' + z)) room.edits.set(x + ',' + y + ',' + z, v);
        }
        if (list.length) out.e = list;
      }
      broadcast(room, out, me.id);
    } else if (m.t === 'ev') {
      const v3 = (a) => (Array.isArray(a) && a.length === 3 ? a.map((n) => num(n, -1e5, 1e5)) : null);
      const k = m.k;
      let out = null;
      if (k === 'sh') {
        const a = v3(m.a), b = v3(m.b);
        if (a && b) out = { t: 'ev', id: me.id, k, g: m.g | 0, a, b };
      } else if (k === 'rk') {
        const o = v3(m.o), d = v3(m.d);
        if (o && d) out = { t: 'ev', id: me.id, k, o, d: d.map((n) => num(n, -1.01, 1.01)) };
      } else if (k === 'dn') {
        if (me.id !== room.ownerId) return; // solo el creador cambia el día y la noche
        room.tod = m.v ? 'd' : 'n';
        out = { t: 'ev', id: me.id, k, v: m.v ? 1 : 0 };
      } else if (k === 'ns') {
        if (me.id !== room.ownerId) return; // solo el creador cambia las estrellas de la sala
        room.ns = m.v ? 1 : 0;
        out = { t: 'ev', id: me.id, k, v: room.ns };
      } else if (k === 'fe' || k === 'fa') {
        if (me.id !== room.ownerId) return;
        out = { t: 'ev', id: me.id, k, d: (m.d | 0) };
      } else if (k === 'wh') {
        out = { t: 'ev', id: me.id, k, x: num(m.x, -1e5, 1e5), z: num(m.z, -1e5, 1e5), a: num(m.a, -20, 20), c: (m.c | 0) % 6, w: num(m.w, 0, 5) };
      } else if (k === 'c4t') {
        const p = v3(m.p), v = v3(m.v);
        if (p && v) out = { t: 'ev', id: me.id, k, p, v: v.map((n) => num(n, -60, 60)) };
      } else if (k === 'c4x') {
        if (Array.isArray(m.ps)) {
          const ps = m.ps.slice(0, 90).map((n) => num(n, -1e5, 1e5));
          while (ps.length % 3) ps.pop();
          if (ps.length) out = { t: 'ev', id: me.id, k, ps };
        }
      } else if (k === 'bt') {
        const p = v3(m.p), v = v3(m.v);
        if (p && v) out = { t: 'ev', id: me.id, k, p, v: v.map((n) => num(n, -60, 60)), f: m.f ? 1 : 0 };
      } else if (k === 'ht') {
        const p = v3(m.p);
        if (p && Array.isArray(m.d) && m.d.length === 2) out = { t: 'ev', id: me.id, k, to: m.to | 0, p, d: [num(m.d[0], -1.01, 1.01), num(m.d[1], -1.01, 1.01)], dm: num(m.dm, 0, 60, 4) };
      } else if (k === 'fm') {
        // fila de NPC en zigzag: el que la pone la muestra a todos
        if (!m.v) out = { t: 'ev', id: me.id, k, v: 0 };
        else {
          const p = v3(m.p);
          if (p && Array.isArray(m.d) && m.d.length === 2) out = { t: 'ev', id: me.id, k, v: 1, p, d: [num(m.d[0], -1.01, 1.01), num(m.d[1], -1.01, 1.01)] };
        }
      } else if (k === 'gl') {
        // bloqueo de misiones especiales (g = regalo, s = crucero, j = moto acuática): solo un jugador a la vez por tipo
        const key = m.m === 'j' ? 'j' : m.m === 's' ? 's' : 'g';
        room.locks = room.locks || { g: 0, s: 0, j: 0 };
        if (m.a) {
          const cur = room.locks[key] && room.players.has(room.locks[key]) ? room.locks[key] : 0;
          if (!cur || cur === me.id) {
            room.locks[key] = me.id;
            send(ws, { t: 'ev', id: me.id, k: 'gr', ok: 1, m: key });
          } else {
            const o = room.players.get(cur);
            send(ws, { t: 'ev', id: me.id, k: 'gr', ok: 0, m: key, n: String((o && o.name) || 'Otro jugador').slice(0, 20) });
          }
        } else if (room.locks[key] === me.id) {
          room.locks[key] = 0;
        }
      } else if (k === 'gx') {
        const p = v3(m.p);
        if (p) out = { t: 'ev', id: me.id, k, p };
      } else if (k === 'tk') {
        // tanque: árbol derribado (t), auto aplastado (c) o peatón aplastado (p)
        const p = v3(m.p), s = m.s === 't' || m.s === 'c' || m.s === 'p' ? m.s : null;
        if (p && s) {
          const d = Array.isArray(m.d) ? m.d : [0, 1];
          out = { t: 'ev', id: me.id, k, s, p, d: [num(d[0], -1.01, 1.01), num(d[1], -1.01, 1.01)], n: String(m.n || '').slice(0, 20), c: num(m.c, 0, 0xffffff), L: num(m.L, 1, 20, 4), W: num(m.W, 1, 6, 2), h: num(m.h, -20, 20) };
        }
      } else if (k === 'bm') {
        const p = v3(m.p);
        if (p) out = { t: 'ev', id: me.id, k, p };
      } else if (k === 'tri' || k === 'tsu') {
        // armas dimensionales (tridente, pollo, abuelas) y tsunami: se reenvían los campos limpios
        out = Object.assign({ t: 'ev', id: me.id, k }, cleanEv(m));
      } else if (k === 'np') {
        // NPC y tráfico compartidos: solo los manda el anfitrión de la sala
        if (me.id !== room.ownerId) return;
        const ps = Array.isArray(m.ps) ? m.ps.slice(0, 60).map((a) => cleanVal(a, 1)) : [];
        const cs = Array.isArray(m.cs) ? m.cs.slice(0, 40).map((a) => cleanVal(a, 1)) : [];
        out = { t: 'ev', id: me.id, k, ps, cs };
      }
      if (out) broadcast(room, out, me.id);
    } else if (m.t === 'chat') {
      const text = String(m.m || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 120);
      if (text) broadcast(room, { t: 'chat', id: me.id, name: me.name, m: text });
    }
  });

  ws.on('close', () => {
    if (me && room) {
      room.players.delete(me.id);
      if (room.locks) { for (const k of Object.keys(room.locks)) if (room.locks[k] === me.id) room.locks[k] = 0; }
      broadcast(room, { t: 'leave', id: me.id });
      if (room.ownerId === me.id && room.players.size) {
        room.ownerId = Math.min(...room.players.keys());
        broadcast(room, { t: 'owner', id: room.ownerId });
      }
      scheduleKill(room);
    }
  });
  ws.on('error', () => {});
});

// mantiene vivas las conexiones (Render cierra las que pasan un rato sin tráfico)
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    try { ws.ping(); } catch (e) {}
  }
}, 25000);

server.listen(PORT, () => console.log('Bloquelandia multijugador escuchando en el puerto ' + PORT));

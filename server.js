'use strict';
// DARTime server: static files + a small JSON API. No dependencies, except `pg` when DATABASE_URL is set.
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto'), url = require('url');

const PORT = +process.env.PORT || 3000;
const TZ = process.env.TZ_NAME || 'Asia/Manila';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const PUBLIC = path.join(__dirname, 'public');
const DEFAULT_HASH = 'a8badc16b480c4e99f83ff4e18398785ce883f4f556725c0dd7d40730af8c953'; // BEBEBOYS / BEBEBOYKO
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const adminHash = (u, p) => sha('ojt-admin:' + String(u).trim().toLowerCase() + ':' + p);
const ENV_HASH = process.env.ADMIN_PASSWORD ? adminHash(process.env.ADMIN_USER || 'BEBEBOYS', process.env.ADMIN_PASSWORD) : '';
const CFG = { auto:true, thr:0.5, blink:false, gap:60, pause:5, photos:true, manual:false, required:540, daily:8, floor:'06:00', cap:'', lunch:60, workDays:[1,2,3,4], wdv:3, oh:'6:00 AM – 12:00 NN, 1:00 PM – 5:00 PM', supName:'', supTitle:'' };
const FIELDS = ['in', 'lo', 'li', 'out'];
const LABEL = { in:'Time in', lo:'Lunch out', li:'Lunch in', out:'Time out' };

/* ---------- storage: Postgres (Railway) or files (a volume or local disk) ---------- */
function fileStore() {
  fs.mkdirSync(path.join(DATA_DIR, 'photos'), { recursive: true });
  const dbf = path.join(DATA_DIR, 'db.json'), pf = k => path.join(DATA_DIR, 'photos', Buffer.from(k).toString('base64url') + '.txt');
  return {
    kind: 'file (' + DATA_DIR + ')',
    async getDb() { try { return JSON.parse(fs.readFileSync(dbf, 'utf8')); } catch (e) { return null; } },
    async setDb(v) { const t = dbf + '.tmp'; fs.writeFileSync(t, JSON.stringify(v)); fs.renameSync(t, dbf); },
    async putPhoto(k, v) { fs.writeFileSync(pf(k), v); },
    async photos(prefix) {
      const out = {}, enc = Buffer.from(prefix).toString('base64url');
      for (const n of fs.readdirSync(path.join(DATA_DIR, 'photos'))) {
        if (!n.endsWith('.txt')) continue; const k = Buffer.from(n.slice(0, -4), 'base64url').toString();
        if (k.startsWith(prefix)) out[k] = fs.readFileSync(path.join(DATA_DIR, 'photos', n), 'utf8');
      }
      return out;
    },
    async delPhotos(prefix) { for (const n of fs.readdirSync(path.join(DATA_DIR, 'photos'))) { const k = Buffer.from(n.slice(0, -4), 'base64url').toString(); if (k.startsWith(prefix)) fs.unlinkSync(path.join(DATA_DIR, 'photos', n)); } }
  };
}
async function pgStore() {
  let Pool; try { ({ Pool } = require('pg')); } catch (e) { throw new Error('DATABASE_URL is set but the "pg" package is missing. Run npm install.'); }
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: (process.env.PGSSL === 'off' || /\.railway\.internal/.test(process.env.DATABASE_URL)) ? false : { rejectUnauthorized: false } });
  await pool.query('CREATE TABLE IF NOT EXISTS kv (k text PRIMARY KEY, v jsonb NOT NULL)');
  await pool.query('CREATE TABLE IF NOT EXISTS photos (k text PRIMARY KEY, v text NOT NULL)');
  return {
    kind: 'postgres',
    async getDb() { const r = await pool.query("SELECT v FROM kv WHERE k='db'"); return r.rows[0] ? r.rows[0].v : null; },
    async setDb(v) { await pool.query("INSERT INTO kv (k, v) VALUES ('db', $1::jsonb) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v", [JSON.stringify(v)]); },
    async putPhoto(k, v) { await pool.query('INSERT INTO photos (k, v) VALUES ($1, $2) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v', [k, v]); },
    async photos(prefix) { const r = await pool.query('SELECT k, v FROM photos WHERE starts_with(k, $1)', [prefix]); const o = {}; r.rows.forEach(x => { o[x.k] = x.v; }); return o; },
    async delPhotos(prefix) { await pool.query('DELETE FROM photos WHERE starts_with(k, $1)', [prefix]); }
  };
}

/* ---------- state ---------- */
let store, STATE; // STATE = { rev, adminHash, db:{ v, cfg, students } }
const clone = o => JSON.parse(JSON.stringify(o));
function norm(s) { s = s || {}; const had = s.cfg && s.cfg.wdv >= 3; s.cfg = Object.assign({}, CFG, s.cfg || {}); delete s.cfg.admin; if (!had) { s.cfg.wdv = 3; const w = JSON.stringify(s.cfg.workDays); if (w === '[1,2,3,4,5]' || w === '[0,5,6]') s.cfg.workDays = [1,2,3,4]; } s.students = s.students || {}; s.v = 2; return s; }
let writing = Promise.resolve();
const persist = () => (writing = writing.then(() => store.setDb(STATE)).catch(e => console.error('persist failed', e)));

/* ---------- time in the office's time zone ---------- */
function nowParts() {
  const p = {}; new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23' }).formatToParts(new Date()).forEach(x => { p[x.type] = x.value; });
  return { date: p.year + '-' + p.month + '-' + p.day, hm: p.hour + ':' + p.minute };
}
const f12 = hm => { const [h, m] = hm.split(':').map(Number); return ((h % 12) || 12) + ':' + String(m).padStart(2, '0') + (h >= 12 ? ' PM' : ' AM'); };

/* ---------- face matching (same rule the page uses) ---------- */
const dist = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) { const d = a[i] - b[i]; s += d * d; } return Math.sqrt(s); };
function match(desc, db) {
  let best = null, second = Infinity;
  for (const id in db.students) {
    const s = db.students[id]; if (!Array.isArray(s.faces) || !s.faces.length) continue;
    let m = Infinity; for (const f of s.faces) if (Array.isArray(f) && f.length === desc.length) m = Math.min(m, dist(desc, f));
    if (!best || m < best.d) { if (best) second = Math.min(second, best.d); best = { id, d: m }; } else second = Math.min(second, m);
  }
  if (!best || best.d >= (+db.cfg.thr || 0.5)) return null;
  if (second - best.d < 0.04) return null;
  return best;
}
function pickSlot(d, mode) {
  d = d || {};
  if (mode === 'auto' || !FIELDS.includes(mode)) { if (d.out) return { err: 'Already done for today (' + f12(d.out) + ')' }; const n = FIELDS.find(f => !d[f]); return n ? { slot: n } : { err: 'Already done for today' }; }
  if (d[mode]) return { err: LABEL[mode] + ' is already recorded at ' + f12(d[mode]) };
  if ((mode === 'lo' || mode === 'out') && !d.in) return { err: 'Record Time in first' };
  if (mode === 'li' && !d.lo) return { err: 'Record Lunch out first' };
  if (mode === 'out' && d.lo && !d.li) return { err: 'Record Lunch in first' };
  return { slot: mode };
}

/* ---------- ops: the admin page sends small changes, so a punch is never overwritten ---------- */
function applyOps(db, ops) {
  for (const op of ops) {
    const p = op.p; if (!Array.isArray(p) || !p.length || p.some(x => typeof x !== 'string' || x === '__proto__' || x === 'constructor' || x === 'prototype')) continue;
    if (p[0] === 'cfg' && p[1] === 'admin') continue;
    if (p[0] !== 'cfg' && p[0] !== 'students') continue;
    if (p.length < 2) continue;
    if (op.d) {
      const chain = [db]; let o = db, ok = true;
      for (let i = 0; i < p.length - 1; i++) { o = o[p[i]]; if (!o || typeof o !== 'object') { ok = false; break; } chain.push(o); }
      if (!ok) continue; delete o[p[p.length - 1]];
      for (let i = chain.length - 1; i >= 1; i--) { if (Object.keys(chain[i]).length === 0 && !Array.isArray(chain[i])) delete chain[i - 1][p[i - 1]]; else break; }
    } else {
      let o = db; for (let i = 0; i < p.length - 1; i++) { if (!o[p[i]] || typeof o[p[i]] !== 'object') o[p[i]] = {}; o = o[p[i]]; }
      o[p[p.length - 1]] = op.v;
    }
  }
}

/* ---------- sessions and login throttle ---------- */
const sessions = new Map(), fails = new Map();
const IDLE = 30 * 60 * 1000;
function auth(req) {
  const t = (req.headers.authorization || '').replace(/^Bearer /, ''), s = sessions.get(t);
  if (!s || Date.now() - s.seen > IDLE) { sessions.delete(t); return null; }
  s.seen = Date.now(); return t;
}
const eq = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };
/* registered kiosk devices: a secret key lives on the device, only its hash is stored */
const devOk = req => { const k = String(req.headers['x-device-key'] || ''); if (!k) return false; const h = sha(k); return (STATE.devices || []).some(d => eq(d.hash, h)); };
const curHash = () => ENV_HASH || STATE.adminHash || DEFAULT_HASH;

/* ---------- http ---------- */
const MIME = { '.html':'text/html; charset=utf-8', '.png':'image/png', '.js':'text/javascript', '.css':'text/css', '.json':'application/json', '.ico':'image/x-icon', '.svg':'image/svg+xml', '.txt':'text/plain', '.webmanifest':'application/manifest+json' };
function send(res, code, obj) { const b = JSON.stringify(obj); res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(b); }
function body(req, limit = 6e6) { return new Promise((res, rej) => { let n = 0; const c = []; req.on('data', d => { n += d.length; if (n > limit) { rej(new Error('too large')); req.destroy(); } else c.push(d); }); req.on('end', () => { try { res(JSON.parse(Buffer.concat(c).toString() || '{}')); } catch (e) { rej(e); } }); req.on('error', rej); }); }

async function api(req, res, u) {
  const r = u.pathname.replace(/^\/api\//, ''), ip = req.headers['x-forwarded-for'] ? String(req.headers['x-forwarded-for']).split(',')[0].trim() : req.socket.remoteAddress;
  if (r === 'ping') return send(res, 200, { ok: true, tz: TZ, store: store.kind, lock: !!STATE.lockDevices, registered: devOk(req) });
  if (r === 'kiosk' && req.method === 'GET') {
    const db = STATE.db, c = db.cfg, st = [];
    for (const id in db.students) { const s = db.students[id]; if (s.faces && s.faces.length) st.push({ id, name: s.name, faces: s.faces }); }
    return send(res, 200, { students: st, cfg: { thr: c.thr, blink: c.blink, gap: c.gap, pause: c.pause, photos: c.photos, auto: c.auto } });
  }
  if (r === 'punch' && req.method === 'POST') {
    if (STATE.lockDevices && !devOk(req)) return send(res, 403, { ok: false, err: 'This device is not registered for punching. Ask the admin.' });
    const b = await body(req), db = STATE.db;
    if (!Array.isArray(b.desc) || b.desc.length !== 128) return send(res, 400, { err: 'bad face data' });
    const m = match(b.desc, db); if (!m) return send(res, 200, { ok: false, err: 'Face not recognized' });
    const s = db.students[m.id], { date, hm } = nowParts();
    s.days = s.days || {}; const d = s.days[date] || {}, gap = (+db.cfg.gap || 0) * 1000;
    if (d.ts && Date.now() - d.ts < gap) { const last = FIELDS.slice().reverse().map(f => d[f]).find(Boolean); return send(res, 200, { ok: false, name: s.name, err: 'Already punched at ' + (last ? f12(last) : '') + '. Wait a moment.' }); }
    const pk = pickSlot(d, b.mode); if (!pk.slot) return send(res, 200, { ok: false, name: s.name, err: pk.err });
    d[pk.slot] = hm; d.ts = Date.now(); if (d.note === undefined) d.note = ''; s.days[date] = d; STATE.rev++;
    if (b.photo && typeof b.photo === 'string' && b.photo.length < 400000 && db.cfg.photos) await store.putPhoto(m.id + '|' + date + '|' + pk.slot, b.photo);
    await persist();
    return send(res, 200, { ok: true, name: s.name, slot: pk.slot, label: LABEL[pk.slot], time: f12(hm) });
  }
  if (r === 'login' && req.method === 'POST') {
    const f = fails.get(ip) || { n: 0, until: 0 };
    if (f.until > Date.now()) return send(res, 429, { err: 'Too many tries. Wait ' + Math.ceil((f.until - Date.now()) / 1000) + ' seconds.' });
    const b = await body(req, 5e3);
    if (eq(adminHash(b.u || '', String(b.p || '')), curHash())) { fails.delete(ip); const t = crypto.randomBytes(24).toString('hex'); sessions.set(t, { seen: Date.now() }); return send(res, 200, { token: t }); }
    f.n++; if (f.n >= 5) { f.n = 0; f.until = Date.now() + 30000; } fails.set(ip, f);
    return send(res, 401, { err: f.until > Date.now() ? 'Too many tries. Wait 30 seconds.' : 'Wrong username or password' });
  }
  const tok = auth(req); if (!tok) return send(res, 401, { err: 'login' });
  if (r === 'logout') { sessions.delete(tok); return send(res, 200, { ok: true }); }
  if (r === 'admin/db' && req.method === 'GET') return send(res, 200, { rev: STATE.rev, db: STATE.db });
  if (r === 'admin/ops' && req.method === 'POST') {
    const b = await body(req); if (!Array.isArray(b.ops)) return send(res, 400, { err: 'bad ops' });
    applyOps(STATE.db, b.ops);
    for (const op of b.ops) if (op.d && Array.isArray(op.p) && op.p.length >= 2 && op.p[0] === 'students' && !STATE.db.students[op.p[1]]) await store.delPhotos(op.p[1] + '|');
    STATE.db = norm(STATE.db); STATE.rev++; await persist();
    return send(res, 200, { rev: STATE.rev });
  }
  if (r === 'admin/photos' && req.method === 'GET') return send(res, 200, await store.photos(String(u.query.sid || '') + '|' + String(u.query.ym || '')));
  if (r === 'admin/credentials' && req.method === 'POST') {
    if (ENV_HASH) return send(res, 409, { err: 'The admin login is set by the ADMIN_PASSWORD variable on the server. Change it there.' });
    const b = await body(req, 5e3); if (!b.u || String(b.p || '').length < 6) return send(res, 400, { err: 'Enter a username and a password of at least 6 characters' });
    STATE.adminHash = adminHash(b.u, String(b.p)); await persist(); return send(res, 200, { ok: true });
  }
  if (r === 'admin/devices' && req.method === 'GET') return send(res, 200, { lock: !!STATE.lockDevices, devices: (STATE.devices || []).map(d => ({ id: d.id, name: d.name, at: d.at })), thisOk: devOk(req) });
  if (r === 'admin/device' && req.method === 'POST') {
    const b = await body(req, 2e3), name = String(b.name || '').trim().slice(0, 40) || 'Kiosk';
    if ((STATE.devices || []).length >= 20) return send(res, 400, { err: 'Too many devices. Remove one first.' });
    const key = crypto.randomBytes(24).toString('hex'), id = crypto.randomBytes(4).toString('hex');
    STATE.devices = (STATE.devices || []).concat([{ id, name, hash: sha(key), at: Date.now() }]); await persist();
    return send(res, 200, { ok: true, id, key });
  }
  if (r === 'admin/device/delete' && req.method === 'POST') {
    const b = await body(req, 2e3); STATE.devices = (STATE.devices || []).filter(d => d.id !== b.id);
    if (!STATE.devices.length) STATE.lockDevices = false; await persist(); return send(res, 200, { ok: true, lock: !!STATE.lockDevices });
  }
  if (r === 'admin/devlock' && req.method === 'POST') {
    const b = await body(req, 2e3);
    if (b.on && !devOk(req)) return send(res, 400, { err: 'Register this device first, then turn the lock on.' });
    STATE.lockDevices = !!b.on; await persist(); return send(res, 200, { ok: true, lock: STATE.lockDevices });
  }
  if (r === 'admin/erase' && req.method === 'POST') { STATE.db = norm({}); STATE.rev++; await store.delPhotos(''); await persist(); return send(res, 200, { ok: true }); }
  return send(res, 404, { err: 'not found' });
}

function serve(req, res, u) {
  let p = decodeURIComponent(u.pathname); if (p === '/') p = '/index.html';
  const f = path.normalize(path.join(PUBLIC, p)); if (!f.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (e, b) => { if (e) { res.writeHead(404); return res.end('Not found'); } res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': (p === '/index.html' || p === '/sw.js' || p === '/manifest.webmanifest') ? 'no-cache' : 'public, max-age=86400' }); res.end(b); });
}

async function main() {
  store = process.env.DATABASE_URL ? await pgStore() : fileStore();
  const saved = await store.getDb();
  STATE = saved && saved.db ? saved : { rev: 1, adminHash: '', db: norm({}) };
  STATE.db = norm(STATE.db); STATE.rev = STATE.rev || 1;
  const srv = http.createServer((req, res) => {
    const u = url.parse(req.url, true);
    if (u.pathname.startsWith('/api/')) api(req, res, u).catch(e => { console.error(e); try { send(res, 500, { err: 'server error' }); } catch (x) {} });
    else serve(req, res, u);
  });
  srv.listen(PORT, () => console.log('DARTime on :' + PORT + ' · storage: ' + store.kind + ' · time zone: ' + TZ + (ENV_HASH ? ' · admin login from ADMIN_PASSWORD' : '')));
}
if (require.main === module) main(); else module.exports = { main, applyOps, match, pickSlot };

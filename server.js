'use strict';
// DARTime server: static files + a small JSON API. No dependencies, except `pg` when DATABASE_URL is set.
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto'), zlib = require('zlib');

const PORT = +process.env.PORT || 3000;
const TZ = process.env.TZ_NAME || 'Asia/Manila';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const PUBLIC = path.join(__dirname, 'public');
const VENDOR = fs.existsSync(path.join(PUBLIC, 'vendor', 'face-api.js')); // self-hosted face engine present?
const BUILD = (() => { const h = crypto.createHash('sha256'); for (const f of ['index.html', 'app.js', 'app.css', 'sw.js']) { try { h.update(fs.readFileSync(path.join(PUBLIC, f))); } catch (e) {} } try { h.update(fs.readFileSync(__filename)); } catch (e) {} return h.digest('hex').slice(0, 12); })();
const DEFAULT_HASH = 'a8badc16b480c4e99f83ff4e18398785ce883f4f556725c0dd7d40730af8c953'; // BEBEBOYS / BEBEBOYKO
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const adminHash = (u, p) => sha('ojt-admin:' + String(u).trim().toLowerCase() + ':' + p);
const ENV_HASH = process.env.ADMIN_PASSWORD ? adminHash(process.env.ADMIN_USER || 'BEBEBOYS', process.env.ADMIN_PASSWORD) : '';
const CFG = { auto:true, thr:0.55, blink:false, gap:60, pause:5, photos:true, manual:false, required:540, daily:8, floor:'06:00', cap:'', lunch:60, autoOut:'14:00', autoGap:10, workDays:[1,2,3,4], wdv:3, oh:'6:00 AM – 12:00 NN, 1:00 PM – 5:00 PM', supName:'', supTitle:'' };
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
  pool.on('error', e => console.error('Postgres connection dropped, it will reconnect:', e.message));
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
const isObj = o => !!o && typeof o === 'object' && !Array.isArray(o);
function norm(s) {
  s = isObj(s) ? s : {};
  const had = isObj(s.cfg) && s.cfg.wdv >= 3;
  s.cfg = Object.assign({}, CFG, isObj(s.cfg) ? s.cfg : {}); delete s.cfg.admin;
  if (!Array.isArray(s.cfg.workDays)) s.cfg.workDays = CFG.workDays.slice();
  if (!had) { s.cfg.wdv = 3; const w = JSON.stringify(s.cfg.workDays); if (w === '[1,2,3,4,5]' || w === '[0,5,6]') s.cfg.workDays = [1,2,3,4]; }
  const st = isObj(s.students) ? s.students : {};
  for (const id of Object.keys(st)) {
    const x = st[id]; if (!isObj(x)) { delete st[id]; continue; }
    if (!Array.isArray(x.faces)) x.faces = [];
    if (!isObj(x.days)) x.days = {};
    if (typeof x.name !== 'string' || !x.name.trim()) x.name = 'Student';
  }
  s.students = st; s.v = 2; return s;
}
let writing = Promise.resolve(), retryT = 0;
const persist = () => (writing = writing.then(() => store.setDb(STATE)).then(() => { if (retryT) { clearTimeout(retryT); retryT = 0; } }, e => {
  console.error('Could not save to the database, trying again in 5 seconds:', e.message);
  if (!retryT) retryT = setTimeout(() => { retryT = 0; persist(); }, 5000);
}));

/* ---------- time in the office's time zone ---------- */
function nowParts() {
  const p = {}; new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23' }).formatToParts(new Date()).forEach(x => { p[x.type] = x.value; });
  return { date: p.year + '-' + p.month + '-' + p.day, hm: p.hour + ':' + p.minute };
}
const toMin = s => { if (!s || typeof s !== 'string') return null; const p = s.split(':'); const h = +p[0], m = +p[1]; return (isFinite(h) && isFinite(m)) ? h * 60 + m : null; };
function dayMinutes(d, cfg, live) {
  if (!d) return 0;
  const floor = toMin(cfg.floor), cap = toMin(cfg.cap);
  const seg = (a, b) => { if (a == null || b == null) return 0; if (floor != null) a = Math.max(a, floor); if (cap != null) b = Math.min(b, cap); return Math.max(0, b - a); };
  const a = toMin(d.in), b = toMin(d.lo), c = toMin(d.li), e = toMin(d.out);
  if (a != null && e != null && b == null && c == null) { const span = seg(a, e); return span > 300 ? Math.max(0, span - (+cfg.lunch || 0)) : span; }
  let t = 0;
  if (a != null) { if (b != null) t += seg(a, b); else if (live != null && c == null && e == null) t += seg(a, live); }
  if (c != null) { if (e != null) t += seg(c, e); else if (live != null) t += seg(c, live); }
  return t;
}
function hoursOf(s, cfg) {
  const { date, hm } = nowParts(), live = toMin(hm); let total = 0;
  for (const k in (s.days || {})) total += dayMinutes(s.days[k], cfg, k === date ? live : null);
  return { todayMin: dayMinutes((s.days || {})[date], cfg, live), totalMin: total, req: +s.req || +cfg.required || 540 };
}
function kioskStats() {
  const { date } = nowParts(); let enrolled = 0, on = 0, lunch = 0, done = 0;
  for (const id in STATE.db.students) {
    const s = STATE.db.students[id]; if (Array.isArray(s.faces) && s.faces.length) enrolled++;
    const d = s.days && s.days[date]; if (!d || !d.in) continue;
    if (d.out) done++; else if (d.lo && !d.li) lunch++; else on++;
  }
  return { enrolled, on, lunch, done };
}
const f12 = hm => { const [h, m] = hm.split(':').map(Number); return ((h % 12) || 12) + ':' + String(m).padStart(2, '0') + (h >= 12 ? ' PM' : ' AM'); };

/* ---------- face matching (same rule the page uses) ---------- */
const dist = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) { const d = a[i] - b[i]; s += d * d; } return Math.sqrt(s); };
const isDesc = d => Array.isArray(d) && d.length === 128 && d.every(x => typeof x === 'number' && isFinite(x) && Math.abs(x) < 10);
function match(desc, db) {
  let best = null, second = Infinity;
  for (const id in db.students) {
    const s = db.students[id]; if (!Array.isArray(s.faces) || !s.faces.length) continue;
    let m = Infinity; for (const f of s.faces) if (isDesc(f)) m = Math.min(m, dist(desc, f));
    if (!best || m < best.d) { if (best) second = Math.min(second, best.d); best = { id, d: m }; } else second = Math.min(second, m);
  }
  if (!best || !isFinite(best.d) || best.d >= (+db.cfg.thr || 0.55)) return null;
  if (second - best.d < 0.04) return null;
  return best;
}
/* The person chooses the punch type (Time in, Lunch out, Lunch in, Time out); there is no automatic choice. */
function pickSlot(d, mode, hm, cfg) {
  d = d || {};
  if (!FIELDS.includes(mode)) return { err: 'Choose Time in, Lunch out, Lunch in or Time out first.' };
  if (d[mode]) return { err: LABEL[mode] + ' is already recorded at ' + f12(d[mode]) };
  if ((mode === 'lo' || mode === 'out') && !d.in) return { err: 'Record Time in first' };
  if (mode === 'li' && !d.lo) return { err: 'Record Lunch out first' };
  if (mode === 'out' && d.lo && !d.li) return { err: 'Record Lunch in first' };
  return { slot: mode };
}

/* ---------- ops: the admin page sends small changes, so a punch is never overwritten ---------- */
const BAD_KEY = x => typeof x !== 'string' || !x || x === '__proto__' || x === 'constructor' || x === 'prototype';
function applyOps(db, ops) {
  for (const op of ops) {
    if (!isObj(op)) continue;
    const p = op.p; if (!Array.isArray(p) || p.length < 2 || p.length > 8 || p.some(BAD_KEY)) continue;
    if (p[0] !== 'cfg' && p[0] !== 'students') continue;
    if (p[0] === 'cfg' && p[1] === 'admin') continue;
    if (op.d) {
      const chain = [db]; let o = db, ok = true;
      for (let i = 0; i < p.length - 1; i++) { o = o[p[i]]; if (!isObj(o)) { ok = false; break; } chain.push(o); }
      if (!ok || !Object.prototype.hasOwnProperty.call(o, p[p.length - 1])) continue;
      delete o[p[p.length - 1]];
      /* tidy objects that became empty (a deleted day, a deleted student), but never the 'cfg' or 'students' lists themselves */
      for (let i = chain.length - 1; i >= 2; i--) { if (Object.keys(chain[i]).length === 0) delete chain[i - 1][p[i - 1]]; else break; }
    } else {
      if (!('v' in op) || op.v === undefined) continue;
      if (p[0] === 'students' && p.length === 2 && !isObj(op.v)) continue;
      let o = db; for (let i = 0; i < p.length - 1; i++) { if (!isObj(o[p[i]])) o[p[i]] = {}; o = o[p[i]]; }
      o[p[p.length - 1]] = op.v;
    }
  }
}

/* ---------- sessions and login throttle ---------- */
const sessions = new Map(), fails = new Map();
const IDLE = 30 * 60 * 1000, MAX_AGE = 12 * 60 * 60 * 1000;
const tokHash = t => sha('session:' + t);
function auth(req) {
  const t = (req.headers.authorization || '').replace(/^Bearer /, ''); if (!t) return null;
  const h = tokHash(t), s = sessions.get(h), now = Date.now();
  if (!s || now - s.seen > IDLE || now - s.created > MAX_AGE) { if (s) { sessions.delete(h); if (STATE.sess) delete STATE.sess[h]; } return null; }
  s.seen = now; return h;
}
function addSession() {
  const t = crypto.randomBytes(24).toString('hex'), h = tokHash(t), now = Date.now();
  sessions.set(h, { seen: now, created: now });
  STATE.sess = STATE.sess || {}; STATE.sess[h] = now;
  for (const k in STATE.sess) if (now - STATE.sess[k] > MAX_AGE) { delete STATE.sess[k]; sessions.delete(k); }
  return t;
}
const eq = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };
/* registered kiosk devices: a secret key lives on the device, only its hash is stored */
const devOk = req => { const k = String(req.headers['x-device-key'] || ''); if (!k) return false; const h = sha(k); return (STATE.devices || []).some(d => eq(d.hash, h)); };
const curHash = () => ENV_HASH || STATE.adminHash || DEFAULT_HASH;

/* ---------- http ---------- */
const MIME = { '.html':'text/html; charset=utf-8', '.png':'image/png', '.js':'text/javascript', '.css':'text/css', '.json':'application/json', '.ico':'image/x-icon', '.svg':'image/svg+xml', '.txt':'text/plain', '.webmanifest':'application/manifest+json', '.webp':'image/webp', '.jpg':'image/jpeg', '.woff2':'font/woff2' };
function send(res, code, obj) {
  if (res.headersSent) return;
  let b = Buffer.from(JSON.stringify(obj)); const h = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
  if (b.length > 2048 && /\bgzip\b/.test((res.req && res.req.headers['accept-encoding']) || '')) { b = zlib.gzipSync(b, { level: 6 }); h['Content-Encoding'] = 'gzip'; h.Vary = 'Accept-Encoding'; }
  h['Content-Length'] = b.length; res.writeHead(code, h); res.end(b);
}
const httpErr = (status, msg) => Object.assign(new Error(msg), { status });
function body(req, limit = 6e6) {
  return new Promise((res, rej) => {
    let n = 0, done = false; const c = [];
    const fail = e => { if (!done) { done = true; rej(e); } };
    req.on('data', d => { if (done) return; n += d.length; if (n > limit) { fail(httpErr(413, 'That upload is too large')); req.resume(); } else c.push(d); });
    req.on('end', () => { if (done) return; done = true; let v; try { const t = Buffer.concat(c).toString(); v = t ? JSON.parse(t) : {}; } catch (e) { return rej(httpErr(400, 'Bad request')); } if (!isObj(v)) return rej(httpErr(400, 'Bad request')); res(v); });
    req.on('error', () => fail(httpErr(400, 'Bad request')));
  });
}

async function api(req, res, u) {
  const r = u.pathname.replace(/^\/api\//, ''), ip = req.headers['x-forwarded-for'] ? String(req.headers['x-forwarded-for']).split(',')[0].trim() : req.socket.remoteAddress;
  if (r === 'ping') return send(res, 200, { ok: true, tz: TZ, store: store.kind, lock: !!STATE.lockDevices, registered: devOk(req), kiosks: (STATE.devices || []).length, vendor: VENDOR, build: BUILD });
  if (r === 'kiosk' && req.method === 'GET') {
    const db = STATE.db, c = db.cfg, st = [];
    if (!STATE.lockDevices || devOk(req)) for (const id in db.students) { const s = db.students[id]; if (Array.isArray(s.faces) && s.faces.length) st.push({ id, name: s.name, faces: s.faces.filter(isDesc) }); }
    return send(res, 200, { students: st, stats: kioskStats(), cfg: { thr: c.thr, blink: c.blink, gap: c.gap, pause: c.pause, photos: c.photos, auto: c.auto, autoOut: c.autoOut, autoGap: c.autoGap } });
  }
  if (r === 'punch' && req.method === 'POST') {
    if (STATE.lockDevices && !devOk(req)) return send(res, 403, { ok: false, err: 'This device is not registered for punching. Ask the admin.' });
    const b = await body(req), db = STATE.db;
    if (!isDesc(b.desc)) return send(res, 400, { err: 'Bad face data. Please try again.' });
    const m = match(b.desc, db); if (!m) return send(res, 200, { ok: false, err: 'Face not recognized' });
    const s = db.students[m.id], { date, hm } = nowParts();
    if (!isObj(s.days)) s.days = {}; const d = isObj(s.days[date]) ? s.days[date] : {}, gap = (+db.cfg.gap || 0) * 1000;
    if (d.ts && Date.now() - d.ts < gap) { const last = FIELDS.slice().reverse().map(f => d[f]).find(Boolean); return send(res, 200, Object.assign({ ok: false, soft: true, name: s.name, err: 'Already punched at ' + (last ? f12(last) : '') + '. Wait a moment.', avatar: s.avatar || '', stats: kioskStats() }, hoursOf(s, db.cfg))); }
    const pk = pickSlot(d, b.mode, hm, db.cfg); if (!pk.slot) return send(res, 200, Object.assign({ ok: false, soft: !!pk.soft, name: s.name, err: pk.err, avatar: s.avatar || '', stats: kioskStats() }, hoursOf(s, db.cfg)));
    d[pk.slot] = hm; d.ts = Date.now(); if (d.note === undefined) d.note = ''; if (isObj(d.man)) { delete d.man[pk.slot]; if (!Object.keys(d.man).length) delete d.man; } s.days[date] = d; STATE.rev++;
    // learn: keep a few samples from the punching camera itself, so recognition gets surer every day
    if (m.d > 0.3) { if (s.faces.length >= 12) s.faces.splice(Math.min(5, s.faces.length - 1), 1); s.faces.push(b.desc.map(x => Math.round(x * 1e5) / 1e5)); }
    if (b.photo && typeof b.photo === 'string' && b.photo.startsWith('data:image/') && b.photo.length < 400000 && db.cfg.photos) await store.putPhoto(m.id + '|' + date + '|' + pk.slot, b.photo).catch(e => console.error('Could not save the punch photo:', e.message));
    await persist();
    return send(res, 200, Object.assign({ ok: true, name: s.name, slot: pk.slot, label: LABEL[pk.slot], time: f12(hm), avatar: s.avatar || '', stats: kioskStats() }, hoursOf(s, db.cfg)));
  }
  if (r === 'login' && req.method === 'POST') {
    const f = fails.get(ip) || { n: 0, until: 0 };
    if (f.until > Date.now()) return send(res, 200, { ok: false, err: 'Too many tries. Wait ' + Math.ceil((f.until - Date.now()) / 1000) + ' seconds.' });
    const b = await body(req, 5e3);
    if (eq(adminHash(String(b.u || ''), String(b.p || '')), curHash())) { fails.delete(ip); const t = addSession(); await persist(); return send(res, 200, { ok: true, token: t }); }
    f.n++; if (f.n >= 5) { f.n = 0; f.until = Date.now() + 30000; } fails.set(ip, f);
    if (fails.size > 5000) fails.clear();
    return send(res, 200, { ok: false, err: f.until > Date.now() ? 'Too many tries. Wait 30 seconds.' : 'Wrong username or password' });
  }
  const tok = auth(req); if (!tok) return send(res, 401, { err: 'login' });
  if (r === 'logout') { sessions.delete(tok); if (STATE.sess) delete STATE.sess[tok]; await persist(); return send(res, 200, { ok: true }); }
  if (r === 'admin/db' && req.method === 'GET') return send(res, 200, u.query.since && +u.query.since === STATE.rev ? { rev: STATE.rev, same: true } : { rev: STATE.rev, db: STATE.db });
  if (r === 'admin/ops' && req.method === 'POST') {
    const b = await body(req); if (!Array.isArray(b.ops)) return send(res, 400, { err: 'bad ops' });
    if (b.ops.length > 20000) return send(res, 413, { err: 'Too many changes at once' });
    const next = clone(STATE.db); applyOps(next, b.ops); const db = norm(next);
    const removed = Object.keys(STATE.db.students).filter(id => !db.students[id]);
    STATE.db = db; STATE.rev++; await persist();
    for (const id of removed) await store.delPhotos(id + '|').catch(e => console.error('Could not delete photos:', e.message));
    return send(res, 200, { rev: STATE.rev });
  }
  if (r === 'admin/photos' && req.method === 'GET') { if (!u.query.sid) return send(res, 200, {}); return send(res, 200, await store.photos(String(u.query.sid) + '|' + String(u.query.ym || ''))); }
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
    await persist(); return send(res, 200, { ok: true, lock: !!STATE.lockDevices });
  }
  if (r === 'admin/devlock' && req.method === 'POST') {
    const b = await body(req, 2e3);
    STATE.lockDevices = !!b.on; await persist(); return send(res, 200, { ok: true, lock: STATE.lockDevices });
  }
  if (r === 'admin/erase' && req.method === 'POST') { STATE.db = norm({}); STATE.rev++; await persist(); await store.delPhotos('').catch(e => console.error('Could not delete photos:', e.message)); return send(res, 200, { ok: true }); }
  return send(res, 404, { err: 'not found' });
}

/* static files: gzip for text, ETag so phones and the kiosk re-download only what changed */
const ALIAS = { '/favicon.ico': '/assets/icon-192.png', '/apple-touch-icon.png': '/assets/icon-192.png', '/apple-touch-icon-precomposed.png': '/assets/icon-192.png' };
const COMPRESS = new Set(['.html', '.js', '.css', '.json', '.svg', '.webmanifest', '.txt']);
const fileCache = new Map();
function serve(req, res, u) {
  let p; try { p = decodeURIComponent(u.pathname); } catch (e) { res.writeHead(400); return res.end(); }
  if (p === '/') p = '/index.html';
  p = ALIAS[p] || p;
  const f = path.normalize(path.join(PUBLIC, p)); if (!f.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
  fs.stat(f, (e, st) => {
    if (e || !st.isFile()) { res.writeHead(404); return res.end('Not found'); }
    const ext = path.extname(f), noCache = p === '/index.html' || p === '/sw.js' || p === '/manifest.webmanifest';
    const etag = 'W/"' + st.size.toString(16) + '-' + Math.floor(st.mtimeMs).toString(16) + '"';
    const hdr = { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': noCache ? 'no-cache' : (u.query && u.query.v ? 'public, max-age=31536000, immutable' : 'public, max-age=86400'), 'ETag': etag, 'Vary': 'Accept-Encoding', 'X-Content-Type-Options': 'nosniff' };
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, hdr); return res.end(); }
    const zip = COMPRESS.has(ext) && st.size > 1024 && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
    const out = entry => { const b = zip ? entry.gz : entry.raw; if (zip) hdr['Content-Encoding'] = 'gzip'; hdr['Content-Length'] = b.length; res.writeHead(200, hdr); res.end(req.method === 'HEAD' ? undefined : b); };
    const c = fileCache.get(f); if (c && c.etag === etag) return out(c);
    fs.readFile(f, (e2, raw) => {
      if (e2) { res.writeHead(404); return res.end('Not found'); }
      const entry = { etag, raw, gz: COMPRESS.has(ext) && raw.length > 1024 ? zlib.gzipSync(raw, { level: 9 }) : null };
      if (raw.length < 4e6) fileCache.set(f, entry);
      out(entry);
    });
  });
}

async function main() {
  store = process.env.DATABASE_URL ? await pgStore() : fileStore();
  const saved = await store.getDb();
  STATE = saved && saved.db ? saved : { rev: 1, adminHash: '', db: norm({}) };
  STATE.db = norm(STATE.db); STATE.rev = STATE.rev || 1;
  // Punching is locked to registered kiosk devices by default (v4.2). Older saves had it off, so switch it on once.
  // 0.5 was too strict for faces registered from photos; the standard for this model is about 0.6 (v4.4)
  if (STATE.thrV !== 2) { if (!(+STATE.db.cfg.thr) || +STATE.db.cfg.thr <= 0.5) STATE.db.cfg.thr = 0.55; STATE.thrV = 2; try { await persist(); } catch (e) {} }
  if (STATE.lockV !== 2) { STATE.lockDevices = true; STATE.lockV = 2; STATE.devices = Array.isArray(STATE.devices) ? STATE.devices : []; try { await persist(); } catch (e) { console.error('Could not save the device lock:', e.message); } }
  const now = Date.now(); STATE.sess = isObj(STATE.sess) ? STATE.sess : {};
  for (const h in STATE.sess) { if (now - STATE.sess[h] < MAX_AGE) sessions.set(h, { seen: now, created: STATE.sess[h] }); else delete STATE.sess[h]; }
  const srv = http.createServer((req, res) => {
    let u; try { const x = new URL(req.url, 'http://localhost'); u = { pathname: x.pathname, query: Object.fromEntries(x.searchParams) }; } catch (e) { res.writeHead(400); return res.end(); }
    if (u.pathname.startsWith('/api/')) api(req, res, u).catch(e => {
      const st = e.status || 500; if (st >= 500) console.error('API error on ' + req.method + ' ' + u.pathname + ':', e);
      send(res, st, { ok: false, err: st >= 500 ? 'The server had a problem. Please try again.' : e.message });
    });
    else serve(req, res, u);
  });
  srv.listen(PORT, () => console.log('DARTime on :' + PORT + ' · storage: ' + store.kind + ' · time zone: ' + TZ + (ENV_HASH ? ' · admin login from ADMIN_PASSWORD' : '') + (VENDOR ? ' · face engine self-hosted' : '')));
  /* on redeploy, finish saving before stopping so no punch is lost */
  let stopping = false;
  const stop = sig => { if (stopping) return; stopping = true; console.log('DARTime stopping (' + sig + '), finishing saves…'); srv.close(); writing.then(() => process.exit(0)); setTimeout(() => process.exit(0), 8000).unref(); };
  process.on('SIGTERM', () => stop('SIGTERM')); process.on('SIGINT', () => stop('SIGINT'));
}
process.on('unhandledRejection', e => console.error('Unexpected error:', e));
if (require.main === module) main(); else module.exports = { main, applyOps, match, pickSlot, dayMinutes };

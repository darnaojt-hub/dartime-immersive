'use strict';
// DARTime server: static files + a small JSON API. No dependencies, except `pg` when DATABASE_URL is set.
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto'), zlib = require('zlib');

const PORT = +process.env.PORT || 3000;
const TZ = process.env.TZ_NAME || 'Asia/Manila';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const PUBLIC = path.join(__dirname, 'public');
const VENDOR = fs.existsSync(path.join(PUBLIC, 'vendor', 'face-api.js')); // self-hosted face engine present?
const BUILD = (() => { const h = crypto.createHash('sha256'); for (const f of ['index.html', 'app.js', 'app.css', 'sw.js', 'live.html']) { try { h.update(fs.readFileSync(path.join(PUBLIC, f))); } catch (e) {} } try { h.update(fs.readFileSync(__filename)); } catch (e) {} return h.digest('hex').slice(0, 12); })();
const DEFAULT_HASH = 'a8badc16b480c4e99f83ff4e18398785ce883f4f556725c0dd7d40730af8c953'; // BEBEBOYS / BEBEBOYKO
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const adminHash = (u, p) => sha('ojt-admin:' + String(u).trim().toLowerCase() + ':' + p);
const ENV_HASH = process.env.ADMIN_PASSWORD ? adminHash(process.env.ADMIN_USER || 'BEBEBOYS', process.env.ADMIN_PASSWORD) : '';
/* the owner's private live-view login: set only by the LIVE_USER / LIVE_PASSWORD variables on the server.
   The admin cannot see, change or remove it, it never appears in the app or the change history, and it opens /live only. */
const ownHash = (u, p) => sha('ojt-own:' + String(u).trim().toLowerCase() + ':' + p);
const OWN_HASH = process.env.LIVE_USER && process.env.LIVE_PASSWORD ? ownHash(process.env.LIVE_USER, process.env.LIVE_PASSWORD) : '';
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
    async addAudit(e) { fs.appendFileSync(path.join(DATA_DIR, 'audit.jsonl'), JSON.stringify(e) + '\n'); },
    async audit(q) {
      let lines = []; try { lines = fs.readFileSync(path.join(DATA_DIR, 'audit.jsonl'), 'utf8').split('\n'); } catch (e) {}
      const out = [];
      for (let i = lines.length - 1; i >= 0 && out.length < q.limit; i--) { if (!lines[i]) continue; let e; try { e = JSON.parse(lines[i]); } catch (x) { continue; } if ((q.sid && e.sid !== q.sid) || (q.ym && e.ym !== q.ym) || (q.before && e.at >= q.before)) continue; out.push(e); }
      return out;
    },
    async putSnap(day, v) { const d = path.join(DATA_DIR, 'snaps'); fs.mkdirSync(d, { recursive: true }); const t = path.join(d, day + '.tmp'); fs.writeFileSync(t, JSON.stringify(v)); fs.renameSync(t, path.join(d, day + '.json')); },
    async snaps() { const d = path.join(DATA_DIR, 'snaps'); let n = []; try { n = fs.readdirSync(d).filter(x => x.endsWith('.json')); } catch (e) {} return n.map(x => ({ day: x.slice(0, -5), size: fs.statSync(path.join(d, x)).size })).sort((a, b) => b.day.localeCompare(a.day)); },
    async getSnap(day) { try { return JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'snaps', day + '.json'), 'utf8')); } catch (e) { return null; } },
    async delSnap(day) { try { fs.unlinkSync(path.join(DATA_DIR, 'snaps', day + '.json')); } catch (e) {} },
    async delPhotos(prefix) { for (const n of fs.readdirSync(path.join(DATA_DIR, 'photos'))) { const k = Buffer.from(n.slice(0, -4), 'base64url').toString(); if (k.startsWith(prefix)) fs.unlinkSync(path.join(DATA_DIR, 'photos', n)); } }
  };
}
async function pgStore() {
  let Pool; try { ({ Pool } = require('pg')); } catch (e) { throw new Error('DATABASE_URL is set but the "pg" package is missing. Run npm install.'); }
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: (process.env.PGSSL === 'off' || /\.railway\.internal/.test(process.env.DATABASE_URL)) ? false : { rejectUnauthorized: false } });
  pool.on('error', e => console.error('Postgres connection dropped, it will reconnect:', e.message));
  await pool.query('CREATE TABLE IF NOT EXISTS kv (k text PRIMARY KEY, v jsonb NOT NULL)');
  await pool.query('CREATE TABLE IF NOT EXISTS photos (k text PRIMARY KEY, v text NOT NULL)');
  await pool.query('CREATE TABLE IF NOT EXISTS audit (id bigserial PRIMARY KEY, at bigint NOT NULL, e jsonb NOT NULL)');
  await pool.query("CREATE INDEX IF NOT EXISTS audit_sid_at ON audit ((e->>'sid'), at)");
  await pool.query('CREATE TABLE IF NOT EXISTS snaps (day text PRIMARY KEY, v jsonb NOT NULL)');
  return {
    kind: 'postgres',
    async getDb() { const r = await pool.query("SELECT v FROM kv WHERE k='db'"); return r.rows[0] ? r.rows[0].v : null; },
    async setDb(v) { await pool.query("INSERT INTO kv (k, v) VALUES ('db', $1::jsonb) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v", [JSON.stringify(v)]); },
    async putPhoto(k, v) { await pool.query('INSERT INTO photos (k, v) VALUES ($1, $2) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v', [k, v]); },
    async photos(prefix) { const r = await pool.query('SELECT k, v FROM photos WHERE starts_with(k, $1)', [prefix]); const o = {}; r.rows.forEach(x => { o[x.k] = x.v; }); return o; },
    async delPhotos(prefix) { await pool.query('DELETE FROM photos WHERE starts_with(k, $1)', [prefix]); },
    async addAudit(e) { await pool.query('INSERT INTO audit (at, e) VALUES ($1, $2::jsonb)', [e.at, JSON.stringify(e)]); },
    async audit(q) {
      const w = [], a = [];
      if (q.sid) { a.push(q.sid); w.push("e->>'sid' = $" + a.length); }
      if (q.ym) { a.push(q.ym); w.push("e->>'ym' = $" + a.length); }
      if (q.before) { a.push(q.before); w.push('at < $' + a.length); }
      a.push(q.limit);
      const r = await pool.query('SELECT e FROM audit' + (w.length ? ' WHERE ' + w.join(' AND ') : '') + ' ORDER BY at DESC, id DESC LIMIT $' + a.length, a);
      return r.rows.map(x => x.e);
    },
    async putSnap(day, v) { await pool.query('INSERT INTO snaps (day, v) VALUES ($1, $2::jsonb) ON CONFLICT (day) DO UPDATE SET v = EXCLUDED.v', [day, JSON.stringify(v)]); },
    async snaps() { const r = await pool.query('SELECT day, length(v::text) AS size FROM snaps ORDER BY day DESC'); return r.rows.map(x => ({ day: x.day, size: +x.size })); },
    async getSnap(day) { const r = await pool.query('SELECT v FROM snaps WHERE day = $1', [day]); return r.rows[0] ? r.rows[0].v : null; },
    async delSnap(day) { await pool.query('DELETE FROM snaps WHERE day = $1', [day]); }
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
  s.students = st; s.v = 2;
  if (!isObj(s.cfg.holidays)) s.cfg.holidays = {};
  if (!isObj(s.reqs)) s.reqs = {};
  return s;
}
let writing = Promise.resolve(), retryT = 0;
const persist = () => (writing = writing.then(() => store.setDb(STATE)).then(() => { if (retryT) { clearTimeout(retryT); retryT = 0; } }, e => {
  console.error('Could not save to the database, trying again in 5 seconds:', e.message);
  if (!retryT) retryT = setTimeout(() => { retryT = 0; persist(); }, 5000);
}));

/* ---------- time in the office's time zone ---------- */
function nowParts(ms) {
  const p = {}; new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23' }).formatToParts(ms ? new Date(ms) : new Date()).forEach(x => { p[x.type] = x.value; });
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
const MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const dlabel = k => { const p = String(k).split('-').map(Number); return MON[(p[1] || 1) - 1] + ' ' + p[2]; };
const t12 = v => /^\d{1,2}:\d{2}$/.test(v || '') ? f12(v) : String(v || '');

/* ---------- change history: who changed what, and when ---------- */
function audit(who, sid, ym, kind, text, name) {
  const e = { at: Date.now(), who: String(who || ''), sid: sid || '', name: name || (sid && STATE.db.students[sid] ? STATE.db.students[sid].name : ''), ym: ym || '', kind, text: String(text).slice(0, 300) };
  store.addAudit(e).catch(x => console.error('Could not save to the change history:', x.message));
}
const SLBL = { school:'School', course:'Course', req:'Required hours', end:'End date' };
function auditDiff(a, b, who) {
  const out = [], A = a.students || {}, B = b.students || {};
  for (const id of new Set(Object.keys(A).concat(Object.keys(B)))) {
    const x = A[id], y = B[id];
    if (!x) { out.push([id, '', 'student', 'Added student ' + y.name]); continue; }
    if (!y) { out.push([id, '', 'student', 'Removed student ' + x.name]); continue; }
    if (x.name !== y.name) out.push([id, '', 'student', 'Renamed ' + x.name + ' → ' + y.name]);
    const fx = (x.faces || []).length, fy = (y.faces || []).length; if (fx !== fy) out.push([id, '', 'faces', 'Face samples ' + fx + ' → ' + fy]);
    for (const k in SLBL) if (String(x[k] == null ? '' : x[k]) !== String(y[k] == null ? '' : y[k])) out.push([id, '', 'student', SLBL[k] + ': ' + (x[k] || '–') + ' → ' + (y[k] || '–')]);
    const dx = x.days || {}, dy = y.days || {};
    for (const k of new Set(Object.keys(dx).concat(Object.keys(dy)))) {
      const p = dx[k] || {}, q = dy[k] || {};
      for (const f of FIELDS) {
        const o = p[f] || '', n = q[f] || ''; if (o === n) continue;
        const typed = q.man && q.man[f] ? ' (typed)' : '';
        out.push([id, k, 'time', dlabel(k) + ' · ' + (o && n ? LABEL[f] + ' ' + t12(o) + ' → ' + t12(n) + typed : n ? LABEL[f] + ' ' + t12(n) + ' added' + typed : LABEL[f] + ' ' + t12(o) + ' removed')]);
      }
      if ((p.note || '') !== (q.note || '')) out.push([id, k, 'note', dlabel(k) + ' · Remarks: ' + (q.note ? '“' + q.note + '”' : 'cleared')]);
    }
  }
  const cx = a.cfg || {}, cy = b.cfg || {}, ch = Object.keys(Object.assign({}, cx, cy)).filter(k => JSON.stringify(cx[k]) !== JSON.stringify(cy[k]));
  if (ch.length) out.push(['', '', 'settings', 'Settings changed: ' + ch.join(', ')]);
  for (const [sid, k, kind, text] of out.slice(0, 300)) audit(who, sid, k ? k.slice(0, 7) : '', kind, text, sid ? (B[sid] || A[sid]).name : '');
  if (out.length > 300) audit(who, '', '', 'edit', (out.length - 300) + ' more changes in the same save');
}

/* ---------- supervisor approval: an approved month is final ---------- */
const monthKey = (days, ym) => JSON.stringify(Object.keys(days || {}).filter(k => k.startsWith(ym)).sort().map(k => { const d = Object.assign({}, days[k]); delete d.ts; return [k, d]; }));

/* ---------- students: a personal link (a long secret) shows their own hours; requests need approval ---------- */
const meOf = req => { const t = String(req.headers['x-student-token'] || ''); if (t.length < 24) return null; const L = STATE.links || {}; for (const sid in L) if (eq(L[sid], t) && STATE.db.students[sid]) return sid; return null; };
const REQ_KIND = { fix: 'Correction', leave: 'Leave' }, LEAVE_T = { sick: 'SICK LEAVE', vacation: 'LEAVE', other: 'LEAVE' };
const isDate = k => /^\d{4}-\d{2}-\d{2}$/.test(k || '') && !isNaN(new Date(k + 'T00:00:00Z'));
const isHM = v => /^([01]\d|2[0-3]):[0-5]\d$/.test(v || '');
const dayList = (a, b) => { const out = []; let d = new Date(a + 'T00:00:00Z'); const e = new Date(b + 'T00:00:00Z'); while (d <= e && out.length < 62) { out.push(d.toISOString().slice(0, 10)); d = new Date(d.getTime() + 864e5); } return out; };
const dow = k => new Date(k + 'T00:00:00Z').getUTCDay();
function reqText(q) {
  if (q.kind === 'fix') return dlabel(q.date) + ' · ' + LABEL[q.slot] + ' ' + f12(q.time) + ' (' + q.reason + ')';
  return (q.from === q.to ? dlabel(q.from) : dlabel(q.from) + ' to ' + dlabel(q.to)) + ' · ' + (LEAVE_T[q.type] || 'LEAVE').toLowerCase() + ' (' + q.reason + ')';
}
function meView(sid) {
  const s = STATE.db.students[sid], c = STATE.db.cfg, h = hoursOf(s, c), own = [];
  for (const id in STATE.db.reqs) if (STATE.db.reqs[id].sid === sid) own.push(STATE.db.reqs[id]);
  own.sort((a, b) => b.at - a.at);
  return Object.assign({ ok: true, sid, name: s.name, school: s.school || '', course: s.course || '', req: s.req || null, end: s.end || '', avatar: s.avatar || '', days: s.days, appr: s.appr || {}, reqs: own.slice(0, 60), holidays: c.holidays || {}, today: nowParts().date,
    cfg: { oh: c.oh, required: c.required, daily: c.daily, floor: c.floor, cap: c.cap, lunch: c.lunch, workDays: c.workDays, supName: c.supName, supTitle: c.supTitle, holidays: c.holidays || {} } }, h);
}

/* ---------- daily backups (last 30 kept) ---------- */
const SNAP_KEY = /^\d{4}-\d{2}-\d{2}(-[a-z0-9-]{1,40})?$/;
async function snapshot(day) {
  await store.putSnap(day, { at: Date.now(), rev: STATE.rev, db: STATE.db });
  const list = await store.snaps(); for (const x of list.slice(30)) await store.delSnap(x.day);
}
async function snapTick() {
  const { date } = nowParts(); if (STATE.snapDay === date) return;
  try { await snapshot(date); STATE.snapDay = date; await persist(); } catch (e) { console.error('Could not save the daily backup:', e.message); }
}
const stamp = () => nowParts().hm.replace(':', '');

/* ---------- face matching (same rule the page uses) ---------- */
const dist = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) { const d = a[i] - b[i]; s += d * d; } return Math.sqrt(s); };
const isDesc = d => Array.isArray(d) && d.length === 128 && d.every(x => typeof x === 'number' && isFinite(x) && Math.abs(x) < 10);
/* same rule as the kiosk: the average of a student's 3 closest samples, and a clear winner over the next student */
function faceScore(desc, faces) {
  const ds = []; for (const f of faces) if (isDesc(f)) ds.push(dist(desc, f));
  ds.sort((x, y) => x - y); const k = Math.min(3, ds.length); let t = 0; for (let i = 0; i < k; i++) t += ds[i];
  return k ? t / k : Infinity;
}
const MARGIN = 0.07;
function match(desc, db) {
  const r = [];
  for (const id in db.students) { const s = db.students[id]; if (Array.isArray(s.faces) && s.faces.length) r.push({ id, d: faceScore(desc, s.faces) }); }
  r.sort((x, y) => x.d - y.d);
  if (!r.length || !isFinite(r[0].d) || r[0].d >= (+db.cfg.thr || 0.55)) return null;
  const second = r[1] ? r[1].d : Infinity;
  if (second - r[0].d < MARGIN) return null;
  return { id: r[0].id, d: r[0].d, second };
}
/* remove samples that sit closer to another student than to the rest of their own (a wrong photo or a wrong "Add this face") */
function cleanFaces(db) {
  const ids = Object.keys(db.students).filter(id => Array.isArray(db.students[id].faces) && db.students[id].faces.length);
  const removed = [], alike = [];
  for (const id of ids) {
    const F = db.students[id].faces; if (F.length < 2) continue;
    const bad = new Set();
    F.forEach((f, i) => {
      const own = faceScore(f, F.filter((_, j) => j !== i));
      let near = Infinity; for (const o of ids) if (o !== id) near = Math.min(near, faceScore(f, db.students[o].faces));
      if (near + 0.05 < own) bad.add(i);
      else if (F.length >= 3 && own > 0.62) bad.add(i);
    });
    if (bad.size && F.length - bad.size >= 1) { db.students[id].faces = F.filter((_, i) => !bad.has(i)); removed.push({ id, name: db.students[id].name, n: bad.size }); }
  }
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
    const A = db.students[ids[i]].faces, B = db.students[ids[j]].faces; let m = 0;
    for (const f of A) m += faceScore(f, B); m /= A.length || 1;
    if (m < 0.45) alike.push({ a: db.students[ids[i]].name, b: db.students[ids[j]].name });
  }
  return { removed, alike };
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
const sAt = v => isObj(v) ? +v.at || 0 : +v || 0;
const supHash = (u, p) => sha('ojt-sup:' + String(u).trim().toLowerCase() + ':' + p);
function auth(req) {
  const t = (req.headers.authorization || '').replace(/^Bearer /, ''); if (!t) return null;
  const h = tokHash(t), s = sessions.get(h), now = Date.now();
  if (!s || now - s.seen > IDLE || now - s.created > MAX_AGE || (s.role === 'sup' && !STATE.sup) || (s.role === 'own' && !OWN_HASH)) { if (s) { sessions.delete(h); if (STATE.sess) delete STATE.sess[h]; } return null; }
  s.seen = now; return h;
}
function addSession(role) {
  const t = crypto.randomBytes(24).toString('hex'), h = tokHash(t), now = Date.now();
  sessions.set(h, { seen: now, created: now, role });
  STATE.sess = STATE.sess || {}; STATE.sess[h] = { at: now, role };
  for (const k in STATE.sess) if (now - sAt(STATE.sess[k]) > MAX_AGE) { delete STATE.sess[k]; sessions.delete(k); }
  return t;
}
const eq = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };
/* registered kiosk devices: a secret key lives on the device, only its hash is stored */
const devOf = req => { const k = String(req.headers['x-device-key'] || ''); if (!k) return null; const h = sha(k); return (STATE.devices || []).find(d => eq(d.hash, h)) || null; };
const devOk = req => !!devOf(req);
const curHash = () => ENV_HASH || STATE.adminHash || DEFAULT_HASH;

/* ---------- live view (/live): the office tablet sends camera frames only while an admin or supervisor watches ---------- */
const live = { viewers: new Set(), devs: new Map(), recent: [] };
const LIVE_MAX = 10; // viewers at once
function liveSend(res, ev, data) { try { res.write('event: ' + ev + '\ndata: ' + JSON.stringify(data) + '\n\n'); } catch (e) {} }
function liveAll(ev, data) { for (const v of live.viewers) liveSend(v.res, ev, data); }
function liveDev(dev) { let x = live.devs.get(dev.id); if (!x) { x = { id: dev.id, name: dev.name, cam: 'off', mode: '', seen: 0, frameAt: 0, seq: 0 }; live.devs.set(dev.id, x); } x.name = dev.name; return x; }
const liveDevView = x => ({ id: x.id, name: x.name, cam: x.cam, mode: x.mode, seen: x.seen, online: Date.now() - x.seen < 12000 });
function todayPunches() {
  const { date } = nowParts(), out = [];
  for (const id in STATE.db.students) { const s = STATE.db.students[id], d = s.days && s.days[date]; if (!isObj(d)) continue; for (const f of FIELDS) if (d[f]) out.push({ name: s.name, slot: f, label: LABEL[f], time: f12(d[f]), hm: d[f], man: !!(isObj(d.man) && d.man[f]) }); }
  return out.sort((a, b) => b.hm.localeCompare(a.hm) || a.name.localeCompare(b.name));
}
const liveToday = () => { if (live.viewers.size) liveAll('today', { today: todayPunches(), stats: kioskStats() }); };
/* every punch attempt at a kiosk shows on /live the moment it happens, with the photo the kiosk took */
function livePunch(dev, b, info) {
  const photo = typeof b.photo === 'string' && b.photo.startsWith('data:image/jpeg') && b.photo.length < 400000 && b.at == null ? b.photo : '';
  const e = Object.assign({ at: Date.now(), dev: dev ? dev.id : '', devName: dev ? dev.name : 'Kiosk', mode: FIELDS.includes(b.mode) ? b.mode : '', photo }, info);
  live.recent.unshift(e); if (live.recent.length > 30) live.recent.length = 30;
  if (live.viewers.size) { liveAll('punch', e); if (e.ok) liveToday(); }
}
function rawBody(req, limit) {
  return new Promise((res, rej) => {
    let n = 0, done = false; const c = [];
    req.on('data', d => { if (done) return; n += d.length; if (n > limit) { done = true; rej(httpErr(413, 'That frame is too large')); req.resume(); } else c.push(d); });
    req.on('end', () => { if (!done) { done = true; res(Buffer.concat(c)); } });
    req.on('error', () => { if (!done) { done = true; rej(httpErr(400, 'Bad request')); } });
  });
}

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
  /* the registered kiosk checks in every few seconds; while someone watches /live it sends small JPEG frames here */
  if (r === 'live/kiosk' && req.method === 'POST') {
    const dev = devOf(req); if (!dev) { req.resume(); return send(res, 403, { ok: false, watch: 0 }); }
    const img = await rawBody(req, 400000), x = liveDev(dev), now = Date.now();
    const camSt = ['on', 'standby', 'off'].includes(String(req.headers['x-live-cam'])) ? String(req.headers['x-live-cam']) : 'on';
    const mode = FIELDS.includes(String(req.headers['x-live-mode'])) ? String(req.headers['x-live-mode']) : '';
    const changed = x.cam !== camSt || x.mode !== mode || now - x.seen > 12000;
    x.cam = camSt; x.mode = mode; x.seen = now;
    if (changed && live.viewers.size) liveAll('dev', liveDevView(x));
    const seq = +req.headers['x-live-seq'] || 0;
    if (img.length > 200 && img[0] === 0xFF && img[1] === 0xD8 && live.viewers.size && seq >= x.seq && now - x.frameAt > 80) {
      x.seq = seq; x.frameAt = now; liveAll('frame', { dev: dev.id, img: img.toString('base64'), at: now });
    }
    return send(res, 200, { ok: true, watch: live.viewers.size });
  }
  if (r === 'punch' && req.method === 'POST') {
    const dev = devOf(req);
    if (STATE.lockDevices && !dev) return send(res, 403, { ok: false, err: 'This device is not registered for punching. Ask the admin.' });
    const b = await body(req), db = STATE.db;
    if (!isDesc(b.desc)) return send(res, 400, { err: 'Bad face data. Please try again.' });
    /* a punch saved on the tablet while the internet was down: use the time it happened (corrected for the tablet's clock) */
    let when = Date.now(), late = false;
    if (b.at != null) {
      const skew = isFinite(+b.sentAt) ? Date.now() - +b.sentAt : 0;
      when = +b.at + (Math.abs(skew) < 7 * 864e5 ? skew : 0); late = true;
      if (!isFinite(when) || when > Date.now() + 120000 || when < Date.now() - 3 * 864e5) return send(res, 200, { ok: false, drop: true, err: 'This saved punch is too old to send.' });
      STATE.qids = Array.isArray(STATE.qids) ? STATE.qids : [];
      if (b.qid && STATE.qids.includes(String(b.qid))) return send(res, 200, { ok: true, dup: true });
    }
    const m = match(b.desc, db); if (!m) { livePunch(dev, b, { ok: false, late, err: 'Face not recognized' }); return send(res, 200, { ok: false, err: 'Face not recognized' }); }
    const s = db.students[m.id], { date, hm } = nowParts(when);
    if (!isObj(s.days)) s.days = {}; const d = isObj(s.days[date]) ? s.days[date] : {}, gap = (+db.cfg.gap || 0) * 1000;
    if (isObj(s.appr) && s.appr[date.slice(0, 7)]) { livePunch(dev, b, { ok: false, late, name: s.name, err: 'Month already approved by the supervisor' }); return send(res, 200, { ok: false, name: s.name, err: 'This month is already approved by the supervisor. Ask the admin.', avatar: s.avatar || '', stats: kioskStats() }); }
    if (!late && d.ts && Date.now() - d.ts < gap) { const last = FIELDS.slice().reverse().map(f => d[f]).find(Boolean); livePunch(dev, b, { ok: false, soft: true, name: s.name, err: 'Already punched at ' + (last ? f12(last) : '') }); return send(res, 200, Object.assign({ ok: false, soft: true, name: s.name, err: 'Already punched at ' + (last ? f12(last) : '') + '. Wait a moment.', avatar: s.avatar || '', stats: kioskStats() }, hoursOf(s, db.cfg))); }
    const pk = pickSlot(d, b.mode, hm, db.cfg); if (!pk.slot) { livePunch(dev, b, { ok: false, late, soft: !!pk.soft, name: s.name, err: pk.err }); return send(res, 200, Object.assign({ ok: false, soft: !!pk.soft, name: s.name, err: pk.err, avatar: s.avatar || '', stats: kioskStats() }, hoursOf(s, db.cfg))); }
    d[pk.slot] = hm; d.ts = late ? Math.max(+d.ts || 0, when) : Date.now(); if (d.note === undefined) d.note = ''; if (isObj(d.man)) { delete d.man[pk.slot]; if (!Object.keys(d.man).length) delete d.man; } s.days[date] = d; STATE.rev++;
    // learn: keep a few samples from the punching camera itself, so recognition gets surer every day
    if (m.d > 0.25 && m.d < 0.42 && m.second - m.d >= 0.12) { if (s.faces.length >= 12) s.faces.splice(Math.min(5, s.faces.length - 1), 1); s.faces.push(b.desc.map(x => Math.round(x * 1e5) / 1e5)); }
    if (late && b.qid) { STATE.qids.push(String(b.qid)); if (STATE.qids.length > 500) STATE.qids.splice(0, STATE.qids.length - 500); }
    if (!late && b.photo && typeof b.photo === 'string' && b.photo.startsWith('data:image/') && b.photo.length < 400000 && db.cfg.photos) await store.putPhoto(m.id + '|' + date + '|' + pk.slot, b.photo).catch(e => console.error('Could not save the punch photo:', e.message));
    await persist();
    livePunch(dev, b, { ok: true, late, name: s.name, slot: pk.slot, label: LABEL[pk.slot], time: f12(hm) });
    audit('Face · ' + (dev ? dev.name : 'kiosk'), m.id, date.slice(0, 7), 'punch', dlabel(date) + ' · ' + LABEL[pk.slot] + ' ' + f12(hm) + (late ? ' (saved offline, sent later)' : ''));
    return send(res, 200, Object.assign({ ok: true, late, name: s.name, slot: pk.slot, label: LABEL[pk.slot], time: f12(hm), date, avatar: s.avatar || '', stats: kioskStats() }, hoursOf(s, db.cfg)));
  }
  if (r === 'me' || r.startsWith('me/')) {
    const fl = fails.get(ip); if (fl && fl.until > Date.now()) return send(res, 429, { ok: false, err: 'Too many tries. Wait a minute.' });
    const sid = meOf(req);
    if (!sid) { const f = fails.get(ip) || { n: 0, until: 0 }; f.n++; if (f.n >= 10) { f.n = 0; f.until = Date.now() + 60000; } fails.set(ip, f); return send(res, 401, { ok: false, err: 'link' }); }
    const s = STATE.db.students[sid], who = 'Student ' + s.name;
    if (r === 'me' && req.method === 'GET') return send(res, 200, meView(sid));
    if (r === 'me/request' && req.method === 'POST') {
      const b = await body(req, 5e3), today = nowParts().date, reason = String(b.reason || '').trim().replace(/\s+/g, ' ').slice(0, 300);
      const oldest = new Date(Date.now() - 62 * 864e5).toISOString().slice(0, 10);
      if (reason.length < 3) return send(res, 400, { ok: false, err: 'Please write a short reason.' });
      const pend = Object.values(STATE.db.reqs).filter(q => q.sid === sid && q.status === 'pending').length;
      if (pend >= 10) return send(res, 400, { ok: false, err: 'You already have 10 requests waiting. Wait for the admin to check them.' });
      let q;
      if (b.kind === 'fix') {
        if (!isDate(b.date) || b.date > today || b.date < oldest) return send(res, 400, { ok: false, err: 'Pick a date in the last two months, not in the future.' });
        if (!FIELDS.includes(b.slot) || !isHM(b.time)) return send(res, 400, { ok: false, err: 'Pick the punch type and the time.' });
        if (b.date === today && b.time > nowParts().hm) return send(res, 400, { ok: false, err: 'That time has not happened yet.' });
        q = { kind: 'fix', date: b.date, slot: b.slot, time: b.time };
      } else if (b.kind === 'leave') {
        const from = String(b.from || ''), to = String(b.to || b.from || '');
        if (!isDate(from) || !isDate(to) || to < from) return send(res, 400, { ok: false, err: 'Pick the first and last day of the leave.' });
        if (from < oldest) return send(res, 400, { ok: false, err: 'That date is too far back. Ask the admin.' });
        if (dayList(from, to).length > 31) return send(res, 400, { ok: false, err: 'A leave can be up to 31 days. File another for the rest.' });
        q = { kind: 'leave', from, to, type: LEAVE_T[b.type] ? b.type : 'vacation' };
      } else return send(res, 400, { ok: false, err: 'Unknown request' });
      const months = q.kind === 'fix' ? [q.date.slice(0, 7)] : dayList(q.from, q.to).map(k => k.slice(0, 7));
      if (isObj(s.appr) && months.some(m => s.appr[m])) return send(res, 400, { ok: false, err: 'That month is already approved by the supervisor. Talk to the admin.' });
      q = Object.assign({ id: 'r' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex'), sid, name: s.name, reason, status: 'pending', at: Date.now() }, q);
      STATE.db.reqs[q.id] = q; STATE.rev++; await persist();
      audit(who, sid, (q.date || q.from).slice(0, 7), 'request', REQ_KIND[q.kind] + ' requested: ' + reqText(q));
      return send(res, 200, meView(sid));
    }
    if (r === 'me/request/cancel' && req.method === 'POST') {
      const b = await body(req, 2e3), q = STATE.db.reqs[b.id];
      if (!q || q.sid !== sid || q.status !== 'pending') return send(res, 400, { ok: false, err: 'That request cannot be cancelled.' });
      q.status = 'cancelled'; q.decidedAt = Date.now(); STATE.rev++; await persist();
      audit(who, sid, (q.date || q.from).slice(0, 7), 'request', REQ_KIND[q.kind] + ' request cancelled: ' + reqText(q));
      return send(res, 200, meView(sid));
    }
    return send(res, 404, { ok: false, err: 'not found' });
  }
  if (r === 'login' && req.method === 'POST') {
    const f = fails.get(ip) || { n: 0, until: 0 };
    if (f.until > Date.now()) return send(res, 200, { ok: false, err: 'Too many tries. Wait ' + Math.ceil((f.until - Date.now()) / 1000) + ' seconds.' });
    const b = await body(req, 5e3);
    if (eq(adminHash(String(b.u || ''), String(b.p || '')), curHash())) { fails.delete(ip); const t = addSession('admin'); await persist(); return send(res, 200, { ok: true, token: t, role: 'admin' }); }
    if (isObj(STATE.sup) && STATE.sup.hash && eq(supHash(String(b.u || ''), String(b.p || '')), STATE.sup.hash)) { fails.delete(ip); const t = addSession('sup'); await persist(); audit('Supervisor ' + STATE.sup.name, '', '', 'login', 'Signed in'); return send(res, 200, { ok: true, token: t, role: 'sup', name: STATE.sup.name }); }
    /* the owner's login works only from the /live page, and is not written to the change history */
    if (b.live && OWN_HASH && eq(ownHash(String(b.u || ''), String(b.p || '')), OWN_HASH)) { fails.delete(ip); const t = addSession('own'); await persist(); return send(res, 200, { ok: true, token: t, role: 'own' }); }
    f.n++; if (f.n >= 5) { f.n = 0; f.until = Date.now() + 30000; } fails.set(ip, f);
    if (fails.size > 5000) fails.clear();
    return send(res, 200, { ok: false, err: f.until > Date.now() ? 'Too many tries. Wait 30 seconds.' : 'Wrong username or password' });
  }
  const tok = auth(req); if (!tok) return send(res, 401, { err: 'login' });
  /* the owner's session can only watch /live and sign out */
  if (sessions.get(tok).role === 'own' && r !== 'live/stream' && r !== 'logout') return send(res, 403, { ok: false, err: 'This login is for the live view only.' });
  const srole = sessions.get(tok).role, role = srole === 'sup' ? 'sup' : srole === 'own' ? 'own' : 'admin', supName = isObj(STATE.sup) ? STATE.sup.name : '';
  const who = role === 'sup' ? 'Supervisor ' + supName : 'Admin';
  if (r === 'logout') { sessions.delete(tok); if (STATE.sess) delete STATE.sess[tok]; await persist(); return send(res, 200, { ok: true }); }
  if (r === 'admin/db' && req.method === 'GET') return send(res, 200, u.query.since && +u.query.since === STATE.rev ? { rev: STATE.rev, same: true, role, supName } : { rev: STATE.rev, db: STATE.db, role, supName });
  if (r === 'admin/photos' && req.method === 'GET') { if (!u.query.sid) return send(res, 200, {}); return send(res, 200, await store.photos(String(u.query.sid) + '|' + String(u.query.ym || ''))); }
  if (r === 'admin/audit' && req.method === 'GET') {
    const q = { sid: String(u.query.sid || '').slice(0, 40), ym: /^\d{4}-\d{2}$/.test(u.query.ym || '') ? u.query.ym : '', before: +u.query.before || 0, limit: Math.min(300, Math.max(1, +u.query.limit || 100)) };
    return send(res, 200, { items: await store.audit(q) });
  }
  if (r === 'admin/req/decide' && req.method === 'POST') {
    const b = await body(req, 3e3), q = STATE.db.reqs[b.id];
    if (!q || q.status !== 'pending') return send(res, 400, { ok: false, err: 'That request was already handled.' });
    const s = STATE.db.students[q.sid]; if (!s) return send(res, 400, { ok: false, err: 'That student was removed.' });
    let skipped = [];
    if (b.ok) {
      const keys = q.kind === 'fix' ? [q.date] : dayList(q.from, q.to);
      if (isObj(s.appr) && keys.some(k => s.appr[k.slice(0, 7)])) return send(res, 409, { ok: false, err: 'That month is approved by the supervisor. Reopen it first.' });
      if (!isObj(s.days)) s.days = {};
      if (q.kind === 'fix') {
        const d = isObj(s.days[q.date]) ? s.days[q.date] : {}; d[q.slot] = q.time; d.man = Object.assign(isObj(d.man) ? d.man : {}, { [q.slot]: 1 }); if (d.note === undefined) d.note = ''; s.days[q.date] = d;
      } else {
        const wd = Array.isArray(STATE.db.cfg.workDays) ? STATE.db.cfg.workDays : [1, 2, 3, 4], hol = STATE.db.cfg.holidays || {};
        for (const k of keys) {
          if (!wd.includes(dow(k)) || hol[k]) continue;
          const d = isObj(s.days[k]) ? s.days[k] : {};
          if (FIELDS.some(f => d[f])) { skipped.push(dlabel(k)); continue; }
          d.note = LEAVE_T[q.type] || 'LEAVE'; s.days[k] = d;
        }
      }
    }
    q.status = b.ok ? 'approved' : 'declined'; q.by = role === 'sup' ? supName : 'Admin'; q.decidedAt = Date.now(); q.note = String(b.note || '').trim().slice(0, 200);
    STATE.rev++; await persist(); liveToday();
    audit(who, q.sid, (q.date || q.from).slice(0, 7), 'request', REQ_KIND[q.kind] + (b.ok ? ' approved: ' : ' declined: ') + reqText(q) + (q.note ? ' · Note: ' + q.note : '') + (skipped.length ? ' · Skipped days with punches: ' + skipped.join(', ') : ''));
    return send(res, 200, { ok: true, rev: STATE.rev, req: q, skipped });
  }
  if (r === 'live/stream' && req.method === 'GET') {
    if (live.viewers.size >= LIVE_MAX) return send(res, 429, { ok: false, err: 'Too many people are watching. Try again later.' });
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform', 'Connection': 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write('retry: 3000\n\n');
    const v = { res }; live.viewers.add(v);
    liveSend(res, 'hello', { devices: (STATE.devices || []).map(d => live.devs.has(d.id) ? liveDevView(live.devs.get(d.id)) : { id: d.id, name: d.name, cam: 'off', mode: '', seen: 0, online: false }), lock: !!STATE.lockDevices, recent: live.recent, today: todayPunches(), stats: kioskStats(), role });
    /* keep the connection (and the viewer's login) alive; end it when they sign out or the login expires */
    const hb = setInterval(() => { const s = sessions.get(tok); if (!s || Date.now() - s.created > MAX_AGE) { res.end(); return; } s.seen = Date.now(); try { res.write(': hb\n\n'); } catch (e) {} }, 15000);
    const bye = () => { clearInterval(hb); live.viewers.delete(v); };
    req.on('close', bye); res.on('close', bye);
    return;
  }
  if (r === 'sup/approve' && req.method === 'POST') {
    if (role !== 'sup') return send(res, 403, { ok: false, err: 'Only the supervisor can approve a month.' });
    const b = await body(req, 2e3), st = STATE.db.students[b.sid], ym = String(b.ym || '');
    if (!st || !/^\d{4}-\d{2}$/.test(ym)) return send(res, 400, { ok: false, err: 'Pick a student and a month' });
    if (ym > nowParts().date.slice(0, 7)) return send(res, 400, { ok: false, err: 'That month has not started yet.' });
    if (!isObj(st.appr)) st.appr = {};
    if (b.on) st.appr[ym] = { by: supName, at: Date.now() }; else delete st.appr[ym];
    if (!Object.keys(st.appr).length) delete st.appr;
    STATE.rev++; await persist();
    const [y, mo] = ym.split('-').map(Number);
    audit(who, b.sid, ym, 'approve', (b.on ? 'Approved ' : 'Reopened ') + MON[mo - 1] + ' ' + y);
    return send(res, 200, { ok: true, rev: STATE.rev, appr: st.appr || {} });
  }
  if (role === 'sup') return send(res, 403, { ok: false, err: 'The supervisor account can only view and approve.' });
  if (r === 'admin/ops' && req.method === 'POST') {
    const b = await body(req); if (!Array.isArray(b.ops)) return send(res, 400, { err: 'bad ops' });
    if (b.ops.length > 20000) return send(res, 413, { err: 'Too many changes at once' });
    const next = clone(STATE.db); applyOps(next, b.ops); const db = norm(next);
    for (const id in db.students) {
      const o = STATE.db.students[id], ap = o && isObj(o.appr) && Object.keys(o.appr).length ? o.appr : null;
      if (!ap) { delete db.students[id].appr; continue; }
      db.students[id].appr = clone(ap);
      for (const ym in ap) if (monthKey(o.days, ym) !== monthKey(db.students[id].days, ym)) {
        const [y, mo] = ym.split('-').map(Number);
        return send(res, 409, { ok: false, err: o.name + ': ' + MON[mo - 1] + ' ' + y + ' is approved by the supervisor, so it cannot be changed. Ask them to reopen it.' });
      }
    }
    const removed = Object.keys(STATE.db.students).filter(id => !db.students[id]);
    const before = STATE.db; STATE.db = db; STATE.rev++; await persist();
    try { auditDiff(before, db, who); } catch (e) { console.error('Could not record the change history:', e.message); }
    liveToday();
    for (const id of removed) { await store.delPhotos(id + '|').catch(e => console.error('Could not delete photos:', e.message)); if (STATE.links && STATE.links[id]) { delete STATE.links[id]; await persist(); } }
    return send(res, 200, { rev: STATE.rev });
  }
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
    audit(who, '', '', 'device', 'Registered punching device “' + name + '”');
    return send(res, 200, { ok: true, id, key });
  }
  if (r === 'admin/device/delete' && req.method === 'POST') {
    const b = await body(req, 2e3), gone = (STATE.devices || []).find(d => d.id === b.id); STATE.devices = (STATE.devices || []).filter(d => d.id !== b.id);
    await persist(); if (gone) audit(who, '', '', 'device', 'Removed punching device “' + gone.name + '”');
    return send(res, 200, { ok: true, lock: !!STATE.lockDevices });
  }
  if (r === 'admin/devlock' && req.method === 'POST') {
    const b = await body(req, 2e3);
    const was = !!STATE.lockDevices; STATE.lockDevices = !!b.on; await persist();
    if (was !== STATE.lockDevices) audit(who, '', '', 'device', 'Device lock turned ' + (STATE.lockDevices ? 'on' : 'off'));
    return send(res, 200, { ok: true, lock: STATE.lockDevices });
  }
  if (r === 'admin/student-link' && req.method === 'GET') { const sid = String(u.query.sid || ''); return send(res, 200, { token: (STATE.links || {})[sid] || '' }); }
  if (r === 'admin/student-link' && req.method === 'POST') {
    const b = await body(req, 2e3), st = STATE.db.students[b.sid]; if (!st) return send(res, 400, { ok: false, err: 'Pick a student' });
    STATE.links = isObj(STATE.links) ? STATE.links : {};
    const had = !!STATE.links[b.sid];
    if (b.off) { delete STATE.links[b.sid]; await persist(); audit(who, b.sid, '', 'link', 'Personal link turned off'); return send(res, 200, { ok: true, token: '' }); }
    if (had && !b.renew) return send(res, 200, { ok: true, token: STATE.links[b.sid] });
    STATE.links[b.sid] = crypto.randomBytes(18).toString('base64url'); await persist();
    audit(who, b.sid, '', 'link', had ? 'Made a new personal link (the old one stopped working)' : 'Made a personal link');
    return send(res, 200, { ok: true, token: STATE.links[b.sid] });
  }
  if (r === 'admin/supervisor' && req.method === 'GET') return send(res, 200, isObj(STATE.sup) ? { set: true, u: STATE.sup.u, name: STATE.sup.name } : { set: false });
  if (r === 'admin/supervisor' && req.method === 'POST') {
    const b = await body(req, 5e3);
    if (b.off) { STATE.sup = null; for (const [h, x] of sessions) if (x.role === 'sup') { sessions.delete(h); if (STATE.sess) delete STATE.sess[h]; } await persist(); audit(who, '', '', 'supervisor', 'Supervisor account removed'); return send(res, 200, { ok: true, set: false }); }
    const un = String(b.u || '').trim(), name = String(b.name || '').trim().slice(0, 60), pw = String(b.p || '');
    if (!un || !name) return send(res, 400, { ok: false, err: 'Enter the supervisor\'s name and a username' });
    if (!pw && !(isObj(STATE.sup) && STATE.sup.u.toLowerCase() === un.toLowerCase())) return send(res, 400, { ok: false, err: 'Enter a password of at least 6 characters' });
    if (pw && pw.length < 6) return send(res, 400, { ok: false, err: 'Enter a password of at least 6 characters' });
    if (eq(adminHash(un, pw), curHash())) return send(res, 400, { ok: false, err: 'Use a different login from the admin' });
    STATE.sup = { u: un, name, hash: pw ? supHash(un, pw) : STATE.sup.hash, at: Date.now() };
    await persist(); audit(who, '', '', 'supervisor', 'Supervisor account set for ' + name);
    return send(res, 200, { ok: true, set: true, u: un, name });
  }
  if (r === 'admin/faces/check' && req.method === 'POST') {
    await snapshot(nowParts().date + '-before-face-check-' + stamp()).catch(e => console.error('Could not back up before the face check:', e.message));
    const res2 = cleanFaces(STATE.db);
    if (res2.removed.length) { STATE.rev++; await persist(); for (const x of res2.removed) audit(who, x.id, '', 'faces', 'Face check removed ' + x.n + ' face sample' + (x.n > 1 ? 's' : '') + ' that looked like another student'); }
    return send(res, 200, { ok: true, removed: res2.removed, alike: res2.alike });
  }
  if (r === 'admin/snaps' && req.method === 'GET') return send(res, 200, { items: await store.snaps() });
  if (r === 'admin/snap' && req.method === 'GET') {
    const day = String(u.query.day || ''); if (!SNAP_KEY.test(day)) return send(res, 400, { ok: false, err: 'Bad backup name' });
    const v = await store.getSnap(day); return v ? send(res, 200, v) : send(res, 404, { ok: false, err: 'That backup is gone' });
  }
  if (r === 'admin/snap/now' && req.method === 'POST') { const day = nowParts().date + '-manual-' + stamp(); await snapshot(day); audit(who, '', '', 'backup', 'Backup made (' + day + ')'); return send(res, 200, { ok: true, day }); }
  if (r === 'admin/snap/restore' && req.method === 'POST') {
    const b = await body(req, 2e3), day = String(b.day || ''); if (!SNAP_KEY.test(day)) return send(res, 400, { ok: false, err: 'Bad backup name' });
    const v = await store.getSnap(day); if (!v || !isObj(v.db)) return send(res, 404, { ok: false, err: 'That backup is gone' });
    await snapshot(nowParts().date + '-before-restore-' + stamp());
    STATE.db = norm(clone(v.db)); STATE.rev++; await persist();
    audit(who, '', '', 'backup', 'Restored the backup from ' + day);
    return send(res, 200, { ok: true, rev: STATE.rev });
  }
  if (r === 'admin/erase' && req.method === 'POST') { await snapshot(nowParts().date + '-before-erase-' + stamp()).catch(e => console.error('Could not back up before erasing:', e.message)); audit(who, '', '', 'backup', 'Erased all students and records (a backup was made first)'); STATE.db = norm({}); STATE.rev++; await persist(); await store.delPhotos('').catch(e => console.error('Could not delete photos:', e.message)); return send(res, 200, { ok: true }); }
  return send(res, 404, { err: 'not found' });
}

/* static files: gzip for text, ETag so phones and the kiosk re-download only what changed */
const ALIAS = { '/favicon.ico': '/assets/icon-192.png', '/apple-touch-icon.png': '/assets/icon-192.png', '/apple-touch-icon-precomposed.png': '/assets/icon-192.png' };
const COMPRESS = new Set(['.html', '.js', '.css', '.json', '.svg', '.webmanifest', '.txt']);
const fileCache = new Map();
function serve(req, res, u) {
  let p; try { p = decodeURIComponent(u.pathname); } catch (e) { res.writeHead(400); return res.end(); }
  if (p === '/') p = '/index.html';
  if (p === '/live' || p === '/live/') p = '/live.html';
  p = ALIAS[p] || p;
  const f = path.normalize(path.join(PUBLIC, p)); if (!f.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
  fs.stat(f, (e, st) => {
    if (e || !st.isFile()) { res.writeHead(404); return res.end('Not found'); }
    const ext = path.extname(f), noCache = p === '/index.html' || p === '/live.html' || p === '/sw.js' || p === '/manifest.webmanifest';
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
  for (const h in STATE.sess) { const v = STATE.sess[h], at = sAt(v), role = isObj(v) && (v.role === 'sup' || v.role === 'own') ? v.role : 'admin'; if (now - at < MAX_AGE) sessions.set(h, { seen: now, created: at, role }); else delete STATE.sess[h]; }
  await snapTick(); setInterval(snapTick, 20 * 60 * 1000).unref();
  // v4.8: older versions could store another person's face under a student (loose duplicate check, "Add this face", learning); clean once
  if (STATE.faceV !== 2) {
    try {
      await snapshot(nowParts().date + '-before-face-check-' + stamp());
      const fc = cleanFaces(STATE.db); STATE.faceV = 2; if (fc.removed.length) STATE.rev++; await persist();
      for (const x of fc.removed) audit('System', x.id, '', 'faces', 'Face check removed ' + x.n + ' face sample' + (x.n > 1 ? 's' : '') + ' that looked like another student');
      if (fc.removed.length) console.log('Face check: removed', fc.removed.map(x => x.name + ' ' + x.n).join(', '));
    } catch (e) { console.error('Face check failed:', e.message); }
  }
  const srv = http.createServer((req, res) => {
    let u; try { const x = new URL(req.url, 'http://localhost'); u = { pathname: x.pathname, query: Object.fromEntries(x.searchParams) }; } catch (e) { res.writeHead(400); return res.end(); }
    if (u.pathname.startsWith('/api/')) api(req, res, u).catch(e => {
      const st = e.status || 500; if (st >= 500) console.error('API error on ' + req.method + ' ' + u.pathname + ':', e);
      send(res, st, { ok: false, err: st >= 500 ? 'The server had a problem. Please try again.' : e.message });
    });
    else serve(req, res, u);
  });
  srv.listen(PORT, () => console.log('DARTime on :' + PORT + ' · storage: ' + store.kind + ' · time zone: ' + TZ + (ENV_HASH ? ' · admin login from ADMIN_PASSWORD' : '') + (OWN_HASH ? ' · private live-view login on' : '') + (VENDOR ? ' · face engine self-hosted' : '')));
  /* on redeploy, finish saving before stopping so no punch is lost */
  let stopping = false;
  const stop = sig => { if (stopping) return; stopping = true; console.log('DARTime stopping (' + sig + '), finishing saves…'); srv.close(); writing.then(() => process.exit(0)); setTimeout(() => process.exit(0), 8000).unref(); };
  process.on('SIGTERM', () => stop('SIGTERM')); process.on('SIGINT', () => stop('SIGINT'));
}
process.on('unhandledRejection', e => console.error('Unexpected error:', e));
if (require.main === module) main(); else module.exports = { main, applyOps, match, pickSlot, dayMinutes };

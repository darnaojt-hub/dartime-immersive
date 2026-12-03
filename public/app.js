/* DARTime · OJT Attendance Management System (DAR Batangas)
   Plain JavaScript, no framework. Motion is CSS and the Web Animations API, so the page stays smooth
   on the office tablet while face recognition runs. */
(() => {
'use strict';
const KEY = 'ojt-kiosk-v2';
const FACE_VER = '1.7.12';
const CDN_LIB = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api@' + FACE_VER + '/dist/face-api.js';
const CDN_MODELS = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api@' + FACE_VER + '/model/';
const LOCAL_LIB = 'vendor/face-api.js', LOCAL_MODELS = 'vendor/models/';
const XLSX_URL = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';

const $ = id => document.getElementById(id);
const pad = n => String(n).padStart(2, '0');
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const icon = (id, cls) => '<svg class="i' + (cls ? ' ' + cls : '') + '" aria-hidden="true"><use href="#' + id + '"/></svg>';
const root = document.documentElement;
const isLite = () => root.classList.contains('lite');
const REDUCE = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
const FINE = !!(window.matchMedia && matchMedia('(hover: hover) and (pointer: fine)').matches);
/* All times are Philippine Time (GMT+8), whatever the device clock says. */
const nowPH = () => { const t = new Date(Date.now() + 28800000); return new Date(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate(), t.getUTCHours(), t.getUTCMinutes(), t.getUTCSeconds(), t.getUTCMilliseconds()); };
const DOWN = ['SUNDAY','MONDAY','TUESDAY','WEDNESDAY','THURSDAY','FRIDAY','SATURDAY'];
const DOWS = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
const FIELDS = ['in','lo','li','out'];
const SLOTS = {in:['Time in','AM arrival'], lo:['Lunch out','AM departure'], li:['Lunch in','PM arrival'], out:['Time out','PM departure']};
const dkey = (y,m,d) => y + '-' + pad(m+1) + '-' + pad(d);
const keyOf = dt => dkey(dt.getFullYear(), dt.getMonth(), dt.getDate());
const toMin = s => { if (!s || typeof s !== 'string') return null; const p = s.split(':'); const h = +p[0], m = +p[1]; return (isFinite(h) && isFinite(m)) ? h*60+m : null; };
const nowMin = () => { const n = nowPH(); return n.getHours()*60 + n.getMinutes(); };
const nowHM = () => { const n = nowPH(); return pad(n.getHours()) + ':' + pad(n.getMinutes()); };
const f12 = s => { const m = toMin(s); if (m == null) return ''; const h = Math.floor(m/60); return ((h%12)||12) + ':' + pad(m%60) + (h>=12 ? ' PM' : ' AM'); };
const fdur = min => { min = Math.max(0, Math.round(min)); return Math.floor(min/60) + ' h ' + pad(min%60) + ' m'; };
const addDays = (dt,n) => { const x = new Date(dt); x.setDate(x.getDate()+n); return x; };
const fdate = dt => dt.toLocaleDateString('en', {weekday:'short', month:'short', day:'numeric'});
const initials = n => String(n || '?').trim().split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '?';
const avatarHTML = (s, cls) => s.avatar ? '<img class="av ' + (cls || '') + '" src="' + s.avatar + '" alt="" loading="lazy" decoding="async">' : '<span class="av ' + (cls || '') + '" aria-hidden="true">' + esc(initials(s.name)) + '</span>';

/* ---------- data ---------- */
const CFG = {
  auto:true, thr:0.55, blink:false, gap:60, pause:5, photos:true, manual:false, admin:'',
  required:540, daily:8, floor:'06:00', cap:'', lunch:60, autoOut:'14:00', autoGap:10, workDays:[1,2,3,4], wdv:3,
  oh:'6:00 AM – 12:00 NN, 1:00 PM – 5:00 PM', supName:'', supTitle:''
};
const TKEY = 'dartime-session', DKEY = 'dartime-device', ME_KEY = 'dartime-me';
const meTok = () => { try { return localStorage.getItem(ME_KEY) || ''; } catch (e) { return ''; } };
/* a personal link (#me=…) opens that student's own page on their phone, and is remembered there */
(() => { const m = location.hash.match(/[#&]me=([A-Za-z0-9_-]{20,})/); if (!m) return; try { localStorage.setItem(ME_KEY, m[1]); } catch (e) {} try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {} })();
let STUDENT = false, ME = null;
let DEVLOCK = false, DEVOK = true, KIOSKS = -1;
const devKey = () => { try { return localStorage.getItem(DKEY) || ''; } catch (e) { return ''; } };
let BUILD = '', updateReady = false, kStats = null, kStatsAt = 0;
let REMOTE = false, VENDOR = false, TOKEN = '', BASE = null, syncT = 0, syncing = false, lastRev = 0, pushFails = 0, serverDown = false, kioskRetry = 0;
let DB, selId = null, tab = 'punch', view = (() => { const n = nowPH(); return {y:n.getFullYear(), m:n.getMonth()}; })();
const C = () => DB.cfg;
const students = () => Object.values(DB.students).sort((a,b) => a.name.localeCompare(b.name));
const cur = () => DB.students[selId] || null;
const newId = () => 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

function seed() { return {v:2, sample:false, cfg:Object.assign({}, CFG), students:{}}; }
function normalize(o) {
  if (!o || typeof o !== 'object' || !o.students || typeof o.students !== 'object') return null;
  const cfg = Object.assign({}, CFG, o.cfg || {});
  if (!Array.isArray(cfg.workDays)) cfg.workDays = CFG.workDays;
  if (!(o.cfg && o.cfg.wdv >= 3)) { cfg.wdv = 3; const w = JSON.stringify(cfg.workDays); if (w === '[1,2,3,4,5]' || w === '[0,5,6]') cfg.workDays = [1,2,3,4]; }
  const st = {};
  for (const id in o.students) { const s = o.students[id]; if (s && typeof s === 'object') st[id] = {id, name:String(s.name || 'Student'), faces:Array.isArray(s.faces) ? s.faces : [], req:s.req || null, end:s.end || '', consent:!!s.consent, school:s.school || '', course:s.course || '', avatar:s.avatar || '', days:(s.days && typeof s.days === 'object') ? s.days : {}}; if (st[id] && s.appr && typeof s.appr === 'object' && !Array.isArray(s.appr) && Object.keys(s.appr).length) st[id].appr = s.appr; }
  cfg.holidays = Object.assign({}, cfg.holidays && typeof cfg.holidays === 'object' ? cfg.holidays : {});
  return {v:2, sample:!!o.sample, cfg, students:st, reqs:(o.reqs && typeof o.reqs === 'object' && !Array.isArray(o.reqs)) ? o.reqs : {}};
}
function load() { try { const raw = localStorage.getItem(KEY); if (raw) { const d = normalize(JSON.parse(raw)); if (d) return d; } } catch (e) {} return seed(); }
const jclone = o => JSON.parse(JSON.stringify(o));
function setToken(t) { TOKEN = t || ''; try { if (TOKEN) localStorage.setItem(TKEY, TOKEN); else localStorage.removeItem(TKEY); } catch (e) {} }
async function api(path, opt) {
  const o = Object.assign({method:'GET', headers:{}}, opt || {});
  if (o.json !== undefined) { o.method = 'POST'; o.headers['Content-Type'] = 'application/json'; o.body = JSON.stringify(o.json); delete o.json; }
  if (TOKEN) o.headers.Authorization = 'Bearer ' + TOKEN;
  if (devKey()) o.headers['X-Device-Key'] = devKey();
  if (/^me\b/.test(path) && meTok()) o.headers['X-Student-Token'] = meTok();
  let r; try { r = await fetch('api/' + path, o); } catch (e) { return {status:0, ok:false, j:{err:'Cannot reach the server. Check the internet connection.'}}; }
  let j = {}; try { j = await r.json(); } catch (e) {}
  if (!j || typeof j !== 'object') j = {};
  if (r.status === 401 && TOKEN && j.err === 'login') adminExpired();
  if (!r.ok && !j.err) j.err = r.status >= 500 ? 'The server had a problem. Please try again.' : 'Something went wrong (' + r.status + ').';
  return {status:r.status, ok:r.ok, j};
}
function flat(o, p, out) {
  if (o === undefined) return;
  if (p.length === 2 && p[0] === 'cfg' && p[1] === 'admin') return;
  if (o && typeof o === 'object' && !Array.isArray(o) && Object.keys(o).length) { for (const k in o) flat(o[k], p.concat(k), out); }
  else out.set(JSON.stringify(p), JSON.stringify(o));
}
function diffOps(a, b) {
  const A = new Map(), B = new Map(), ops = [];
  flat({cfg:a.cfg, students:a.students}, [], A); flat({cfg:b.cfg, students:b.students}, [], B);
  /* an empty object that gained children (a student's first day) is not a deletion: keep every parent path of B */
  const parents = new Set();
  for (const k of B.keys()) { const p = JSON.parse(k); for (let i = 1; i < p.length; i++) parents.add(JSON.stringify(p.slice(0, i))); }
  for (const k of A.keys()) if (!B.has(k) && !parents.has(k)) ops.push({p:JSON.parse(k), d:1});
  for (const [k, v] of B) if (A.get(k) !== v) ops.push({p:JSON.parse(k), v:JSON.parse(v)});
  const gone = Object.keys(a.students || {}).filter(id => !(b.students || {})[id]);
  if (!gone.length) return ops;
  const g = new Set(gone);
  return ops.filter(o => !(o.p[0] === 'students' && g.has(o.p[1]))).concat(gone.map(id => ({p:['students', id], d:1})));
}
function setSaved(t) { const el = $('saved'); if (el && el.textContent !== t) el.textContent = t; }
async function pushOps() {
  syncT = 0; if (!REMOTE || !canEdit()) return;
  const snap = jclone(DB), ops = diffOps(BASE, snap);
  if (!ops.length) { setSaved('Saved on server'); return; }
  syncing = true;
  const r = await api('admin/ops', {json:{ops}});
  syncing = false;
  if (r.ok) { pushFails = 0; BASE = snap; lastRev = r.j.rev; setSaved('Saved ' + f12(nowHM())); if (tab === 'log') loadHistorySoon(); return; }
  if (!isAdmin || r.status === 401) return;
  if (r.status === 0) { setSaved('Offline, will save when back online'); syncT = setTimeout(pushOps, 5000); return; }
  pushFails++;
  if (pushFails >= 3 || (r.status >= 400 && r.status < 500)) {
    pushFails = 0; toast(r.status === 409 && r.j.err ? r.j.err : 'That change could not be saved. Showing the latest data from the server.', 'bad');
    await loadAdmin(); setSaved('Reloaded from server'); return;
  }
  setSaved('Retrying…'); syncT = setTimeout(pushOps, 2500 * pushFails);
}
async function loadKiosk() {
  clearTimeout(kioskRetry);
  const r = await api('kiosk');
  if (!r.ok || !Array.isArray(r.j.students)) {
    serverDown = true; if (!DB) DB = normalize({students:{}, cfg:{}}); setCheck('server', 'bad', 'Offline');
    setSaved('Server unreachable'); if (cam.running && !cam.enroll) setStatus(idleMsg(), 'warn');
    kioskRetry = setTimeout(() => { if (!isAdmin) loadKiosk(); }, 10000); return;
  }
  const st = {}; r.j.students.forEach(x => { st[x.id] = {id:x.id, name:x.name, faces:x.faces, days:{}}; });
  DB = normalize({students:st, cfg:r.j.cfg}); DB.sample = false; setSaved(''); if (r.j.stats) { kStats = r.j.stats; kStatsAt = Date.now(); } setCheck('server', 'ok', 'Online');
  if (serverDown) { serverDown = false; if (cam.running && !cam.enroll) setStatus(idleMsg()); }
  if (qGet().length) flushQueue();
  if (typeof renderAll === 'function' && $('board')) { renderSelects(); renderDerived(); }
}
async function restoreSession() {
  let t = ''; try { t = localStorage.getItem(TKEY) || ''; } catch (e) {} if (!t) return;
  TOKEN = t;
  const r = await api('admin/db'), d = r.ok ? normalize(r.j.db) : null;
  if (d) { setRole(r.j); isAdmin = true; lastAct = Date.now(); DB = d; DB.sample = false; BASE = jclone(DB); lastRev = r.j.rev; selId = null; }
  else if (r.status === 401) setToken(''); /* offline: keep the token and try again next time */
}
async function loadDevices() {
  if (!REMOTE || !isAdmin) { $('devCard').hidden = true; return; }
  $('devCard').hidden = false;
  const r = await api('admin/devices'); if (!r.ok) return;
  $('devLock').checked = !!r.j.lock; DEVLOCK = !!r.j.lock; DEVOK = !DEVLOCK || !!r.j.thisOk; KIOSKS = r.j.devices.length;
  $('devThis').innerHTML = r.j.thisOk ? '<span class="st on">This device is registered</span>' : '<span class="st">This device is not registered</span>';
  $('devList').innerHTML = r.j.devices.length ? r.j.devices.map(d => '<div class="devrow"><span class="who">' + icon('i-tablet') + '<span>' + esc(d.name) + '<small>Added ' + new Date(d.at).toLocaleDateString('en', {month:'short', day:'numeric', year:'numeric'}) + '</small></span></span><button class="btn btn-quiet" type="button" data-dev="' + esc(d.id) + '">' + icon('i-trash') + 'Remove</button></div>').join('') : '<p class="muted" style="margin-top:12px">No devices registered yet.</p>';
  showDevBlock();
}
async function loadAdmin() {
  const r = await api('admin/db'), d = r.ok ? normalize(r.j.db) : null; if (!d) return false;
  setRole(r.j); clearTimeout(syncT); syncT = 0; pushFails = 0;
  const keep = selId; DB = d; DB.sample = false; BASE = jclone(DB); lastRev = r.j.rev; selId = DB.students[keep] ? keep : null; renderAll(); return true;
}
function adminExpired() { if (!isAdmin) return; setToken(''); isAdmin = false; ROLE = 'admin'; clearTimeout(syncT); syncT = 0; loadKiosk().then(() => { applyLock(); }); toast('Logged out. Please log in again.', 'warn'); }
async function doLogout(msg) {
  if (REMOTE) { if (syncT) { clearTimeout(syncT); await pushOps(); } try { await api('logout', {json:{}}); } catch (e) {} setToken(''); isAdmin = false; ROLE = 'admin'; await loadKiosk(); }
  else isAdmin = false;
  applyLock(); toast(msg || 'Logged out');
}
async function pullAdmin() {
  if (!REMOTE || !isAdmin || syncT || syncing) return;
  const t = document.activeElement && document.activeElement.tagName; if (t === 'INPUT' || t === 'SELECT' || t === 'TEXTAREA') return;
  if (!$('modal').hidden) return;
  const r = await api('admin/db?since=' + lastRev);
  if (!r.ok || r.j.same || r.j.rev === lastRev || syncT || syncing || !isAdmin) return;
  const d = normalize(r.j.db); if (!d) return; setRole(r.j);
  const keep = selId; DB = d; DB.sample = false; BASE = jclone(DB); lastRev = r.j.rev; selId = DB.students[keep] ? keep : null; renderAll();
}
function save() {
  if (REMOTE) { if (canEdit()) { clearTimeout(syncT); syncT = setTimeout(pushOps, 350); setSaved('Saving…'); } return; }
  try { localStorage.setItem(KEY, JSON.stringify(DB)); setSaved('Saved ' + f12(nowHM())); }
  catch (e) { toast('Could not save. Browser storage may be full or blocked.', 'bad'); }
}

/* ---------- photos (IndexedDB when there is no server) ---------- */
let idb = null; const phCache = {};
function openIDB() { return new Promise(res => { try { const r = indexedDB.open('ojt-face-punch', 1); r.onupgradeneeded = () => r.result.createObjectStore('p'); r.onsuccess = () => { idb = r.result; res(true); }; r.onerror = () => res(false); } catch (e) { res(false); } }); }
const pkey = (sid, date, slot) => sid + '|' + date + '|' + slot;
function putPhoto(key, data) { phCache[key] = data; if (!idb) return; try { idb.transaction('p', 'readwrite').objectStore('p').put(data, key); } catch (e) {} }
function photosForMonth(sid, y, m) {
  if (REMOTE) return api('admin/photos?sid=' + encodeURIComponent(sid) + '&ym=' + y + '-' + pad(m+1) + '-').then(r => r.ok ? r.j : {}).catch(() => ({}));
  return new Promise(res => {
    const out = {}; if (!idb) return res(out);
    try {
      const prefix = sid + '|' + y + '-' + pad(m+1) + '-';
      const req = idb.transaction('p').objectStore('p').openCursor(IDBKeyRange.bound(prefix, prefix + '￿'));
      req.onsuccess = () => { const c = req.result; if (c) { out[c.key] = c.value; c.continue(); } else res(out); };
      req.onerror = () => res(out);
    } catch (e) { res(out); }
  });
}
function delPhotos(sid) { if (!idb) return; try { idb.transaction('p', 'readwrite').objectStore('p').delete(IDBKeyRange.bound(sid + '|', sid + '|￿')); } catch (e) {} }
function clearAllPhotos() { if (!idb) return; try { idb.transaction('p', 'readwrite').objectStore('p').clear(); } catch (e) {} }

/* ---------- hours maths ---------- */
function calc(d, live) {
  const P = C(), floor = toMin(P.floor), cap = toMin(P.cap);
  const seg = (s, t) => { if (s == null || t == null) return 0; if (floor != null) s = Math.max(s, floor); if (cap != null) t = Math.min(t, cap); return Math.max(0, t - s); };
  const a = toMin(d.in), b = toMin(d.lo), c = toMin(d.li), e = toMin(d.out);
  let total = 0, complete = false;
  if (a != null && e != null && b == null && c == null) {
    const span = seg(a, e); total = span > 300 ? Math.max(0, span - (+P.lunch || 0)) : span; complete = true;
  } else {
    if (a != null) { if (b != null) total += seg(a, b); else if (live != null && c == null && e == null) total += seg(a, live); }
    if (c != null) { if (e != null) total += seg(c, e); else if (live != null) total += seg(c, live); }
    complete = a != null && b != null && c != null && e != null;
  }
  return {total, complete};
}
const holOf = k => (C().holidays || {})[k] || '';
const isWork = dt => C().workDays.includes(dt.getDay()) && !holOf(keyOf(dt));
const underOf = (c, work) => (c.complete && work) ? Math.max(0, Math.round(C().daily*60 - c.total)) : 0;
function issue(d, k) {
  const v = FIELDS.map(f => toMin(d[f])); let last = -1;
  for (let i = 0; i < 4; i++) { if (v[i] == null) continue; if (v[i] < last) return 'Check the order of the times'; last = v[i]; }
  if (d.in && !d.out && k < keyOf(nowPH())) return 'No time out';
  return '';
}
function totals(s) {
  const tk = keyOf(nowPH()); let t = 0, n = 0, sum = 0;
  for (const k in s.days) { const c = calc(s.days[k], k === tk ? nowMin() : null); t += c.total; if (c.complete && c.total > 0) { n++; sum += c.total; } }
  return {t, n, avg: n ? sum/n : C().daily*60};
}
function monthTotal(s, y, m) { const dim = new Date(y, m+1, 0).getDate(); let t = 0; for (let d = 1; d <= dim; d++) { const r = s.days[dkey(y,m,d)]; if (r) t += calc(r).total; } return t; }
const reqOf = s => s.req || C().required;
const nextSlot = d => d.out ? null : (FIELDS.find(f => !d[f]) || null);
let mode = '';
/* the person chooses the punch type; nothing is chosen for them */
function pickSlot(d) {
  d = d || {};
  if (!mode) return {err:'Choose Time in, Lunch out, Lunch in or Time out first'};
  if (d[mode]) return {err:SLOTS[mode][0] + ' is already recorded at ' + f12(d[mode])};
  if (mode === 'lo' && !d.in) return {err:'Record Time in first'};
  if (mode === 'li' && !d.lo) return {err:'Record Lunch out first'};
  if (mode === 'out' && !d.in) return {err:'Record Time in first'};
  if (mode === 'out' && d.lo && !d.li) return {err:'Record Lunch in first'};
  return {slot:mode};
}
const MODE_HINT = {
  '':'Tap yours, then look at the camera.',
  in:'Time in selected. Look at the camera.',
  lo:'Lunch out selected. Look at the camera.',
  li:'Lunch in selected. Look at the camera.',
  out:'Time out selected. Look at the camera.'
};
const MODE_WAIT = 45;
let revertT = 0;
function renderModes() {
  const all = document.querySelectorAll('#modes .mode');
  all.forEach((b, i) => { const on = b.dataset.m === mode; b.setAttribute('aria-checked', on ? 'true' : 'false'); b.tabIndex = (on || (!mode && i === 0)) ? 0 : -1; });
  setText($('modeHint'), MODE_HINT[mode] || MODE_HINT['']);
  const tag = $('modeTag'); setText(tag, mode ? SLOTS[mode][0] : 'Choose type'); tag.classList.toggle('manual', !!mode);
  $('modeBox').classList.toggle('picked', !!mode);
  const bar = $('revertBar'); bar.hidden = !mode;
  if (mode) bar.innerHTML = '<i style="--t:' + MODE_WAIT + 's"></i>';
}
/* a choice is used for one punch (or clears after MODE_WAIT seconds), so the next person never inherits it */
function setMode(m) {
  mode = m || ''; clearTimeout(revertT);
  if (mode) revertT = setTimeout(() => setMode(''), MODE_WAIT * 1000);
  else cam.cand = null;
  $('modeBox').classList.remove('nudge');
  renderModes(); $('confirmBtn').hidden = true;
  if (cam.running && !cam.enroll && $('result').hidden) setStatus(idleMsg());
}
function nudgeModes() { $('modeBox').classList.add('nudge'); }
function dayStatus(d) {
  if (!d || !d.in) return ['Not in', ''];
  if (d.out) return ['Done', 'done'];
  if (d.lo && !d.li) return ['On lunch', 'lunch'];
  return ['Working', 'on'];
}

/* ---------- toasts and modal ---------- */
const BAD_RX = /^(could not|cannot|wrong|that is not|too many|no usable|face recognition could)/i, WARN_RX = /(first|must|already|blocked|not |didn|enter a|type the)/i;
function toast(msg, kind) {
  kind = kind || (BAD_RX.test(msg) ? 'bad' : WARN_RX.test(msg) ? 'warn' : '');
  const box = $('toasts'), t = document.createElement('div');
  t.className = 'toast' + (kind ? ' ' + kind : '');
  t.innerHTML = icon(kind ? 'i-alert' : 'i-check') + '<span></span>';
  t.lastChild.textContent = msg; box.appendChild(t);
  while (box.children.length > 3) box.firstChild.remove();
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 220); }, kind === 'bad' ? 4500 : 3200);
}
let modalClose = null, modalReturn = null, modalHideT = 0;
const FOCUSABLE = 'button:not([disabled]),[href],input:not([disabled]):not([type=hidden]),select,textarea,[tabindex]:not([tabindex="-1"])';
function openModal(html, wide, onClose) {
  clearTimeout(modalHideT); const m = $('modal'), box = $('modalBox');
  m.classList.remove('closing');
  if (m.hidden) modalReturn = document.activeElement;
  box.className = 'box' + (wide ? ' wide' : ''); box.innerHTML = html; m.hidden = false; modalClose = onClose || null;
  mountMarks();
  const h = box.querySelector('h2'); if (h) { h.id = 'modalTitle'; box.setAttribute('aria-labelledby', 'modalTitle'); } else box.removeAttribute('aria-labelledby');
  const first = box.querySelector('input,select,textarea') || box.querySelector(FOCUSABLE); if (first) setTimeout(() => first.focus({preventScroll:true}), 30);
}
function closeModal() {
  const m = $('modal'); if (m.hidden) return;
  const cb = modalClose; modalClose = null; m.classList.add('closing');
  modalHideT = setTimeout(() => { m.hidden = true; m.classList.remove('closing'); $('modalBox').innerHTML = ''; }, REDUCE ? 0 : 190);
  if (modalReturn && modalReturn.focus) { try { modalReturn.focus({preventScroll:true}); } catch (e) {} }
  if (cb) cb();
}
$('modal').addEventListener('click', e => { if (e.target === $('modal')) closeModal(); });
document.addEventListener('keydown', e => {
  if ($('modal').hidden) return;
  if (e.key === 'Escape') { e.preventDefault(); closeModal(); return; }
  if (e.key === 'Tab') {
    const f = Array.from($('modalBox').querySelectorAll(FOCUSABLE)).filter(x => x.offsetParent !== null); if (!f.length) return;
    const a = f[0], z = f[f.length - 1];
    if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); }
    else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
  }
});
function shake(el) { if (!el) return; el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake'); }

/* ---------- sha256 (for the admin login when there is no server) ---------- */
const sha256 = (() => {
  const K = new Uint32Array([0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2]);
  const rr = (x, k) => (x >>> k) | (x << (32 - k));
  return msg => {
    const b = new TextEncoder().encode(msg), l = b.length, n = ((l + 9 + 63) >> 6) << 6, m = new Uint8Array(n);
    m.set(b); m[l] = 0x80;
    const dv = new DataView(m.buffer); dv.setUint32(n - 4, (l * 8) >>> 0); dv.setUint32(n - 8, Math.floor(l * 8 / 4294967296));
    const h = new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]), w = new Uint32Array(64);
    for (let o = 0; o < n; o += 64) {
      for (let i = 0; i < 16; i++) w[i] = dv.getUint32(o + i * 4);
      for (let i = 16; i < 64; i++) { const s0 = rr(w[i-15],7) ^ rr(w[i-15],18) ^ (w[i-15] >>> 3), s1 = rr(w[i-2],17) ^ rr(w[i-2],19) ^ (w[i-2] >>> 10); w[i] = (w[i-16] + s0 + w[i-7] + s1) >>> 0; }
      let a = h[0], b2 = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
      for (let i = 0; i < 64; i++) {
        const S1 = rr(e,6) ^ rr(e,11) ^ rr(e,25), ch = (e & f) ^ (~e & g), t1 = (hh + S1 + ch + K[i] + w[i]) >>> 0;
        const S0 = rr(a,2) ^ rr(a,13) ^ rr(a,22), mj = (a & b2) ^ (a & c) ^ (b2 & c), t2 = (S0 + mj) >>> 0;
        hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b2; b2 = a; a = (t1 + t2) >>> 0;
      }
      h[0] += a; h[1] += b2; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
    }
    return Array.from(h, x => x.toString(16).padStart(8, '0')).join('');
  };
})();

/* ---------- admin login ---------- */
const ADMIN_DEFAULT = 'a8badc16b480c4e99f83ff4e18398785ce883f4f556725c0dd7d40730af8c953';
let isAdmin = false, lastAct = Date.now(), fails = 0, lockUntil = 0;
let ROLE = 'admin', SUPNAME = '';
const isSup = () => isAdmin && ROLE === 'sup';
const canEdit = () => isAdmin && ROLE !== 'sup';
const locked = () => !canEdit();
const setRole = j => { if (j && j.role) ROLE = j.role === 'sup' ? 'sup' : 'admin'; if (j && j.supName !== undefined) SUPNAME = j.supName || ''; };
const adminHash = (u, p) => sha256('ojt-admin:' + String(u).trim().toLowerCase() + ':' + p);
function askLogin() {
  return new Promise(res => {
    if (isAdmin) return res(true);
    let done = false; const finish = v => { if (!done) { done = true; res(v); } };
    openModal('<div class="mhead"><span class="mk-slot" aria-hidden="true"></span><div><h2>Admin login</h2><p class="lead" style="margin:0">For the DARTime admin only</p></div></div>' +
      '<form id="loginForm" novalidate><div class="field"><label for="lgU">Username</label><input id="lgU" type="text" autocomplete="username" autocapitalize="off" spellcheck="false"></div>' +
      '<div class="field"><label for="lgP">Password</label><div class="pw"><input id="lgP" type="password" autocomplete="current-password"><button type="button" class="iconbtn" id="lgEye" aria-label="Show password" aria-pressed="false">' + icon('i-eye') + '</button></div></div>' +
      '<p class="err" id="lgErr" role="alert"></p><div class="row"><button class="btn btn-primary" type="submit" id="lgGo">' + icon('i-lock') + '<span>Log in</span></button><button class="btn btn-quiet" type="button" id="lgCancel">Cancel</button></div></form>', false, () => finish(false));
    const err = t => { $('lgErr').innerHTML = t ? icon('i-alert') + '<span>' + esc(t) + '</span>' : ''; if (t) shake($('modalBox')); };
    $('lgEye').onclick = () => { const p = $('lgP'), show = p.type === 'password'; p.type = show ? 'text' : 'password'; $('lgEye').setAttribute('aria-pressed', String(show)); $('lgEye').setAttribute('aria-label', show ? 'Hide password' : 'Show password'); $('lgEye').innerHTML = icon(show ? 'i-eye-off' : 'i-eye'); p.focus(); };
    $('lgCancel').onclick = () => closeModal();
    $('loginForm').onsubmit = async ev => {
      ev.preventDefault();
      if (!$('lgU').value.trim() || !$('lgP').value) { err('Enter the username and password'); return; }
      const go = $('lgGo'); go.disabled = true; go.lastChild.textContent = 'Checking…';
      const reset = () => { if ($('lgGo')) { go.disabled = false; go.lastChild.textContent = 'Log in'; } };
      if (REMOTE) {
        const r = await api('login', {json:{u:$('lgU').value, p:$('lgP').value}});
        if (!r.ok || !r.j.token) { reset(); err(r.j.err || 'Wrong username or password'); if (r.status !== 0) { $('lgP').value = ''; } $('lgP').focus(); return; }
        setToken(r.j.token); ROLE = r.j.role === 'sup' ? 'sup' : 'admin'; SUPNAME = r.j.name || ''; isAdmin = true; lastAct = Date.now(); modalClose = null; closeModal(); applyLock(); finish(true);
        if (!await loadAdmin()) toast('Logged in, but the student data did not load. Please reload the page.', 'bad');
        toast(ROLE === 'sup' ? 'Welcome, ' + (SUPNAME || 'supervisor') + '. You can view and approve.' : 'Welcome, admin');
        if (pendingReqs().length) setTimeout(() => toast(pendingReqs().length + (pendingReqs().length === 1 ? ' request from a student is' : ' requests from students are') + ' waiting on the Punch page', 'info'), 1200);
        if (ROLE === 'sup' && tab === 'punch') setTab('log');
        return;
      }
      const wait = lockUntil - Date.now();
      if (wait > 0) { reset(); err('Too many tries. Wait ' + Math.ceil(wait / 1000) + ' seconds.'); return; }
      if (adminHash($('lgU').value, $('lgP').value) === (C().admin || ADMIN_DEFAULT)) { isAdmin = true; fails = 0; lastAct = Date.now(); modalClose = null; closeModal(); applyLock(); finish(true); }
      else { reset(); fails++; if (fails >= 5) { lockUntil = Date.now() + 30000; fails = 0; err('Too many tries. Wait 30 seconds.'); } else err('Wrong username or password'); $('lgP').value = ''; $('lgP').focus(); }
    };
  });
}
function applyLock() {
  document.body.classList.toggle('is-admin', isAdmin); document.body.classList.toggle('is-sup', isSup());
  const b = $('lockBtn'); b.querySelector('use').setAttribute('href', isAdmin ? '#i-out' : '#i-lock');
  b.querySelector('.lbl-t').textContent = isAdmin ? 'Log out' : 'Admin login'; b.setAttribute('aria-label', isAdmin ? 'Log out of admin' : 'Admin login');
  $('logLock').hidden = isAdmin;
  if (!isAdmin && tab !== 'punch') setTab('punch');
  if (isSup() && (tab === 'students' || tab === 'settings')) setTab('log');
  if (typeof renderManual === 'function') renderManual();
  logReadonly();
  requestAnimationFrame(() => moveInk(true));
  if (typeof renderLockCheck === 'function') renderLockCheck();
}

/* ---------- effects (saved on this device only); DARTime is dark only ---------- */
const FX_KEY = 'dartime-fx';
const getPref = (k, d) => { try { return localStorage.getItem(k) || d; } catch (e) { return d; } };
const setPref = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };
let autoLite = false;
/* a device that proves slow switches to Lite by itself, and remembers it */
function goLite() { if (getPref(FX_KEY, 'auto') !== 'auto' || isLite()) return; autoLite = true; setPref('dartime-autolite', '1'); applyFx(); }
function applyFx() {
  const pref = getPref(FX_KEY, 'auto'), n = navigator, mem = n.deviceMemory || 0, cores = n.hardwareConcurrency || 0, touch = !!(window.matchMedia && matchMedia('(pointer: coarse)').matches);
  const weak = (cores && cores <= 4) || (mem && mem <= 2) || (touch && ((mem && mem <= 4) || (cores && cores <= 6))) || (n.connection && n.connection.saveData) || getPref('dartime-autolite', '') === '1';
  root.classList.toggle('lite', pref === 'lite' || (pref === 'auto' && (weak || autoLite)));
  document.querySelectorAll('#fxSeg [data-fx-set]').forEach(x => x.setAttribute('aria-checked', String(x.dataset.fxSet === pref)));
  if (clock3d) clock3d.update();
}
/* If frames take too long (a slow tablet), switch to lite automatically. */
function watchFrames(ms) {
  if (getPref(FX_KEY, 'auto') !== 'auto' || isLite() || !window.requestAnimationFrame) return;
  let n = 0, slow = 0, last = performance.now(); const end = last + ms;
  (function f(now) {
    const dt = now - last; last = now; if (!document.hidden) { n++; if (dt > 40) slow++; }
    if (now < end) requestAnimationFrame(f);
    else if (n > 20 && slow / n > 0.2) goLite();
  })(last);
}

/* ---------- renderers ---------- */
function setDg(id, v) { const el = $(id); if (!el || el.dataset.v === v) return; const first = el.dataset.v == null; el.dataset.v = v; el.textContent = v; if (!first && !REDUCE) { el.classList.remove('flip'); void el.offsetWidth; el.classList.add('flip'); } }
const setText = (el, t) => { if (el && el.textContent !== t) el.textContent = t; };
function renderClock() {
  const n = nowPH(); let h = n.getHours(); const ap = h >= 12 ? 'PM' : 'AM', m = pad(n.getMinutes()), sc = pad(n.getSeconds()), hh = h;
  h = h % 12 || 12;
  setDg('dH', String(h)); setDg('dM1', m[0]); setDg('dM2', m[1]); setDg('dS1', sc[0]); setDg('dS2', sc[1]); setDg('dAP', ap);
  setText($('greet'), hh < 12 ? 'Good morning' : hh < 18 ? 'Good afternoon' : 'Good evening');
  setText($('roClock'), h + ':' + m + ':' + sc + ' ' + ap);
  setText($('dateLine'), n.toLocaleDateString('en', {weekday:'long', month:'long', day:'numeric', year:'numeric'}));
}
/* ---------- the System panel ---------- */
function setCheck(id, st, txt) { const li = $('ck-' + id); if (!li) return; if (li.dataset.s !== st) li.dataset.s = st; setText(li.querySelector('.ck-v'), txt); }
function countTo(el, to) {
  if (!el) return; const from = +el.textContent || 0; if (from === to) return;
  if (REDUCE) { el.textContent = to; return; }
  const t0 = performance.now(); (function f(now) { const p = Math.min(1, (now - t0) / 600), e = 1 - Math.pow(1 - p, 3); el.textContent = Math.round(from + (to - from) * e); if (p < 1) requestAnimationFrame(f); })(t0);
}
function renderStats() {
  let st = kStats;
  if (!REMOTE || (isAdmin && Date.now() - kStatsAt > 12000)) {
    const tk = keyOf(nowPH()); st = {enrolled:0, on:0, lunch:0, done:0};
    students().forEach(s => { if (s.faces.length) st.enrolled++; const c = dayStatus(s.days[tk])[1]; if (c) st[c]++; });
  }
  if (!st) return;
  countTo($('st-enrolled'), st.enrolled); countTo($('st-on'), st.on); countTo($('st-lunch'), st.lunch); countTo($('st-done'), st.done);
}
/* the background glow follows the time of day: sunrise gold, bright day green, warm afternoon, cool night */
function setAmbient() {
  const h = nowPH().getHours();
  const [a, b] = h >= 5 && h < 9 ? ['rgba(60,210,120,.26)', 'rgba(255,190,70,.24)'] : h >= 9 && h < 15 ? ['rgba(50,230,130,.30)', 'rgba(255,215,90,.12)'] : h >= 15 && h < 18 ? ['rgba(40,190,110,.24)', 'rgba(255,165,50,.22)'] : ['rgba(30,170,140,.22)', 'rgba(90,200,220,.10)'];
  root.style.setProperty('--amb-1', a); root.style.setProperty('--amb-2', b);
}
const TILE_DEF = [['on','Working','i-in'],['lunch','On lunch','i-lo'],['done','Done','i-check'],['','Not in','i-clock']];
function renderBoard() {
  const list = students(), tk = keyOf(nowPH());
  if (!list.length) { $('tiles').innerHTML = ''; $('board').innerHTML = '<div class="empty-state">' + icon('i-users') + '<b>No students yet</b><span>Register students in the Students tab.</span></div>'; return; }
  const cnt = {on:0, lunch:0, done:0, out:0};
  list.forEach(s => { const c = dayStatus(s.days[tk])[1]; if (c === 'on') cnt.on++; else if (c === 'lunch') cnt.lunch++; else if (c === 'done') cnt.done++; else cnt.out++; });
  const to = [cnt.on, cnt.lunch, cnt.done, cnt.out];
  $('tiles').innerHTML = TILE_DEF.map((t, i) => '<div class="tile ' + t[0] + '"><span class="ti">' + icon(t[2]) + '</span><b>' + (fx.tv[i] || 0) + '</b><span>' + t[1] + '</span></div>').join('');
  fx.tiles(to);
  /* days with a Time in but no Time out (last 45 days, before today) */
  const since = keyOf(new Date(nowPH().getTime() - 45 * 864e5)), miss = [];
  list.forEach(s => { for (const k in s.days) if (k >= since && missOut(s.days[k], k, tk)) miss.push([s, k]); });
  miss.sort((a, b) => b[1].localeCompare(a[1]));
  const missHTML = miss.length ? '<div class="miss"><div class="miss-h">' + icon('i-alert') + '<b>Missing Time out</b><span class="pill">' + miss.length + '</span></div><ul>' + miss.slice(0, 8).map(([s, k]) => '<li><span class="nm">' + esc(s.name) + '<small>' + esc(fdate(new Date(k + 'T00:00:00'))) + ' · Time in ' + f12(s.days[k].in) + '</small></span>' + (canEdit() && !apprOf(s, k.slice(0, 7)) ? '<button class="btn btn-quiet btn-sm" type="button" data-fix="' + s.id + '|' + k + '">' + icon('i-clock') + 'Add Time out</button>' : '') + '</li>').join('') + '</ul>' + (miss.length > 8 ? '<p class="muted">And ' + (miss.length - 8) + ' more in the Month log.</p>' : '') + '</div>' : '';
  $('board').innerHTML = (REMOTE ? reqsHTML() : '') + missHTML + '<ul class="blist">' + list.map(s => {
    const d = s.days[tk] || {}, st = dayStatus(d), last = [...FIELDS].reverse().find(f => d[f]);
    const chips = FIELDS.filter(f => d[f]).map(f => '<button class="pchip" type="button" data-rm="' + s.id + '|' + tk + '|' + f + '" title="Remove this punch" aria-label="Remove ' + SLOTS[f][0] + ' at ' + f12(d[f]) + ' for ' + esc(s.name) + '"><span>' + SLOTS[f][0] + ' <b>' + f12(d[f]) + '</b>' + (d.man && d.man[f] ? ' <i class="mk" title="Typed by the admin">✎</i>' : '') + '</span>' + icon('i-x') + '</button>').join('');
    return '<li>' + avatarHTML(s, 'avs') + '<span class="nm">' + esc(s.name) + '<small>' + (last ? SLOTS[last][0] + ' · ' + f12(d[last]) : 'No punch yet') + '</small></span><span class="st ' + st[1] + '">' + st[0] + '</span><span class="hrs">' + (d.in ? fdur(calc(d, nowMin()).total) : '–') + '</span>' + (chips ? '<div class="pchips">' + chips + '</div>' : '') + '</li>';
  }).join('') + '</ul>';
}
function fixMissing(sid, k) {
  const sel = $('manSel'); sel.value = sid; sel.dataset.init = '1'; $('manDate').value = k; manType = 'out'; $('manTime').value = '';
  $('manTime').dataset.cleared = '1'; renderManual(); delete $('manTime').dataset.cleared; $('manualCard').scrollIntoView({behavior: REDUCE ? 'auto' : 'smooth', block: 'center'});
  setTimeout(() => { $('manTime').focus(); }, 350); toast('Type the Time out, then Save', 'info');
}
/* ---------- face check: remove face samples that belong to someone else ---------- */
async function checkFaces() {
  const b = $('faceCheck'); b.disabled = true;
  if (syncT) { clearTimeout(syncT); await pushOps(); }
  const r = await api('admin/faces/check', {json:{}}); b.disabled = false;
  if (!r.ok || !r.j.ok) { toast(r.j.err || 'Could not check the faces', 'bad'); return; }
  await loadAdmin();
  const n = r.j.removed.reduce((t, x) => t + x.n, 0);
  openModal('<h2>Face check</h2>' + (n ? '<p class="lead">Removed <b>' + n + '</b> face sample' + (n > 1 ? 's' : '') + ' that looked like another student:</p><ul class="warnlist">' + r.j.removed.map(x => '<li>' + esc(x.name) + ': ' + x.n + '</li>').join('') + '</ul>' : '<p class="lead">All registered faces look right. Nothing was removed.</p>') +
    (r.j.alike.length ? '<p class="muted">These students look alike to the camera. If one is recognized as the other, register them again with the office camera:</p><ul class="warnlist">' + r.j.alike.map(x => '<li>' + esc(x.a) + ' and ' + esc(x.b) + '</li>').join('') + '</ul>' : '') +
    '<p class="muted">A backup was made first (Settings → Daily backups).</p><div class="row"><button class="btn btn-primary" id="fkOk" type="button">OK</button></div>');
  $('fkOk').onclick = closeModal;
}
/* ---------- requests from students (corrections and leave): the admin or the supervisor decides ---------- */
const reqLine = q => q.kind === 'fix' ? esc(fdate(new Date(q.date + 'T00:00:00'))) + ' · ' + SLOTS[q.slot][0] + ' <b>' + f12(q.time) + '</b>'
  : esc(q.from === q.to ? fdate(new Date(q.from + 'T00:00:00')) : fdate(new Date(q.from + 'T00:00:00')) + ' to ' + fdate(new Date(q.to + 'T00:00:00'))) + ' · <b>' + (q.type === 'sick' ? 'Sick leave' : 'Leave') + '</b>';
const pendingReqs = () => Object.values(DB.reqs || {}).filter(q => q.status === 'pending' && DB.students[q.sid]).sort((a, b) => a.at - b.at);
function reqsHTML() {
  const list = pendingReqs(); if (!list.length) return '';
  return '<div class="reqs"><div class="miss-h">' + icon('i-file') + '<b>Requests from students</b><span class="pill">' + list.length + '</span></div><ul>' + list.map(q => '<li><span class="nm">' + esc(DB.students[q.sid].name) + ' · ' + (q.kind === 'fix' ? 'Correction' : 'Leave') + '<small>' + reqLine(q) + ' · “' + esc(q.reason) + '”</small></span><span class="row tight"><button class="btn btn-primary btn-sm" type="button" data-req-ok="' + esc(q.id) + '">' + icon('i-check') + 'Approve</button><button class="btn btn-quiet btn-sm" type="button" data-req-no="' + esc(q.id) + '">' + icon('i-x') + 'Decline</button></span></li>').join('') + '</ul></div>';
}
async function decideReq(id, ok) {
  const q = (DB.reqs || {})[id]; if (!q) return;
  const go = async note => {
    const r = await api('admin/req/decide', {json:{id, ok, note}});
    if (!r.ok || !r.j.ok) { toast(r.j.err || 'Could not save', 'bad'); return; }
    if (syncT) { clearTimeout(syncT); await pushOps(); } await loadAdmin();
    toast((ok ? 'Approved' : 'Declined') + ' for ' + q.name + (r.j.skipped && r.j.skipped.length ? '. Days that already had punches were left as they are: ' + r.j.skipped.join(', ') : ''), ok ? 'ok' : 'info');
  };
  if (ok) return go('');
  openModal('<h2>Decline this request?</h2><p class="lead"><b>' + esc(q.name) + '</b> · ' + reqLine(q) + '</p><div class="field"><label for="rqNote">Note for the student (optional)</label><input id="rqNote" type="text" maxlength="200" placeholder="For example: no record of this"></div><div class="row"><button class="btn btn-danger" id="rqYes" type="button">' + icon('i-x') + 'Decline</button><button class="btn btn-quiet" id="rqNo" type="button">Cancel</button></div>');
  $('rqNo').onclick = closeModal; $('rqYes').onclick = () => { const n = $('rqNote').value; closeModal(); go(n); };
}
/* ---------- personal "My hours" links ---------- */
const meUrl = t => location.origin + location.pathname.replace(/[^/]*$/, '') + '#me=' + t;
async function showLink(sid, renew) {
  const s = DB.students[sid]; if (!s) return;
  const r = await api('admin/student-link', {json:{sid, renew:!!renew}}); if (!r.ok || !r.j.token) { toast(r.j.err || 'Could not make the link', 'bad'); return; }
  const url = meUrl(r.j.token);
  openModal('<h2>My hours link for ' + esc(s.name) + '</h2><p class="lead">Send this link to ' + esc(s.name.split(' ')[0]) + ' only. It opens their own hours, DTR and requests on their phone, with no password. Anyone with the link can see their record, so keep it private.</p>' +
    '<div class="field"><label for="lkUrl">Link</label><input id="lkUrl" type="text" readonly value="' + esc(url) + '"></div>' +
    '<div class="row"><button class="btn btn-primary" id="lkCopy" type="button">' + icon('i-check') + 'Copy link</button>' + (navigator.share ? '<button class="btn btn-quiet" id="lkShare" type="button">' + icon('i-upload') + 'Share</button>' : '') + '<button class="btn btn-quiet" id="lkNew" type="button">' + icon('i-reset') + 'Make a new link</button><button class="btn btn-quiet" id="lkClose" type="button">Close</button></div>' +
    '<p class="muted" style="margin-top:12px">Lost phone or shared by mistake? <b>Make a new link</b>: the old one stops working.</p>');
  $('lkClose').onclick = closeModal;
  $('lkCopy').onclick = async () => { try { await navigator.clipboard.writeText(url); toast('Link copied', 'ok'); } catch (e) { $('lkUrl').select(); document.execCommand && document.execCommand('copy'); toast('Link copied', 'ok'); } };
  if ($('lkShare')) $('lkShare').onclick = () => navigator.share({title:'My hours · DARTime', text:'Your DARTime hours and DTR', url}).catch(() => {});
  $('lkNew').onclick = () => { closeModal(); showLink(sid, true); };
}
/* ---------- holidays for everyone ---------- */
function renderHolidays() {
  const box = $('holList'); if (!box || !DB) return;
  const h = C().holidays || {}, ks = Object.keys(h).sort();
  box.innerHTML = ks.length ? ks.map(k => '<div class="snaprow"><span class="who">' + icon('i-calendar') + '<span>' + esc(fdate(new Date(k + 'T00:00:00'))) + ', ' + k.slice(0, 4) + '<small>' + esc(h[k]) + '</small></span></span><button class="btn btn-quiet btn-sm" type="button" data-hol-rm="' + k + '">' + icon('i-trash') + 'Remove</button></div>').join('') : '<p class="muted">No holidays added yet.</p>';
}
function addHoliday() {
  const k = $('holDate').value, n = $('holName').value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(k) || !n) { toast('Pick the date and type the holiday name', 'bad'); return; }
  C().holidays = Object.assign({}, C().holidays || {}, {[k]: n.slice(0, 60)}); save(); $('holDate').value = ''; $('holName').value = '';
  renderHolidays(); renderDerived(); toast(n + ' added for everyone', 'ok');
}
/* ---------- the student's own page ---------- */
async function loadMe() {
  const r = await api('me');
  if (r.status === 401) { try { localStorage.removeItem(ME_KEY); } catch (e) {} toast('This My hours link no longer works. Ask the admin for your new link.', 'bad'); return false; }
  if (!r.ok || !r.j.ok) return !!ME;
  ME = r.j;
  DB = {v:2, sample:false, cfg:Object.assign({}, CFG, ME.cfg || {}), students:{[ME.sid]:{id:ME.sid, name:ME.name, school:ME.school, course:ME.course, req:ME.req, end:ME.end, avatar:ME.avatar, faces:[], consent:true, days:ME.days || {}, appr:ME.appr}}, reqs:{}};
  DB.cfg.holidays = ME.holidays || {}; selId = ME.sid;
  return true;
}
function enterStudent() {
  STUDENT = true; document.body.classList.add('is-student');
  if (cam.stream) stopCamera();
  setTab('me', true); renderMe();
  setInterval(async () => { if (!document.hidden && await loadMe()) renderMe(); }, 60000);
}
function renderMe() {
  if (!ME) return;
  const s = cur(); if (!s) return;
  $('meName').textContent = ME.name; $('meSub').textContent = [ME.school, ME.course].filter(Boolean).join(' · ') || 'OJT · DAR Batangas';
  $('meAv').innerHTML = avatarHTML(s, 'avs');
  $('meProg').innerHTML = progressHTML(s);
  const v = $('meProg').querySelector('.ring .val'); if (v) requestAnimationFrame(() => requestAnimationFrame(() => { v.style.strokeDashoffset = v.dataset.to; }));
  setText($('meMonth'), monthLabel());
  const tk = ME.today || keyOf(nowPH()), dim = new Date(view.y, view.m + 1, 0).getDate(), pend = {};
  (ME.reqs || []).filter(q => q.status === 'pending').forEach(q => { if (q.kind === 'fix') pend[q.date] = 1; else { for (let d = new Date(q.from + 'T00:00:00'); keyOf(d) <= q.to; d = addDays(d, 1)) pend[keyOf(d)] = 1; } });
  let html = '', mins = 0;
  for (let n = 1; n <= dim; n++) {
    const dt = new Date(view.y, view.m, n), k = dkey(view.y, view.m, n); if (k > tk) break;
    const d = s.days[k] || {}, work = isWork(dt), c = calc(d, k === tk ? nowMin() : null), hol = holOf(k);
    mins += c.total || 0;
    const note = d.note || (hol ? 'Holiday: ' + hol : work ? '' : DOWN[dt.getDay()]);
    const miss = missOut(d, k, tk), note2 = miss && !d.note ? 'No Time out. Use Request a correction.' : note;
    html = '<tr class="' + (work ? '' : 'off') + (k === tk ? ' today' : '') + '"><th scope="row"><span>' + n + '<small>' + DOWS[dt.getDay()] + '</small></span></th>' +
      FIELDS.map(f => '<td class="tm' + (f === 'out' && miss ? ' miss' : '') + '" data-l="' + SLOTS[f][0] + '">' + (d[f] ? f12(d[f]) + (d.man && d.man[f] ? ' <i class="mk" title="Typed or corrected by the admin">✎</i>' : '') : '<span class="dash">–</span>') + '</td>').join('') +
      '<td class="hrs" data-l="Hours">' + (c.total ? fdur(c.total) : '') + '</td><td class="nt" data-l="Remarks">' + esc(note2) + (pend[k] ? ' <span class="pill pend">Request waiting</span>' : '') + '</td></tr>' + html;
  }
  $('meBody').innerHTML = html || '<tr><td colspan="7"><div class="empty-state">' + icon('i-calendar') + '<b>Nothing yet this month</b></div></td></tr>';
  setText($('meTotal'), 'Month total · ' + fdur(mins));
  const a = apprOf(s, viewYm()); $('meAppr').hidden = !a; if (a) $('meAppr').innerHTML = icon('i-check') + '<span>Approved by ' + esc(a.by || 'the supervisor') + '</span>';
  const st = {pending:['Waiting', 'pend'], approved:['Approved', 'on'], declined:['Declined', 'bad'], cancelled:['Cancelled', '']};
  $('meReqs').innerHTML = (ME.reqs || []).length ? ME.reqs.map(q => '<li><span class="nm">' + (q.kind === 'fix' ? 'Correction' : 'Leave') + '<small>' + reqLine(q) + ' · “' + esc(q.reason) + '”' + (q.note ? ' · Reply: ' + esc(q.note) : '') + '</small></span><span class="row tight"><span class="st ' + st[q.status][1] + '">' + st[q.status][0] + '</span>' + (q.status === 'pending' ? '<button class="btn btn-quiet btn-sm" type="button" data-req-cancel="' + esc(q.id) + '">Cancel</button>' : '') + '</span></li>').join('') : '<li class="h-empty">No requests yet.</li>';
}
function meForm(kind) {
  const tk = ME ? ME.today : keyOf(nowPH()), min = keyOf(addDays(new Date(tk + 'T00:00:00'), -60));
  const fix = kind === 'fix';
  openModal('<h2>' + (fix ? 'Request a correction' : 'File a leave') + '</h2><p class="lead">' + (fix ? 'Forgot to punch, or punched the wrong type? Tell the admin the right time. It is added once the admin or your supervisor approves.' : 'Your leave days are marked on your DTR once the admin or your supervisor approves.') + '</p>' +
    (fix ? '<div class="form two"><div class="field"><label for="rqDate">Date</label><input id="rqDate" type="date" min="' + min + '" max="' + tk + '" value="' + tk + '"></div><div class="field"><label for="rqTime">Correct time</label><input id="rqTime" type="time"></div></div>' +
      '<div class="field"><span class="lbl" id="rqSlotL">Punch type</span><div class="seg man-seg" role="radiogroup" aria-labelledby="rqSlotL" id="rqSlot">' + FIELDS.map((f, i) => '<button type="button" role="radio" data-m="' + f + '" aria-checked="' + (i === 3) + '">' + SLOTS[f][0] + '</button>').join('') + '</div></div>'
    : '<div class="form two"><div class="field"><label for="rqFrom">First day</label><input id="rqFrom" type="date" min="' + min + '" value="' + tk + '"></div><div class="field"><label for="rqTo">Last day</label><input id="rqTo" type="date" min="' + min + '" value="' + tk + '"></div></div>' +
      '<div class="field"><span class="lbl" id="rqTypeL">Type</span><div class="seg man-seg" role="radiogroup" aria-labelledby="rqTypeL" id="rqType"><button type="button" role="radio" data-m="sick" aria-checked="true">Sick leave</button><button type="button" role="radio" data-m="vacation" aria-checked="false">Leave</button><button type="button" role="radio" data-m="other" aria-checked="false">Other</button></div></div>') +
    '<div class="field"><label for="rqWhy">Reason</label><input id="rqWhy" type="text" maxlength="300" placeholder="' + (fix ? 'For example: forgot to time out' : 'For example: fever, school activity') + '"></div>' +
    '<p class="err" id="rqErr" role="alert"></p><div class="row"><button class="btn btn-primary" id="rqSend" type="button">' + icon('i-check') + 'Send request</button><button class="btn btn-quiet" id="rqCancel" type="button">Cancel</button></div>');
  const seg = $(fix ? 'rqSlot' : 'rqType');
  seg.addEventListener('click', e => { const b = e.target.closest('button[data-m]'); if (!b) return; seg.querySelectorAll('button').forEach(x => x.setAttribute('aria-checked', String(x === b))); });
  $('rqCancel').onclick = closeModal;
  $('rqSend').onclick = async () => {
    const pick = seg.querySelector('[aria-checked="true"]').dataset.m, why = $('rqWhy').value.trim();
    const body = fix ? {kind:'fix', date:$('rqDate').value, slot:pick, time:$('rqTime').value, reason:why} : {kind:'leave', from:$('rqFrom').value, to:$('rqTo').value, type:pick, reason:why};
    if (fix && !body.time) { $('rqErr').textContent = 'Type the correct time'; return; }
    if (why.length < 3) { $('rqErr').textContent = 'Please write a short reason'; return; }
    $('rqSend').disabled = true;
    const r = await api('me/request', {json:body});
    if (!r.ok || !r.j.ok) { $('rqSend').disabled = false; $('rqErr').textContent = r.j.err || 'Could not send. Please try again.'; return; }
    ME = r.j; await loadMe(); closeModal(); renderMe(); toast('Request sent. You will see the answer here.', 'ok');
  };
}
function printMe() {
  renderDTR(); setTab('dtr'); const old = document.title; document.title = fileBase(cur());
  const back = () => { document.title = old; setTab('me'); window.removeEventListener('afterprint', back); };
  window.addEventListener('afterprint', back); setTimeout(() => window.print(), 120);
}
/* ---------- install as an app (Android, Chrome, Edge); iPhone: Add to Home Screen ---------- */
let installEvt = null;
const standalone = () => (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
function renderInstall() { document.querySelectorAll('.install-btn').forEach(b => { b.hidden = standalone() || !(installEvt || isIOS()); }); }
async function doInstall() {
  if (installEvt) { installEvt.prompt(); try { const c = await installEvt.userChoice; if (c && c.outcome === 'accepted') toast('DARTime is installed. Open it from your home screen.', 'ok'); } catch (e) {} installEvt = null; renderInstall(); return; }
  openModal('<h2>Install DARTime</h2><p class="lead">On iPhone or iPad, open this page in <b>Safari</b>, tap <b>Share</b> (the square with an arrow), then <b>Add to Home Screen</b>.</p><div class="row"><button class="btn btn-primary" id="insOk" type="button">OK</button></div>');
  $('insOk').onclick = closeModal;
}
/* admin: take back a wrong punch (wrong type, wrong person, by mistake) */
function removePunch(sid, k, f, after) {
  const s = DB.students[sid], d = s && s.days[k]; if (!canEdit() || !d || !d[f]) return;
  if (apprOf(s, k.slice(0, 7))) { toast('That month is approved by the supervisor, so it cannot be changed.', 'bad'); return; }
  const dt = new Date(k + 'T00:00:00'), when = k === keyOf(nowPH()) ? 'today' : fdate(dt);
  openModal('<h2>Remove this punch?</h2><p class="lead"><b>' + esc(s.name) + '</b> · ' + SLOTS[f][0] + ' at ' + f12(d[f]) + ' ' + when + '.</p><p class="muted">Use this when someone punched the wrong type or by mistake. They can punch again right away.</p><div class="row"><button class="btn btn-danger" id="rmYes" type="button">' + icon('i-trash') + 'Remove punch</button><button class="btn btn-quiet" id="rmNo" type="button">Cancel</button></div>');
  $('rmNo').onclick = closeModal;
  $('rmYes').onclick = () => {
    const x = s.days[k]; if (x) { x[f] = ''; delete x.ts; if (x.man) { delete x.man[f]; if (!Object.keys(x.man).length) delete x.man; } if (!FIELDS.some(y => x[y]) && !x.note) delete s.days[k]; }
    save(); closeModal(); renderBoard(); renderDerived(); toast(SLOTS[f][0] + ' removed for ' + s.name, 'ok'); if (after) after();
  };
}
function renderSelects() {
  const list = students();
  if (!DB.students[selId]) selId = list.length ? list[0].id : null;
  const opts = list.length ? list.map(s => '<option value="' + s.id + '"' + (s.id === selId ? ' selected' : '') + '>' + esc(s.name) + '</option>').join('') : '<option value="">No students yet</option>';
  document.querySelectorAll('.stuSel').forEach(e => { e.innerHTML = opts; });
  const mv = $('manSel').value; $('manSel').innerHTML = list.map(s => '<option value="' + s.id + '"' + (s.id === mv ? ' selected' : '') + '>' + esc(s.name) + '</option>').join('');
}
let ringMem = {sid:null, off:null};
function progressHTML(s) {
  if (!s) return '<div class="empty-state">' + icon('i-users') + '<b>No students yet</b><span>Add a student to see progress.</span></div>';
  const T = totals(s), req = Math.max(1, reqOf(s)) * 60, rem = Math.max(0, req - T.t), pct = Math.min(100, T.t / req * 100);
  const today = nowPH(), tk = keyOf(today), start = (s.days[tk] && s.days[tk].in) ? addDays(today, 1) : today;
  let lines = '', warn = '';
  if (s.end && rem > 0) {
    const end = new Date(s.end + 'T00:00:00'); let n = 0;
    if (!isNaN(end)) for (let x = new Date(start); x <= end; x = addDays(x, 1)) if (isWork(x)) n++;
    if (!isNaN(end) && n > 0) { lines += '<dt>Workdays until ' + fdate(end) + '</dt><dd>' + n + '</dd><dt>Needed per workday</dt><dd>' + fdur(rem / n) + '</dd>'; if (rem / n > 12*60) warn = 'That is more than a full day. Add workdays or move the end date.'; }
  }
  let fin = '';
  if (rem > 0 && C().workDays.length && T.avg > 0) {
    let left = rem, x = new Date(start), guard = 0;
    while (left > 0 && guard++ < 800) { if (isWork(x)) left -= T.avg; if (left > 0) x = addDays(x, 1); }
    if (guard < 800) fin = 'At an average of ' + fdur(T.avg) + ' per day, ' + esc(s.name.split(' ')[0]) + ' finishes around <b>' + fdate(x) + '</b>.';
  }
  const R = 54, CC = 2 * Math.PI * R, off = CC * (1 - pct / 100), from = ringMem.sid === s.id && ringMem.off != null ? ringMem.off : CC;
  ringMem = {sid:s.id, off};
  return '<div class="p-main"><h2>OJT progress</h2><div class="ringwrap"><div class="ring" role="progressbar" aria-label="OJT hours rendered" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + Math.round(pct) + '">' +
    '<svg viewBox="0 0 128 128" aria-hidden="true"><defs><linearGradient id="ringGrad" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#34a058"/><stop offset="1" stop-color="#f2c230"/></linearGradient></defs><circle class="trk" cx="64" cy="64" r="' + R + '"/><circle class="val' + (pct < 0.4 ? ' zero' : '') + '" cx="64" cy="64" r="' + R + '" stroke-dasharray="' + CC.toFixed(2) + '" stroke-dashoffset="' + from.toFixed(2) + '" data-to="' + off.toFixed(2) + '"/></svg>' +
    '<div class="pc"><span>' + (pct >= 100 ? '100' : pct.toFixed(pct < 10 ? 1 : 0)) + '%<small>rendered</small></span></div></div>' +
    '<div class="big-num">' + fdur(T.t) + '<small>of ' + reqOf(s) + ' required hours</small></div></div></div>' +
    '<dl class="stats"><dt>Remaining</dt><dd>' + (rem > 0 ? fdur(rem) : 'Complete') + '</dd><dt>Full days recorded</dt><dd>' + T.n + '</dd><dt>Average full day</dt><dd>' + fdur(T.avg) + '</dd>' + lines + '</dl><div class="p-notes">' +
    (warn ? '<div class="callout warn">' + warn + '</div>' : '') + (fin ? '<div class="callout">' + fin + '</div>' : (rem <= 0 ? '<div class="callout">Required hours reached. Congratulations!</div>' : '')) + '</div>';
}
function renderProg() {
  $('prog').innerHTML = progressHTML(cur());
  const v = $('prog').querySelector('.ring .val'); if (v) requestAnimationFrame(() => requestAnimationFrame(() => { v.style.strokeDashoffset = v.dataset.to; }));
}
function monthLabel() { return new Date(view.y, view.m, 1).toLocaleDateString('en', {month:'long', year:'numeric'}); }
let logToken = 0;
const viewYm = () => view.y + '-' + String(view.m + 1).padStart(2, '0');
const apprOf = (s, ym) => (s && s.appr && s.appr[ym]) || null;
const missOut = (d, k, tk) => !!(d && d.in && !d.out && k < tk && !(d.note && /HOLIDAY|ABSENT|LEAVE|NO WORK/i.test(d.note)));
function logReadonly() {
  const ro = locked() || !!apprOf(cur(), viewYm());
  document.querySelectorAll('#logBody input, #logBody .x, #logBody .addt').forEach(el => { el.disabled = ro; });
}
function renderAppr() {
  const el = $('apprBar'), s = cur(); if (!el) return;
  if (!REMOTE || !isAdmin || !s) { el.hidden = true; return; }
  const ym = viewYm(), a = apprOf(s, ym), nowYm = keyOf(nowPH()).slice(0, 7);
  el.hidden = false; el.classList.toggle('ok', !!a);
  let html = a ? '<span class="ap-ic">' + icon('i-check') + '</span><span class="ap-t"><b>Approved</b> by ' + esc(a.by || 'the supervisor') + ' on ' + esc(fdate(new Date(a.at))) + '. The times in this month are final.</span>'
    : '<span class="ap-ic">' + icon('i-shield') + '</span><span class="ap-t">' + (isSup() ? 'Check the times below, then approve this month for ' + esc(s.name) + '.' : '<b>Not approved yet</b> by the supervisor.') + '</span>';
  if (isSup() && ym <= nowYm) html += '<button class="btn ' + (a ? 'btn-quiet' : 'btn-primary') + '" id="apprBtn" type="button">' + icon(a ? 'i-reset' : 'i-check') + '<span>' + (a ? 'Reopen ' : 'Approve ') + esc(monthLabel()) + '</span></button>';
  el.innerHTML = html;
  if ($('apprBtn')) $('apprBtn').onclick = () => setApproval(s.id, ym, !a);
}
async function setApproval(sid, ym, on) {
  const go = async () => {
    const b = $('apprBtn'); if (b) b.disabled = true;
    const r = await api('sup/approve', {json:{sid, ym, on}});
    if (!r.ok || !r.j.ok) { if (b) b.disabled = false; toast(r.j.err || 'Could not save. Please try again.', 'bad'); return; }
    const st = DB.students[sid]; if (st) { if (Object.keys(r.j.appr || {}).length) st.appr = r.j.appr; else delete st.appr; }
    if (BASE && BASE.students[sid]) BASE.students[sid].appr = st && st.appr ? jclone(st.appr) : undefined;
    lastRev = r.j.rev; renderLog(); toast(on ? monthLabel() + ' approved' : monthLabel() + ' reopened for changes', 'ok'); loadHistory();
  };
  if (on) return go();
  openModal('<h2>Reopen ' + esc(monthLabel()) + '?</h2><p class="lead">The admin will be able to change the times of ' + esc((DB.students[sid] || {}).name || '') + ' in this month again. Approve it again after checking.</p><div class="row"><button class="btn btn-primary" id="roYes" type="button">' + icon('i-reset') + 'Reopen</button><button class="btn btn-quiet" id="roNo" type="button">Cancel</button></div>');
  $('roNo').onclick = closeModal; $('roYes').onclick = () => { closeModal(); go(); };
}
/* change history: every punch, typed time, edit, removal and approval */
const histWho = w => esc(w || '');
const histTime = at => { const d = new Date(at); return d.toLocaleDateString('en', {month:'short', day:'numeric'}) + ', ' + d.toLocaleTimeString('en', {hour:'numeric', minute:'2-digit'}); };
const histItem = (e, withName) => '<li class="h-' + esc(e.kind) + '"><time>' + histTime(e.at) + '</time><span class="h-who">' + histWho(e.who) + '</span><span class="h-t">' + (withName && e.name ? '<b>' + esc(e.name) + '</b> · ' : '') + esc(e.text) + '</span></li>';
let histT = 0;
function loadHistorySoon() { clearTimeout(histT); histT = setTimeout(loadHistory, 400); }
async function loadHistory() {
  const box = $('histCard'), s = cur(); if (!box) return;
  if (!REMOTE || !isAdmin || !s) { box.hidden = true; return; }
  box.hidden = false;
  const r = await api('admin/audit?sid=' + encodeURIComponent(s.id) + '&ym=' + viewYm() + '&limit=150');
  if (cur() !== s) return;
  const items = r.ok && Array.isArray(r.j.items) ? r.j.items : null;
  $('histList').innerHTML = !items ? '<li class="h-empty">Could not load the history.</li>' : items.length ? items.map(e => histItem(e)).join('') : '<li class="h-empty">No changes recorded for this month yet.</li>';
}
let allHistBefore = 0;
async function loadAllHistory(more) {
  if (!REMOTE || !canEdit()) return;
  if (!more) allHistBefore = 0;
  const r = await api('admin/audit?limit=60' + (allHistBefore ? '&before=' + allHistBefore : ''));
  const items = r.ok && Array.isArray(r.j.items) ? r.j.items : [];
  const html = items.map(e => histItem(e, true)).join('');
  if (more) $('allHist').insertAdjacentHTML('beforeend', html); else $('allHist').innerHTML = html || '<li class="h-empty">No changes recorded yet.</li>';
  if (items.length) allHistBefore = items[items.length - 1].at;
  $('allHistMore').hidden = items.length < 60;
}
function renderLog() {
  const s = cur(), tk = keyOf(nowPH());
  renderAppr(); if (tab === 'log') loadHistorySoon();
  renderProg();
  if (!s) { $('logBody').innerHTML = '<tr><td colspan="9"><div class="empty-state">' + icon('i-calendar') + '<b>No students yet</b><span>Register a student first.</span></div></td></tr>'; return; }
  const dim = new Date(view.y, view.m+1, 0).getDate(); let html = '';
  for (let n = 1; n <= dim; n++) {
    const dt = new Date(view.y, view.m, n), k = dkey(view.y, view.m, n), d = s.days[k] || {}, work = isWork(dt), has = FIELDS.some(f => d[f]) || d.note;
    html += '<tr class="' + (work ? '' : 'off') + (has ? '' : ' nodata') + (k === tk ? ' today' : '') + '"><th scope="row"><span>' + n + '<small>' + DOWS[dt.getDay()] + (k === tk ? ' · Today' : '') + '</small></span><button class="link addt" type="button" data-open="1">Add times</button></th>' +
      FIELDS.map(f => '<td class="tm' + (d.man && d.man[f] && d[f] ? ' man' : '') + (f === 'out' && missOut(d, k, tk) ? ' miss' : '') + '" data-l="' + SLOTS[f][0] + '"' + (d.man && d.man[f] && d[f] ? ' title="Typed by the admin"' : f === 'out' && missOut(d, k, tk) ? ' title="Missing Time out"' : '') + '><input type="time" data-k="' + k + '" data-f="' + f + '" value="' + esc(d[f] || '') + '" aria-label="' + SLOTS[f][0] + ', day ' + n + '"></td>').join('') +
      '<td class="hrs" data-l="Hours" id="h-' + k + '"></td><td class="ph-cell" data-l="Photos" id="ph-' + k + '"></td>' +
      '<td class="nt" data-l="Remarks"><input type="text" list="noteOpts" data-k="' + k + '" data-f="note" value="' + esc(d.note || '') + '" aria-label="Remarks, day ' + n + '" placeholder="' + esc(holOf(k) ? 'Holiday: ' + holOf(k) : work ? '' : DOWN[dt.getDay()]) + '"></td>' +
      '<td class="clr"><button class="x" type="button" data-clear="' + k + '" aria-label="Clear day ' + n + '" title="Clear this day">' + icon('i-x') + '</button></td></tr>';
  }
  $('logBody').innerHTML = html;
  for (let n = 1; n <= dim; n++) updateRow(dkey(view.y, view.m, n));
  applyLock();
  const tok = ++logToken, sid = s.id, y = view.y, m = view.m;
  photosForMonth(sid, y, m).then(map => {
    if (tok !== logToken) return;
    for (let n = 1; n <= dim; n++) {
      const k = dkey(y, m, n), cell = $('ph-' + k); if (!cell) continue;
      cell.innerHTML = FIELDS.map(f => { const key = pkey(sid, k, f); if (map[key]) phCache[key] = map[key]; return phCache[key] ? '<img class="th" src="' + phCache[key] + '" data-ph="' + key + '" alt="' + SLOTS[f][0] + ' photo" title="' + SLOTS[f][0] + '" loading="lazy" decoding="async">' : ''; }).join('');
    }
  });
}
function updateRow(k) {
  const el = $('h-' + k), s = cur(); if (!el || !s) return;
  const d = s.days[k] || {}, c = calc(d, k === keyOf(nowPH()) ? nowMin() : null), bad = issue(d, k);
  el.innerHTML = (c.total > 0 ? fdur(c.total) : '') + (bad ? (c.total > 0 ? '<br>' : '') + '<span class="bad">' + icon('i-alert') + bad + '</span>' : '');
}
function onLogChange(ev) {
  const t = ev.target, k = t.dataset && t.dataset.k, f = t.dataset && t.dataset.f, s = cur(); if (!k || !f || !s || locked()) return;
  if (apprOf(s, k.slice(0, 7))) { toast('This month is approved by the supervisor, so it cannot be changed.', 'bad'); renderLog(); return; }
  const d = s.days[k] || (s.days[k] = {in:'', lo:'', li:'', out:'', note:''});
  d[f] = t.value.trim();
  if (FIELDS.includes(f)) { if (d[f]) d.man = Object.assign({}, d.man || {}, {[f]:1}); else if (d.man) { delete d.man[f]; if (!Object.keys(d.man).length) delete d.man; } }
  if (!FIELDS.some(x => d[x]) && !d.note) delete s.days[k];
  save(); updateRow(k); renderBoard(); renderMonthTotals(); renderProg();
}
function renderMonthTotals() {
  const s = cur();
  document.querySelectorAll('[data-month]').forEach(e => setText(e, monthLabel()));
  document.querySelectorAll('[data-monthtotal]').forEach(e => setText(e, 'Month total · ' + (s ? fdur(monthTotal(s, view.y, view.m)) : '0 h 00 m')));
}

function dtrRows(s) {
  const dim = new Date(view.y, view.m+1, 0).getDate(), rows = [];
  for (let n = 1; n <= dim; n++) {
    const dt = new Date(view.y, view.m, n), d = s.days[dkey(view.y, view.m, n)], work = isWork(dt), has = d && FIELDS.some(f => d[f]);
    if (has) { const c = calc(d), u = underOf(c, work); rows.push({n, kind:'time', t:FIELDS.map(f => f12(d[f])), uh:u ? Math.floor(u/60) : '', um:u ? u%60 : '', total:c.total}); }
    else if (d && d.note) rows.push({n, kind:'span', text:d.note.toUpperCase(), total:0});
    else if (holOf(dkey(view.y, view.m, n))) rows.push({n, kind:'span', text:'HOLIDAY', total:0});
    else if (!work) rows.push({n, kind:'span', text:DOWN[dt.getDay()], total:0});
    else rows.push({n, kind:'blank', total:0});
  }
  return rows;
}
function sheetHTML(s) {
  const P = C(), rows = dtrRows(s), total = rows.reduce((a, r) => a + r.total, 0);
  const body = rows.map(r => {
    if (r.kind === 'time') return '<tr><td>' + r.n + '</td>' + r.t.map(x => '<td>' + x + '</td>').join('') + '<td>' + r.uh + '</td><td>' + r.um + '</td></tr>';
    if (r.kind === 'span') return '<tr><td>' + r.n + '</td><td class="span" colspan="6">' + esc(r.text) + '</td></tr>';
    return '<tr><td>' + r.n + '</td><td></td><td></td><td></td><td></td><td></td><td></td></tr>';
  }).join('');
  return '<div class="sheet"><div class="cs">Civil Service Form No. 48</div><h3>DAILY TIME RECORD</h3>' +
    '<div class="nm">' + esc(s.name) + '</div><div class="nl">(Name)</div>' +
    '<div class="mo">For the month of <b>' + esc(monthLabel()) + '</b></div><div class="oh">Official hours for regular days: ' + esc(P.oh) + '</div>' +
    '<table><colgroup><col style="width:8%"><col style="width:17%"><col style="width:17%"><col style="width:17%"><col style="width:17%"><col style="width:12%"><col style="width:12%"></colgroup><thead><tr><th rowspan="2">DAY</th><th colspan="2">A.M.</th><th colspan="2">P.M.</th><th colspan="2">UNDER TIME</th></tr>' +
    '<tr><th>ARRIVAL</th><th>DEPARTURE</th><th>ARRIVAL</th><th>DEPARTURE</th><th>HOURS</th><th>MIN.</th></tr></thead><tbody>' + body +
    '<tr class="tot"><td colspan="5" style="text-align:right;padding-right:6px">TOTAL HOURS RENDERED</td><td colspan="2">' + fdur(total) + '</td></tr></tbody></table>' +
    '<p class="cert">I hereby certify on my honor that the above is true and correct report of the hours of work performed, record of which was made daily at the time of arrival at and departure from the office.</p>' +
    '<div class="sig">SIGNATURE</div><p class="ver">Verified as to the prescribed office hour.</p>' +
    '<div class="sup">' + esc(P.supName) + '<small>' + esc(P.supTitle) + '</small></div></div>';
}
function fitDTR() { const p = $('dtrPair'), w = p.parentElement.clientWidth; p.style.setProperty('--fit', Math.min(1, (w - 4) / 372).toFixed(3)); }
function renderDTR() { const s = cur(); if (!s) { $('dtrPair').innerHTML = '<div class="empty-state">' + icon('i-file') + '<b>No students yet</b><span>Add a student to see the DTR.</span></div>'; return; } const h = sheetHTML(s); $('dtrPair').innerHTML = h + h; fitDTR(); }

const actBtn = (s, act, ic, label, tip, cls) => '<button class="btn ' + (cls || 'btn-quiet') + '" type="button" data-act="' + act + '" data-sid="' + s.id + '" title="' + tip + ' · ' + esc(s.name) + '" aria-label="' + tip + ', ' + esc(s.name) + '">' + icon(ic) + '<span class="bl">' + label + '</span></button>';
function renderStudents() {
  const list = students();
  $('stuEmpty').hidden = list.length > 0;
  setText($('stuCount'), list.length ? list.length + (list.length === 1 ? ' student' : ' students') : '');
  const f = (s, k, lbl, ph) => '<td class="c-' + k + '" data-l="' + lbl + '"><input type="text" data-sid="' + s.id + '" data-f="' + k + '" value="' + esc(s[k] || '') + '" placeholder="' + ph + '" aria-label="' + lbl + ' of ' + esc(s.name) + '"></td>';
  $('stuBody').innerHTML = list.map(s => '<tr><td class="c-av">' + avatarHTML(s) + '</td>' +
    '<td class="c-name" data-l="Name"><input type="text" data-sid="' + s.id + '" data-f="name" value="' + esc(s.name) + '" aria-label="Name"></td>' + f(s, 'school', 'School', '') + f(s, 'course', 'Course', '') +
    '<td class="c-face">' + (s.faces.length ? '<span class="faceok">' + icon('i-check') + s.faces.length + ' sample' + (s.faces.length > 1 ? 's' : '') + '</span>' : '<span class="facenone">' + icon('i-alert') + 'No face yet</span>') + '</td>' +
    '<td class="c-req" data-l="Required hours"><input type="number" min="1" inputmode="numeric" data-sid="' + s.id + '" data-f="req" value="' + (s.req || '') + '" placeholder="' + C().required + '" aria-label="Required hours of ' + esc(s.name) + '"></td>' +
    '<td class="c-end" data-l="OJT end date"><input type="date" data-sid="' + s.id + '" data-f="end" value="' + esc(s.end || '') + '" aria-label="OJT end date of ' + esc(s.name) + '"></td>' +
    '<td class="c-act"><div class="acts">' + actBtn(s, 'upload', 'i-upload', 'Photos', 'Upload face photos') + actBtn(s, 'cam', 'i-camera', 'Camera', 'Register face with the camera') +
    (REMOTE ? actBtn(s, 'link', 'i-key', 'My hours link', 'Personal link to see their own hours') : '') + (s.faces.length ? actBtn(s, 'reset', 'i-reset', 'Reset face', 'Clear face data') : '') + actBtn(s, 'del', 'i-trash', 'Delete', 'Delete student', 'btn-danger') + '</div></td></tr>').join('');
}
function renderSettings() {
  const P = C();
  [['c-auto','auto'],['c-blink','blink'],['c-photos','photos']].forEach(([id, k]) => { $(id).checked = !!P[k]; });
  [['c-thr','thr'],['c-gap','gap'],['c-pause','pause'],['c-req','required'],['c-daily','daily'],['c-floor','floor'],['c-cap','cap'],['c-lunch','lunch'],['c-oh','oh'],['c-supName','supName'],['c-supTitle','supTitle']].forEach(([id, k]) => { if (document.activeElement !== $(id)) $(id).value = P[k]; });
  $('thrVal').textContent = (+P.thr).toFixed(2);
  $('c-days').innerHTML = [1,2,3,4,5,6,0].map(i => '<label><input type="checkbox" data-wd="' + i + '"' + (P.workDays.includes(i) ? ' checked' : '') + ' aria-label="' + DOWN[i].charAt(0) + DOWN[i].slice(1).toLowerCase() + '"><span>' + DOWS[i] + '</span></label>').join('');
}
function renderDerived() { renderStats(); renderBoard(); renderMonthTotals(); if (tab === 'log') renderLog(); if (tab === 'dtr') renderDTR(); }
function renderAll() { renderSelects(); renderStudents(); renderSettings(); renderDerived(); renderManual(); applyLock(); }

/* ---- DARTime mark (calendar, clock and leaf from the logo) with live hands ---- */
const MARK = '<svg class="mk" viewBox="0 0 120 120" aria-hidden="true"><rect x="8" y="22" width="80" height="70" rx="13" fill="url(#mkG)"/><path d="M21 22h54a13 13 0 0 1 13 13v5H8v-5a13 13 0 0 1 13-13z" fill="#0a5a2b"/><rect x="26" y="10" width="10" height="23" rx="5" fill="#fff" stroke="#0a5a2b" stroke-width="3"/><rect x="58" y="10" width="10" height="23" rx="5" fill="#fff" stroke="#0a5a2b" stroke-width="3"/><g fill="#fff"><rect x="18" y="48" width="11" height="9" rx="2"/><rect x="33" y="48" width="11" height="9" rx="2"/><rect x="48" y="48" width="9" height="9" rx="2"/><rect x="18" y="62" width="11" height="9" rx="2"/><rect class="mk-today" x="33" y="62" width="9" height="9" rx="2" fill="#fcd23c"/></g><path class="mk-swoosh" pathLength="1" d="M56 106A34 34 0 0 0 110 60" fill="none" stroke="url(#mkY)" stroke-width="6" stroke-linecap="round"/><circle cx="80" cy="76" r="27" fill="#fff" stroke="#0a5a2b" stroke-width="6"/><path d="M80 56v4M100 76h-4M80 96v-4M60 76h4" stroke="#0a5a2b" stroke-width="3" stroke-linecap="round"/><g transform="translate(80 76)"><g class="mk-hr"><path d="M0 0V-12" stroke="#0a5a2b" stroke-width="4.5" stroke-linecap="round"/></g><g class="mk-mn"><path d="M0 0V-18" stroke="#0a5a2b" stroke-width="3.2" stroke-linecap="round"/></g><circle r="3.4" fill="#fcd23c" stroke="#0a5a2b" stroke-width="1.5"/></g><path class="mk-leaf" d="M94 116c0-15 8-24 24-27 0 16-8 25-24 27z" fill="url(#mkY)"/></svg>';
function mountMarks() { document.querySelectorAll('.mk-slot').forEach(e => { if (!e.firstChild) e.innerHTML = MARK; }); tickMarks(); }
function tickMarks() {
  const d = nowPH(), h = d.getHours() % 12, m = d.getMinutes();
  const ha = (h + m / 60) * 30, ma = m * 6;
  document.querySelectorAll('.mk-hr').forEach(e => e.setAttribute('transform', 'rotate(' + ha.toFixed(1) + ')'));
  document.querySelectorAll('.mk-mn').forEach(e => e.setAttribute('transform', 'rotate(' + ma + ')'));
}
mountMarks(); setInterval(tickMarks, 15000);

/* ---- the 3D clock: hands are CSS animations synced once to Philippine time; tilt follows a mouse ---- */
const clock3d = (() => {
  const host = $('clk'); if (!host) return null;
  let h = '<div class="clk-tilt"><div class="clk-spin" id="clkSpin"><div class="clk-body"><div class="back"></div>';
  [-4, -1.4, 1.4, 4].forEach(z => { h += '<i class="rim" style="--z:' + z + '"></i>'; });
  /* the dial (ticks and numbers) is one flat layer, drawn once; only the hands move */
  h += '<div class="face"><div class="dial"><div class="bn">DARTIME</div><div class="bz">GMT+8</div>';
  for (let i = 0; i < 60; i++) h += '<b class="tk' + (i % 5 ? '' : ' mj') + '" style="--a:' + (i * 6) + 'deg"></b>';
  for (let n = 1; n <= 12; n++) h += '<span class="num" style="--x:' + (50 + 35 * Math.sin(n * Math.PI / 6)).toFixed(2) + '%;--y:' + (50 - 35 * Math.cos(n * Math.PI / 6)).toFixed(2) + '%">' + n + '</span>';
  h += '</div><div class="hand hr"><u class="sh"></u><u class="bd"></u></div><div class="hand mn"><u class="sh"></u><u class="bd"></u></div><div class="hand sc"><u class="sh"></u><u class="bd"></u><u class="bd tail"></u></div><div class="hub"></div></div><div class="glare"></div></div></div></div>';
  host.innerHTML = h;
  const hands = host.querySelectorAll('.hand');
  function sync() {
    const t = new Date(Date.now() + 28800000), s = t.getUTCSeconds() + t.getUTCMilliseconds() / 1000, m = t.getUTCMinutes() * 60 + s, hr = (t.getUTCHours() % 12) * 3600 + m;
    [hr, m, s].forEach((v, i) => { const el = hands[i]; el.style.animation = 'none'; void el.offsetWidth; el.style.setProperty('--delay', (-v).toFixed(2) + 's'); el.style.animation = ''; });
  }
  sync();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
  let idleT = 0, raf = 0, px = 0, py = 0;
  function update() { host.classList.add('idle'); host.style.removeProperty('--rx'); host.style.removeProperty('--ry'); }
  if (FINE && !REDUCE) {
    addEventListener('pointermove', e => {
      if (isLite()) return; px = e.clientX; py = e.clientY;
      if (!raf) raf = requestAnimationFrame(() => { raf = 0; host.classList.remove('idle'); host.style.setProperty('--ry', ((px / innerWidth - .5) * 40).toFixed(1) + 'deg'); host.style.setProperty('--rx', (9 - (py / innerHeight - .5) * 26).toFixed(1) + 'deg'); });
      clearTimeout(idleT); idleT = setTimeout(update, 3000);
    }, {passive:true});
  }
  update();
  return {host, update, sync, spin() { const s = $('clkSpin'); if (!s || REDUCE) return; s.classList.remove('spin'); void s.offsetWidth; s.classList.add('spin'); }};
})();

/* ---- motion helpers (no external library) ---- */
const fx = {
  tv:[0,0,0,0],
  tiles(to) {
    const from = this.tv.slice(); this.tv = to.slice();
    const els = document.querySelectorAll('#tiles .tile b');
    if (REDUCE || from.every((v, i) => v === to[i])) { els.forEach((b, i) => { b.textContent = to[i]; }); return; }
    const t0 = performance.now(), dur = 700;
    (function step(now) {
      const p = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - p, 3);
      els.forEach((b, i) => { b.textContent = Math.round(from[i] + (to[i] - from[i]) * e); });
      if (p < 1) requestAnimationFrame(step);
    })(t0);
  },
  result(kind) {
    if (clock3d && kind !== 'warn') clock3d.spin();
    try { if (navigator.vibrate) navigator.vibrate(kind === 'warn' ? [70, 50, 70] : 35); } catch (e) {}
  },
  stagger(container) { if (REDUCE || !container) return; Array.from(container.children).forEach((c, i) => c.style.setProperty('--n', Math.min(i, 12))); container.classList.remove('stagger'); void container.offsetWidth; container.classList.add('stagger'); }
};
/* tab ink: one pill slides under the selected tab */
function moveInk(instant) {
  const ink = document.querySelector('.tab-ink'), b = document.querySelector('.tabs button[aria-selected="true"]'); if (!ink || !b) return;
  if (instant) ink.style.transition = 'none';
  ink.style.width = b.offsetWidth + 'px'; ink.style.transform = 'translateX(' + b.offsetLeft + 'px)';
  if (instant) { void ink.offsetWidth; ink.style.transition = ''; }
}
addEventListener('resize', () => { moveInk(true); if (tab === 'dtr') fitDTR(); }, {passive:true});
function setTab(t, first) {
  if (isSup() && (t === 'students' || t === 'settings')) t = 'log';
  if (STUDENT && t !== 'dtr') t = 'me';
  const changed = tab !== t; tab = t;
  document.querySelectorAll('.tabs button').forEach(b => { const on = b.dataset.tab === t; b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; });
  ['punch','log','dtr','students','settings','me'].forEach(v => { $('view-' + v).hidden = v !== t; });
  const v = $('view-' + t);
  if (!first && changed && !REDUCE) { v.classList.remove('enter'); void v.offsetWidth; v.classList.add('enter'); }
  if (changed && !first) window.scrollTo({top:0, behavior:'auto'});
  moveInk(first);
  if (changed && !first) {
    if (t !== 'punch' && (cam.stream || cam.starting) && !cam.enroll) { if (cam.stream) stopCamera(); else cam.cancel = true; cam.resume = true; }
    else if (t === 'punch' && cam.resume) { cam.resume = false; cam.cancel = false; startCamera(); }
  }
  if (t === 'settings') { loadDevices().catch(() => {}); loadSnaps(); loadSup(); loadAllHistory(); renderHolidays(); fx.stagger(document.querySelector('.settings-grid')); }
  if (t === 'log') loadHistorySoon();
  if (t === 'log') renderLog(); if (t === 'dtr') { renderDTR(); idle(() => loadXLSX().catch(() => {})); } renderMonthTotals();
}
async function goTab(t) { if (t !== 'punch' && locked()) { if (!await askLogin()) return; } setTab(t); }
const idle = fn => (window.requestIdleCallback ? requestIdleCallback(() => { try { fn(); } catch (e) {} }, {timeout:3000}) : setTimeout(() => { try { fn(); } catch (e) {} }, 1200));

/* ---------- face engine ---------- */
const engine = {state:'idle', ready:false, warm:false, p:null};
function loadScript(src) { return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.async = true; s.onload = res; s.onerror = () => { s.remove(); rej(new Error('Could not load ' + src)); }; document.head.appendChild(s); }); }
function loadEngine() {
  if (engine.ready) return Promise.resolve();
  if (engine.p) return engine.p;
  engine.state = 'loading';
  engine.p = (async () => {
    if (!window.faceapi) { if (VENDOR) { try { await loadScript(LOCAL_LIB); } catch (e) { await loadScript(CDN_LIB); } } else await loadScript(CDN_LIB); }
    try { if (faceapi.tf && faceapi.tf.ready) await faceapi.tf.ready(); } catch (e) {}
    let lastErr;
    for (const base of VENDOR ? [LOCAL_MODELS, CDN_MODELS] : [CDN_MODELS]) {
      try {
        await Promise.all([faceapi.nets.tinyFaceDetector.loadFromUri(base), faceapi.nets.faceLandmark68Net.loadFromUri(base), faceapi.nets.faceRecognitionNet.loadFromUri(base)]);
        engine.ready = true; engine.state = 'ready'; return;
      } catch (e) { lastErr = e; }
    }
    engine.state = 'error'; throw lastErr || new Error('Models failed to load');
  })();
  engine.p.catch(() => { engine.p = null; });
  return engine.p;
}
/* Compile the GPU programs ahead of time, so the first face is recognized without a pause. */
async function warmEngine() {
  if (engine.warm) return;
  try {
    await loadEngine(); if (engine.warm) return; engine.warm = true;
    const c = document.createElement('canvas'); c.width = 160; c.height = 160; const g = c.getContext('2d'); g.fillStyle = '#888'; g.fillRect(0, 0, 160, 160);
    await faceapi.detectAllFaces(c, new faceapi.TinyFaceDetectorOptions({inputSize:detSize(), scoreThreshold:.5}));
    await faceapi.nets.faceLandmark68Net.detectLandmarks(c);
    await faceapi.nets.faceRecognitionNet.computeFaceDescriptor(c);
  } catch (e) {}
}
const detSize = () => 320;
async function detectAll() {
  const v = cam.video; if (v.readyState < 2 || !v.videoWidth) return [];
  const opts = new faceapi.TinyFaceDetectorOptions({inputSize:detSize(), scoreThreshold:0.5});
  const rs = await faceapi.detectAllFaces(v, opts).withFaceLandmarks().withFaceDescriptors();
  return rs.map(r => ({box:r.detection.box, score:r.detection.score, desc:Array.from(r.descriptor), pts:r.landmarks.positions}));
}
const dist = (a, b) => { let s = 0; for (let i = 0; i < 128; i++) { const d = a[i] - b[i]; s += d*d; } return Math.sqrt(s); };
/* how close a face is to a student: the average of their 3 closest samples, so one stray or wrong sample cannot decide */
function faceScore(desc, faces) {
  const ds = []; for (const f of faces) ds.push(dist(desc, f));
  ds.sort((x, y) => x - y); const k = Math.min(3, ds.length); let t = 0; for (let i = 0; i < k; i++) t += ds[i];
  return k ? t / k : Infinity;
}
function rankFaces(desc, skip) {
  const out = []; for (const s of students()) if (s.faces.length && s.id !== skip) out.push({id:s.id, d:faceScore(desc, s.faces)});
  return out.sort((x, y) => x.d - y.d);
}
const MARGIN = 0.07;
function closestFace(desc) { return rankFaces(desc)[0] || null; }
/* a match needs to be close enough AND clearly closer than the next student: look-alikes are refused instead of mixed up */
function matchFace(desc) {
  const r = rankFaces(desc); if (!r.length || r[0].d >= (+C().thr || 0.55)) return null;
  if (r[1] && r[1].d - r[0].d < MARGIN) return null;
  return r[0];
}
const anyFaces = () => students().some(s => s.faces.length);
function ear(p) {
  if (!p || p.length < 48) return 1;
  const d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const e = i => (d(p[i+1], p[i+5]) + d(p[i+2], p[i+4])) / (2 * d(p[i], p[i+3]) || 1);
  return (e(36) + e(42)) / 2;
}

/* ---------- camera ---------- */
const cam = {video:$('cam'), stream:null, running:false, loopOn:false, pauseUntil:0, cand:null, enroll:null};
function setStatus(msg, kind) { const c = $('camStatus'); if (c.textContent !== msg) c.textContent = msg; const cls = 'cam-status' + (kind ? ' ' + kind : ''); if (c.className !== cls) c.className = cls; }
function setStage(s) { const st = $('stage'); if (st.dataset.state !== s) st.dataset.state = s; }
function clearOverlay() { const o = $('ov'); o.getContext('2d').clearRect(0, 0, o.width, o.height); }
function confPct(d) { const thr = +C().thr || .55; return Math.round(d <= .25 ? 99 : Math.max(80, 99 - (d - .25) / Math.max(.01, thr - .25) * 19)); }
function drawBox(f, kind, label) {
  const o = $('ov'), v = cam.video; if (o.width !== v.videoWidth) { o.width = v.videoWidth; o.height = v.videoHeight; }
  const g = o.getContext('2d'); g.clearRect(0, 0, o.width, o.height);
  const x = f.box.x, y = f.box.y, w = f.box.width, h = f.box.height, c = Math.min(w, h) * .24, r = Math.min(w, h) * .08;
  g.strokeStyle = kind === 'ok' ? '#5fd283' : '#ffb340'; g.lineWidth = Math.max(4, o.width / 150); g.lineCap = 'round'; g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(x, y + c); g.lineTo(x, y + r); g.quadraticCurveTo(x, y, x + r, y); g.lineTo(x + c, y);
  g.moveTo(x + w - c, y); g.lineTo(x + w - r, y); g.quadraticCurveTo(x + w, y, x + w, y + r); g.lineTo(x + w, y + c);
  g.moveTo(x + w, y + h - c); g.lineTo(x + w, y + h - r); g.quadraticCurveTo(x + w, y + h, x + w - r, y + h); g.lineTo(x + w - c, y + h);
  g.moveTo(x + c, y + h); g.lineTo(x + r, y + h); g.quadraticCurveTo(x, y + h, x, y + h - r); g.lineTo(x, y + h - c);
  g.stroke();
  if (label) {
    const fs = Math.max(13, Math.round(o.width / 34)); g.font = '700 ' + fs + 'px Orbitron, Sora, sans-serif';
    const tw = g.measureText(label).width, pad = fs * .55, bh = fs + pad * 1.2, bx = -(x + w), by = Math.max(2, y - bh - fs * .5);
    g.save(); g.scale(-1, 1);
    g.fillStyle = kind === 'ok' ? 'rgba(4,40,20,.82)' : 'rgba(50,30,0,.82)'; g.fillRect(bx, by, tw + pad * 2, bh);
    g.fillStyle = kind === 'ok' ? '#5ff09a' : '#ffb340'; g.fillRect(bx, by, 3, bh);
    g.fillStyle = '#ffffff'; g.textBaseline = 'middle'; g.fillText(label, bx + pad, by + bh / 2 + 1);
    g.restore();
  }
}
let wake = null;
async function keepAwake(on) {
  try {
    if (on && 'wakeLock' in navigator && !wake && document.visibilityState === 'visible') { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null; }); }
    else if (!on && wake) { const w = wake; wake = null; await w.release(); }
  } catch (e) {}
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && cam.running) keepAwake(true); });
const STANDBY_AFTER = 45000;
const idleMsg = () => serverDown ? 'Cannot reach the server. Trying again…' : !anyFaces() ? 'No faces registered yet. Ask the admin.' : mode ? 'Look straight at the camera' : 'Tap your punch type first';
async function startCamera() {
  if (cam.stream || cam.starting) return;
  cam.starting = true;
  try { await startCameraInner(); } finally { cam.starting = false; }
}
async function startCameraInner() {
  if (cam.stream) return;
  if (REMOTE && DEVLOCK && !DEVOK && !cam.enroll) { showDevBlock(); return; }
  setStage('loading'); setStatus('Starting camera…'); $('camStart').disabled = true; setCheck('camera', 'wait', 'Starting'); setText($('phText'), 'Starting the camera…');
  const fail = (msg) => { setStage('off'); setStatus(msg, 'bad'); $('camStart').disabled = false; $('camStart').hidden = false; setCheck('camera', 'bad', 'Blocked'); setText($('phText'), 'Tap the button to turn on the camera'); };
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { fail('This browser or address does not allow the camera. Use https.'); return; }
  setCheck('engine', engine.ready ? 'ok' : 'wait', engine.ready ? 'Ready' : 'Loading');
  const eng = loadEngine();
  eng.then(() => setCheck('engine', 'ok', 'Ready'), () => setCheck('engine', 'bad', 'Not available'));
  try { cam.stream = await navigator.mediaDevices.getUserMedia({video:isLite() ? {facingMode:'user', width:{ideal:640}, height:{ideal:480}, frameRate:{ideal:15, max:20}} : {facingMode:'user', width:{ideal:640}, height:{ideal:480}, frameRate:{ideal:24, max:30}}, audio:false}); }
  catch (e) { fail('Camera blocked or not found. Allow camera access and try again.'); return; }
  if (cam.cancel) { cam.cancel = false; const keep = cam.resume; stopCamera(); cam.resume = keep; return; }
  cam.video.srcObject = cam.stream; try { await cam.video.play(); } catch (e) {}
  $('camPh').hidden = true; $('camStart').disabled = false; $('camStop').hidden = false; setCheck('camera', 'ok', 'On'); setPref('dartime-cam', '1'); showSoundChip();
  setStatus('Getting face recognition ready…');
  try { await eng; }
  catch (e) { setStatus('Face recognition could not load. Check the internet connection.', 'bad'); renderManual(); return; }
  if (cam.cancel || tab !== 'punch' && !cam.enroll) { cam.cancel = false; const keep = cam.resume || tab !== 'punch'; stopCamera(); cam.resume = keep; return; }
  cam.running = true; cam.lastFace = Date.now(); setStage('scan'); setStatus(idleMsg()); keepAwake(true);
  watchFrames(5000);
  loop();
}
function stopCamera() {
  cam.running = false; cam.cand = null; keepAwake(false);
  if (cam.stream) cam.stream.getTracks().forEach(t => t.stop());
  cam.stream = null; cam.video.srcObject = null; clearOverlay(); hideResult(true);
  $('camPh').hidden = false; $('camStart').hidden = false; $('camStop').hidden = true; $('confirmBtn').hidden = true; $('soundChip').hidden = true;
  setText($('phText'), 'Tap the button to turn on the camera'); setCheck('camera', 'off', 'Off'); cam.resume = false;
  setStage('off'); setStatus('Camera off');
}
/* ---------- live view: this tablet sends small camera frames to /live, only while an admin or supervisor is watching ---------- */
const liveTx = {t:0, watch:0, busy:0, seq:0, c:null};
const liveCam = () => !cam.stream ? 'off' : $('stage').dataset.state === 'standby' ? 'standby' : 'on';
function liveTick() {
  clearTimeout(liveTx.t);
  const st = liveCam(), v = cam.video, want = !!liveTx.watch && st !== 'off' && !document.hidden && !cam.enroll;
  liveTx.t = setTimeout(liveTick, want ? (isLite() ? 450 : 280) : 4000);
  if (!REMOTE || !devKey() || liveTx.busy >= (want ? 2 : 1)) return;
  liveTx.busy++;
  (async () => {
    let blob = null;
    if (want && v.readyState >= 2 && v.videoWidth) {
      const w = isLite() ? 360 : 480, h = Math.round(w * v.videoHeight / v.videoWidth) || 360;
      const c = liveTx.c || (liveTx.c = document.createElement('canvas')); if (c.width !== w) c.width = w; if (c.height !== h) c.height = h;
      c.getContext('2d').drawImage(v, 0, 0, w, h);
      blob = await new Promise(r => { try { c.toBlob(r, 'image/jpeg', isLite() ? .5 : .6); } catch (e) { r(null); } });
    }
    const r = await fetch('api/live/kiosk', {method:'POST', cache:'no-store', headers:{'X-Device-Key':devKey(), 'Content-Type':'image/jpeg', 'X-Live-Cam':st, 'X-Live-Mode':mode || '', 'X-Live-Seq':String(++liveTx.seq)}, body:blob || ''});
    const j = await r.json().catch(() => ({}));
    const w2 = r.ok ? +j.watch || 0 : 0;
    if (!!w2 !== !!liveTx.watch) { liveTx.watch = w2; $('liveChip').hidden = !w2; liveTick(); } else liveTx.watch = w2;
  })().catch(() => {}).finally(() => { liveTx.busy--; });
}
document.addEventListener('visibilitychange', () => { if (REMOTE && devKey()) liveTick(); });
async function loop() {
  if (cam.loopOn) return; cam.loopOn = true;
  while (cam.running) {
    const t0 = Date.now();
    if (cam.stream && cam.video.paused && !document.hidden) cam.video.play().catch(() => {});
    try { if (tab === 'punch' && !document.hidden && t0 >= cam.pauseUntil && engine.ready) await step(); }
    catch (e) { console.warn(e); setStatus('Recognition error: ' + (e.message || e), 'bad'); await sleep(1000); }
    const busy = Date.now() - t0, lite = isLite();
    if (busy > 30) { cam.detEma = cam.detEma ? cam.detEma * .8 + busy * .2 : busy; cam.slowN = cam.detEma > 260 ? (cam.slowN || 0) + 1 : 0; if (cam.slowN > 8) goLite(); }
    await sleep($('stage').dataset.state === 'standby' ? (lite ? 1000 : 650) : Math.max(lite ? 200 : 110, busy * (lite ? 1.2 : .8)));
  }
  cam.loopOn = false;
}
const area = f => f.box.width * f.box.height;
async function step() {
  const faces = await detectAll();
  if (!cam.running || Date.now() < cam.pauseUntil) return;
  $('confirmBtn').hidden = true;
  if (!faces.length) {
    cam.cand = null; clearOverlay(); if (cam.learn && Date.now() - cam.learn.at > 8000) { cam.learn = null; $('learnBtn').hidden = true; }
    if (!cam.enroll && Date.now() - cam.lastFace > STANDBY_AFTER) { if ($('stage').dataset.state !== 'standby') { setStage('standby'); setText($('roState'), 'Standby'); setStatus('Standby'); } return; }
    setStage('scan'); if (!cam.enroll) setStatus(idleMsg()); else setStatus(PROMPTS[Math.min(cam.enroll.samples.length, ENROLL_N - 1)]); return;
  }
  cam.lastFace = Date.now();
  if ($('stage').dataset.state === 'standby') { const st = $('stage'); setText($('roState'), 'Live'); st.classList.remove('waking'); void st.offsetWidth; st.classList.add('waking'); }
  faces.sort((a, b) => area(b) - area(a));
  const f = faces[0];
  if (faces.length > 1 && area(faces[1]) > 0.5 * area(f)) { cam.cand = null; drawBox(f, 'warn'); setStage('warn'); setStatus('One person at a time, please', 'warn'); return; }
  if (f.box.width < cam.video.videoWidth * 0.2) { cam.cand = null; drawBox(f, 'warn'); setStage('warn'); setStatus('Please come a little closer', 'warn'); return; }
  if (cam.enroll) return enrollStep(f);
  if (cam.blinkTest) return blinkTestStep(f);
  const m = matchFace(f.desc);
  if (!m) {
    cam.cand = null; drawBox(f, 'warn', anyFaces() ? 'UNKNOWN' : ''); setStage('warn');
    const near = isAdmin && anyFaces() ? closestFace(f.desc) : null;
    if (near) {
      /* admin at the kiosk: fix it on the spot with this camera's view of the face */
      const L = cam.learn && Date.now() - cam.learn.at < 4000 ? cam.learn : {descs:[]};
      L.descs = L.descs.concat([f.desc]).slice(-3); L.id = near.id; L.at = Date.now(); cam.learn = L;
      setStatus('Not recognized · closest: ' + DB.students[near.id].name + ' (' + near.d.toFixed(2) + ')', 'warn');
      const lb = $('learnBtn'); lb.hidden = false; lb.lastChild.textContent = 'Not recognized? Add this face';
    } else setStatus(anyFaces() ? 'Face not recognized. Ask the admin to register you.' : 'No faces registered yet. Ask the admin.', 'warn');
    return;
  }
  if (!$('learnBtn').hidden) $('learnBtn').hidden = true;
  const s = DB.students[m.id];
  if (cam.cand && cam.cand.id === m.id) cam.cand.hits++; else cam.cand = {id:m.id, hits:1, open:false, blinked:false};
  if (C().blink) {
    /* a blink is the eyes closing to well under their own open size, then opening again; a photo never does that */
    const c = cam.cand, e = ear(f.pts);
    c.emax = Math.max((c.emax || 0) * 0.97, e);
    if (c.emax > 0.15) { if (e > c.emax * 0.86) { c.open = true; if (c.closed) c.blinked = true; } if (c.open && e < c.emax * 0.7) c.closed = true; }
    if (!c.since) c.since = Date.now();
  }
  drawBox(f, 'ok', s.name.toUpperCase() + '  ' + confPct(m.d) + '%'); setStage('match');
  const ready = cam.cand.hits >= 3 && (!C().blink || cam.cand.blinked);
  if (!ready) { setStatus(s.name + (C().blink && cam.cand.hits >= 3 ? (Date.now() - (cam.cand.since || Date.now()) > 6000 ? ' · close your eyes for a second, then open' : ' · blink once, slowly') : ' · hold still…'), 'ok'); return; }
  cam.lastDesc = f.desc;
  if (!mode) {
    if (cam.recent && cam.recent.id === m.id && Date.now() - cam.recent.at < 90000) { setStatus(s.name + ' · recorded', 'ok'); return; }
    setStatus(s.name.split(' ')[0] + ', tap your punch type', 'warn'); nudgeModes();
    if (!cam.cand.asked) { cam.cand.asked = true; speak('Hi ' + s.name.split(' ')[0] + '. Please tap your punch type.'); }
    return;
  }
  if (C().auto) { cam.cand = null; await punchFor(m.id, false, f.desc); }
  else if (REMOTE) { setStatus(s.name, 'ok'); showConfirm(s.id, 'Punch ' + SLOTS[mode][0] + ' for ' + s.name); }
  else { const pk = pickSlot(s.days[keyOf(nowPH())]), nx = pk.slot; setStatus(s.name, 'ok'); if (nx) showConfirm(s.id, 'Punch ' + SLOTS[nx][0] + ' for ' + s.name); else setStatus(s.name + ' · ' + pk.err, 'warn'); }
}
function learnFace() {
  const L = cam.learn; if (!isAdmin || !L || !L.descs.length) return;
  const opts = students().map(s => '<option value="' + s.id + '"' + (s.id === L.id ? ' selected' : '') + '>' + esc(s.name) + '</option>').join('');
  openModal('<h2>Add this face?</h2><p class="lead">The camera is not sure who this is. Pick the right student and this camera\'s view of their face is added, so they are recognized from now on.</p><div class="field"><label for="lfSel">Student</label><select id="lfSel">' + opts + '</select></div><div class="row"><button class="btn btn-primary" id="lfYes" type="button">' + icon('i-check') + 'Add face</button><button class="btn btn-quiet" id="lfNo" type="button">Cancel</button></div>');
  $('lfNo').onclick = closeModal;
  $('lfYes').onclick = async () => {
    const s = DB.students[$('lfSel').value]; if (!s) return;
    closeModal(); cam.learn = null; $('learnBtn').hidden = true; cam.cand = null;
    if (!await saveFaces(s.id, L.descs, '')) return;
    toast('Face added for ' + s.name + '. Look at the camera again.', 'ok'); setStatus('Face added. Look at the camera again.', 'ok');
  };
}
/* admin: check on this camera that a real blink is seen, before relying on the blink check */
function blinkTestStep(f) {
  const t = cam.blinkTest, e = ear(f.pts);
  t.emax = Math.max((t.emax || 0) * 0.97, e);
  if (t.emax > 0.15) { if (e > t.emax * 0.86) { t.open = true; if (t.closed) t.blinked = true; } if (t.open && e < t.emax * 0.7) t.closed = true; }
  drawBox(f, t.blinked ? 'ok' : 'warn', 'EYES ' + Math.round(Math.min(1, e / (t.emax || 1)) * 100) + '%'); setStage(t.blinked ? 'match' : 'warn');
  if (t.blinked) { cam.blinkTest = null; cam.pauseUntil = Date.now() + 5000; chime(true, 'in'); setStatus('Blink seen. The blink check works on this camera.', 'ok'); toast('Blink seen. You can keep the blink check on.', 'ok'); return; }
  if (Date.now() - t.start > 20000) { cam.blinkTest = null; cam.pauseUntil = Date.now() + 5000; chime(false); setStatus('No blink seen. Leave the blink check off on this camera.', 'warn'); toast('No blink seen in 20 seconds. Leave the blink check off.', 'bad'); return; }
  setStatus('Blink test: look at the camera and blink slowly', 'warn');
}
function startBlinkTest() { cam.blinkTest = {start: Date.now()}; setTab('punch'); if (!cam.stream) startCamera(); toast('Look at the camera and blink slowly', 'info'); }
function showConfirm(id, label) { const b = $('confirmBtn'); b.dataset.sid = id; b.innerHTML = icon('i-check') + '<span></span>'; b.lastChild.textContent = label; b.hidden = false; }

/* ---------- punching ---------- */
let ac, resultTimer;
function audio() { try { ac = ac || new (window.AudioContext || window.webkitAudioContext)(); if (ac.state === 'suspended') ac.resume(); return ac; } catch (e) { return null; } }
function beep(freq) { const a = audio(); if (!a) return; try { const o = a.createOscillator(), g = a.createGain(), t = a.currentTime; o.frequency.value = freq; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.08, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.14); o.connect(g); g.connect(a.destination); o.start(t); o.stop(t + 0.15); } catch (e) {} }
/* a soft two-note chime for success, a low double tone for a problem */
function chime(ok, slot) {
  const a = audio(); if (!a) return;
  try {
    const t = a.currentTime, notes = ok ? (slot === 'in' ? [659, 988] : slot === 'out' ? [784, 523] : [660, 880]) : [233, 196];
    notes.forEach((f, i) => { const o = a.createOscillator(), g = a.createGain(), s = t + i * 0.13; o.type = ok ? 'sine' : 'triangle'; o.frequency.value = f; g.gain.setValueAtTime(0.0001, s); g.gain.exponentialRampToValueAtTime(ok ? 0.13 : 0.1, s + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, s + 0.28); o.connect(g); g.connect(a.destination); o.start(s); o.stop(s + 0.3); });
  } catch (e) {}
}
function avatarFrom(src, box) {
  try {
    const w = src.videoWidth || src.naturalWidth || src.width, h = src.videoHeight || src.naturalHeight || src.height;
    const pw = box.width * 0.35, ph = box.height * 0.35;
    const sx = Math.max(0, box.x - pw), sy = Math.max(0, box.y - ph), sw = Math.min(w - sx, box.width + pw * 2), sh = Math.min(h - sy, box.height + ph * 2), side = Math.max(sw, sh);
    const c = document.createElement('canvas'); c.width = 96; c.height = 96; const g = c.getContext('2d');
    g.fillStyle = '#222'; g.fillRect(0, 0, 96, 96); g.drawImage(src, sx, sy, sw, sh, (96 - 96 * sw / side) / 2, (96 - 96 * sh / side) / 2, 96 * sw / side, 96 * sh / side);
    return c.toDataURL('image/jpeg', 0.7);
  } catch (e) { return ''; }
}
function snap() {
  const v = cam.video; if (!cam.stream || v.readyState < 2 || !v.videoWidth) return '';
  const c = document.createElement('canvas'); c.width = 200; c.height = Math.round(200 * v.videoHeight / v.videoWidth) || 150;
  c.getContext('2d').drawImage(v, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', 0.6);
}
const CHEER = {in:'Welcome! Have a productive day.', lo:'Enjoy your lunch!', li:'Welcome back! Let’s continue.', out:'Great work today. Ingat pauwi!'};
const TAG = {ok:'Verified', warn:'Not recorded', info:'Already recorded'};
const hm = min => Math.floor(min / 60) + 'h ' + pad(Math.round(min % 60)) + 'm';
/* info is {slot, label, time} for a punch, or {err} for a problem; extra has the photo and hours */
function showResult(name, info, kind, extra) {
  extra = extra || {};
  const r = $('result'), secs = Math.max(1, +C().pause || 5), k = kind === 'warn' ? 'warn' : kind === 'info' ? 'info' : 'ok';
  const tick = k === 'ok' ? '<path class="draw" d="M5 12.5l4.5 4.5L19 7.5"/>' : k === 'info' ? '<path class="draw" d="M12 11v6"/><path d="M12 7.5h.01"/>' : '<path class="draw" d="M12 6.5v7"/><path d="M12 17.5h.01"/>';
  const photo = extra.avatar ? '<img src="' + esc(extra.avatar) + '" alt="">' : '<span class="ini">' + esc(initials(name)) + '</span>';
  const body = k === 'ok' ? '<div class="id-slot"><span class="badge">' + icon('i-' + info.slot) + esc(info.label) + '</span><b>' + esc(info.time) + '</b></div><div class="id-msg">' + CHEER[info.slot] + '</div>'
    : '<div class="id-msg">' + esc(info.err) + '</div>';
  const body2 = extra.offline ? body.replace(/<div class="id-msg">[\s\S]*<\/div>$/, '<div class="id-msg">No internet right now. Saved on this tablet, it will be sent by itself.</div>') : body;
  const pct = extra.req ? Math.min(100, extra.totalMin / (extra.req * 60) * 100) : 0;
  const stats = extra.totalMin != null && name ? '<div class="id-stats"><div><span>Today</span><b>' + hm(extra.todayMin || 0) + '</b></div><div><span>OJT progress</span><b>' + Math.floor(extra.totalMin / 60) + 'h<small>of ' + extra.req + 'h · ' + Math.floor(pct) + '%</small></b><div class="id-bar"><i style="--p:' + pct.toFixed(1) + '%"></i></div></div></div>' : '';
  r.className = 'result';
  r.innerHTML = '<div class="idcard ' + k + '"><div class="id-photo">' + photo + '<span class="tick"><svg viewBox="0 0 24 24">' + tick + '</svg></span></div><div class="id-main"><span class="id-tag">' + (extra.offline ? 'Saved offline' : TAG[k]) + '</span><div class="id-name">' + esc(name || '') + '</div>' + body2 + '</div>' + stats + '<div class="res-bar"><i style="--t:' + secs + 's"></i></div><span class="sr-only">Tap to continue</span></div>';
  r.hidden = false; clearOverlay(); setStage(k === 'warn' ? 'warn' : 'match'); fx.result(k);
  clearTimeout(resultTimer); resultTimer = setTimeout(() => hideResult(), secs * 1000);
}
/* ---------- voice and sound (browsers allow sound only after the first tap) ---------- */
let soundOk = false;
const voiceOn = () => getPref('dartime-voice', 'on') === 'on';
function showSoundChip() { $('soundChip').hidden = soundOk || !cam.stream; }
function unlockSound() {
  if (soundOk) return; soundOk = true; audio();
  try { if (window.speechSynthesis) { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); } } catch (e) {}
  showSoundChip();
}
function speak(text) {
  if (!soundOk || !voiceOn() || !window.speechSynthesis || !text) return;
  try {
    speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text); u.rate = 1.02; u.pitch = 1; u.volume = .95;
    const v = speechSynthesis.getVoices().find(x => /^en(-|_)(PH|US|GB)/i.test(x.lang)) || speechSynthesis.getVoices().find(x => /^en/i.test(x.lang)); if (v) u.voice = v;
    speechSynthesis.speak(u);
  } catch (e) {}
}
const SAY = {in:'Good %h, %n. Time in recorded.', lo:'Lunch out, %n. Enjoy your lunch.', li:'Welcome back, %n.', out:'Time out, %n. Great work today.'};
function sayPunch(name, slot) { const h = nowPH().getHours(); speak(SAY[slot].replace('%n', String(name || '').split(' ')[0]).replace('%h', h < 12 ? 'morning' : h < 18 ? 'afternoon' : 'evening')); }
function hideResult(quiet) {
  clearTimeout(resultTimer); const r = $('result'); if (r.hidden) return;
  r.hidden = true; if (!quiet && cam.running) { cam.lastFace = Date.now(); setStage('scan'); setStatus(idleMsg()); }
}
$('result').addEventListener('click', () => { hideResult(); cam.pauseUntil = Date.now() + 400; });
async function refreshLock() {
  if (!REMOTE) return;
  try {
    const r = await fetch('api/ping', {headers: devKey() ? {'X-Device-Key': devKey()} : {}}); const j = await r.json();
    DEVLOCK = !!j.lock; DEVOK = !DEVLOCK || !!j.registered; if (typeof j.kiosks === 'number') KIOSKS = j.kiosks; VENDOR = !!j.vendor; showDevBlock(); setCheck('server', 'ok', 'Online');
    if (j.build && BUILD && j.build !== BUILD) updateReady = true;
  } catch (e) { setCheck('server', 'bad', 'Offline'); }
}
function safeToUpdate() {
  const a = document.activeElement, typing = a && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName);
  return updateReady && !typing && $('modal').hidden && !syncT && !syncing && !cam.enroll && $('result').hidden && (!cam.running || Date.now() - cam.lastFace > 15000);
}
function renderLockCheck() {
  if (!REMOTE) setCheck('lock', 'off', 'Not used');
  else if (!DEVLOCK) setCheck('lock', 'off', 'Off');
  else if (DEVOK) setCheck('lock', 'ok', 'This device');
  else setCheck('lock', 'bad', 'Locked');
  const q = $('lockHereQuick'); if (q) q.hidden = !(isAdmin && REMOTE && !DEVLOCK);
}
function deviceName() {
  const u = navigator.userAgent || '';
  if (/iPad|Macintosh/.test(u) && navigator.maxTouchPoints > 1) return 'iPad';
  if (/Android/.test(u)) return /Mobile/.test(u) ? 'Android phone' : 'Android tablet';
  if (/iPhone/.test(u)) return 'iPhone';
  if (/Windows/.test(u)) return 'Windows computer';
  if (/Mac/.test(u)) return 'Mac';
  return 'This device';
}
async function lockHere() {
  if (!REMOTE) return;
  if (!isAdmin && !await askLogin()) return;
  const name = deviceName();
  openModal('<h2>Use this device for punching?</h2><p class="lead">This ' + esc(name) + ' becomes a registered punching device. Every other phone or computer stays locked, and the server refuses its punches. Do this on the office tablet.</p><div class="row"><button class="btn btn-primary" type="button" id="lhYes">' + icon('i-lock') + 'Lock to this device</button><button class="btn btn-quiet" type="button" id="lhNo">Cancel</button></div>');
  $('lhNo').onclick = closeModal;
  $('lhYes').onclick = async () => {
    $('lhYes').disabled = true;
    const d = await api('admin/devices');
    if (!d.ok) { closeModal(); toast(d.j.err, 'bad'); return; }
    if (!d.j.thisOk) {
      const r = await api('admin/device', {json:{name}});
      if (!r.ok) { closeModal(); toast(r.j.err || 'Could not register this device', 'bad'); return; }
      try { localStorage.setItem(DKEY, r.j.key); } catch (e) { closeModal(); toast('This browser blocked saving the device key', 'bad'); return; }
    }
    const l = await api('admin/devlock', {json:{on:true}});
    closeModal();
    if (!l.ok) { toast(l.j.err || 'Could not turn on the lock', 'bad'); return; }
    DEVLOCK = true; DEVOK = true; await loadDevices(); renderLockCheck(); showDevBlock(); toast('This ' + name + ' can punch now', 'ok');
    if (tab === 'punch') autoStartCamera(true);
  };
}
function showDevBlock() {
  /* an admin may still use the camera here to register faces; punching stays locked */
  const b = $('devBlock'), on = REMOTE && DEVLOCK && !DEVOK && !cam.enroll, was = b && !b.hidden;
  if (b) b.hidden = !on;
  $('devBlockNote').hidden = !(on && KIOSKS === 0);
  $('lockHereCard').hidden = !(on && (isAdmin || KIOSKS === 0));
  $('camStart').disabled = on; renderLockCheck();
  if (on) { if (cam.stream) stopCamera(); setCheck('camera', 'bad', 'Locked'); setText($('phText'), 'The camera is off on this device.'); setStatus(innerWidth < 520 ? 'Locked: not registered' : 'Locked: this device is not registered', 'warn'); }
  else if (was) { if (!cam.stream) { setCheck('camera', 'off', 'Off'); setText($('phText'), 'Tap the button to turn on the camera'); setStatus('Camera off'); } if (!isAdmin) loadKiosk(); }
}
const localExtra = s => { const tk = keyOf(nowPH()); return {avatar:s.avatar, todayMin:calc(s.days[tk] || {}, nowMin()).total, totalMin:totals(s).t, req:reqOf(s)}; };
const QKEY = 'dartime-queue';
const qGet = () => { try { const a = JSON.parse(localStorage.getItem(QKEY) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } };
const qSet = a => { try { localStorage.setItem(QKEY, JSON.stringify(a)); } catch (e) {} renderQueue(); };
function renderQueue() {
  const n = qGet().length, c = $('qChip'); if (!c) return;
  c.hidden = !n; if (n) c.lastChild.textContent = n + (n === 1 ? ' punch' : ' punches') + ' saved offline · sending when the internet is back';
}
function queuePunch(s, desc) {
  const q = qGet();
  if (q.some(x => x.sid === s.id && x.mode === mode && Date.now() - x.at < 12 * 3600e3)) { showResult(s.name, {err:SLOTS[mode][0] + ' is already saved on this tablet. It will be sent when the internet is back.'}, 'info'); return false; }
  if (q.length >= 300) { showResult(s.name, {err:'No internet, and this tablet is full of saved punches. Ask the admin.'}, 'warn'); chime(false); return false; }
  const n = nowPH(), hm = String(n.getHours()).padStart(2, '0') + ':' + String(n.getMinutes()).padStart(2, '0');
  q.push({qid: Date.now().toString(36) + Math.random().toString(36).slice(2, 8), sid:s.id, name:s.name, mode, at:Date.now(), desc:Array.from(desc || [], x => +(+x).toFixed(4))}); qSet(q);
  chime(true, mode); showResult(s.name, {slot:mode, label:SLOTS[mode][0], time:f12(hm)}, 'ok', {offline:true}); sayPunch(s.name, mode);
  setStatus(s.name + ' · saved offline', 'ok'); return true;
}
let flushing = false;
async function flushQueue() {
  if (flushing || !REMOTE) return; let q = qGet(); if (!q.length) { renderQueue(); return; }
  flushing = true; const bad = []; let sent = 0;
  for (const it of q.slice()) {
    const r = await api('punch', {json:{desc:it.desc, mode:it.mode, at:it.at, sentAt:Date.now(), qid:it.qid}});
    if (r.status === 0 || r.status >= 500) break; /* still offline: keep the rest */
    qSet(qGet().filter(x => x.qid !== it.qid));
    if (r.j.ok) sent++; else bad.push(it.name + ' (' + SLOTS[it.mode][0] + '): ' + (r.j.err || 'not recorded'));
  }
  flushing = false; renderQueue();
  if (sent) { toast(sent + (sent === 1 ? ' saved punch' : ' saved punches') + ' sent to the server', 'ok'); if (isAdmin) setTimeout(pullAdmin, 600); }
  if (bad.length) toast('Not recorded: ' + bad.slice(0, 3).join('; ') + (bad.length > 3 ? ' and ' + (bad.length - 3) + ' more' : ''), 'bad');
}
async function punchFor(id, manual, desc) {
  const s = DB.students[id]; if (!s) return;
  if (REMOTE) {
    if (qGet().length && !serverDown) await flushQueue();
    cam.pauseUntil = Date.now() + (+C().pause || 5) * 1000;
    const photo = C().photos ? snap() : ''; let r;
    setStatus('Saving…', 'ok');
    r = await api('punch', {json:{desc:Array.from(desc || cam.lastDesc || [], x => +x.toFixed(4)), mode, photo}});
    const j = r.j || {};
    if (r.status === 0 || r.status >= 502) { queuePunch(s, desc || cam.lastDesc); cam.recent = {id, at:Date.now()}; setMode(''); return; }
    if (j.stats) { kStats = j.stats; kStatsAt = Date.now(); renderStats(); }
    if (isAdmin) setTimeout(pullAdmin, 900);
    if (j.ok) { chime(true, j.slot); showResult(j.name, {slot:j.slot, label:j.label, time:j.time}, 'ok', j); sayPunch(j.name, j.slot); setStatus(j.name + ' · ' + j.label + ' ' + j.time, 'ok'); }
    else if (j.soft) { showResult(j.name || s.name, {err:j.err}, 'info', j); setStatus((j.name || s.name) + ' · already recorded', 'ok'); }
    else { chime(false); showResult(j.name || s.name, {err:j.err || 'Could not record'}, 'warn', j.name ? j : null); }
    cam.recent = {id, at:Date.now()}; setMode(''); return;
  }
  const k = keyOf(nowPH()), d = s.days[k] || (s.days[k] = {in:'', lo:'', li:'', out:'', note:''});
  const hold = (+C().pause || 5) * 1000; cam.pauseUntil = Date.now() + hold;
  const gap = (+C().gap || 0) * 1000;
  if (d.ts && Date.now() - d.ts < gap) { showResult(s.name, {err:'Already punched at ' + f12([...FIELDS].reverse().map(f => d[f]).find(Boolean)) + '. Wait a moment.'}, 'warn'); chime(false); if (!FIELDS.some(f => d[f])) delete s.days[k]; return; }
  const pk = pickSlot(d);
  if (!pk.slot) { showResult(s.name, {err:pk.err}, pk.soft ? 'info' : 'warn', localExtra(s)); if (!pk.soft) chime(false); if (!FIELDS.some(f => d[f])) delete s.days[k]; if (mode) setMode(''); return; }
  const slot = pk.slot;
  if (DB.sample && id !== 'sample') { delete DB.students.sample; DB.sample = false; }
  const t = nowHM(); d[slot] = t; d.ts = Date.now(); save();
  const photo = C().photos ? snap() : ''; if (photo) putPhoto(pkey(id, k, slot), photo);
  chime(true, slot);
  showResult(s.name, {slot, label:SLOTS[slot][0], time:f12(t)}, 'ok', localExtra(s)); sayPunch(s.name, slot); cam.recent = {id, at:Date.now()}; setMode('');
  setStatus(s.name + ' · ' + SLOTS[slot][0] + ' ' + f12(t), 'ok');
  cam.cand = null; renderDerived(); renderSelects();
}

/* ---------- enrolling ---------- */
const PROMPTS = ['Look straight at the camera', 'Turn your head slightly left', 'Turn your head slightly right', 'Tilt your chin up a little', 'Look straight again'];
const ENROLL_N = 5;
function renderEnrollBar() {
  const e = cam.enroll, bar = $('enrollBar');
  if (!e) { bar.hidden = true; return; }
  const s = DB.students[e.id];
  bar.hidden = false;
  bar.innerHTML = '<div class="eh"><b>Registering ' + esc(s ? s.name : '') + '</b><button class="btn btn-quiet" type="button" id="enrollCancel">' + icon('i-x') + 'Cancel</button></div><div class="dots" role="progressbar" aria-label="Face samples" aria-valuemin="0" aria-valuemax="' + ENROLL_N + '" aria-valuenow="' + e.samples.length + '">' + Array.from({length:ENROLL_N}, (_, i) => '<i class="' + (i < e.samples.length ? 'on' : '') + '"></i>').join('') + '</div><div class="prompt" aria-live="polite">' + (e.samples.length < ENROLL_N ? PROMPTS[e.samples.length] : 'Saving…') + '</div>';
  $('enrollCancel').onclick = () => { cam.enroll = null; renderEnrollBar(); setStatus('Registration cancelled'); showDevBlock(); };
}
async function startEnroll(id, append) {
  if (!isAdmin) return;
  cam.enroll = {id, samples:[], last:0, append:!!append};
  setTab('punch'); renderEnrollBar(); showDevBlock();
  $('stage').scrollIntoView({behavior:REDUCE ? 'auto' : 'smooth', block:'center'});
  if (!cam.stream) await startCamera();
  else if (!engine.ready) setStatus('Face recognition is not available, so registering is not possible.', 'bad');
}
function enrollStep(f) {
  const e = cam.enroll, now = Date.now();
  drawBox(f, 'ok', 'SAMPLE ' + Math.min(e.samples.length + 1, ENROLL_N) + '/' + ENROLL_N); setStage('match');
  if (f.score < 0.6) { setStatus('Face the camera', 'warn'); return; }
  setStatus(PROMPTS[Math.min(e.samples.length, ENROLL_N - 1)], 'ok');
  if (now - e.last < 800) return;
  e.last = now; e.samples.push(f.desc.map(x => +x.toFixed(4))); if (!e.avatar) e.avatar = avatarFrom(cam.video, f.box); renderEnrollBar(); beep(700);
  if (e.samples.length >= ENROLL_N) finishEnroll();
}
/* before saving: drop photos that do not match the others, and see if they look like someone already registered */
const DUP = 0.4;
function faceCheck(sid, samples) {
  let keep = samples.slice();
  if (samples.length >= 3) {
    keep = samples.filter((x, i) => { const ds = samples.filter((_, j) => j !== i).map(y => dist(x, y)).sort((p, q) => p - q); const k = Math.min(2, ds.length); return ds.slice(0, k).reduce((t, v) => t + v, 0) / k < 0.55; });
    if (!keep.length) keep = samples.slice();
  }
  const med = list => { const a2 = list.slice().sort((p, q) => p - q); return a2[Math.floor(a2.length / 2)]; };
  let other = null;
  for (const o of students()) { if (o.id === sid || !o.faces.length) continue; const m = med(keep.map(x => faceScore(x, o.faces))); if (m < DUP && (!other || m < other.d)) other = {name:o.name, d:m}; }
  const s = DB.students[sid]; const mismatch = !!(s && s.faces.length >= 2 && med(keep.map(x => faceScore(x, s.faces))) > 0.6);
  return {keep, dropped:samples.length - keep.length, other, mismatch};
}
function saveFaces(id, samples, avatar) {
  return new Promise(done => {
    const s = DB.students[id]; if (!s || !samples.length) return done(false);
    const chk = faceCheck(id, samples);
    const commit = replace => {
      if (replace) s.faces = [];
      s.faces = s.faces.concat(chk.keep.map(d => Array.from(d, x => Math.round(x * 1e4) / 1e4))).slice(-12); s.consent = true; if (avatar && !s.avatar) s.avatar = avatar;
      if (DB.sample) { delete DB.students.sample; DB.sample = false; }
      selId = s.id; save(); renderAll();
      if (chk.dropped) toast(chk.dropped + (chk.dropped === 1 ? ' photo was' : ' photos were') + ' skipped: not the same face as the others', 'info');
      done(true);
    };
    if (!chk.other && !chk.mismatch) return commit(false);
    openModal('<h2>Is this really ' + esc(s.name) + '?</h2><p class="lead">' + (chk.other ? 'This face looks a lot like <b>' + esc(chk.other.name) + '</b>, who is already registered.' : 'This face does not look like the face already registered for <b>' + esc(s.name) + '</b>.') + '</p><p class="muted">Check that you picked the right student and the right photos. Saving the wrong face makes the camera mix people up.</p>' +
      '<div class="row"><button class="btn btn-primary" id="fcYes" type="button">' + icon('i-check') + 'Yes, it is ' + esc(s.name.split(' ')[0]) + '</button>' + (chk.mismatch ? '<button class="btn btn-quiet" id="fcRep" type="button">' + icon('i-reset') + 'Replace the old face</button>' : '') + '<button class="btn btn-quiet" id="fcNo" type="button">Cancel</button></div>');
    $('fcNo').onclick = () => { closeModal(); done(false); };
    $('fcYes').onclick = () => { closeModal(); commit(false); };
    if ($('fcRep')) $('fcRep').onclick = () => { closeModal(); commit(true); };
  });
}
async function finishEnroll() {
  const e = cam.enroll, s = DB.students[e.id]; cam.enroll = null; cam.pauseUntil = Date.now() + 3000;
  if (!s) { renderEnrollBar(); return; }
  renderEnrollBar(); const ok = await saveFaces(s.id, e.samples, e.avatar);
  if (!ok) { setStatus('Face not saved', 'warn'); if (REMOTE && DEVLOCK && !DEVOK) setTimeout(showDevBlock, 2500); return; }
  chime(true, 'in'); setStatus(s.name + ' registered', 'ok'); toast(s.name + ' registered. They can punch now.'); setTab('students');
}
async function shrinkImg(file, url) {
  let src, w, h;
  try { src = await createImageBitmap(file, {imageOrientation:'from-image'}); w = src.width; h = src.height; }
  catch (e) { src = await loadImg(url); w = src.naturalWidth; h = src.naturalHeight; }
  if (!w || !h) throw new Error('empty image');
  const k = Math.min(1, 800 / Math.max(w, h)), c = document.createElement('canvas');
  c.width = Math.round(w * k); c.height = Math.round(h * k);
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  if (src.close) src.close();
  return c;
}
const loadImg = url => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('bad image')); i.src = url; });
async function facesFromFiles(files, onProg) {
  await loadEngine();
  const out = [], errs = []; let avatar = '';
  for (let i = 0; i < files.length; i++) {
    const f = files[i]; if (onProg) onProg(i + 1, files.length);
    const url = URL.createObjectURL(f);
    let stage = 'read';
    try {
      const img = await shrinkImg(f, url);
      stage = 'detect';
      /* close-up selfies are often missed at one size, so try a few before giving up */
      let rs = [];
      for (const size of [416, 320, 512, 224]) { rs = await faceapi.detectAllFaces(img, new faceapi.TinyFaceDetectorOptions({inputSize:size, scoreThreshold:0.5})).withFaceLandmarks().withFaceDescriptors(); if (rs.length) break; }
      if (!rs.length) { errs.push(f.name + ': no face found'); continue; }
      const ar = r => r.detection.box.width * r.detection.box.height;
      rs.sort((a, b) => ar(b) - ar(a));
      if (rs.length > 1 && ar(rs[1]) > 0.5 * ar(rs[0])) { errs.push(f.name + ': more than one face'); continue; }
      out.push(Array.from(rs[0].descriptor, x => +x.toFixed(4)));
      if (!avatar) avatar = avatarFrom(img, rs[0].detection.box);
    } catch (e) { errs.push(f.name + (stage === 'read' ? ': could not open the photo (' + (e && e.message || 'unknown') + ')' : ': face detection failed (' + (e && e.message || 'unknown') + ')')); }
    finally { URL.revokeObjectURL(url); }
  }
  return {faces:out, errs, avatar};
}
async function uploadFaces(id, files, msgEl) {
  const s = DB.students[id]; if (!s || !files.length) return false;
  const say = t => { if (msgEl) msgEl.textContent = t; };
  say('Getting face recognition ready…');
  let r;
  try { r = await facesFromFiles(Array.from(files), (i, n) => say('Reading photo ' + i + ' of ' + n + '…')); }
  catch (e) { say('Face recognition could not load. Check the internet connection.'); return false; }
  if (!r.faces.length) { say('No usable face found. ' + r.errs.join('; ')); return false; }
  if (!await saveFaces(id, r.faces, r.avatar)) { say('Face not saved.'); return false; }
  say(r.faces.length + ' face sample' + (r.faces.length > 1 ? 's' : '') + ' saved for ' + s.name + (r.errs.length ? '. Skipped: ' + r.errs.join('; ') : '') + (r.faces.length < 3 ? '. Adding a few more photos makes recognition more reliable.' : '.'));
  return true;
}

/* ---------- manual punch ---------- */
/* admin: type a time for anyone (yourself included); typed times are marked with ✎ in the log */
const MAN_KEY = 'dartime-man-sid';
let manType = '';
const hmNow = () => { const n = nowPH(); return String(n.getHours()).padStart(2, '0') + ':' + String(n.getMinutes()).padStart(2, '0'); };
function renderManual() {
  const c = $('manualCard'); c.hidden = !canEdit() || !students().length; if (c.hidden) return;
  const sel = $('manSel'), today = keyOf(nowPH());
  if (!sel.dataset.init || !DB.students[sel.value]) { let v = ''; try { v = localStorage.getItem(MAN_KEY) || ''; } catch (e) {} if (DB.students[v]) { sel.value = v; sel.dataset.init = '1'; } else if (DB.students[sel.value]) sel.dataset.init = '1'; }
  if (!$('manDate').value || $('manDate').value > today) $('manDate').value = today;
  $('manDate').max = today;
  if (!$('manTime').value && !$('manTime').dataset.cleared && $('manDate').value === today) $('manTime').value = hmNow();
  const s = DB.students[sel.value], d = (s && s.days[$('manDate').value]) || {};
  if (!manType) manType = FIELDS.find(f => !d[f]) || 'out';
  document.querySelectorAll('#manType button').forEach(b => { const on = b.dataset.m === manType; b.setAttribute('aria-checked', on ? 'true' : 'false'); b.tabIndex = on ? 0 : -1; });
  $('manCur').innerHTML = s ? '<span class="mc-h">' + ($('manDate').value === today ? 'Today' : esc(fdate(new Date($('manDate').value + 'T00:00:00')))) + '</span> ' + FIELDS.map(f => '<span class="mc' + (f === manType ? ' on' : '') + '">' + SLOTS[f][0] + ' <b>' + (d[f] ? f12(d[f]) + (d.man && d.man[f] ? ' ✎' : '') : '–') + '</b></span>').join('') : '';
  const t = $('manTime').value, lbl = $('manBtn').lastChild;
  lbl.textContent = 'Save ' + SLOTS[manType][0] + (t ? ' ' + f12(t) : '') + (s ? ' for ' + s.name.split(' ')[0] : '');
}
function saveManual(force) {
  const s = DB.students[$('manSel').value], k = $('manDate').value, t = $('manTime').value, f = manType, today = keyOf(nowPH());
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(k) || !/^\d{2}:\d{2}$/.test(t) || !FIELDS.includes(f)) { toast('Pick a student, date, punch type and time', 'bad'); return; }
  if (k > today || (k === today && t > hmNow())) { toast('That time has not happened yet', 'bad'); return; }
  if (apprOf(s, k.slice(0, 7))) { toast('That month is approved by the supervisor, so it cannot be changed.', 'bad'); return; }
  const d = s.days[k] || {}, i = FIELDS.indexOf(f), warn = [];
  if (d[f] && d[f] !== t) warn.push(SLOTS[f][0] + ' is already ' + f12(d[f]) + '. It will be replaced.');
  const before = FIELDS.slice(0, i).filter(x => d[x]).pop(), after = FIELDS.slice(i + 1).find(x => d[x]);
  if (before && t < d[before]) warn.push('It is earlier than ' + SLOTS[before][0] + ' (' + f12(d[before]) + ').');
  if (after && t > d[after]) warn.push('It is later than ' + SLOTS[after][0] + ' (' + f12(d[after]) + ').');
  if (warn.length && !force) {
    openModal('<h2>Save anyway?</h2><p class="lead"><b>' + esc(s.name) + '</b> · ' + SLOTS[f][0] + ' ' + f12(t) + '</p><ul class="warnlist">' + warn.map(w => '<li>' + esc(w) + '</li>').join('') + '</ul><div class="row"><button class="btn btn-primary" id="mnYes" type="button">' + icon('i-check') + 'Save</button><button class="btn btn-quiet" id="mnNo" type="button">Cancel</button></div>');
    $('mnNo').onclick = closeModal; $('mnYes').onclick = () => { closeModal(); saveManual(true); };
    return;
  }
  d[f] = t; d.man = Object.assign({}, d.man || {}, {[f]:1}); if (d.note === undefined) d.note = ''; s.days[k] = d;
  try { localStorage.setItem(MAN_KEY, s.id); } catch (e) {}
  save(); renderBoard(); renderDerived();
  toast(SLOTS[f][0] + ' ' + f12(t) + ' saved for ' + s.name, 'ok'); chime(true, f);
  manType = FIELDS.find(x => !d[x]) || f; renderManual();
}

/* ---------- exports ---------- */
const fileBase = s => 'DTR-' + (s.name || 'student').replace(/[^\w]+/g, '_') + '-' + view.y + '-' + pad(view.m+1);
function monthAOA(s) {
  const P = C(), rows = dtrRows(s);
  const out = [['CIVIL SERVICE FORM No. 48'], ['DAILY TIME RECORD'], [s.name], ['For the month of ' + monthLabel()], ['Official hours for regular days: ' + P.oh], [],
    ['Day','AM Arrival','AM Departure','PM Arrival','PM Departure','Hours worked','Undertime (h)','Undertime (min)','Remarks']];
  let total = 0;
  rows.forEach(r => { total += r.total; if (r.kind === 'time') out.push([r.n].concat(r.t, [r.total ? +(r.total/60).toFixed(2) : '', r.uh, r.um, ''])); else out.push([r.n,'','','','','','','', r.kind === 'span' ? r.text : '']); });
  out.push(['TOTAL','','','','', +(total/60).toFixed(2), '', '', fdur(total)]);
  return out;
}
function download(name, mime, text) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], {type:mime})); a.download = name;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
const toCSV = rows => rows.map(r => r.map(v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"').join(',')).join('\r\n');
function exportCsv() { const s = cur(); if (s) { download(fileBase(s) + '.csv', 'text/csv', '﻿' + toCSV(monthAOA(s))); toast('CSV downloaded'); } }
/* the Excel library is large, so it only loads when the DTR tab is opened */
let xlsxP = null;
function loadXLSX() { if (window.XLSX) return Promise.resolve(); return xlsxP || (xlsxP = loadScript(XLSX_URL).catch(e => { xlsxP = null; throw e; })); }
async function exportXlsx() {
  const s = cur(); if (!s) return;
  const b = $('a-xlsx'); b.disabled = true;
  try { await loadXLSX(); } catch (e) {}
  b.disabled = false;
  if (!window.XLSX) { exportCsv(); toast('Excel library did not load, saved a CSV instead', 'warn'); return; }
  const ws = XLSX.utils.aoa_to_sheet(monthAOA(s)); ws['!cols'] = [{wch:7},{wch:12},{wch:13},{wch:12},{wch:13},{wch:13},{wch:13},{wch:15},{wch:28}];
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, monthLabel().slice(0, 31)); XLSX.writeFile(wb, fileBase(s) + '.xlsx');
  toast('Excel file downloaded');
}
function printDtr() {
  const s = cur(); if (!s) return;
  setTab('dtr'); const old = document.title; document.title = fileBase(s);
  const back = () => { document.title = old; window.removeEventListener('afterprint', back); };
  window.addEventListener('afterprint', back); setTimeout(() => window.print(), 80);
}
/* a readable copy of the data: Summary, All records, and one sheet per student. The .json file is only for restoring. */
function backupAOA(db) {
  const list = Object.values(db.students || {}).filter(x => x && typeof x === 'object').sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const t = v => /^\d{1,2}:\d{2}$/.test(v || '') ? f12(v) : '';
  const dayRow = (st, k) => {
    const d = st.days[k] || {}, dt = new Date(k + 'T00:00:00'), mins = calc(d, null).total || 0;
    const typed = FIELDS.filter(f => d.man && d.man[f] && d[f]).map(f => SLOTS[f][0]).join(', ');
    return [k, DOWS[dt.getDay()], t(d.in), t(d.lo), t(d.li), t(d.out), mins ? +(mins / 60).toFixed(2) : '', d.note || '', typed];
  };
  const head = ['Date', 'Day', 'Time in', 'Lunch out', 'Lunch in', 'Time out', 'Hours', 'Remarks', 'Typed by admin'];
  const summary = [['DARTime backup · ' + (db.__label || '')], [], ['Student', 'School', 'Course', 'Required hours', 'OJT end', 'Hours rendered', 'Days with Time in', 'Face registered', 'Approved months']];
  const all = [['Student'].concat(head)], per = [];
  for (const st of list) {
    st.days = st.days && typeof st.days === 'object' ? st.days : {};
    const keys = Object.keys(st.days).filter(k => /^\d{4}-\d{2}-\d{2}$/.test(k)).sort();
    let total = 0, present = 0; const rows = [];
    for (const k of keys) { const r = dayRow(st, k); total += +r[6] || 0; if (st.days[k].in) present++; rows.push(r); all.push([st.name].concat(r)); }
    const appr = st.appr && typeof st.appr === 'object' ? Object.keys(st.appr).sort().map(ym => ym + ' (' + (st.appr[ym].by || 'supervisor') + ')').join(', ') : '';
    summary.push([st.name, st.school || '', st.course || '', +st.req || +C().required || 540, st.end || '', +total.toFixed(2), present, (st.faces || []).length ? 'Yes (' + st.faces.length + ')' : 'No', appr]);
    per.push([st.name, [[st.name], [(st.school || '') + (st.course ? ' · ' + st.course : '')], [], head].concat(rows).concat([[], ['', '', '', '', '', 'Total', +total.toFixed(2)]])]);
  }
  all.sort((a, b) => a === all[0] ? -1 : b === all[0] ? 1 : String(a[1]).localeCompare(String(b[1])) || String(a[0]).localeCompare(String(b[0])));
  return {summary, all, per};
}
async function downloadReadable(db, label, btn) {
  if (btn) btn.disabled = true;
  try { await loadXLSX(); } catch (e) {}
  if (btn) btn.disabled = false;
  db = Object.assign({}, db, {__label: label});
  const {summary, all, per} = backupAOA(db), base = 'DARTime-records-' + label.replace(/[^\w-]+/g, '_');
  if (!window.XLSX) { download(base + '.csv', 'text/csv', '\ufeff' + toCSV(all)); toast('Excel did not load, saved a CSV instead', 'warn'); return; }
  const wb = XLSX.utils.book_new(), used = new Set();
  const add = (name, aoa, cols) => {
    let n = String(name).replace(/[\[\]:*?\/\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 31) || 'Sheet', i = 2;
    while (used.has(n.toLowerCase())) { const sfx = ' (' + i++ + ')'; n = n.slice(0, 31 - sfx.length) + sfx; }
    used.add(n.toLowerCase()); const ws = XLSX.utils.aoa_to_sheet(aoa); ws['!cols'] = cols; XLSX.utils.book_append_sheet(wb, ws, n);
  };
  const dayCols = [{wch:12},{wch:6},{wch:11},{wch:11},{wch:11},{wch:11},{wch:8},{wch:26},{wch:18}];
  add('Summary', summary, [{wch:28},{wch:22},{wch:16},{wch:15},{wch:12},{wch:15},{wch:17},{wch:16},{wch:34}]);
  add('All records', all, [{wch:28}].concat(dayCols));
  for (const [name, aoa] of per) add(name, aoa, dayCols);
  XLSX.writeFile(wb, base + '.xlsx'); toast('Excel file downloaded', 'ok');
}
async function loadSnaps() {
  const box = $('snapList'); if (!box) return;
  if (!REMOTE || !canEdit()) { $('snapCard').hidden = true; return; }
  $('snapCard').hidden = false;
  const r = await api('admin/snaps'); const items = r.ok && Array.isArray(r.j.items) ? r.j.items : null;
  if (!items) { box.innerHTML = '<p class="muted">Could not load the backups.</p>'; return; }
  const kind = d => /-before-restore-/.test(d) ? 'Before a restore' : /-before-erase-/.test(d) ? 'Before erasing' : /-manual-/.test(d) ? 'Made by you' : 'Daily';
  const when = d => { const k = d.slice(0, 10), m = d.match(/-(\d{2})(\d{2})$/); return fdate(new Date(k + 'T00:00:00')) + (m ? ', ' + f12(m[1] + ':' + m[2]) : ''); };
  box.innerHTML = items.length ? items.map(x => '<div class="snaprow"><span class="who">' + icon('i-db') + '<span>' + esc(when(x.day)) + '<small>' + kind(x.day) + ' · ' + Math.max(1, Math.round(x.size / 1024)) + ' KB</small></span></span><span class="row tight"><button class="btn btn-primary btn-sm" type="button" data-snap-xl="' + esc(x.day) + '" title="Readable copy to open in Excel">' + icon('i-download') + 'Excel</button><button class="btn btn-quiet btn-sm" type="button" data-snap-dl="' + esc(x.day) + '" title="File for “Restore from file”">' + icon('i-db') + 'Restore file</button><button class="btn btn-quiet btn-sm" type="button" data-snap-rs="' + esc(x.day) + '">' + icon('i-reset') + 'Restore</button></span></div>').join('') : '<p class="muted">The first daily backup is made within 20 minutes.</p>';
}
async function snapAction(e) {
  const dl = e.target.closest('[data-snap-dl]'), rs = e.target.closest('[data-snap-rs]'), xl = e.target.closest('[data-snap-xl]');
  if (xl) {
    xl.disabled = true; const r = await api('admin/snap?day=' + encodeURIComponent(xl.dataset.snapXl)); xl.disabled = false;
    if (!r.ok || !r.j.db) { toast(r.j.err || 'Could not open that backup', 'bad'); return; }
    downloadReadable(normalize(r.j.db) || r.j.db, xl.dataset.snapXl, xl);
  }
  if (dl) {
    dl.disabled = true; const r = await api('admin/snap?day=' + encodeURIComponent(dl.dataset.snapDl)); dl.disabled = false;
    if (!r.ok || !r.j.db) { toast(r.j.err || 'Could not download that backup', 'bad'); return; }
    download('dartime-restore-file-' + dl.dataset.snapDl + '.json', 'application/json', JSON.stringify(r.j.db, null, 2)); toast('Restore file downloaded. Keep it private: it has face data.');
  }
  if (rs) {
    const day = rs.dataset.snapRs;
    openModal('<h2>Restore this backup?</h2><p class="lead">Students, times and settings go back to how they were in the backup from <b>' + esc(day) + '</b>. Anything newer is replaced.</p><p class="muted">A backup of the current data is made first, so you can undo this.</p><div class="row"><button class="btn btn-danger" id="rsYes" type="button">' + icon('i-reset') + 'Restore</button><button class="btn btn-quiet" id="rsNo" type="button">Cancel</button></div>');
    $('rsNo').onclick = closeModal;
    $('rsYes').onclick = async () => {
      $('rsYes').disabled = true; const r = await api('admin/snap/restore', {json:{day}});
      closeModal(); if (!r.ok || !r.j.ok) { toast(r.j.err || 'Could not restore', 'bad'); return; }
      await loadAdmin(); loadSnaps(); loadAllHistory(); toast('Backup restored', 'ok');
    };
  }
}
async function snapNow() {
  const b = $('snapNow'); b.disabled = true; const r = await api('admin/snap/now', {json:{}}); b.disabled = false;
  if (!r.ok || !r.j.ok) { toast(r.j.err || 'Could not make a backup', 'bad'); return; }
  toast('Backup made', 'ok'); loadSnaps(); loadAllHistory();
}
async function loadSup() {
  if (!REMOTE || !canEdit()) { $('supCard').hidden = true; return; }
  $('supCard').hidden = false;
  const r = await api('admin/supervisor'); if (!r.ok) return;
  $('supState').innerHTML = r.j.set ? '<span class="st on">Set for ' + esc(r.j.name) + ' (' + esc(r.j.u) + ')</span>' : '<span class="st">No supervisor login yet</span>';
  if (r.j.set) { if (!$('supN').value) $('supN').value = r.j.name; if (!$('supU').value) $('supU').value = r.j.u; }
  $('supOff').hidden = !r.j.set; $('supP').placeholder = r.j.set ? 'Leave empty to keep the password' : '';
}
async function saveSup(off) {
  const r = await api('admin/supervisor', {json: off ? {off:true} : {name:$('supN').value, u:$('supU').value, p:$('supP').value}});
  if (!r.ok || !r.j.ok) { toast(r.j.err || 'Could not save', 'bad'); return; }
  $('supP').value = ''; if (off) { $('supN').value = ''; $('supU').value = ''; }
  toast(off ? 'Supervisor login removed' : 'Supervisor login saved. Give them the username and password.', 'ok'); loadSup(); loadAllHistory();
}
/* every student's DTR for the month, two copies each, one A4 page per student */
function printAllDtr() {
  const list = students(); if (!list.length) return;
  setTab('dtr'); const all = $('dtrAll');
  all.innerHTML = list.map(s => { const h = sheetHTML(s); return '<div class="dtr-pair">' + h + h + '</div>'; }).join('');
  document.body.classList.add('print-all');
  const old = document.title; document.title = 'DTR ' + monthLabel() + ' (all students)';
  const back = () => { document.title = old; document.body.classList.remove('print-all'); all.innerHTML = ''; window.removeEventListener('afterprint', back); };
  window.addEventListener('afterprint', back); setTimeout(() => window.print(), 120);
}
function restore(text) {
  let d = null; try { d = normalize(JSON.parse(text)); } catch (e) {}
  if (!d) { toast('That is not a valid backup', 'bad'); return; }
  DB = d; selId = null; save(); renderAll(); toast('Backup restored');
}

/* ---------- events ---------- */
function bindCfg(id, key, type, min) {
  $(id).addEventListener(type === 'bool' ? 'change' : 'input', e => {
    let v = type === 'bool' ? e.target.checked : e.target.value;
    if (type === 'num') { v = parseFloat(v); if (!isFinite(v) || v < min) return; }
    C()[key] = v; save();
    if (id === 'c-thr') $('thrVal').textContent = (+v).toFixed(2);
    renderDerived();
  });
}
function rovingRadio(group, sel, onPick) {
  group.addEventListener('keydown', e => {
    const keys = {ArrowRight:1, ArrowDown:1, ArrowLeft:-1, ArrowUp:-1}; if (!(e.key in keys)) return;
    const items = Array.from(group.querySelectorAll(sel)), i = items.indexOf(document.activeElement); if (i < 0) return;
    e.preventDefault(); const n = items[(i + keys[e.key] + items.length) % items.length]; n.focus(); onPick(n);
  });
}
async function init() {
  root.dataset.theme = 'dark'; applyFx();
  if (!REDUCE && !isLite()) {
    document.body.classList.add('intro');
    document.querySelectorAll('.k-info > *').forEach((el, i) => el.style.setProperty('--n', i));
    document.querySelectorAll('#modes .mode').forEach((el, i) => el.style.setProperty('--n', i));
    setTimeout(() => document.body.classList.remove('intro'), 1900);
  }
  setAmbient(); setInterval(setAmbient, 5 * 60000);
  try { const r = await fetch('api/ping', {headers: devKey() ? {'X-Device-Key': devKey()} : {}}); const j = await r.json(); REMOTE = !!(j && j.ok); if (REMOTE) { DEVLOCK = !!j.lock; DEVOK = !DEVLOCK || !!j.registered; if (typeof j.kiosks === 'number') KIOSKS = j.kiosks; VENDOR = !!j.vendor; BUILD = j.build || ''; setCheck('server', 'ok', 'Online'); } } catch (e) { REMOTE = location.protocol !== 'file:'; setCheck('server', 'bad', 'Offline'); }
  if (!REMOTE) setCheck('server', 'ok', 'This device');
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) navigator.serviceWorker.register('sw.js').catch(() => {});
  if (REMOTE) await loadKiosk(); else DB = load();
  if (REMOTE && devKey()) setTimeout(liveTick, 1500);
  renderClock();
  if (!REMOTE) openIDB().then(() => { if (tab === 'log') renderLog(); });
  [['c-auto','auto','bool'],['c-blink','blink','bool'],['c-photos','photos','bool'],['c-thr','thr','num',0.2],['c-gap','gap','num',0],['c-pause','pause','num',1],['c-req','required','num',1],['c-daily','daily','num',1],['c-floor','floor','text'],['c-cap','cap','text'],['c-lunch','lunch','num',0],['c-oh','oh','text'],['c-supName','supName','text'],['c-supTitle','supTitle','text']].forEach(a => bindCfg(a[0], a[1], a[2], a[3]));
  $('c-days').addEventListener('change', e => { const i = +e.target.dataset.wd, set = new Set(C().workDays); e.target.checked ? set.add(i) : set.delete(i); C().workDays = Array.from(set).sort(); save(); renderDerived(); });

  $('tabs').addEventListener('click', e => { const b = e.target.closest('button[data-tab]'); if (b) goTab(b.dataset.tab); });
  rovingRadio($('tabs'), 'button[data-tab]', b => goTab(b.dataset.tab));
  document.querySelectorAll('.stuSel').forEach(sel => sel.addEventListener('change', e => { selId = e.target.value; document.querySelectorAll('.stuSel').forEach(x => { x.value = selId; }); ringMem = {sid:null, off:null}; renderDerived(); }));
  document.querySelectorAll('[data-nav]').forEach(b => b.addEventListener('click', () => { const d = new Date(view.y, view.m + (+b.dataset.nav), 1); view = {y:d.getFullYear(), m:d.getMonth()}; renderDerived(); }));
  $('logBody').addEventListener('change', onLogChange);
  $('logBody').addEventListener('click', e => {
    const img = e.target.closest('img[data-ph]');
    if (img) { const key = img.dataset.ph, p = key.split('|'); openModal('<img class="big-ph" src="' + phCache[key] + '" alt="Punch photo"><h2 style="margin-top:14px;font-size:20px">' + esc(cur() ? cur().name : '') + '</h2><p class="lead">' + esc(SLOTS[p[2]][0]) + ' · ' + esc(p[1]) + ' · ' + f12(cur() && cur().days[p[1]] ? cur().days[p[1]][p[2]] : '') + '</p><div class="row"><button class="btn btn-primary" type="button" id="phClose">Close</button></div>', true); $('phClose').onclick = closeModal; return; }
    const op = e.target.closest('[data-open]'); if (op) { const tr = op.closest('tr'); tr.classList.add('open'); const i = tr.querySelector('input'); if (i) i.focus(); return; }
    const b = e.target.closest('[data-clear]'); if (!b || locked() || !cur()) return;
    if (apprOf(cur(), b.dataset.clear.slice(0, 7))) { toast('This month is approved by the supervisor, so it cannot be changed.', 'bad'); return; }
    const s = cur(), k = b.dataset.clear, d = s.days[k]; if (!d) return;
    const list = FIELDS.filter(f => d[f]).map(f => SLOTS[f][0] + ' ' + f12(d[f])).join(', ') || 'remarks only';
    openModal('<h2>Clear this day?</h2><p class="lead"><b>' + esc(s.name) + '</b> · ' + fdate(new Date(k + 'T00:00:00')) + '</p><p class="muted">Removes: ' + esc(list) + '. To remove only one punch, clear just that time box.</p><div class="row"><button class="btn btn-danger" id="clrYes" type="button">' + icon('i-trash') + 'Clear day</button><button class="btn btn-quiet" id="clrNo" type="button">Cancel</button></div>');
    $('clrNo').onclick = closeModal;
    $('clrYes').onclick = () => { delete s.days[k]; save(); closeModal(); renderDerived(); renderBoard(); toast('Day cleared', 'ok'); };
  });
  $('devAdd').onclick = async () => {
    const r = await api('admin/device', {json:{name:$('devName').value}}); if (!r.ok) { toast(r.j.err || 'Could not register', 'bad'); return; }
    try { localStorage.setItem(DKEY, r.j.key); } catch (e) { toast('This browser blocked saving the device key', 'bad'); return; }
    $('devName').value = ''; toast('This device is registered'); await loadDevices();
  };
  $('lockHere').onclick = lockHere; $('lockHereQuick').onclick = lockHere; $('lockHereCard').onclick = lockHere;
  $('devLock').onchange = async e => { const r = await api('admin/devlock', {json:{on:e.target.checked}}); if (!r.ok) { toast(r.j.err || 'Could not change the lock', 'bad'); } await loadDevices(); toast(DEVLOCK ? 'Lock is on' : 'Lock is off'); };
  $('devList').onclick = async e => { const b = e.target.closest('button[data-dev]'); if (!b) return; const r = await api('admin/device/delete', {json:{id:b.dataset.dev}}); if (r.ok) { toast('Device removed'); await loadDevices(); } };
  $('logUnlock').onclick = askLogin;
  $('lockBtn').onclick = () => { if (isAdmin) doLogout(); else askLogin(); };
  $('fxSeg').addEventListener('click', e => { const b = e.target.closest('[data-fx-set]'); if (b) { setPref(FX_KEY, b.dataset.fxSet); autoLite = false; if (b.dataset.fxSet === 'auto') setPref('dartime-autolite', ''); applyFx(); toast(b.dataset.fxSet === 'lite' ? 'Lite effects on for this device' : b.dataset.fxSet === 'full' ? 'Full effects on for this device' : 'Effects chosen automatically'); } });

  $('camStart').onclick = startCamera; $('camStop').onclick = stopCamera;
  const pickMode = b => { setMode(b.dataset.m); unlockSound(); if (cam.running) { cam.lastFace = Date.now(); if ($('stage').dataset.state === 'standby') setStage('scan'); } };
  $('soundChip').onclick = unlockSound;
  ['pointerdown', 'keydown'].forEach(ev => document.addEventListener(ev, unlockSound, {once:true, passive:true}));
  $('voiceSw').checked = voiceOn(); $('voiceSw').onchange = e => { setPref('dartime-voice', e.target.checked ? 'on' : 'off'); if (e.target.checked) { unlockSound(); speak('Voice is on.'); } };
  document.querySelectorAll('#modes .mode').forEach(b => { b.onclick = () => pickMode(b); });
  rovingRadio($('modes'), '.mode', pickMode);
  renderModes();
  $('confirmBtn').onclick = () => { const id = $('confirmBtn').dataset.sid; $('confirmBtn').hidden = true; if (id) punchFor(id, false, cam.lastDesc); };
  $('manBtn').onclick = () => saveManual(false);
  $('manSel').onchange = () => { manType = ''; renderManual(); };
  $('manDate').onchange = () => { manType = ''; renderManual(); };
  $('manTime').oninput = renderManual;
  $('manNow').onclick = () => { $('manTime').value = hmNow(); renderManual(); };
  rovingRadio($('manType'), 'button', b => { manType = b.dataset.m; renderManual(); });
  $('learnBtn').onclick = learnFace;
  $('board').addEventListener('click', e => {
    const ro = e.target.closest('[data-req-ok]'), rn = e.target.closest('[data-req-no]');
    if (ro && isAdmin) { ro.disabled = true; decideReq(ro.dataset.reqOk, true); return; }
    if (rn && isAdmin) { decideReq(rn.dataset.reqNo, false); return; }
    const fx2 = e.target.closest('[data-fix]'); if (fx2 && canEdit()) { const p = fx2.dataset.fix.split('|'); fixMissing(p[0], p[1]); return; }
    const b = e.target.closest('[data-rm]'); if (!b || !canEdit()) return; const p = b.dataset.rm.split('|'); removePunch(p[0], p[1], p[2]);
  });

  let newFiles = [], thumbUrls = [];
  const showThumbs = files => { thumbUrls.forEach(u => URL.revokeObjectURL(u)); thumbUrls = files.map(f => URL.createObjectURL(f)); $('newThumbs').innerHTML = thumbUrls.map((u, i) => '<img alt="Photo ' + (i + 1) + '" src="' + u + '" style="animation-delay:' + (i * 50) + 'ms">').join(''); };
  $('newPhotos').addEventListener('change', e => { newFiles = Array.from(e.target.files); showThumbs(newFiles); });
  const dz = document.querySelector('.dropzone');
  ['dragenter','dragover'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.add('over'); }));
  ['dragleave','drop'].forEach(ev => dz.addEventListener(ev, () => dz.classList.remove('over')));
  dz.addEventListener('drop', e => { e.preventDefault(); const fl = Array.from(e.dataTransfer.files || []).filter(f => /^image\//.test(f.type)); if (fl.length) { newFiles = fl; showThumbs(fl); } });
  const addStudent = async useCam => {
    if (!isAdmin && !await askLogin()) return;
    const name = $('newName').value.trim().replace(/\s+/g, ' ');
    if (!name) { toast('Type the student name first', 'warn'); $('newName').focus(); shake($('newName')); return; }
    if (!$('newConsent').checked) { toast('The student must agree to face registration', 'warn'); shake($('newConsent').closest('.check')); return; }
    if (students().some(s => s.name.toLowerCase() === name.toLowerCase())) { toast('A student with this name already exists', 'warn'); return; }
    const id = newId(), req = parseFloat($('newReq').value);
    DB.students[id] = {id, name, school:$('newSchool').value.trim(), course:$('newCourse').value.trim(), faces:[], avatar:'', req:req > 0 ? req : null, end:$('newEnd').value, consent:true, days:{}};
    save(); selId = id;
    const files = newFiles; const reset = () => { ['newName','newSchool','newCourse','newReq','newEnd'].forEach(x => { $(x).value = ''; }); $('newConsent').checked = false; $('newPhotos').value = ''; newFiles = []; showThumbs([]); };
    if (useCam) { reset(); renderAll(); startEnroll(id, true); return; }
    if (files.length) { $('newBtn').disabled = true; const ok = await uploadFaces(id, files, $('newMsg')); $('newBtn').disabled = false; if (ok) reset(); renderAll(); if (ok) toast(name + ' registered'); }
    else { $('newMsg').textContent = name + ' saved without a face. Upload photos or use the camera from the list below.'; reset(); renderAll(); toast(name + ' saved'); }
  };
  $('newBtn').onclick = () => addStudent(false);
  $('newBtnCam').onclick = () => addStudent(true);
  let armed = null, armTimer, rowTarget = null;
  $('stuBody').addEventListener('click', e => {
    const b = e.target.closest('button[data-act]'); if (!b || !isAdmin) return; const id = b.dataset.sid, s = DB.students[id]; if (!s) return;
    if (b.dataset.act === 'upload') { rowTarget = id; $('rowFile').click(); }
    else if (b.dataset.act === 'cam') startEnroll(id, true);
    else if (b.dataset.act === 'link') showLink(id);
    else if (b.dataset.act === 'reset') { s.faces = []; save(); renderAll(); toast('Face data cleared for ' + s.name); }
    else if (b.dataset.act === 'del') {
      if (armed !== id) { armed = id; b.classList.add('armed'); b.lastChild.textContent = 'Tap again to delete'; b.setAttribute('aria-label', 'Tap again to delete ' + s.name); clearTimeout(armTimer); armTimer = setTimeout(() => { armed = null; renderStudents(); }, 4000); return; }
      armed = null; clearTimeout(armTimer); delete DB.students[id]; delPhotos(id); save(); renderAll(); toast(s.name + ' deleted');
    }
  });
  $('rowFile').addEventListener('change', async e => {
    const files = Array.from(e.target.files); e.target.value = ''; if (!rowTarget || !files.length) return;
    const id = rowTarget; rowTarget = null; toast('Reading photos…');
    const box = document.createElement('span'); const ok = await uploadFaces(id, files, box); toast(box.textContent, ok ? '' : 'bad'); if (ok) renderAll();
  });
  $('stuBody').addEventListener('change', e => {
    const t = e.target, s = DB.students[t.dataset.sid]; if (!s || !isAdmin) return;
    const f = t.dataset.f;
    if (f === 'name') { const v = t.value.trim(); if (v) s.name = v; else t.value = s.name; }
    else if (f === 'req') s.req = parseFloat(t.value) > 0 ? parseFloat(t.value) : null;
    else s[f] = t.value.trim();
    save(); renderSelects(); renderDerived();
  });

  window.addEventListener('online', () => { setTimeout(flushQueue, 1500); });
  setInterval(() => { if (qGet().length && !flushing) flushQueue(); }, 30000);
  $('qChip').onclick = () => flushQueue(); renderQueue();
  $('blinkTest').onclick = startBlinkTest; $('faceCheck').onclick = checkFaces;
  $('a-print').onclick = printDtr; $('a-printall').onclick = printAllDtr;
  $('snapList').addEventListener('click', snapAction); $('snapNow').onclick = snapNow;
  $('supSave').onclick = () => saveSup(false); $('supOff').onclick = () => saveSup(true);
  $('allHistMore').onclick = () => loadAllHistory(true); $('a-xlsx').onclick = exportXlsx; $('a-csv').onclick = exportCsv;
  $('admSave').onclick = () => { const u = $('admU').value.trim(), p = $('admP').value; if (!u || p.length < 6) { toast('Enter a username and a password of at least 6 characters', 'warn'); return; } if (REMOTE) { api('admin/credentials', {json:{u, p}}).then(r => { toast(r.ok ? 'Admin login updated' : (r.j.err || 'Could not update'), r.ok ? '' : 'bad'); if (r.ok) { $('admU').value = ''; $('admP').value = ''; } }); return; }
    C().admin = adminHash(u, p); $('admU').value = ''; $('admP').value = ''; save(); toast('Admin login updated'); };
  $('bk-dl').onclick = () => { download('dartime-restore-file-' + keyOf(nowPH()) + '.json', 'application/json', JSON.stringify(DB, null, 2)); toast('Restore file downloaded. Keep it private: it has face data.'); };
  $('bk-xl').onclick = () => downloadReadable(DB, keyOf(nowPH()), $('bk-xl'));
  $('bk-file').onchange = e => { const f = e.target.files[0]; if (!f) return; const r = new FileReader(); r.onload = () => restore(String(r.result)); r.readAsText(f); e.target.value = ''; };
  $('bkLbl').addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('bk-file').click(); } });
  let eraseArm = 0; const eraseLbl = t => { $('eraseBtn').innerHTML = icon('i-trash') + esc(t); };
  $('eraseBtn').onclick = () => {
    if (!eraseArm) { eraseArm = setTimeout(() => { eraseArm = 0; $('eraseBtn').classList.remove('armed'); eraseLbl('Erase everything'); }, 4000); $('eraseBtn').classList.add('armed'); eraseLbl('Tap again to erase'); return; }
    clearTimeout(eraseArm); eraseArm = 0; $('eraseBtn').classList.remove('armed'); eraseLbl('Erase everything');
    if (REMOTE) { api('admin/erase', {json:{}}).then(() => loadAdmin()).then(() => toast('Everything erased')); return; }
    DB = {v:2, sample:false, cfg:Object.assign({}, CFG), students:{}}; clearAllPhotos(); save(); renderAll(); toast('Everything erased');
  };
  document.addEventListener('pointerdown', () => { lastAct = Date.now(); }, {passive:true});
  setInterval(() => { if (isAdmin && Date.now() - lastAct > 30 * 60 * 1000) doLogout('Admin logged out after 30 minutes without activity'); }, 10000);
  setInterval(pullAdmin, 10000);
  setInterval(() => { if (STUDENT) return; if (REMOTE && !isAdmin && !cam.enroll) loadKiosk(); refreshLock(); }, 60000);
  setInterval(() => { if (safeToUpdate()) location.reload(); }, 5000);

  if (REMOTE) await restoreSession();
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; renderInstall(); });
  window.addEventListener('appinstalled', () => { installEvt = null; renderInstall(); });
  document.querySelectorAll('.install-btn').forEach(b => { b.onclick = doInstall; }); renderInstall();
  $('holAdd').onclick = addHoliday;
  $('holList').addEventListener('click', e => { const b = e.target.closest('[data-hol-rm]'); if (!b || !canEdit()) return; const h = Object.assign({}, C().holidays || {}); delete h[b.dataset.holRm]; C().holidays = h; save(); renderHolidays(); renderDerived(); toast('Holiday removed'); });
  $('meFix').onclick = () => meForm('fix'); $('meLeave').onclick = () => meForm('leave'); $('mePrint').onclick = printMe;
  $('mePrev').onclick = () => { const d = new Date(view.y, view.m - 1, 1); view = {y:d.getFullYear(), m:d.getMonth()}; renderMe(); };
  $('meNext').onclick = () => { const d = new Date(view.y, view.m + 1, 1), n = nowPH(); if (d > new Date(n.getFullYear(), n.getMonth(), 1)) return; view = {y:d.getFullYear(), m:d.getMonth()}; renderMe(); };
  $('meOut').onclick = () => { try { localStorage.removeItem(ME_KEY); } catch (e) {} location.reload(); };
  $('meReqs').addEventListener('click', async e => { const b = e.target.closest('[data-req-cancel]'); if (!b) return; b.disabled = true; const r = await api('me/request/cancel', {json:{id:b.dataset.reqCancel}}); if (r.ok && r.j.ok) { ME = r.j; await loadMe(); renderMe(); toast('Request cancelled'); } else { b.disabled = false; toast(r.j.err || 'Could not cancel', 'bad'); } });
  if (REMOTE && meTok() && !isAdmin && await loadMe()) { renderClock(); setInterval(renderClock, 1000); enterStudent(); return; }
  showDevBlock();
  renderAll(); setTab('punch', true);
  let lastDay = keyOf(nowPH()), tick = 0;
  setInterval(() => {
    renderClock();
    if (keyOf(nowPH()) !== lastDay) { lastDay = keyOf(nowPH()); renderAll(); }
    else if (++tick % 30 === 0) { if (isAdmin) { renderBoard(); renderStats(); } if (tab === 'log') renderProg(); }
  }, 1000);
  watchFrames(2500);
  setInterval(() => { if (!document.hidden && tab === 'punch') watchFrames(2500); }, 30000);
  /* hands-free: the camera starts by itself wherever it was allowed before (and always on the registered office tablet) */
  const kiosk = REMOTE && !!devKey();
  if (kiosk || FINE) idle(warmEngine);
  autoStartCamera(kiosk);
}
async function autoStartCamera(kiosk) {
  if (cam.stream || (REMOTE && DEVLOCK && !DEVOK)) return;
  let state = 'unknown'; try { state = (await navigator.permissions.query({name:'camera'})).state; } catch (e) {}
  if (state === 'denied') { setCheck('camera', 'bad', 'Blocked'); setText($('phText'), 'The camera is blocked. Allow it in the browser settings, then tap the button.'); return; }
  if (state === 'granted' || kiosk || (state === 'unknown' && getPref('dartime-cam', '') === '1')) { startCamera(); return; }
  setText($('phText'), 'Tap once to turn on the camera. After that it starts by itself.');
}
window.addEventListener('unhandledrejection', e => { console.warn('DARTime:', e.reason && e.reason.message || e.reason); e.preventDefault(); });
init();
})();

const http = require('node:http');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { Pool } = require('pg');

const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 4 });
const bootstrapTag = '<script src="/sync-bootstrap.js"></script>';
const legacySource = fs.readFileSync('/app/legacy.html', 'utf8');
const legacy = legacySource.replace(
  /([ \t]*)<script>\r?\n([ \t]*\/\/ ─── Константы)/,
  (match, indent) => `${indent}${bootstrapTag}${match}`
);
if (!legacy.includes(bootstrapTag)) {
  throw new Error('Staging UI bootstrap injection failed');
}
const ownerHash = process.env.OWNER_PASSWORD_HASH || '';
const secret = process.env.SESSION_SECRET || '';
if (!ownerHash || !secret) throw new Error('Required staging secrets are absent');

const hash = (x) => crypto.createHash('sha256').update(x).digest('hex');
const parseCookies = (raw = '') => Object.fromEntries(raw.split(';').map(v => v.trim().split('=').map(decodeURIComponent)).filter(v => v.length === 2));
const passwordOk = (password) => {
  const [salt, expected] = ownerHash.split(':');
  if (!salt || !expected) return false;
  const actual = crypto.scryptSync(password, salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(actual), Buffer.from(expected));
};
const session = (user) => {
  const payload = Buffer.from(JSON.stringify({ user, exp: Date.now() + 12 * 3600_000 })).toString('base64url');
  return `${payload}.${crypto.createHmac('sha256', secret).update(payload).digest('base64url')}`;
};
const actor = (req) => {
  const token = parseCookies(req.headers.cookie).sc_stage;
  if (!token) return null;
  const [payload, signature] = token.split('.');
  if (!payload || !signature) return null;
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  if (!crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
  try { const v = JSON.parse(Buffer.from(payload, 'base64url')); return v.exp > Date.now() && v.user === 'owner' ? v.user : null; } catch { return null; }
};
const body = (req) => new Promise((resolve, reject) => { let raw=''; req.on('data', c => { raw += c; if (raw.length > 4_000_000) req.destroy(); }); req.on('end', () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch (e) { reject(e); } }); req.on('error', reject); });
const send = (res, status, data, extra = {}) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra }); res.end(JSON.stringify(data)); };
const audit = (actorName, action, version, payload) => pool.query('INSERT INTO calculator_audit(actor,action,document_version,payload_sha256) VALUES($1,$2,$3,$4)', [actorName, action, version, payload ? hash(JSON.stringify(payload)) : null]);
async function current() { const q = await pool.query("SELECT version, storage FROM calculator_document WHERE document_id='current'"); return q.rowCount ? q.rows[0] : { version: 0, storage: {} }; }
const syncJs = `(() => {
  const APP_PREFIX = 'salon-budget-';
  const POLL_MS = 3000;
  const fail = () => { location.replace('/'); };
  let hydrating = false;
  const appStorage = () => Object.fromEntries(Object.keys(localStorage)
    .filter(key => key.startsWith(APP_PREFIX))
    .map(key => [key, localStorage.getItem(key)]));
  const replaceAppStorage = storage => {
    hydrating = true;
    try {
      Object.keys(localStorage).filter(key => key.startsWith(APP_PREFIX)).forEach(key => localStorage.removeItem(key));
      Object.entries(storage || {}).forEach(([key, value]) => localStorage.setItem(key, value));
    } finally {
      hydrating = false;
    }
  };
  const xhr = new XMLHttpRequest(); xhr.open('GET', '/api/state', false); xhr.send();
  if (xhr.status !== 200) return fail();
  const initial = JSON.parse(xhr.responseText);
  replaceAppStorage(initial.storage);

  let version = Number(initial.version);
  let pending = false;
  let dirty = false;
  let conflicted = false;
  let generation = 0;
  let timer;
  const conflict = () => {
    if (conflicted) return;
    conflicted = true;
    clearTimeout(timer);
    alert('Данные изменены на другом устройстве. Локальные изменения не сохранены; обновите страницу для сверки.');
  };
  const queueFlush = () => {
    if (conflicted) return;
    clearTimeout(timer);
    timer = setTimeout(flush, 500);
  };
  const flush = async () => {
    if (pending || conflicted || !dirty) return;
    const sentGeneration = generation;
    pending = true;
    try {
      const response = await fetch('/api/state', {
        method: 'PUT',
        headers: { 'content-type': 'application/json', 'if-match': String(version) },
        body: JSON.stringify({ storage: appStorage() })
      });
      if (response.status === 409) return conflict();
      if (!response.ok) throw new Error('state_write_failed');
      const next = await response.json();
      version = Number(next.version);
      if (generation === sentGeneration) dirty = false;
    } catch (_) {
      // Keep local data dirty: a later remote poll must not overwrite an unsaved change.
    } finally {
      pending = false;
      if (dirty && !conflicted) queueFlush();
    }
  };
  const poll = async () => {
    if (conflicted || pending) return;
    try {
      const response = await fetch('/api/state');
      if (!response.ok) return;
      const remote = await response.json();
      if (Number(remote.version) <= version) return;
      if (dirty) return conflict();
      replaceAppStorage(remote.storage);
      version = Number(remote.version);
      location.reload();
    } catch (_) {
      // Read failures leave the local cache untouched.
    }
  };
  ['setItem', 'removeItem', 'clear'].forEach(name => {
    const original = Storage.prototype[name];
    Storage.prototype[name] = function(...args) {
      const out = original.apply(this,args);
      if (this === localStorage && !hydrating && (name === 'clear' || String(args[0]).startsWith(APP_PREFIX))) {
        generation += 1;
        dirty = true;
        queueFlush();
      }
      return out;
    };
  });
  setInterval(poll, POLL_MS);
})();`;
http.createServer(async (req, res) => {
  try {
    if (req.url === '/health') { await pool.query('SELECT 1'); return send(res, 200, {status:'ok'}); }
    if (req.url === '/api/login' && req.method === 'POST') { const b=await body(req); if (!passwordOk(String(b.password||''))) return send(res,401,{error:'invalid_credentials'}); return send(res,200,{ok:true},{'set-cookie':`sc_stage=${encodeURIComponent(session('owner'))}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=43200`}); }
    if (req.url === '/api/logout' && req.method === 'POST') return send(res,200,{ok:true},{'set-cookie':'sc_stage=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0'});
    if (req.url === '/' || req.url === '/index.html') { res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-store'}); return res.end('<!doctype html><meta charset="utf-8"><title>Калькулятор — staging</title><style>body{font:16px system-ui;max-width:360px;margin:12vh auto;padding:24px}input,button{width:100%;padding:10px;margin:8px 0}</style><h1>Калькулятор — staging</h1><p>Изолированный тестовый контур</p><form id=f><input id=p type=password autocomplete=current-password placeholder="Пароль владельца"><button>Войти</button></form><script>f.onsubmit=async e=>{e.preventDefault();let r=await fetch("/api/login",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({password:p.value})});if(r.ok)location="/legacy.html";else alert("Неверный пароль")}</script>'); }
    const who = actor(req);
    if (req.url === '/api/me') return send(res, who ? 200 : 401, who ? {user:who} : {error:'unauthorized'});
    if (!who) return send(res,401,{error:'unauthorized'});
    if (req.method === 'GET' && req.url === '/api/analytics/sources') {
      try {
        const snapshot = await fs.promises.readFile('/run/studio-analysis/booking.json','utf8');
        return send(res,200,JSON.parse(snapshot));
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        return send(res,503,{status:'UNAVAILABLE'});
      }
    }
    const assets = {
      '/analytics/planning-core.js': ['/app/analytics/planning-core.js','application/javascript'],
      '/analytics/planning-editor.js': ['/app/analytics/planning-editor.js','application/javascript'],
      '/analytics/planning-base.js': ['/app/analytics/planning-base.js','application/javascript'],
      '/analytics/core.js': ['/app/analytics/core.js','application/javascript'],
      '/analytics/profit.js': ['/app/analytics/profit.js','application/javascript'],
      '/analytics/decomposition.js': ['/app/analytics/decomposition.js','application/javascript'],
      '/analytics/economics-v2.js': ['/app/analytics/economics-v2.js','application/javascript'],
      '/analytics/price-planner.js': ['/app/analytics/price-planner.js','application/javascript'],
      '/analytics/month-review.js': ['/app/analytics/month-review.js','application/javascript'],
      '/analytics/ui.js': ['/app/analytics/ui.js','application/javascript'],
      '/analytics/styles.css': ['/app/analytics/styles.css','text/css'],
      '/analytics/excel.min.js': [require.resolve('exceljs/dist/exceljs.min.js'),'application/javascript']
    };
    if (req.method === 'GET' && Object.hasOwn(assets,req.url)) {
      const [filename,type] = assets[req.url];
      const payload = await fs.promises.readFile(filename);
      res.writeHead(200,{'content-type':type+'; charset=utf-8','cache-control':'no-store'});
      return res.end(payload);
    }
    if (req.url === '/api/state' && req.method === 'GET') { const c=await current(); await audit(who,'read',c.version,null); return send(res,200,c); }
    if (req.url === '/api/state' && req.method === 'PUT') { const b=await body(req); const wanted=Number(req.headers['if-match']); if (!b.storage || !Number.isInteger(wanted)) return send(res,400,{error:'invalid_state'}); const result=await pool.query("UPDATE calculator_document SET storage=$1,version=version+1,updated_at=now() WHERE document_id='current' AND version=$2 RETURNING version,storage",[b.storage,wanted]); if (!result.rowCount) return send(res,409,{error:'version_conflict',current:(await current()).version}); await audit(who,'write',result.rows[0].version,b.storage); return send(res,200,result.rows[0]); }
    if (req.url === '/api/import' && req.method === 'POST') { const b=await body(req); if (!b || !b.storage || typeof b.storage !== 'object') return send(res,400,{error:'invalid_snapshot'}); const digest=hash(JSON.stringify(b.storage)); const client=await pool.connect(); try { await client.query('BEGIN'); const prior=await client.query('SELECT 1 FROM calculator_import WHERE snapshot_sha256=$1',[digest]); if (prior.rowCount) { await client.query('COMMIT'); return send(res,200,{idempotent:true}); } const exists=await client.query("SELECT 1 FROM calculator_document WHERE document_id='current'"); if (exists.rowCount) { await client.query('ROLLBACK'); return send(res,409,{error:'document_exists'}); } const saved=await client.query("INSERT INTO calculator_document(document_id,version,storage) VALUES('current',1,$1) RETURNING version",[b.storage]); await client.query('INSERT INTO calculator_import(snapshot_sha256,imported_by) VALUES($1,$2)',[digest,who]); await client.query('INSERT INTO calculator_audit(actor,action,document_version,payload_sha256) VALUES($1,$2,$3,$4)',[who,'import',saved.rows[0].version,digest]); await client.query('COMMIT'); return send(res,201,{idempotent:false,version:saved.rows[0].version}); } finally { client.release(); } }
    if (req.url === '/sync-bootstrap.js') { res.writeHead(200,{'content-type':'application/javascript','cache-control':'no-store'}); return res.end(syncJs); }
    if (req.url === '/legacy.html') { res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-store'}); return res.end(legacy); }
    send(res,404,{error:'not_found'});
  } catch (e) { console.error(e.message); send(res,500,{error:'internal_error'}); }
}).listen(8080, '0.0.0.0');

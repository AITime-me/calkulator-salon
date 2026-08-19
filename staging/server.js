const http = require('node:http');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { Pool } = require('pg');

const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 4 });
const legacy = fs.readFileSync('/app/legacy.html', 'utf8').replace(
  '  <script>\n    // ─── Константы',
  '  <script src="/sync-bootstrap.js"></script>\n  <script>\n    // ─── Константы'
);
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
  const fail = () => { location.replace('/'); };
  const xhr = new XMLHttpRequest(); xhr.open('GET','/api/state',false); xhr.send();
  if (xhr.status !== 200) return fail();
  const state = JSON.parse(xhr.responseText); const storage = state.storage || {};
  Object.keys(localStorage).filter(k=>k.startsWith('salon-budget-')).forEach(k=>localStorage.removeItem(k));
  Object.entries(storage).forEach(([k,v])=>localStorage.setItem(k,v));
  let timer; const flush=()=>{ clearTimeout(timer); timer=setTimeout(()=>{ const s={}; Object.keys(localStorage).filter(k=>k.startsWith('salon-budget-')).forEach(k=>s[k]=localStorage.getItem(k)); fetch('/api/state',{method:'PUT',headers:{'content-type':'application/json','if-match':String(state.version)},body:JSON.stringify({storage:s})}).then(r=>{if(r.status===409) alert('Данные изменены на другом устройстве. Страница будет обновлена.'); if(r.status===409) location.reload();}).catch(()=>{}); },500); };
  ['setItem','removeItem','clear'].forEach(name=>{ const original=localStorage[name].bind(localStorage); localStorage[name]=(...args)=>{ const out=original(...args); if(name!=='clear' ? String(args[0]).startsWith('salon-budget-') : true) flush(); return out; }; });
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
    if (req.url === '/api/state' && req.method === 'GET') { const c=await current(); await audit(who,'read',c.version,null); return send(res,200,c); }
    if (req.url === '/api/state' && req.method === 'PUT') { const b=await body(req); const wanted=Number(req.headers['if-match']); if (!b.storage || !Number.isInteger(wanted)) return send(res,400,{error:'invalid_state'}); const result=await pool.query("UPDATE calculator_document SET storage=$1,version=version+1,updated_at=now() WHERE document_id='current' AND version=$2 RETURNING version,storage",[b.storage,wanted]); if (!result.rowCount) return send(res,409,{error:'version_conflict',current:(await current()).version}); await audit(who,'write',result.rows[0].version,b.storage); return send(res,200,result.rows[0]); }
    if (req.url === '/api/import' && req.method === 'POST') { const b=await body(req); if (!b || !b.storage || typeof b.storage !== 'object') return send(res,400,{error:'invalid_snapshot'}); const digest=hash(JSON.stringify(b.storage)); const client=await pool.connect(); try { await client.query('BEGIN'); const prior=await client.query('SELECT 1 FROM calculator_import WHERE snapshot_sha256=$1',[digest]); if (prior.rowCount) { await client.query('COMMIT'); return send(res,200,{idempotent:true}); } const exists=await client.query("SELECT 1 FROM calculator_document WHERE document_id='current'"); if (exists.rowCount) { await client.query('ROLLBACK'); return send(res,409,{error:'document_exists'}); } const saved=await client.query("INSERT INTO calculator_document(document_id,version,storage) VALUES('current',1,$1) RETURNING version",[b.storage]); await client.query('INSERT INTO calculator_import(snapshot_sha256,imported_by) VALUES($1,$2)',[digest,who]); await client.query('INSERT INTO calculator_audit(actor,action,document_version,payload_sha256) VALUES($1,$2,$3,$4)',[who,'import',saved.rows[0].version,digest]); await client.query('COMMIT'); return send(res,201,{idempotent:false,version:saved.rows[0].version}); } finally { client.release(); } }
    if (req.url === '/sync-bootstrap.js') { res.writeHead(200,{'content-type':'application/javascript','cache-control':'no-store'}); return res.end(syncJs); }
    if (req.url === '/legacy.html') { res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-store'}); return res.end(legacy); }
    send(res,404,{error:'not_found'});
  } catch (e) { console.error(e.message); send(res,500,{error:'internal_error'}); }
}).listen(8080, '0.0.0.0');

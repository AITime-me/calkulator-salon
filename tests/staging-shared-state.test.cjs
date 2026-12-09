const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'staging', 'server.js'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const match = source.match(/const syncJs = `([\s\S]*?)`;\nhttp\.createServer/);
assert.ok(match, 'sync bootstrap must remain extractable from staging/server.js');
const bootstrapTag = '<script src="/sync-bootstrap.js"></script>';
const renderLegacy = input => input.replace(
  /([ \t]*)<script>\r?\n([ \t]*\/\/ ─── Константы)/,
  (matched, indent) => `${indent}${bootstrapTag}${matched}`
);
const renderedLegacy = renderLegacy(html);
assert.ok(renderedLegacy.includes(bootstrapTag), 'rendered staging UI must load sync-bootstrap.js');
assert.ok(renderedLegacy.includes('\r\n'), 'CRLF source must remain supported by bootstrap injection');
assert.match(source, /if \(!legacy\.includes\(bootstrapTag\)\)/, 'server must fail fast if bootstrap injection fails');
assert.match(source, /req\.url === '\/health'/, 'staging health route must remain present');
assert.match(source, /req\.url === '\/api\/state' && req\.method === 'GET'[\s\S]*?await audit\(who,'read'/, 'authenticated state reads must remain audited');
assert.match(source, /req\.url === '\/api\/state' && req\.method === 'PUT'[\s\S]*?await audit\(who,'write'/, 'authenticated state writes must remain audited');

class StorageMock {
  constructor() { this._values = {}; }
  getItem(key) { return Object.prototype.hasOwnProperty.call(this._values, key) ? this._values[key] : null; }
  setItem(key, value) { this._values[key] = String(value); Object.defineProperty(this, key, { value: String(value), enumerable: true, configurable: true, writable: true }); }
  removeItem(key) { delete this._values[key]; delete this[key]; }
  clear() { Object.keys(this._values).forEach(key => this.removeItem(key)); }
}

class SharedState {
  constructor(storage) { this.version = 1; this.storage = { ...storage }; this.matches = []; }
  get() { return { version: this.version, storage: { ...this.storage } }; }
  put(version, storage) {
    this.matches.push(version);
    if (version !== this.version) return { status: 409, body: { error: 'version_conflict' } };
    this.version += 1;
    this.storage = { ...storage };
    return { status: 200, body: this.get() };
  }
}

const settle = () => new Promise(resolve => setImmediate(() => setImmediate(resolve)));

function browser(server) {
  class BrowserStorage extends StorageMock {}
  const localStorage = new BrowserStorage();
  const intervals = [];
  const alerts = [];
  const location = { reloads: 0, replaced: 0, reload() { this.reloads += 1; }, replace() { this.replaced += 1; } };
  class Xhr {
    open() {}
    send() { this.status = 200; this.responseText = JSON.stringify(server.get()); }
  }
  const context = {
    Storage: BrowserStorage, localStorage,
    XMLHttpRequest: Xhr,
    location,
    alert: message => alerts.push(message),
    fetch: async (url, options = {}) => {
      const result = options.method === 'PUT'
        ? server.put(Number(options.headers['if-match']), JSON.parse(options.body).storage)
        : { status: 200, body: server.get() };
      return { ok: result.status >= 200 && result.status < 300, status: result.status, json: async () => result.body };
    },
    setTimeout: fn => { queueMicrotask(fn); return 1; },
    clearTimeout: () => {},
    setInterval: fn => { intervals.push(fn); return intervals.length; },
    Object,
    Number,
    String,
    JSON,
    Error
  };
  vm.runInNewContext(match[1], context);
  return { localStorage, intervals, alerts, location };
}

(async () => {
  const server = new SharedState({ 'salon-budget-operations': '[100]' });
  const a = browser(server);
  const b = browser(server);

  a.localStorage.setItem('salon-budget-operations', '[101]');
  await settle();
  assert.equal(server.version, 2, 'Browser A write advances server version');

  a.localStorage.setItem('salon-budget-operations', '[102]');
  await settle();
  assert.deepEqual(server.matches, [1, 2], 'next Browser A write uses the returned version');
  assert.equal(server.version, 3);

  await b.intervals[0]();
  await settle();
  assert.equal(b.localStorage.getItem('salon-budget-operations'), '[102]', 'Browser B receives remote state through poll');
  assert.equal(b.location.reloads, 1, 'Browser B reloads after a safe remote refresh');

  const c = browser(server);
  const d = browser(server);
  c.localStorage.setItem('salon-budget-operations', '[103]');
  d.localStorage.setItem('salon-budget-operations', '[104]');
  await settle();
  assert.equal(server.version, 4, 'only the first concurrent write advances state');
  assert.deepEqual(server.matches.slice(-2), [3, 3], 'concurrent writes use the same version');
  assert.equal(d.localStorage.getItem('salon-budget-operations'), '[104]', 'conflicted local value is not silently overwritten');
  assert.equal(d.alerts.length, 1, 'Browser D receives a visible conflict');

  console.log('staging shared-state contract: PASS');
})().catch(error => { console.error(error); process.exit(1); });

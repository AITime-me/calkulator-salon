'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const folder = path.join(__dirname, 'analytics-data');
const target = path.join(folder, 'booking.json');
const query = fs.readFileSync(path.join(__dirname, 'read-booking.js'), 'utf8');
const run = spawnSync('docker', ['exec', '-i', 'tvoe-vremya-production-app', 'node', '-'],
  { input: query, encoding: 'utf8', timeout: 30000, maxBuffer: 30 * 1024 * 1024 });
if (run.status !== 0) throw Error('Не удалось обновить онлайн-запись; прежний снимок сохранён.');
const snapshot = JSON.parse(run.stdout);
if (snapshot.sourceId !== 'online-zapis-tv-production' || snapshot.schemaVersion !== 1 ||
    snapshot.status !== 'OK' || !Array.isArray(snapshot.services) || !Array.isArray(snapshot.visits) ||
    snapshot.rowCount !== snapshot.services.length + snapshot.visits.length) {
  throw Error('Некорректный снимок; прежние данные сохранены.');
}
fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
if (fs.existsSync(target)) {
  const previous = JSON.parse(fs.readFileSync(target, 'utf8'));
  snapshot.masterAliases = previous.masterAliases || {};
  snapshot.schema.masterAliases = ['calculationName', 'bookingName'];
}
const temporary = path.join(folder, 'booking.' + process.pid + '.tmp');
fs.writeFileSync(temporary, JSON.stringify(snapshot), { mode: 0o640, flag: 'wx' });
fs.renameSync(temporary, target);
console.log(JSON.stringify({
  sourceId: snapshot.sourceId, fetchedAt: snapshot.fetchedAt, status: snapshot.status,
  schemaVersion: snapshot.schemaVersion, rowCount: snapshot.rowCount,
}));

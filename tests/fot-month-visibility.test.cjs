const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const match = source.match(/function addOperation\(type, date, category, amount\) \{([\s\S]*?)\n    \}/);

assert.ok(match, 'addOperation must remain present');
assert.match(match[1], /operations\.push\(op\);[\s\S]*?saveOperations\(\);[\s\S]*?renderAll\(\);/, 'operation must save and re-render');
assert.doesNotMatch(match[1], /budgetMonthInput\.value\s*=/, 'adding an operation must not switch the selected budget month');

console.log('FOT month visibility contract: PASS');

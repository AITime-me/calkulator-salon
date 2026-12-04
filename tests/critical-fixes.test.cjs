'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

class LocalStorageMock {
  constructor(initial = {}) {
    this.values = new Map(Object.entries(initial));
  }

  get length() {
    return this.values.size;
  }

  key(index) {
    return Array.from(this.values.keys())[index] ?? null;
  }

  getItem(key) {
    return this.values.has(key) ? this.values.get(key) : null;
  }

  setItem(key, value) {
    this.values.set(String(key), String(value));
  }

  removeItem(key) {
    this.values.delete(key);
  }
}

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const scripts = Array.from(html.matchAll(/<script>([\s\S]*?)<\/script>/g), match => match[1]);
let source = scripts.at(-1).replace(/\s*init\(\);\s*$/, '');
source += `
  globalThis.__criticalFixes = {
    calculatePayroll,
    buildPayrollRevenueReconciliation,
    applyPayrollRevenueReconciliation,
    createBackupPayload,
    validateBackupPayload,
    restoreAppStorage,
    detachProcedureFromLegacyIncome,
    getCollapsibleContentElement,
    syncManagerFormFromData,
    setStashedPanel(blockId, panel) {
      collapsiblePanelStash[blockId] = panel;
    },
    setState(state) {
      operations = state.operations;
      payrollServiceEntries = state.payrollServiceEntries;
      payrollCosmeticsEntries = state.payrollCosmeticsEntries;
      payrollManager = state.payrollManager;
      payrollFixed = state.payrollFixed;
      payrollSettings = state.payrollSettings;
      payrollPosted = state.payrollPosted;
      employees = state.employees;
      procedures = state.procedures;
      promoProcedureEconomics = state.promoProcedureEconomics;
      collapsedBlocks = state.collapsedBlocks;
      activeTab = state.activeTab;
    }
  };
`;

const localStorage = new LocalStorageMock({
  'salon-budget-future-setting': 'future-value',
  'unrelated-key': 'must-stay'
});
const documentElement = {
  getAttribute(name) {
    return name === 'data-theme' ? 'dark' : null;
  },
  setAttribute() {}
};
const elementStub = {
  value: '',
  hidden: false,
  dataset: {},
  classList: { add() {}, remove() {}, toggle() {} },
  addEventListener() {},
  setAttribute() {},
  querySelectorAll() { return []; }
};
const missingElementIds = new Set();
const context = {
  console,
  localStorage,
  document: {
    documentElement,
    getElementById(id) { return missingElementIds.has(id) ? null : elementStub; },
    querySelector() { return elementStub; },
    querySelectorAll() { return []; }
  },
  window: {
    matchMedia() { return { matches: false }; },
    location: { reload() {} }
  },
  alert() {},
  confirm() { return true; },
  Blob,
  URL,
  FileReader: class {}
};
vm.createContext(context);
vm.runInContext(source, context);

const api = context.__criticalFixes;
const operations = [
  { id: 'cash-services', type: 'income', date: '2026-07-05', category: 'Услуги', amount: 31000 },
  { id: 'cash-cosmetics', type: 'income', date: '2026-07-06', category: 'Косметика', amount: 9000 },
  { id: 'expense-services', type: 'expense', date: '2026-07-07', category: 'Услуги', amount: 5000 },
  { id: 'other-month', type: 'income', date: '2026-08-01', category: 'Услуги', amount: 7000 }
];
const serviceRows = [
  { id: 'procedure-1', date: '2026-07-10', serviceRevenue: 25000, masterPayout: 10000 }
];
api.setState({
  operations,
  payrollServiceEntries: serviceRows,
  payrollCosmeticsEntries: [],
  payrollManager: {
    '2026-07': { name: 'Лариса', shifts: 5, shiftRate: 1200, revenuePercent: 10 }
  },
  payrollFixed: {},
  payrollSettings: {
    cosmeticsPercent: 10,
    managerShiftRateDefault: 1200,
    managerPercentDefault: 10
  },
  payrollPosted: {},
  employees: [{ id: 'employee-1', name: 'Лариса', role: 'manager', isActive: true }],
  procedures: [{ id: 'directory-procedure', name: 'Процедура', group: 'Группа', isActive: true }],
  promoProcedureEconomics: [{ id: 'promo-1', procedureName: 'Процедура' }],
  collapsedBlocks: { payrollManager: false },
  activeTab: 'salaries'
});

const payroll = api.calculatePayroll('2026-07');
assert.equal(payroll.cashServiceRevenue, 31000, 'manager base must use service income operations only');
assert.equal(payroll.procedureRevenue, 25000, 'procedure control total must use payroll rows');
assert.equal(payroll.revenueDifference, 6000);
assert.equal(payroll.managerShiftPay, 6000);
assert.equal(payroll.managerPercentPay, 500, '31000 × 10% / 31 days × 5 shifts');
assert.equal(payroll.managerTotal, 6500);

api.setState({
  operations: [
    { id: 'separate-services-income', type: 'income', date: '2026-09-09', category: 'Услуги', amount: 2000 }
  ],
  payrollServiceEntries: [
    { id: 'csv-1', date: '2026-09-10', procedure: 'Процедура 1', master: 'Мастер 1', serviceRevenue: 100000, masterPayout: 50000 },
    { id: 'csv-2', date: '2026-09-11', procedure: 'Процедура 2', master: 'Мастер 2', serviceRevenue: 156400, masterPayout: 59260 }
  ],
  payrollCosmeticsEntries: [],
  payrollManager: {
    '2026-09': { name: 'Лариса', shifts: 17, shiftRate: 1200, revenuePercent: 10 }
  },
  payrollFixed: {},
  payrollSettings: { cosmeticsPercent: 10, managerShiftRateDefault: 1200, managerPercentDefault: 10 },
  payrollPosted: {},
  employees: [], procedures: [], promoProcedureEconomics: [], collapsedBlocks: {}, activeTab: 'salaries'
});

const reconciliationPreview = api.buildPayrollRevenueReconciliation('2026-09');
assert.equal(reconciliationPreview.entries.length, 2, 'both historical CSV rows need a linked income');
assert.equal(reconciliationPreview.revenue, 256400, 'only CSV revenue is prepared for backfill');
const reconciliation = api.applyPayrollRevenueReconciliation('2026-09');
assert.equal(reconciliation.incomeOperations.length, 2);
const reconciledPayroll = api.calculatePayroll('2026-09');
assert.equal(reconciledPayroll.cashServiceRevenue, 258400, 'separate 2,000 ₽ operation remains in manager base');
assert.ok(Math.abs(reconciledPayroll.managerPercentPay - 14642.666666666666) < 0.001);
assert.equal(api.buildPayrollRevenueReconciliation('2026-09').incomeOperations.length, 0, 'second reconciliation is idempotent');

const legacyEntry = { ...serviceRows[0], linkedIncomeOperationId: 'cash-services' };
api.detachProcedureFromLegacyIncome(legacyEntry);
assert.equal(legacyEntry.linkedIncomeOperationId, undefined);
assert.equal(operations.length, 4, 'detaching payroll row must not delete cash operations');

const payload = api.createBackupPayload();
assert.equal(payload.format, 'salon-budget-backup');
assert.equal(payload.version, 2);
assert.equal(payload.storage['salon-budget-future-setting'], 'future-value');
[
  'salon-budget-operations',
  'salon-budget-payroll-service-entries',
  'salon-budget-payroll-cosmetics-entries',
  'salon-budget-payroll-manager',
  'salon-budget-payroll-fixed',
  'salon-budget-payroll-settings',
  'salon-budget-payroll-posted',
  'salon-budget-employees',
  'salon-budget-procedures',
  'salon-budget-promo-procedure-economics',
  'salon-budget-collapsed-blocks',
  'salon-budget-theme',
  'salon-budget-active-tab'
].forEach(key => assert.equal(typeof payload.storage[key], 'string', `missing backup key: ${key}`));
assert.equal(api.validateBackupPayload(payload).valid, true);

const legacyResult = api.validateBackupPayload(operations);
assert.equal(legacyResult.valid, true);
assert.equal(legacyResult.legacy, true);
assert.equal(api.validateBackupPayload({ ...payload, version: 99 }).valid, false);
const incompleteStorage = { ...payload.storage };
delete incompleteStorage['salon-budget-payroll-settings'];
assert.equal(api.validateBackupPayload({ ...payload, storage: incompleteStorage }).valid, false);
assert.equal(api.validateBackupPayload({
  ...payload,
  storage: { ...payload.storage, 'foreign-key': 'value' }
}).valid, false);

localStorage.setItem('salon-budget-stale-setting', 'remove-me');
api.restoreAppStorage(payload.storage);
assert.equal(localStorage.getItem('salon-budget-stale-setting'), null);
assert.equal(localStorage.getItem('salon-budget-future-setting'), 'future-value');
assert.equal(localStorage.getItem('unrelated-key'), 'must-stay');

api.setState({
  operations,
  payrollServiceEntries: serviceRows,
  payrollCosmeticsEntries: [],
  payrollManager: { '2026-07': { name: 'Лариса', shifts: 5, shiftRate: 1200, revenuePercent: 10 } },
  payrollFixed: {},
  payrollSettings: { cosmeticsPercent: 10, managerShiftRateDefault: 1200, managerPercentDefault: 10 },
  payrollPosted: {},
  employees: [{ id: 'employee-1', name: 'Лариса', role: 'manager', isActive: true }],
  procedures: [{ id: 'directory-procedure', name: 'Процедура', group: 'Группа', isActive: true }],
  promoProcedureEconomics: [{ id: 'promo-1', procedureName: 'Процедура' }],
  collapsedBlocks: { payrollManager: false }, activeTab: 'salaries'
});

const stashedManagerInputs = {
  '#pm-name': { value: '' },
  '#pm-shifts': { value: '' },
  '#pm-shift-rate': { value: '' },
  '#pm-percent': { value: '' }
};
const stashedCleaningInput = { value: '' };
api.setStashedPanel('payrollManager', {
  querySelector(selector) { return stashedManagerInputs[selector] || null; }
});
api.setStashedPanel('payrollCleaning', {
  querySelector(selector) { return selector === '#pf-cleaning' ? stashedCleaningInput : null; }
});
['pm-name', 'pm-shifts', 'pm-shift-rate', 'pm-percent', 'pf-cleaning']
  .forEach(id => missingElementIds.add(id));
elementStub.value = '2026-07';
api.syncManagerFormFromData();
assert.equal(stashedManagerInputs['#pm-name'].value, 'Лариса');
assert.equal(stashedManagerInputs['#pm-shifts'].value, 5);
assert.equal(stashedManagerInputs['#pm-shift-rate'].value, 1200);
assert.equal(stashedManagerInputs['#pm-percent'].value, 10);
assert.equal(stashedCleaningInput.value, '');

console.log('critical fixes tests: ok');

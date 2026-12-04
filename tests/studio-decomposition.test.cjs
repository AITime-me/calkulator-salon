const test = require('node:test');
const assert = require('node:assert/strict');
const { analyze, scenario, paymentLinks, journalName } = require('../analytics/decomposition');
const { money } = require('../analytics/core');

function fixture(settings = {}) {
  const date = '2030-05-14';
  const entries = [
    { id: 'e1', date, master: 'Первый', procedure: 'Массаж', serviceRevenue: 1000, masterPayout: 300 },
    { id: 'e2', date, master: 'Второй', procedure: 'Массаж', serviceRevenue: 1000, masterPayout: 400 },
    { id: 'e3', date, master: 'Первый', procedure: 'Уход', serviceRevenue: 1000, masterPayout: 200, linkedIncomeOperationId: 'cash' },
    { id: 'e4', date, master: 'Первый', procedure: 'Массаж', serviceRevenue: 0, masterPayout: 50 },
  ];
  const operations = [
    { id: 'cash', type: 'income', category: 'Услуги', amount: 1000, date },
    { type: 'expense', category: 'Материалы', description: 'Общие расходники', amount: 200, date },
    { type: 'expense', category: 'Эквайринг', amount: 30, date },
  ];
  const payroll = () => ({ total: 1200, mastersTotal: 950, cosmeticsTotal: 0, cashServiceRevenue: 2900,
    managerPercentPay: 145, managerShiftPay: 100, cleaningTotal: 5,
    managerDaysInMonth: 30, managerShifts: 15, managerRevenuePercent: 10, managerShiftRate: 100/15 });
  const source = { services: [{ id: 'massage', name: 'Массаж', price: 1100, minutes: 45 }, { id: 'care', name: 'Уход' }],
    visits: [{ id: 'v1', date, serviceId: 'massage', master: 'Первый', minutes: 60 }] };
  const adapter = {
    data: () => ({ entries, operations, directory: [], aliases: { 'рм': 'массаж' }, payroll }),
    summary: () => ({ totalIncome: 2900, totalWithRent: 1600, fot: 1150, netProfit: 1300 }),
    lastDay: () => '2030-05-31',
  };
  return { entries, operations, period: analyze(adapter, '2030-05', source, settings) };
}

test('payroll and purchases are allocated once; unpriced visits stay in reconciliation', () => {
  const { period } = fixture();
  assert.equal(period.supplies.paid, 200);
  assert.equal(period.variable, 175);
  assert.equal(period.overhead, 325);
  assert.equal(period.fullModelProfit, 1350);
  assert.equal(period.fullModelProfit + period.postedDifference + period.revenueDifference, 1300);
  assert.equal(period.total().unpricedCount, 1);
  assert.equal(period.total().unpricedMaterials, 50);
  assert.equal(period.total().unpricedPayout, 50);
  const massage = period.view().find(row => row.id === 'massage');
  assert.equal(massage.materials, 100);
  assert.equal(money(massage.limit), 483.33);
  assert.equal(massage.duration, 45);
  const master = period.view('первый').find(row => row.id === 'massage');
  assert.equal(master.payout, 300);
  assert.equal(master.duration, 60);
  assert.equal(master.overhead * 2, massage.overhead);
  const care = period.view().find(row => row.id === 'care');
  assert.equal(care.perHour, null);
  assert.ok(care.profit > 0);
});

test('confirmed monthly material norm replaces the estimate, not the ledger', () => {
  const { period } = fixture({ norms: { '2030-05': { massage: 25 } } });
  assert.equal(period.view().find(row => row.id === 'massage').materials, 50);
  assert.equal(period.total().normsDelta, -50);
  assert.equal(period.supplies.paid, 200);
  assert.equal(period.fullModelProfit, 1350);
});

test('payment links refuse shared prepayments, and numbered aliases preserve distinct complexes', () => {
  const { entries, operations } = fixture();
  assert.equal(paymentLinks(entries, operations).count, 1);
  assert.equal(paymentLinks([...entries, { ...entries[0], linkedIncomeOperationId: 'cash' }], operations).count, 0);
  assert.equal(journalName('РМРМ №4 (оплач��н ранее)'), 'рм');
  assert.equal(journalName('РМ + БМ'), 'рм + бм');
});

test('price, volume and multi-service scenarios change only incremental costs', () => {
  const { period, entries, operations } = fixture();
  const baseline = JSON.stringify([entries, operations]);
  const [massage, care] = period.view().sort((a,b) => b.observed-a.observed);
  const settings = (base, price = base.check, count = base.observed) => ({ base,
    values: { price, count, materials: base.materialsPerSale, payMode: 'observed', duration: base.duration } });
  assert.equal(scenario(period, [settings(massage)]).profitDelta, 0);
  const higher = scenario(period, [settings(massage, 1200)]);
  assert.equal(money(higher.profitDelta), 376);
  assert.equal(money(higher.details[0].priceEven), 539.01);
  const extra = scenario(period, [settings(massage, 1000, 3)]);
  assert.equal(money(extra.profitDelta), 540);
  const both = scenario(period, [settings(massage, 1200), settings(care, 1200)], { ad: 80 });
  assert.equal(money(both.profitDelta), 484);
  assert.equal(both.fixedExtra, 80);
  assert.equal(both.hoursDelta, null);
  assert.equal(JSON.stringify([entries, operations]), baseline);
});

test('the unit contribution explains the monthly volume curve in each payment mode', () => {
  const { period } = fixture();
  const [base] = period.view().sort((a,b) => b.observed-a.observed);
  const calculate = (payMode, count, options, price = 1200) => scenario(period,
    [{ base, values: { price, count, materials: base.materialsPerSale, duration: 45,
      payMode, rate: 40, fixed: 300 } }], options).details[0];
  const first = calculate('percent', 1);
  const second = calculate('percent', 2);
  const tenth = calculate('percent', 10);
  assert.equal(second.payPerSale, 480);
  assert.equal(second.payout, 960);
  assert.equal(money(second.profit-first.profit), money(second.variablePerSale));
  assert.equal(money(tenth.profit-second.profit), money(8*second.variablePerSale));
  assert.equal(money(second.payPerSale + second.materials + second.managerPerSale +
    second.taxPerSale + second.acquiringPerSale + second.variablePerSale), second.price);
  assert.equal(calculate('fixed', 2, {}, 1400).payPerSale, 300);
  assert.equal(calculate('mixed', 2).payPerSale, 780);
  assert.equal(money(second.profit-calculate('percent', 2, { ad: 100 }).profit), 100);
  assert.equal(calculate('percent', 2, { ad: 100 }).assignedAd, 100);
  assert.ok(first.positiveQty >= first.even);
});

(function (root) {
  'use strict';

  const normalize = value => String(value ?? '').normalize('NFKC').trim().toLowerCase()
    .replace(/ё/g, 'е').replace(/\s*\/\s*/g, ' / ').replace(/\s+/g, ' ');
  const num = value => {
    if (typeof value !== 'number' && typeof value !== 'string') return null;
    if (typeof value === 'string' && !value.trim()) return null;
    const parsed = Number(String(value).trim().replace(',', '.'));
    return Number.isFinite(parsed) ? parsed : null;
  };
  const sum = values => values.reduce((total, value) => total + value, 0);
  const money = value => Math.round(value * 100) / 100;
  const ratio = (amount, base) => amount != null && base > 0 ? amount / base : null;
  const average = values => values.length ? sum(values) / values.length : null;
  const change = (current, previous) => current != null && previous != null ? current - previous : null;

  function shiftMonth(month, offset) {
    const [year, number] = month.split('-').map(Number);
    return new Date(Date.UTC(year, number - 1 + offset, 1)).toISOString().slice(0, 7);
  }

  function serviceIndex(catalog, directory, aliases = {}, mappings = {}) {
    const ids = new Map();
    const bookingNames = new Map();
    const directoryNames = new Map();
    const add = (map, value, id) => {
      const key = normalize(value);
      if (!key) return;
      const matches = map.get(key) ?? new Set();
      matches.add(id);
      map.set(key, matches);
    };
    for (const row of catalog) {
      ids.set(row.id, row);
      add(bookingNames, row.name, row.id);
      add(bookingNames, row.internalName, row.id);
      for (const synonym of row.synonyms ?? []) add(bookingNames, synonym, row.id);
    }
    for (const row of directory) {
      const id = 'directory:' + row.id;
      ids.set(id, { id, name: row.name, category: row.group, active: row.isActive });
      add(directoryNames, row.name, id);
    }

    function resolve(value) {
      if (ids.has(value)) return { service: ids.get(value) };
      const key = normalize(value);
      if (Object.hasOwn(mappings,key) && ids.has(mappings[key])) return { service: ids.get(mappings[key]) };
      const alias = normalize(aliases[key]);
      const names = [key, alias].filter(Boolean);
      const pattern = key.includes('�') && key.replace(/�/gu,'').length>=12
        ? new RegExp('^'+key.split(/�+/u).map(part=>part.replace(/[.*+?^$${}()|[\]\\]/g,'\\$&')).join('.{1,8}')+'$','u')
        : null;
      const repaired = pattern ? new Set([...bookingNames].filter(([label])=>pattern.test(label)).flatMap(([,ids])=>[...ids])) : null;
      const booking = names.map(name => bookingNames.get(name)).find(Boolean) ?? (repaired?.size ? repaired : null);
      const local = names.map(name => directoryNames.get(name)).find(Boolean);
      const matches = booking ?? local;
      if (!matches) return { issue: 'no_match' };
      if (matches.size !== 1) return { issue: 'ambiguous' };
      return { service: ids.get([...matches][0]) };
    }
    return { resolve, ids };
  }

  function unitRows({ entries, visits, index, from, to, master = '', category = '', costs = {}, masterAliases = {} }) {
    const masterKey = value => masterAliases[normalize(value)] ?? normalize(value);
    const selected = row => row.date >= from && row.date <= to
      && (!master || masterKey(row.master) === master);
    const grouped = new Map();
    function group(service, label) {
      const id = service?.id ?? 'unmatched:' + normalize(label);
      if (!grouped.has(id)) grouped.set(id, {
        id, name: service?.name ?? (label || 'Услуга не указана'),
        category: service?.category || 'Без категории',
        manualPrice: num(costs[id]?.price), manualMinutes: num(costs[id]?.minutes),
        price: service?.active === false ? null : num(service?.price) ?? num(costs[id]?.price),
        priceFrom: service?.active === false ? null : num(service?.priceFrom),
        priceTo: service?.active === false ? null : num(service?.priceTo),
        standardMinutes: num(service?.minutes), confirmedVisits: [], payroll: [],
        mapped: Boolean(service),
      });
      return grouped.get(id);
    }
    const seenVisits = new Set();
    for (const visit of visits.filter(selected)) {
      if (seenVisits.has(visit.id)) continue;
      seenVisits.add(visit.id);
      group(index.ids.get(visit.serviceId), '').confirmedVisits.push(visit);
    }
    const seenEntries = new Set();
    for (const entry of entries.filter(selected)) {
      if (entry.id && seenEntries.has(entry.id)) continue;
      if (entry.id) seenEntries.add(entry.id);
      group(index.resolve(entry.procedure).service, entry.procedure).payroll.push(entry);
    }
    return [...grouped.values()].filter(row => !category || row.category === category).map(row => {
      const amounts = row.payroll.map(item => num(item.serviceRevenue));
      const payouts = row.payroll.map(item => num(item.masterPayout));
      const priced = amounts.filter(amount => amount > 0);
      const knownPayouts = payouts.filter(amount => amount != null && amount >= 0);
      const revenue = priced.length ? money(sum(priced)) : null;
      const payrollTotal = knownPayouts.length ? money(sum(knownPayouts)) : null;
      const completeRevenue = priced.length > 0 && priced.length === row.payroll.length;
      const completePayroll = knownPayouts.length > 0 && knownPayouts.length === row.payroll.length;
      const supply = num(costs[row.id]?.materials);
      const other = num(costs[row.id]?.other);
      const costsComplete = supply != null && other != null;
      const direct = costsComplete && completePayroll
        ? money(payrollTotal + (supply + other) * row.payroll.length)
        : null;
      const margin = completeRevenue && direct != null ? money(revenue - direct) : null;
      const slot = item => item.date + '|' + masterKey(item.master);
      const visitGroups = new Map();
      for (const item of row.confirmedVisits) {
        const key = slot(item);
        if (!visitGroups.has(key)) visitGroups.set(key, []);
        visitGroups.get(key).push(num(item.minutes));
      }
      const payrollCounts = new Map();
      for (const item of row.payroll) payrollCounts.set(slot(item), (payrollCounts.get(slot(item)) ?? 0) + 1);
      const matchedMinutes = [...payrollCounts.entries()].flatMap(([key, count]) => {
        const minutes = visitGroups.get(key);
        return minutes?.length === count && minutes.every(value => value > 0) ? minutes : [];
      });
      const comparableHours = row.payroll.length && matchedMinutes.length === row.payroll.length
        ? sum(matchedMinutes) / 60 : null;
      const visitMinutes = row.confirmedVisits.map(visit => num(visit.minutes)).filter(value => value > 0);
      return { ...row, revenue, payrollTotal, direct, margin, percent: ratio(margin, revenue),
        unitMargin: ratio(margin, row.payroll.length), hourly: ratio(margin, comparableHours),
        check: ratio(revenue, priced.length), count: row.confirmedVisits.length || null,
        financeCount: row.payroll.length, unpriced: row.payroll.length - priced.length,
        duration: average(visitMinutes) ?? row.manualMinutes ?? row.standardMinutes, actualDurations: visitMinutes.length,
        matchedDurations: matchedMinutes.length, matchedMinutesSum:sum(matchedMinutes), materials: supply, other, completeRevenue, completePayroll,
        assessed: costsComplete,
        costQuality: costs[row.id]?.quality ?? null,
        contributionAfterPayroll: completeRevenue && completePayroll ? money(revenue - payrollTotal) : null };
    });
  }

  function expenseMonth(operations, summary, month, fotLabel, day = null) {
    const rows = operations.filter(row => row.date?.slice(0, 7) === month &&
      (day == null || Number(row.date.slice(8)) <= day));
    const categories = new Map();
    for (const row of rows) {
      if (row.type !== 'expense') continue;
      const name = row.category || 'Без категории';
      if (!categories.has(name)) categories.set(name, { amount: 0, rows: [] });
      const category = categories.get(name);
      category.rows.push(row);
      category.amount += num(row.amount) ?? 0;
    }
    if (day == null && (summary.fot > 0 || categories.has(fotLabel))) {
      categories.set(fotLabel, { rows: categories.get(fotLabel)?.rows ?? [], amount: summary.fot,
        calculated: summary.fotSource === 'preliminary' });
    }
    if (day != null) categories.delete(fotLabel);
    for (const value of categories.values()) value.amount = money(value.amount);
    return {
      month, known: rows.length > 0 || (day == null && summary.totalWithRent > 0),
      revenue: day == null ? summary.totalIncome : sum(rows.filter(row => row.type === 'income').map(row => num(row.amount) ?? 0)),
      amount: day == null ? summary.totalWithRent : sum([...categories.values()].map(row => row.amount)),
      categories,
    };
  }

  function expenseComparison(current, previous, history, budgets, procedureCounts) {
    const names = new Set([...current.categories.keys(), ...previous.categories.keys(),
      ...Object.keys(budgets)]);
    return [...names].map(name => {
      const data = current.categories.get(name);
      const amount = current.known ? data?.amount ?? 0 : null;
      const prev = previous.known ? previous.categories.get(name)?.amount ?? 0 : null;
      const totals = history.filter(period => period.known).map(period => period.categories.get(name)?.amount ?? 0);
      const hist = average(totals);
      const revShare = ratio(amount, current.revenue);
      const prevShare = ratio(prev, previous.revenue);
      const budget = budgets[name];
      const limit = budget?.type === 'percent' ? (current.revenue > 0 ? budget.value * current.revenue / 100 : null)
        : budget?.value ?? null;
      const delta = change(amount, prev);
      const shareDelta = change(revShare, prevShare);
      const signals = [];
      if (limit != null && amount > limit) signals.push('Выше лимита');
      if (prev > 0 && delta > 0 && delta / prev >= 0.20) signals.push('Рост к прошлому периоду');
      if (shareDelta >= 0.02) signals.push('Растёт доля в выручке');
      const trend = [...totals.slice(-2), amount];
      if (trend.length === 3 && trend[0] < trend[1] && trend[1] < trend[2]) signals.push('Рост три периода подряд');
      const oldOps = history.flatMap(period => period.categories.get(name)?.rows ?? []).map(row => num(row.amount)).filter(n => n > 0).sort((a, b) => a - b);
      const median = oldOps.length >= 4 ? oldOps[Math.floor(oldOps.length / 2)] : null;
      const unusual = (data?.rows ?? []).filter(row => median != null && num(row.amount) >= median * 3);
      if (unusual.length) signals.push('Крупная операция — сверить периодичность');
      const unit = ratio(amount, procedureCounts?.current);
      const prevUnit = ratio(prev, procedureCounts?.previous);
      if (prevUnit > 0 && unit > prevUnit * 1.1) signals.push('Рост в расчёте на визит');
      return {name, amount, prev, delta, percent: ratio(delta, prev), share: ratio(amount, current.amount),
        revShare, shareDelta, hist, historyDelta: change(amount, hist), limit, limitDelta: change(amount, limit),
        signals, data, unusual, unit, prevUnit};
    });
  }

  function scenario(input) {
    const { price, quantity, fixedPay, materials, other, rate, minutes } = input;
    if ([price, quantity, fixedPay, materials, other, rate].some(value => typeof value !== 'number' || !Number.isFinite(value) || value < 0) || rate > 1) return null;
    const revenue = price * quantity;
    const costs = (price * rate + fixedPay + materials + other) * quantity;
    const margin = revenue - costs;
    return { revenue, costs, margin, unit: price * (1-rate) - fixedPay - materials - other,
      percent: ratio(margin, revenue), hourly: ratio(margin, minutes > 0 ? minutes * quantity / 60 : null) };
  }

  function targetPrice({fixedPay, materials, other, rate, target, mode}) {
    if ([fixedPay, materials, other, rate].some(value => typeof value !== 'number' || !Number.isFinite(value) || value < 0)
        || typeof target !== 'number' || !Number.isFinite(target)) return null;
    const denominator = 1 - rate - (mode === 'percent' ? target : 0);
    const numerator = fixedPay + materials + other + (mode === 'amount' ? target : 0);
    if (denominator <= 0) return null;
    const price = Math.ceil((numerator / denominator) * 100 - 1e-8) / 100;
    return price >= 0 ? price : null;
  }

  function breakEvenQuantity(baselineMargin, unit) {
    return baselineMargin >= 0 && unit > 0 ? Math.ceil(baselineMargin / unit - 1e-8) : null;
  }

  function parseCSV(source) {
    const text = source.replace(/^\uFEFF/, '');
    const separator = text.split(/\r?\n/, 1)[0].includes(';') ? ';' : ',';
    let field = '', quoted = false, row = [];
    const rows = [];
    for (let i = 0; i < text.length; i++) {
      const char = text[i];
      if (char === '"') {
        if (quoted && text[i + 1] === '"') { field += '"'; i++; }
        else quoted = !quoted;
      } else if (!quoted && (char === separator || char === '\n' || char === '\r')) {
        row.push(field.trim()); field = '';
        if (char !== separator) { rows.push(row); row = []; if (char === '\r' && text[i + 1] === '\n') i++; }
      } else field += char;
    }
    if (quoted) throw Error('Незакрытые кавычки в таблице.');
    row.push(field.trim());
    if (row.some(Boolean)) rows.push(row);
    return rows.filter(items => items.some(Boolean));
  }

  const importHeader = ['Услуга', 'Материалы', 'Другие прямые', 'Статус'];
  function previewImport(rows, index, previous) {
    const [header, ...body] = rows;
    if (!header || importHeader.some((value, i) => normalize(header[i]) !== normalize(value))) {
      throw Error('Заголовки не совпали с шаблоном.');
    }
    const seen = new Set();
    return body.map(([label, material, other, quality], i) => {
      const {service, issue} = index.resolve(label);
      const materials = num(material);
      const extra = num(other);
      let error = null;
      if (!service) error = issue === 'ambiguous' ? 'Несколько совпадений: укажите ID услуги' : 'Услуга не найдена';
      else if (seen.has(service.id)) error = 'Услуга повторяется в файле';
      else if ((String(material ?? '').trim() && (materials == null || materials < 0)) ||
        (String(other ?? '').trim() && (extra == null || extra < 0)) || (materials == null && extra == null)) error = 'Укажите хотя бы одну неотрицательную сумму';
      else if (!['факт', 'оценка'].includes(normalize(quality))) error = 'Статус: «факт» или «оценка»';
      if (service) seen.add(service.id);
      const prior = service ? previous[service.id] : null;
      return { line: i + 2, label, service, prior, error, value: { materials: materials ?? prior?.materials ?? null,
        other: extra ?? prior?.other ?? null, price: prior?.price ?? null, minutes: prior?.minutes ?? null, quality: (materials == null || extra == null) && prior?.quality === 'оценка' ? 'оценка' : normalize(quality) } };
    });
  }

  const api = { normalize, num, sum, money, ratio, shiftMonth, serviceIndex, unitRows, expenseMonth,
    expenseComparison, scenario, targetPrice, breakEvenQuantity, parseCSV, previewImport, importHeader };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.StudioAnalysisCore = api;
})(globalThis);

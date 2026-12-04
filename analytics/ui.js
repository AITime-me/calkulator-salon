(function (root) {
  'use strict';
  const core = root.StudioAnalysisCore;
  const fmt = new Intl.NumberFormat('ru-RU', {maximumFractionDigits: 2});
  const rub = new Intl.NumberFormat('ru-RU', {style:'currency', currency:'RUB', maximumFractionDigits:2, minimumFractionDigits:0});
  const serviceKey = 'salon-budget-studio-analysis';
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;',
  }[char]));
  const cash = value => value == null ? '—' : rub.format(value);
  const number = value => value == null ? '—' : fmt.format(value);
  const percent = value => value == null ? '—' : fmt.format(value * 100) + '%';
  const points = value => value == null ? '—' : fmt.format(value * 100) + ' п. п.';
  const field = (label, element) => '<label>' + label + element + '</label>';
  const option = (value, label, selected) => '<option value="' + escape(value) + '"' +
    (value === selected ? ' selected' : '') + '>' + escape(label) + '</option>';
  const metrics = items => '<div class="sa-metrics">' + items.map(([label, value]) =>
    '<div><span>' + label + '</span><strong>' + value + '</strong></div>').join('') + '</div>';
  const isDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value);
  const today = () => new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Yekaterinburg',
    year:'numeric', month:'2-digit', day:'2-digit'}).format(new Date());

  function setup(adapter) {
    const unit = document.getElementById('studio-unit');
    const expenses = document.getElementById('studio-expenses');
    if (!unit || !expenses) return () => {};
    const state = { month: '', start:'', end:'', master:'', category:'', selected:'',
      unitSort:'revenue', expenseSort:'amount', unitDirection:-1, expenseDirection:-1,
      expenseMonth:'', expenseDetails:null, chartCats:[], compare:false, segment:'all' };
    let source = {services:[], visits:[], status:'UNAVAILABLE'};
    const masterKey = value => source.masterAliases?.[core.normalize(value)] ?? core.normalize(value);
    let importRows = null;
    let workbookScript = null;
    let loadedSource = false;
    const forms = new Map();

    function stored() {
      try { return JSON.parse(localStorage.getItem(serviceKey)) || {}; }
      catch { return {}; }
    }
    function store(part, changes) {
      const current = stored();
      const updated = {...current, [part]: {...current[part], ...changes}};
      localStorage.setItem(serviceKey, JSON.stringify(updated));
    }
    function col(label,key,section) {
      const active = state[section+'Sort'] === key;
      return '<th scope="col"' + (active ? ' aria-sort="' + (state[section+'Direction'] < 0 ? 'descending' : 'ascending') + '"' : '') +
        '><button class="sa-sort" data-sort="' + key + '" data-section="'+ section +'">' + label +
        (active ? (state[section+'Direction'] < 0 ? ' ↓' : ' ↑') : '') + '</button></th>';
    }
    function sortRows(rows, section) {
      const key = state[section+'Sort'], direction = state[section+'Direction'];
      return [...rows].sort((a,b) => {
        if (a[key] == null || b[key] == null) return a[key] == null ? (b[key] == null ? 0 : 1) : -1;
        return direction * (typeof a[key] === 'string' ? a[key].localeCompare(b[key], 'ru') : a[key]-b[key]);
      });
    }
    function monthOptions(months, selected) {
      return months.map(month => option(month, adapter.monthLabel(month), selected)).join('');
    }
    function barChart(canvasTitle, rows, format) {
      if (!rows.length) return '<p class="sa-muted">Нет данных для графика.</p>';
      const max = Math.max(1, ...rows.map(row => Math.abs(row[1] ?? 0)));
      return '<figure class="sa-chart"><figcaption>' + canvasTitle + '</figcaption><ul>' + rows.map(([label,value]) =>
        '<li><span>' + escape(label) + '</span><div class="sa-bar" aria-hidden="true"><i class="' + (value < 0 ? 'sa-negative' : '') +
        '" style="width:' + (100 * Math.abs(value ?? 0) / max) + '%"></i></div><b>' + format(value) + '</b></li>').join('') + '</ul></figure>';
    }
    function range(month) {
      return [month + '-01', month === today().slice(0,7) ? today() : adapter.lastDay(month)];
    }
    function sources() {
      const stamp = source.fetchedAt ? new Intl.DateTimeFormat('ru-RU',{dateStyle:'short', timeStyle:'short',
        timeZone:'Asia/Yekaterinburg'}).format(new Date(source.fetchedAt)) + ' Курган' : 'нет снимка';
      return '<details class="sa-note"><summary>Источники и ограничения</summary><p>Журнал начислений: суммы услуг и выплаты, не кассовые поступления. Строка без суммы (например, визит по ранее оплаченному абонементу) остаётся без подтверждённой выручки, а выплата учитывается. Кассу и журнал не складываем. Прямые затраты считаются только при заполненных материалах и прочих затратах. Стоимость закупки не является расходом материалов на визит.</p>' +
        '<p>«Онлайн-запись»: прайс, завершённые визиты и длительность; снимок ' + escape(stamp) +
        '. Длительность из прайса — ориентир. Доход на час выводится только при покрытии строк начислений визитами той же услуги, мастера и даты. CRM не используется как источник оказанных услуг или оплат. Оценки акции не подставляются в факт.</p></details>';
    }
    function lineup(rows) {
      const comparable = rows.filter(row => row.margin != null && row.percent != null).sort((a,b) => a.percent-b.percent);
      const full = [...comparable].sort((a,b) => b.margin-a.margin);
      const attention = [];
      if (full[0]) attention.push('Наибольший вклад: ' + escape(full[0].name));
      if (comparable.length > 1) attention.push('Наименьшая маржинальность: ' + escape(comparable[0].name),
        'Наибольшая: ' + escape(comparable.at(-1).name));
      const byHours = comparable.filter(row => row.hourly != null).sort((a,b) => a.hourly-b.hourly);
      if (byHours[0]) attention.push('Меньше дохода на час: ' + escape(byHours[0].name));
      const volume = [...comparable].sort((a,b) => (b.count ?? b.financeCount) - (a.count ?? a.financeCount));
      const popular = volume.slice(0, Math.ceil(volume.length / 2)).find(row => comparable.indexOf(row) < comparable.length / 2);
      if (popular && comparable.length > 2) attention.push('Высокий объём, низкая маржинальность: ' + escape(popular.name));
      return attention.length ? '<ul class="sa-signals">' + attention.map(a => '<li>' + a + '</li>').join('') + '</ul>' : '';
    }
    function renderUnit(months) {
      if (!months.length) { unit.innerHTML = '<p>Нет операций или визитов.</p>'; return; }
      const month = state.month || months.at(-1);
      const [defaultFrom, defaultTo] = range(month);
      const from = state.start || defaultFrom, to = state.end || defaultTo;
      const input = adapter.data();
      const index = core.serviceIndex(source.services, input.directory, input.aliases, stored().mappings);
      const filters = { entries:input.entries, visits:source.visits, index, from, to, costs:stored().costs || {}, masterAliases:source.masterAliases };
      const allRows = isDate(from) && isDate(to) && from <= to ? core.unitRows(filters) : [];
      const grouped = core.unitRows({...filters, master:state.master, category:state.category});
      const rows = from > to ? [] : sortRows(grouped.filter(row => state.segment === 'all' ||
        (state.segment === 'negative' && row.margin < 0) || (state.segment === 'missing' && row.margin == null)), 'unit');
      const monthsInRange = months.filter(m => m >= from.slice(0,7) && m <= to.slice(0,7));
      const management = monthsInRange.length === 1 && from === defaultFrom && to === defaultTo ? adapter.summary(month) : null;
      const liveRevenue = core.sum(grouped.map(row => row.revenue ?? 0));
      const livePayroll = core.sum(grouped.map(row => row.payrollTotal ?? 0));
      const reliable = grouped.filter(row => row.margin != null);
      const totalMargin = reliable.length && reliable.length === grouped.length ? core.sum(reliable.map(row => row.margin)) : null;
      const masterSet = [...new Set([...input.entries, ...source.visits].map(item => item.master).filter(Boolean))]
        .filter((name, i, list) => list.findIndex(other => masterKey(other)===masterKey(name))===i)
        .sort((a,b) => a.localeCompare(b,'ru'));
      const compareFrom = new Date(from + 'T00:00:00Z'), compareTo = new Date(to + 'T00:00:00Z');
      const span = compareTo - compareFrom + 86400000;
      let comparison = new Map(), comparisonLabel = '';
      if (state.compare && span > 0) {
        const fullMonth = from === month + '-01' && to === adapter.lastDay(month);
        const recent = core.shiftMonth(month,-1);
        const prevFrom = fullMonth ? recent+'-01' : new Date(+compareFrom-span).toISOString().slice(0,10);
        const prevTo = fullMonth ? adapter.lastDay(recent) : new Date(+compareFrom-86400000).toISOString().slice(0,10);
        comparison = new Map(core.unitRows({...filters, from:prevFrom,to:prevTo,master:state.master,category:state.category}).map(row => [row.id,row]));
        comparisonLabel = escape(prevFrom+' — '+prevTo);
      }
      unit.innerHTML = '<section class="card sa-panel"><div class="sa-head"><div><h2>Юнит-экономика</h2>' +
        '<p>Визиты, суммы услуг и доходность — без подстановки неизвестных затрат.</p></div></div>' +
        '<div class="sa-filters">' +
        field('Месяц','<select data-field="month">' + monthOptions(months,month) + '</select>') +
        field('С','<input type="date" data-field="start" value="'+escape(from)+'">') + field('По','<input type="date" data-field="end" value="'+escape(to)+'">') +
        field('Мастер','<select data-field="master">'+option('','Все мастера',state.master)+masterSet.map(name=>option(masterKey(name),name,state.master)).join('')+'</select>') +
        field('Категория','<select data-field="category">'+option('','Все категории',state.category)+[...new Set(allRows.map(row=>row.category))].sort()
          .map(name=>option(name,name,state.category)).join('')+'</select>') +
        field('Показать','<select data-field="segment">'+[['all','Все услуги'],['negative','Отрицательный доход'],['missing','Не хватает данных']]
          .map(([id,name])=>option(id,name,state.segment)).join('')+'</select>') +
        '<label class="sa-check"><input type="checkbox" data-field="compare"'+(state.compare?' checked':'')+'> Сравнить</label></div>' +
        metrics([['Завершённые визиты',number(grouped.length && source.status==='OK' ? core.sum(grouped.map(r=>r.count??0)):null)],
          ['Сумма по журналу',cash(grouped.some(row=>row.revenue!=null)?liveRevenue:null)],
          ['Выплаты мастерам',cash(grouped.some(row=>row.payrollTotal!=null)?livePayroll:null)],
          ['Маржинальный доход',cash(totalMargin)]]) +
        (management && !state.master && !state.category ?
          '<p class="sa-muted">Сверка: поступления по сводке '+cash(management.totalIncome)+
          '; разница «журнал − касса» '+cash(liveRevenue-management.totalIncome)+'. Это разные основания учёта.</p>' : '') +
        lineup(grouped) + (comparisonLabel ? '<p class="sa-muted">Предыдущий период: '+comparisonLabel+'</p>' : '') +
        '<div id="sa-service-detail"></div>'+renderScenario(grouped,management,management?input.payroll(month):null)+
        '<details class="sa-note" id="sa-import"'+(importRows?' open':'')+'><summary>Недостающие затраты · ввод и импорт</summary>'+
        '<p>В открытой услуге суммы можно указать вручную. Для списка услуг загрузите CSV или XLSX. Пустая ячейка не удаляет прежнее значение; ноль вводится явно.</p>'+
        '<button type="button" class="sa-button" data-template>Скачать шаблон CSV</button> '+
        '<input type="file" id="sa-upload" aria-label="Файл затрат" accept=".csv,.xlsx"> <span id="sa-import-message" role="status"></span>'+
        '<div id="sa-import-preview"></div></details>'+
        '<div tabindex="0" class="sa-table-wrap" role="region" aria-label="Таблица юнит-экономики"><table><thead><tr>' +
        [['Услуга','name'],['Прайс','price'],['Средний чек','check'],['Визиты','count'],['Сумма услуг','revenue'],
          ['Прямые затраты','direct'],['МД / услугу','unitMargin'],['Маржинальность','percent'],['МД всего','margin'],
          ['Минуты','duration'],['МД / час','hourly']].map(([label,key])=>col(label,key,'unit')).join('')+
        (state.compare?'<th>Δ суммы услуг</th><th>Δ МД</th>':'')+'</tr></thead><tbody>'+
        rows.map(row=>{
          const prior = comparison.get(row.id);
          const price = row.price != null ? cash(row.price)+(row.manualPrice===row.price?' · вручную':'') : row.priceFrom != null ?
            'от '+cash(row.priceFrom)+(row.priceTo!=null?' до '+cash(row.priceTo):'') : '—';
          return '<tr class="'+(row.margin!=null&&row.margin<0?'sa-loss':'')+'"><th scope="row"><button class="sa-link" data-service="'+escape(row.id)+'">'+escape(row.name)+'</button>'+
            (!row.mapped?'<small>Не сопоставлено</small>':'')+(row.margin==null?'<small>МД не рассчитан</small>':'')+
            (row.costQuality==='оценка'&&row.margin!=null?'<small>Оценка</small>':'')+
            '</th><td>'+price+'</td><td>'+cash(row.check)+'</td><td>'+number(row.count)+'</td><td>'+cash(row.revenue)+
            '</td><td>'+cash(row.direct)+'</td><td>'+cash(row.unitMargin)+'</td><td>'+percent(row.percent)+'</td><td>'+cash(row.margin)+
            '</td><td>'+number(row.duration)+(row.duration!=null&&!row.actualDurations?(row.manualMinutes===row.duration?' · вручную':' · прайс'):'')+'</td><td>'+cash(row.hourly)+'</td>'+
            (state.compare?'<td>'+cash(prior?.revenue!=null&&row.revenue!=null?row.revenue-prior.revenue:null)+'</td><td>'+
              cash(prior?.margin!=null&&row.margin!=null?row.margin-prior.margin:null)+'</td>':'')+'</tr>';
        }).join('')+'</tbody></table></div>' +(rows.length?'':'<p class="sa-muted">Нет услуг в выбранном периоде или фильтре.</p>')+
        '<div class="sa-charts">'+barChart('Визиты · лидеры',sortRows(grouped,'unit').filter(r=>r.count!=null).sort((a,b)=>b.count-a.count).slice(0,5).map(r=>[r.name,r.count]),number)+
        barChart('Маржинальный доход · услуги с данными',reliable.sort((a,b)=>b.margin-a.margin).slice(0,5).map(r=>[r.name,r.margin]),cash)+
        barChart('Часы процедур · по записанным длительностям',grouped.map(r=>[r.name,core.sum(r.confirmedVisits.map(v=>core.num(v.minutes)??0))/60])
          .filter(([,hours])=>hours>0).sort((a,b)=>b[1]-a[1]).slice(0,5),number)+'</div>'+
        sources()+'</section>';
      const service = grouped.find(row=>row.id===state.selected);
      if (service) renderService(service,input.promo,index);
      if (importRows) showImport(importRows,index);
      const recalc = unit.querySelector('#sa-scenario');
      if (recalc) updateScenario(recalc);
    }

    function renderService(row, promo, index) {
      const box = unit.querySelector('#sa-service-detail');
      const reference = promo.find(item=>core.normalize(item.procedureName)===core.normalize(row.name));
      box.innerHTML = '<section class="sa-detail"><h3>'+escape(row.name)+'</h3>'+
        metrics([['Строки журнала',number(row.financeCount)],['Без цены визита',number(row.unpriced)],
          ['Выплаты мастерам',cash(row.payrollTotal)],['После выплат, до прочих затрат',cash(row.contributionAfterPayroll)]])+
        '<p>Визитов с длительностью: '+number(row.actualDurations)+'. Совпало со строками журнала по дате, мастеру и услуге: '+number(row.matchedDurations)+'.</p>'+
        (reference?'<p class="sa-muted">Справочник акций: '+(reference.basePrice>0?cash(reference.basePrice)+' за услугу · ':'')+(reference.profitMode==='fixed'?cash(reference.fixedProfit):number(reference.profitPercent)+'%')+' — правило оценки, не фактическая себестоимость.</p>':'')+
        (row.mapped?'<form id="sa-cost-form" class="sa-filters" data-id="'+escape(row.id)+'">'+
          field('Материалы / услугу, ₽','<input name="materials" type="number" min="0" step=".01" value="'+(row.materials??'')+'">')+
          field('Прочие прямые / услугу, ₽','<input name="other" type="number" min="0" step=".01" value="'+(row.other??'')+'">')+
          field('Уточнённая цена, ₽','<input name="price" type="number" min="0" step=".01" value="'+(row.manualPrice??'')+'">')+
          field('Уточнённая длительность, мин','<input name="minutes" type="number" min="1" step="1" value="'+(row.manualMinutes??'')+'">')+
          field('Качество','<select name="quality">'+option('факт','Подтверждено',row.costQuality??'оценка')+option('оценка','Оценка',row.costQuality??'оценка')+'</select>')+
          '<button class="sa-button">Сохранить затраты</button></form>':'<p>Для ввода затрат сначала сопоставьте услугу со справочником.</p>')+
        (row.payroll.length?'<form id="sa-mapping" class="sa-filters" data-name="'+escape(row.payroll[0].procedure)+'">'+
          field('Связать название из журнала','<select name="target" required><option value="">Выберите точную услугу</option>'+
          [...index.ids.values()].filter(item=>!item.id.startsWith('directory:')).map(item=>option(item.id,item.name,'')).join('')+'</select>')+
          '<button class="sa-button">Подтвердить сопоставление</button></form>':'')+'</section>';
    }

    function renderScenario(rows,management,payroll) {
      const options = rows.filter(row=>row.mapped).sort((a,b)=>a.name.localeCompare(b.name,'ru'))
        .map(row=>option(row.id,row.name,'')).join('');
      const formRows = [...forms.entries()].map(([id, values]) => {
        const row = rows.find(item=>item.id===id);
        if (!row) return '';
        const n = (label,key,step='.01',max='')=>field(label,'<input name="'+key+'" type="number" min="0" '+max+
          ' step="'+step+'" value="'+escape(values[key]??'')+'">');
        return '<fieldset class="sa-scenario-row" data-id="'+escape(id)+'"><legend>'+escape(row.name)+'</legend>'+
          '<div class="sa-filters">'+n('Цена сейчас, ₽','oldPrice')+n('Продажи сейчас','oldQuantity','1')+
          n('Новая цена, ₽','price')+n('Продажи по новой цене','quantity','1')+n('Продажи без повышения','volume','1')+
          n('Фикс. выплата, ₽','oldFixed')+n('Доля от цены, %','oldRate','.01','max="100"')+
          n('Материалы сейчас, ₽','oldSupply')+n('Прочие прямые, ₽','oldOther')+
          n('Новая фикс. выплата, ₽','fixed')+n('Новая доля, %','rate','.01','max="100"')+
          n('Новые материалы, ₽','supply')+n('Новые прочие, ₽','other')+n('Минуты','minutes')+
          field('Цель','<select name="mode">'+option('percent','Маржинальность, %',values.mode)+option('amount','МД на услугу, ₽',values.mode)+'</select>')+
          n('Значение цели','target')+'<button class="sa-button sa-subtle" type="button" data-remove-scenario="'+escape(id)+'">Убрать</button>'+
          '</div><div class="sa-scenario-result"></div></fieldset>';
      }).join('');
      const managerRate = payroll?.managerDaysInMonth > 0
        ? payroll.managerRevenuePercent / 100 * payroll.managerShifts / payroll.managerDaysInMonth : null;
      return '<details id="sa-scenario" class="sa-note" data-profit="'+escape(management?.netProfit??'')+
        '" data-manager-rate="'+escape(managerRate??'')+'"'+(forms.size?' open':'')+
        '><summary>Сценарии цен и структуры продаж</summary><p>Объём и ставки — допущения, спрос не прогнозируется автоматически. Поля не меняют прайс, начисления или фактические операции. Введите 0 только если расхода нет.</p>'+
        '<div class="sa-filters">'+field('Услуга','<select id="sa-scenario-add"><option value="">Выберите услугу</option>'+options+'</select>')+
        field('Дополнительные постоянные затраты, ₽','<input type="number" min="0" step=".01" name="extraFixed" value="'+escape(state.extraFixed??'0')+'">')+
        '</div>'+formRows+'<div id="sa-scenario-total"></div></details>';
    }

    function updateScenario(section) {
      const totals = {baseline:[],price:[],volume:[]};
      const bad = [];
      for (const row of section.querySelectorAll('.sa-scenario-row')) {
        const get = name => core.num(row.querySelector('[name="'+name+'"]').value);
        const oldRate = get('oldRate'), rate = get('rate'), minutes = get('minutes');
        const conditions = { fixedPay:get('oldFixed'), materials:get('oldSupply'),other:get('oldOther'),
          rate:oldRate==null?null:oldRate/100,minutes };
        const newTerms = { fixedPay:get('fixed'), materials:get('supply'),other:get('other'),rate:rate==null?null:rate/100,minutes };
        const baseline = core.scenario({...conditions,price:get('oldPrice'),quantity:get('oldQuantity')});
        const price = core.scenario({...newTerms,price:get('price'),quantity:get('quantity')});
        const volume = core.scenario({...conditions,price:get('oldPrice'),quantity:get('volume')});
        const out = row.querySelector('.sa-scenario-result');
        const missing = !baseline || !price || !volume;
        if (missing) bad.push(row.dataset.id);
        else {
          totals.baseline.push(baseline);
          totals.price.push(price);
          totals.volume.push(volume);
        }
        const mode = row.querySelector('[name="mode"]').value;
        const target = get('target');
        const reverse = target==null?null:core.targetPrice({...newTerms,target:mode==='percent'?target/100:target,mode});
        const needed = baseline&&price?core.breakEvenQuantity(baseline.margin,price.unit):null;
        const drop = needed!=null&&get('oldQuantity')>0?1-needed/get('oldQuantity'):null;
        const tableRows = [['База',baseline],['Новая цена',price],['Рост объёма',volume]];
        out.innerHTML = '<div class="sa-table-wrap"><table><thead><tr><th>Сценарий</th><th>Выручка</th><th>Прямые затраты</th>'+
          '<th>Маржинальный доход</th><th>Маржинальность</th><th>МД / час</th></tr></thead><tbody>'+
          tableRows.map(([name,x])=>'<tr><th scope="row">'+name+'</th><td>'+cash(x?.revenue)+'</td><td>'+cash(x?.costs)+
            '</td><td>'+cash(x?.margin)+'</td><td>'+percent(x?.percent)+'</td><td>'+cash(x?.hourly)+'</td></tr>').join('')+'</tbody></table></div>'+
          (needed!=null?'<p>Чтобы сохранить прежний МД: от <b>'+number(needed)+'</b> продаж. '+
            (drop>=0?'Допустимое снижение: '+percent(drop)+'.':drop<0?'Необходимый рост: '+percent(-drop)+'.':'')+'</p>':
            '<p class="sa-muted">Порог не рассчитан без заполненных затрат и положительного МД на продажу.</p>')+
          (target!=null?'<p>Цена под цель: <b>'+cash(reverse)+'</b>'+(reverse==null?' · недостижима или не хватает затрат':'')+'</p>':'');
      }
      const out = section.querySelector('#sa-scenario-total');
      if (!totals.baseline.length && !bad.length) {out.textContent='';return;}
      if (bad.length) {out.innerHTML='<p>Для итога заполните допущения по всем выбранным услугам.</p>';return;}
      const extra = core.num(section.querySelector('[name="extraFixed"]').value);
      const previousProfit = core.num(section.dataset.profit);
      const oldMargin = core.sum(totals.baseline.map(r=>r.margin));
      const managerRate = core.num(section.dataset.managerRate);
      const baselineRevenue = core.sum(totals.baseline.map(r=>r.revenue));
      const delta = strategy => {
        if (extra == null) return null;
        const revenueChange = core.sum(totals[strategy].map(r=>r.revenue))-baselineRevenue;
        return core.sum(totals[strategy].map(r=>r.margin))-oldMargin-extra-(managerRate ?? 0)*revenueChange;
      };
      const priceDelta = delta('price');
      const volumeDelta = delta('volume');
      out.innerHTML=metrics([['Δ по сценарию · новые цены',cash(priceDelta)],['Δ по сценарию · рост объёма',cash(volumeDelta)],
        ['Прибыль студии · новые цены',cash(previousProfit!=null&&priceDelta!=null?previousProfit+priceDelta:null)],
        ['Прибыль студии · рост объёма',cash(previousProfit!=null&&volumeDelta!=null?previousProfit+volumeDelta:null)]])+
        '<p class="sa-muted">Условный результат при неизменных остальных доходах, затратах и налогах. Для месяца переменная оплата менеджера пересчитана по действующим правилам при допущении, что изменение выручки отразится в поступлениях в этом месяце. Вне месячной сводки оплата менеджера не моделируется.</p>';
    }

    function renderExpenses(months) {
      if (!months.length) {expenses.innerHTML='<p>Нет расходов.</p>';return;}
      const month = state.expenseMonth || months.at(-1);
      const previous = core.shiftMonth(month,-1);
      const now = today();
      const partial = month >= now.slice(0,7);
      const days = partial ? Number(now.slice(8)) : null;
      const {operations,payroll,fotLabel} = adapter.data();
      const monthView = (key, day) => core.expenseMonth(operations,adapter.summary(key),key,fotLabel,day);
      const main = monthView(month);
      const current = days==null?main:monthView(month,days);
      const prior = monthView(previous,days);
      const history = months.filter(m=>m<month && m<now.slice(0,7)).slice(-6).map(m=>monthView(m,days));
      const chartPeriods = months.filter(m=>m<now.slice(0,7)&&m<=month).slice(-6).map(m=>monthView(m));
      const records = source.visits;
      const count = key => records.filter(row=>row.date.startsWith(key)&&(days==null||Number(row.date.slice(8))<=days)).length || null;
      const unitCategories = new Set(['Материалы','Комиссия по эквайрингу']);
      const budgets = stored().budgets || {};
      const rows = sortRows(core.expenseComparison(current,prior,history,budgets,
        source.status==='OK'?{current:count(month),previous:count(previous)}:null),'expense');
      const active = rows.find(row=>row.name===state.expenseDetails);
      const changeTotal = prior.known&&current.known?current.amount-prior.amount:null;
      const signals = rows.filter(row=>row.signals.some(signal=>unitCategories.has(row.name)||!signal.includes('визит'))).sort((a,b)=>Math.abs(b.delta??b.amount??0)-Math.abs(a.delta??a.amount??0));
      const largest = [...rows].filter(row=>row.delta!=null).sort((a,b)=>Math.abs(b.delta)-Math.abs(a.delta)).slice(0,3);
      const selected = state.chartCats.length?state.chartCats:rows.filter(row=>row.amount>0).slice(0,2).map(row=>row.name);
      const stats = adapter.summary(month);
      const split = payroll(month);
      const canSplit = ['fixed','preliminary'].includes(stats.fotSource)&&Math.abs(split.total-stats.fot)<0.01;
      expenses.innerHTML='<section class="card sa-panel"><div class="sa-head"><div><h2>Анализ расходов</h2><p>По управленческой сводке</p></div>'+
        field('Месяц','<select data-field="expenseMonth">'+monthOptions(months,month)+'</select>')+'</div>'+
        metrics([['Расходы',main.known?cash(main.amount):'—'],['Доля в поступлениях',percent(core.ratio(main.amount,main.revenue))],
          [partial?'Δ к тем же дням · без ФОТ':'Δ к предыдущему месяцу',cash(changeTotal)],
          ['ФОТ'+(stats.fotSource==='preliminary'?' · предварительный':''),stats.fotSource!=='none'?cash(stats.fot):'—']])+
        (canSplit?'<p class="sa-muted">ФОТ: постоянная часть '+cash(split.managerShiftPay+split.cleaningTotal)+
          '; переменная '+cash(split.mastersTotal+split.cosmeticsTotal+split.managerPercentPay)+
          '. Смены — базовая часть управленческого расчёта.</p>':'')+
        (partial?'<p class="sa-muted">Незавершённый месяц. В сравнении — те же дни прошлого месяца, без ФОТ; сводка включает текущий ФОТ. Лимиты не пересчитываются пропорционально дням.</p>':'')+
        (largest.length?'<p>Главные изменения: '+largest.map(row=>escape(row.name)+' '+(row.delta>0?'+':'')+cash(row.delta)).join(' · ')+'</p>':'')+
        (signals.length?'<ul class="sa-signals">'+signals.slice(0,5).map(row=>'<li><b>'+escape(row.name)+'</b> · '+
          escape(row.signals.filter(signal=>unitCategories.has(row.name)||!signal.includes('визит')).join('; '))+'</li>').join('')+'</ul>'
          :'<p class="sa-muted">По доступным сравнениям нет сигналов.</p>')+
        '<div class="sa-table-wrap" role="region" tabindex="0" aria-label="Категории расходов"><table><thead><tr>'+
        [['Категория','name'],['Сумма','amount'],['До этого','prev'],['Δ, ₽','delta'],['Δ, %','percent'],['Доля расходов','share'],
          ['Доля поступлений','revShare'],['Δ доли','shareDelta'],['Среднее','hist'],['Δ к среднему','historyDelta'],
          ['Лимит','limit'],['Δ к лимиту','limitDelta']].map(([label,key])=>col(label,key,'expense')).join('')+
        '</tr></thead><tbody>'+rows.map(row=>'<tr><th scope="row"><button class="sa-link" data-expense="'+escape(row.name)+'">'+escape(row.name)+'</button></th>'+
          [cash(row.amount),cash(row.prev),cash(row.delta),percent(row.percent),percent(row.share),percent(row.revShare),points(row.shareDelta),
            cash(row.hist),cash(row.historyDelta),cash(row.limit),cash(row.limitDelta)].map(value=>'<td>'+value+'</td>').join('')+'</tr>').join('')+
        '</tbody></table></div>'+
        (partial && main.categories.has(fotLabel) ? '<p>ФОТ в структуре текущих расходов: '+cash(main.categories.get(fotLabel).amount)+
          ' · <button class="sa-link" data-expense="'+escape(fotLabel)+'">операции</button></p>' : '')+
        '<div class="sa-charts">'+barChart('Структура расходов', [...main.categories.entries()].sort((a,b)=>b[1].amount-a[1].amount)
          .slice(0,7).map(([name,entry])=>[name,entry.amount]),cash)+
        barChart('Факт / лимит',rows.filter(row=>row.limit!=null&&row.amount!=null).slice(0,4)
          .flatMap(row=>[[row.name+' · факт',row.amount],[row.name+' · лимит',row.limit]]),cash)+'</div>'+
        '<details class="sa-note"'+(state.chartCats.length?' open':'')+'><summary>Динамика выбранных категорий</summary>'+
        '<p class="sa-muted">До трёх категорий · завершённые месяцы</p><div class="sa-chips">'+
        rows.map(row=>'<label class="sa-check"><input type="checkbox" data-chart="'+escape(row.name)+'"'+(selected.includes(row.name)?' checked':'')+
          (selected.length>=3&&!selected.includes(row.name)?' disabled':'')+'>'+escape(row.name)+'</label>').join('')+'</div>'+
        '<div class="sa-charts">'+selected.map(name=>barChart(escape(name)+' · ₽',chartPeriods.map(m=>[adapter.monthLabel(m.month),m.categories.get(name)?.amount??0]),cash)+
          barChart(escape(name)+' · доля поступлений',chartPeriods.map(m=>[adapter.monthLabel(m.month),
            core.ratio(m.categories.get(name)?.amount??0,m.revenue)]),percent)).join('')+'</div></details>'+
        (active||state.expenseDetails===fotLabel?expenseDetail(active??{name:fotLabel,amount:main.categories.get(fotLabel)?.amount},main,budgets,unitCategories):'')+
        '<details class="sa-note"><summary>Как читать сигналы</summary><p>Рост суммы от 20% или доли от 2 п. п. — повод проверить причину, не доказательство перерасхода. Крупная операция: от трёх медианных сумм категории при наличии минимум четырёх прошлых операций. Разовые платежи и закупки требуют проверки периода потребления. Среднее — до шести завершённых месяцев с данными. Показатель на визит — отношение расхода категории к завершённым визитам онлайн-записи, не себестоимость услуги.</p></details></section>';
    }

    function expenseDetail(row,main,budgets,unitCategories) {
      const operations = main.categories.get(row.name)?.rows??[];
      const budget = budgets[row.name];
      return '<section class="sa-detail"><h3>'+escape(row.name)+'</h3>'+
        (unitCategories.has(row.name)?'<p>На завершённый визит: '+cash(row.unit)+'; раньше '+cash(row.prevUnit)+
          '. Это ориентир по расходам, а не стоимость израсходованных материалов.</p>':'')+
        (row.data?.calculated?'<p>Сумма сводки рассчитана зарплатным модулем. Ниже только проведённые операции.</p>':'')+
        '<form class="sa-filters" id="sa-budget" data-name="'+escape(row.name)+'">'+
        field('Лимит','<input type="number" name="value" min="0" step=".01" value="'+escape(budget?.value??'')+'" placeholder="Нет лимита">')+
        field('Единица','<select name="type">'+option('money','₽',budget?.type??'money')+option('percent','% поступлений',budget?.type??'money')+'</select>')+
        '<button class="sa-button">Сохранить лимит</button></form>'+
        (operations.length?'<div class="sa-table-wrap"><table><thead><tr><th>Дата</th><th>Операция</th><th>Сумма</th></tr></thead><tbody>'+
          [...operations].sort((a,b)=>b.date.localeCompare(a.date)).map(op=>'<tr><td>'+escape(op.date)+'</td><td>'+
            escape(op.description||op.comment||op.note||op.category)+(row.unusual?.includes(op)?' · крупная':'')+'</td><td>'+cash(core.num(op.amount))+'</td></tr>').join('')+
          '</tbody></table></div>':'<p>Нет проведённых операций по категории.</p>')+'</section>';
    }

    function showImport(rows,index) {
      const target = unit.querySelector('#sa-import-preview');
      if (!target) return;
      const preview = core.previewImport(rows,index,stored().costs || {});
      const errors=preview.some(row=>row.error);
      target.innerHTML='<div class="sa-table-wrap"><table><thead><tr><th>Строка</th><th>Сопоставление</th><th>Материалы: было → станет</th>'+
        '<th>Прямые: было → станет</th><th>Статус</th></tr></thead><tbody>'+
        preview.map(row=>'<tr><td>'+row.line+'</td><td>'+escape(row.label)+' → '+escape(row.service?.name??'—')+'</td>'+
          '<td>'+cash(row.prior?.materials)+' → '+cash(row.value.materials)+'</td><td>'+cash(row.prior?.other)+' → '+cash(row.value.other)+
          '</td><td>'+escape(row.error??(row.prior?'Обновление · ':'Новая запись · ')+row.value.quality)+'</td></tr>').join('')+'</tbody></table></div>'+
        (preview.length&&!errors?'<button class="sa-button" data-confirm-import>Подтвердить запись '+preview.length+' строк</button>':
          '<p>Исправьте ошибки в файле. Сведения не изменены.</p>')+' <button class="sa-button sa-subtle" data-cancel-import>Отмена</button>';
    }
    async function readFile(file) {
      if (file.size > 2_000_000) throw Error('Размер файла больше 2 МБ.');
      if (!/\.xlsx$/i.test(file.name)) return core.parseCSV(await file.text());
      if (!workbookScript) workbookScript = new Promise((resolve,reject)=>{
        const script=document.createElement('script');
        script.src='/analytics/excel.min.js';
        script.onload=resolve;
        script.onerror=()=>reject(Error('Не удалось открыть модуль Excel. Можно использовать CSV.'));
        document.head.append(script);
      });
      await workbookScript;
      const workbook=new root.ExcelJS.Workbook();
      await workbook.xlsx.load(await file.arrayBuffer(),{ignoreNodes:['dataValidations','drawing','picture']});
      const sheet=workbook.worksheets[0];
      if (!sheet || sheet.rowCount > 3000) throw Error('Нет листа или в листе больше 3000 строк.');
      const rows=[];
      sheet.eachRow(row=>rows.push([1,2,3,4].map(i=>{
        const x=row.getCell(i);
        if (x.formula) throw Error('Замените формулы значениями и повторите импорт.');
        return x.text;
      })));
      return rows;
    }

    function modelIndex() {
      const {directory,aliases}=adapter.data();
      return core.serviceIndex(source.services,directory,aliases,stored().mappings);
    }
    function render() {
      if (!loadedSource) {
        loadedSource = true;
        if (location.protocol !== 'file:') fetch('/api/analytics/sources',{cache:'no-store'}).then(response=>{
          if (!response.ok) throw Error('Source unavailable');
          return response.json();
        }).then(snapshot=>{
          if (snapshot.schemaVersion!==1 || !Array.isArray(snapshot.services) || !Array.isArray(snapshot.visits)) return;
          source=snapshot;
          render();
        }).catch(()=>{});
      }
      const months=[...new Set([...adapter.months(),...source.visits.map(row=>row.date.slice(0,7))])].sort();
      if (!state.month) state.month=months.filter(month=>month<today().slice(0,7)).at(-1)??months.at(-1)??'';
      if (!state.expenseMonth) state.expenseMonth=state.month;
      renderUnit(months);
      renderExpenses(months);
    }

    for (const panel of [unit,expenses]) {
      panel.addEventListener('click',event=>{
        const button=event.target.closest('button');
        if (!button) return;
        const data=button.dataset;
        if (data.sort) {
          const sort=data.section+'Sort', direction=data.section+'Direction';
          state[direction]=state[sort]===data.sort?-state[direction]:data.sort==='name'?1:-1;
          state[sort]=data.sort;
          render();
          panel.querySelector('[data-sort="'+data.sort+'"]')?.focus();
        }
        if (data.service) {
          state.selected=data.service;render();
          unit.querySelector('#sa-service-detail')?.scrollIntoView({block:'center',behavior:'instant'});
        }
        if (data.expense) {
          state.expenseDetails=data.expense;render();
          expenses.querySelector('.sa-detail')?.scrollIntoView({block:'center',behavior:'instant'});
        }
        if ('template' in data) {
          const blob=new Blob(['\uFEFF'+core.importHeader.join(';')+'\r\n'],{type:'text/csv;charset=utf-8'});
          const url=URL.createObjectURL(blob);
          const anchor=document.createElement('a');anchor.href=url;anchor.download='затраты-услуг.csv';anchor.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
        }
        if ('confirmImport' in data && importRows) {
          const index=modelIndex();
          const preview=core.previewImport(importRows,index,stored().costs||{});
          if (!preview.length || preview.some(row=>row.error)) return;
          const changed=Object.fromEntries(preview.map(row=>[row.service.id,row.value]));
          store('costs',changed);importRows=null;render();
          const details=unit.querySelector('#sa-import');details.open=true;
          details.querySelector('[role="status"]').textContent='Сохранено '+preview.length+' строк.';
        }
        if ('cancelImport' in data) {importRows=null;render();}
        if (data.removeScenario) {forms.delete(data.removeScenario);render();}
      });
      panel.addEventListener('change',async event=>{
        const target=event.target;
        if (target.dataset.field) {
          const id=target.dataset.field;
          state[id]=target.type==='checkbox'?target.checked:target.value;
          if (id==='month') state.start=state.end='';
          render();
        }
        if (target.dataset.chart) {
          state.chartCats=[...expenses.querySelectorAll('[data-chart]:checked')].slice(0,3).map(x=>x.dataset.chart);
          render();
        }
        if (target.id==='sa-scenario-add'&&target.value&&!forms.has(target.value)) {
          const index=modelIndex();
          const {entries}=adapter.data();
          const [from,to]=range(state.month);
          const row=core.unitRows({entries,visits:source.visits,index,from:state.start||from,to:state.end||to,
            costs:stored().costs||{},master:state.master,masterAliases:source.masterAliases}).find(item=>item.id===target.value);
          if (!row) return;
          forms.set(row.id,{oldPrice:row.price??row.check,price:row.price??row.check,oldQuantity:row.count??row.financeCount,
            quantity:row.count??row.financeCount,volume:row.count??row.financeCount,oldSupply:row.materials,supply:row.materials,
            oldOther:row.other,other:row.other,minutes:row.duration,mode:'percent'});
          render();
        }
        if (target.id==='sa-upload'&&target.files[0]) {
          try {
            const rows=await readFile(target.files[0]);
            core.previewImport(rows,modelIndex(),stored().costs||{});
            importRows=rows;render();
          } catch(error) {unit.querySelector('#sa-import-message').textContent=error.message;}
        }
      });
      panel.addEventListener('submit',event=>{
        const form=event.target;
        if (!['sa-cost-form','sa-budget','sa-mapping'].includes(form.id)) return;
        event.preventDefault();
        if (!form.reportValidity()) return;
        const data=new FormData(form);
        if (form.id==='sa-cost-form') store('costs',{[form.dataset.id]:{materials:core.num(data.get('materials')),
          other:core.num(data.get('other')),price:core.num(data.get('price')),minutes:core.num(data.get('minutes')),quality:data.get('quality')}});
        else if (form.id==='sa-mapping') {
          const label=core.normalize(form.dataset.name), target=data.get('target');
          if (label && modelIndex().ids.has(target)) {
            store('mappings',{[label]:target});
            state.selected=target;
          }
        } else {
          const value=core.num(data.get('value'));
          const current=stored();
          const budgets={...current.budgets};
          if (value==null) delete budgets[form.dataset.name];
          else budgets[form.dataset.name]={value,type:data.get('type')};
          localStorage.setItem(serviceKey,JSON.stringify({...current,budgets}));
        }
        render();
      });
      panel.addEventListener('input',event=>{
        const input=event.target;
        const changes=input.closest('#sa-scenario');
        if (!changes||!input.name) return;
        if (input.name==='extraFixed') state.extraFixed=input.value;
        else {
          const key=input.closest('[data-id]')?.dataset.id;
          if (key&&forms.has(key)) forms.get(key)[input.name]=input.value;
        }
        updateScenario(changes);
      });
    }
    return render;
  }

  root.StudioAnalysis = {setup};
})(globalThis);

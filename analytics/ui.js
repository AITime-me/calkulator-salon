(function (root) {
  'use strict';
  const core = root.StudioAnalysisCore;
  const model = root.StudioProfit;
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
      unitSort:'net', expenseSort:'amount', unitDirection:-1, expenseDirection:-1,
      expenseMonth:'', expenseDetails:null, chartCats:[], compare:false, segment:'all', metric:'net', axis:'procedure', size:'revenue', tableOpen:false };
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
    function periodFor(months, input, from, to) {
      return model.sumPeriod({months,from,to,operations:input.operations,summary:adapter.summary,
        payroll:input.payroll,lastDay:adapter.lastDay,today:today(),fotLabel:input.fotLabel});
    }
    function priorRange(from,to,month) {
      if (from===month+'-01'&&to===adapter.lastDay(month)) {
        const previous=core.shiftMonth(month,-1);
        return [previous+'-01',adapter.lastDay(previous)];
      }
      const first=Date.parse(from+'T00:00:00Z');
      const days=Date.parse(to+'T00:00:00Z')-first+86400000;
      if (!Number.isFinite(days)||days<=0) return [from,to];
      if (from===month+'-01'&&to.startsWith(month)) {
        const previous=core.shiftMonth(month,-1);
        return [previous+'-01',previous+'-'+String(Math.min(Number(to.slice(8)),Number(adapter.lastDay(previous).slice(8)))).padStart(2,'0')];
      }
      return [new Date(first-days).toISOString().slice(0,10),new Date(first-86400000).toISOString().slice(0,10)];
    }
    function ranking(title,rows,key,format,previous) {
      const leaders=rows.filter(row=>row[key]!=null).sort((a,b)=>b[key]-a[key]).slice(0,6);
      if (!leaders.length) return '';
      const max=Math.max(1,...leaders.map(row=>Math.abs(row[key])));
      return '<figure class="sa-chart sa-rank"><figcaption>'+escape(title)+'</figcaption><ul>'+leaders.map(row=>{
        const last=previous.get(row.id)?.[key], delta=last==null?null:row[key]-last;
        const info=key==='count'?(delta==null?'Нет сравнения':(delta>0?'+':'')+number(delta)+' к прошлому периоду'):
          number(row.sales)+' строк учёта'+(row.directQuality?.includes('оценка')?' · оценка':'');
        return '<li><div><button class="sa-link" data-service="'+escape(row.id)+'">'+escape(row.name)+'</button>'+
          '<small>'+escape(info)+'</small></div><div class="sa-bar" aria-hidden="true"><i class="'+(row[key]<0?'sa-negative':'')+
          '" style="width:'+Math.abs(row[key])/max*100+'%"></i></div><b>'+format(row[key])+'</b></li>';
      }).join('')+'</ul></figure>';
    }

    function efficiency(rows) {
      const net=state.metric!=='margin';
      const time=state.axis==='hour';
      const key=net?(time?'netHour':'netUnit'):(time?'marginHour':'marginUnit');
      const sizeKey=state.size==='profit'?'net':'revenue';
      const points=rows.filter(r=>r[key]!=null&&r.sales>0).sort((a,b)=>(b.revenue??0)-(a.revenue??0)).slice(0,12);
      if (!points.length) return '<section class="sa-detail"><h3>Матрица эффективности</h3><p>Пока нет сопоставимых данных для выбранного показателя. Попробуйте доходность с процедуры.</p>'+matrixFilters()+'</section>';
      const xmax=Math.max(...points.map(r=>r.sales),1);
      const ymin=Math.min(0,...points.map(r=>r[key]));
      const ymax=Math.max(1,...points.map(r=>r[key]));
      const maxSize=Math.max(1,...points.map(r=>Math.abs(r[sizeKey]??0)));
      return '<section class="sa-detail"><h3>Матрица эффективности</h3>'+matrixFilters()+
        '<p class="sa-muted">'+(net?'Расчётная чистая прибыль':'Маржинальный доход')+' '+(time?'на час':'с процедуры')+
        ' · размер точки: '+(sizeKey==='net'?'сумма расчётной прибыли':'выручка')+'</p>'+
        '<div class="sa-matrix-layout"><div class="sa-y"><span>'+cash(ymax)+'</span><span>'+cash(ymin)+'</span></div>'+
        '<div class="sa-plot" role="group" aria-label="Показатели продаж и доходности">'+
        points.map((row,i)=>{
          const size=Math.round(25+18*Math.sqrt(Math.abs(row[sizeKey]??0)/maxSize));
          const title=row.name+' · '+number(row.sales)+' продаж · '+cash(row[key]);
          return '<button data-service="'+escape(row.id)+'" type="button" title="'+escape(title)+'" aria-label="'+escape(title)+
            '" class="sa-dot'+(row[key]<0?' negative':'')+'" style="--x:'+(7+86*row.sales/xmax)+'%;--y:'+
            (92-84*(row[key]-ymin)/(ymax-ymin))+'%;--d:'+size+'px">'+(i+1)+'</button>';
        }).join('')+'</div></div><p class="sa-x">Продажи: 0 — '+number(xmax)+'</p>'+
        '<div class="sa-plot-key">'+points.map((row,i)=>'<button class="sa-link" data-service="'+escape(row.id)+'">'+
          (i+1)+'. '+escape(row.name)+'</button>').join('')+'</div></section>';
    }
    function matrixFilters() {
      return '<div class="sa-filters">'+field('Доходность','<select data-field="metric">'+
        option('net','Расчётная чистая прибыль',state.metric)+option('margin','Маржинальный доход',state.metric)+'</select>')+
        field('Единица','<select data-field="axis">'+option('procedure','С процедуры',state.axis)+option('hour','На час',state.axis)+'</select>')+
        field('Размер точки','<select data-field="size">'+option('revenue','Выручка',state.size)+option('profit','Прибыль',state.size)+'</select>')+'</div>';
    }
    function dashboard(grouped, previous, period, prevPeriod, allocation, filtered) {
      const p=period.known?period.profit:null;
      const q=prevPeriod.known?prevPeriod.profit:null;
      const result='<div class="sa-financial-label">Студия целиком'+(!period.full?' · кассовый срез':' · управленческая сводка')+'</div>'+
        metrics([['Поступления',period.known?cash(period.revenue):'—'],['Общие расходы',period.known?cash(period.expenses):'—'],
          ['Управленческая прибыль',cash(p)],['Рентабельность',percent(core.ratio(p,period.revenue))]])+
        '<p class="sa-muted">К предыдущему периоду: поступления <b>'+cash(period.known&&prevPeriod.known?period.revenue-prevPeriod.revenue:null)+
        '</b> · расходы <b>'+cash(period.known&&prevPeriod.known?period.expenses-prevPeriod.expenses:null)+
        '</b> · прибыль <b>'+cash(p!=null&&q!=null?p-q:null)+'</b>.</p>'+
        (filtered?'<p class="sa-muted">Фильтры меняют услуги и графики ниже; выручка и общие расходы в сводке относятся ко всей студии.</p>':'');
      const observations=model.growth(grouped,previous);
      const cards=observations.map(({type,row,prior})=>'<div><span>'+escape(type)+'</span><button class="sa-link" data-service="'+
        escape(row.id)+'">'+escape(row.name)+'</button><p>'+number(row.financeCount)+' строк учёта'+(row.count!=null?' · '+number(row.count)+' визитов':'')+' · '+cash(row.margin)+' маржинального дохода · '+cash(row.net)+' расчётной чистой прибыли · '+
        cash(row.netUnit)+' чистой прибыли с процедуры'+(row.netHour!=null?' · '+cash(row.netHour)+' на час':' · без оценки на час')+
        (prior?', прежде '+cash(prior.netUnit)+' с процедуры':'')+'</p></div>').join('');
      const attention=grouped.filter(row=>row.revenue>0&&(row.net==null||row.durationKind!=='визиты'||row.directQuality?.includes('оценка')))
        .sort((a,b)=>b.revenue-a.revenue).slice(0,5);
      const missing=attention.length?'<details class="sa-note"><summary>Что уточнить первым · '+attention.length+' услуг</summary><ul>'+
        attention.map(row=>'<li><button class="sa-link" data-service="'+escape(row.id)+'">'+escape(row.name)+'</button> — '+
          cash(row.revenue)+', '+escape(row.missing.join('; ')||(row.directQuality?.includes('оценка')?'проверить материалы':'')+
            (row.durationKind!=='визиты'?(row.directQuality?.includes('оценка')?'; ':'')+'уточнить длительность':''))+'</li>').join('')+'</ul></details>':'';
      const charts=[ranking('Расчётная чистая прибыль за период',grouped,'net',cash,previous),
        ranking('Чистая прибыль с процедуры · расчёт',grouped,'netUnit',cash,previous),
        ranking('Чистая прибыль на час · расчёт',grouped,'netHour',cash,previous),
        ranking('Завершённые визиты · динамика',grouped,'count',number,previous)].filter(Boolean);
      return result+'<div class="sa-coverage">Покрытие расчётной прибылью: <b>'+cash(allocation.coveredRevenue)+'</b> из '+cash(allocation.totalRevenue)+
        ' по журналу · '+allocation.covered+' услуг. Распределение '+(allocation.usesTime?'по времени и выручке':'по выручке из-за неполных длительностей')+'.</div>'+
        '<h3>Точки роста</h3>'+(cards?'<div class="sa-growth">'+cards+'</div>':'<p>Пока недостаточно сопоставимых данных для выводов о чистой прибыли.</p>')+
        '<p class="sa-muted">Кандидат на продвижение — не рекомендация увеличивать бюджет: сначала сверить свободные часы, цену привлечения и состав услуги.</p>'+
        '<div class="sa-charts">'+charts.join('')+'</div>'+efficiency(grouped)+missing;
    }

    function reconciliation(period,allocation) {
      return '<details class="sa-note"><summary>Методика и сверка с управленческой сводкой</summary>'+
        '<p>Материалы и оплата мастера относятся к услуге. Справочная оценка после материалов и оплаты мастера используется только для фактической выручки, когда нет подтверждённой нормы; выплату повторно не вычитаем. Комиссии и переменная оплата менеджера, не связанные с конкретной продажей, распределены по выручке как оценка. Налоги, реклама, сервисы и остальные общие расходы — по выручке. Аренда, коммунальные, быт, оборудование и остаток ФОТ (включая смены) — по времени всех услуг с выручкой, если оно известно, иначе по выручке. Фиксированную часть ФОТ не прибавляем повторно. Неизвестные суммы не распределяем как нули.</p>'+
        '<p>Финансовый итог по услугам охватывает только '+cash(allocation.coveredRevenue)+' из '+cash(allocation.totalRevenue)+
        ' по журналу. Журнал минус касса: '+cash(allocation.journalDifference==null?null:-allocation.journalDifference)+
        '; строк без подтверждённой суммы: '+number(allocation.unpriced)+
        '. Это зоны сверки предоплат, курсов и несопоставленных операций, а не автоматически установленная причина.</p>'+
        '<p>Закупки материалов и запасов по кассе: '+cash(period.known?allocation.paidMaterials:null)+
        '; оценка потребления на посчитанной части: '+cash(allocation.covered?allocation.estimatedConsumption:null)+
        '. Суммы не складываются. Доля распределённых расходов по услугам без полной оценки: '+cash(allocation.overheadNotInNet)+
        '. Расчётная прибыль по услугам с данными: '+cash(allocation.coveredNet)+
        '; управленческая прибыль студии '+cash(period.profit)+'. Совпадение итогов не навязывается.</p>'+
        (allocation.salaryDifference<0?'<p>Начисления мастерам превышают эффективный ФОТ на '+cash(-allocation.salaryDifference)+
          '; разница не списана на услуги искусственно.</p>':'')+'</details>';
    }

    function renderUnit(months) {
      if (!months.length) { unit.innerHTML = '<p>Нет операций или визитов.</p>'; return; }
      const month = state.month || months.at(-1);
      const [defaultFrom, defaultTo] = range(month);
      const from = state.start || defaultFrom, to = state.end || defaultTo;
      const input = adapter.data();
      const index = core.serviceIndex(source.services, input.directory, input.aliases, stored().mappings);
      const filters = { entries:input.entries, visits:source.visits, index, from, to, costs:stored().costs || {}, masterAliases:source.masterAliases };
      const raw = isDate(from) && isDate(to) && from<=to ? core.unitRows(filters) : [];
      const period=periodFor(months,input,from,to);
      const [prevFrom,prevTo]=priorRange(from,to,month);
      const prevPeriod=periodFor(months,input,prevFrom,prevTo);
      const groupModel=model.allocation(raw,period,input.promo,index.resolve);
      const previousModel=model.allocation(core.unitRows({...filters,from:prevFrom,to:prevTo}),prevPeriod,input.promo,index.resolve);
      const matches=(row)=>!state.category||row.category===state.category;
      // Allocate on the complete studio population first, then project the selected master.
      const forMaster=(dataset,activeFilters)=>{
        if (!state.master) return dataset.rows.filter(matches);
        const baseCounts=new Map(dataset.rows.map(row=>[row.id,row]));
        return core.unitRows({...activeFilters,master:state.master}).filter(matches).map(rawRow=>{
          const base=baseCounts.get(rawRow.id);
          const own=model.estimateDirect(rawRow,input.promo,index.resolve);
          if (!base) return own;
          const revWeight=core.ratio(own.revenue,base.revenue);
          const timeWeight=dataset.usesTime ? core.ratio(own.minutes,base.minutes) ?? revWeight : revWeight;
          const shared=revWeight==null||base.directShared==null?null:base.directShared*revWeight;
          const salesWeight=core.ratio(base.revenue,dataset.totalRevenue);
          const salesPool=salesWeight==null?0:salesWeight*dataset.revenuePool;
          const distribution=revWeight==null||base.distribution==null?null:
            salesPool*revWeight+(base.distribution-salesPool)*timeWeight;
          const margin=own.grossBase==null||shared==null?null:core.money(own.grossBase-shared);
          const net=margin==null||distribution==null?null:core.money(margin-distribution);
          const hours=own.minutes==null?null:own.minutes/60;
          return {...own,sales:own.financeCount||own.count,distribution,directShared:shared,
            direct:own.directBase==null||shared==null?null:own.directBase+shared,margin,net,hours,
            netUnit:core.ratio(net,own.financeCount),netHour:core.ratio(net,hours),
            marginUnit:core.ratio(margin,own.financeCount),marginHour:core.ratio(margin,hours),
            percent:core.ratio(margin,own.revenue)};
        });
      };
      const grouped=forMaster(groupModel,filters);
      const comparison=new Map(forMaster(previousModel,{...filters,from:prevFrom,to:prevTo}).map(row=>[row.id,row]));
      const rows=sortRows(grouped.filter(row=>state.segment==='all'||
        (state.segment==='negative'&&row.net<0)||(state.segment==='missing'&&row.net==null)), 'unit');
      const management=period.known&&period.full&&from.startsWith(month)&&to.startsWith(month)?{netProfit:period.profit}:null;
      const masterSet=[...new Set([...input.entries,...source.visits].map(row=>row.master).filter(Boolean))]
        .filter((name,i,list)=>list.findIndex(other=>masterKey(other)===masterKey(name))===i).sort((a,b)=>a.localeCompare(b,'ru'));
      unit.innerHTML='<section class="card sa-panel"><div class="sa-head"><div><h2>Юнит-экономика</h2>'+
        '<p>Какие услуги приносят результат и где его можно улучшить.</p></div></div>'+
        '<div class="sa-filters">'+field('Месяц','<select data-field="month">'+monthOptions(months,month)+'</select>')+
        field('С','<input type="date" data-field="start" value="'+escape(from)+'">')+
        field('По','<input type="date" data-field="end" value="'+escape(to)+'">')+
        field('Мастер','<select data-field="master">'+option('','Все мастера',state.master)+masterSet.map(name=>option(masterKey(name),name,state.master)).join('')+'</select>')+
        field('Категория','<select data-field="category">'+option('','Все категории',state.category)+[...new Set(raw.map(row=>row.category))].sort()
          .map(name=>option(name,name,state.category)).join('')+'</select>')+'</div>'+
        dashboard(grouped,comparison,period,prevPeriod,groupModel,Boolean(state.master||state.category))+
        '<div id="sa-service-detail"></div>'+renderScenario(grouped,management,management?input.payroll(month):null)+
        '<details class="sa-note" id="sa-units-table"'+(state.tableOpen?' open':'')+'><summary>Подробная таблица услуг</summary>'+
        '<div class="sa-filters">'+field('Показать','<select data-field="segment">'+
          [['all','Все услуги'],['negative','Убыточные по расчёту'],['missing','Не хватает данных']].map(([id,name])=>option(id,name,state.segment)).join('')+'</select>')+
        '<label class="sa-check"><input type="checkbox" data-field="compare"'+(state.compare?' checked':'')+'> Сравнить</label></div>'+
        '<div tabindex="0" class="sa-table-wrap" role="region" aria-label="Таблица юнит-экономики"><table><thead><tr>'+
        [['Услуга','name'],['Продажи / строки учёта','sales'],['Средний чек','check'],['Выручка','revenue'],['Прямые расходы','direct'],
          ['Маржинальный доход','margin'],['Общие расходы','distribution'],['Чистая прибыль с процедуры · расчёт','netUnit'],
          ['Чистая прибыль всего · расчёт','net'],['Рабочие часы','hours'],['Маржинальный доход на час','marginHour'],
          ['Чистая прибыль на час · расчёт','netHour']].map(([label,key])=>col(label,key,'unit')).join('')+
        (state.compare?'<th>Δ выручки</th><th>Δ чистой прибыли</th>':'')+'</tr></thead><tbody>'+
        rows.map(row=>{
          const prior=comparison.get(row.id);
          const values=[number(row.sales),cash(row.check),cash(row.revenue),cash(row.direct),cash(row.margin),cash(row.distribution),
            cash(row.netUnit),cash(row.net),number(row.hours)+(row.durationKind?' · '+row.durationKind:''),cash(row.marginHour),cash(row.netHour)];
          if (state.compare) values.push(cash(row.revenue!=null&&prior?.revenue!=null?row.revenue-prior.revenue:null),
            cash(row.net!=null&&prior?.net!=null?row.net-prior.net:null));
          return '<tr class="'+(row.net<0?'sa-loss':'')+'"><th scope="row"><button class="sa-link" data-service="'+escape(row.id)+'">'+escape(row.name)+'</button>'+
            (row.directQuality?'<small>'+escape(row.directQuality)+'</small>':'')+
            (!row.mapped?'<small>Не сопоставлено</small>':'')+'</th>'+values.map(value=>'<td>'+value+'</td>').join('')+'</tr>';
        }).join('')+'</tbody></table></div></details>'+
        reconciliation(period,groupModel)+sources()+
        '<details class="sa-note" id="sa-import"'+(importRows?' open':'')+'><summary>Уточнить затраты · ввод и импорт</summary>'+
        '<p>Уточняйте сначала значимые услуги. Для списка загрузите CSV или XLSX. Пустая ячейка не удаляет прежнее значение; ноль вводится явно.</p>'+
        '<button type="button" class="sa-button" data-template>Скачать шаблон CSV</button> '+
        '<input type="file" id="sa-upload" aria-label="Файл затрат" accept=".csv,.xlsx"> <span id="sa-import-message" role="status"></span>'+
        '<div id="sa-import-preview"></div></details></section>';
      const service=grouped.find(row=>row.id===state.selected);
      if(service)renderService(service,input.promo,index);
      if(importRows)showImport(importRows,index);
      const recalc=unit.querySelector('#sa-scenario');
      if(recalc)updateScenario(recalc);
    }

    function renderService(row, promo, index) {
      const box = unit.querySelector('#sa-service-detail');
      const reference = promo.find(item=>core.normalize(item.procedureName)===core.normalize(row.name));
      box.innerHTML = '<section class="sa-detail"><h3>'+escape(row.name)+'</h3>'+
        metrics([['Строки журнала',number(row.financeCount)],['Без цены визита',number(row.unpriced)],
          ['Выплаты мастерам',cash(row.payrollTotal)],['Маржинальный доход',cash(row.margin)],
          ['Доля общих расходов',cash(row.distribution)],['Чистая прибыль · расчёт',cash(row.net)],['Рабочие часы',number(row.hours)]])+
        '<p>'+(row.directQuality?escape(row.directQuality)+'. ':'')+'Материалы на период: '+cash(row.estimatedMaterials)+
          '; переменная оплата менеджера и комиссии по доле выручки: '+cash(row.directShared)+
          '; время: '+escape(row.durationKind??'нет данных')+'.</p>'+
        '<p>Прайс: '+(row.price!=null?cash(row.price):row.priceFrom!=null?'от '+cash(row.priceFrom):'нет точной цены')+
          '; средний чек: '+cash(row.check)+'.</p>'+
        (row.mapped?'<button class="sa-button" data-scenario-service="'+escape(row.id)+'">Смоделировать эту услугу</button>':'')+
        '<p>Визитов с длительностью: '+number(row.actualDurations)+'. Совпало со строками журнала по дате, мастеру и услуге: '+number(row.matchedDurations)+'.</p>'+
        (reference?'<p class="sa-muted">Справочник акций: '+(reference.basePrice>0?cash(reference.basePrice)+' за услугу · ':'')+(reference.profitMode==='fixed'?cash(reference.fixedProfit):number(reference.profitPercent)+'%')+' — правило оценки, не фактическая себестоимость.</p>':'')+
        (row.mapped?'<form id="sa-cost-form" class="sa-filters" data-id="'+escape(row.id)+'">'+
          field('Материалы / услугу, ₽','<input name="materials" type="number" min="0" step=".01" value="'+(row.materials??'')+'">')+
          field('Прочие прямые без комиссий и менеджера, ₽','<input name="other" type="number" min="0" step=".01" value="'+(row.other??'')+'">')+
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
          n('Выплата в базе, ₽','oldFixed')+n('Доля в базе, %','oldRate','.01','max="100"')+
          n('Материалы сейчас, ₽','oldSupply')+n('Прочие прямые, ₽','oldOther')+
          n('Новая фиксированная выплата, ₽','fixed')+n('Новая доля, %','rate','.01','max="100"')+
          n('Новые материалы, ₽','supply')+n('Новые прочие, ₽','other')+n('Минуты','minutes')+
          field('Цель','<select name="mode">'+option('percent','Маржинальность, %',values.mode)+option('amount','Маржинальный доход на услугу, ₽',values.mode)+option('net','Чистая прибыль на услугу, ₽',values.mode)+'</select>')+
          n('Значение цели','target')+'<button class="sa-button sa-subtle" type="button" data-remove-scenario="'+escape(id)+'">Убрать</button>'+
          '</div><div class="sa-scenario-result"></div></fieldset>';
      }).join('');
      const managerRate = payroll?.managerDaysInMonth > 0
        ? payroll.managerRevenuePercent / 100 * payroll.managerShifts / payroll.managerDaysInMonth : null;
      return '<details id="sa-scenario" class="sa-note" data-profit="'+escape(management?.netProfit??'')+
        '" data-manager-rate="'+escape(managerRate??'')+'"'+(forms.size?' open':'')+
        '><summary>Сценарии цен и структуры продаж</summary><p>Объём и ставки — допущения, спрос не прогнозируется автоматически. База может брать среднюю фактическую выплату и оценку расходников отдельно. Для новой цены задайте правило оплаты мастера и состав прямых затрат. Поля не меняют прайс, начисления или фактические операции. Введите 0 только если расхода нет.</p>'+
        '<div class="sa-filters">'+field('Услуга','<select id="sa-scenario-add"><option value="">Выберите услугу</option>'+options+'</select>')+
        field('Дополнительные постоянные затраты, ₽','<input type="number" min="0" step=".01" name="extraFixed" value="'+escape(state.extraFixed??'0')+'">')+
        field('Вложения в продвижение, ₽','<input type="number" min="0" step=".01" name="promoSpend" value="'+escape(state.promoSpend??'0')+'">')+
        field('Целевой прирост прибыли, ₽','<input type="number" min="0" step=".01" name="goalProfit" value="'+escape(state.goalProfit??'0')+'">')+
        '</div>'+formRows+'<div id="sa-scenario-total"></div></details>';
    }

    function updateScenario(section) {
      const totals = {baseline:[],price:[],volume:[], baselineHours:[], priceHours:[], volumeHours:[]};
      const managerRate = core.num(section.dataset.managerRate);
      const rateForProfit = managerRate ?? 0;
      const extra = core.num(section.querySelector('[name="extraFixed"]').value);
      const ad = core.num(section.querySelector('[name="promoSpend"]').value);
      const targetGain = core.num(section.querySelector('[name="goalProfit"]').value);
      const fullExtras=extra==null||ad==null?null:extra+ad;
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
        const perUnitOverhead=core.num(forms.get(row.dataset.id)?.overhead);
        const reverse = target==null||(mode==='net'&&perUnitOverhead==null)||newTerms.rate==null?null:
          core.targetPrice({...newTerms,rate:newTerms.rate+rateForProfit,
            target:mode==='percent'?target/100:target+(mode==='net'?perUnitOverhead:0),mode:mode==='net'?'amount':mode});
        const needed=baseline&&price?core.breakEvenQuantity(Math.max(0,baseline.margin-rateForProfit*baseline.revenue),
          price.unit-rateForProfit*get('price')):null;
        const adjustedUnit=volume?volume.unit-rateForProfit*get('oldPrice'):null;
        const targetSales=fullExtras!=null&&targetGain!=null&&adjustedUnit>0?
          Math.ceil((targetGain+fullExtras)/adjustedUnit):null;
        if (!missing) {
          totals.baselineHours.push(minutes>0?minutes*get('oldQuantity')/60:null);
          totals.priceHours.push(minutes>0?minutes*get('quantity')/60:null);
          totals.volumeHours.push(minutes>0?minutes*get('volume')/60:null);
        }
        const drop = needed!=null&&get('oldQuantity')>0?1-needed/get('oldQuantity'):null;
        const tableRows = [['База',baseline],['Новая цена',price],['Рост объёма',volume]];
        out.innerHTML = '<div class="sa-table-wrap"><table><thead><tr><th>Сценарий</th><th>Выручка</th><th>Прямые затраты</th>'+
          '<th>Маржинальный доход</th><th>Маржинальность</th><th>Маржинальный доход / час</th></tr></thead><tbody>'+
          tableRows.map(([name,x])=>'<tr><th scope="row">'+name+'</th><td>'+cash(x?.revenue)+'</td><td>'+cash(x?.costs)+
            '</td><td>'+cash(x?.margin)+'</td><td>'+percent(x?.percent)+'</td><td>'+cash(x?.hourly)+'</td></tr>').join('')+'</tbody></table></div>'+
          (needed!=null?'<p>Чтобы сохранить прежний маржинальный доход: от <b>'+number(needed)+'</b> продаж. '+
            (drop>=0?'Допустимое снижение: '+percent(drop)+'.':drop<0?'Необходимый рост: '+percent(-drop)+'.':'')+'</p>':
            '<p class="sa-muted">Порог не рассчитан без заполненных затрат и положительного маржинального дохода на продажу.</p>')+
          (target!=null?'<p>Цена под цель: <b>'+cash(reverse)+'</b>'+(reverse==null?' · недостижима или не хватает затрат':'')+
            (mode==='net'?' · при сохранении текущих общих расходов на единицу':'')+'</p>':'')+
          (targetSales!=null?'<p>При текущей цене для заданного прироста: <b>'+number(targetSales)+'</b> дополнительных продаж'+
            (minutes>0?' · '+number(targetSales*minutes/60)+' ч':'')+'. Если анализируется несколько услуг, это самостоятельная альтернатива для каждой.</p>':'');
      }
      const out = section.querySelector('#sa-scenario-total');
      if (!totals.baseline.length && !bad.length) {out.textContent='';return;}
      if (bad.length) {out.innerHTML='<p>Для итога заполните допущения по всем выбранным услугам.</p>';return;}
      const previousProfit = core.num(section.dataset.profit);
      const oldMargin = core.sum(totals.baseline.map(r=>r.margin));
      const baselineRevenue = core.sum(totals.baseline.map(r=>r.revenue));
      const delta = strategy => {
        if (fullExtras == null) return null;
        const revenueChange = core.sum(totals[strategy].map(r=>r.revenue))-baselineRevenue;
        return core.sum(totals[strategy].map(r=>r.margin))-oldMargin-fullExtras-rateForProfit*revenueChange;
      };
      const priceDelta = delta('price');
      const volumeDelta = delta('volume');
      out.innerHTML=metrics([['Δ по сценарию · новые цены',cash(priceDelta)],['Δ по сценарию · рост объёма',cash(volumeDelta)],
        ['Прибыль студии · новые цены',cash(previousProfit!=null&&priceDelta!=null?previousProfit+priceDelta:null)],
        ['Прибыль студии · рост объёма',cash(previousProfit!=null&&volumeDelta!=null?previousProfit+volumeDelta:null)],
        ['Доп. рабочие часы · новые цены',number(totals.priceHours.includes(null)||totals.baselineHours.includes(null)?null:core.sum(totals.priceHours)-core.sum(totals.baselineHours))],
        ['Доп. рабочие часы · рост объёма',number(totals.volumeHours.includes(null)||totals.baselineHours.includes(null)?null:core.sum(totals.volumeHours)-core.sum(totals.baselineHours))],
        ['Предел расходов на продвижение · новые цены',cash(priceDelta==null||targetGain==null?null:Math.max(0,priceDelta+ad-targetGain))],
        ['Предел расходов на продвижение · рост объёма',cash(volumeDelta==null||targetGain==null?null:Math.max(0,volumeDelta+ad-targetGain))]])+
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
        renderPeriodic(operations,month,main)+
        '<details class="sa-note"><summary>Как читать сигналы</summary><p>Рост суммы от 20% или доли от 2 п. п. — повод проверить причину, не доказательство перерасхода. Крупная операция: от трёх медианных сумм категории при наличии минимум четырёх прошлых операций. Разовые платежи и закупки требуют проверки периода потребления. Среднее — до шести завершённых месяцев с данными. Показатель на визит — отношение расхода категории к завершённым визитам онлайн-записи, не себестоимость услуги.</p></details></section>';
    }

    function renderPeriodic(operations,month,main) {
      const terms=stored().terms||{};
      const periodic=model.periodicExpenses(operations,month,terms);
      const candidate=periodic.termCandidates;
      return '<details class="sa-note" id="sa-periodic"'+(state.periodicOpen?' open':'')+'><summary>Лицензии и периодические платежи</summary>'+
        '<p>Отдельный аналитический вид: делим подтверждённую оплату на месяцы использования, начиная с месяца платежа. Кассовые операции и сводка остаются прежними. Неизвестный срок не подставляем.</p>'+
        metrics([['Расходы по сводке',main.known?cash(main.amount):'—'],['Периодические оплаты в месяце',cash(periodic.paid)],
          ['Доля платежей за этот месяц',cash(periodic.attributable)],['Расходы с распределением',main.known?cash(main.amount-periodic.paid+periodic.attributable):'—']])+
        (periodic.spread.length?'<ul>'+periodic.spread.map(({row,months,amount})=>'<li>'+escape(row.description??row.category)+
          ' · '+escape(row.date)+' · '+cash(amount)+' из '+cash(core.num(row.amount))+' · '+months+' мес.</li>').join('')+'</ul>':'')+
        (candidate.length?'<form id="sa-terms"><div class="sa-table-wrap"><table><thead><tr><th>Оплата</th><th>Сумма</th><th>Срок, месяцев</th></tr></thead><tbody>'+
          candidate.map(row=>{
            const defaultTerm=/mao\s*bot|мао\s*бот/u.test(core.normalize(row.description))?3:'';
            return '<tr><th scope="row">'+escape(row.description??row.category)+' · '+escape(row.date)+'</th><td>'+cash(core.num(row.amount))+
              '</td><td><input aria-label="Срок '+escape(row.description??row.category)+'" name="'+escape(row.id)+'" type="number" min="0" max="36" step="1" placeholder="Не подтверждён" value="'+escape(terms[row.id]??defaultTerm)+'"></td></tr>';
          }).join('')+'</tbody></table></div><button class="sa-button">Сохранить только аналитические сроки</button></form>':'')+
        '<p class="sa-muted">amoCRM — лицензия студии; срок конкретной оплаты уточняется по счёту. Timeweb: хозяйственный сдвиг автоплатежа не считаем дублем и не переносим исторические расходы между проектами автоматически.</p></details>';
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

    function addScenario(serviceId) {
      if (!serviceId||forms.has(serviceId)) return;
      const index=modelIndex();
      const {entries,promo,operations}=adapter.data();
      const [start,end]=range(state.month);
      const from=state.start||start,to=state.end||end;
      const inputs={entries,visits:source.visits,index,from,to,costs:stored().costs||{},masterAliases:source.masterAliases};
      const row=core.unitRows({...inputs,master:state.master}).find(item=>item.id===serviceId);
      if (!row) return;
      const months=[...new Set([...operations.map(item=>item.date.slice(0,7)),...adapter.months()])].sort();
      const base=model.allocation(core.unitRows(inputs),periodFor(months,adapter.data(),from,to),promo,index.resolve)
        .rows.find(item=>item.id===serviceId);
      const oldPrice=row.check??row.price;
      const observedPayout=row.completePayroll?core.ratio(row.payrollTotal,row.financeCount):null;
      const baseMaterials=row.materials ?? core.ratio(base?.estimatedMaterials,base?.financeCount);
      forms.set(row.id,{oldPrice,price:oldPrice,oldQuantity:row.financeCount||row.count,
        quantity:row.financeCount||row.count,volume:row.financeCount||row.count,oldSupply:baseMaterials,supply:row.materials,
        oldFixed:observedPayout==null?null:core.money(observedPayout),oldRate:observedPayout==null?null:0,
        oldOther:row.other,other:row.other,minutes:(base?.minutes!=null&&base.financeCount>0)?base.minutes/base.financeCount:row.standardMinutes,
        overhead:core.ratio(base?.distribution,base?.financeCount),mode:'percent'});
      render();
      unit.querySelector('#sa-scenario')?.scrollIntoView({block:'start',behavior:'instant'});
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
          if(data.section==='unit')state.tableOpen=true;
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
        if (data.scenarioService) addScenario(data.scenarioService);
        if (data.removeScenario) {forms.delete(data.removeScenario);render();}
      });
      panel.addEventListener('change',async event=>{
        const target=event.target;
        if (target.dataset.field) {
          const id=target.dataset.field;
          state[id]=target.type==='checkbox'?target.checked:target.value;
          if(['segment','compare'].includes(id))state.tableOpen=true;
          if (id==='month') state.start=state.end='';
          render();
        }
        if (target.dataset.chart) {
          state.chartCats=[...expenses.querySelectorAll('[data-chart]:checked')].slice(0,3).map(x=>x.dataset.chart);
          render();
        }
        if (target.id==='sa-scenario-add') addScenario(target.value);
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
        if (!['sa-cost-form','sa-budget','sa-mapping','sa-terms'].includes(form.id)) return;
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
        } else if (form.id==='sa-terms') {
          const current=stored();
          const terms={...current.terms};
          for(const [id,value] of data.entries()) {
            if(value==='') delete terms[id];
            else terms[id]=Number(value);
          }
          localStorage.setItem(serviceKey,JSON.stringify({...current,terms}));
          state.periodicOpen=true;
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
        if (['extraFixed','promoSpend','goalProfit'].includes(input.name)) state[input.name]=input.value;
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

(function (root) {
  'use strict';
  const core = root.StudioAnalysisCore;
  const model = root.StudioProfit;
  const D=root.StudioDecomposition;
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
  const today = () => new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Yekaterinburg',
    year:'numeric', month:'2-digit', day:'2-digit'}).format(new Date());

  function setup(adapter) {
    const unit = document.getElementById('studio-unit');
    const expenses = document.getElementById('studio-expenses');
    const modelPanel=document.getElementById('studio-model');
    if (!unit || !expenses || !modelPanel) return () => {};
    const state={demo:sessionStorage.getItem('studio-training')==='true',month:sessionStorage.getItem('studio-scenario-month')??'',master:'',category:'',selected:'',rank:'profit',allRank:false,allMaterials:false,tableOpen:true,catalogPage:0,moneyPart:'',
      unitSort:'profit',expenseSort:'amount',unitDirection:-1,expenseDirection:-1,expenseMonth:'',
      expenseDetails:null,chartCats:[]};
    let source = {services:[], visits:[], status:'UNAVAILABLE'};
    const masterKey = value => source.masterAliases?.[core.normalize(value)] ?? core.normalize(value);
    let importRows = null;
    let workbookScript = null;
    let sourceRequestedAt = 0;
    const forms = new Map();
    let focusedService,scope;
    const modelHome=modelPanel.parentElement;
    const scenarioScope=()=>JSON.stringify([state.month,state.demo?'training':'studio']);
    function persistScenario(){
      if(scope)sessionStorage.setItem('studio-model:'+scope,JSON.stringify({forms:[...forms],focusedService,ad:state.ad,extra:state.extra,shifts:state.shifts}));
    }

    function stored() {
      try { return JSON.parse(localStorage.getItem(serviceKey)) || {}; }
      catch { return {}; }
    }
    function store(part, changes) {
      const current = stored();
      const updated = {...current, [part]: {...current[part], ...changes}};
      localStorage.setItem(serviceKey, JSON.stringify(updated));
      if(['expenseClasses','recurringClasses','recognizedLines','materialMembership','materialAssignments','materialPolicy','monthReviews'].includes(part))queueMicrotask(render);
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
    const rankLabels={profit:'За период',perSale:'С процедуры',profitRatio:'Рентабельность',margin:'Маржинальный доход',perHour:'На час'};
    const signed=value=>value==null?'—':(value>0?'+':'')+cash(value);
    const color=value=>value>0?'sa-positive':value<0?'sa-negative-text':'';
    const trend=(now,before,rate=false)=>now==null||before==null?'—':
      rate?((now-before)>0?'+':'')+points(now-before):signed(now-before);
    const classValue=v=>'<b class="'+color(v)+'">'+signed(v)+'</b>';
    const availableMonths=()=>[...new Set([...adapter.months(),...Object.keys(stored().comparison??{}),...source.visits.map(row=>row.date.slice(0,7))])].sort();
    const realPeriod=()=>D.analyze(adapter,state.month,source,stored(),'normalized');

    function monthData(){
      const real=realPeriod();
      if(!state.demo)return real;
      const services=[
        ['rf','RF-лифтинг','Аппаратная косметология','Ксения',3000,3,0,60,100],
        ['velvet','Velvet ресниц','Ресницы','Ирина',2500,6,1000,0,200],
        ['filler','Филлеры, Корея','Инъекции','Елена',13000,2,7300,0,0]
      ].map(([id,name,category,master,price,observed,fixed,rate,materialsPerSale])=>{
        const revenue=price*observed,payout=observed*(fixed+price*rate/100),materials=observed*materialsPerSale;
        const referenceOverhead=price*.3,overhead=referenceOverhead*observed;
        const margin=revenue*.88-payout-materials,profit=margin-overhead;
        return {id,name,category,master,price,observed,check:price,count:observed,fixed,rate,materialsPerSale,revenue,payout,materials,
          referenceOverhead,overhead,margin,profit,perSale:profit/observed,profitRatio:profit/revenue,costUnit:(revenue-profit)/observed,
          entries:[{master}],training:true};
      });
      return {...real,normalized:true,preliminary:false,fullModelProfit:1500,revenue:50000,serviceRevenue:50000,
        normalizedMaterials:1500,overhead:15000,variable:1000,taxes:600,acquiring:400,load:{plan:15000,revenue:50000,totals:{percentage:1000}},
        payroll:{mastersTotal:26000,managerDaysInMonth:30,managerShifts:1,managerShiftRate:6000,managerPercentPay:5000},
        entries:[],index:{ids:new Map(services.map(s=>[s.id,s]))},view:()=>services};
    }
    function datasetControl(){
      return field('Данные','<select data-field="dataset">'+option('studio','Студия',state.demo?'training':'studio')+
        option('training','Учебный месяц',state.demo?'training':'studio')+'</select>');
    }
    function summaryCards(period,previous) {
      const a=period.summary,b=previous.known&&state.month<today().slice(0,7)?previous.summary:{};
      const items=[
        ['Поступления',a.totalIncome,b.totalIncome,cash],
        ['Общие расходы',a.totalWithRent,b.totalWithRent,cash],
        ['Управленческая прибыль',a.netProfit,b.netProfit,cash],
        ['Рентабельность',core.ratio(a.netProfit,a.totalIncome),core.ratio(b.netProfit,b.totalIncome),percent],
      ];
      return '<div class="sa-metrics sa-kpis">'+items.map(([label,value,last,format],i)=>
        '<div><span>'+label+'</span><strong>'+format(value)+'</strong><small>'+
        (last==null?'Нет сравнения':'К предыдущему месяцу: '+trend(value,last,i===3))+'</small></div>').join('')+'</div>'+
        (state.month>=today().slice(0,7)?'<p class="sa-muted">Месяц не завершён: сравнение с полным предыдущим месяцем не показано.</p>':'');
    }

    function moneyMap(p) {
      const s=p.summary,supplies=p.cashSupplies??p.supplies;
      const pieces=[
        ['masters','Выплаты мастерам',p.payroll.mastersTotal],
        ['payroll','Остальные выплаты',s.fot-p.payroll.mastersTotal],
        ['materials','Материалы',supplies.paid],
        ['other','Другие расходы',s.totalWithRent-s.fot-supplies.paid],
        ['result','Прибыль',s.netProfit],
      ];
      const max=Math.max(1,core.sum(pieces.map(([, ,v])=>Math.max(0,v))));
      const focus=pieces.find(([id])=>id===state.moneyPart);
      let detail='';
      if(focus){
        const section={
          masters:()=>Object.entries(p.entries.reduce((out,row)=>{
            const name=row.master||'Не указан';
            return {...out,[name]:(out[name]??0)+(core.num(row.masterPayout)??0)};
          },{})),
          payroll:()=>[['Зафиксировано / учтено',s.fot],['Начисления мастерам',p.payroll.mastersTotal],
            ['Смены менеджера · текущий пересчёт',p.payroll.managerShiftPay],['Процент менеджера · текущий пересчёт',p.payroll.managerPercentPay],
            ['Уборка · текущий пересчёт',p.payroll.cleaningTotal],['Разница пересчёта с учтённым',p.postedDifference]],
          materials:()=>supplies.pools.map(row=>[row.label+(row.count?' · '+row.count+' записей':''),row.amount]),
          other:()=>Object.entries(p.rows.filter(o=>o.type==='expense'&&!D.isMaterials(o.category)&&core.normalize(o.category)!=='фонд оплаты труда')
            .reduce((acc,row)=>({...acc,[row.category]:(acc[row.category]??0)+(core.num(row.amount)??0)}),{})),
          result:()=>[['Поступления',s.totalIncome],['Учтённые расходы',s.totalWithRent],['Управленческая прибыль',s.netProfit]],
        }[focus[0]]();
        detail='<div class="sa-map-detail"><h4>'+focus[1]+'</h4><dl>'+section.map(([name,amount])=>
          '<div><dt>'+escape(name)+'</dt><dd>'+cash(amount)+'</dd></div>').join('')+'</dl></div>';
      }
      return '<section class="sa-block"><h3>Куда уходят деньги</h3><div class="sa-money-map" aria-hidden="true">'+pieces.map(([id,,value])=>
        '<i data-kind="'+id+'" style="width:'+Math.max(0,value)/max*100+'%"></i>').join('')+'</div>'+
        '<div class="sa-map-legend">'+pieces.map(([id,label,value])=>
          '<button type="button" data-money-part="'+id+'" aria-pressed="'+(state.moneyPart===id)+'"><i data-kind="'+id+'"></i><span>'+label+
          '</span><b>'+cash(value)+'</b><small>'+percent(core.ratio(value,s.totalIncome))+'</small></button>').join('')+'</div>'+
        (pieces.some(([, ,value])=>value<0)?'<p class="sa-muted">Отрицательные значения вынесены из полосы.</p>':'')+detail+'</section>';
    }

    function bars(title,rows,key,format,kind='plain') {
      if(kind==='profit'){
        if(key==='perHour'&&!rows.some(r=>r.perHour!=null))key='profit';
        format=key==='profitRatio'?percent:signed;
        title=rankLabels[key]+' · рейтинг услуг';
      }
      const selection=rows.filter(r=>r[key]!=null&&(kind!=='materials'||r.observed>0)).sort((a,b)=>b[key]-a[key]);
      const expanded=kind==='profit'?state.allRank:kind==='materials'&&state.allMaterials;
      const limit=kind==='profit'?8:6;
      const low=kind==='profit'&&!expanded?selection.filter(row=>row[key]<0).slice(-2):[];
      const shown=expanded?selection:[...selection.filter(row=>!low.includes(row)).slice(0,limit-low.length),...low];
      if(!shown.length)return '<section class="sa-block"><h3>'+title+'</h3><p class="sa-muted">Недостаточно сопоставимых данных.</p></section>';
      const max=Math.max(...shown.map(row=>Math.abs(row[key])),1);
      const dual=shown.some(r=>r[key]<0)&&shown.some(r=>r[key]>=0);
      return '<section class="sa-block"><div class="sa-block-head"><h3>'+title+'</h3>'+
        (kind==='profit'?'<div class="sa-switch" role="group" aria-label="Показатель рейтинга">'+
          Object.entries(rankLabels).filter(([id])=>id!=='perHour'||rows.some(r=>r.perHour!=null)).map(([id,label])=>'<button data-rank="'+id+'" aria-pressed="'+(key===id)+'">'+label+'</button>').join('')+'</div>':'')+
        '</div><div class="sa-bar-list'+(dual?' sa-dual':'')+'">'+shown.map(row=>{
          const value=row[key];
          const meta=kind==='profit'?number(row.observed)+' записей · '+cash(row.revenue):
            kind==='materials'?(value<0?'Не покрывает затраты даже без материалов':'В расчёте: '+cash(row.materialsPerSale)+' · '+row.mode):
            key==='hours'&&row.durationSource?row.durationSource:'';
          return '<div class="sa-bar-row"><div class="sa-bar-title"><button class="sa-link" data-scenario-service="'+escape(row.id)+'">'+
            escape(row.name)+'</button>'+(meta?'<small>'+escape(meta)+'</small>':'')+'</div>'+
            '<div class="sa-meter" aria-hidden="true"><i class="'+(value<0?'minus':'plus')+'" style="--portion:'+Math.abs(value)/max*(dual?50:100)+'%"></i></div>'+
            '<strong class="'+color(value)+'">'+format(value)+'</strong>'+
            (kind==='profit'?'<button class="sa-icon-button" data-scenario-service="'+escape(row.id)+'" aria-label="Моделировать: '+escape(row.name)+'" title="Моделировать">Модель</button>':'')+
            '</div>';
        }).join('')+'</div>'+
        ((kind==='profit'||kind==='materials')&&selection.length>limit?'<button class="sa-button sa-subtle" '+
          (kind==='profit'?'data-all-rank':'data-all-materials')+'>'+(expanded?'Только основные':'Показать все '+selection.length)+'</button>':'')+'</section>';
    }

    function growth(rows,p) {
      const complete=rows.filter(r=>r.profit!=null&&r.observed>0);
      const result=[];
      const lead=[...complete].sort((a,b)=>b.profit-a.profit).find(r=>r.profit>0);
      if(lead)result.push(['Проверить потенциал продвижения',lead,
        signed(lead.profit)+' после распределения. До увеличения рекламы проверьте свободные часы и цену привлечения.']);
      const low=[...complete].filter(r=>r.perSale<0&&!r.injection).sort((a,b)=>b.observed-a.observed)[0];
      if(low)result.push(['Проверить цену',low,signed(low.perSale)+' с процедуры при '+low.observed+' записях. Проверьте сценарий цены и снижение объёма.']);
      const injection=[...complete].filter(r=>r.injection).sort((a,b)=>a.perSale-b.perSale)[0];
      if(injection)result.push(['Сверить препараты',injection,signed(injection.perSale)+' с процедуры по распределению. Уточните, включены ли препараты в выплату мастеру.']);
      const spread=complete.map(row=>{
        const paid=new Map();
        for(const x of row.entries) {
          if(!paid.has(x.master))paid.set(x.master,[]);
          paid.get(x.master).push(core.num(x.masterPayout));
        }
        const rates=[...paid.values()].filter(list=>list.length>=2).map(list=>core.ratio(core.sum(list),list.length));
        return {row,delta:rates.length>1?Math.max(...rates)-Math.min(...rates):0};
      }).sort((a,b)=>b.delta-a.delta)[0];
      if(spread?.delta>0)result.push(['Сравнить начисления мастеров',spread.row,
        'Разница средних выплат — '+cash(spread.delta)+' на запись. Откройте разбивку по мастерам.']);
      return '<section class="sa-block"><h3>Точки роста</h3><div class="sa-growth">'+
        result.map(([title,row,text])=>'<div><span>'+title+'</span><button class="sa-link" data-service="'+escape(row.id)+'">'+
          escape(row.name)+'</button><p>'+escape(text)+'</p></div>').join('')+'</div>'+
        (result.length?'':'<p>В выбранном срезе недостаточно данных для рекомендации.</p>')+
        '<details class="sa-note"><summary>Что уточнить в первую очередь</summary><p>Материалы для услуг с большим вкладом; состав выплат по инъекциям; связь оплаченного визита с начислением. Для усиления рекламы — свободные часы и цена привлечения оплаченного визита. По '+p.without.length+' строкам нет положительной суммы: это сверка, а не доказательство бесплатного визита.</p></details></section>';
    }

    function loadCard(p) {
      const {plan,revenue,totals,coverage}=p.load;
      const lines=state.demo?[['Смены менеджера',6000],['Уборка',4000],['Коммунальные',2400],['Сервисы',1800],['Связь',800]]:
        [['Общие платежи месяца',totals.common],['Смены менеджера',p.payroll.managerShiftPay],['Уборка',p.payroll.cleaningTotal],
         ['Снять платежи за несколько месяцев',-coverage.paid],['Доля периодических платежей месяца',coverage.attributable]];
      return '<section class="sa-block"><h3>Общая расходная нагрузка</h3>'+metrics([['Общие расходы за месяц',cash(plan)],['Базовая выручка',cash(revenue)],['Коэффициент нагрузки',percent(core.ratio(plan,revenue))]])+
        '<details><summary>Состав и формула</summary>'+metrics(lines.map(([k,v])=>[k,cash(v)]))+
        '<p>Общие расходы / базовая выручка: '+cash(plan)+' / '+cash(revenue)+' = '+percent(core.ratio(plan,revenue))+'. Процентные расходы сюда не входят.</p></details></section>';
    }
    function costBreakdown(expenses){
      return '<section class="sa-block"><h3>Куда уходят деньги</h3>'+metrics(Object.entries(expenses).filter(([,v])=>v!==0).map(([k,v])=>[k,cash(v)]))+'</section>';
    }
    function scenarioRankRow(r){
      return {...r.base,profit:r.profit,count:r.qty,observed:r.qty,revenue:r.revenue,perSale:r.unit,margin:r.margin,
        profitRatio:core.ratio(r.profit,r.revenue),perHour:r.hour,hours:r.hours,costUnit:core.ratio(r.revenue-r.profit,r.qty),check:core.ratio(r.revenue,r.qty)};
    }
    function rememberCatalog(){
      const section=unit.querySelector('#sa-units-table');
      section.ontoggle=()=>{if(section.isConnected)state.tableOpen=section.open;};
    }

    function directionRanking(rows){
      const groups=new Map();
      for(const row of rows){
        if(!row.category||!row.observed)continue;
        if(!groups.has(row.category))groups.set(row.category,[]);
        groups.get(row.category).push(row);
      }
      if(groups.size<2)return '';
      const ranked=[...groups].map(([name,items])=>({name,items,profit:items.every(r=>r.profit!=null)?core.sum(items.map(r=>r.profit)):null}));
      return '<details class="sa-note"><summary>Прибыль по направлениям</summary>'+ranked.sort((a,b)=>(b.profit??-Infinity)-(a.profit??-Infinity)).map(g=>
        '<details><summary>'+escape(g.name)+' · '+(g.profit==null?'не все затраты известны':signed(g.profit))+'</summary>'+
        g.items.map(r=>'<button class="sa-link" data-scenario-service="'+escape(r.id)+'">'+escape(r.name)+' · '+signed(r.profit)+'</button>').join('<br>')+'</details>').join('')+'</details>';
    }
    function renderUnit(months) {
      if(state.demo){
        const p=monthData(),base=p.view();
        const result=D.scenario(p,base.map(row=>({base:row,values:forms.get(row.id)??initial(row)})),{extra:state.extra,ad:state.ad,shifts:state.shifts});
        const after=state.after&&result;
        const rows=after?result.details.map(scenarioRankRow):base;
        const revenue=after?result.revenue:50000,profit=after?result.profit:1500;
        unit.innerHTML='<section class="card sa-panel"><div class="sa-head"><h2>Экономика услуг · учебный месяц</h2>'+datasetControl()+
          '<button class="sa-button" data-after>'+ (after?'Вернуться к базе':'После изменений')+'</button></div>'+
          metrics([['Выручка',cash(revenue)],['Расходы',cash(revenue-profit)],['Прибыль',cash(profit)],['Рентабельность',percent(core.ratio(profit,revenue))]])+
          '<div class="sa-charts">'+costBreakdown(after?result.expenses:{'Мастерам':26000,'Материалы':1500,'Процентные расходы':6000,'Общие расходы базы':15000})+loadCard(p)+'</div>'+
          '<div class="sa-charts">'+bars('Прибыль по услугам',rows,state.rank,signed,'profit')+bars('Посещения',rows,'count',number)+'</div>'+
          '<details id="sa-units-table"'+(state.tableOpen?' open':'')+'><summary>Все услуги · '+rows.length+'</summary><div class="sa-table-wrap"><table><thead><tr><th>Услуга</th><th>Посещения</th><th>Чек</th><th>Себестоимость / визит</th><th>Прибыль / визит</th><th>Рентабельность</th><th>Прибыль за месяц</th></tr></thead><tbody>'+
          rows.map(r=>'<tr><th><button class="sa-link" data-scenario-service="'+escape(r.id)+'">'+escape(r.name)+'</button></th>'+
            [r.count,cash(core.ratio(r.revenue,r.count)),cash(core.ratio(r.revenue-r.profit,r.count)),cash(core.ratio(r.profit,r.count)),percent(core.ratio(r.profit,r.revenue)),classValue(r.profit)].map(v=>'<td>'+v+'</td>').join('')+'</tr>').join('')+'</tbody></table></div></details></section>';
        rememberCatalog();return;
      }
      if(!months.length){unit.innerHTML=datasetControl()+'<p>Нет данных за месяц.</p>';return;}
      const p=realPeriod(),all=p.view();
      const baselineRows=p.view(state.master,state.category);
      const choices=scenarioRows(p).filter(r=>forms.has(r.id)).map(base=>({base,values:forms.get(base.id)}));
      const forecast=state.after&&D.scenario(p,choices,{ad:state.ad,extra:state.extra,shifts:state.shifts});
      const changes=new Map((forecast?.details??[]).map(r=>[r.base.id,r]));
      const rows=baselineRows.map(base=>{
        const r=changes.get(base.id);
        return r?scenarioRankRow(r):base;
      });
      const previous=D.actualPeriod(adapter,core.shiftMonth(state.month,-1));
      const masters=[...new Map(p.entries.map(e=>[masterKey(e.master),e.master])).entries()].filter(([k])=>k).sort((a,b)=>a[1].localeCompare(b[1],'ru'));
      const knownIds=new Set(all.map(row=>row.id));
      const catalogOnly=source.services.filter(r=>r.active!==false&&!knownIds.has(r.id)).map(r=>({...r,check:r.price,observed:0}));
      const categories=[...new Set([...all,...catalogOnly].map(row=>row.category).filter(Boolean))].sort();
      const table=sortRows([...rows,...(state.master?[]:catalogOnly.filter(r=>!state.category||state.category===r.category))],'unit');
      unit.innerHTML='<section class="card sa-panel"><div class="sa-head"><div><h2>Экономика услуг</h2></div>'+
        '<div class="sa-filters">'+datasetControl()+field('Месяц','<select data-field="month">'+monthOptions(months,state.month)+'</select>')+
        field('Мастер','<select data-field="master">'+option('','Все мастера',state.master)+masters.map(([id,name])=>option(id,name,state.master)).join('')+'</select>')+
        field('Категория','<select data-field="category">'+option('','Все категории',state.category)+categories.map(x=>option(x,x,state.category)).join('')+'</select></div></div>')+
        '<button class="sa-button" data-after>'+ (state.after?'Показать кассовый факт':'После изменений')+'</button>'+
        (state.after?(forecast?'<h3>Сценарий · нормализованная экономика</h3>'+metrics([['Выручка',cash(forecast.revenue)],['Расходы',cash(forecast.revenue-forecast.profit)],['Прибыль',cash(forecast.profit)],['Рентабельность',percent(forecast.profitRate)]]):'<p>Заполните недостающие параметры сценария.</p>'):'<h3>Кассовый факт</h3>'+summaryCards(p,previous))+(state.master||state.category?'<p class="sa-muted">Сводка относится ко всей студии. Фильтр применён к услугам ниже.</p>':'')+
        '<div class="sa-charts">'+(forecast?costBreakdown(forecast.expenses):'<div><small>Кассовый факт</small>'+moneyMap(p)+'</div>')+loadCard(p)+'</div><details class="sa-note"><summary>Проверка данных</summary><div id="sa-month-review"></div></details><details class="sa-note"><summary>Настройки месяца</summary><div id="sa-month-archive"></div></details><details class="sa-note" id="sa-material-history"><summary>Расчёт стоимости материалов</summary><div></div></details>'+bars('Расчётная прибыль после распределения всех затрат',rows,state.rank,state.rank==='profitRatio'?percent:signed,'profit')+
        bars('Предельная стоимость материалов на процедуру',rows,'limit',signed,'materials')+
        '<div class="sa-charts">'+(rows.some(r=>r.count>0)?bars('Завершённые визиты',rows,'count',number):'')+(rows.some(r=>r.hours>0)?bars('Занятое время, часов',rows,'hours',number):'')+
        (rows.some(r=>r.perHour!=null)?bars('Расчётная прибыль на час',rows,'perHour',signed):'')+'</div>'+(p.preliminary?'':growth(rows,p))+
        directionRanking(rows)+'<div id="sa-service-detail"></div><details class="sa-note" id="sa-units-table"'+(state.tableOpen?' open':'')+'><summary>Все услуги · '+table.length+'</summary><div class="sa-filters"><label>Название<input type="search" id="sa-unit-search"></label><label>Прибыльность<select id="sa-unit-profit"><option value="">Все</option><option value="positive">С прибылью</option><option value="negative">С убытком</option><option value="unknown">Недостаточно данных</option><option value="zero">Без прибыли</option></select></label></div>'+
        '<div class="sa-table-wrap" role="region" tabindex="0" aria-label="Таблица экономики услуг"><table><thead><tr>'+
        [['Услуга','name'],['Количество','observed'],['Цена','check'],['Себестоимость','costUnit'],
          ['Прибыль с процедуры','perSale'],['Рентабельность','profitRatio'],['Минимальный чек','minPrice'],['Прибыль за месяц','profit']]
          .map(([label,key])=>col(label,key,'unit')).join('')+'</tr></thead><tbody>'+
        '</tbody></table></div><div class="sa-pager"><span role="status"></span><button type="button" data-prev>Назад</button><button type="button" data-next>Далее</button></div></details></section>';
      rememberCatalog();
      const search=unit.querySelector('#sa-unit-search'),filter=unit.querySelector('#sa-unit-profit');
      search.value=state.query??'';filter.value=state.outcome??'';
      const pager=unit.querySelector('.sa-pager');
      function showPage(){
        const query=search.value.trim().toLocaleLowerCase('ru');
        const matches=table.filter(row=>{
          const outcome=row.profit==null?'unknown':row.profit>0?'positive':row.profit<0?'negative':'zero';
          return row.name.toLocaleLowerCase('ru').includes(query)&&(!filter.value||outcome===filter.value);
        });
        const pages=Math.max(1,Math.ceil(matches.length/12));
        state.catalogPage=Math.min(pages-1,Math.max(0,state.catalogPage));
        const start=state.catalogPage*12;
        unit.querySelector('#sa-units-table tbody').innerHTML=matches.slice(start,start+12).map(row=>'<tr data-outcome="'+(row.profit==null?'unknown':row.profit>0?'positive':row.profit<0?'negative':'zero')+'"><th><button class="sa-link" data-service="'+escape(row.id)+'">'+escape(row.name)+'</button> <button class="sa-link" data-scenario-service="'+escape(row.id)+'">Модель</button></th>'+
          [number(row.observed),cash(row.check),cash(row.costUnit),signed(row.perSale),percent(row.profitRatio),cash(row.minPrice),signed(row.profit)]
            .map(value=>'<td>'+value+'</td>').join('')+'</tr>').join('');
        pager.querySelector('span').textContent=matches.length?'Страница '+(state.catalogPage+1)+' из '+pages+' · Услуг: '+matches.length:'Нет подходящих услуг';
        pager.querySelector('[data-prev]').disabled=!state.catalogPage;
        pager.querySelector('[data-next]').disabled=state.catalogPage+1>=pages;
      }
      search.oninput=filter.onchange=()=>{state.query=search.value;state.outcome=filter.value;state.catalogPage=0;showPage();};
      pager.querySelector('[data-prev]').onclick=()=>{state.catalogPage--;showPage();};
      pager.querySelector('[data-next]').onclick=()=>{state.catalogPage++;showPage();};
      showPage();
      const directory=document.getElementById('sa-directory-tools');
      const directoryRows=[...p.index.ids.values()];
      const selectedCost=directoryRows.find(item=>item.id===state.editCost)??directoryRows[0];
      if(directory)directory.innerHTML=field('Затраты услуги · '+state.month,'<select id="sa-cost-service">'+directoryRows.map(item=>option(item.id,item.name,selectedCost?.id)).join('')+'</select>')+
        (selectedCost?costForm(selectedCost):'')+
        '<details class="sa-note" id="sa-import"'+(importRows?' open':'')+'><summary>Уточнить затраты · редактирование и импорт</summary>'+
        '<p>Импорт сохраняет карточки затрат и исторические записи. Чтобы применить норму к расчёту, подтвердите её в услуге для выбранного месяца.</p>'+
        '<button type="button" class="sa-button" data-template>Скачать шаблон CSV</button> '+
        '<input type="file" id="sa-upload" aria-label="Файл затрат" accept=".csv,.xlsx"> <span id="sa-import-message" role="status"></span>'+
        '<div id="sa-import-preview"></div></details>';
      const selected=rows.find(row=>row.id===state.selected);
      if(selected)renderService(selected,p,masters);
      if(importRows)showImport(importRows,p.index);
    }

    function costForm(row){
      const norm=stored().norms?.[state.month]?.[row.id],possibleBudget=stored().costs?.[row.id];
      return ('<form id="sa-norm" data-id="'+escape(row.id)+'" class="sa-filters">'+
          field('Норма материалов для выбранного месяца, ₽','<input name="norm" type="number" min="0" step=".01" value="'+escape(norm??'')+'" placeholder="Использовать закупки">')+
          field('Группа общих расходов','<input name="economicGroup" value="'+escape(stored().economicGroups?.[row.id]?.id??'')+'" placeholder="По выручке студии">')+
          field('Как распределять внутри группы','<select name="allocationMode">'+option('revenue','По выручке',stored().economicGroups?.[row.id]?.mode??'revenue')+option('visits','По посещениям',stored().economicGroups?.[row.id]?.mode)+'</select>')+
          field('Уточнённая длительность, мин','<input name="minutes" type="number" min="1" step="1" value="'+escape(possibleBudget?.minutes??'')+'">')+
          (possibleBudget?.materials!=null?'<span>Из карточки: '+cash(possibleBudget.materials)+'</span>':'')+
          '<button class="sa-button">Сохранить уточнение</button></form>');
    }
    function renderService(row,p,masters) {
      const box=unit.querySelector('#sa-service-detail');
      const norm=stored().norms?.[state.month]?.[row.id];
      const catalog= p.index.ids.get(row.id);
      const possibleBudget=stored().costs?.[row.id];
      box.innerHTML='<section class="sa-detail"><h3>'+escape(row.name)+'</h3>'+
        metrics([['Записи с суммой',number(row.observed)],['Цена по прайсу',row.price!=null?cash(row.price):row.priceFrom!=null?'от '+cash(row.priceFrom):'—'],
          ['Начислено мастерам',cash(row.payout)],['Материалы',row.missingMaterial?'Требуют уточнения':cash(row.materials)],['Переменные затраты сверх мастера и материалов',cash(row.variable)],
          ['Распределённые общие расходы',cash(row.overhead)],['Расчётная прибыль',signed(row.profit)],['Предельные материалы / процедура',signed(row.limit)]])+
        '<p>Длительность: '+number(row.duration)+' мин'+(row.durationSource?' · '+escape(row.durationSource):'')+'. Распределённые закупки: '+
          cash(row.bought)+'; применено: '+escape(row.mode)+'.</p>'+
        (row.injection?'<p class="sa-muted">Уточните, за чей счёт препараты. Общие расходники не заменяют их полную стоимость.</p>':'')+
        (row.observed?'<button class="sa-button" data-scenario-service="'+escape(row.id)+'">Моделировать цену и продажи</button>':'')+
        (!state.master&&row.observed?'<h4>По мастерам</h4><div class="sa-table-wrap"><table><thead><tr><th>Мастер</th><th>Записи</th><th>Выручка</th><th>Начислено на запись</th><th>Расчётная прибыль</th></tr></thead><tbody>'+
          masters.map(([id,name])=>[name,p.view(id).find(r=>r.id===row.id)]).filter(([,r])=>r?.observed>0).map(([name,r])=>
            '<tr><th>'+escape(name)+'</th><td>'+number(r.observed)+'</td><td>'+cash(r.revenue)+'</td><td>'+cash(core.ratio(r.payout,r.observed))+
            '</td><td>'+signed(r.profit)+'</td></tr>').join('')+'</tbody></table></div>':'')+
        (catalog?'<button type="button" class="sa-button sa-subtle" data-edit-cost="'+escape(row.id)+'">Изменить затраты в справочнике</button>':'')+
        (row.entries[0]?'<form id="sa-mapping" class="sa-filters" data-name="'+escape(row.entries[0].procedure)+'">'+
          field('Сопоставить название из журнала','<select name="target" required><option value="">Выберите точную услугу</option>'+
          [...p.index.ids.values()].filter(item=>!item.id.startsWith('directory:')).map(item=>option(item.id,item.name,'')).join('')+'</select>')+
          '<button class="sa-button">Подтвердить сопоставление</button></form>':'')+'</section>';
      if(!row.observed||row.payout==null||row.overhead==null)return;
      const values=forms.get(row.id)??initial(row);
      const controls=document.createElement('div');
      controls.innerHTML='<div class="sa-sliders"><label class="sa-slider"><span>Процедур за месяц</span><input type="number" min="0" step="1"><input type="range" min="0" step="1"></label></div><div data-quick-result></div>';
      box.querySelector('section').append(controls);
      const [amount,slider]=controls.querySelectorAll('input');
      const refresh=()=>{
        amount.value=values.count;slider.value=values.count;
        const choices=new Map(forms);choices.set(row.id,values);
        const rows=new Map(p.view(state.master,state.category).map(r=>[r.id,r]));
        const result=D.scenario(p,[...choices].filter(([id])=>rows.has(id)).map(([id,v])=>({base:rows.get(id),values:v})),{ad:state.ad,extra:state.extra,shifts:state.shifts});
        const r=result?.details.find(r=>r.base.id===row.id);if(!r)return;
        controls.querySelector('[data-quick-result]').innerHTML=metrics([['Выручка',cash(r.revenue)],['Мастеру',cash(r.payout)],['Материалы'+(row.missingMaterial?' · оценка':''),cash(r.materialCost)],['Процентные расходы',cash(r.other)],['Общие расходы на процедуру',cash(core.ratio(row.overhead,r.qty))],['Дополнительные постоянные расходы',cash(r.effectiveFixed-row.overhead)],['Себестоимость процедуры',cash(core.ratio(r.revenue-r.profit,r.qty))],['Прибыль с процедуры',signed(r.unit)],['Прибыль услуги за месяц',signed(r.profit)],['Рентабельность',percent(core.ratio(r.profit,r.revenue))],['Изменение прибыли студии',signed(result.profitDelta)]]);
      };
      slider.max=Math.max(100,values.count);
      controls.oninput=event=>{
        const value=event.target.valueAsNumber;if(!Number.isInteger(value)||value<0)return;
        slider.max=Math.max(Number(slider.max),value);values.count=value;forms.set(row.id,values);focusedService=row.id;refresh();
        renderScenario(availableMonths());
      };
      refresh();
    }

    function initial(row) {
      if(row.noSales)return {price:row.price??'',count:0,materials:row.materialsPerSale??'',
        fixed:row.term?.fixed??'',rate:row.term?.rate??'',payMode:row.term?.rate?(row.term.fixed?'mixed':'percent'):'fixed',
        observedPay:null,duration:row.duration??'',target:0};
      if(row.training)return {price:row.price,count:row.count,fixed:row.fixed,rate:row.rate,materials:row.materialsPerSale,
        observedPay:row.payout/row.count,payMode:row.rate?'percent':'fixed',duration:'',target:0};
      const variants=stored().pricePlans?.[state.month]?.variants??{};
      const masters=[...new Set(row.entries.map(e=>e.master))];
      const rule=(masters.length===1?variants[JSON.stringify([row.id,masters[0]])]:null)??variants[JSON.stringify([row.id,''])];
      if(rule&&core.num(rule.fixed)!=null&&core.num(rule.rate)!=null){
        return {price:rule.price??row.price??row.check,count:row.observed,materials:rule.material??row.materialsPerSale??0,
          payMode:rule.rate?(rule.fixed?'mixed':'percent'):'fixed',fixed:rule.fixed,rate:rule.rate,
          observedPay:core.ratio(row.payout,row.observed),duration:row.duration??'',target:0};
      }
      return {price:row.check??'',count:row.observed,materials:row.materialsPerSale??0,payMode:'observed',
        observedPay:core.ratio(row.payout,row.observed),fixed:core.ratio(row.payout,row.observed)??'',rate:'',duration:row.duration??'',target:0};
    }

    function expandRange(input,value) {
      if(value<=Number(input.max))return;
      const step=Number(input.dataset.increment)||1;
      const min=Number(input.min);
      input.max=min+Math.ceil((value*1.2-min)/step)*step;
    }

    function payControls(group, values, edited) {
      const price=core.num(values.price);
      const fixed=values.payMode==='observed'?values.observedPay:core.num(values.fixed);
      const rate=core.num(values.rate);
      const percentMode=values.payMode==='percent';
      const mixed=values.payMode==='mixed';
      const observed=values.payMode==='observed';
      const amount=percentMode?(price==null||rate==null?null:price*rate/100):fixed;
      const shownRate=observed?(price>0&&fixed!=null?fixed/price*100:null):rate;
      group.querySelector('[data-rate-control]').hidden=values.payMode==='fixed';
      group.querySelector('[data-pay-label]').closest('.sa-slider').hidden=percentMode;
      group.querySelector('[data-pay-label]').textContent=percentMode?'Выплата мастеру, ₽':mixed?'Фиксированная часть, ₽':'Фиксированная выплата, ₽';
      for (const [name,value] of [['fixed',amount],['rate',shownRate]]) {
        for(const input of group.querySelectorAll('input[name="'+name+'"]')) {
          if(input===edited)continue;
          if(input.type==='range'&&name==='fixed')expandRange(input,value);
          input.value=value==null?'':name==='fixed'&&percentMode?core.money(value):value;
        }
      }
      const hint=group.querySelector('[data-pay-info]');
      hint.textContent=observed?'Используется средняя фактическая выплата. Ввод процента или суммы меняет правило только в сценарии.':
        mixed?'Фиксированная часть '+cash(fixed)+' + процентная часть '+cash(price==null||rate==null?null:price*rate/100):
        values.payMode==='fixed'?'Доля выплаты в цене: '+percent(core.ratio(fixed,price))+'. Сумма при изменении цены не меняется.':'';
    }

    function refreshValues(group){
      for(const control of group.querySelectorAll('.sa-slider')){
        const input=control.querySelector('input[type=number]');
        control.querySelector('[data-exact]').textContent=input.value===''?'Указать':number(Number(input.value));
      }
    }
    function scenarioRows(p,options={}){
      const historical=p.view();
      const eligible=historical.filter(r=>r.observed>0&&r.payout!=null&&r.overhead!=null);
      if(state.demo&&!options.studio)return eligible;
      const observed=new Set(historical.filter(r=>r.observed>0).map(r=>r.id));
      const settings=options.settings??stored(),ratio=core.ratio(p.load.plan,p.load.revenue);
      for(const service of p.index.ids.values()){
        if(observed.has(service.id)||service.active===false)continue;
        if(service.id.startsWith('directory:')&&source.services.some(s=>core.normalize(s.name)===core.normalize(service.name)))continue;
        const rules=Object.entries(settings.pricePlans?.[p.month]?.variants??{}).filter(([key])=>{
          try{return JSON.parse(key)[0]===service.id;}catch{return false;}
        });
        const generic=rules.find(([key])=>JSON.parse(key)[1]==='');
        const term=(generic??(rules.length===1?rules[0]:null))?.[1];
        const price=service.price??term?.price??null;
        const materials=term?.material??settings.norms?.[p.month]?.[service.id]??settings.costs?.[service.id]?.materials;
        eligible.push({...service,training:false,noSales:true,entries:[],check:price,price,observed:0,count:0,payout:0,revenue:0,
          materials:0,materialsPerSale:materials??null,missingMaterial:materials==null,term,
          overhead:0,referenceOverhead:price!=null&&ratio!=null?price*ratio:null,margin:0,profit:0});
      }
      return eligible;
    }
    function renderScenario(months) {
      const p=monthData();
      const rows=scenarioRows(p);
      if(scope!==scenarioScope()){
        Object.assign(state,{ad:0,extra:0,shifts:null});
        scope=scenarioScope();forms.clear();focusedService=null;
        try{
          const saved=JSON.parse(sessionStorage.getItem('studio-model:'+scope));
          if(saved){for(const [id,v] of saved.forms)forms.set(id,v);focusedService=saved.focusedService;Object.assign(state,{ad:saved.ad,extra:saved.extra,shifts:saved.shifts});}
        }catch{}
      }
      const data=new Map(rows.map(r=>[r.id,r]));
      for(const id of forms.keys())if(!data.has(id))forms.delete(id);
      if(!forms.size&&rows.length) {
        const first=[...rows].sort((a,b)=>b.revenue-a.revenue)[0];
        forms.set(first.id,initial(first));
      }
      if(!forms.has(focusedService))focusedService=forms.keys().next().value;
      const control=(label,key,value,step=1)=>field(label,'<input type="number" data-global="'+key+'" min="0" step="'+step+'" value="'+escape(value)+'">');
      const slider=(label,key,value,baseline,step,{minimum=step,cap=null,global=false,inputMin=0,rangeMin=0}={})=>{
        const parsed=core.num(value);
        const displayed=parsed==null?'':parsed;
        const binding=(global?' data-global="':' name="')+key+'"';
        const defaults={materials:1000,count:100,price:Math.max(5000,Math.ceil((baseline??0)*2/50)*50),ad:50000};
        const maximum=cap??Math.max(defaults[key]??Math.max(minimum,(baseline??0)*2),Math.ceil((parsed??0)/step)*step);
        return '<div class="sa-slider"'+(key==='rate'?' data-rate-control':'')+'><span'+
          (key==='fixed'?' data-pay-label':'')+'>'+label+'</span><button type="button" class="sa-value" data-exact>'+escape(displayed)+'</button><input hidden aria-label="'+label+' — точный ввод" type="number" min="'+inputMin+'"'+
          (cap==null?'':' max="'+cap+'"')+' step="'+(['count','size','replaced','added'].includes(key)?1:'any')+'"'+binding+
          ' value="'+escape(displayed)+'"><input type="range"'+binding+' min="'+rangeMin+'" max="'+maximum+
          '" step="any" data-increment="'+step+'" value="'+escape(parsed==null?rangeMin:displayed)+'" aria-label="'+label+' — бегунок"></div>';
      };
      const catalog=[...p.index.ids.values()].filter(row=>!row.id.startsWith('directory:')||
        !source.services.some(service=>core.normalize(service.name)===core.normalize(row.name)));
      modelPanel.innerHTML='<section class="card sa-panel"><div class="sa-head"><h2>Моделирование цены и продаж</h2>'+
        datasetControl()+(state.demo?'':field('Месяц','<select data-field="month">'+monthOptions(months,state.month)+'</select>'))+'</div>'+
        '<div id="sa-scenario-summary" aria-live="polite"></div>'+
        '<div class="sa-filters">'+field('Выбрать услугу','<select id="sa-scenario-add"><option value="">Выберите услугу</option>'+
          [...rows].sort((a,b)=>a.name.localeCompare(b.name,'ru')).map(row=>option(row.id,row.name,focusedService)).join('')+
          '<optgroup label="Расчёт цены по справочнику">'+catalog.filter(row=>row.active!==false&&!data.has(row.id))
            .map(row=>option('catalog:'+row.id,row.name,'')).join('')+'</optgroup></select>')+
          '<button type="button" class="sa-button sa-subtle" data-reset>Сбросить сценарий</button></div>'+
        '<details class="sa-note"><summary>Дополнительные расходы и смены</summary><div class="sa-filters">'+
          slider('Дополнительная реклама, ₽','ad',state.ad??0,p.serviceRevenue*.04,500,{global:true})+
          control('Смены менеджера','shifts',state.shifts??p.payroll.managerShifts)+
          slider('Доп. постоянные расходы, ₽','extra',state.extra??0,500,100,{global:true})+'</div></details>'+
        [...forms.entries()].filter(([id])=>id===focusedService).map(([id,values])=>{
          const row=data.get(id);
          return '<fieldset class="sa-model-row" data-model-id="'+escape(id)+'"><legend>'+escape(row.name)+'</legend>'+
            (row.noSales?'<p>В базовом месяце продаж не было. Месячная доля не распределялась. Это вклад в общие расходы, а не подтверждение безубыточности. Для расчёта укажите неизвестные ставки и материалы.</p>':'')+
            '<div class="sa-base-line">База: '+cash(row.check)+' средняя цена · прайс '+(row.price!=null?cash(row.price):row.priceFrom!=null?'от '+cash(row.priceFrom):'—')+
            ' · '+row.observed+' записей · '+cash(core.ratio(row.payout,row.observed))+' мастеру / запись · '+cash(row.materialsPerSale)+
            ' материалы / запись · '+number(row.duration)+' мин</div>'+
            '<div class="sa-base-line">Маржинальный доход '+cash(row.margin)+' · расчётная прибыль '+signed(row.profit)+' · '+signed(row.perSale)+' / процедура</div>'+
            '<div class="sa-sliders">'+slider('Новая цена, ₽','price',values.price,row.check,50)+
              slider('Продажи за месяц','count',values.count,row.observed,1,{minimum:50})+slider('Материалы / процедура, ₽','materials',values.materials,row.materialsPerSale,10)+'</div>'+
            '<div class="sa-filters sa-pay-controls">'+
            field('Правило выплаты','<select name="payMode">'+
              [['observed','Средняя фактическая выплата'],['percent','Процент от цены'],['fixed','Фиксированная выплата'],['mixed','Фикс + процент']]
                .map(([key,label])=>option(key,label,values.payMode)).join('')+'</select>')+
            '</div><div class="sa-sliders">'+slider('Процент мастера','rate',values.rate,0,1,{cap:100})+
            slider('Выплата мастеру, ₽','fixed',values.fixed,500,10)+
            slider('Длительность, мин','duration',values.duration,60,5,{inputMin:1,rangeMin:1})+'</div><p class="sa-muted" data-pay-info></p>'+
            '<details><summary>Дополнительная реклама услуги</summary>'+slider('Реклама услуги, ₽','advertising',values.advertising??0,5000,500)+'</details>'+
            '<button type="button" class="sa-button" data-package-toggle>'+ (values.packageMode?'Цена и объём':'Скидка / пакет / курс')+'</button>'+
            (values.packageMode?'<div class="sa-sliders">'+
              slider('Посещений в пакете','size',values.size??1,10,1,{inputMin:1,rangeMin:1})+
              slider('Скидка на посещение, ₽','discount',values.discount??0,row.check,50,{cap:Number(values.price)})+
              slider('Пакетов вместо обычных покупок','replaced',values.replaced??0,5,1,{cap:Math.floor(values.count/(values.size??1))})+
              slider('Новых пакетов сверх плана','added',values.added??0,10,1)+
              field('Процент мастера','<select name="basis">'+option('paid','От цены со скидкой',values.basis??'paid')+option('list','От полной цены',values.basis)+'</select>')+'</div>':'')+
            '<button type="button" class="sa-button" data-reset-service>Вернуть исходные</button><div data-model-result></div>'+
            '</fieldset>';
        }).join('')+
        '<div id="sa-scenario-total" aria-live="polite"></div><details class="sa-note"><summary>Цены и предложения · разовая услуга, курс, комплекс, акция</summary><div data-business-comparison></div><div data-price-planner></div></details></section>';
      for(const group of modelPanel.querySelectorAll('[data-model-id]')) {
        payControls(group,forms.get(group.dataset.modelId));
      }
      refreshValues(modelPanel);
      const editor=modelPanel.querySelector('[data-model-id]');
      if(editor){
        const workspace=document.createElement('div');workspace.className='sa-workspace';editor.before(workspace);
        const side=document.createElement('aside');side.className='sa-side';workspace.append(side,editor);
        side.innerHTML='<h3>Услуги</h3><input type="search" aria-label="Найти услугу" placeholder="Найти услугу"><div class="sa-list"></div>';
        const list=side.querySelector('.sa-list');
        list.innerHTML=rows.map(row=>'<button type="button" data-scenario-service="'+escape(row.id)+'" aria-pressed="'+(focusedService===row.id)+'">'+escape(row.name)+'<small>'+cash(row.check)+' · '+number(row.observed)+' виз. · '+signed(row.profit)+'</small></button>').join('');
        side.querySelector('input').oninput=e=>{for(const b of list.children)b.hidden=!b.textContent.toLowerCase().includes(e.target.value.toLowerCase());};
        const summary=document.createElement('div');summary.className='sa-live';summary.setAttribute('data-live','');
        editor.querySelector('.sa-sliders').before(summary);
      }
      const saved=state.demo?{}:stored();
      const variants=saved.pricePlans?.[state.month]?.variants??{};
      const lines=p.entries.map(row=>({...row,regularConfirmed:saved.regularSales?.[row.id]===true}));
      const prepared=StudioEconomicsV2.comparePlans(lines,variants,row=>p.index.resolve(row.procedure).service?.id,p.overhead);
      const comparison={...saved.comparison};
      if(prepared.included||!comparison[state.month])comparison[state.month]=prepared;
      mountBusinessComparison(modelPanel.querySelector('[data-business-comparison]'),comparison,state.month);
      const planner={catalog,observations:p.view(),otherRate:core.ratio(p.variable,p.revenue),
        openService:id=>addScenario(id,true),scenarioValues:id=>forms.get(id),month:state.month,read:stored,save:store,referenceLoad:(()=>{const base=p.load;return core.ratio(base.plan,base.revenue);})()};
      if(!state.demo)mountPricePlanner(modelPanel.querySelector('[data-price-planner]'),planner);
      if(document.getElementById('tab-btn-promotions').getAttribute('aria-selected')==='true'){
        document.getElementById('sa-offer-planner').append(modelPanel);
      }

      activePeriod=p;activeRows=data;updateScenario(p,data);persistScenario();
    }

    // Keep controls and expanded details mounted during a drag. Only patch the
    // changing result attributes/text; the template is never attached as a replacement panel.
    function updateMarkup(host,html){
      const template=document.createElement('template');template.innerHTML=html;
      function merge(parent,next){
        for(let i=0;i<next.childNodes.length;i++){
          const incoming=next.childNodes[i],old=parent.childNodes[i];
          if(!old){parent.append(incoming.cloneNode(true));continue;}
          if(old.nodeName!==incoming.nodeName){old.replaceWith(incoming.cloneNode(true));continue;}
          if(old.nodeType===Node.TEXT_NODE){if(old.data!==incoming.data)old.data=incoming.data;continue;}
          if(old.nodeType!==Node.ELEMENT_NODE)continue;
          for(const attr of [...old.attributes]){
            if(attr.name==='open'&&old.tagName==='DETAILS')continue;
            if(!incoming.hasAttribute(attr.name))old.removeAttribute(attr.name);
          }
          for(const attr of incoming.attributes)if(old.getAttribute(attr.name)!==attr.value)old.setAttribute(attr.name,attr.value);
          merge(old,incoming);
        }
        while(parent.childNodes.length>next.childNodes.length)parent.lastChild.remove();
      }
      merge(host,template.content);
    }
    let activePeriod,activeRows;
    function updateScenario(period=activePeriod,data=activeRows) {
      if(!document.getElementById('sa-scenario-total'))return;
      if(!period)period=monthData();
      if(!data)data=new Map(period.view(state.master,state.category).map(row=>[row.id,row]));
      const chosen=[...forms.entries()].filter(([id])=>data.has(id)).map(([id,values])=>({base:data.get(id),values}));
      const result=D.scenario(period,chosen,{ad:state.ad,extra:state.extra,shifts:state.shifts});
      const panel=modelPanel.querySelector('#sa-scenario-total');
      const groups=[...modelPanel.querySelectorAll('[data-model-id]')];
      if(!result||!chosen.length){
        modelPanel.querySelector('#sa-scenario-summary').replaceChildren();
        panel.innerHTML='<p>Выберите услугу и заполните допустимые параметры сценария.</p>';
        for(const group of groups){group.querySelector('[data-model-result]').replaceChildren();group.querySelector('[data-live]')?.replaceChildren();}
        return;
      }
      updateMarkup(modelPanel.querySelector('#sa-scenario-summary'),metrics([
        ['Прибыль до изменений',cash(result.profit-result.profitDelta)],
        ['Прибыль после изменений',cash(result.profit)],
        ['Изменение прибыли',classValue(result.profitDelta)],
        ['Прогнозная рентабельность',percent(result.profitRate)]
      ]));
      for(const group of groups){
        const row=result.details.find(r=>r.base.id===group.dataset.modelId);if(!row)continue;
        const slot=group.querySelector('[data-model-result]');
        const live=group.querySelector('[data-live]');
        if(live)updateMarkup(live,metrics([['Прибыль услуги за месяц',classValue(row.profit)],['Изменение прибыли студии',classValue(result.profitDelta)]]));
        const side=modelPanel.querySelector('.sa-list');
        if(side)for(const item of result.details){
          const button=side.querySelector('[data-scenario-service="'+CSS.escape(item.base.id)+'"]');
          if(button)button.querySelector('small').textContent=cash(item.price)+' · '+number(item.qty)+' виз. · '+signed(item.profit);
        }
        const offer=row.offer;
        if(offer){
          const values=forms.get(row.base.id),list=values.basis==='list';
          const priced=StudioEconomicsV2.unit({price:offer.paid,fixed:row.fixedPay+(list?row.price*row.payRate:0),
            rate:list?0:row.payRate,otherRate:row.otherRate,material:row.materials,overhead:row.base.referenceOverhead??core.ratio(row.base.overhead,row.base.observed)});
          updateMarkup(slot,metrics([
            ['Цена пакета для рентабельности 5%',priced.status==='calculated'&&StudioEconomicsV2.target(priced,.05).price!=null?cash(StudioEconomicsV2.target(priced,.05).price*(values.size??1)):'Недостижимо'],['Цена визита',cash(offer.paid)],['Цена пакета',cash(offer.packagePrice)],['Экономия клиента',cash(offer.savings)],
            ['Разовых / пакетных визитов',offer.ordinary+' / '+offer.discounted],['Вклад нового пакета',cash(offer.newPackContribution)],
            ['Прибыль пакета по нормативу',cash(offer.normProfit)],['Рентабельность пакета',percent(offer.margin)],
            ['Потеря от замещения',cash(-offer.effect.unchanged)],['Вклад новых пакетов',cash(offer.effect.extraContribution)],
            ['Новых пакетов для компенсации',offer.effect.required??'Не окупится'],['Предел рекламы',cash(offer.effect.maxAdvertising??0)],
            ['Эффект предложения',classValue(offer.effect.delta)],['Выплата мастеру за месяц',cash(row.payout)],['Прибыль услуги за месяц',classValue(row.profit)]
          ]));
          const count=Number(values.added??0);
          const slope=offer.newPackContribution;
          const profit=n=>row.profit+(n-count)*slope;
          const xmax=Math.max(5,count),low=Math.min(0,profit(0),profit(xmax)),high=Math.max(0,profit(0),profit(xmax));
          const y=p=>155-(p-low)/(high-low||1)*125;
          const graph='<section class="sa-block"><h3>Прибыль услуги при росте числа новых пакетов</h3>'+
            '<svg class="sa-volume" viewBox="0 0 600 200" role="img" aria-label="Месячная прибыль при изменении числа дополнительных пакетов">'+
            '<line class="sa-zero" x1="88" x2="558" y1="'+y(0)+'" y2="'+y(0)+'"/>'+
            '<line class="sa-volume-line" x1="88" x2="558" y1="'+y(profit(0))+'" y2="'+y(profit(xmax))+'"/>'+
            '<circle class="sa-point-plan" r="6" cx="'+(88+470*count/xmax)+'" cy="'+y(row.profit)+'"/>'+
            '<text x="5" y="'+y(high)+'">'+number(high)+'</text><text x="5" y="'+y(low)+'">'+number(low)+'</text>'+
            '<text x="88" y="185">0</text><text x="558" y="185" text-anchor="end">'+xmax+' новых пакетов</text></svg>'+
            '<p>Без новых пакетов: '+signed(profit(0))+'. Каждый новый пакет: '+signed(slope)+'.</p></section>';
          const chart=document.createElement('div');chart.innerHTML=graph;slot.append(chart);
        }else updateMarkup(slot,modelEconomics(row,result)+volumeChart(row)+modelBounds(row));
      }
      const comparison=result.details.length<2?'':'<div class="sa-table-wrap"><table><thead><tr><th>Услуга</th><th>Продажи</th><th>Выручка</th><th>Прибыль услуги</th></tr></thead><tbody>'+result.details.map(r=>'<tr><th><button class="sa-link" data-scenario-service="'+escape(r.base.id)+'">'+escape(r.base.name)+'</button></th><td>'+number(r.qty)+'</td><td>'+cash(r.revenue)+'</td><td>'+signed(r.profit)+'</td></tr>').join('')+'</tbody></table></div>';
      updateMarkup(panel,comparison+'<section class="sa-block"><h3>Итог по студии</h3><p>Прибыль рассчитана с учётом выбранных изменений.</p>'+
        metrics([[activePeriod.preliminary?'Предварительная модель студии':'Прибыль студии по модели',cash(result.profit)],['Изменение прибыли студии',classValue(result.profitDelta)],
          ['Прогноз рентабельности',percent(result.profitRate)],['Общие расходы в прогнозной выручке',percent(result.forecastLoad)]])+
        metrics([
        ['Базовая нагрузка',percent(core.ratio(period.load.plan,period.load.revenue))],['Прогнозная нагрузка',percent(result.forecastLoad)],
        ['Дополнительный маржинальный доход',signed(result.contributionGain)],['Совокупный рекламный бюджет до потери базовой прибыли',cash(result.maxAd)],['Оставшийся рекламный бюджет',cash(result.remainingAd)]
        ])+
        metrics([['Выручка студии до изменений',cash(result.revenue-result.salesDelta)],['Выручка студии по сценарию',cash(result.revenue)],['Изменение всех расходов студии',signed(result.salesDelta-result.profitDelta)],['Расходы студии по сценарию',cash(result.revenue-result.profit)]])+
        (chosen.length>1?'<p>Общий рекламный бюджет и другие дополнительные расходы ('+cash(result.fixedExtra)+
          ') учтены один раз в прогнозе студии, а не распределены по услугам. Общий предел рекламы: '+cash(result.maxAd)+'.</p>':'')+
        '</section>');
    }

    function modelEconomics(row,result) {
      const lines=(items)=>'<dl class="sa-bridge">'+items.map(([label,value])=>'<div><dt>'+label+'</dt><dd>'+value+'</dd></div>').join('')+'</dl>';
      const common=row.base.referenceOverhead??core.ratio(row.base.overhead,row.base.observed);
      const priced=StudioEconomicsV2.unit({price:row.price, fixed:row.fixedPay, rate:row.payRate,
        material:row.materials, overhead:common, otherRate:row.otherRate});
      const conditional=row.base.missingMaterial&&!forms.get(row.base.id)?.materialConfirmed&&row.materials===0;
      const targetPrices=[0,5,6,7,8,9,10,15,20].map(pct=>{
        const result=StudioEconomicsV2.target(priced,pct/100);
        return [pct+'%',result.status==='unreachable'?'Недостижимо':(conditional?'от ':'')+cash(result.price)];
      });
      return '<section class="sa-block"><h3>Экономика одной процедуры</h3>'+
        metrics([['Общие расходы месяца, % выручки',percent(core.ratio(activePeriod.load.plan,activePeriod.load.revenue))],['Нагрузка на процедуру',cash(common)],['Полная себестоимость',(conditional?'от ':'')+cash(priced.fullCost)],['Рентабельность',percent(priced.margin)],['Минимальный чек для прайса',(conditional?'от ':'')+cash(StudioEconomicsV2.target(priced,0).price)],['Остаётся с каждой дополнительной продажи',classValue(row.variablePerSale)],
          ['Расчётная прибыль с процедуры',classValue(priced.profit)],...(row.hour==null?[]:[['Расчётная прибыль на час',signed(row.hour)]])])+
        lines([['Сценарная цена',cash(row.price)],['Мастер',cash(row.payPerSale)+' · '+percent(core.ratio(row.payPerSale,row.price))],
          ['Материалы',row.base.missingMaterial&&row.materials===0?'Не подтверждены · расчёт без материалов':cash(row.materials)+(conditional?' · сценарная оценка':'')],['Переменная оплата менеджера',cash(row.managerPerSale)],
          ['Налоги · историческая доля',cash(row.taxPerSale)],['Эквайринг · историческая доля',cash(row.acquiringPerSale)],
          ['Общие расходы на процедуру · база выбранного месяца',cash(common)]])+
        '<details data-price-targets class="sa-note"><summary>Минимальный чек для заданной рентабельности</summary>'+lines(targetPrices)+'</details>'+
        '</section><section class="sa-block"><h3>Экономика за месяц</h3>'+
        metrics([['Расчётная прибыль услуги',classValue(row.profit)],['Изменение относительно факта',classValue(row.base.profit==null?null:row.profit-row.base.profit)],
          [activePeriod.preliminary?'Предварительная прибыль студии':'Прибыль студии по модели',cash(result.profit)]])+
        lines([['Процедуры',number(row.qty)],['Выручка',cash(row.revenue)],['Мастерам',cash(row.payout)],['Материалы',cash(row.materialCost)],
          ['Остальные переменные расходы',cash(row.other)],['Распределённые общие расходы',cash(row.base.overhead)],
          ['Дополнительная реклама',row.assignedAd==null?'В общем итоге':cash(row.assignedAd)],
          ['Разница исходного вклада и ведомости',signed(row.calibration)],['Изменение смен и других расходов',signed(row.effectiveFixed-row.base.overhead-row.calibration-(row.assignedAd??0))]])+'</section>';
    }

    function volumeChart(row) {
      const profit=q=>q*row.variablePerSale-row.effectiveFixed;
      const crossing=row.variablePerSale>0?row.effectiveFixed/row.variablePerSale:null;
      function nice(span){
        const power=10**Math.floor(Math.log10(Math.max(1,span)));
        return ([1,2,5,10].find(v=>v*power>=span)??10)*power;
      }
      const xStep=nice(Math.max(10,row.qty,row.base.observed,row.even??0)/5);
      const xmax=xStep*Math.ceil(Math.max(10,row.qty,row.base.observed,row.even??0)/xStep);
      const bottom=Math.min(0,profit(0),row.base.profit??0,profit(xmax));
      const top=Math.max(0,profit(0),row.base.profit??0,profit(xmax));
      const yStep=nice((top-bottom)/4);
      const ymin=Math.floor(bottom/yStep)*yStep,ymax=Math.max(ymin+yStep,Math.ceil(top/yStep)*yStep);
      const x=q=>92+q/xmax*478,y=v=>175-(v-ymin)/(ymax-ymin)*145;
      const grid=[];
      for(let v=ymin;v<=ymax;v+=yStep)grid.push('<line class="'+(v===0?'sa-zero':'sa-gridline')+'" x1="92" x2="570" y1="'+y(v)+'" y2="'+y(v)+'"/><text x="84" y="'+(y(v)+4)+'" text-anchor="end">'+number(v)+'</text>');
      for(let q=0;q<=xmax;q+=xStep)grid.push('<text x="'+x(q)+'" y="195" text-anchor="middle">'+number(q)+'</text>');
      const markers=[[row.base.observed,row.base.profit,'Факт','fact'],[row.qty,row.profit,'Сценарий','plan'],[crossing,0,'Нулевая прибыль','zero']];
      const points=markers.filter(([q,v])=>q!=null&&q>=0&&v!=null).map(([q,v,label,style])=>{
        const tip=label+': '+number(q)+' шт. · '+cash(v);
        return '<circle class="sa-point-'+style+'" tabindex="0" data-tip="'+escape(tip)+'" cx="'+x(q)+'" cy="'+y(v)+'" r="'+(style==='fact'?8:5)+'"><title>'+escape(tip)+'</title></circle>';
      }).join('');
      const volumes=[...new Set([0,1,2,3,5,10,20,row.base.observed,row.qty,row.even,row.positiveQty].filter(q=>q!=null))].sort((a,b)=>a-b);
      return '<section class="sa-block" data-sales-chart><h3>Месячная прибыль: '+escape(row.base.name)+'</h3>'+
        metrics([['Продажи в сценарии',number(row.qty)+' шт.'],['Прибыль за месяц',signed(row.profit)],['Месячная доля общих расходов',cash(row.base.overhead)],['Дополнительные постоянные расходы услуги',cash(row.effectiveFixed-row.base.overhead)],['Общие расходы на процедуру при этом объёме',cash(core.ratio(row.base.overhead,row.qty))],['Себестоимость процедуры при этом объёме',cash(core.ratio(row.revenue-row.profit,row.qty))],['Прибыль с процедуры при этом объёме',signed(row.unit)],['Рентабельность при этом объёме',percent(core.ratio(row.profit,row.revenue))]])+
        '<svg class="sa-volume" viewBox="0 0 600 220" role="img" aria-label="Месячная прибыль от количества процедур"><text x="12" y="16">Прибыль, ₽</text>'+grid.join('')+
        '<line class="sa-volume-line" x1="92" x2="570" y1="'+y(profit(0))+'" y2="'+y(profit(xmax))+'"/>'+points+
        '<text x="570" y="216" text-anchor="end">Количество процедур, шт.</text></svg>'+
        '<div class="sa-legend"><span class="fact">'+(row.base.profit==null?'Факт: недостаточно данных':'● Факт: '+cash(row.base.profit))+'</span><span class="plan">● Сценарий: '+cash(row.profit)+'</span>'+(crossing!=null&&crossing>=0?'<span>○ Нулевая прибыль: '+number(crossing)+' шт.</span>':'')+'</div><output data-volume-tip></output>'+
        '<div class="sa-table-wrap"><table><thead><tr><th>Количество продаж, шт.</th><th>Общие расходы на процедуру, ₽</th><th>Прибыль за месяц, ₽</th></tr></thead><tbody>'+
        volumes.map(q=>'<tr><td>'+number(q)+(q===row.qty?' · сценарий':'')+(q===row.even?' · без убытка':'')+'</td><td>'+cash(core.ratio(row.base.overhead,q))+'</td><td>'+cash(profit(q))+'</td></tr>').join('')+'</tbody></table></div>'+
        '<p>'+(row.variablePerSale<0?'Каждая дополнительная продажа увеличивает убыток на '+cash(-row.variablePerSale):row.variablePerSale===0?'Рост продаж не меняет прибыль.':'Каждая дополнительная продажа увеличивает прибыль на '+cash(row.variablePerSale))+'</p>'+metrics([['Доход от дополнительной продажи',signed(row.variablePerSale)],['Продаж для возмещения расходов',number(row.even)],['Продаж для положительной прибыли',number(row.positiveQty)]])+'</section>';
    }

    function modelBounds(row) {
      return '<section class="sa-block"><h3>Границы выгодности</h3>'+
        field('Целевая прибыль с процедуры, ₽','<input type="number" name="target" min="0" step=".01" value="'+escape(forms.get(row.base.id).target??0)+'">')+
        '<dl class="sa-bridge"><div><dt>Цена без убытка при выбранном объёме</dt><dd>'+cash(row.priceEven==null?null:Math.ceil(row.priceEven-1e-9))+'</dd></div>'+
        '<div><dt>Цена для цели</dt><dd>'+cash(row.priceTarget)+'</dd></div>'+
        '<div><dt>Предел материалов на процедуру</dt><dd>'+signed(row.materialLimit)+'</dd></div>'+
        '<div><dt>Процедур для прежнего результата</dt><dd>'+number(row.same)+'</dd></div>'+
        '<div><dt>Процедур для безубыточности</dt><dd>'+number(row.even)+'</dd></div>'+
        '<div><dt>Процедур для целевой прибыли</dt><dd>'+number(row.targetQty)+'</dd></div>'+
        '<div><dt>'+ (row.requiredIncrease>0?'Нужно добавить для прежнего результата':'Можно потерять без ухудшения')+
        '</dt><dd>'+number(row.requiredIncrease>0?row.requiredIncrease:row.lost)+'</dd></div>'+
        '<div><dt>Предел дополнительных расходов на продвижение</dt><dd>'+cash(row.maxAd)+'</dd></div></dl></section>';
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
        '</tr></thead><tbody>'+rows.map(row=>'<tr><th scope="row"><button class="sa-link" data-expense="'+escape(row.name)+'">'+escape(row.name)+'</button> <button class="sa-link" data-scenario-service="'+escape(row.id)+'">Модель</button></th>'+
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
      const periodic=model.periodicExpenses(operations,month,terms,stored().coverage||{});
      const candidate=operations.filter(r=>r.type==='expense'&&r.date?.startsWith(month)&&r.category!=='Фонд оплаты труда');
      return '<details class="sa-note" id="sa-periodic"'+(state.periodicOpen?' open':'')+'><summary>Лицензии и периодические платежи</summary>'+
        '<p>Сумма оплаты остаётся в кассе. В себестоимости учитывается только часть, относящаяся к выбранному месяцу.</p>'+
        metrics([['Расходы по сводке',main.known?cash(main.amount):'—'],['Периодические оплаты в месяце',cash(periodic.paid)],
          ['Доля платежей за этот месяц',cash(periodic.attributable)],['Расходы с распределением',main.known?cash(main.amount-periodic.paid+periodic.attributable):'—']])+
        (periodic.spread.length?'<ul>'+periodic.spread.map(({row,months,amount})=>'<li>'+escape(row.description??row.category)+
          ' · '+escape(row.date)+' · '+cash(amount)+' из '+cash(core.num(row.amount))+' · '+months+' мес.</li>').join('')+'</ul>':'')+
        (candidate.length?'<form id="sa-terms"><div class="sa-table-wrap"><table><thead><tr><th>Оплата</th><th>Сумма</th><th>Срок, месяцев</th><th>Первый месяц</th></tr></thead><tbody>'+
          candidate.map(row=>{
            const defaultTerm=/mao\s*bot|мао\s*бот/u.test(core.normalize(row.description))?3:'';
            return '<tr><th scope="row">'+escape(row.description??row.category)+' · '+escape(row.date)+'</th><td>'+cash(core.num(row.amount))+
              '</td><td><input aria-label="Срок '+escape(row.description??row.category)+'" name="'+escape(row.id)+'" type="number" min="0" max="36" step="1" placeholder="Не подтверждён" value="'+escape(terms[row.id]??defaultTerm)+'"></td>'+
                '<td><input type="month" name="start:'+escape(row.id)+'" value="'+escape(stored().coverage?.[row.id]?.start??row.date.slice(0,7))+'"></td>'+
                '</tr>';
          }).join('')+'</tbody></table></div><button class="sa-button">Сохранить только аналитические сроки</button></form>':'')+
        '</details>';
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
      const target = document.querySelector('#sa-import-preview');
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

    function addScenario(id, fromDashboard = false) {
      const row=scenarioRows(monthData()).find(r=>r.id===id);
      if(row)focusedService=id;
      if(!row){adapter.openModel();const select=modelPanel.querySelector('#sa-scenario-add');select.value='catalog:'+id;if(select.value)select.dispatchEvent(new Event('change',{bubbles:true}));return;}
      if(row&&!forms.has(id)) forms.set(id,initial(row));
      render();
      if(forms.get(id)?.packageMode)document.getElementById('tab-btn-promotions').click();else adapter.openModel();
    }
    function modelIndex() {return D.indexFor(source,adapter.data(),stored());}

    function render() {
      if (Date.now()-sourceRequestedAt>60000) {
        sourceRequestedAt = Date.now();
        if (location.protocol !== 'file:') fetch('/api/analytics/sources',{cache:'no-store'}).then(response=>{
          if (!response.ok) throw Error('Source unavailable');
          return response.json();
        }).then(snapshot=>{
          if (snapshot.schemaVersion!==1 || !Array.isArray(snapshot.services) || !Array.isArray(snapshot.visits)) return;
          if(source.fetchedAt!==snapshot.fetchedAt||source.status!==snapshot.status){
            source=snapshot;
            render();
          }
        }).catch(()=>{});
      }
      const months=availableMonths();
      if (!state.month) state.month=months.filter(month=>month<today().slice(0,7)).at(-1)??months.at(-1)??'';
      if (!state.expenseMonth) state.expenseMonth=state.month;
      if(!state.demo)renderExpenses(months);
      if(document.getElementById('tab-btn-settings').getAttribute('aria-selected')==='true')renderArchives(months);
      refreshPlanner(months);
    }
    let editor,host,signature='',config,activeMode;
    const archived=document.createElement('details');
    archived.innerHTML='<summary>Архив расчётов и проверка месяца</summary>';
    const archiveHost=document.getElementById('tab-settings');
    if(archiveHost){archiveHost.append(archived);archived.append(unit);}
    function renderArchives(months){
      state.demo=false;
      renderUnit(months);
      const review=unit.querySelector('#sa-month-review');
      if(review)mountMonthReview(review,{period:realPeriod(),read:stored,save:store,format:cash,periodic:model.periodicExpenses});
      const history=unit.querySelector('#sa-material-history');
      if(history)history.ontoggle=()=>{if(history.open&&!history.querySelector('div').children.length)mountMaterialReview(history.querySelector('div'),{period:realPeriod(),read:stored,save:store,format:cash});};
      for(const child of unit.querySelector('.sa-panel')?.children??[]){
        if(child.tagName!=='DETAILS'&&!child.classList.contains('sa-head'))child.hidden=true;
      }
    }
    const tabs={unit:'economy',model:'model',promotions:'offers'};
    const selectionKey='profit-v3-selected-base';
    function refreshPlanner(months){
      const mode=document.querySelector('.tab-btn[aria-selected=true]')?.dataset.tab;
      if(!tabs[mode])return;
      const completed=months.filter(m=>m<today().slice(0,7)&&adapter.data().operations.some(e=>e.date?.startsWith(m)));
      const offline=location.protocol==='file:';
      const realMonths=offline?[]:completed;
      const choices=[...realMonths.slice().reverse().map(m=>[m,m+' · студия']),
        ...(realMonths.length?[['studio3','Среднее студии за 3 месяца'],['studio6','Среднее студии за 6 месяцев']]:[]),
        ['nov','Учебный месяц'],['avg3','Учебное среднее · 3 мес.'],['avg6','Учебное среднее · 6 мес.'],['rise','Учебный RF: 1800 → 3300'],['custom','Собственный план']];
      const previous=localStorage.getItem(selectionKey);
      const choice=choices.some(([id])=>id===previous)?previous:choices[0][0];
      const fingerprint=JSON.stringify([source.fetchedAt,completed,adapter.data().entries,adapter.data().operations,stored(),completed.map(m=>adapter.data().payroll(m))]);
      if(!editor||signature!==fingerprint){
        signature=fingerprint;
        const cache=new Map();
        const monthly=m=>{
          if(!cache.has(m)){
            const p=D.analyze(adapter,m,source,stored(),'normalized');
            const settings=p.calculationInput().settings;
            const historical=p.view(),ids=new Set(historical.filter(r=>r.observed).map(r=>r.id));
            const catalog=[...historical.filter(r=>r.observed),...scenarioRows(p,{studio:true,settings}).filter(r=>r.noSales&&!ids.has(r.id))];
            cache.set(m,StudioPlanningBase.month(p,settings,catalog));
          }return cache.get(m);
        };
        const getBase=id=>{
          if(realMonths.includes(id))return monthly(id);
          if(id==='studio3'||id==='studio6'){const n=Number(id.slice(-1));return StudioPlanningBase.average(realMonths.slice(-n).map(monthly),n);}
          if(id==='avg3'||id==='avg6')return ProfitCore.averageBase(Number(id.slice(-1)));
          return id==='rise'?ProfitCore.riseBase():ProfitCore.demo();
        };
        const legacy=id=>{
          if(!realMonths.includes(id))return null;
          const raw=sessionStorage.getItem('studio-model:'+JSON.stringify([id,'studio']));
          if(!raw)return null;
          let old;try{old=JSON.parse(raw)}catch{return null}
          const models={};
          for(const [sid,v] of old.forms??[]){
            const x={};for(const [key,source] of Object.entries({price:'price',regular:'count',fixed:'fixed',materials:'materials',ad:'advertising',size:'size',discount:'discount',target:'target'})){
              if(v[source]!=null&&v[source]!==''&&Number.isFinite(Number(v[source])))x[key]=Number(v[source]);
            }
            x.payMode=v.payMode==='observed'?'fixed':v.payMode;if(v.rate!=null)x.rate=Number(v.rate)/100;
            if(v.packageMode){x.mode='package';x.size=x.size??1;x.regular=Math.max(0,(x.regular??0)-(v.replaced??0)*x.size);x.packs=Number(v.replaced??0)+Number(v.added??0);}
            models[sid]=x;
          }
          return {models,selected:old.focusedService,shifts:old.shifts,generalAd:Number(old.ad??0),extra:Number(old.extra??0)};
        };
        config={choice,choices,getBase,legacy,select:id=>localStorage.setItem(selectionKey,id),
          key:id=>(!offline&&(realMonths.includes(id)||id.startsWith('studio')||id==='custom')?'salon-budget-planning-v3-':'anatomy-demo-v3-')+id,
          navigate:next=>{
            const id=Object.keys(tabs).find(k=>tabs[k]===next);
            if(id&&activeMode!==id){activeMode=id;document.getElementById('tab-btn-'+id).click();}
          }};
        host?.remove();host=document.createElement('div');host.id='studio-planning';
        activeMode=mode;
        editor=window.mountProfitPlanner(host,config);
      }
      const panel=mode==='promotions'?document.getElementById('sa-offer-planner'):document.getElementById('tab-'+mode);
      if(host.parentElement!==panel)panel.prepend(host);
      if(activeMode!==mode||!host.dataset.started){activeMode=mode;editor.showTab(tabs[mode]);host.dataset.started='true';}
    }

    for (const panel of [unit,expenses,modelPanel,document.getElementById('sa-directory-tools')].filter(Boolean)) {
      panel.addEventListener('click',event=>{
        const button=event.target.closest('button');
        if (!button) return;
        const data=button.dataset;
        if('exact' in data){
          const input=button.parentElement.querySelector('input[type=number]');
          const previous=input.value;input.hidden=false;button.hidden=true;input.focus();input.select();
          input.onkeydown=e=>{if(e.key==='Escape'||e.key==='Enter'){e.preventDefault();if(e.key==='Escape')input.value=previous;input.blur();}};
          input.onblur=()=>{input.onblur=null;if(input.value===''||!input.validity.valid)input.value=previous;
            input.hidden=true;button.hidden=false;input.dispatchEvent(new Event('input',{bubbles:true}));};
          return;
        }
        if('packageToggle' in data){
          const next=!forms.get(focusedService).packageMode;
          document.getElementById('tab-btn-'+(next?'promotions':'model')).click();return;
        }
        if('resetService' in data){forms.set(focusedService,initial(activeRows.get(focusedService)));render();return;}
        if('after' in data){state.after=!state.after;render();return;}
        if(data.editCost){
          state.editCost=data.editCost;render();
          document.getElementById('tab-btn-settings').click();
          const toggle=document.getElementById('procedures-directory-toggle');
          if(toggle.getAttribute('aria-expanded')!=='true')toggle.click();
          document.getElementById('sa-cost-service').focus();return;
        }
        if (data.rank) {state.rank=data.rank;render();}
        if ('allRank' in data) {state.allRank=!state.allRank;render();}
        if ('allMaterials' in data) {state.allMaterials=!state.allMaterials;render();}
        if (data.moneyPart) {state.moneyPart=state.moneyPart===data.moneyPart?'':data.moneyPart;render();}
        if ('reset' in data) {
          const rows=scenarioRows(monthData());
          for(const id of forms.keys()){
            const row=rows.find(r=>r.id===id);
            if(row)forms.set(id,initial(row));
          }
          state.ad=0;state.shifts=null;state.extra=0;state.target=0;render();
        }
        if (data.sort) {
          if(data.section==='unit')state.tableOpen=true;
          const sort=data.section+'Sort', direction=data.section+'Direction';
          state[direction]=state[sort]===data.sort?-state[direction]:data.sort==='name'?1:-1;
          state[sort]=data.sort;
          render();
          panel.querySelector('[data-sort="'+data.sort+'"]')?.focus();
        }
        if(data.service&&!monthData().view(state.master,state.category).some(r=>r.id===data.service)){addScenario(data.service,true);return;}
        if (data.service&&state.demo){addScenario(data.service,true);return;}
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
          const details=document.querySelector('#sa-import');details.open=true;
          details.querySelector('[role="status"]').textContent='Сохранено '+preview.length+' строк.';
        }
        if ('cancelImport' in data) {importRows=null;render();}
        if (data.scenarioService) addScenario(data.scenarioService, true);
        if (data.removeScenario) {forms.delete(data.removeScenario);render();}
      });
      panel.addEventListener('change',async event=>{
        const target=event.target;
        if(target.id==='sa-cost-service'){state.editCost=target.value;render();return;}
        if (target.dataset.field) {
          const id=target.dataset.field;
          if(id==='dataset'){state.demo=target.value==='training';sessionStorage.setItem('studio-training',String(state.demo));state.after=false;renderScenario(availableMonths());render();return;}
          state[id]=target.type==='checkbox'?target.checked:target.value;
          if(['segment','compare'].includes(id))state.tableOpen=true;
          if (id==='month') {sessionStorage.setItem('studio-scenario-month',state.month);forms.clear();state.shifts=null;state.ad=0;state.extra=0;state.selected='';}
          render();
        }
        if (target.dataset.chart) {
          state.chartCats=[...expenses.querySelectorAll('[data-chart]:checked')].slice(0,3).map(x=>x.dataset.chart);
          render();
        }
        if(target.id==='sa-scenario-add'&&target.value){
          if(target.value.startsWith('catalog:')){
            const host=modelPanel.querySelector('[data-price-planner]');host.closest('details').open=true;
            const select=host.querySelector('select');select.value=target.value.slice(8);select.dispatchEvent(new Event('change'));
            host.scrollIntoView({block:'center'});
          }else addScenario(target.value);
        }
        if (target.id==='sa-upload'&&target.files[0]) {
          try {
            const rows=await readFile(target.files[0]);
            core.previewImport(rows,modelIndex(),stored().costs||{});
            importRows=rows;render();
          } catch(error) {document.querySelector('#sa-import-message').textContent=error.message;}
        }
      });
      panel.addEventListener('submit',event=>{
        const form=event.target;
        if (!['sa-norm','sa-budget','sa-mapping','sa-terms'].includes(form.id)) return;
        event.preventDefault();
        if (!form.reportValidity()) return;
        const data=new FormData(form);
        if (form.id==='sa-norm') {
          const value=core.num(data.get('norm')),key=form.dataset.id;
          const current=stored();
          const month={...current.norms?.[state.month]};
          if(value==null)delete month[key];else month[key]=value;
          const details={...current.costs?.[key],minutes:core.num(data.get('minutes'))};
          localStorage.setItem(serviceKey,JSON.stringify({...current,
            economicGroups:{...current.economicGroups,[key]:{id:String(data.get('economicGroup')||'default'),mode:data.get('allocationMode')}},
            norms:{...current.norms,[state.month]:month},costs:{...current.costs,[key]:details}}));
        }
        else if (form.id==='sa-mapping') {
          const label=core.normalize(form.dataset.name), target=data.get('target');
          if (label && modelIndex().ids.has(target)) {
            store('mappings',{[label]:target});
            state.selected=target;
          }
        } else if (form.id==='sa-terms') {
          const current=stored();
          const terms={...current.terms};
          const coverage={...current.coverage};
          for(const [id,value] of data.entries()) {
            if(id.startsWith('start:')||id.startsWith('share:')){
              const rowId=id.slice(6);
              if(value!=='')coverage[rowId]={...coverage[rowId],...(id.startsWith('start:')?{start:value}:{share:Number(value)/100})};
              continue;
            }
            if(value==='') delete terms[id];
            else terms[id]=Number(value);
          }
          localStorage.setItem(serviceKey,JSON.stringify({...current,terms,coverage}));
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
      let frame=0;
      function syncModel(event) {
        if(panel!==modelPanel) return;
        const input=event.target;
        const id=input.closest('[data-model-id]')?.dataset.modelId;
        const global=input.dataset.global;
        if(event.type==='change'&&input.tagName!=='SELECT')return;
        if(event.type==='input'&&input.tagName==='SELECT')return;
        if(input.type==='range'){
          const step=Number(input.dataset.increment);
          if(step)input.value=Math.round(input.valueAsNumber/step)*step;
        }
        if(input.type==='number'&&input.closest('.sa-slider')&&!input.hidden)return;
        if(input.type==='number'&&(global||id)){
          let error=input.parentElement.querySelector('.sa-input-error');
          const valid=input.value!==''&&input.validity.valid;
          if(!valid){
            if(!error){error=document.createElement('small');error.className='sa-input-error';input.parentElement.append(error);}
            error.textContent='Проверьте значение. Показан последний корректный расчёт.';input.setAttribute('aria-invalid','true');return;
          }
          error?.remove();input.removeAttribute('aria-invalid');
        }
        const group=id?input.closest('[data-model-id]'):modelPanel;
        if(global)state[global]=input.value;
        else if(id&&forms.has(id)&&input.name){
          const values=forms.get(id);
          const key=input.name;
          if(key==='materials')values.materialConfirmed=true;
          const price=core.num(values.price);
          if(key==='rate'&&values.payMode==='observed')values.payMode='percent';
          if(key==='fixed'&&values.payMode==='observed')values.payMode='fixed';
          if(key==='payMode'&&values.payMode!==input.value){
            const oldFixed=values.payMode==='percent'?0:values.payMode==='observed'?values.observedPay:Number(values.fixed);
            const oldRate=['percent','mixed'].includes(values.payMode)?Number(values.rate):0;
            const payment=oldFixed+price*oldRate/100;
            if(input.value==='fixed'||input.value==='mixed'){values.fixed=payment;values.rate=0;}
            if(input.value==='percent'){
              if(!price&&payment||price&&payment>price){input.value=values.payMode;group.querySelector('[data-pay-info]').textContent='При этой цене процент до 100% не сохраняет выплату.';return;}
              values.rate=price?payment/price*100:0;
            }
            if(input.value==='observed'){values.fixed=values.observedPay;values.rate=null;}
            if(input.value==='percent'&&core.num(values.rate)==null&&price>0)values.rate=values.fixed/price*100;
            if(input.value==='mixed'&&values.payMode!=='mixed'){values.rate=0;}
          }
          if(key==='fixed'&&values.payMode==='percent'){
            const amount=core.num(input.value);
            values.rate=price>0&&amount!=null?amount/price*100:'';
          }else values[key]=input.value;
          if(key==='payMode'||key==='price'||key==='rate'||key==='fixed'){
            group.querySelector('[name="payMode"]').value=values.payMode;
            payControls(group,values,input);
          }
        }else return;
        const target=global?'[data-global="'+global+'"]':'[name="'+input.name+'"]';
        for(const other of group.querySelectorAll(target))if(other!==input&&!['fixed','rate'].includes(input.name)){
          if(other.type==='range')expandRange(other,Number(input.value));
          other.value=input.value;
        }
        if(id){
          const values=forms.get(id);
          for(const [key,cap] of [['discount',Number(values.price)],['replaced',Math.floor(values.count/(values.size??1))]]){
            if(values[key]!=null)values[key]=Math.min(Number(values[key]),cap);
            for(const input of group.querySelectorAll('input[name="'+key+'"]')){
              input.max=cap;input.value=values[key]??0;
            }
          }
        }
        refreshValues(group);
        persistScenario();
        if(!frame)frame=requestAnimationFrame(()=>{frame=0;updateScenario();});
      }
      const showTip=event=>{
        const point=event.target.closest?.('[data-tip]');
        if(point)point.closest('section').querySelector('[data-volume-tip]').textContent=point.dataset.tip;
      };
      for(const kind of ['pointerover','pointerdown','focusin'])panel.addEventListener(kind,showTip);
      panel.addEventListener('keydown',event=>{
        const el=event.target;
        if(el.type!=='range'||!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key))return;
        event.preventDefault();
        const step=Number(el.dataset.increment)||1;
        el.value=(Math.round(el.valueAsNumber/step)+(['ArrowRight','ArrowUp'].includes(event.key)?1:-1))*step;
        el.dispatchEvent(new Event('input',{bubbles:true}));
      });
      panel.addEventListener('input',syncModel);
      panel.addEventListener('change',syncModel);
    }
    document.addEventListener('studio-mode',event=>{
      if(tabs[event.detail])refreshPlanner(availableMonths());
      if(event.detail==='settings')renderArchives(availableMonths());
    });
    return render;
  }

  root.StudioAnalysis = {setup};
})(globalThis);

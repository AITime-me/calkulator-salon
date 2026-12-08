(function (root) {
  'use strict';
  const a = typeof module !== 'undefined' && module.exports ? require('./core') : root.StudioAnalysisCore;
  const { num, sum, money, normalize, ratio, shiftMonth } = a;
  const materials = name => /^(материал|косметика|расходн)/u.test(normalize(name));

  function combinedRule(row, promo, resolve) {
    const exact = promo.filter(entry => normalize(entry.procedureName) === normalize(row.name));
    const alias = promo.filter(entry => resolve(entry.procedureName)?.service?.id === row.id);
    const candidates = [...new Set([...exact,...alias])].filter(entry =>
      entry.isActive !== false && num(entry.basePrice) > 0 && !/^требует/u.test(normalize(entry.priceSource)));
    const signatures = new Map(candidates.map(entry=>[
      entry.profitMode==='fixed'
        ? 'fixed:'+num(entry.fixedProfit)+':'+num(entry.basePrice)
        : 'percent:'+num(entry.profitPercent),entry,
    ]));
    if (signatures.size !== 1) return {rule:null, conflicting:signatures.size>1};
    return {rule:[...signatures.values()][0],conflicting:false};
  }

  function estimateDirect(row, promo, resolve) {
    const {rule,conflicting} = combinedRule(row,promo,resolve);
    const minutes = row.financeCount && row.matchedDurations === row.financeCount
      ? row.matchedMinutesSum : (row.financeCount && (row.manualMinutes ?? row.standardMinutes) > 0
        ? row.financeCount * (row.manualMinutes ?? row.standardMinutes) : null);
    const durationKind = minutes == null ? null
      : row.matchedDurations === row.financeCount ? 'визиты'
        : row.manualMinutes != null ? 'введено вручную' : 'норматив';
    const base = {...row, rule, minutes, durationKind, directBase:null, grossBase:null, estimatedMaterials:null,
      directQuality:null, conflict:conflicting, missing:[]};
    if (!row.financeCount) return base;
    if (!row.completeRevenue) base.missing.push('Связь визита с оплатой');
    if (!row.completePayroll) base.missing.push('Начисление мастеру');
    if (base.missing.length) return base;
    const explicitOther = row.other == null ? 0 : row.other * row.financeCount;
    if (row.materials != null) {
      const consumption = row.materials * row.financeCount;
      const directBase = money(row.payrollTotal + consumption + explicitOther);
      return {...base, directBase,grossBase:money(row.revenue-directBase),estimatedMaterials:consumption,
        directQuality:row.costQuality==='оценка'?'оценка затрат':'подтверждённые материалы'};
    }
    if (!rule) return {...base,missing:[conflicting?'Уточнить совпадение правил акций':'Материалы на процедуру']};
    const fixed = num(rule.fixedProfit), percent = num(rule.profitPercent);
    const combined = rule.profitMode==='fixed'
      ? (fixed==null?null:row.revenue/num(rule.basePrice)*fixed)
      : (percent==null?null:row.revenue*percent/100);
    if (combined==null) return {...base,missing:['Уточнить правило акций']};
    // The stored estimate already includes both the master and materials.
    const residual = money(row.revenue-row.payrollTotal-combined);
    if (residual < 0) return {...base, conflict:true, missing:['Оценка акций не согласуется с выплатой мастеру']};
    return {...base,grossBase:money(combined-explicitOther), directBase:money(row.revenue-combined+explicitOther),
      estimatedMaterials:residual,directQuality:'оценка справочника акций'};
  }

  function sumPeriod({months, from, to, operations, summary, payroll, lastDay, today, fotLabel}) {
    const keys = months.filter(month=>month>=from.slice(0,7)&&month<=to.slice(0,7));
    const activity = operations.filter(op=>op.date>=from&&op.date<=to);
    const aggregate= {revenue:0,expenses:0,fot:0,masters:0,manager:0,categories:new Map(),activity,
      full:true,known:activity.length>0};
    const add=(name,amount)=>aggregate.categories.set(name,(aggregate.categories.get(name)??0)+amount);
    for (const month of keys) {
      const start=month+'-01';
      const end=month===today.slice(0,7)?today:lastDay(month);
      const complete=from<=start&&to>=end;
      const ops=activity.filter(op=>op.date.startsWith(month));
      const payrollRow=payroll(month);
      if (complete) {
        const s=summary(month);
        aggregate.revenue+=s.totalIncome;
        aggregate.expenses+=s.totalWithRent;
        aggregate.fot+=s.fot;
        aggregate.masters+=payrollRow.mastersTotal;
        aggregate.manager+=payrollRow.managerPercentPay;
        for (const row of ops) if(row.type==='expense'&&row.category!==fotLabel) add(row.category||'Без категории',num(row.amount)??0);
      } else {
        aggregate.full=false;
        for (const row of ops) {
          const amount=num(row.amount)??0;
          if (row.type==='income') aggregate.revenue+=amount;
          if (row.type==='expense') {
            aggregate.expenses+=amount;
            if(row.category===fotLabel) aggregate.fot+=amount;
            else add(row.category||'Без категории',amount);
          }
        }
      }
    }
    aggregate.known=aggregate.known||aggregate.revenue!==0||aggregate.expenses!==0;
    aggregate.profit=aggregate.known?money(aggregate.revenue-aggregate.expenses):null;
    return aggregate;
  }

  function allocation(rows, period, promo, resolve) {
    const itemized = rows.map(row=>estimateDirect(row,promo,resolve));
    const paidMaterials = sum([...period.categories.entries()].filter(([name])=>materials(name)).map(([,value])=>value));
    const commission = sum([...period.categories.entries()].filter(([name])=>/эквайринг|комисси/u.test(normalize(name))).map(([,value])=>value));
    const taxes = sum([...period.categories.entries()].filter(([name])=>/^налог/u.test(normalize(name))).map(([,value])=>value));
    const factualMasters = sum(rows.map(row=>row.payrollTotal??0));
    // An incomplete date range cannot be reconciled to monthly payroll. Do not allocate its salary pool.
    const payrollBalance = period.full ? Math.max(0,period.fot-factualMasters) : null;
    const manager = payrollBalance==null?null:Math.min(Math.max(0,period.manager),payrollBalance);
    const salaryDifference = period.full?Math.min(0,period.fot-factualMasters):null;
    const timeRelated = sum([...period.categories.entries()]
      .filter(([name])=>/аренд|коммунал|оборудован|инвентар|быт/u.test(normalize(name))).map(([,value])=>value));
    const otherExpenses = sum([...period.categories.values()])-paidMaterials-commission-taxes-timeRelated;
    const revenuePool = taxes+otherExpenses;
    const timePool = payrollBalance==null?null:timeRelated+payrollBalance-manager;
    const eligible = itemized.filter(row=>row.revenue>0);
    const totalRevenue = sum(eligible.map(row=>row.revenue));
    const usesTime = eligible.length > 0 && eligible.every(row=>row.minutes>0);
    const totalTime = usesTime?sum(eligible.map(row=>row.minutes)):null;
    const result = itemized.map(row=>{
      const revenueWeight=ratio(row.revenue,totalRevenue);
      const durationWeight=usesTime?ratio(row.minutes,totalTime):revenueWeight;
      const directShared = revenueWeight==null||manager==null?null:(commission+manager)*revenueWeight;
      const distribution = revenueWeight==null||timePool==null?null:revenuePool*revenueWeight+timePool*durationWeight;
      const margin = row.grossBase==null||directShared==null?null:money(row.grossBase-directShared);
      const net = margin==null||distribution==null?null:money(margin-distribution);
      const count = row.financeCount || row.count;
      const hours = row.minutes==null?null:row.minutes/60;
      return {...row, sales:count, margin, direct:row.directBase==null||directShared==null?null:money(row.directBase+directShared),
        directShared, distribution, net, hours, netUnit:ratio(net,row.financeCount),netHour:ratio(net,hours),
        marginUnit:ratio(margin,row.financeCount),marginHour:ratio(margin,hours),
        percent:ratio(margin,row.revenue)};
    });
    const covered = result.filter(row=>row.net!=null);
    const coveredRevenue = sum(covered.map(row=>row.revenue));
    return {rows:result, usesTime, totalRevenue, covered:covered.length,
      coveredRevenue, coveredNet:covered.length?money(sum(covered.map(row=>row.net))):null,
      paidMaterials, commission, taxes, manager, timePool, revenuePool, salaryDifference, factualMasters,
      estimatedConsumption:sum(covered.map(row=>row.estimatedMaterials??0)),
      uncoveredBeforeDirect:totalRevenue-coveredRevenue,
      overheadNotInNet:sum(result.filter(row=>row.net==null).map(row=>(row.distribution??0)+(row.directShared??0))),
      roundingResidual:money(sum(result.map(row=>row.distribution??0))-(timePool==null||totalRevenue===0?0:timePool+revenuePool)),
      unpriced:sum(result.map(row=>row.unpriced)),
      journalDifference:period.known?money(period.revenue-totalRevenue):null};
  }

  function periodicExpenses(operations, month, terms = {}, coverage = {}) {
    const journal = operations.filter(row=>row.type==='expense' && row.date?.length>=7);
    const name = row => normalize(row.description || row.note || row.comment);
    const term = row => {
      const custom=num(terms[row.id]);
      if (custom>=1 && custom<=36 && Number.isInteger(custom)) return custom;
      if (custom===0) return null;
      // The quarterly term is confirmed; dates are a calendar-month approximation.
      if (/mao\s*bot|мао\s*бот/u.test(name(row))) return 3;
      return null;
    };
    const coverageFor=row=>{
      const settings=coverage[row.id]??{};
      const start=settings.start||row.date.slice(0,7);
      const share=settings.share??1;
      const months=term(row);
      if (!months || !/^\d{4}-(0[1-9]|1[0-2])$/.test(start) ||
          !Number.isFinite(share)||share<0||share>1) return null;
      return {start,share,months};
    };
    const currentRecurring = journal.filter(row=>row.date.startsWith(month)&&coverageFor(row)!=null);
    const spread=[];
    for(const row of journal){
      const rule=coverageFor(row);
      if(!rule||month<rule.start||month>=shiftMonth(rule.start,rule.months)) continue;
      const offset=(Number(month.slice(0,4))-Number(rule.start.slice(0,4)))*12+
        Number(month.slice(5))-Number(rule.start.slice(5));
      const cents=Math.round((num(row.amount)??0)*rule.share*100);
      const part=Math.floor(cents/rule.months)+(offset<cents%rule.months?1:0);
      spread.push({row,months:rule.months,amount:part/100});
    }
    return {spread, paid:sum(currentRecurring.map(row=>num(row.amount)??0)),
      attributable:sum(spread.map(x=>x.amount)),
      termCandidates:journal.filter(row=>row.date.startsWith(month)&&(/amo\s*crm|mao\s*bot|лицензи|подписк/u.test(name(row))||term(row)!=null))};
  }

  function growth(rows, previous) {
    const good=rows.filter(row=>row.net!=null && row.financeCount>0);
    const top=key=>[...good].filter(row=>row[key]!=null).sort((a,b)=>b[key]-a[key]);
    const middle = values => {
      const ordered=[...values].sort((a,b)=>a-b);
      return ordered[Math.floor(ordered.length/2)];
    };
    const volume=middle(good.map(row=>row.sales));
    const unit=middle(good.map(row=>row.netUnit));
    const candidates=[];
    const put=(type,row,prior)=>{if(row)candidates.push({type,row,prior});};
    const best = top('net').find(row=>row.net>0);
    if(best) put('Вклад в чистую прибыль',best);
    else put('Наибольший маржинальный доход',top('margin').find(row=>row.margin>0));
    put('Проверить цену',top('netUnit').reverse().find(row=>row.sales>=volume&&row.netUnit<=unit));
    put('Кандидат для теста продвижения',top('netUnit').find(row=>row.sales<volume&&row.netUnit>0&&row.netHour>0));
    put('Проверить загрузку',top('netHour').reverse().find(row=>row.hours>0));
    const worsening = good.map(row=>[row,previous.get(row.id)])
      .filter(([r,p])=>p?.netUnit!=null && r.netUnit<p.netUnit)
      .sort((a,b)=>(a[0].netUnit-a[1].netUnit)-(b[0].netUnit-b[1].netUnit))[0];
    if(worsening) put('Доходность снизилась',...worsening);
    return candidates;
  }

  const api={estimateDirect,sumPeriod,allocation,periodicExpenses,growth};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  else root.StudioProfit=api;
})(globalThis);

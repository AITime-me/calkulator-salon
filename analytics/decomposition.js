(function (root) {
  'use strict';
  const A=typeof module!=='undefined'&&module.exports?require('./core'):root.StudioAnalysisCore;
  const {num,sum,ratio,normalize}=A;

  function journalName(input) {
    const name=normalize(input);
    if (/^(?:рм(?:рм)?|бм)(?:\s*(?:(?:№|no)\s*)?\d+)?(?:\s+\((?:оплач(?:ен|�+н)|оплатила)[^)]*\))?$/u.test(name)) {
      return name.startsWith('бм')?'бм':'рм';
    }
    return ({
      'лазер пмб':'удаление старого татуажа лазером',
      'коррекция пмб':'коррекция перманентного макияжа бровей',
      'коррекция пмб (после рефреша)':'коррекция перманентного макияжа бровей',
      'рефреш пмг':'рефреш перманентного макияжа губ',
      'рефреш пмвс':'рефреш перманентного макияжа век: стрелочка с растушёвкой',
      'рефреш межреснички':'рефреш межресничного пространства',
      'коррекция пмв стрелочки':'коррекция перманентного макияжа век: теневой эффект / стрелка',
    })[name]??name;
  }

  function indexFor(source,input,settings) {
    const index=A.serviceIndex(source.services,input.directory,input.aliases,settings.mappings);
    const variant='variant:velvet-lashes-written';
    const label='вельвет ресниц';
    const velvet=index.resolve('вельвет').service;
    if (velvet && !Object.hasOwn(settings.mappings??{},label)) {
      index.ids.set(variant,{...velvet,id:variant,name:'Вельвет ресниц · отдельная строка'});
    }
    return {...index,resolve(value){
      if(normalize(value)===label&&index.ids.has(variant))return {service:index.ids.get(variant)};
      if(Object.hasOwn(settings.mappings??{},normalize(value)))return index.resolve(value);
      return index.resolve(journalName(value));
    }};
  }

  function paymentLinks(entries,ops) {
    const cash=ops.filter(o=>o.type==='income'&&normalize(o.category)==='услуги');
    const byId=new Map(cash.map(o=>[o.id,o]));
    const counts=new Map();
    for(const row of entries)if(row.linkedIncomeOperationId)
      counts.set(row.linkedIncomeOperationId,(counts.get(row.linkedIncomeOperationId)??0)+1);
    const links=entries.filter(row=>{
      const op=byId.get(row.linkedIncomeOperationId);
      return num(row.serviceRevenue)>0&&op&&counts.get(op.id)===1&&
        Math.abs(num(op.amount)-num(row.serviceRevenue))<.005;
    });
    const used=new Set(links.map(row=>row.linkedIncomeOperationId));
    return {count:links.length,amount:sum(links.map(row=>num(row.serviceRevenue))),
      unlinkedJournal:sum(entries.filter(row=>num(row.serviceRevenue)>0&&!used.has(row.linkedIncomeOperationId)).map(row=>num(row.serviceRevenue))),
      unlinkedCash:sum(cash.filter(row=>!used.has(row.id)).map(row=>num(row.amount)??0))};
  }

  function isMaterials(category) {
    return /^(?:материалы|материал�+)$/u.test(normalize(category));
  }

  function materialsByEntry(entries,operations) {
    const masters=[...new Set(entries.map(r=>normalize(r.master)).filter(Boolean))];
    const costs=new Map(entries.map(row=>[row,0]));
    const pools=[];
    let unallocated=0;
    for(const op of operations.filter(o=>o.type==='expense'&&isMaterials(o.category))) {
      const detail=normalize(op.description??op.comment??op.note);
      const amount=num(op.amount)??0;
      const matches=masters.filter(name=>{
        const stem=name.split(' ')[0].replace(/(?:ия|а|я)$/u,'');
        return /^[а-я]{4,}$/u.test(stem)&&new RegExp('(?:для|\\()\\s*'+stem+'[а-яё]*','u').test(detail);
      });
      const needles=/игл/u.test(detail)&&/перманент/u.test(detail);
      let selected=entries, label='Общие расходники';
      if(needles){
        selected=entries.filter(row=>{
          const name=journalName(row.procedure);
          return !/лазер|удаление/u.test(name)&&/^(?:пм[а-я]*(?:\s|$)|рефреш|коррекция (?:пм|перманент)|перекрытие пм|перманент)/u.test(name);
        });
        label='Иглы · перманентный макияж';
      } else if(matches.length===1) {
        selected=entries.filter(row=>normalize(row.master)===matches[0]);
        label='Расходники · '+(selected[0]?.master??matches[0]);
      } else if(matches.length>1||/для\s+[а-я]{4,}/u.test(detail)&&!/салон|студи/u.test(detail)) {
        selected=[];
        label='Назначение не подтверждено';
      }
      if(!selected.length){unallocated+=amount;pools.push({label,amount,count:0});continue;}
      const share=amount/selected.length;
      for(const row of selected)costs.set(row,costs.get(row)+share);
      pools.push({label,amount,count:selected.length,share});
    }
    return {costs,pools,unallocated,paid:sum(pools.map(row=>row.amount))};
  }

  function actualPeriod(adapter,month) {
    const input=adapter.data();
    const rows=input.operations.filter(row=>row.date?.startsWith(month));
    const entryIds=new Set();
    const entries=input.entries.filter(row=>{
      if(!row.date?.startsWith(month))return false;
      if(!row.id)return true;
      if(entryIds.has(row.id))return false;
      entryIds.add(row.id);
      return true;
    });
    const summary=adapter.summary(month), payroll=input.payroll(month);
    const serviceRevenue=payroll.cashServiceRevenue;
    const productRevenue=Math.max(0,summary.totalIncome-serviceRevenue);
    const costsByCategory=new Map();
    for(const row of rows.filter(r=>r.type==='expense')) {
      costsByCategory.set(row.category,(costsByCategory.get(row.category)??0)+(num(row.amount)??0));
    }
    const classified=expr=>sum([...costsByCategory].filter(([name])=>expr.test(normalize(name))).map(([,cost])=>cost));
    const acquiring=classified(/эквайринг|комисси/u);
    const taxes=classified(/^налог/u);
    const goodsCosts=classified(/^косметика$/u);
    const reconstructed=payroll.total;
    const postedDifference=reconstructed-summary.fot;
    const supplies=materialsByEntry(entries,rows);
    const revenue=sum(entries.map(row=>Math.max(0,num(row.serviceRevenue)??0)));
    const modelExpenses=summary.totalWithRent+postedDifference;
    const variableMixed=acquiring+taxes+payroll.managerPercentPay;
    const studioWeight=productRevenue>0?ratio(serviceRevenue,summary.totalIncome)??0:1;
    const variable=variableMixed*studioWeight;
    const generalMixed=modelExpenses-payroll.mastersTotal-supplies.paid-variableMixed-goodsCosts-payroll.cosmeticsTotal;
    const overhead=generalMixed*studioWeight;
    const goodsExpense=goodsCosts+payroll.cosmeticsTotal+(1-studioWeight)*(variableMixed+generalMixed);
    const fullModelProfit=revenue+productRevenue-modelExpenses;
    return {month,input,rows,entries,summary,payroll,serviceRevenue,productRevenue,goodsExpense,
      supplies,acquiring,taxes,variable,overhead,revenue,postedDifference,modelExpenses,fullModelProfit,
      revenueDifference:serviceRevenue-revenue,links:paymentLinks(entries,rows),known:rows.length>0||entries.length>0};
  }

  function analyze(adapter,month,source,settings) {
    const all=actualPeriod(adapter,month);
    const idx=indexFor(source,all.input,settings);
    const eligible=all.entries.filter(row=>num(row.serviceRevenue)>0);
    const without=all.entries.filter(row=>!(num(row.serviceRevenue)>0));
    const attributed=new Map();
    const key=entry=>idx.resolve(entry.procedure).service?.id??'unmatched:'+normalize(entry.procedure);
    const masterKey=value=>source.masterAliases?.[normalize(value)]??normalize(value);
    for(const entry of eligible) {
      const id=key(entry);
      if(!attributed.has(id))attributed.set(id,[]);
      attributed.get(id).push(entry);
    }
    const monthTerms=settings.norms?.[month]??{};
    function view(master='',category='') {
      const to=adapter.lastDay(month);
      const base=A.unitRows({entries:eligible,visits:source.visits,index:idx,from:month+'-01',to,
        master,category,masterAliases:source.masterAliases,costs:settings.costs||{}});
      return base.map(row=>{
        const entries=(attributed.get(row.id)??[]).filter(e=>!master||masterKey(e.master)===master);
        const observed=entries.length;
        const payout=row.completePayroll?row.payrollTotal:null;
        const bought=observed?sum(entries.map(e=>all.supplies.costs.get(e)??0)):null;
        const norms=num(monthTerms[row.id]);
        const materials=norms==null?bought:norms*observed;
        const share=ratio(row.revenue,all.revenue);
        const variable=share==null?null:all.variable*share;
        const overhead=share==null?null:all.overhead*share;
        const margin=payout==null||materials==null||variable==null?null:row.revenue-payout-materials-variable;
        const profit=margin==null||overhead==null?null:margin-overhead;
        const duration=observed&&row.matchedDurations===observed?row.matchedMinutesSum/observed:row.manualMinutes??row.standardMinutes;
        const hours=duration>0&&observed>0?duration*observed/60:null;
        const limit=payout==null||overhead==null||variable==null?null:ratio(row.revenue-payout-overhead-variable,observed);
        return {...row,entries,observed,payout,bought,materials,variable,overhead,margin,profit,
          profitRatio:ratio(profit,row.revenue),perSale:ratio(profit,observed),perHour:ratio(profit,hours),marginHour:ratio(margin,hours),
          limit,materialsPerSale:ratio(materials,observed),hours,duration,
          durationSource:duration==null?null:row.matchedDurations===observed&&observed>0?'визиты':row.manualMinutes!=null?'ручное уточнение':'норматив',
          injection:/инъек|липолит|биоревитал|филлер|релатокс|киара/u.test(normalize(row.name))&&
            !/безинъек|макияж/u.test(normalize(row.name)),
          mode:norms==null?'закупки':'норма'};
      });
    }
    const unpricedPayout=sum(without.map(e=>num(e.masterPayout)??0));
    const unpricedMaterials=sum(without.map(e=>all.supplies.costs.get(e)??0));
    const total=full=>{
      const rows=full??view();
      const known=rows.filter(r=>r.profit!=null);
      return {sum:sum(known.map(r=>r.profit)),covered:sum(known.map(r=>r.revenue)),
        normsDelta:sum(known.map(r=>r.materials-r.bought)),
        modelProfit:all.fullModelProfit, unpricedPayout, unpricedMaterials, unpricedCount:without.length};
    };
    return {...all,index:idx,view,total,without,eligible};
  }

  function scenario(period, rows, options={}) {
    const originalSales=period.serviceRevenue;
    const manager=period.payroll;
    const paidDays=manager.managerDaysInMonth;
    const shifts=num(options.shifts)??manager.managerShifts;
    const managerRate=paidDays>0?manager.managerRevenuePercent/100/paidDays*shifts:0;
    const baselineRate=paidDays>0?manager.managerRevenuePercent/100/paidDays*manager.managerShifts:0;
    const serviceWeight=period.productRevenue>0?(ratio(period.serviceRevenue,period.summary.totalIncome)??0):1;
    const taxRate=(ratio(period.taxes,period.revenue)??0)*serviceWeight;
    const acquiringRate=(ratio(period.acquiring,period.revenue)??0)*serviceWeight;
    const historicRate=taxRate+acquiringRate;
    const fixedExtra=(num(options.extra)??0)+(num(options.ad)??0);
    const shiftDelta=(shifts-manager.managerShifts)*manager.managerShiftRate;
    if (shifts<0||shifts>paidDays||fixedExtra<0) return null;
    const details=[];
    for(const {base,values} of rows) {
      const price=num(values.price),qty=num(values.count),materials=num(values.materials),duration=num(values.duration);
      const baselinePay=ratio(base.payout,base.observed);
      const chosen=values.payMode??'observed';
      const rate=chosen==='percent'||chosen==='mixed'?num(values.rate):0;
      const fixed=chosen==='observed'?baselinePay:chosen==='fixed'||chosen==='mixed'?num(values.fixed):0;
      if([price,qty,materials,rate,fixed].some(v=>v==null||v<0)||!Number.isInteger(qty)||rate>100||base.margin==null||base.overhead==null) return null;
      const revenue=price*qty;
      const percentPay=price*rate/100;
      const payPerSale=fixed+percentPay;
      const payout=payPerSale*qty;
      const other=(managerRate+historicRate)*revenue;
      const margin=revenue-payout-materials*qty-other;
      const baselineMargin=base.revenue-base.payout-base.materials-base.revenue*(baselineRate+historicRate);
      const incremental=margin-baselineMargin;
      const activeOverhead=base.overhead;
      const scenarioExtras=rows.length===1?fixedExtra+shiftDelta+(originalSales-base.revenue)*(managerRate-baselineRate):0;
      const calibration=baselineMargin-base.margin;
      const profit=margin-activeOverhead-scenarioExtras-calibration;
      const variablePerSale=price*(1-rate/100-managerRate-historicRate)-fixed-materials;
      const effectiveFixed=activeOverhead+scenarioExtras+calibration;
      const target=num(values.target)??0;
      const qFor=result=>variablePerSale>0?Math.max(0,Math.ceil((effectiveFixed+result)/variablePerSale-1e-9)):null;
      const targetQty=variablePerSale>target?
        Math.max(1,Math.ceil(effectiveFixed/(variablePerSale-target)-1e-9)):null;
      const priceFor=result=>qty>0&&1-rate/100-managerRate-historicRate>0?
        Math.max(0,(fixed+materials+(effectiveFixed+result)/qty)/(1-rate/100-managerRate-historicRate)):null;
      const same=qFor(base.profit);
      const materialLimit=qty>0?price*(1-rate/100-managerRate-historicRate)-fixed-effectiveFixed/qty:null;
      details.push({base,price,revenue,qty,payout,other,materials,materialCost:materials*qty,margin,profit,incremental,baselineMargin,
        payRate:rate/100, otherRate:managerRate+historicRate, fixedPay:fixed,percentPay,payPerSale,managerPerSale:price*managerRate,taxPerSale:price*taxRate,
        acquiringPerSale:price*acquiringRate,effectiveFixed,calibration,
        assignedAd:rows.length===1?(num(options.ad)??0):null,
        maxAd:Math.max(0,incremental-(rows.length===1?scenarioExtras-(num(options.ad)??0):0)),
        requiredIncrease:same==null?null:Math.max(0,same-base.observed),
        positiveQty:variablePerSale>0?Math.max(0,Math.floor(effectiveFixed/variablePerSale+1e-9)+1):null,
        variablePerSale,variableCost:payout+other+materials*qty,hours:duration>0?duration*qty/60:null,
        unit:ratio(profit,qty),hour:ratio(profit,duration>0?duration*qty/60:null),same,
        even:qFor(0),targetQty,priceEven:priceFor(0),priceTarget:priceFor(target*qty),
        lost:same==null?null:Math.max(0,base.observed-same),materialLimit});
    }
    const marginDelta=sum(details.map(r=>r.incremental));
    const salesDelta=sum(details.map(r=>r.revenue-r.base.revenue));
    const remainingManager=(originalSales-sum(details.map(r=>r.base.revenue)))*(managerRate-baselineRate);
    // Each row has already recalculated its own percentage; account for all other services once.
    const extraManager=remainingManager;
    const profitDelta=marginDelta-extraManager-shiftDelta-fixedExtra;
    const profit=period.summary.netProfit+profitDelta;
    return {details,profit,profitDelta,salesDelta,revenue:period.summary.totalIncome+salesDelta,
      profitRate:ratio(profit,period.summary.totalIncome+salesDelta),annual:profitDelta*12,
      managerPercent:(originalSales+salesDelta)*managerRate,shiftDelta,fixedExtra,historyRate:historicRate,
      maxAd:Math.max(0,profitDelta+(num(options.ad)??0)),
      hoursDelta:details.every(r=>r.hours!=null&&r.base.hours!=null)?sum(details.map(r=>r.hours-r.base.hours)):null,
      oldSales:sum(details.map(r=>r.base.revenue)),newSales:sum(details.map(r=>r.revenue)),
      variableDelta:sum(details.map(r=>r.variableCost-(r.base.revenue-r.baselineMargin)))+extraManager};
  }

  const api={journalName,indexFor,paymentLinks,isMaterials,materialsByEntry,actualPeriod,analyze,scenario};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  else root.StudioDecomposition=api;
})(globalThis);

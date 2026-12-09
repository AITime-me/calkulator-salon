(function (root) {
  'use strict';
  const A=typeof module!=='undefined'&&module.exports?require('./core'):root.StudioAnalysisCore;
  const {num,sum,ratio,normalize}=A;
  const economics=()=>typeof module!=='undefined'&&module.exports?require('./economics-v2'):StudioEconomicsV2;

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

function monthLoad(period,data,periodic){
  const categories=['common','material','percentage','goods','oneOff','unknown'];
  const labels=['Общие','Специфические материалы','Процентные','Товары','Разовые','Не определено'];
  const expenses=period.rows.filter(r=>r.type==='expense'&&r.category!=='Фонд оплаты труда');
  const classifications=data.expenseClasses??{};
  const mappings=data.recurringClasses??{};
  const suggested=row=>{

    const description=normalize(row.description);
    if(/материал/i.test(row.category)&&description==='расходники для салона')return 'common';
    if(/материал/i.test(row.category)&&/косметика и салфетки.*ксении/u.test(description))return 'material';
    if(/прочие/i.test(row.category)&&/подарок мастеру на день рождения|красная гелевая ручка/u.test(description))return 'oneOff';
    if(/налог|эквайринг/i.test(row.category))return 'percentage';
    if(row.category==='Косметика')return 'goods';
    if(/материал/i.test(row.category)){
      if(/для |игл/i.test(row.description??''))return 'material';
      return 'unknown';
    }
    if(/коммуналка|еда и вода|интернет|реклама|сервисы/i.test(row.category))return 'common';
    return 'unknown';
  };
  const classify=row=>{
    const id=JSON.stringify([row.category,row.description??'']);
    const template=mappings[id];
    const material=data.materialAssignments?.[row.id];
    const shared=material==='Общие расходники'?'common':material?'material':null;
    if(classifications[row.id]==='otherProject')return 'common';
    return classifications[row.id]??shared??(template&&row.date>=template.from?template.kind:null)??suggested(row);
  };
  const totals=Object.fromEntries(categories.map(k=>[k,0]));
  for(const row of expenses)totals[classify(row)]+=row.amount;
  const common=totals.common+period.payroll.managerShiftPay+period.payroll.cleaningTotal;
  const revenue=period.revenue+period.productRevenue;
  const terms={...data.terms};
  for(const row of period.input.operations){
    if(terms[row.id]==null&&row.date?.startsWith('2026-11')&&row.amount===13252&&normalize(row.description)==='amocrm')terms[row.id]=6;
  }
  const coverage=periodic(period.input.operations.filter(row=>row.type==='expense'&&classify(row)==='common'),
    period.month,terms,data.coverage??{});
  const plan=common-coverage.paid+coverage.attributable;
  return {coverage,common,revenue,load:revenue>0?common/revenue:null,plan,totals,categories,labels,expenses,classify,classifications};
}

  function analyze(adapter,month,source,settings,mode='historical') {
    const normalized=mode==='normalized';
    const periodic=typeof module!=='undefined'&&module.exports?require('./profit').periodicExpenses:root.StudioProfit.periodicExpenses;
    const frozen=settings.monthReviews?.[month]?.at(-1);
    if(normalized&&frozen?.locked&&frozen.calculationInput){
      const snap=frozen.calculationInput;
      adapter={...adapter,data:()=>({...snap.input,payroll:()=>snap.payroll}),summary:()=>snap.summary};
      source=snap.source;settings=snap.settings;
    }

    const all=actualPeriod(adapter,month);
    const idx=indexFor(source,all.input,settings);
    let load;
    if(normalized){
      all.rawEntries=all.entries;all.journalRevenue=all.revenue;all.cashSupplies=all.supplies;
      all.entries=all.entries.map(row=>settings.recognizedLines?.[row.id]?.amount!=null?
        {...row,serviceRevenue:settings.recognizedLines[row.id].amount}:row);
      all.revenue=sum(all.entries.map(row=>num(row.serviceRevenue)??0));
      load=monthLoad(all,settings,periodic);
      all.variable=(all.payroll.managerPercentPay+load.totals.percentage)*(ratio(all.revenue,load.revenue)??0);
      all.overhead=load.plan*(ratio(all.revenue,load.revenue)??0);
      const specific=all.rows.filter(row=>load.classify(row)==='material');
      all.supplies=materialsByEntry(all.entries,specific.map(row=>({...row,category:'Материалы'})));
      all.fullModelProfit=load.revenue-all.payroll.mastersTotal-all.payroll.cosmeticsTotal-all.payroll.managerPercentPay-load.totals.percentage-load.plan-load.totals.goods-load.totals.oneOff-load.totals.unknown-all.supplies.paid;
    }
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
    const start=A.shiftMonth(month,1-(settings.materialPolicy?.months??3));
    const inWindow=row=>row.date>=start+'-01'&&row.date.slice(0,7)<=month;
    const poolUnits=new Map(),poolCost=new Map();
    const estimate=g=>poolCost.get(g)>0&&poolUnits.get(g)>0?poolCost.get(g)/poolUnits.get(g):null;
    const membership=row=>{
      const service=idx.resolve(row.procedure).service;
      return settings.materialMembership?.[JSON.stringify([row.master,row.procedure])]||
        settings.costs?.[service?.id]?.materialGroup||service?.materialGroupId||service?.category||null;
    };
    if(normalized){
      for(const row of all.input.entries.filter(inWindow)){
        const g=membership(row);if(g)poolUnits.set(g,(poolUnits.get(g)??0)+1);
      }
      for(const op of all.input.operations.filter(inWindow)){
        const g=settings.materialAssignments?.[op.id];
        if(g&&load.classify(op)==='material')poolCost.set(g,(poolCost.get(g)??0)+op.amount);
      }
    }
    const groupSettings=settings.economicGroups??{};
    const groupFor=e=>groupSettings[key(e)]??{id:'default',mode:'revenue'};
    const groupTotals=new Map();
    if(normalized)for(const e of eligible){
      const group=groupFor(e), totals=groupTotals.get(group.id)??{revenue:0,visits:new Map(),approximate:false};
      totals.revenue+=e.serviceRevenue;
      const visit=settings.visitLinks?.[e.id]??e.visitId??e.id;
      if(!e.visitId&&!settings.visitLinks?.[e.id])totals.approximate=true;
      totals.visits.set(visit,(totals.visits.get(visit)??0)+e.serviceRevenue);
      groupTotals.set(group.id,totals);
    }
    function assignedOverhead(e){
      const group=groupFor(e), totals=groupTotals.get(group.id);
      if(!totals||!all.revenue)return 0;
      if(group.mode!=='visits')return all.overhead*e.serviceRevenue/all.revenue;
      const visit=settings.visitLinks?.[e.id]??e.visitId??e.id;
      return all.overhead*totals.revenue/all.revenue/totals.visits.size*e.serviceRevenue/totals.visits.get(visit);
    }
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
        const manual=norms??num(settings.costs?.[row.id]?.materials);
        const missingMaterial=normalized&&manual==null&&entries.some(e=>{const g=membership(e);return g?g!=='Не потребляет'&&!(poolCost.get(g)>0):!(all.supplies.costs.get(e)>0);});
        const materials=!normalized?(norms==null?bought:norms*observed):manual!=null?manual*observed:
          entries.reduce((total,e)=>{
            const g=membership(e);
            if(g==='Не потребляет')return total;
            const value=estimate(g)??(all.supplies.costs.get(e)>0?all.supplies.costs.get(e):null);
            return total==null||value==null?null:total+value;
          },0);
        const share=ratio(row.revenue,all.revenue);
        const variable=share==null?null:all.variable*share;
        const overhead=normalized&&observed?sum(entries.map(assignedOverhead)):share==null?null:all.overhead*share;
        const margin=payout==null||materials==null||variable==null?null:row.revenue-payout-materials-variable;
        const profit=margin==null||overhead==null?null:margin-overhead;
        const duration=observed&&row.matchedDurations===observed?row.matchedMinutesSum/observed:row.manualMinutes??row.standardMinutes;
        const hours=duration>0&&observed>0?duration*observed/60:null;
        const limit=payout==null||overhead==null||variable==null?null:ratio(row.revenue-payout-overhead-variable,observed);
        const costUnit=ratio(payout+materials+variable+overhead,observed);
        const variableRate=ratio(variable,row.revenue);
        const people=[...new Set(entries.map(e=>e.master))];
        const variants=settings.pricePlans?.[month]?.variants??{};
        const terms=(people.length===1?variants[JSON.stringify([row.id,people[0]])]:null)??variants[JSON.stringify([row.id,''])];
        const unitCost=economics().unit({price:row.check??ratio(row.revenue,observed),
          fixed:num(terms?.fixed)??ratio(payout,observed),rate:(num(terms?.rate)??0)/100,
          material:num(terms?.material)??ratio(materials,observed),overhead:ratio(overhead,observed),otherRate:variableRate});
        const minPrice=economics().target(unitCost,0).price;
        return {...row,missingMaterial,costUnit:profit==null?null:costUnit,minPrice,entries,observed,payout,bought,materials,variable,overhead,margin,profit,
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
    const period={...all,index:idx,view,total,without,eligible,normalized,load,
      calculationInput:()=>({input:{...all.input,payroll:undefined},payroll:all.payroll,summary:all.summary,
        source,settings:{...settings,monthReviews:undefined}})};
    if(normalized){
      const computed=view();
      const materialAdjustment=sum(computed.map(r=>(r.materials??r.bought??0)-(r.bought??0)));
      period.normalizedMaterials=all.supplies.paid+materialAdjustment;
      period.fullModelProfit-=materialAdjustment;
      period.preliminary=without.length>0||all.entries.some(e=>!membership(e)&&num(monthTerms[key(e)])==null&&num(settings.costs?.[key(e)]?.materials)==null)||load.totals.unknown>0||computed.some(r=>r.observed&&r.materials==null);
    }
    period.materialHistory={start,poolUnits,poolCost,membership,inWindow,estimate};
    return period;
  }

  function scenario(period, rows, options={}) {
    const originalSales=period.normalized?period.revenue:period.serviceRevenue;
    const manager=period.payroll;
    const paidDays=manager.managerDaysInMonth;
    const shifts=num(options.shifts)??manager.managerShifts;
    const scopeRevenue=period.normalized?period.load.revenue:period.revenue;
    const historicManagerRate=period.normalized?ratio(manager.managerPercentPay,scopeRevenue)??0:
      paidDays>0?manager.managerRevenuePercent/100/paidDays*manager.managerShifts:0;
    const shiftRate=manager.managerShifts>0?historicManagerRate/manager.managerShifts:
      paidDays>0?manager.managerRevenuePercent/100/paidDays:0;
    const baselineRate=historicManagerRate;
    const managerRate=historicManagerRate+(shifts-manager.managerShifts)*shiftRate;
    const serviceWeight=!period.normalized&&period.productRevenue>0?(ratio(period.serviceRevenue,period.summary.totalIncome)??0):1;
    const taxRate=(ratio(period.taxes,scopeRevenue)??0)*serviceWeight;
    const acquiringRate=(ratio(period.acquiring,scopeRevenue)??0)*serviceWeight;
    const historicRate=period.normalized?(ratio(period.load.totals.percentage,scopeRevenue)??0):taxRate+acquiringRate;
    const fixedExtra=(num(options.extra)??0)+(num(options.ad)??0);
    const shiftDelta=(shifts-manager.managerShifts)*manager.managerShiftRate;
    if (shifts<0||shifts>paidDays||fixedExtra<0) return null;
    const details=[];
    for(const {base,values} of rows) {
      const price=num(values.price),planned=num(values.count),materials=num(values.materials),duration=num(values.duration);
      const baselinePay=ratio(base.payout,base.observed);
      const chosen=values.payMode??'observed';
      const rate=chosen==='percent'||chosen==='mixed'?num(values.rate):0;
      const fixed=chosen==='observed'?baselinePay:chosen==='fixed'||chosen==='mixed'?num(values.fixed):0;
      if([price,planned,materials,rate,fixed].some(v=>v==null||v<0)||!Number.isInteger(planned)||rate>100||(!period.normalized&&base.margin==null)||base.overhead==null) return null;
      const offer=values.packageMode?economics().packageMonth({
        quantity:planned,price,fixed,rate:rate/100,otherRate:managerRate+historicRate,material:materials,
        overhead:base.referenceOverhead??ratio(base.overhead,base.observed)
      },{size:Number(values.size??1),discount:Number(values.discount??0),replaced:Number(values.replaced??0),
        added:Number(values.added??0),listBasis:values.basis==='list',advertising:Number(values.advertising??0)}):null;
      if(values.packageMode&&!offer)return null;
      const qty=offer?.quantity??planned;
      const revenue=offer?.revenue??price*qty;
      const percentPay=price*rate/100;
      const payPerSale=fixed+percentPay;
      const payout=offer?.payout??payPerSale*qty;
      const other=(managerRate+historicRate)*revenue;
      const margin=revenue-payout-materials*qty-other;
      const baselineMargin=base.revenue-base.payout-base.materials-base.revenue*(baselineRate+historicRate);
      const advertising=num(values.advertising)??0;
      const incremental=margin-baselineMargin-advertising;
      const activeOverhead=base.overhead;
      const scenarioExtras=period.normalized?advertising:rows.length===1?fixedExtra+shiftDelta+(originalSales-base.revenue)*(managerRate-baselineRate):0;
      const calibration=period.normalized?0:baselineMargin-base.margin;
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
      details.push({base,offer,price,revenue,qty,payout,other,materials,materialCost:materials*qty,margin,profit,incremental,baselineMargin,
        payRate:rate/100, otherRate:managerRate+historicRate, fixedPay:fixed,percentPay,payPerSale,managerPerSale:price*managerRate,taxPerSale:price*taxRate,
        acquiringPerSale:price*acquiringRate,effectiveFixed,calibration,
        assignedAd:period.normalized?advertising:rows.length===1?(num(options.ad)??0):null,
        maxAd:Math.max(0,margin-baselineMargin),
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
    const profit=(period.normalized?period.fullModelProfit:period.summary.netProfit)+profitDelta;
    const baseRevenue=period.normalized?period.load.revenue:period.summary.totalIncome;
    const revenue=baseRevenue+salesDelta;
    const serviceAds=sum(rows.map(r=>num(r.values.advertising)??0));
    const commonAd=num(options.ad)??0;
    const adLimit=Math.max(0,profitDelta+serviceAds+commonAd);
    let expenses;
    if(period.normalized){
      const totals=period.load.totals;
      expenses={
        'Мастерам':period.payroll.mastersTotal+sum(details.map(r=>r.payout-r.base.payout)),
        'Материалы':period.normalizedMaterials+sum(details.map(r=>r.materialCost-(r.base.materials??0))),
        'Процент менеджера':manager.managerPercentPay+salesDelta*managerRate+(originalSales)*(managerRate-baselineRate),
        'Налог, эквайринг и комиссии':totals.percentage+salesDelta*historicRate,
        'Общие расходы базы':period.load.plan,'Изменение расходов на смены':shiftDelta,
        'Дополнительные постоянные расходы':num(options.extra)??0,'Реклама услуг':serviceAds,'Общая реклама':commonAd,
        'Товары и выплаты за товары':(totals.goods??0)+(manager.cosmeticsTotal??0),
        'Разовые расходы':totals.oneOff??0,'Без классификации':totals.unknown??0
      };
    }
    return {details,expenses,profit,profitDelta,salesDelta,revenue,contributionGain:marginDelta+serviceAds-extraManager,
      remainingAd:Math.max(0,profitDelta),
      forecastLoad:period.normalized?ratio(period.load.plan+(num(options.extra)??0)+shiftDelta,revenue):null,
      profitRate:ratio(profit,revenue),annual:profitDelta*12,
      managerPercent:(originalSales+salesDelta)*managerRate,shiftDelta,fixedExtra,historyRate:historicRate,
      maxAd:adLimit,
      hoursDelta:details.every(r=>r.hours!=null&&r.base.hours!=null)?sum(details.map(r=>r.hours-r.base.hours)):null,
      oldSales:sum(details.map(r=>r.base.revenue)),newSales:sum(details.map(r=>r.revenue)),
      variableDelta:sum(details.map(r=>r.variableCost-(r.base.revenue-r.baselineMargin)))+extraManager};
  }

  const api={monthLoad,journalName,indexFor,paymentLinks,isMaterials,materialsByEntry,actualPeriod,analyze,scenario};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  else root.StudioDecomposition=api;
})(globalThis);

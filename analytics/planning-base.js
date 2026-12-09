/* Convert the normalized ledger, not the cash income list, into planning inputs. */
(function(root){
  const sum=(rows,f)=>rows.reduce((n,r)=>n+f(r),0);
  function month(period,settings,catalog){
    const p=period, H=p.load.plan, R=p.load.revenue;
    const variableBasis=p.revenue;
    const fees={manager:variableBasis?p.payroll.managerPercentPay/variableBasis:0,
      tax:R?p.taxes/R:0,acquiring:R?(p.load.totals.percentage-p.taxes)/R:0};
    // A multi-line visit receives a single group unit, split between its service rows.
    const visitTotals=new Map();
    const visitKey=(group,e)=>JSON.stringify([group,settings.visitLinks?.[e.id]??e.visitId??e.id]);
    for(const row of catalog){
      const group=settings.economicGroups?.[row.id];
      if(group?.mode!=='visits')continue;
      for(const e of row.entries??[]){
        const k=visitKey(group.id,e),v=visitTotals.get(k)??{revenue:0,lines:0};
        v.revenue+=e.serviceRevenue;v.lines++;visitTotals.set(k,v);
      }
    }
    const services=catalog.map(row=>{
      const visits=new Set((row.entries??[]).map(e=>settings.visitLinks?.[e.id]??e.visitId??e.id));
      const qty=visits.size||row.observed||0;
      const masters=[...new Set((row.entries??[]).map(e=>e.master).filter(Boolean))];
      const terms=settings.pricePlans?.[p.month]?.variants??{};
      const generic=terms[JSON.stringify([row.id,''])];
      const term=(masters.length===1?terms[JSON.stringify([row.id,masters[0]])]:null)??generic??row.term;
      // Earlier dated rules can supply an unchanged service, but never borrow another master's rule.
      const periods=Object.keys(settings.pricePlans??{}).filter(m=>m<=p.month).sort().reverse();
      let payRule=term;
      if(payRule?.fixed==null&&payRule?.rate==null){
        for(const month of periods){
          const variants=settings.pricePlans[month].variants??{};
          const options=Object.entries(variants).filter(([key,v])=>{
            const [id,master]=JSON.parse(key);
            return id===row.id&&(!masters.length||!master||masters.includes(master))&&(v.fixed!=null||v.rate!=null);
          }).map(([,v])=>v);
          if(!options.length)continue;
          if(options.every(v=>Number(v.fixed??0)===Number(options[0].fixed??0)&&Number(v.rate??0)===Number(options[0].rate??0)))payRule=options[0];
          break;
        }
      }
      const group=settings.economicGroups?.[row.id];
      const units=group?.mode==='visits'?sum(row.entries??[],e=>{
        const total=visitTotals.get(visitKey(group.id,e));
        return total.revenue?e.serviceRevenue/total.revenue:1/total.lines;
      }):qty;
      const price=qty?row.revenue/qty:row.price??term?.reference??0;
      const actualPay=qty&&row.payout!=null?row.payout/qty:null;
      const ruleKnown=payRule!=null&&(payRule.fixed!=null||payRule.rate!=null);
      const fixed=ruleKnown?Number(payRule.fixed??0):actualPay??0;
      const rate=ruleKnown?Number(payRule.rate??0)/100:0;
      const groupName=settings.costs?.[row.id]?.materialGroup??row.materialGroupId??row.category;
      const pooled=groupName==='Не потребляет'?0:p.materialHistory?.estimate(groupName);
      const individual=settings.norms?.[p.month]?.[row.id]??settings.costs?.[row.id]?.materials;
      const perVisit=individual??row.materialsPerSale??term?.material??pooled;
      const knownMaterial=perVisit!=null;
      return {id:row.id,name:row.name,category:row.category||'Без направления',master:masters.join(', ')||term?.master||'Не указан',
        qty,historicalPay:qty?actualPay??0:null,actualPayKnown:actualPay!=null,payRuleKnown:ruleKnown,visitWeight:qty?units/qty:1,price,fixed,rate,fees,materials:qty?(row.materials??row.bought??0)/qty:perVisit??0,
        directFixed:0,group:group?.id,groupMode:group?.mode,minutes:row.duration,
        unknownMaterial:!knownMaterial||!!row.missingMaterial,estimatedMaterial:individual==null&&(pooled!=null||term?.status==='estimated'),unknownPay:!ruleKnown||payRule?.status==='estimated',
        newPrice:term?.price??null,newTerms:term??null};
    });
    const serviceRevenue=sum(services,s=>s.qty*s.price);
    const allocatedPay=sum(services,s=>s.qty*(s.historicalPay??0));
    const allocatedMaterials=sum(services,s=>s.qty*s.materials);
    const outside={revenue:R-serviceRevenue,
      costs:p.payroll.mastersTotal-allocatedPay+p.normalizedMaterials-allocatedMaterials+
        p.payroll.cosmeticsTotal+p.load.totals.goods+p.load.totals.oneOff+p.load.totals.unknown+
        p.payroll.managerPercentPay+p.load.totals.percentage-sum(services,s=>s.qty*s.price*(fees.manager+fees.tax+fees.acquiring))};
    const expenses=[{name:'Общие платежи за вычетом периодических',amount:p.load.totals.common-p.load.coverage.paid},
      {name:'Доля периодических платежей',amount:p.load.coverage.attributable},
      {name:'Смены менеджера',amount:p.payroll.managerShiftPay},{name:'Уборка',amount:p.payroll.cleaningTotal}];
    return {real:true,shift:{count:p.payroll.managerShifts,days:p.payroll.managerDaysInMonth,cost:p.payroll.managerShiftRate,rate:p.payroll.managerShifts?fees.manager/p.payroll.managerShifts:p.payroll.managerRevenuePercent/100/p.payroll.managerDaysInMonth},label:p.month+' · нормализованный месяц',services,fees,expenses,outside,cash:p.summary.netProfit,
      note:'Кассовый остаток: '+p.summary.netProfit.toLocaleString('ru-RU',{maximumFractionDigits:2})+' ₽. Ниже — нормализованная модель. Несвязанные строки журнала используются как оценка числа визитов. Ставки расходов — по выбранной базе.'};
  }
  function average(months,requested){
    if(!months.length)throw Error('Нет завершённых месяцев');
    const n=months.length,last=months[n-1],byId=new Map();
    for(const b of months)for(const s of b.services){
      const rows=byId.get(s.id)??[];rows.push(s);byId.set(s.id,rows);
    }
    const services=Array.from(byId.values(),rows=>{
      const s=rows.at(-1),q=sum(rows,r=>r.qty),rev=sum(rows,r=>r.qty*r.price);
      if(!q)return {...s,qty:0};
      const weightedFee=k=>rev?sum(rows,r=>r.qty*r.price*r.fees[k])/rev:0;
      return {...s,visitWeight:sum(rows,r=>r.qty*(r.visitWeight??1))/q,qty:q/n,price:rev/q,historicalPay:sum(rows,r=>r.qty*(r.historicalPay??(r.payRuleKnown===false?0:r.fixed+r.price*r.rate)))/q,
        materials:sum(rows,r=>r.qty*r.materials)/q,fees:Object.fromEntries(Object.keys(last.fees).map(k=>[k,weightedFee(k)])),
        unknownMaterial:rows.some(r=>r.qty&&r.unknownMaterial)};
    });
    const expenseNames=[...new Set(months.flatMap(b=>b.expenses.map(e=>e.name)))];
    return {...last,shift:null,services,label:'Среднее за '+n+' завершённых мес. (запрошено '+requested+')',
      expenses:expenseNames.map(name=>({name,amount:sum(months,b=>sum(b.expenses.filter(e=>e.name===name),e=>e.amount))/n})),
      outside:{revenue:sum(months,b=>b.outside.revenue)/n,costs:sum(months,b=>b.outside.costs)/n},
      note:'Выручка, расходы и объём усреднены по '+n+' завершённым месяцам. Выплаты и материалы взвешены по визитам. Дробный базовый объём сохраняется до изменения плана.'};
  }
  root.StudioPlanningBase={month,average};
})(globalThis);

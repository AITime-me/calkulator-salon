/* Pure pricing model. Monetary inputs are roubles; rates are fractions. */
const StudioEconomicsV2 = (() => {
  const known = value => Number.isFinite(value) && value >= 0;
  function unit({price, fixed, rate, material, overhead, otherRate}) {
    const complete = [price, fixed, rate, material, overhead, otherRate].every(known);
    if (!complete) return {status:'unknown', profit:null, margin:null};
    const retained = 1 - rate - otherRate;
    const direct = fixed + material;
    const contribution = price * retained - direct;
    const profit = contribution - overhead;
    return {status:'calculated', price, retained, direct, overhead, contribution,
      fullCost:price*(rate+otherRate)+direct+overhead, profit, margin:price ? profit/price : null};
  }

  function target(unitResult, margin, step = 1) {
    if (unitResult.status !== 'calculated' || !known(margin) || !known(step) || !step)
      return {status:'unknown', price:null};
    const denominator = unitResult.retained - margin;
    const cost = unitResult.direct + unitResult.overhead;
    if (denominator < 0 || (denominator === 0 && cost > 0))
      return {status:'unreachable', price:null};
    if (!cost) return {status:'calculated', price:margin ? step : 0};
    const rawSteps = cost / denominator / step;
    const near = Math.round(rawSteps);
    const tolerance = Number.EPSILON * Math.max(1, cost) * 8;
    const price = (near*step*denominator + tolerance >= cost ? near : Math.ceil(rawSteps))*step;
    return {status:'calculated', price};
  }

  function business(lines, common) {
    let revenue = 0, contribution = 0;
    const unresolved = [];
    for (const line of lines) {
      if (line.quantity === 0) continue;
      const item = unit({...line, overhead:0});
      if (item.status !== 'calculated' || !known(line.quantity)) { unresolved.push(line.id); continue; }
      revenue += line.price * line.quantity;
      contribution += item.contribution * line.quantity;
    }
    const complete = !unresolved.length && known(common);
    return {status:complete?'calculated':'partial', revenue, contribution, unresolved,
      profit:complete ? contribution-common : null, load:complete && revenue ? common/revenue : null};
  }
  function materialEstimate(periods) {
    if (!periods.length || periods.some(p=>!known(p.purchases)||!known(p.units))) return null;
    const units=periods.reduce((n,p)=>n+p.units,0);
    return units ? periods.reduce((n,p)=>n+p.purchases,0)/units : null;
  }
  // Allocate integer cents; stable ID breaks ties independently of display order.
  function distribute(amount, participants) {
    if (!known(amount) || participants.some(row=>!known(row.weight)) ||
        new Set(participants.map(row=>row.id)).size !== participants.length)
      return {status:'unknown', allocations:[], residual:amount};
    const total=participants.reduce((n,row)=>n+row.weight,0);
    if (!total) return {status:'unallocated', allocations:[], residual:amount};
    const cents=Math.round(amount*100);
    const rows=participants.map(({id,weight})=>{
      const exact=cents*(weight/total);
      return {id,cents:Math.floor(exact),remainder:exact-Math.floor(exact)};
    }).sort((a,b)=>b.remainder-a.remainder || String(a.id).localeCompare(String(b.id)));
    const remaining=cents-rows.reduce((n,row)=>n+row.cents,0);
    return {status:'calculated',residual:0,allocations:rows.map((row,i)=>({
      id:row.id,amount:(row.cents+(i<remaining?1:0))/100
    }))};
  }

  function recognizeCourse({price,weights,completed,refund=0}) {
    if (!known(price)||!known(refund)||refund>price||!Array.isArray(weights)||
        !weights.length||weights.some(w=>!known(w)||!w)||!Array.isArray(completed)||
        new Set(completed).size!==completed.length||
        completed.some(i=>!Number.isInteger(i)||i<0||i>=weights.length)) return {status:'unknown'};
    const parts=distribute(price,weights.map((weight,id)=>({id,weight})));
    const done=new Set(completed);
    const recognized=parts.allocations.reduce((n,line)=>done.has(line.id)?n+Math.round(line.amount*100):n,0)/100;
    const remaining=Math.round((price-refund-recognized)*100)/100;
    return {status:remaining<0?'requires_review':'calculated',recognized,remaining,refund};
  }

  function offer({price,units,visits,fixedPerUnit,rate,otherRate,materialPerUnit,
      fixedPerVisit,materialPerVisit,overheadPerUnit,overheadPerVisit}) {
    if (![units,visits].every(n=>Number.isInteger(n)&&n>0) ||
        ![price,fixedPerUnit,materialPerUnit,fixedPerVisit,materialPerVisit,overheadPerUnit,overheadPerVisit].every(known) ||
        (overheadPerUnit>0 && overheadPerVisit>0)) return {status:'unknown'};
    return unit({price, rate,otherRate,fixed:fixedPerUnit*units+fixedPerVisit*visits,
      material:materialPerUnit*units+materialPerVisit*visits,
      overhead:overheadPerUnit*units+overheadPerVisit*visits});
  }

  // Compare completed offers only. Money received in advance is not earned revenue.
  function offerDemand(offer,fullPriceContribution,existing,extra,advertising){
    if(offer.status!=='calculated'||!Number.isFinite(fullPriceContribution)||
      ![existing,extra].every(n=>Number.isInteger(n)&&n>=0)||!known(advertising))return null;
    const unchanged=existing*(offer.contribution-fullPriceContribution);
    const beforeAdvertising=unchanged+extra*offer.contribution;
    const deficit=advertising-unchanged;
    return {unchanged,extraContribution:extra*offer.contribution,delta:beforeAdvertising-advertising,
      maxAdvertising:beforeAdvertising>=0?beforeAdvertising:null,
      required: deficit<=0?0:offer.contribution>0?Math.ceil(deficit/offer.contribution-1e-10):null};
  }

  // A replacement consumes already planned visits; only new bundles add visits.
  function packageMonth(line, plan) {
    const {quantity,price,fixed,rate,otherRate,material,overhead}=line;
    const {size,discount,replaced,added,listBasis,advertising=0}=plan;
    if (![quantity,size,replaced,added].every(Number.isSafeInteger) ||
        quantity<0 || size<1 || replaced<0 || added<0 || replaced*size>quantity ||
        !known(discount) || discount>price) return null;
    const regular=unit(line);
    const paid=price-discount;
    const pack=unit({price:paid,fixed:listBasis?fixed+rate*price:fixed,
      rate:listBasis?0:rate,otherRate,material,overhead});
    if (regular.status!=='calculated'||pack.status!=='calculated') return null;
    const perPack={...pack, contribution:pack.contribution*size};
    const effect=offerDemand(perPack,regular.contribution*size,replaced,added,advertising);
    if (!effect) return null;
    const ordinary=quantity-replaced*size;
    const discounted=(replaced+added)*size;
    return {ordinary,discounted,quantity:ordinary+discounted,paid,packagePrice:size*paid,
      savings:size*discount,contribution:pack.contribution,normProfit:size*pack.profit,margin:pack.margin,
      revenue:ordinary*price+discounted*paid,
      payout:ordinary*(fixed+rate*price)+discounted*(fixed+rate*(listBasis?price:paid)),
      effect, newPackContribution:perPack.contribution};
  }

  function termsFor(versions,{serviceId,masterId,agreedAt,versionId}) {
    if (!versionId && !agreedAt) return {status:'unknown'};
    const matches=versions.filter(v=>v.serviceId===serviceId && (!v.masterId||v.masterId===masterId) &&
      (versionId?v.id===versionId:
        Date.parse(v.from)<=Date.parse(agreedAt) && (!v.until || Date.parse(agreedAt)<Date.parse(v.until))));
    const individual=matches.filter(v=>v.masterId===masterId && v.masterId);
    const selected=individual.length?individual:matches;
    return selected.length===1?{status:selected[0].status,terms:{...selected[0]}}:
      {status:selected.length?'conflict':'unknown'};
  }

  function allocationByGroup(amount,groups) {
    if(groups.some(g=>!known(g.revenue)))return {status:'partial',residual:amount,allocations:[]};
    const groupSplit=distribute(amount,groups.map(g=>({id:g.id,weight:g.revenue})));
    let residual=groupSplit.residual;
    const allocations=[];
    for(const part of groupSplit.allocations) {
      const group=groups.find(g=>g.id===part.id);
      const weights=group.mode==='visits'?group.visitWeights:group.revenueWeights;
      if(!Array.isArray(weights)||group.complete!==true){residual+=part.amount;continue;}
      const split=distribute(part.amount,weights);
      residual+=split.residual;
      for(const line of split.allocations)allocations.push({...line,groupId:group.id});
    }
    return {status:residual?'partial':'calculated',allocations,residual};
  }

  function cashBridge({cashRevenue,cashExpenses,journalRevenue,postedPayroll,accruedPayroll,
      revenueAdjustment=0,expenseAdjustment=0}){
    if(![cashRevenue,cashExpenses,journalRevenue,postedPayroll,accruedPayroll,revenueAdjustment,
        expenseAdjustment].every(Number.isFinite))return {status:'unknown'};
    const payrollDelta=accruedPayroll-postedPayroll;
    const journalResult=journalRevenue-cashExpenses-payrollDelta;
    const economicResult=journalResult+revenueAdjustment-expenseAdjustment;
    const bridge={cashLessJournal:cashRevenue-journalRevenue,payrollDelta,
      recognition:-revenueAdjustment,normalization:expenseAdjustment};
    return {cashResult:cashRevenue-cashExpenses,journalResult,economicResult,bridge,
      difference:cashRevenue-cashExpenses-economicResult-Object.values(bridge).reduce((a,b)=>a+b,0)};
  }

  function comparePlans(entries,variants,resolveService,common){
    const before=[],after=[],excluded=[];
    for(const row of entries){
      const serviceId=resolveService(row);
      const key=JSON.stringify([serviceId,row.master??'']);
      const plan=variants[key]??variants[JSON.stringify([serviceId,''])];
      if(!plan||!(row.serviceRevenue>0)||!known(row.masterPayout)||
          plan.units!==1||plan.visits!==1||![plan.fixed,plan.rate,plan.price,plan.other,plan.material].every(known)||
          plan.applyToRegular!==true||!row.regularConfirmed){
        excluded.push(row.id);continue;
      }
      before.push({id:row.id,quantity:1,price:row.serviceRevenue,fixed:row.masterPayout,rate:0,
        otherRate:plan.other/100,material:plan.material});
      const listPay=plan.payBasis==='list';
      if(listPay&&!known(plan.reference)){before.pop();excluded.push(row.id);continue;}
      after.push({id:row.id,quantity:1,price:plan.price,fixed:listPay?plan.fixed+plan.reference*plan.rate/100:plan.fixed,rate:listPay?0:plan.rate/100,
        otherRate:plan.other/100,material:plan.material});
    }
    return {before,after,included:before.length,excluded:excluded.length,unresolved:excluded,common};
  }
  function materialPool({purchases,units,manualUnits=0,manualCost=0,complete=false,opening=null,closing=null}){
    if(![purchases,units,manualUnits,manualCost].every(known)||manualUnits>units)return {status:'unknown',perUnit:null};
    const hasStock=opening!=null||closing!=null;
    if(hasStock&&![opening,closing].every(known))return {status:'unknown',perUnit:null};
    const available=purchases+(hasStock?opening-closing:0)-manualCost;
    const remaining=units-manualUnits;
    if(available<0)return {status:'conflict',remainingCost:available,perUnit:null};
    if(!remaining||(!available&&!hasStock))return {status:'unknown',remainingCost:available,perUnit:null};
    return {status:hasStock&&complete?'confirmed':'estimated',partial:!complete,
      remainingCost:available,perUnit:available/remaining};
  }

  return {unit,target,business,materialEstimate,distribute,recognizeCourse,offer,offerDemand,packageMonth,termsFor,allocationByGroup,cashBridge,comparePlans,materialPool};
})();
if (typeof module !== 'undefined') module.exports = StudioEconomicsV2;

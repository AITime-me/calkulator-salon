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
  return {unit,target,business,materialEstimate};
})();
if (typeof module !== 'undefined') module.exports = StudioEconomicsV2;

const {test}=require('node:test');
const assert=require('node:assert/strict');
const C=require('../analytics/planning-core');
const near=(v,w)=>assert.ok(Number.isFinite(v)&&Math.abs(v-w)<.005,`${v} ≠ ${w}`);
function calculate(changes={},base=C.demo(),extra=0){
  const models=Object.fromEntries(base.services.map(s=>[s.id,{...C.initial(s),...changes[s.id]}]));
  const a=C.aggregate(base,models,extra);
  near(a.R-a.cost,a.profit);
  near(a.rows.reduce((s,r)=>s+r.h,0)+a.unallocated,a.H);
  near(a.rows.reduce((s,r)=>s+r.profit,0)-a.unallocated,a.profit);
  near(a.cost,a.H+a.A+a.D+a.master+a.mat+a.manager+a.tax+a.acq);
  return [a,a.rows[0],base];
}
for(const [q,unit,studio] of [[0,0,-720],[1,-282.73,20],[2,-434.89,760],[3,-480,1500],[4,-436.23,2240],[5,-317.86,2980],[7,99.35,4460],[10,1061.97,6680]]){
  test('RF '+q,()=>{const [a,r,b]=calculate({rf:{regular:q}});near(r.profit,unit);near(a.profit,studio);near(C.unitNormFloor(b,r),3572);near(C.dynamicQty(a,r).qty,7);near(C.plan(b,a,r,5000).globalRegular,8);});
}
test('Реклама и цены',()=>{for(const ad of [0,1000]){const [a,r,b]=calculate({rf:{regular:5,ad}});const p=C.plan(b,a,r,5000);near(p.maxAd,1480);near(p.remainingAd,1480-ad);near(C.dynamicPrice(a,r),ad?5257:3670);near(C.dynamicQty(a,r).qty,ad?10:7);near(p.regular,ad?5:3);}});
test('Нет выручки, подарок и постоянные расходы',()=>{let [a,r]=calculate({rf:{regular:0},velvet:{regular:0},filler:{regular:0}});near(a.profit,-15000);assert.equal(a.k,null);assert.equal(C.dynamicPrice(a,r),null);[a,r]=calculate({rf:{regular:0,ad:1000,directFixed:500}});near(r.profit,-1500);near(a.profit,-2220);[a,r]=calculate({rf:{price:0}});near(r.profit,-300);});
test('Курсы и разные базы процента',()=>{for(const [packs,percentBase,profit] of [[1,'paid',1332],[2,'paid',3384],[2,'list',2664]]){const [a]=calculate({rf:{regular:0,mode:'package',packs,discount:200,percentBase}});near(a.profit,profit);}});
test('Несколько услуг',()=>{const [a]=calculate({rf:{regular:5,ad:1000},velvet:{regular:7},filler:{regular:3,price:8000}});near(a.profit,-6080);near(a.rows[2].c,-260);});
test('Повышение и обратный план',()=>{const [a,r,b]=calculate({rf:{price:3300,regular:2,growth:500}},C.riseBase());const p=C.plan(b,a,r,5000);near(p.delta,31.85);near(p.regular,3);near(r.cp*3,2222.29);near(C.packageGoalPrice(r,p.req),8628);});
test('Группа, средняя база, нет норматива',()=>{const b=C.demo();b.services.forEach(s=>Object.assign(s,{group:'g',groupMode:'visits'}));const [a]=calculate({},b);near(a.rows[0].hUnit,a.rows[2].hUnit);b.services.forEach(s=>s.price=0);assert.equal(calculate({},b)[1].norm,null);const avg=C.averageBase(6);near(C.aggregate(avg).profit,C.history().reduce((s,m)=>s+C.aggregate(m).profit,0)/6);});
test('Смены меняют процент и оплату, но не норматив',()=>{
  const b=C.demo();b.shift={count:5,days:30,rate:.02,cost:100};
  const base=C.aggregate(b),next=C.aggregate(b,{},0,6);
  near(next.manager-base.manager,1000);near(next.H-base.H,100);near(next.profit-base.profit,-1100);near(next.rows[0].norm,base.rows[0].norm);
});
test('Один групповой визит на две строки не получает двойную нагрузку',()=>{
  const b=C.demo();b.services.forEach((s,i)=>Object.assign(s,{group:'g',groupMode:'visits',qty:1,visitWeight:i===2?1:.5}));
  const [a,r]=calculate({},b);near(r.h,3750);near(a.rows[2].h,7500);near(C.trial(C.context(a,r),r,1,0).h,3750);
});
require('../analytics/planning-base');
test('Средняя база: оплаченная история отдельно от правила для новой цены',()=>{
  const months=[4,1].map(q=>{
    const b=C.demo(),s={...b.services[0],price:1800,qty:q,historicalPay:1080,fees:b.fees};
    return {...b,services:[s],outside:{costs:0,revenue:0}};
  });
  for(const differing of [false,true]){
    if(differing){months[0].services[0].rate=0;months[0].services[0].fixed=900;months[0].services[0].historicalPay=900;}
    const b=StudioPlanningBase.average(months,2),s=b.services[0];
    near(C.aggregate(b).profit,months.reduce((n,m)=>n+C.aggregate(m).profit,0)/2);
    const a=C.aggregate(b,{rf:{...C.initial(s),price:2200,ad:1000}}),r=a.rows[0];
    near(r.master/r.qty,1320);near(r.c,516);if(!differing)near(C.plan(b,a,r,0).regular,4);
  }
});

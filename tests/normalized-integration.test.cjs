const test=require('node:test');
const assert=require('node:assert/strict');
const D=require('../analytics/decomposition');
const date='2026-11-05';
const entry={date,id:'e',serviceRevenue:2200,masterPayout:900,procedure:'Массаж',master:'Мастер'};
const operation={date,id:'internet',type:'expense',category:'Интернет и связь',amount:300};
const source={services:[{id:'s',name:'Массаж',price:2200}],visits:[]};
const payroll={cashServiceRevenue:2200,mastersTotal:900,total:900,cosmeticsTotal:0,managerPercentPay:0,managerShiftPay:0,cleaningTotal:0,managerDaysInMonth:30,managerShifts:0,managerRevenuePercent:0,managerShiftRate:0};
function analyze(settings={},operations=[operation],entries=[entry]){
 const input={operations,entries,directory:[],aliases:{},payroll:()=>payroll};
 return D.analyze({data:()=>input,summary:()=>({totalIncome:2200,totalWithRent:1200,netProfit:1000,fot:900}),lastDay:()=>'2026-11-30'},'2026-11',source,settings,'normalized');
}
test('internet expense flows through fixed unit burden, price and monthly business; cash stays unchanged',()=>{
 for(const [settings,expected] of [[{},300],[{terms:{internet:3}},100],[{expenseClasses:{internet:'oneOff'}},0]]){
  const period=analyze({...settings,costs:{s:{materials:0}}}),row=period.view()[0];assert.equal(row.overhead,expected);
  assert.equal(row.minPrice,900+expected);assert.equal(period.summary.netProfit,1000);
  for(const count of [1,10]){
   const r=D.scenario(period,[{base:row,values:{price:2200,count,materials:0,payMode:'observed'}}]);
   assert.equal(r.details[0].effectiveFixed,expected);assert.equal(r.profitDelta,(count-1)*1300);
  }
 }
});
test('confirmed recognition, historical material window, frozen month do not mutate input',()=>{
 const ops=[operation,{id:'materials',type:'expense',category:'Материалы',date:'2026-10-02',amount:150}];
 const old={...entry,id:'older',date:'2026-10-05'};
 const before=JSON.stringify(ops),settings={recognizedLines:{e:{amount:2000}},materialMembership:{'["Мастер","Массаж"]':'Массаж'},materialAssignments:{materials:'Массаж'}};
 const p=analyze(settings,ops,[old,entry]); assert.equal(p.view()[0].materials,75);assert.equal(p.view()[0].revenue,2000);
 const frozen={locked:true,calculationInput:JSON.parse(JSON.stringify(p.calculationInput()))};
 const after=analyze({monthReviews:{'2026-11':[frozen]},terms:{internet:3}},[],[]);
 assert.equal(after.view()[0].profit,p.view()[0].profit);assert.equal(JSON.stringify(ops),before);
});
test('visit equivalents inside the economic group do not multiply fixed expenses',()=>{
 const entries=[{...entry,serviceRevenue:100,visitId:'a'}, {...entry,id:'b',serviceRevenue:200,visitId:'a'},
 {...entry,id:'c',serviceRevenue:600,visitId:'b',procedure:'Другая'}];
 const p=analyze({economicGroups:{s:{id:'one',mode:'visits'},'unmatched:другая':{id:'one',mode:'visits'}}},[operation],entries);
 const rows=p.view().filter(r=>r.observed);
 assert.equal(rows.length,2);
 assert.equal(rows.find(r=>r.id==='s').overhead,150);
 assert.equal(rows.reduce((sum,r)=>sum+r.overhead,0),300);
});
test('missing purchases do not imply zero; trial material cost permits pricing without rewriting history',()=>{
 const period=analyze(), base=period.view()[0];
 assert.equal(base.materials,null);assert.equal(base.minPrice,null);assert.equal(base.profit,null);
 const forecast=D.scenario(period,[{base,values:{count:2,price:2200,materials:75,payMode:'observed'}}]);
 assert.equal(forecast.details[0].materialCost,150);assert.equal(forecast.details[0].profit,2150);
 assert.equal(base.materials,null);
});
test('discount on existing visits differs from new demand; fixed overhead is not an incremental saving',()=>{
 const E=require('../analytics/economics-v2');
 const packageModel=E.unit({price:900,fixed:400,material:100,overhead:300,rate:0,otherRate:0});
 const result=E.offerDemand(packageModel,500,8,3,100);
 assert.deepEqual(result,{unchanged:-800,extraContribution:1200,delta:300,maxAdvertising:400,required:3});
 assert.equal(E.offerDemand({...packageModel,contribution:-1},500,8,3,0).required,null);
});

test('RF advertising ceiling does not count selected advertising twice or depend on selection size',()=>{
 const p=analyze();
 Object.assign(p,{fullModelProfit:1500,revenue:50000,normalizedMaterials:1500});
 Object.assign(p.load,{plan:15000,revenue:50000});p.load.totals.percentage=1000;
 Object.assign(p.payroll,{mastersTotal:26000,managerPercentPay:5000});
 const rf={base:{id:'rf',revenue:9000,payout:5400,materials:300,overhead:2700,observed:3,profit:-480},
   values:{price:3000,count:5,materials:100,payMode:'percent',rate:60,advertising:1000}};
 const velvet={base:{id:'v',revenue:15000,payout:6000,materials:1200,overhead:4500,observed:6,profit:1500},
   values:{price:2500,count:6,materials:200,payMode:'fixed',fixed:1000}};
 for(const rows of [[rf],[rf,velvet]]){
   const r=D.scenario(p,rows);
   assert.equal(r.contributionGain,1480);assert.equal(r.profitDelta,480);
   assert.equal(r.maxAd,1480);assert.equal(r.remainingAd,480);
   const costs=D.scenario(p,rows,{extra:200,ad:100});
   assert.equal(costs.expenses['Реклама услуг'],1000);assert.equal(costs.expenses['Общая реклама'],100);
   assert.equal(costs.expenses['Дополнительные постоянные расходы'],200);
   assert.equal(costs.forecastLoad,15200/56000);
   assert.equal(Object.values(costs.expenses).reduce((a,b)=>a+b,0),costs.revenue-costs.profit);
 }
});

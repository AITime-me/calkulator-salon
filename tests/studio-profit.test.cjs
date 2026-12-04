const test=require('node:test');
const assert=require('node:assert/strict');
const p=require('../analytics/profit');

const row={id:'x',name:'Услуга X',revenue:100,payrollTotal:30,financeCount:1,completeRevenue:true,
  completePayroll:true,matchedDurations:0,matchedMinutesSum:0,standardMinutes:60,unpriced:0};
const rule={procedureName:'Услуга X',basePrice:100,profitMode:'percent',profitPercent:50,priceSource:'Прайс'};
const no=()=>null;

test('combined rule already includes the master, and fixed rule uses the stored historical ratio',()=>{
  assert.equal(p.estimateDirect(row,[rule],no).grossBase,50);
  assert.equal(p.estimateDirect(row,[rule],no).estimatedMaterials,20);
  assert.equal(p.estimateDirect(row,[rule],no).minutes,60);
  assert.equal(p.estimateDirect({...row,matchedDurations:1,matchedMinutesSum:48},[rule],no).minutes,48);
  const fixed={...rule,profitMode:'fixed',fixedProfit:33,basePrice:120};
  assert.equal(p.estimateDirect({...row,revenue:240},[fixed],no).grossBase,66);
});
test('explicit direct cost wins; mismatched estimates and lost prices stay unknown',()=>{
  assert.equal(p.estimateDirect({...row,materials:5,other:3},[rule],no).directBase,38);
  assert.equal(p.estimateDirect({...row,payrollTotal:60},[rule],no).grossBase,null);
  assert.equal(p.estimateDirect({...row,completeRevenue:false},[rule],no).directBase,null);
  assert.equal(p.estimateDirect(row,[{...rule,priceSource:'Требует ручной настройки'}],no).grossBase,null);
});
test('materials purchase is not consumed twice; payroll and manager are not allocated twice',()=>{
  const period={full:true,known:true,fot:45,manager:5,revenue:100,categories:new Map([
    ['Материалы',42],['Комиссия по эквайрингу',4],['Налог',3],['Аренда',8]
  ])};
  const result=p.allocation([row],period,[rule],no);
  assert.equal(result.factualMasters,30);
  assert.equal(result.paidMaterials,42);
  assert.equal(result.manager,5);
  assert.equal(result.timePool,18);
  assert.equal(result.rows[0].direct,59);
  assert.equal(result.rows[0].margin,41);
  assert.equal(result.rows[0].distribution,21);
  assert.equal(result.rows[0].net,20);
});
test('allocation falls back for entire population, and keeps uncovered rows visible',()=>{
  const result=p.allocation([row,{...row,id:'y',name:'Услуга Y',standardMinutes:null}],
    {full:true,known:true,fot:60,manager:0,revenue:200,categories:new Map([['Аренда',20]])},[rule],no);
  assert.equal(result.usesTime,false);
  assert.equal(result.rows[0].distribution,10);
  assert.equal(result.rows[1].distribution,10);
  assert.equal(result.rows[1].net,null);
  assert.equal(result.overheadNotInNet,10);
  assert.equal(result.coveredRevenue,100);
});
test('monthly payroll is not allocated to a partial calendar cut',()=>{
  const months=['2026-11'], operations=[{date:'2026-11-02',type:'income',amount:90}];
  const period=p.sumPeriod({months,operations,from:'2026-11-01',to:'2026-11-03',
    summary:()=>({totalIncome:100,totalWithRent:50,fot:50}),payroll:()=>({mastersTotal:30,managerPercentPay:4}),
    today:'2026-12-04',lastDay:()=> '2026-11-30',fotLabel:'ФОТ'});
  assert.equal(period.full,false);
  assert.equal(period.profit,90);
  assert.equal(p.allocation([row],period,[rule],no).rows[0].net,null);
});
test('quarterly spreading preserves the paid operations; unconfirmed license terms are not guessed',()=>{
  const operations=[{id:'a',type:'expense',description:'MaoBot',date:'2026-10-02',amount:7500},
    {id:'b',type:'expense',description:'amoCRM',date:'2026-11-02',amount:9000}];
  const baseline=JSON.stringify(operations);
  const nov=p.periodicExpenses(operations,'2026-11');
  assert.equal(nov.attributable,2500);
  assert.equal(nov.paid,0);
  assert.equal(nov.termCandidates[0].id,'b');
  assert.equal(p.periodicExpenses(operations,'2026-11',{b:3}).attributable,5500);
  assert.equal(p.periodicExpenses(operations,'2027-01').attributable,0);
  assert.equal(JSON.stringify(operations),baseline);
});

test('unique damaged name can be linked, but conflict and ambiguity are not guessed',()=>{
  const core=require('../analytics/core');
  const subject={id:'x',name:'Реконструкция ресниц Velvet / Вельвет ресниц'};
  const find=core.serviceIndex([subject],[]).resolve;
  const damaged='Реконструкц��я ресниц Velvet / Вельвет ресниц';
  assert.equal(find(damaged).service.id,'x');
  const other={id:'y',name:'Реконструкцабя ресниц Velvet / Вельвет ресниц'};
  assert.equal(core.serviceIndex([subject,other],[]).resolve(damaged).issue,'ambiguous');
  const entry={...rule,procedureName:subject.name};
  const equivalent={...entry,procedureName:damaged,basePrice:123};
  const unit={...row,name:subject.name};
  assert.equal(p.estimateDirect(unit,[entry,equivalent],find).grossBase,50);
  assert.equal(p.estimateDirect(unit,[entry,{...equivalent,profitPercent:45}],find).grossBase,null);
});

const { test }=require('node:test');
const assert=require('node:assert/strict');
const a=require('../analytics/core');
const catalog=[{id:'a',name:'Массаж',price:1000,category:'Лицо',minutes:60,active:true}];
const index=a.serviceIndex(catalog,[]);
const visit={id:'v1',date:'2026-11-01',serviceId:'a',master:'А',minutes:50};
const entry={id:'e1',date:'2026-11-01',procedure:'Массаж',master:'А',serviceRevenue:900,masterPayout:300};
function calculate(entries,visits,costs){
  return a.unitRows({entries,visits,index,from:'2026-11-01',to:'2026-11-30',costs})[0];
}
test('duplicate records and pre-paid visits never inflate recognised revenue',()=>{
  const result=calculate([entry,entry,{...entry,id:'e2',serviceRevenue:0}],[visit,visit]);
  assert.equal(result.count,1);
  assert.equal(result.financeCount,2);
  assert.equal(result.revenue,900);
  assert.equal(result.payrollTotal,600);
  assert.equal(result.unpriced,1);
  assert.equal(result.margin,null);
});
test('unknown materials are not zero and duration is independent of margin',()=>{
  assert.equal(calculate([entry],[visit],{a:{other:0}}).margin,null);
  const result=calculate([entry],[{...visit,minutes:null}],{a:{materials:50,other:0}});
  assert.equal(result.margin,550);
  assert.equal(result.hourly,null);
  assert.equal(calculate([entry],[visit],{a:{materials:50,other:0}}).hourly,660);
});
test('current expenses respect management payroll and preserve category sum',()=>{
  const ops=[{date:'2026-11-01',amount:50,type:'expense',category:'ФОТ'},
    {date:'2026-11-01',amount:20,type:'expense',category:'Материалы'}];
  const current=a.expenseMonth(ops,{fot:75,fotSource:'preliminary',totalIncome:200,totalWithRent:95},'2026-11','ФОТ');
  assert.equal(a.sum([...current.categories.values()].map(row=>row.amount)),95);
  assert.equal(current.categories.get('ФОТ').rows[0].amount,50);
  assert.equal(current.categories.get('ФОТ').calculated,true);
  assert.equal(a.expenseMonth(ops,{},'2026-11','ФОТ',3).amount,20);
});
test('material cost is per procedure; qualified rates, reverse and break-even',()=>{
  const terms={rate:.3,materials:100,other:10,fixedPay:20,minutes:60};
  const baseline=a.scenario({...terms,price:1000,quantity:10});
  const changed=a.scenario({...terms,price:1200,quantity:8});
  assert.equal(baseline.costs,4300);
  assert.equal(changed.costs,3920);
  assert.equal(a.breakEvenQuantity(baseline.margin,changed.unit),9);
  assert.equal(a.targetPrice({...terms,target:.55,mode:'percent'}),866.67);
  assert.equal(a.targetPrice({...terms,target:.8,mode:'percent'}),null);
});
test('preview reports unmatched, repeated and negative rows without touching stored data',()=>{
  const prev={a:{materials:100,other:5,quality:'оценка'}};
  const rows=a.parseCSV('Услуга;Материалы;Другие прямые;Статус\r\n"Массаж";75,50;;факт\nМассаж;1;2;факт\nНовая;0;0;факт');
  const preview=a.previewImport(rows,index,prev);
  assert.deepEqual(preview[0].value,{materials:75.5,other:5,price:null,minutes:null,quality:'оценка'});
  assert.ok(preview[1].error);assert.ok(preview[2].error);
  assert.equal(prev.a.materials,100);
  assert.ok(a.previewImport([a.importHeader,['a','-1','','факт']],index,prev)[0].error);
});
test('expense comp keeps no-data comparisons blank and separates limits from movements',()=>{
  const blank={known:false,categories:new Map()};
  const m={known:true,amount:100,revenue:400,categories:new Map([['Материалы',{amount:100,rows:[]}]])};
  const row=a.expenseComparison(m,blank,[],{Материалы:{type:'percent',value:20}})[0];
  assert.equal(row.prev,null);assert.equal(row.percent,null);assert.equal(row.limit,80);
  assert.deepEqual(row.signals,['Выше лимита']);
});

const test=require('node:test');
const assert=require('node:assert/strict');
const {unit,target,business,materialEstimate}=require('../analytics/economics-v2');
const line={id:'a',price:100,fixed:10,rate:.2,material:5,overhead:25,otherRate:.1,quantity:2};
test('fixed baseline and target use final price as denominator',()=>{
 const u=unit(line); assert.ok(Math.abs(u.profit-30)<1e-10);
 assert.equal(target(u,.1,10).price,70); assert.equal(target(u,.9).status,'unreachable');
 assert.equal(unit({...line,material:null}).profit,null);
});
test('volume changes contribution but not common costs',()=>{
 assert.equal(Math.round(business([line],50).profit),60);
 assert.equal(business([{...line,quantity:0}],50).profit,-50);
 assert.equal(business([{...line,material:null}],50).profit,null);
});
test('pooled materials are ratio of sums, not mean monthly prices',()=>{
 assert.equal(materialEstimate([{purchases:300,units:2},{purchases:0,units:4}]),50);
 assert.equal(materialEstimate([{purchases:300,units:0}]),null);
});
const {distribute,recognizeCourse,offer}=require('../analytics/economics-v2');
test('one cent stays assigned to stable ID; zero revenue leaves common costs uncovered',()=>{
 const rows=[{id:'z',weight:1},{id:'a',weight:1}];
 assert.deepEqual(distribute(.01,rows),distribute(.01,rows.reverse()));
 assert.equal(distribute(.01,rows).allocations[0].id,'a');
 assert.equal(distribute(50,[]).residual,50);
});
test('cash is not recognized twice when a course crosses a month boundary',()=>{
 const course={price:220,weights:Array(10).fill(1),completed:[0,1,2,3]};
 assert.equal(recognizeCourse(course).recognized,88);
 assert.equal(recognizeCourse(course).remaining,132);
 assert.equal(recognizeCourse({...course,completed:[1,1]}).status,'unknown');
});
test('bundle has two units but one visit; no double overhead',()=>{
 const params={price:250,units:2,visits:1,fixedPerUnit:5,rate:.2,otherRate:0,
 materialPerUnit:10,fixedPerVisit:10,materialPerVisit:0,overheadPerUnit:0,overheadPerVisit:50};
 assert.equal(offer(params).profit,110);
 assert.equal(offer({...params,overheadPerUnit:2}).status,'unknown');
});
test('coverage starts after payment and accounts for project share once to the cent',()=>{
 const {periodicExpenses}=require('../analytics/profit');
 const op={type:'expense',id:'p',date:'2026-10-21',amount:100};
 const run=m=>periodicExpenses([op],m,{p:3},{p:{start:'2026-11',share:.5}});
 assert.equal(run('2026-10').paid,100);
 assert.equal(run('2026-10').attributable,0);
 assert.deepEqual(['2026-11','2026-12','2027-01'].map(m=>run(m).attributable),[16.67,16.67,16.66]);
});
test('the price agreement, not the future visit date, sets the rule',()=>{
 const {termsFor}=require('../analytics/economics-v2');
 const v=[{id:'old',serviceId:'x',fixed:15,from:'2020-01-01T00:00:00Z',until:'2026-12-09T09:00:00Z',status:'confirmed'},
 {id:'new',serviceId:'x',fixed:20,from:'2026-12-09T09:00:00Z',status:'confirmed'}];
 assert.equal(termsFor(v,{serviceId:'x',agreedAt:'2026-12-09T08:59:59Z'}).terms.fixed,15);
 assert.equal(termsFor(v,{serviceId:'x',agreedAt:'2026-12-09T09:00:00Z'}).terms.fixed,20);
 assert.equal(termsFor(v,{serviceId:'x'}).status,'unknown');
});
test('uncovered group remains residual, not assigned to filtered services',()=>{
 const {allocationByGroup}=require('../analytics/economics-v2');
 const result=allocationByGroup(100,[{id:'a',revenue:50,complete:true,mode:'visits',visitWeights:[{id:'bundle',weight:1}]},
 {id:'b',revenue:50,complete:false}]);
 assert.equal(result.residual,50);assert.equal(result.allocations[0].amount,50);
});
test('signed bridge reverses recognition and periodization without hidden calibration',()=>{
 const {cashBridge}=require('../analytics/economics-v2');
 const result=cashBridge({cashRevenue:99,cashExpenses:60,journalRevenue:100,accruedPayroll:35,postedPayroll:30,revenueAdjustment:10,expenseAdjustment:-2});
 assert.equal(result.economicResult,47);
 assert.equal(result.cashResult,39);
 assert.equal(result.difference,0);
});
test('catalog price simulations require agreement on regular sales and keep prepaid rows excluded',()=>{
 const {comparePlans}=require('../analytics/economics-v2');
 const rows=[{id:'regular',regularConfirmed:true,serviceRevenue:100,masterPayout:25},{id:'unknown',serviceRevenue:100,masterPayout:25}];
 const plans={'["x",""]':{price:120,units:1,visits:1,fixed:25,rate:0,other:10,material:5,applyToRegular:true}};
 const r=comparePlans(rows,plans,()=> 'x',30);
 assert.equal(r.included,1);assert.deepEqual(r.unresolved,['unknown']);
 assert.equal(Math.round(business(r.after,30).profit-business(r.before,30).profit),18);
});
test('manual portion is not double-counted and negative remainder is a conflict',()=>{
 const {materialPool}=require('../analytics/economics-v2');
 assert.equal(materialPool({purchases:100,units:10,manualUnits:2,manualCost:20}).perUnit,10);
 assert.equal(materialPool({purchases:0,units:3}).perUnit,null);
 assert.equal(materialPool({purchases:20,units:10,manualUnits:2,manualCost:30}).status,'conflict');
 assert.equal(materialPool({purchases:0,opening:10,closing:10,units:2,complete:true}).perUnit,0);
});

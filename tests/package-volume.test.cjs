const {test}=require('node:test');
const assert=require('node:assert/strict');
const model=require('../analytics/economics-v2');
const rf={quantity:3,price:3000,fixed:0,rate:.6,otherRate:.12,material:100,overhead:900};
const velvet={quantity:6,price:2500,fixed:1000,rate:0,otherRate:.12,material:200,overhead:750};
const filler={quantity:2,price:13000,fixed:7300,rate:0,otherRate:.12,material:0,overhead:3900};
const near=(actual,expected)=>assert.ok(Math.abs(actual-expected)<1e-7,actual+' != '+expected);
test('Reference month, volume, price floors and multiple changes',()=>{
  near(model.business([rf,velvet,filler],15000).profit,1500);
  const item=model.unit(rf);
  [ -2700,-1960,-1220,-480,260,1000 ].forEach((profit,n)=>near(n*item.contribution-2700,profit));
  assert.equal(model.target(item,0).price,3572);
  assert.equal(model.target(model.unit({...rf,overhead:2700/5}),0).price,2286);
  near(model.unit(velvet).profit*6,1500);
  near(model.unit(filler).contribution,4140);
  near(model.unit({...filler,price:8000}).contribution,-260);
  near(model.business([{...rf,quantity:5},velvet,{...filler,price:8000}],16000).profit,-6820);
  near(model.business([],15000).profit,-15000);
});
test('Replacement and new demand, both payout bases',()=>{
  for(const [listBasis,contribution,profit,payout] of [[false,684,1404,10080],[true,564,684,10800]]){
    const p=model.packageMonth(rf,{size:3,replaced:1,added:1,discount:200,listBasis});
    near(p.contribution,contribution);near(p.payout,payout);
    assert.equal(p.ordinary,0);assert.equal(p.discounted,6);assert.equal(p.revenue,16800);
    near(p.revenue-p.payout-p.quantity*100-.12*p.revenue-2700,profit);
    if(!listBasis){near(p.effect.delta,1884);near(p.effect.extraContribution,2052);near(p.effect.unchanged,-168);}
  }
  assert.equal(model.packageMonth(rf,{size:3,replaced:2,added:0,discount:200}),null);
});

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

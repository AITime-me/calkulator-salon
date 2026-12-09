
/* Pure economic model. Monetary values are not rounded until display / price floors. */
(function(root){'use strict';
const EPS=1e-8, sum=(a,f)=>a.reduce((z,x)=>z+f(x),0), div=(x,y)=>y>EPS?x/y:null;
const ceil=v=>Math.max(0,Math.ceil(v-EPS));
const demo=()=>({label:'Ноябрь · учебный пример',expenses:[{name:'Смены менеджера',amount:6000},{name:'Уборка',amount:4000},{name:'Коммунальные услуги',amount:2400},{name:'Сервисы и лицензии',amount:1800},{name:'Интернет и связь',amount:800}],fees:{manager:.10,tax:.012,acquiring:.008},services:[{id:'rf',name:'RF-лифтинг',category:'Аппаратная косметология',master:'Ксения',price:3000,qty:3,fixed:0,rate:.60,materials:100,directFixed:0},{id:'velvet',name:'Velvet ресниц',category:'Брови и ресницы',master:'Ирина',price:2500,qty:6,fixed:1000,rate:0,materials:200,directFixed:0},{id:'filler',name:'Филлеры, Корея',category:'Инъекционная косметология',master:'Елена',price:13000,qty:2,fixed:7300,rate:0,materials:0,directFixed:0}]});
function history(){const counts=[[7,10,5],[6,9,6],[5,8,4],[5,8,3],[4,7,4],[3,6,2]],factors=[1.06,1.02,1.04,.98,1.02,1];return counts.map((q,i)=>{const b=demo();b.label=['Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь'][i]+' · учебный';b.expenses=b.expenses.map(e=>({...e,amount:e.amount*factors[i]}));b.services=b.services.map((s,j)=>({...s,qty:q[j]}));return b})}
function averageBase(n){const all=history().slice(-n),b=demo();b.label=`Среднее за ${n} мес. · учебное`;b.expenses=b.expenses.map((e,i)=>({...e,amount:sum(all,m=>m.expenses[i].amount)/n}));b.services=b.services.map((s,i)=>({...s,qty:sum(all,m=>m.services[i].qty)/n}));return b}
function riseBase(){const b=demo();b.label='Пример повышения цены RF · учебный';b.services[0].price=1800;b.services[0].qty=4;b.fees.tax=4250/374100;b.fees.acquiring=3137/374100;return b}
function initial(s){return {price:s.price,regular:s.qty,mode:'regular',size:3,packs:0,discount:300,tiers:{2:150,3:300,5:400,10:500},fixed:s.fixed,rate:s.rate,payMode:s.fixed&&s.rate?'mixed':s.rate?'percent':'fixed',materials:s.materials,directFixed:s.directFixed||0,ad:0,percentBase:'paid',growth:0,target:5,targetRub:100,targetMode:'percent'}}
function totalsBase(b){const R=(b.outside?.revenue??0)+sum(b.services,s=>s.price*s.qty),H=sum(b.expenses,e=>e.amount);return{R,H,k:div(H,R),fee:sum(Object.values(b.fees),x=>x)}}
function pay(x){return {w:x.payMode==='percent'?0:x.fixed,r:x.payMode==='fixed'?0:x.rate}}
function costs(s,x,b){const {w,r}=pay(x),f=Object.values(s.fees??b.fees).reduce((a,v)=>a+v,0),p=x.price,d=Math.min(p,Math.max(0,x.discount)),pp=p-d,active=x.mode==='package',size=Math.max(1,Math.round(x.size)),packs=active?x.packs:0,n=x.regular,visits=size*packs,qty=n+visits,R=p*n+pp*visits;
 const c=p*(1-r-f)-w-x.materials,cp=pp*(1-f)-r*(x.percentBase==='list'?p:pp)-w-x.materials;
 // Preserve paid history only at its observed price, volume and payout conditions.
 const historical=s.historicalPay!=null&&n===s.qty&&p===s.price&&!visits&&w===s.fixed&&r===s.rate;
 const master=historical?s.historicalPay*qty:w*qty+r*(p*n+(x.percentBase==='list'?p:pp)*visits),mat=x.materials*qty,manager=R*(s.fees??b.fees).manager,tax=R*(s.fees??b.fees).tax,acq=R*(s.fees??b.fees).acquiring,C=R-master-mat-manager-tax-acq,A=x.ad,D=x.directFixed;
 return {s,x,w,r,f,p,d,pp,size,packs,n,visits,qty,R,c,cp,master,mat,manager,tax,acq,C,A,D,net:C-A-D};}
function groupKey(s){return s.group&&s.groupMode==='visits'?s.group:null}
const units=(s,q)=>q*(s.visitWeight??1);
function allocation(rows,H,otherR=0){const R=otherR+sum(rows,r=>r.R),groups=new Map();for(const r of rows){const g=groupKey(r.s);if(g){const t=groups.get(g)||{R:0,q:0};t.R+=r.R;t.q+=units(r.s,r.qty);groups.set(g,t)}}
 const result=rows.map(r=>{const t=groups.get(groupKey(r.s));return R>EPS?(t&&t.q>EPS?H*t.R/R*units(r.s,r.qty)/t.q:H*r.R/R):0});return{R,k:div(H,R),amounts:result,unallocated:R>EPS?0:H}}
function normative(b,s){const B=totalsBase(b);if(B.k===null)return{h:null,note:'Нет базовой выручки'};const g=groupKey(s),members=g?b.services.filter(t=>groupKey(t)===g):[];const q=sum(members,t=>units(t,t.qty)),R=sum(members,t=>t.price*t.qty);let h=g&&q>0?B.k*R/q*(s.visitWeight??1):B.k*s.price;return {h,note:g&&q>0?'Средняя нагрузка посещения группы':'Базовый чек × коэффициент',groupFallback:!!g&&!q};}
function aggregate(b,models={},extra=0,shifts=null){
 const shiftChange=b.shift&&shifts!=null?shifts-b.shift.count:0;
 const shiftCost=shiftChange*(b.shift?.cost??0);
 const H=totalsBase(b).H+extra+shiftCost,rows=b.services.map(s=>{
   const x=models[s.id]||initial(s);
   if(!shiftChange)return costs(s,x,b);
   const fees={...(s.fees??b.fees)};fees.manager+=shiftChange*b.shift.rate;
   const row=costs({...s,fees},x,b);row.s=s;return row;
 }),al=allocation(rows,H,b.outside?.revenue),orig=b.services.map(s=>({s,R:s.price*s.qty,qty:s.qty})),norms=allocation(orig,H-extra-shiftCost,b.outside?.revenue);rows.forEach((r,i)=>{r.h=al.amounts[i];r.profit=r.net-r.h;r.margin=div(r.profit,r.R);r.unit=div(r.profit,r.qty);r.costUnit=div(r.R-r.profit,r.qty);r.hUnit=div(r.h,r.qty);r.hour=r.s.minutes>0&&r.qty>0?r.profit*60/(r.qty*r.s.minutes):null;r.norm=norms.k==null?null:r.s.qty>EPS?norms.amounts[i]/r.s.qty:normative(b,r.s).h;r.baseContribution=costs(r.s,initial(r.s),b).C});const R=al.R,C=sum(rows,r=>r.C),A=sum(rows,r=>r.A),D=sum(rows,r=>r.D),externalNet=(b.outside?.revenue??0)-(b.outside?.costs??0),profit=C+externalNet-H-A-D;return{shiftCost,externalNet,outside:b.outside,rows,R,H,C,A,D,profit,cost:R-profit,k:al.k,unallocated:al.unallocated,margin:div(profit,R),qty:sum(rows,r=>r.qty),master:sum(rows,r=>r.master),mat:sum(rows,r=>r.mat),manager:sum(rows,r=>r.manager),tax:sum(rows,r=>r.tax),acq:sum(rows,r=>r.acq)}}
function minQty(c,required){if(required<=EPS)return 0;return c>EPS?ceil(required/c):null}
function requiredGrowth(b,r){const base=costs(r.s,initial(r.s),b);return base.net+r.x.growth+r.A+r.D}
function plan(b,a,r,goal){const req=requiredGrowth(b,r),base=costs(r.s,initial(r.s),b);const otherNet=(a.externalNet??0)+sum(a.rows.filter(t=>t.s.id!==r.s.id),t=>t.net),reqGlobal=goal+a.H-otherNet+r.A+r.D,packC=r.size*r.cp;
 return{req,reqGlobal,regular:minQty(r.c,req),packs:minQty(packC,req),mixedPacks:minQty(packC,req-r.n*r.c),globalRegular:minQty(r.c,reqGlobal),globalPacks:minQty(packC,reqGlobal),globalMixedPacks:minQty(packC,reqGlobal-r.n*r.c),delta:r.net-base.net,baseNet:base.net,maxAd:r.C-r.D-base.net,remainingAd:r.C-r.D-base.net-r.A,allowedLoss:base.qty>0&&r.c>EPS&&req>0?Math.max(0,base.qty-minQty(r.c,req)):null};}
function floorPrice(a,b){return a>EPS?ceil(Math.max(0,b)/a):null}
function unitNormFloor(b,r,t=0,pack=false,targetRub=0){const norm=r.norm;if(norm==null)return null;const direct=r.D>EPS?(r.s.qty>EPS?r.D/r.s.qty:null):0;if(direct==null)return null;const list=pack&&r.x.percentBase==='list';return floorPrice(1-r.f-(list?0:r.r)-t,r.w+r.x.materials+norm+direct+(list?r.r*r.p:0)+targetRub)}
// Other services are held fixed. This is the only allocation used by volume/price trials.
function context(a,r){const others=a.rows.filter(t=>t.s.id!==r.s.id),g=groupKey(r.s),members=g?others.filter(t=>groupKey(t.s)===g):[];return{H:a.H,otherR:(a.outside?.revenue??0)+sum(others,t=>t.R),otherNet:(a.externalNet??0)+sum(others,t=>t.net),groupR:sum(members,t=>t.R),groupQ:sum(members,t=>units(t.s,t.qty)),group:!!g}}
function trial(ctx,r,n,packs,p=r.p,pp=r.pp){const q=n+packs*r.size,R=n*p+packs*r.size*pp;let C=n*(p*(1-r.r-r.f)-r.w-r.x.materials)+packs*r.size*(pp*(1-r.f)-r.r*(r.x.percentBase==='list'?p:pp)-r.w-r.x.materials);if(!packs&&n===r.s.qty&&p===r.s.price&&r.s.historicalPay!=null&&r.w===r.s.fixed&&r.r===r.s.rate)C+=n*(r.w+r.r*p-r.s.historicalPay);const allR=ctx.otherR+R;const uq=units(r.s,q);const h=allR>EPS?(ctx.group?(ctx.groupQ+uq>0?ctx.H*(ctx.groupR+R)/allR*uq/(ctx.groupQ+uq):0):ctx.H*R/allR):0;const net=C-r.A-r.D;return{q,R,C,h,profit:net-h,total:ctx.otherNet+net-ctx.H,k:div(ctx.H,allR)}}
function dynamicQty(a,r,t=0,cap=10000){const ctx=context(a,r),pack=r.x.mode==='package',unit=pack?r.cp*r.size:r.c;const test=q=>{const z=trial(ctx,r,pack?r.n:q,pack?q:0);return z.profit+EPS>=t*z.R};if(pack&&test(0))return {qty:0,status:'ok'};if(unit<=EPS)return {qty:null,status:'unreachable'};for(let i=1;i<=cap;i++){if(test(i))return{qty:i,status:'ok'}}return {qty:null,status:'over-limit'}}
// Minimum whole-ruble price for the selected volume, with dynamic allocation recomputed.
// A stable floor is the upper crossing: all higher prices must also meet the target.
function dynamicPrice(a,r,t=0,targetRub=0){const pack=r.x.mode==='package',q=pack?r.visits:r.n;if(q<=0)return null;const ctx=context(a,r);const aSlope=q*(1-r.f-(pack&&r.x.percentBase==='list'?0:r.r)-t);if(aSlope<=EPS)return null;
 const n=pack?r.n:0,packs=pack?r.packs:0,otherOwnR=pack?n*r.p:0,den0=ctx.otherR+otherOwnR,g0=ctx.group?ctx.groupR+otherOwnR:otherOwnR,alpha=ctx.group?units(r.s,r.qty)/(ctx.groupQ+units(r.s,r.qty)):1;
 const value=p=>{const z=trial(ctx,r,pack?n:q,packs,pack?r.p:p,pack?p:r.pp);return z.profit-t*z.R-targetRub*z.q};
 // F(p) is affine minus a nondecreasing concave revenue share, hence convex on p>0.
 const derivNumer=ctx.H*alpha*q*Math.max(0,den0-g0);const bottom=Math.max(0,(Math.sqrt(derivNumer/aSlope)-den0)/q);
 const low=Math.max(1e-6,bottom);if(value(low)>=-EPS&&value(0)>=-EPS)return 0;
 let hi=Math.max(1,low*2,r.p*2);while(value(hi)<-EPS&&hi<1e10)hi*=2;if(value(hi)<-EPS)return null;let lo=low;if(value(lo)>=-EPS){lo=0;if(value(lo)>=-EPS)return ceil(low)}
 for(let j=0;j<90;j++){const mid=(lo+hi)/2;if(value(mid)>=-EPS)hi=mid;else lo=mid}let p=ceil(hi);while(value(p)<-EPS)p++;return p;}
function offer(b,a,r,size,discount,required){const pp=Math.max(0,r.p-discount),list=r.x.percentBase==='list',cp=pp*(1-r.f)-r.r*(list?r.p:pp)-r.w-r.x.materials,contribution=size*cp,price=size*pp,norm=r.norm==null?null:contribution-size*r.norm-(r.D>EPS&&r.s.qty>0?size*r.D/r.s.qty:0);return{size,discount:r.p-pp,pp,price,saving:(r.p-pp)*size,cp,contribution,margin:div(contribution,price),normProfit:r.D>EPS&&!r.s.qty?null:norm,normMargin:r.D>EPS&&!r.s.qty?null:div(norm,price),minPacks:minQty(contribution,required)}}
function packageGoalPrice(r,req,packs=1,regular=0){const q=packs*r.size;if(q<=0)return null;const list=r.x.percentBase==='list';const slope=1-r.f-(list?0:r.r);if(slope<=EPS)return null;return ceil(Math.max(0,(req-regular*r.c+q*(r.w+r.x.materials+(list?r.r*r.p:0)))/(packs*slope)));}
const api={demo,history,averageBase,riseBase,initial,totalsBase,costs,aggregate,allocation,normative,plan,minQty,unitNormFloor,context,trial,dynamicQty,dynamicPrice,offer,packageGoalPrice,ceil,div};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.ProfitCore=api;
})(globalThis);


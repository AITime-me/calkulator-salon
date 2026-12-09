// An analytical overlay. No changes to cash operations, online prices or payroll.
function mountPricePlanner(host,{catalog,month,read,save,referenceLoad,observations=[],otherRate=null,scenarioValues=()=>null,openService}) {
  const E=StudioEconomicsV2;
  const settings=read().pricePlans?.[month]??{};
  const form=document.createElement('form');
  form.className='sa-filters';
  const selector=document.createElement('select');
  const active=catalog.filter(row=>row.active!==false);
  for(const service of active) selector.add(new Option(service.name,service.id));
  if (!active.length) {host.textContent='Нет доступного справочника.'; return;}
  const label=(title,input)=>{
    const l=document.createElement('label'); l.append(title,input);form.append(l);return input;
  };
  label('Услуга',selector);
  const input=(title,value='')=>{
    const n=document.createElement('input');n.type='number';n.min='0';n.step='any';n.value=value;
    return label(title,n);
  };
  const master=label('Исполнитель',document.createElement('input'));
  const offerType=document.createElement('select');
  for(const name of ['Разовая процедура','Курс','Комплекс','Акция'])offerType.add(new Option(name,name));
  label('Формат предложения',offerType);
  const evidence=document.createElement('select');
  [['unknown','Требует уточнения'],['estimated','Сценарная оценка'],['confirmed','Подтверждено']].forEach(([v,l])=>evidence.add(new Option(l,v)));
  label('Статус условий',evidence);
  const source=label('Источник условий',document.createElement('input'));
  const fields={
    reference:input('Базовая цена, ₽'),price:input('Цена предложения, ₽ за единицу'),
    fixed:input('Фикс мастера за единицу, ₽'),rate:input('Процент мастера'),
    material:input('Материалы за единицу, ₽'),other:input('Менеджер, налоги и комиссии, %'),
    overhead:input('Общие расходы, ₽ за визит'),units:input('Единиц в предложении'),
    visits:input('Визитов'),goal:input('Целевая рентабельность, %'),step:input('Шаг цены, ₽')
  };
  const discountPct=input('Скидка за процедуру, %',0);discountPct.max=100;
  const existing=input('Пакеты вместо покупок по полной цене',1),extra=input('Дополнительные пакеты сверх прежнего спроса',0),ads=input('Дополнительная реклама, ₽',0);
  existing.step=extra.step='1';
  const volume=document.createElement('input');volume.type='range';volume.min=0;volume.max=100;volume.step=1;volume.value=0;
  volume.setAttribute('aria-label','Дополнительные продажи за месяц');extra.parentElement.append(volume);
  volume.oninput=()=>{extra.value=volume.value;};
  extra.oninput=()=>{volume.max=Math.max(100,Number(extra.value)||0);volume.value=extra.value;};
  const basis=document.createElement('select');
  basis.add(new Option('От цены предложения','paid'));basis.add(new Option('От полного прайса','list'));
  label('База процента мастера',basis);
  const apply=document.createElement('input');apply.type='checkbox';label('Использовать для явно разовых продаж',apply);
  const button=document.createElement('button');button.className='sa-button';
  button.textContent='Сохранить вариант в сценарии';form.append(button);
  const output=document.createElement('p');host.replaceChildren(form,output);
  const num=x=>x.value===''?null:x.valueAsNumber;
  const key=()=>JSON.stringify([selector.value,master.value.trim()]);
  const money=x=>x==null?'—':x.toLocaleString('ru-RU',{maximumFractionDigits:2})+' ₽';
  function calculate(){
    const d=Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,num(v)]));
    const listPay=basis.value==='list';
    const fixed=listPay?(d.fixed!=null&&d.reference!=null&&d.rate!=null?d.fixed+d.reference*d.rate/100:null):d.fixed;
    const result=E.offer({price:d.price==null||d.units==null?null:d.price*d.units,
      units:d.units,visits:d.visits,fixedPerUnit:fixed,rate:listPay?0:d.rate==null?null:d.rate/100,
      otherRate:d.other==null?null:d.other/100,materialPerUnit:d.material,
      fixedPerVisit:0,materialPerVisit:0,overheadPerUnit:0,overheadPerVisit:d.overhead});
    if(result.status!=='calculated'){output.textContent='Расчёт неполный. Если статья точно отсутствует, укажите 0.';return;}
    const original=E.offer({price:d.reference==null?null:d.reference*d.units,units:d.units,visits:d.visits,
      fixedPerUnit:d.fixed,rate:d.rate==null?null:d.rate/100,otherRate:d.other==null?null:d.other/100,
      materialPerUnit:d.material,fixedPerVisit:0,materialPerVisit:0,overheadPerUnit:0,overheadPerVisit:d.overhead});
    const demand=E.offerDemand(result,original.contribution,num(existing),num(extra),num(ads));
    const target=d.goal==null?null:E.target(result,d.goal/100,d.step);
    const listTotal=d.reference==null?null:d.reference*d.units;
    const discount=listTotal!=null&&target?.price!=null?listTotal-target.price:null;
    const materialLimit=d.goal==null?null:(result.price*(result.retained-d.goal/100)-fixed*d.units-result.overhead)/d.units;
    output.textContent='Цена предложения: '+money(result.price)+' · Себестоимость: '+money(result.fullCost)+
      ' · Прибыль: '+money(result.profit)+' · Рентабельность: '+
      (result.margin==null?'—':(100*result.margin).toFixed(2)+'%')+
      ' · Чек для цели: '+(target?.status==='unreachable'?'недостижим':money(target?.price))+
      ' · Предел материалов за единицу: '+money(materialLimit)+
      (discount==null?'':discount<0?' · Запаса для скидки нет':' · Допустимая скидка на предложение: '+money(discount));
    if(demand){
      const metrics=document.createElement('div');metrics.className='sa-metrics';
      for(const [label,value] of [['Мастеру за пакет',money(fixed*d.units+(listPay?0:result.price*d.rate/100))],['Материалы за пакет',money(d.material*d.units)],['Скидка без роста спроса: изменение прибыли',money(demand.unchanged)],['Вклад новых продаж',money(demand.extraContribution)],['Дополнительных пакетов для компенсации скидки и рекламы',demand.required??'Недостижимо'],['Бюджет рекламы без снижения прибыли',demand.maxAdvertising==null?'Нет запаса':money(demand.maxAdvertising)],['Изменение прибыли студии после оказания услуг',money(demand.delta)]]){
        const box=document.createElement('div'),name=document.createElement('span'),amount=document.createElement('strong');name.textContent=label;amount.textContent=value;box.append(name,amount);metrics.append(box);
      }
      output.append(metrics,'Расчёт за выполненные посещения. Предоплата сама по себе не создаёт прибыль.');
    }
  }
  function load(){
    const row=active.find(r=>r.id===selector.value);
    const saved=read().pricePlans?.[month]?.variants?.[key()];
    const observed=observations.find(item=>item.id===row.id);
    const ref=row.price??observed?.check??null;
    const matching=(observed?.entries??[]).filter(e=>!master.value||e.master===master.value);
    const pay=matching.length?matching.reduce((sum,e)=>sum+e.masterPayout,0)/matching.length:null;
    const values={price:ref,reference:ref,units:1,visits:1,goal:5,step:1,fixed:pay,rate:pay==null?null:0,material:observed?.materialsPerSale,other:otherRate==null?null:otherRate*100,
      overhead:observed?.observed?observed.overhead/observed.observed:ref!=null&&referenceLoad!=null?ref*referenceLoad:null,...Object.fromEntries(Object.entries(saved??{}).filter(([,v])=>v!=null))};
    const scenario=scenarioValues(row.id);
    if(scenario){
      const mode=scenario.payMode;
      Object.assign(values,{reference:Number(scenario.price),price:Number(scenario.price),fixed:mode==='percent'?0:Number(mode==='observed'?scenario.observedPay:scenario.fixed),
        rate:['mixed','percent'].includes(mode)?Number(scenario.rate):0,material:Number(scenario.materials)});
    }
    discountPct.value=values.reference>0?Number((100*(1-values.price/values.reference)).toFixed(4)):0;
    existing.value=observed?.observed?1:0;extra.value=0;volume.value=0;volume.max=100;ads.value=0;
    offerType.value=values.offerType??(values.visits>1?'Курс':'Разовая процедура');
    for(const [k,n] of Object.entries(fields))n.value=values[k]??'';
    evidence.value=values.status??'estimated';source.value=values.source??'';
    basis.value=values.payBasis??'paid';
    apply.checked=values.applyToRegular===true;
    calculate();
  }
  function selectService(){
    const variants=Object.keys(read().pricePlans?.[month]?.variants??{}).map(k=>{try{return JSON.parse(k);}catch{return [];}});
    const people=[...new Set(variants.filter(([id])=>id===selector.value).map(([,m])=>m).filter(Boolean))];
    const actual=observations.find(row=>row.id===selector.value);
    const observed=[...new Set((actual?.entries??[]).map(e=>e.master))];
    master.value=people.length===1?people[0]:observed.length===1?observed[0]:'';
    load();
  }
  selector.onchange=selectService;master.onchange=load;
  offerType.onchange=()=>{
    if(offerType.value==='Разовая процедура'||offerType.value==='Акция'){fields.units.value=1;fields.visits.value=1;}
    if(offerType.value==='Комплекс')fields.visits.value=1;
    calculate();
  };
  fields.reference.onchange=()=>{
    const price=num(fields.reference);
    fields.overhead.value=referenceLoad!=null&&price!=null?referenceLoad*price:'';
    calculate();
  };
  form.addEventListener('input',event=>{
    if(event.target===discountPct&&num(discountPct)!=null&&discountPct.validity.valid&&num(fields.reference)!=null)
      fields.price.value=Math.round(num(fields.reference)*(1-num(discountPct)/100)*100)/100;
    if(event.target===fields.price&&num(fields.reference)>0)
      discountPct.value=Number((100*(1-num(fields.price)/num(fields.reference))).toFixed(4));
    if(offerType.value==='Курс'&&event.target===fields.visits)fields.units.value=fields.visits.value;
    if(offerType.value==='Курс'&&event.target===fields.units)fields.visits.value=fields.units.value;
    calculate();
  });
  form.onsubmit=event=>{
    event.preventDefault();
    const latest=read().pricePlans?.[month]??settings;
    const values=Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,num(v)]));
    if(evidence.value==='confirmed'&&!source.value.trim()){output.textContent='Укажите источник подтверждённых условий.';return;}
    values.status=evidence.value;values.source=source.value.trim();values.savedAt=new Date().toISOString();
    values.offerType=offerType.value;values.payBasis=basis.value;
    values.applyToRegular=apply.checked;
    save('pricePlans',{[month]:{...latest,version:1,variants:{...latest.variants,[key()]:values}}});
    calculate();output.append(' · Вариант сохранён.');
  };
  if(openService&&host.id==='sa-offer-planner'){
    const back=document.createElement('button');back.type='button';back.className='sa-button';back.textContent='Моделировать эту услугу';back.onclick=()=>openService(selector.value);host.append(back);
  }
  selectService();
}

// Rows with unresolved recognition, quantities or cost rules remain visible as exclusions.
function mountBusinessComparison(host,scenarios,month){
  const pack=scenarios?.[month];
  if(!pack){host.textContent='Для этого месяца нет сохранённой сопоставленной базы нового прайса.';return;}
  const E=StudioEconomicsV2;
  const button=document.createElement('button');button.type='button';button.className='sa-button';button.textContent='Новый прайс';
  const volume=document.createElement('input');volume.type='number';volume.min='0';volume.step='any';volume.value='100';
  const label=document.createElement('label');label.append('Объём, % от базы ',volume);
  const cost=document.createElement('input');cost.type='number';cost.step='any';cost.value='0';
  const costLabel=document.createElement('label');costLabel.append('Изменение общих расходов, ₽ ',cost);
  const output=document.createElement('p');
  const baseline=E.business(pack.before,0);
  let changed=false;
  function show(){
    const scale=volume.value===''?null:volume.valueAsNumber/100;
    if(!Number.isFinite(scale)||scale<0){output.textContent='Укажите неотрицательный объём.';return;}
    const added=cost.valueAsNumber;
    if(!Number.isFinite(added)){output.textContent='Укажите изменение расходов.';return;}
    const lines=(changed?pack.after:pack.before).map(line=>({...line,quantity:line.quantity*scale}));
    const result=E.business(lines,0);
    if(result.status!=='calculated'||baseline.status!=='calculated'){output.textContent='Недостаточно данных.';return;}
    const money=n=>n.toLocaleString('ru-RU',{maximumFractionDigits:2})+' ₽';
    output.textContent=(changed?'Новый прайс':'Исходный прайс')+' · Выручка сопоставленной части: '+money(result.revenue)+
      ' · Изменение вклада в прибыль при неизменных общих расходах: '+money(result.contribution-baseline.contribution)+
      '. После изменения общих расходов: '+money(result.contribution-baseline.contribution-added)+'. Строк включено: '+pack.included+'; исключено: '+pack.excluded+'. Это не прибыль всей студии.';
  }
  button.onclick=()=>{changed=!changed;button.textContent=changed?'Исходный прайс':'Новый прайс';show();};
  cost.oninput=volume.oninput=show;host.replaceChildren(button,label,costLabel,output);show();
}

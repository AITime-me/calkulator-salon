// Review of a month never edits ledger rows. Only overlay settings and revisions are saved.
function mountMonthReview(host,{period,read,save,format,periodic}){
  const month=period.month;
  const data=read();
  const histories=data.monthReviews?.[month]??[];
  const latest=histories.at(-1);
  if(latest?.locked){
    const result=makeClosedReview(latest,format);
    const reopen=document.createElement('button');reopen.type='button';reopen.className='sa-button';
    reopen.textContent='Открыть новую ревизию';
    reopen.onclick=()=>{
      const versions=read().monthReviews?.[month]??[];
      if(!versions.at(-1)?.locked)return;
      save('monthReviews',{[month]:[...versions,{...versions.at(-1),createdAt:new Date().toISOString(),
        locked:false,status:'переоткрыто'}]});
      mountMonthReview(host,{period,read,save,format,periodic});
    };
    host.replaceChildren(result,reopen);return;
  }
  const {common,revenue,load,plan,totals,categories,labels,expenses,classify,classifications}=StudioDecomposition.monthLoad(period,data,periodic);
  const make=(tag,text)=>{const el=document.createElement(tag);if(text!=null)el.textContent=text;return el;};
  const table=make('table'),body=make('tbody');
  for(const row of expenses){
    const templateKey=JSON.stringify([row.category,row.description??'']);
    const chosen=classify(row);
    const tr=make('tr');
    tr.append(make('td',row.description||row.category),make('td',format(row.amount)));
    const select=make('select');
    categories.forEach((key,i)=>select.add(new Option(labels[i],key,false,key===chosen)));
    const cell=make('td');cell.append(select);tr.append(cell);body.append(tr);
    const template=make('button','Запомнить для следующих оплат');template.type='button';
    template.onclick=()=>{save('recurringClasses',{[templateKey]:{from:row.date,kind:select.value}});template.textContent='Шаблон сохранён';};
    const similar=expenses.filter(op=>op.category===row.category&&(op.description??'')===(row.description??''));
    if(similar.length>1){
      const bulk=make('button','Применить ко всем совпадениям за месяц: '+similar.length);
      bulk.type='button';bulk.onclick=()=>save('expenseClasses',Object.fromEntries(similar.map(op=>[op.id,select.value])));
      cell.append(bulk);
    }
    cell.append(template);
    select.onchange=()=>{
      save('expenseClasses',{[row.id]:select.value});
      mountMonthReview(host,{period,read,save,format,periodic});
    };
  }
  table.append(body);
  const recognitionDelta=(period.rawEntries??period.entries).reduce((sum,row)=>{
    const override=data.recognizedLines?.[row.id];
    return sum+(override?override.amount-(row.serviceRevenue??0):0);
  },0);
  const bridge=StudioEconomicsV2.cashBridge({cashRevenue:period.summary.totalIncome,
    cashExpenses:period.summary.totalWithRent,journalRevenue:(period.journalRevenue??period.revenue)+period.productRevenue,postedPayroll:period.summary.fot,
    accruedPayroll:period.payroll.total,revenueAdjustment:recognitionDelta,expenseAdjustment:plan-common});
  const bridgePanel=make('details');bridgePanel.append(make('summary','Почему результат отличается от денежного остатка'));
  if(bridge.bridge){
    const parts=[['Результат модели с известными уточнениями',bridge.economicResult],
      ['Кассовые поступления минус ведомость и товары',bridge.bridge.cashLessJournal],
      ['Начисленный ФОТ минус проведённый',bridge.bridge.payrollDelta],
      ['Разница по ранее оплаченным услугам',bridge.bridge.recognition],
      ['Поправка расхода по периоду',bridge.bridge.normalization],['Денежный результат',bridge.cashResult]];
    for(const [name,v] of parts)bridgePanel.append(make('p',name+': '+format(v)));
  }
  const snapshot={month,version:2,createdAt:new Date().toISOString(),revenue,common,plan,load,totals,
    payrollDifference:period.postedDifference,cashDifference:period.revenueDifference,
    unresolvedZeroLines:period.without.length};
  const status=totals.unknown||period.without.length||Math.abs(period.postedDifference)>.01||
    Math.abs(period.revenueDifference)>.01?'предварительно':'расчётная оценка';
  const results=make('p','Ведомость услуг и товары: '+format(revenue)+' · Общие расходы: '+format(common)+
    ' · Нагрузка: '+(load==null?'—':(load*100).toFixed(2)+'%')+' · Нормализовано по известным периодам: '+format(plan)+
    ' · Неклассифицировано: '+format(totals.unknown)+' · '+status+'.');
  const residual=make('p','Строк без положительной цены: '+period.without.length+'; фактические выплаты по ним: '+
    format(period.without.reduce((n,e)=>n+(e.masterPayout??0),0))+'. Эти выплаты не исчезают. Связь с предоплатой или подарком требует проверки.');
  const detail=make('details'),summary=make('summary','Классификация расходных операций');detail.append(summary,table);
  const freeze=make('button','Сохранить ревизию расчёта');freeze.type='button';freeze.className='sa-button';
  freeze.onclick=()=>{
    const latest=read().monthReviews?.[month]??[];
    save('monthReviews',{[month]:[...latest,{...snapshot,status}]});
    mountMonthReview(host,{period,read,save,format,periodic});
  };
  const lock=make('button','Зафиксировать и закрыть расчёт');lock.className='sa-button';lock.type='button';
  lock.onclick=()=>{
    const versions=read().monthReviews?.[month]??[];
    if(versions.at(-1)?.locked)return;
    const frozen={...snapshot,calculationInput:period.calculationInput(),locked:true,status,bridge,settings:{terms:data.terms??{},coverage:data.coverage??{},
      variants:data.pricePlans?.[month]??{},materialMembership:data.materialMembership??{},
      assignments:data.materialAssignments??{},recognizedLines:data.recognizedLines??{},classes:classifications}};
    save('monthReviews',{[month]:[...versions,frozen]});
    mountMonthReview(host,{period,read,save,format,periodic});
  };
  const list=make('details');list.append(make('summary','Сохранённые ревизии: '+histories.length));
  histories.forEach((r,i)=>list.append(make('p','#'+(i+1)+' · '+r.createdAt+' · '+r.status+' · G '+format(r.common)+' · R '+format(r.revenue)+' · план '+format(r.plan))));
  const recognition=make('div');
  host.replaceChildren(results,residual,bridgePanel,detail,recognition,freeze,lock,list);
  mountRecognitionReview(recognition,{period,read,save,format});
}

function mountMaterialReview(host,{period,read,save,format}){
  const make=(tag,text)=>{const el=document.createElement(tag);if(text!=null)el.textContent=text;return el;};
  const month=period.month;
  const inputs=period.input;
  const groups=['Перманент','Косметология','Массаж тела','Ресницы / укладка','Брови','Аппаратные','Удаление','Инъекции'];
  const group=make('select');groups.forEach(g=>group.add(new Option(g,g)));
  const window=make('select');[3,6,12].forEach(n=>window.add(new Option(n+' мес.',n)));
  window.value=String(read().materialPolicy?.months??3);
  const result=make('p'),body=make('div');
  function draw(){
    const start=StudioAnalysisCore.shiftMonth(month,1-Number(window.value));
    const inRange=r=>r.date>=start+'-01'&&r.date.slice(0,7)<=month;
    const ops=inputs.operations.filter(r=>r.type==='expense'&&/материал/i.test(r.category)&&inRange(r));
    const entries=inputs.entries.filter(inRange);
    const current=read();
    const assignments=current.materialAssignments??{};
    const membership=current.materialMembership??{};
    let purchases=0,units=0;
    const unknownOps=ops.filter(r=>!assignments[r.id]);
    const choose=(value,options,handler)=>{
      const el=make('select');el.add(new Option('Не определено',''));
      options.forEach(g=>el.add(new Option(g,g,false,g===value)));
      el.onchange=()=>{handler(el.value);draw();};return el;
    };
    const opTable=make('details');opTable.append(make('summary','Принадлежность закупок · '+ops.length));
    for(const r of ops){
      const selection=assignments[r.id];if(selection===group.value)purchases+=r.amount;
      const line=make('p',r.date+' · '+(r.description||r.category)+' · '+format(r.amount)+' ');
      line.append(choose(selection,[...groups,'Общие расходники'],g=>save('materialAssignments',{[r.id]:g})));
      opTable.append(line);
    }
    const variants=new Map();
    for(const row of entries){
      const key=JSON.stringify([row.master,row.procedure]);
      variants.set(key,(variants.get(key)??0)+1);
      if(membership[key]===group.value)units++;
    }
    const serviceTable=make('details');serviceTable.append(make('summary','Потребители материалов · исполнитель и строка услуги'));
    for(const [key,count] of variants){
      const [master,name]=JSON.parse(key);
      const line=make('p',name+' · '+master+' · '+count+' строк ');
      line.append(choose(membership[key],[...groups,'Не потребляет'],g=>save('materialMembership',{[key]:g})));
      serviceTable.append(line);
    }
    const estimate=StudioEconomicsV2.materialPool({purchases,units});
    const mean=estimate.perUnit;
    const months=new Set(entries.map(r=>r.date.slice(0,7)));
    result.textContent='Закупки группы: '+format(purchases)+' · оказано по ведомости: '+units+
      ' · оценка за строку: '+format(mean)+' · месяцев с записями: '+months.size+
      '. Без классификации: '+unknownOps.length+' закупок. Оценка по строкам, не складская норма; курсы и дозировки требуют подтверждённых единиц.';
    body.replaceChildren(opTable,serviceTable);
  }
  group.onchange=draw;window.onchange=()=>{save('materialPolicy',{months:Number(window.value)});draw();};
  host.replaceChildren(group,window,result,body);draw();
}

function mountRecognitionReview(host,{period,read,save,format}){
  const make=(tag,text)=>{const el=document.createElement(tag);if(text!=null)el.textContent=text;return el;};
  const types={unknown:'Не выяснено',course:'Курс',certificate:'Сертификат',gift:'Подарок',free:'Бесплатная услуга',missing:'Не указана цена'};
  const details=make('details');details.append(make('summary','Признание выручки · строки ведомости'));
  const output=make('p');
  let recognized=0,unknown=0;
  for(const row of period.entries){
    const link=read().recognizedLines?.[row.id];
    const amount=link?.amount??(row.serviceRevenue>0?row.serviceRevenue:null);
    if(amount==null)unknown++;else recognized+=amount;
    const line=make('details');line.append(make('summary',row.date+' · '+row.procedure+' · '+format(amount)));
    if(row.serviceRevenue>0&&row.id){
      const tag=make('label','Подтверждена разовая услуга (не курс, не сертификат) ');
      const toggle=make('input');toggle.type='checkbox';toggle.checked=read().regularSales?.[row.id]===true;
      toggle.onchange=()=>save('regularSales',{[row.id]:toggle.checked});
      tag.append(toggle);line.append(tag);
    }
    const form=make('form');form.className='sa-filters';
    const type=make('select');Object.entries(types).forEach(([k,v])=>type.add(new Option(v,k,false,k===link?.type)));
    const pay=make('input');pay.type='number';pay.min=0;pay.step='.01';pay.value=link?.amount??'';pay.placeholder='Признанная сумма, ₽';
    const ref=make('input');ref.placeholder='Договор, оплата или основание';ref.value=link?.reference??'';
    const button=make('button','Подтвердить связь');button.type='submit';button.className='sa-button';
    form.append(type,pay,ref,button);line.append(form);details.append(line);
    form.onsubmit=event=>{
      event.preventDefault();
      const free=type.value==='gift'||type.value==='free';
      const amount=free?0:pay.valueAsNumber;
      if(!row.id||!ref.value.trim()||!Number.isFinite(amount)||amount<0||['missing','unknown'].includes(type.value)){
        output.textContent='Для подтверждения нужны строка с ID, тип, основание и сумма.';return;
      }
      save('recognizedLines',{[row.id]:{amount,reference:ref.value.trim(),type:type.value,source:'owner',confirmedAt:new Date().toISOString()}});
      mountRecognitionReview(host,{period,read,save,format});
    };
  }
  output.textContent='Ведомость с подтверждёнными уточнениями: '+format(recognized)+' · без суммы: '+unknown+
    '. Положительные записи без связи с договором остаются суммами ведомости, не доказанной выручкой оказания. Денежные операции не изменяются.';
  host.replaceChildren(output,details);
}


function makeClosedReview(snapshot,format){
  const el=document.createElement('p');
  el.textContent='Зафиксировано '+snapshot.createdAt+' · '+snapshot.status+
    '. Выручка: '+format(snapshot.revenue)+' · общие расходы: '+format(snapshot.common)+
    ' · нормализованный пул: '+format(snapshot.plan)+' · ФОТ, разница: '+format(snapshot.payrollDifference)+
    '. Это сохранённая ревизия, текущие настройки её не пересчитывают.';
  return el;
}

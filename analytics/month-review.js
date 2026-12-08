// Review of a month never edits ledger rows. Only overlay settings and revisions are saved.
function mountMonthReview(host,{period,read,save,format,periodic}){
  const month=period.month;
  const data=read();
  const histories=data.monthReviews?.[month]??[];
  const latest=histories.at(-1);
  if(latest?.locked){
    const result=makeClosedReview(latest,format);
    const reopen=document.createElement('button');reopen.type='button';reopen.className='sa-button';
    reopen.textContent='Открыть месяц';
    reopen.onclick=()=>{
      const versions=read().monthReviews?.[month]??[];
      if(!versions.at(-1)?.locked)return;
      save('monthReviews',{[month]:[...versions,{...versions.at(-1),createdAt:new Date().toISOString(),
        locked:false,status:'переоткрыто'}]});
      mountMonthReview(host,{period,read,save,format,periodic});
    };
    host.textContent='Месяц закрыт';document.getElementById('sa-month-archive')?.replaceChildren(result,reopen);return;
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
    const template=make('button','Запомнить для следующих оплат');template.type='button';template.className='sa-button sa-subtle';
    template.onclick=()=>{save('recurringClasses',{[templateKey]:{from:row.date,kind:select.value}});template.textContent='Шаблон сохранён';};
    const similar=expenses.filter(op=>op.category===row.category&&(op.description??'')===(row.description??''));
    if(similar.length>1){
      const bulk=make('button','Применить ко всем совпадениям за месяц: '+similar.length);
      bulk.type='button';bulk.className='sa-button sa-subtle';bulk.onclick=()=>save('expenseClasses',Object.fromEntries(similar.map(op=>[op.id,select.value])));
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
  const snapshot={month,version:2,createdAt:new Date().toISOString(),revenue,common,plan,load,totals,
    payrollDifference:period.postedDifference,cashDifference:period.revenueDifference,
    unresolvedZeroLines:period.without.length};
  const status=totals.unknown||period.without.length||Math.abs(period.postedDifference)>.01||
    Math.abs(period.revenueDifference)>.01?'предварительно':'расчётная оценка';
  const issues=[];
  if(totals.unknown)issues.push('Расходы без категории: '+format(totals.unknown)+'. Выберите назначение операции.');
  if(Math.abs(period.postedDifference)>.01)issues.push('Выплаты расходятся с начислениями на '+format(period.postedDifference)+'. Сверьте зарплаты за месяц.');
  if(Math.abs(period.revenueDifference)>.01)issues.push('Оплаты отличаются от стоимости услуг на '+format(period.revenueDifference)+'. Проверьте связанные платежи.');
  const unresolved=period.without.filter(e=>!data.recognizedLines?.[e.id]);
  if(unresolved.length)issues.push('Услуги без установленной цены: '+unresolved.length+'. Выплачено мастерам: '+format(unresolved.reduce((n,e)=>n+(e.masterPayout??0),0))+'. Уточните оплату или отметьте подарок.');
  const missing=period.view().filter(r=>r.observed&&r.missingMaterial);
  if(missing.length)issues.push('Нет стоимости материалов для '+missing.length+' позиций. Прибыль по ним предварительная; укажите закупку или норму.');
  const results=make('div');if(!issues.length)results.textContent='Данные проверены';
  issues.forEach(text=>results.append(make('p',text)));
  const detail=make('details');detail.append(make('summary','Назначение расходов'),table);
  const lock=make('button','Закрыть месяц');lock.className='sa-button';lock.type='button';
  lock.onclick=()=>{
    const versions=read().monthReviews?.[month]??[];
    if(versions.at(-1)?.locked)return;
    const frozen={...snapshot,calculationInput:period.calculationInput(),locked:true,status,bridge,settings:{terms:data.terms??{},coverage:data.coverage??{},
      variants:data.pricePlans?.[month]??{},materialMembership:data.materialMembership??{},
      assignments:data.materialAssignments??{},recognizedLines:data.recognizedLines??{},classes:classifications}};
    save('monthReviews',{[month]:[...versions,frozen]});
    mountMonthReview(host,{period,read,save,format,periodic});
  };
  const archive=document.getElementById('sa-month-archive');
  const list=make('details');list.append(make('summary','История закрытия месяца'));
  histories.filter(r=>r.locked).forEach(r=>list.append(make('p',r.createdAt+' · '+format(r.plan))));
  archive?.replaceChildren(detail,lock,list);
  host.replaceChildren(results);
  if(unresolved.length){const recognition=make('div');host.append(recognition);mountRecognitionReview(recognition,{period,read,save,format});}

}

function mountMaterialReview(host,{period,read,save,format}){
  const make=(tag,text)=>{const el=document.createElement(tag);if(text!=null)el.textContent=text;return el;};
  const month=period.month;
  const inputs=period.input;
  const h=period.materialHistory,settings=read();
  const periodSelect=make('select');[3,6,12].forEach(n=>periodSelect.add(new Option(n+' мес.',n)));
  periodSelect.value=String(settings.materialPolicy?.months??3);
  periodSelect.onchange=()=>save('materialPolicy',{months:Number(periodSelect.value)});
  const label=make('label','Период закупок ');label.append(periodSelect);
  const groups=[...new Set([...h.poolUnits.keys(),...h.poolCost.keys()])].filter(g=>g!=='Не потребляет').sort();
  const sections=groups.map(g=>{
    const details=make('details');details.className='sa-note';details.append(make('summary',g));
    const stats=make('div');stats.className='sa-metrics';
    const mean=h.estimate(g);
    for(const [title,value] of [['Закупки',format(h.poolCost.get(g)??0)],['Выполнено процедур',(h.poolUnits.get(g)??0)+' шт.'],['Материалы на процедуру',format(mean)],['Источник',mean==null?'Недостаточно данных':'Закупки за выбранный период']]){
      const metric=make('div');metric.append(make('span',title),make('strong',value));stats.append(metric);
    }
    for(const r of inputs.operations.filter(r=>h.inWindow(r)&&settings.materialAssignments?.[r.id]===g))details.append(make('p',r.date+' · '+(r.description||r.category)+' · '+format(r.amount)));
    const names=[...new Set(inputs.entries.filter(r=>h.inWindow(r)&&h.membership(r)===g).map(r=>r.procedure))];
    details.append(make('p','Услуги: '+names.join(', ')));
    const section=make('section');section.className='sa-block';section.append(make('h4',g),stats,details);details.firstChild.textContent='Закупки и связанные услуги';
    return section;
  });
  const edit=make('details');edit.className='sa-note';edit.append(make('summary','Назначить направление закупке'));
  for(const op of inputs.operations.filter(r=>r.type==='expense'&&/материал/i.test(r.category)&&h.inWindow(r))){
    const l=make('label',op.date+' · '+(op.description||op.category)+' · '+format(op.amount)+' ');
    const select=make('select');select.add(new Option('Не выбрано',''));
    for(const g of [...new Set([...groups,'Общие расходники'])])select.add(new Option(g,g,false,settings.materialAssignments?.[op.id]===g));
    select.onchange=()=>save('materialAssignments',{[op.id]:select.value});l.append(select);edit.append(l);
  }
  host.replaceChildren(label,...sections,edit);

}

function mountRecognitionReview(host,{period,read,save,format}){
  const make=(tag,text)=>{const el=document.createElement(tag);if(text!=null)el.textContent=text;return el;};
  const types={unknown:'Не выяснено',course:'Курс',certificate:'Сертификат',gift:'Подарок',free:'Бесплатная услуга',missing:'Не указана цена'};
  const details=make('details');details.append(make('summary','Уточнить оплату услуги'));
  const output=make('p');
  let recognized=0,unknown=0;
  for(const row of period.without.filter(e=>!read().recognizedLines?.[e.id])){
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
  host.replaceChildren(output,details);
}


function makeClosedReview(snapshot,format){
  const el=document.createElement('p');
  el.textContent='Зафиксировано '+snapshot.createdAt+' · '+snapshot.status+
    '. Выручка: '+format(snapshot.revenue)+' · общие расходы: '+format(snapshot.common)+
    ' · расходы за месяц: '+format(snapshot.plan)+' · ФОТ, разница: '+format(snapshot.payrollDifference)+
    '. Условия закрытого месяца сохранены.';
  return el;
}

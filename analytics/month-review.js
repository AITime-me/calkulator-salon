// Review of a month never edits ledger rows. Only overlay settings and revisions are saved.
function mountMonthReview(host,{period,read,save,format,periodic}){
  const E=StudioEconomicsV2;
  const month=period.month;
  const data=read();
  const histories=data.monthReviews?.[month]??[];
  const current=histories.at(-1);
  const categories=['common','material','percentage','goods','otherProject','oneOff','unknown'];
  const labels=['Общие','Специфические материалы','Процентные','Товары','Другой проект','Разовые','Не определено'];
  const expenses=period.rows.filter(r=>r.type==='expense'&&r.category!=='Фонд оплаты труда');
  const classifications=data.expenseClasses??{};
  const mappings=data.recurringClasses??{};
  const suggested=row=>{
    const pool=period.supplies.pools;
    if(/налог|эквайринг/i.test(row.category))return 'percentage';
    if(row.category==='Косметика')return 'goods';
    if(/материал/i.test(row.category)){
      if(/для |игл/i.test(row.description??''))return 'material';
      return pool.length?'unknown':'material';
    }
    if(/коммуналка|еда и вода|интернет|реклама|сервисы/i.test(row.category))return 'common';
    return 'unknown';
  };
  const make=(tag,text)=>{const el=document.createElement(tag);if(text!=null)el.textContent=text;return el;};
  const fixed=period.payroll.managerShiftPay+period.payroll.cleaningTotal;
  const totals=Object.fromEntries(categories.map(k=>[k,0]));
  const table=make('table'),body=make('tbody');
  for(const row of expenses){
    const templateKey=JSON.stringify([row.category,row.description??'']);
    const chosen=classifications[row.id]??mappings[templateKey]??suggested(row);
    totals[chosen]+=row.amount;
    const tr=make('tr');
    tr.append(make('td',row.description||row.category),make('td',format(row.amount)));
    const select=make('select');
    categories.forEach((key,i)=>select.add(new Option(labels[i],key,false,key===chosen)));
    const cell=make('td');cell.append(select);tr.append(cell);body.append(tr);
    select.onchange=()=>{
      save('expenseClasses',{[row.id]:select.value});
      mountMonthReview(host,{period,read,save,format,periodic});
    };
  }
  table.append(body);
  const common=totals.common+fixed;
  const revenue=period.revenue+period.productRevenue;
  const load=revenue>0?common/revenue:null;
  const commonIds=new Set(expenses.filter(row=>(classifications[row.id]??mappings[JSON.stringify([row.category,row.description??''])]??suggested(row))==='common').map(r=>r.id));
  const coverage=periodic(period.input.operations.filter(row=>commonIds.has(row.id)||
    (!row.date?.startsWith(month)&&(classifications[row.id]??suggested(row))==='common')),
    month,data.terms??{},data.coverage??{});
  const plan=common-coverage.paid+coverage.attributable;
  const snapshot={month,version:2,createdAt:new Date().toISOString(),revenue,common,plan,load,totals,
    payrollDifference:period.postedDifference,cashDifference:period.revenueDifference,
    unresolvedZeroLines:period.without.length};
  const status=totals.unknown||period.without.length||Math.abs(period.postedDifference)>.01||
    Math.abs(period.revenueDifference)>.01?'предварительно':'расчётная оценка';
  const results=make('p','Ведомость услуг и товары: '+format(revenue)+' · Общий пул: '+format(common)+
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
  const list=make('details');list.append(make('summary','Сохранённые ревизии: '+histories.length));
  histories.forEach((r,i)=>list.append(make('p','#'+(i+1)+' · '+r.createdAt+' · '+r.status+' · G '+format(r.common)+' · R '+format(r.revenue)+' · план '+format(r.plan))));
  host.replaceChildren(results,residual,detail,freeze,list);
}

function mountMaterialReview(host,{period,read,save,format}){
  const make=(tag,text)=>{const el=document.createElement(tag);if(text!=null)el.textContent=text;return el;};
  const month=period.month;
  const inputs=period.input;
  const groups=['Перманент','Косметология','Массаж тела','Ресницы / укладка','Брови','Аппаратные','Удаление','Инъекции'];
  const settings=read();
  const group=make('select');groups.forEach(g=>group.add(new Option(g,g)));
  const window=make('select');[3,6,12].forEach(n=>window.add(new Option(n+' мес.',n)));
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
    const mean=purchases>0?StudioEconomicsV2.materialEstimate([{purchases,units}]):null;
    const months=new Set(entries.map(r=>r.date.slice(0,7)));
    result.textContent='Закупки группы: '+format(purchases)+' · строк потребления: '+units+
      ' · оценка за строку: '+format(mean)+' · месяцев с записями: '+months.size+
      '. Без классификации: '+unknownOps.length+' закупок. Оценка по строкам, не складская норма; курсы и дозировки требуют подтверждённых единиц.';
    body.replaceChildren(opTable,serviceTable);
  }
  group.onchange=window.onchange=draw;
  host.replaceChildren(group,window,result,body);draw();
}

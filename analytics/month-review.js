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

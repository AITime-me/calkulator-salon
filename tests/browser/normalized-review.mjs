// Run against a local checkout; no credentials or real financial fixtures required.
import http from 'node:http';
import {readFile} from 'node:fs/promises';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const files=new URL('../../',import.meta.url);
const server=http.createServer(async(req,res)=>{
  const f=req.url==='/'?'index.html':req.url.slice(1);
  if(f!=='index.html'&&!/^analytics\/[a-z0-9.-]+$/.test(f)){res.writeHead(404).end();return;}
  try{res.setHeader('content-type',f.endsWith('.js')?'application/javascript':f.endsWith('.css')?'text/css':'text/html; charset=utf-8');res.end(await readFile(new URL(f,files)));}catch{res.writeHead(404).end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
import assert from 'node:assert/strict';
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||undefined});
try{
 const p=await browser.newPage();p.setDefaultTimeout(4000);
 const errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.addInitScript(()=>{
   if(localStorage.getItem('salon-budget-operations'))return;
   for(const [key,rows] of Object.entries({
     operations:[{date:'2026-11-05',id:'demo1',type:'income',category:'Услуги',amount:2200},{date:'2026-11-05',id:'demo2',type:'expense',category:'Интернет и связь',amount:300}],
     'studio-analysis':{materialMembership:{'[\"Мастер\",\"Демо-массаж\"]':'Не потребляет'}},
     procedures:[{id:'test',name:'Демо-массаж',group:'Тест',isActive:true}],
     'payroll-service-entries':[{date:'2026-11-05',id:'e',serviceRevenue:2200,masterPayout:900,master:'Мастер',procedure:'Демо-массаж'}]
   }))localStorage.setItem('salon-budget-'+key,JSON.stringify(rows));
 });
 await p.goto('http://127.0.0.1:'+server.address().port);
 await p.evaluate(()=>{
 const key='salon-budget-operations',ops=JSON.parse(localStorage.getItem(key));ops.push({id:'supply',date:'2026-10-05',type:'expense',category:'Материалы',description:'Тестовый состав',amount:150});localStorage.setItem(key,JSON.stringify(ops));
 });await p.reload();
 const original=await p.evaluate(()=>['operations','payroll-service-entries','procedures'].map(k=>localStorage.getItem('salon-budget-'+k)));
 const unit=p.locator('#studio-unit');
 await p.getByRole('tab',{name:'Экономика услуг',exact:true}).click();
 const table=unit.locator('#sa-units-table');
 const values=()=>table.locator('tbody tr').filter({hasText:'Демо-массаж'}).first().locator('td').allTextContents();
 const num=s=>Number(s.replace(/[^0-9,.-]/g,'').replace(',','.'));
 const first=await values();assert.equal(num(first[2]),1200);
 await unit.getByText('Настройки месяца',{exact:true}).click();
 await unit.getByText(/Назначение расходов/).click();
 await unit.locator('#sa-month-archive table select').first().selectOption('oneOff');
 await p.waitForFunction(()=>JSON.parse(localStorage.getItem('salon-budget-studio-analysis')).expenseClasses.demo2==='oneOff');
 assert.equal(num((await values())[2]),900);
 await unit.getByText('Настройки месяца',{exact:true}).click();
 await unit.getByText(/Назначение расходов/).click();
 await unit.locator('#sa-month-archive table select').first().selectOption('common');
 assert.equal(num((await values())[2]),1200);
 await p.getByRole('tab',{name:'Аналитика',exact:true}).click();
 await p.locator('#sa-periodic summary').click();
 await p.locator('#sa-terms input[name=demo2]').fill('3');
 await p.locator('#sa-terms button').click();
 await p.getByRole('tab',{name:'Экономика услуг',exact:true}).click();
 assert.equal(num((await values())[2]),1000);
 await p.getByRole('tab',{name:'Моделирование цены и продаж',exact:true}).click();
 const form=p.locator('#studio-model [data-model-id]').first();
 const count=form.locator('input[type=number][name=count]');
 const minimum=()=>form.locator('.sa-metrics div').filter({hasText:'Минимальный чек для прайса'}).locator('strong').innerText();
 assert.equal(num(await minimum()),1000);
 await count.fill('10');await p.waitForTimeout(40);assert.equal(num(await minimum()),1000);
 await p.getByRole('tab',{name:'Экономика услуг',exact:true}).click();
 async function openHistory(summary){
   const section=unit.locator('#sa-material-history');
   await section.locator(':scope > summary').click();
   await section.getByText(summary).click();return section;
 }
 await p.evaluate(()=>{const key="salon-budget-studio-analysis",a=JSON.parse(localStorage.getItem(key));delete a.materialMembership;localStorage.setItem(key,JSON.stringify(a));});await p.reload();await p.getByRole("tab",{name:"Экономика услуг",exact:true}).click();
 const hist=await openHistory(/Назначить направление закупке/);
 await hist.locator('label').filter({hasText:'Тестовый состав'}).locator('select').selectOption('Тест');
 assert.equal(num((await values())[2]),1150);
 await p.reload();await p.getByRole('tab',{name:'Экономика услуг',exact:true}).click();
 assert.equal(num((await values())[2]),1150);
 await unit.locator('[data-field=month]').selectOption('2026-10');await unit.locator('[data-field=month]').selectOption('2026-11');
 assert.equal(num((await values())[2]),1150);
 const final=await p.evaluate(()=>['operations','payroll-service-entries','procedures'].map(k=>localStorage.getItem('salon-budget-'+k)));
 assert.deepEqual(final,original);assert.deepEqual(errors,[]);console.log('PASS browser: classes -> service; period -> service; fixed pricing vs sales; original inputs unchanged');
}finally{await browser.close();server.close();}

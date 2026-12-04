const {PrismaClient}=require('@prisma/client');
const db=new PrismaClient();
(async()=>{
const [services, visits]=await db.$transaction(async t=>{
 await t.$executeRaw`SET TRANSACTION READ ONLY`;
 await t.$executeRaw`SET LOCAL statement_timeout='12s'`;
 const services=await t.$queryRaw`SELECT s.id::text AS id,s.internal_name AS "internalName",s.public_name AS name,c.name AS category,s.price::float8 AS price,s.price_from::float8 AS "priceFrom",s.price_to::float8 AS "priceTo",s.duration_minutes AS minutes,s.is_active AS active,
 COALESCE((SELECT json_agg(ss.synonym ORDER BY ss.sort_order) FROM service_synonyms ss WHERE ss.service_id=s.id AND ss.is_active), '[]'::json) AS synonyms FROM services s JOIN service_categories c ON s.category_id=c.id ORDER BY c.name,s.public_name`;
 const visits=await t.$queryRaw`SELECT a.id::text AS id,a.service_id::text AS "serviceId",m.public_name AS master,to_char(a.starts_at AT TIME ZONE 'Asia/Yekaterinburg','YYYY-MM-DD') AS date,a.service_duration_minutes AS minutes FROM appointments a JOIN masters m ON m.id=a.master_id WHERE a.status='COMPLETED' ORDER BY a.starts_at,a.id`;
 return [services,visits];},{timeout:18000});
 console.log(JSON.stringify({sourceId:'online-zapis-tv-production',fetchedAt:new Date().toISOString(),schemaVersion:1,status:'OK',rowCount:services.length+visits.length,schema:{services:Object.keys(services[0]??{}),visits:Object.keys(visits[0]??{})},services,visits}));
})().catch(e=>{console.error((e.message||e.code).slice(-350));process.exitCode=1}).finally(()=>db.$disconnect());

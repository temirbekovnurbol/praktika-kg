import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {connectPostgres,one} from '../../src/server/db';
import {fixture,status} from '../backend/fixture';
const enabled=process.env.ALLOW_POSTGRES_TESTS==='1'&&!!process.env.TEST_DATABASE_URL;
test('PostgreSQL: migrations, real raw SQL casts, isolation and concurrent QR', {skip:!enabled},async()=>{
 const url=new URL(process.env.TEST_DATABASE_URL!);
 assert.match(decodeURIComponent(url.pathname),/(?:^|[_/-])test(?:[_/-]|$)/i,'Use a disposable *_test database');
 assert.notEqual(url.href,process.env.DATABASE_URL,'Refusing to test the application database');
 const {PrismaClient}=await import('@prisma/client');
 const admin=new PrismaClient({datasourceUrl:url.href,log:[]}),schema='test_'+randomUUID().replaceAll('-','');
 await admin.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
 let connection:Awaited<ReturnType<typeof connectPostgres>>|undefined;
 try{
  const scoped=new URL(url);scoped.searchParams.set('schema',schema);
  connection=await connectPostgres(scoped.href);
  // psql handles dollar-quoted blocks and transactions; naive semicolon splitting does not.
  // PGOPTIONS scopes unqualified migration tables to the disposable test schema.
  const pgUrl=new URL(url);pgUrl.searchParams.delete('schema');
  for(const dir of readdirSync('prisma/migrations').filter(x=>/^\d/.test(x)).sort()){
   execFileSync('psql',['-X','-v','ON_ERROR_STOP=1','-f',`prisma/migrations/${dir}/migration.sql`],{env:{...process.env,PGDATABASE:pgUrl.href,PGOPTIONS:`-c search_path=${schema},public`},stdio:['ignore','pipe','pipe']});
  }
  const x=await fixture(connection);
  await status(await x.call('student','auth/session'),200);
  await status(await x.call('adminB','diaries/'+x.diary),404);
  const b=x.qr(),key=randomUUID();
  const responses=await Promise.all([1,2].map(()=>x.call('student','attendance/qr/check-in','POST',b,{headers:{'idempotency-key':key}})));
  for(const response of responses)await status(response,200);
  assert.equal((await one(connection,'SELECT count(*) AS n FROM attendance WHERE practice_id=$1',[x.p]))!.n,1);
  assert.equal((await one(connection,'SELECT count(*) AS n FROM attendance_events'))!.n,1);
  await status(await x.call('employer','attendance','POST',{practiceId:x.p,date:'2026-11-23',status:'ABSENT',expectedVersion:0}),409);
  await assert.rejects(()=>connection!.query('UPDATE location_zones SET radius_meters=19 WHERE base_id=$1 RETURNING id',[x.base]));
 }finally{await connection?.close?.();await admin.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);await admin.$disconnect();}
});

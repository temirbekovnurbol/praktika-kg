import {z} from 'zod';
import {type DB,type Row,one,ins} from './db';
import * as s from './security';
import {ok} from './auth';
import {addEmployerInstitution} from './employers';
export type LocalCabinetsSettings={enabled:boolean;institutionId:string};
const cookieName='pk-local-cabinets';
export const testRoles=['ADMIN','MASTER','EMPLOYER','STUDENT'] as const;
export const testEmail=(role:string,iid:string)=>role.toLowerCase()+'.'+iid+'@test.praktika.invalid';
export const localHost=(origin:string)=>['localhost','127.0.0.1','[::1]'].includes(new URL(origin).hostname);
export function localCabinetsSettings():LocalCabinetsSettings{return{enabled:process.env.APP_ENV==='development'&&process.env.DEV_TEST_LOGIN==='true',institutionId:process.env.DEV_TEST_INSTITUTION_ID??''};}
function allowed(c:s.Config,settings:LocalCabinetsSettings){return settings.enabled&&!c.production&&process.env.NODE_ENV!=='production'&&localHost(c.origin)&&s.ID.safeParse(settings.institutionId).success;}
const grantSchema=z.object({kind:z.literal('LOCAL_CABINETS_V1'),ownerId:s.ID,ownerToken:z.string().regex(/^[A-Za-z0-9_-]{43}$/),ownerVersion:s.VER,institutionId:s.ID,expiresAt:z.iso.datetime(),currentSessionId:s.ID.nullable()}).strict();
type Grant=z.infer<typeof grantSchema>;
async function grant(d:DB,c:s.Config,r:Request,settings:LocalCabinetsSettings):Promise<{value:Grant;owner:Row}|null>{
 if(!allowed(c,settings))return null;const raw=s.cookies(r)[cookieName];if(!raw||raw.length>3000)return null;
 let value:Grant;try{value=grantSchema.parse(JSON.parse(s.unseal(c,raw)));}catch{return null;}
 if(value.institutionId!==settings.institutionId||value.expiresAt<=s.now(c))return null;
 const owner=await one(d,"SELECT u.*,ss.expires_at FROM users u JOIN sessions ss ON ss.user_id=u.id WHERE u.id=$1 AND u.role='SUPERADMIN' AND u.active=true AND u.session_version=$2 AND ss.session_version=u.session_version AND ss.token_hash=$3 AND ss.expires_at>$4",[value.ownerId,value.ownerVersion,s.sha(value.ownerToken),s.now(c)]);
 return owner?{value,owner}:null;
}
function grantCookie(c:s.Config,value:Grant){return s.cookie(c,cookieName,s.seal(c,JSON.stringify(value)),Math.max(0,Math.floor((Date.parse(value.expiresAt)-c.now().getTime())/1000))).replace('SameSite=Lax','SameSite=Strict');}
const clearCookie=(c:s.Config)=>s.cookie(c,cookieName,'',0).replace('SameSite=Lax','SameSite=Strict');
async function testAccounts(d:DB,iid:string){const institution=await one(d,`SELECT id,name,active FROM institutions WHERE id=$1`,[iid]);if(!institution||institution.name!=='[ТЕСТ] Проверка кабинетов')return{institution:null,accounts:[] as Row[]};const accounts=await d.query(`SELECT id,role,email,active FROM users WHERE institution_id=$1 OR (role='EMPLOYER' AND EXISTS(SELECT 1 FROM employer_institutions ei WHERE ei.employer_id=users.id AND ei.institution_id=$1))`,[iid]);return{institution,accounts:accounts.filter(x=>testRoles.some(role=>x.role===role&&x.email===testEmail(role,iid)))};}
async function revokeTestSessions(d:DB,value:Grant){const emails=testRoles.map(role=>testEmail(role,value.institutionId));await d.query(`DELETE FROM sessions WHERE user_id IN(SELECT id FROM users WHERE (institution_id=$1 OR (role='EMPLOYER' AND EXISTS(SELECT 1 FROM employer_institutions ei WHERE ei.employer_id=users.id AND ei.institution_id=$1))) AND email IN($2,$3,$4,$5)) RETURNING id`,[value.institutionId,...emails]);}
async function mint(d:DB,c:s.Config,user:Row,expiresAt:string){const raw=s.token();await ins(d,'sessions',{id:s.id(),user_id:user.id,token_hash:s.sha(raw),session_version:user.session_version,expires_at:expiresAt,created_at:s.now(c)});return raw;}
export async function localCabinets(d:DB,c:s.Config,r:Request,p:string[],u:Row|null,settings=localCabinetsSettings()):Promise<Response|null>{
 if(p[0]!=='auth'||p[1]!=='local-cabinets')return null;
 if(!allowed(c,settings))s.fail(404,'NOT_FOUND','Маршрут не найден.');
 const path=p.join('/'),g=await grant(d,c,r,settings);
 if(path==='auth/local-cabinets'&&r.method==='GET'){
  const data=await testAccounts(d,settings.institutionId),ready=!!data.institution?.active&&testRoles.every(role=>data.accounts.some(a=>a.role===role));
  return ok({enabled:true,authorized:!!g,canEnable:u?.role==='SUPERADMIN',ready,expiresAt:g?.value.expiresAt??null,accounts:testRoles.map(role=>({role,available:!!data.institution?.active&&data.accounts.some(a=>a.role===role&&a.active)}))});
 }
 if(path==='auth/local-cabinets/enable'&&r.method==='POST'){
  await s.body(r,z.object({}).strict());
  if(!u)s.fail(401,'UNAUTHENTICATED','Сначала войдите суперадминистратором.');s.role(u,'SUPERADMIN');
  const value=await d.transaction(async tx=>{const owner=await s.user(tx,c,r);if(!owner)s.fail(401,'UNAUTHENTICATED','Войдите заново.');s.role(owner,'SUPERADMIN');const data=await testAccounts(tx,settings.institutionId);if(!data.institution?.active||!testRoles.every(role=>data.accounts.some(a=>a.role===role)))s.fail(409,'TEST_SETUP','Сначала создайте тестовые кабинеты командой setup:test-cabinets.');await s.limit(tx,c,'test-enable|'+owner.id,10,3600);const value:Grant={kind:'LOCAL_CABINETS_V1',ownerId:owner.id,ownerToken:s.cookies(r)[s.names(c).sid],ownerVersion:owner.session_version,institutionId:settings.institutionId,expiresAt:new Date(Math.min(c.now().getTime()+3600000,Date.parse(owner.expires_at))).toISOString(),currentSessionId:null};await s.audit(tx,c,owner,'LOCAL_TESTING_ENABLED','local_testing',settings.institutionId,{expiresAt:value.expiresAt});return value;});
  const out=ok({authorized:true,expiresAt:value.expiresAt});out.headers.append('Set-Cookie',grantCookie(c,value));return out;
 }
 if(path==='auth/local-cabinets/switch'&&r.method==='POST'){
  const b=await s.body(r,z.object({role:z.enum(['SUPERADMIN',...testRoles])}).strict());if(!g)s.fail(403,'TEST_AUTHORIZATION','Сначала разрешите локальное тестирование из аккаунта суперадминистратора.');
  const result=await d.transaction(async tx=>{const current=await grant(tx,c,r,settings);if(!current)s.fail(403,'TEST_AUTHORIZATION','Разрешение истекло. Войдите суперадминистратором заново.');await s.limit(tx,c,'test-switch|'+current.owner.id,60,3600);const data=await testAccounts(tx,settings.institutionId);
   if(current.value.currentSessionId)await tx.query(`DELETE FROM sessions WHERE id=$1 RETURNING id`,[current.value.currentSessionId]);
   if(b.role==='SUPERADMIN'){await s.audit(tx,c,current.owner,'LOCAL_TEST_SWITCH','local_testing',settings.institutionId,{role:b.role});return{user:current.owner,raw:current.value.ownerToken,value:{...current.value,currentSessionId:null}};}
   if(!data.institution?.active)s.fail(409,'TEST_SETUP','Тестовое учреждение отключено или недоступно.');
   const user=await one(tx,`SELECT u.*,i.name AS institution_name FROM users u JOIN institutions i ON i.id=$1 WHERE (u.institution_id=$1 OR (u.role='EMPLOYER' AND EXISTS(SELECT 1 FROM employer_institutions ei WHERE ei.employer_id=u.id AND ei.institution_id=$1))) AND u.email=$2 AND u.role=$3 AND u.active=true`,[settings.institutionId,testEmail(b.role,settings.institutionId),b.role]);if(!user)s.fail(409,'TEST_ACCOUNT','Тестовая учётная запись отключена или не найдена.');
   const raw=s.token(),id=s.id(),expiresAt=new Date(Math.min(c.now().getTime()+1200000,Date.parse(current.value.expiresAt))).toISOString();await ins(tx,'sessions',{id,user_id:user.id,token_hash:s.sha(raw),session_version:user.session_version,expires_at:expiresAt,created_at:s.now(c)});await s.audit(tx,c,current.owner,'LOCAL_TEST_SWITCH','local_testing',user.id,{role:b.role},settings.institutionId);return{user:{...user,expires_at:expiresAt},raw,value:{...current.value,currentSessionId:id}};
  });
  const out=ok(s.session(result.user));out.headers.append('Set-Cookie',s.cookie(c,s.names(c).sid,result.raw,Math.floor((Date.parse(result.user.expires_at)-c.now().getTime())/1000)));out.headers.append('Set-Cookie',grantCookie(c,result.value));return out;
 }
 if(path==='auth/local-cabinets/stop'&&r.method==='POST'){
  await s.body(r,z.object({}).strict());if(!g)s.fail(403,'TEST_AUTHORIZATION','Разрешение отсутствует или истекло.');
  const result=await d.transaction(async tx=>{const current=await grant(tx,c,r,settings);if(!current)s.fail(403,'TEST_AUTHORIZATION','Разрешение истекло.');const removed=await tx.query(`DELETE FROM sessions WHERE token_hash=$1 RETURNING id`,[s.sha(current.value.ownerToken)]);if(!removed.length)s.fail(403,'TEST_AUTHORIZATION','Разрешение отозвано.');await revokeTestSessions(tx,current.value);const raw=await mint(tx,c,current.owner,current.owner.expires_at);await s.audit(tx,c,current.owner,'LOCAL_TESTING_STOPPED','local_testing',settings.institutionId);return{raw,user:current.owner};});
  const out=ok(s.session(result.user));out.headers.append('Set-Cookie',s.cookie(c,s.names(c).sid,result.raw,Math.floor((Date.parse(result.user.expires_at)-c.now().getTime())/1000)));out.headers.append('Set-Cookie',clearCookie(c));return out;
 }
 s.fail(404,'NOT_FOUND','Маршрут не найден.');
}
export async function clearLocalCabinets(d:DB,c:s.Config,r:Request,response:Response,settings=localCabinetsSettings()){
 if(!s.cookies(r)[cookieName])return;
 const current=await grant(d,c,r,settings);
 if(current)await d.transaction(async tx=>{await revokeTestSessions(tx,current.value);await tx.query(`DELETE FROM sessions WHERE token_hash=$1 RETURNING id`,[s.sha(current.value.ownerToken)]);});
 response.headers.append('Set-Cookie',clearCookie(c));
}
export async function seedLocalCabinets(d:DB,c:s.Config,existingId?:string){
 if(c.production||process.env.NODE_ENV==='production'||!localHost(c.origin))throw Error('Тестовые кабинеты разрешены только в локальной разработке.');
 if(existingId){s.ID.parse(existingId);const data=await testAccounts(d,existingId);if(!data.institution||!testRoles.every(role=>data.accounts.some(a=>a.role===role)))throw Error('Существующий тестовый набор изменён или не найден. Данные не перезаписаны.');return existingId;}
 const iid=s.id(),group=s.id(),base=s.id(),at=s.now(c),passwordHash=await s.hash(s.token());
 await d.transaction(async tx=>{
  await ins(tx,'institutions',{id:iid,name:'[ТЕСТ] Проверка кабинетов',active:true,version:0,created_at:at});
  await ins(tx,'groups',{id:group,institution_id:iid,name:'[ТЕСТ] Группа 1',archived:false,version:0,created_at:at});
  await ins(tx,'practice_bases',{id:base,institution_id:iid,name:'[ТЕСТ] База практики',address:'Тестовое место — геозону настройте вручную',archived:false,version:0,created_at:at});
  const ids:Record<string,string>={};for(const role of testRoles){const id=s.id();ids[role]=id;await ins(tx,'users',{id,institution_id:role==='EMPLOYER'?null:iid,group_id:role==='STUDENT'?group:null,name:'[ТЕСТ] '+({ADMIN:'Администратор',MASTER:'Мастер',EMPLOYER:'Работодатель',STUDENT:'Студент'}[role]),email:testEmail(role,iid),role,password_hash:passwordHash,active:true,session_version:0,version:0,created_at:at,updated_at:at});}
  await addEmployerInstitution(tx,c,ids.EMPLOYER,iid);
  await ins(tx,'master_assignments',{id:s.id(),institution_id:iid,master_id:ids.MASTER,group_id:group,version:0,created_at:at});await ins(tx,'employer_assignments',{id:s.id(),institution_id:iid,employer_id:ids.EMPLOYER,base_id:base,version:0,created_at:at});
  const start=s.today(c),end=new Date(Date.parse(start+'T00:00:00Z')+14*86400000).toISOString().slice(0,10),practice=s.id();
  await ins(tx,'practices',{id:practice,institution_id:iid,student_id:ids.STUDENT,master_id:ids.MASTER,employer_id:ids.EMPLOYER,hours_per_day:8,base_id:base,group_id:group,name:'[ТЕСТ] Проверка рабочего процесса',start_date:start,end_date:end,status:'ACTIVE',version:0,created_at:at});
  await ins(tx,'diaries',{id:s.id(),institution_id:iid,practice_id:practice,status:'DRAFT',comment:null,version:0,created_at:at});
  const calendarStart=new Date(Date.parse(start+'T00:00:00Z')-7*86400000).toISOString().slice(0,10),calendarEnd=new Date(Date.parse(end+'T00:00:00Z')+14*86400000).toISOString().slice(0,10);
  for(const date of s.days(calendarStart,calendarEnd)){const weekday=new Date(date+'T00:00:00Z').getUTCDay(),working=weekday!==0&&weekday!==6;await ins(tx,'calendar_days',{id:s.id(),institution_id:iid,date,is_working:working,hours:working?8:0,version:0});}
  await ins(tx,'location_zones',{id:s.id(),institution_id:iid,base_id:base,latitude:null,longitude:null,radius_meters:100,version:0,updated_at:at});const raw=s.token();await ins(tx,'qr_credentials',{id:s.id(),institution_id:iid,base_id:base,token_hash:s.sha(raw),encrypted_token:s.seal(c,raw),revoked_at:null,created_at:at});
  await s.audit(tx,c,null,'LOCAL_TEST_DATA_CREATED','institution',iid,{},iid);
 });return iid;
}

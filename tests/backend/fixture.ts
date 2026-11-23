import {createApp} from '../../src/server/app';
import type {DB,Row} from '../../src/server/db';
import {ins,one} from '../../src/server/db';
import * as s from '../../src/server/security';
import {sqliteDB} from './sqlite';
let hash:Promise<string>|undefined;
export const password='A!strong-password-2026';
export async function fixture(database?:DB){
 const db=database??sqliteDB(),clock={value:new Date('2026-11-23T04:00:00.000Z')};
 const c:s.Config={origin:'http://localhost:3000',secret:'lZqRTO9E1i-Kg4_hPeGXmW20CuDVOY7sA5bn6fH8rJ0',dataKey:'da'.repeat(32),production:false,trustProxy:false,now:()=>new Date(clock.value)};
 const at=s.now(c),iid=s.id(),other=s.id(),group=s.id(),otherGroup=s.id(),base=s.id(),otherBase=s.id(),p=s.id(),diary=s.id(),raw=s.token();
 await ins(db,'institutions',{id:iid,name:'Учреждение A',active:true,version:0,created_at:at});
 await ins(db,'institutions',{id:other,name:'Учреждение B',active:true,version:0,created_at:at});
 for(const [id,inst] of [[group,iid],[otherGroup,other]])await ins(db,'groups',{id,institution_id:inst,name:'ИС-1',archived:false,version:0,created_at:at});
 for(const [id,inst] of [[base,iid],[otherBase,other]])await ins(db,'practice_bases',{id,institution_id:inst,name:'База '+inst,address:'Бишкек',archived:false,version:0,created_at:at});
 hash??=s.hash(password);const pass=await hash;
 const users:Record<string,Row>={},cookies:Record<string,string>={};
 for(const [key,role,inst] of [['root','SUPERADMIN',null],['admin','ADMIN',iid],['master','MASTER',iid],['employer','EMPLOYER',iid],['student','STUDENT',iid],['student2','STUDENT',iid],['master2','MASTER',iid],['employer2','EMPLOYER',iid],['adminB','ADMIN',other],['studentB','STUDENT',other]] as const){
  const u={id:s.id(),institution_id:role==='EMPLOYER'?null:inst,group_id:role==='STUDENT'?(inst===iid?group:otherGroup):null,name:'Пользователь '+key,email:key.toLowerCase()+'@example.test',role,password_hash:pass,active:true,session_version:0,version:0,created_at:at,updated_at:at};
  await ins(db,'users',u);if(role==='EMPLOYER')await ins(db,'employer_institutions',{id:s.id(),employer_id:u.id,institution_id:inst,created_at:at});users[key]=u;const sid=s.token();cookies[key]=`pk-session=${sid}`;
  await ins(db,'sessions',{id:s.id(),user_id:u.id,token_hash:s.sha(sid),session_version:0,expires_at:'2026-12-30T00:00:00.000Z',created_at:at});
 }
 await ins(db,'master_assignments',{id:s.id(),institution_id:iid,master_id:users.master.id,group_id:group,version:0,created_at:at});
 await ins(db,'employer_assignments',{id:s.id(),institution_id:iid,employer_id:users.employer.id,base_id:base,version:0,created_at:at});
 await ins(db,'practices',{id:p,institution_id:iid,student_id:users.student.id,master_id:users.master.id,employer_id:users.employer.id,hours_per_day:8,base_id:base,group_id:group,name:'Практика 2026',start_date:'2026-11-16',end_date:'2026-11-27',status:'ACTIVE',version:0,created_at:at});
 await ins(db,'diaries',{id:diary,institution_id:iid,practice_id:p,status:'DRAFT',comment:null,version:0,created_at:at});
 for(const date of s.days('2026-11-01','2026-12-31')){const weekday=new Date(date+'T00:00:00Z').getUTCDay(),working=weekday!==0&&weekday!==6;await ins(db,'calendar_days',{id:s.id(),institution_id:iid,date,is_working:working,hours:working?8:0,version:0});}
 await ins(db,'location_zones',{id:s.id(),institution_id:iid,base_id:base,latitude:42.87,longitude:74.6,radius_meters:200,version:0,updated_at:at});
 await ins(db,'qr_credentials',{id:s.id(),institution_id:iid,base_id:base,token_hash:s.sha(raw),encrypted_token:s.seal(c,raw),revoked_at:null,created_at:at});
 const objects=new Map<string,Buffer>(),app=createApp(db,c,{storage:{async put(k,b){objects.set(k,b);},async get(k){const b=objects.get(k);if(!b)throw Error('not found');return b;},async remove(k){objects.delete(k);}},scan:async()=>{},log:()=>{}});
 const call=async(key:string|null,path:string,method='GET',payload?:unknown,options:{headers?:Record<string,string>;csrf?:boolean}={})=>{
  const cookie=key?cookies[key]:'',headers:Record<string,string>={cookie,...options.headers};
  if(method!=='GET'&&options.csrf!==false){const seed=s.token(),sid=cookie.split('=')[1]??'';headers.cookie=(cookie?cookie+'; ':'')+'pk-csrf='+seed;headers.origin=c.origin;headers['x-csrf-token']=s.csrf(c,seed,sid);}
  let body:BodyInit|undefined;
  if(payload instanceof FormData)body=payload;else if(payload!==undefined){headers['content-type']='application/json';body=JSON.stringify(payload);}
  return app(new Request(c.origin+'/api/v1/'+path,{method,headers,body}));
 };
 const qr=()=>({qrPayload:`PRAKTIKA:v1:${base}:${raw}`,latitude:42.87,longitude:74.6,accuracyMeters:5,capturedAt:s.now(c)});
 return {db,c,clock,iid,other,group,otherGroup,base,otherBase,p,diary,users,cookies,call,app,qr,objects,close:()=>db.close?.()};
}
export async function status(response:Response,expected:number){if(response.status!==expected)throw Error(`Expected ${expected}, got ${response.status}: ${await response.text()}`);}
export const data=async(r:Response)=>(await r.json()).data;

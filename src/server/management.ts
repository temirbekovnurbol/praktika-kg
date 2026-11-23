import type {DB,Row} from './db';
import {ok} from './auth';
import * as s from './security';
export async function management(d:DB,c:s.Config,r:Request,p:string[],u:Row):Promise<Response|null>{
 if(r.method!=='GET')return null;
 const path=p.join('/');
 if(path==='management/options'){
  s.role(u,'ADMIN','MASTER','SUPERADMIN');
  if(u.role==='SUPERADMIN')return ok({institutions:await d.query('SELECT id,name,active FROM institutions ORDER BY name LIMIT 1000'),users:[],groups:[],bases:[]});
  const master=u.role==='MASTER';
  const users=await d.query("SELECT id,name,role,group_id,active,version FROM users WHERE institution_id=$1 AND active=true"+(master?" AND ((role='STUDENT' AND group_id IN(SELECT group_id FROM master_assignments WHERE master_id=$2)) OR id=$2 OR role='EMPLOYER')":"")+' ORDER BY name LIMIT 10000',master?[u.institution_id,u.id]:[u.institution_id]);
  const sharedEmployers=await d.query("SELECT u.id,u.name,u.role,u.group_id,u.active,u.version FROM users u JOIN employer_institutions ei ON ei.employer_id=u.id WHERE ei.institution_id=$1 AND u.role='EMPLOYER' AND u.active=true ORDER BY u.name",[u.institution_id]);
  for(const employer of sharedEmployers)if(!users.some(x=>x.id===employer.id))users.push(employer);
  const groups=await d.query('SELECT id,name,archived,version FROM groups WHERE institution_id=$1 AND archived=false'+(master?' AND id IN(SELECT group_id FROM master_assignments WHERE master_id=$2)':'')+' ORDER BY name LIMIT 1000',master?[u.institution_id,u.id]:[u.institution_id]);
  const bases=await d.query('SELECT id,name,address,archived,version FROM practice_bases WHERE institution_id=$1 AND archived=false ORDER BY name LIMIT 1000',[u.institution_id]);
  const employers=await d.query('SELECT employer_id,base_id FROM employer_assignments WHERE institution_id=$1',[u.institution_id]);
  return ok({institutions:[],users:users.map(x=>({...x,active:!!x.active})),groups,bases,employers});
 }
 if(['master-assignments','employer-assignments'].includes(path)){
  s.role(u,'ADMIN');const master=path==='master-assignments';
  const rows=await d.query(master?'SELECT a.id,a.version,a.master_id,a.group_id,u.name AS person,g.name AS target FROM master_assignments a JOIN users u ON u.id=a.master_id JOIN groups g ON g.id=a.group_id WHERE a.institution_id=$1 ORDER BY u.name,g.name LIMIT 5000':'SELECT a.id,a.version,a.employer_id,a.base_id,u.name AS person,b.name AS target FROM employer_assignments a JOIN users u ON u.id=a.employer_id JOIN practice_bases b ON b.id=a.base_id WHERE a.institution_id=$1 ORDER BY u.name,b.name LIMIT 5000',[u.institution_id]);
  return ok({items:rows.map(x=>({id:x.id,title:x.person,subtitle:x.target,version:x.version,values:x})),total:rows.length});
 }
 if(path==='invitations'){
  s.role(u,'ADMIN','SUPERADMIN');
  const rows=await d.query('SELECT v.id,v.email,v.role,v.expires_at,v.consumed_at,v.revoked_at,i.name AS institution FROM invitations v JOIN institutions i ON i.id=v.institution_id WHERE '+(u.role==='SUPERADMIN'?"v.role='ADMIN'":'v.institution_id=$1')+' ORDER BY v.created_at DESC LIMIT 1000',u.role==='SUPERADMIN'?[]:[u.institution_id]);
  return ok({items:rows.map(x=>({id:x.id,title:x.email,subtitle:x.institution+' · '+x.role,status:x.revoked_at?'REVOKED':x.consumed_at?'USED':x.expires_at<=s.now(c)?'EXPIRED':'PENDING',version:0,values:{role:x.role,expiresAt:x.expires_at}})),total:rows.length});
 }
 return null;
}

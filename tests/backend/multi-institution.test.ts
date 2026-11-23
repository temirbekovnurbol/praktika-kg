import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fixture,data,status,password} from './fixture';
import {ins,one} from '../../src/server/db';
import * as s from '../../src/server/security';
import {addEmployerInstitution} from '../../src/server/employers';

async function secondTenant(f:Awaited<ReturnType<typeof fixture>>,connect=true){
 const at=s.now(f.c),master=s.id(),practice=s.id();
 await ins(f.db,'users',{...f.users.master,id:master,institution_id:f.other,email:'master-b@example.test',group_id:null});
 if(connect)await addEmployerInstitution(f.db,f.c,f.users.employer.id,f.other);
 await ins(f.db,'employer_assignments',{id:s.id(),institution_id:f.other,employer_id:f.users.employer.id,base_id:f.otherBase,version:0,created_at:at});
 await ins(f.db,'practices',{id:practice,institution_id:f.other,student_id:f.users.studentB.id,master_id:master,employer_id:f.users.employer.id,hours_per_day:8,base_id:f.otherBase,group_id:f.otherGroup,name:'Практика B',start_date:'2026-11-16',end_date:'2026-11-27',status:'ACTIVE',version:0,created_at:at});
 for(const date of s.days('2026-11-16','2026-12-01'))await ins(f.db,'calendar_days',{id:s.id(),institution_id:f.other,date,is_working:true,hours:8,version:0});
 await ins(f.db,'location_zones',{id:s.id(),institution_id:f.other,base_id:f.otherBase,latitude:42.87,longitude:74.6,radius_meters:200,version:0,updated_at:at});
 return {practice,master};
}
async function inviteExisting(f:Awaited<ReturnType<typeof fixture>>){
 const response=await f.call('adminB','invitations','POST',{email:f.users.employer.email,role:'EMPLOYER'});await status(response,200);
 const job=await one(f.db,'SELECT encrypted_payload FROM email_outbox ORDER BY created_at DESC LIMIT 1');
 return new URL(JSON.parse(s.unseal(f.c,job!.encrypted_payload)).url).searchParams.get('token')!;
}

test('master sees assigned group students even without practices; unassigned master sees none',async()=>{const f=await fixture();try{
 const rows=await data(await f.call('master','students'));assert.deepEqual(new Set(rows.items.map((x:any)=>x.id)),new Set([f.users.student.id,f.users.student2.id]));
 const unstarted=rows.items.find((x:any)=>x.id===f.users.student2.id);assert.equal(unstarted.practiceId,null);assert.equal(unstarted.institutionName,'Учреждение A');
 assert.equal((await data(await f.call('master2','students'))).total,0);
 assert(!rows.items.some((x:any)=>x.id===f.users.studentB.id));
}finally{await f.close();}});

test('one global employer sees assigned students from two institutions with group and period',async()=>{const f=await fixture();try{
 await secondTenant(f);const rows=await data(await f.call('employer','students'));
 assert.equal(f.users.employer.institution_id,null);assert.equal(rows.total,2);
 for(const row of rows.items){assert(row.institutionName);assert(row.group);assert(row.startDate);assert(row.endDate);assert.equal(row.diaryId,null);}
 assert.equal((await data(await f.call('employer','students?institutionId='+f.other))).items[0].id,f.users.studentB.id);
 assert.equal((await data(await f.call('employer','students?groupId='+f.otherGroup))).total,1);
 assert.equal((await data(await f.call('employer','students?q='+encodeURIComponent('Учреждение B')))).total,1);
 assert(!rows.items.some((x:any)=>x.id===f.users.student2.id));
 await status(await f.call('employer','diaries/'+f.diary),403);
}finally{await f.close();}});

test('cross-institution employer marking uses practice institution calendar',async()=>{const f=await fixture();try{
 const {practice}=await secondTenant(f);
 await status(await f.call('employer','attendance','POST',{practiceId:practice,date:'2026-11-23',status:'PRESENT',expectedVersion:0}),200);
 assert.equal((await one(f.db,'SELECT institution_id FROM attendance WHERE practice_id=$1',[practice]))!.institution_id,f.other);
 const roster=await data(await f.call('employer','students?attendance=true&date=2026-11-23&institutionId='+f.other));assert.equal(roster.items[0].canMark,true);
 await status(await f.call('admin','attendance','POST',{practiceId:practice,date:'2026-11-23',status:'ABSENT',expectedVersion:1,reason:'Проверка недоступного учреждения'}),404);
}finally{await f.close();}});

test('employer base and zone access remains limited to accepted assignments',async()=>{const f=await fixture();try{
 await secondTenant(f);const bases=await data(await f.call('employer','practice-bases'));assert.equal(bases.items.length,2);
 await status(await f.call('employer','practice-bases/'+f.otherBase+'/zone','PUT',{latitude:42.87,longitude:74.6,radiusMeters:100,expectedVersion:0,reason:'Тест изменения зоны учреждения B'}),200);
 assert.equal((await one(f.db,'SELECT institution_id FROM zone_changes WHERE base_id=$1',[f.otherBase]))!.institution_id,f.other);
 assert.equal((await one(f.db,"SELECT institution_id FROM audit_logs WHERE action='ZONE_CHANGED' AND entity_id=$1",[f.otherBase]))!.institution_id,f.other);
 assert.equal((await one(f.db,'SELECT institution_id FROM notifications WHERE user_id=$1',[f.users.adminB.id]))!.institution_id,f.other);
 await status(await f.call('employer2','practice-bases/'+f.otherBase+'/zone'),404);
 await f.db.query('DELETE FROM employer_assignments WHERE employer_id=$1 AND institution_id=$2',[f.users.employer.id,f.other]);
 await status(await f.call('employer','practice-bases/'+f.otherBase+'/zone'),404);
 assert.equal((await data(await f.call('employer','students'))).total,1);
}finally{await f.close();}});

test('disabled cooperating institution disappears without disabling global employer',async()=>{const f=await fixture();try{
 await secondTenant(f);await f.db.query('UPDATE institutions SET active=false WHERE id=$1',[f.other]);
 await status(await f.call('employer','auth/session'),200);assert.equal((await data(await f.call('employer','students'))).total,1);
 await status(await f.call('employer','practice-bases/'+f.otherBase+'/zone'),404);
}finally{await f.close();}});

test('existing employer invitation requires current password and never overwrites account',async()=>{const f=await fixture();try{
 const token=await inviteExisting(f),before=await one(f.db,'SELECT * FROM users WHERE id=$1',[f.users.employer.id]);
 const info=await data(await f.call(null,'auth/invitations/validate?token='+token));assert.equal(info.existingAccount,true);
 await status(await f.call(null,'auth/register','POST',{invitationToken:token,fullName:'Подмена имени',password:'Wrong-password-2026'}),403);
 assert.equal(await one(f.db,'SELECT id FROM employer_institutions WHERE employer_id=$1 AND institution_id=$2',[f.users.employer.id,f.other]),null);
 await status(await f.call(null,'auth/register','POST',{invitationToken:token,fullName:'Подмена имени',password}),200);
 assert.deepEqual(await one(f.db,'SELECT * FROM users WHERE id=$1',[f.users.employer.id]),before);
 assert.equal((await one(f.db,'SELECT count(*) AS n FROM users WHERE email=$1',[f.users.employer.email]))!.n,1);
 assert(await one(f.db,'SELECT id FROM employer_institutions WHERE employer_id=$1 AND institution_id=$2',[f.users.employer.id,f.other]));
 await status(await f.call(null,'auth/register','POST',{invitationToken:token,fullName:'Повтор',password}),409);
}finally{await f.close();}});

test('institution cannot edit or disable shared employer account',async()=>{const f=await fixture();try{
 await status(await f.call('admin','users/'+f.users.employer.id,'PATCH',{name:'Подмена имени',active:false,role:'EMPLOYER',groupId:null,expectedVersion:0,reason:'Попытка изменения общего аккаунта'}),404);
 assert.equal((await one(f.db,'SELECT active FROM users WHERE id=$1',[f.users.employer.id]))!.active,1);
}finally{await f.close();}});

test('inviting same employer in another tenant does not revoke first tenant invitation',async()=>{const f=await fixture();try{
 await f.db.query('DELETE FROM employer_assignments WHERE employer_id=$1',[f.users.employer2.id]);
 await f.db.query('DELETE FROM employer_institutions WHERE employer_id=$1',[f.users.employer2.id]);
 await status(await f.call('admin','invitations','POST',{email:f.users.employer2.email,role:'EMPLOYER'}),200);
 await status(await f.call('adminB','invitations','POST',{email:f.users.employer2.email,role:'EMPLOYER'}),200);
 assert.equal((await one(f.db,'SELECT count(*) AS n FROM invitations WHERE email=$1 AND revoked_at IS NULL',[f.users.employer2.email]))!.n,2);
}finally{await f.close();}});

test('institution cannot assign employer before invitation acceptance',async()=>{const f=await fixture();try{
 await status(await f.call('adminB','employer-assignments','POST',{employerId:f.users.employer.id,baseId:f.otherBase}),422);
 const token=await inviteExisting(f);await status(await f.call(null,'auth/register','POST',{invitationToken:token,fullName:'Работодатель',password}),200);
 await status(await f.call('adminB','employer-assignments','POST',{employerId:f.users.employer.id,baseId:f.otherBase}),200);
}finally{await f.close();}});

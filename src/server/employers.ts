import {type DB,one,ins} from './db';
import * as s from './security';
export async function employerMember(d:DB,id:string,institution:string){
 const row=await one(d,"SELECT u.id FROM users u JOIN employer_institutions e ON e.employer_id=u.id JOIN institutions i ON i.id=e.institution_id WHERE u.id=$1 AND e.institution_id=$2 AND u.role='EMPLOYER' AND u.active=true AND i.active=true",[id,institution]);
 if(!row)s.fail(422,'EMPLOYER_MEMBERSHIP','Работодатель должен принять приглашение учреждения.');
 return row;
}
export async function addEmployerInstitution(d:DB,c:s.Config,id:string,institution:string){
 await d.query('INSERT INTO employer_institutions(id,employer_id,institution_id,created_at) VALUES($1,$2,$3,$4) ON CONFLICT(employer_id,institution_id) DO NOTHING RETURNING id',[s.id(),id,institution,s.now(c)]);
}

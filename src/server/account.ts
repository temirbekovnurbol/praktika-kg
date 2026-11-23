import {z} from 'zod';
import {type DB,type Row,one} from './db';
import * as s from './security';
import {ok} from './auth';
import {clearLocalCabinets,type LocalCabinetsSettings} from './local-cabinets';
export async function account(d:DB,c:s.Config,r:Request,p:string[],u:Row|null,settings?:LocalCabinetsSettings):Promise<Response|null>{
 if(p.join('/')!=='auth/change-password'||r.method!=='POST')return null;
 if(!u)s.fail(401,'UNAUTHENTICATED','Войдите в аккаунт.');
 const b=await s.body(r,z.object({currentPassword:z.string().min(1).max(200),newPassword:s.PASSWORD}).strict());
 await s.limit(d,c,'password-change|'+u.id,10,900);
 if(!await s.verify(b.currentPassword,u.password_hash))s.fail(422,'CURRENT_PASSWORD','Текущий пароль неверен.');
 if(b.currentPassword===b.newPassword)s.fail(422,'SAME_PASSWORD','Новый пароль должен отличаться от текущего.');
 const hash=await s.hash(b.newPassword),out=ok();
 await d.transaction(async tx=>{
  const fresh=await s.user(tx,c,r);if(!fresh)s.fail(401,'UNAUTHENTICATED','Войдите заново.');
  if(fresh.id!==u.id||fresh.password_hash!==u.password_hash)s.fail(409,'ACCOUNT_CHANGED','Аккаунт изменён. Войдите заново.');
  // Revoke the owner's delegated test grant before password/session mutation.
  await clearLocalCabinets(tx,c,r,out,settings);
  const changed=await tx.query('UPDATE users SET password_hash=$1,session_version=session_version+1,version=version+1,updated_at=$2 WHERE id=$3 AND session_version=$4 RETURNING id',[hash,s.now(c),fresh.id,fresh.session_version]);
  if(!changed.length)s.fail(409,'ACCOUNT_CHANGED','Аккаунт изменён. Войдите заново.');
  await tx.query('DELETE FROM sessions WHERE user_id=$1 RETURNING id',[fresh.id]);
  await tx.query('UPDATE password_resets SET consumed_at=$1 WHERE email=$2 AND consumed_at IS NULL RETURNING id',[s.now(c),fresh.email]);
  await s.audit(tx,c,fresh,'PASSWORD_CHANGED','user',fresh.id,{source:'authenticated_change'});
 });
 out.headers.append('Set-Cookie',s.cookie(c,s.names(c).sid,'',0));out.headers.append('Set-Cookie',s.cookie(c,s.names(c).csrf,'',0));return out;
}

import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import type {DB,Row} from '../../src/server/db';
export function sqliteDB():DB {
 const sqlite=new DatabaseSync(':memory:');sqlite.exec('PRAGMA foreign_keys=ON');
 // Match PostgreSQL Unicode LOWER for Cyrillic search; SQLite defaults to ASCII only.
 sqlite.function('lower',{deterministic:true},value=>value===null?null:String(value).toLowerCase());
 sqlite.exec(readFileSync(resolve('tests/backend/schema.sqlite.sql'),'utf8'));
 let tail:Promise<unknown>=Promise.resolve();
 const lock=<T>(fn:()=>Promise<T>):Promise<T>=>{const result=tail.then(fn,fn);tail=result.then(()=>{},()=>{});return result;};
 const execute=async(q:string,args:unknown[]=[]):Promise<Row[]>=>{
  const sql=q.replace(/\$(\d+)\b/g,'?$1');
  const stmt=sqlite.prepare(sql),bindings:Record<string,string|number|bigint|Uint8Array|null>={};
  args.forEach((x,i)=>{bindings['?'+(i+1)]=typeof x==='boolean'?(x?1:0):x as string|number|null;});
  try{return stmt.all(bindings) as Row[];}catch(e:any){
   if(String(e.message).includes('UNIQUE constraint'))e.code='SQLITE_CONSTRAINT_UNIQUE';
   if(String(e.message).includes('FOREIGN KEY'))e.code='SQLITE_CONSTRAINT_FOREIGNKEY';
   if(String(e.message).includes('CHECK constraint'))e.code='SQLITE_CONSTRAINT_CHECK';
   throw e;
  }
 };
 const tx:DB={query:execute,transaction:fn=>fn(tx)};
 return {query:(q,a)=>lock(()=>execute(q,a)),transaction:fn=>lock(async()=>{sqlite.exec('BEGIN IMMEDIATE');try{const v=await fn(tx);sqlite.exec('COMMIT');return v;}catch(e){sqlite.exec('ROLLBACK');throw e;}}),close:()=>lock(async()=>{sqlite.close();})};
}

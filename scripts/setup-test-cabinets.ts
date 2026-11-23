import {readFile,writeFile,open,unlink} from 'node:fs/promises';
import {resolve} from 'node:path';
import {database} from '../src/server/db';
import * as s from '../src/server/security';
import {seedLocalCabinets,localHost} from '../src/server/local-cabinets';
const c=s.config();
let databaseUrl:URL;try{databaseUrl=new URL(process.env.DATABASE_URL??'');}catch{throw Error('Некорректный DATABASE_URL. Значение подключения не выводится.');}
if(!['postgres:','postgresql:'].includes(databaseUrl.protocol))throw Error('Нужна PostgreSQL.');
if(process.env.APP_ENV!=='development'||c.production||process.env.NODE_ENV==='production'||!localHost(c.origin)||!['localhost','127.0.0.1','[::1]'].includes(databaseUrl.hostname))throw Error('Нужны APP_ENV=development, локальный APP_ORIGIN и локальная PostgreSQL.');
const path=resolve('.env.local'),lockPath=resolve('.local-test-setup.lock');
const lock=await open(lockPath,'wx',0o600).catch(()=>{throw Error('Создание тестовых кабинетов уже запущено. Если процесс был прерван, удалите только .local-test-setup.lock и повторите.');});
let d:Awaited<ReturnType<typeof database>>|undefined;
try{
 const source=await readFile(path,'utf8');d=await database();const iid=await seedLocalCabinets(d,c,process.env.DEV_TEST_INSTITUTION_ID||undefined);
 let text=source;
 for(const[key,value]of [['DEV_TEST_LOGIN','true'],['DEV_TEST_INSTITUTION_ID',iid]]){
  const line=key+'="'+value+'"',pattern=new RegExp('^'+key+'\\s*=.*$','m');text=pattern.test(text)?text.replace(pattern,line):text.replace(/\s*$/,'')+'\n'+line+'\n';
 }
 await writeFile(path,text,{mode:0o600});
 console.log('Тестовое учреждение и 4 роли готовы. Существующие данные не перезаписаны.');
 console.log('Пароли не выводятся: переключение доступно только после входа суперадминистратором.');
 console.log('Перезапустите npm run dev, откройте /register и разрешите тестирование на час.');
 console.log('Выключение: DEV_TEST_LOGIN="false" в .env.local и перезапуск сайта.');
}finally{await d?.close?.();await lock.close();await unlink(lockPath);}

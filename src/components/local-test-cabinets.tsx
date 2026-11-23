'use client';
import {useEffect,useRef,useState} from 'react';
import {z} from 'zod';
import {request,errorMessage} from '../lib/api';
import {roleLabels,roleSlugs,sessionSchema} from '../lib/contracts';
import {Button} from './ui/button';
const roles=['SUPERADMIN','ADMIN','MASTER','EMPLOYER','STUDENT'] as const;
const statusSchema=z.object({enabled:z.literal(true),authorized:z.boolean(),canEnable:z.boolean(),ready:z.boolean(),expiresAt:z.string().nullable(),accounts:z.array(z.object({role:z.enum(['ADMIN','MASTER','EMPLOYER','STUDENT']),available:z.boolean()}))});
function useLocalStatus(){const [value,setValue]=useState<z.infer<typeof statusSchema>|null>(null),[revision,setRevision]=useState(0);useEffect(()=>{if(!['localhost','127.0.0.1','[::1]'].includes(window.location.hostname))return;const controller=new AbortController();request('/auth/local-cabinets',statusSchema,{signal:controller.signal}).then(setValue).catch(()=>{if(!controller.signal.aborted)setValue(null);});return()=>controller.abort();},[revision]);return{value,reload:()=>setRevision(x=>x+1)};}
export function LocalTestShortcut(){const {value}=useLocalStatus();return value&&(value.authorized||value.canEnable)?<a className="nav-item local-test-link" href="/register">Тестовые кабинеты</a>:null;}
export function LocalTestCabinets(){
 const {value,reload}=useLocalStatus(),[busy,setBusy]=useState(false),[error,setError]=useState(''),pending=useRef(false);
 if(!value)return null;
 async function enable(){if(pending.current)return;pending.current=true;setBusy(true);setError('');try{await request('/auth/local-cabinets/enable',z.object({authorized:z.literal(true),expiresAt:z.string()}),{method:'POST',body:{}});reload();}catch(e){setError(errorMessage(e));}finally{pending.current=false;setBusy(false);}}
 async function switchRole(role:typeof roles[number]){if(pending.current)return;pending.current=true;setBusy(true);setError('');try{const session=await request('/auth/local-cabinets/switch',sessionSchema,{method:'POST',body:{role}});window.location.assign('/'+roleSlugs[session.user.role]);}catch(e){setError(errorMessage(e));pending.current=false;setBusy(false);}}
 async function stop(){if(pending.current)return;pending.current=true;setBusy(true);setError('');try{await request('/auth/local-cabinets/stop',sessionSchema,{method:'POST',body:{}});window.location.assign('/superadmin');}catch(e){setError(errorMessage(e));pending.current=false;setBusy(false);}}
 return <section className="local-test-panel" aria-labelledby="test-cabinets-title" aria-busy={busy}><div className="local-test-tag">ТОЛЬКО ЛОКАЛЬНАЯ РАЗРАБОТКА</div><h3 id="test-cabinets-title">Тестовые кабинеты</h3><p>Четыре тестовые роли работают в отдельном учреждении с пометкой «ТЕСТ». Суперадминистратор — ваш текущий аккаунт: его действия могут менять настоящие учреждения.</p>
 {!value.ready?<p>Набор тестовых аккаунтов недоступен. Проверьте <code>npm run setup:test-cabinets</code>.</p>:!value.authorized?<><p>Для доступа сначала войдите суперадминистратором и разрешите переключение на один час.</p>{value.canEnable?<Button disabled={busy} onClick={enable}>Разрешить тестирование на час</Button>:<a className="btn btn-secondary full-width" href="/login?returnTo=%2Fregister">Войти суперадминистратором</a>}</>:<p role="status">Переключение разрешено до {new Date(value.expiresAt!).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Bishkek'})} (Бишкек). Обычный вход и проверка прав остаются включёнными.</p>}
 <div className="local-test-roles">{roles.map(role=><Button key={role} variant="secondary" disabled={busy||!value.authorized||(!value.ready&&role!=='SUPERADMIN')||(role!=='SUPERADMIN'&&!value.accounts.some(a=>a.role===role&&a.available))} onClick={()=>switchRole(role)}>{roleLabels[role]}</Button>)}</div>
 {value.authorized&&<button className="auth-text-button" disabled={busy} onClick={stop}>Завершить тестирование и вернуться</button>}{busy&&<p role="status">Подождите…</p>}{error&&<div className="auth-error" role="alert">{error}</div>}</section>;
}

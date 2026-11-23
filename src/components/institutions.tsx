'use client';
import {useEffect,useId,useRef,useState,type FormEvent} from 'react';
import {z} from 'zod';
import {ApiError,errorMessage,request} from '../lib/api';
import {Button} from './ui/button';
import {Card} from './ui/card';
import styles from './institutions.module.css';
import {Modal} from './ui/modal';
import {InstitutionUsers,DirectoryPagination} from './institution-users';
const institutionSchema=z.object({id:z.string().uuid(),title:z.string(),status:z.enum(['ACTIVE','DISABLED']),version:z.number().int().nonnegative(),userCount:z.number().int().nonnegative(),studentCount:z.number().int().nonnegative(),activeStudentCount:z.number().int().nonnegative(),admins:z.array(z.object({id:z.string(),name:z.string(),email:z.string(),active:z.boolean()}))});
const institutionsSchema=z.object({items:z.array(institutionSchema),total:z.number().int().nonnegative(),page:z.number(),pageSize:z.number()});
const createdSchema=z.object({id:z.string().uuid()}),savedSchema=z.object({ok:z.literal(true)});
type Institution=z.infer<typeof institutionSchema>;
type Editor={kind:'create'}|{kind:'edit';institution:Institution};
export function Institutions(){
 const [items,setItems]=useState<Institution[]>([]),[total,setTotal]=useState(0),[loading,setLoading]=useState(true),[loadError,setLoadError]=useState('');
 const [revision,setRevision]=useState(0),[editor,setEditor]=useState<Editor|null>(null),[notice,setNotice]=useState(''),[query,setQuery]=useState(''),[search,setSearch]=useState(''),[filter,setFilter]=useState('ALL'),[page,setPage]=useState(1),[loadedPage,setLoadedPage]=useState(1),[selected,setSelected]=useState<Institution|null>(null);
 useEffect(()=>{const timer=setTimeout(()=>setSearch(query.trim()),250);return()=>clearTimeout(timer);},[query]);
 useEffect(()=>{const controller=new AbortController();setLoading(true);setLoadError('');const params=new URLSearchParams({q:search,state:filter,page:String(page),pageSize:'20'});request('/institutions?'+params,institutionsSchema,{signal:controller.signal}).then(result=>{if(!controller.signal.aborted){setItems(result.items);setTotal(result.total);setLoadedPage(result.page);}}).catch(error=>{if(controller.signal.aborted)return;if(error instanceof ApiError&&error.status===401){window.location.assign('/login');return;}setLoadError(errorMessage(error));}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});return()=>controller.abort();},[revision,search,filter,page]);
 const reload=()=>setRevision(x=>x+1);
 return <><Card><div className={styles.toolbar}><div><h2>Список учреждений</h2><p className={styles.description}>Администраторы, студенты и все учётные записи каждого учреждения. Приглашения до завершения регистрации не считаются аккаунтами.</p></div><Button onClick={()=>{setNotice('');setEditor({kind:'create'});}}>Создать учреждение</Button></div>
 {notice&&<p className={styles.success} role="status">{notice}</p>}
 <div className={styles.filters}><label className={styles.search}>Поиск по названию<input type="search" value={query} maxLength={200} placeholder="Введите название учреждения" onChange={e=>{setQuery(e.target.value);setPage(1);}}/></label><label>Состояние<select aria-label="Состояние" value={filter} onChange={e=>{setFilter(e.target.value);setPage(1);}}><option value="ALL">Все учреждения</option><option value="ACTIVE">Активные</option><option value="DISABLED">Отключённые</option></select></label><Button variant="secondary" disabled={loading} onClick={reload}>Обновить список</Button></div>
 {loading?<div className={styles.state} role="status"><span className="spinner"/>Загружаем учреждения…</div>:loadError?<div className={styles.state} role="alert"><h3>Не удалось загрузить учреждения</h3><p>{loadError}</p><Button variant="secondary" onClick={reload}>Повторить</Button></div>:!items.length?<div className={styles.state}><h3>{search||filter!=='ALL'?'Ничего не найдено':'Учреждений пока нет'}</h3><p>{search||filter!=='ALL'?'Измените название или состояние учреждения.':'Создайте первое учреждение — оно сохранится в базе.'}</p>{(search||filter!=='ALL')&&<Button variant="secondary" onClick={()=>{setQuery('');setFilter('ALL');setPage(1);}}>Сбросить фильтры</Button>}</div>:<ul className={styles.list} aria-label="Учреждения">{items.map(item=><li key={item.id} className={styles.row}><div className={styles.rowBody}><div className={styles.identity}><h3>{item.title}</h3><span className={'badge '+(item.status==='ACTIVE'?'badge-green':'badge-neutral')}>{item.status==='ACTIVE'?'Активно':'Отключено'}</span><div className={styles.metrics}><span>Студентов: <strong>{item.studentCount}</strong><small>Активных: {item.activeStudentCount}</small></span><span>Всего пользователей: <strong>{item.userCount}</strong></span></div></div><div className={styles.admins}><h4>Администраторы · {item.admins.length}</h4>{item.admins.length?item.admins.slice(0,3).map(admin=><div key={admin.id}><strong>{admin.name}</strong><span>{admin.email}</span>{!admin.active&&<small>Учётная запись отключена</small>}</div>):<p>Администратор не назначен. Пригласите его в разделе «Администраторы».</p>}{item.admins.length>3&&<p>Ещё {item.admins.length-3} — в списке пользователей учреждения.</p>}</div></div><div className={styles.rowActions}><Button variant="secondary" aria-label={'Пользователи: '+item.title} onClick={()=>setSelected(item)}>Пользователи учреждения</Button><Button variant="secondary" aria-label={'Редактировать: '+item.title} onClick={()=>{setNotice('');setEditor({kind:'edit',institution:item});}}>Редактировать</Button></div></li>)}</ul>}
 {!loading&&!loadError&&<DirectoryPagination page={loadedPage} total={total} pageSize={20} busy={loading||loadedPage!==page} setPage={setPage}/>}
 </Card>{editor&&<InstitutionEditor key={editor.kind==='create'?'create':editor.institution.id} editor={editor} onClose={()=>setEditor(null)} onSaved={(message,title)=>{setEditor(null);setNotice(message);setQuery(title);setSearch(title);setFilter('ALL');setPage(1);reload();}} onConflict={()=>{setEditor(null);reload();}}/>}{selected&&<InstitutionUsers id={selected.id} title={selected.title} close={()=>setSelected(null)}/>}</>;
}
function InstitutionEditor({editor,onClose,onSaved,onConflict}:{editor:Editor;onClose:()=>void;onSaved:(message:string,title:string)=>void;onConflict:()=>void}){
 const existing=editor.kind==='edit'?editor.institution:null;
 const [name,setName]=useState(existing?.title??''),[active,setActive]=useState(existing?.status!=='DISABLED'),[reason,setReason]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[conflict,setConflict]=useState(false);
 const submitting=useRef(false),errorId=useId();
 const close=()=>{if(submitting.current)return;if((name!==(existing?.title??'')||reason||active!==(existing?.status!=='DISABLED'))&&!window.confirm('Закрыть форму без сохранения?'))return;onClose();};
 async function save(event:FormEvent<HTMLFormElement>){
  event.preventDefault();if(submitting.current)return;setError('');setConflict(false);
  const title=name.trim();if(title.length<2||title.length>200){setError('Введите название от 2 до 200 символов.');return;}
  if(existing&&reason.trim().length<10){setError('Укажите причину изменения: не менее 10 символов.');return;}
  submitting.current=true;setBusy(true);
  try{
   if(existing){await request('/institutions/'+encodeURIComponent(existing.id),savedSchema,{method:'PATCH',body:{name:title,active,expectedVersion:existing.version,reason:reason.trim()}});}
   else{await request('/institutions',createdSchema,{method:'POST',body:{name:title}});}
   onSaved(existing?'Изменения учреждения сохранены.':'Учреждение создано и сохранено.',title);
  }catch(caught){
   if(caught instanceof ApiError&&caught.status===401){window.location.assign('/login');return;}
   if(caught instanceof ApiError&&caught.status===409){setConflict(true);setError('Запись изменилась или возник конфликт данных. Обновите список перед повторным редактированием.');}
   else setError(errorMessage(caught));
  }finally{submitting.current=false;setBusy(false);}
 }
 return <Modal title={existing?'Редактировать учреждение':'Создать учреждение'} close={close} busy={busy}>
  <p>{existing?'Изменения сохраняются с проверкой версии записи.':'Укажите название. Учреждение будет создано активным.'}</p>
  <form onSubmit={save} aria-busy={busy}>
   <label className="auth-field">Название учреждения<input name="institutionName" autoFocus required minLength={2} maxLength={200} value={name} disabled={busy} aria-describedby={error?errorId:undefined} onChange={event=>setName(event.target.value)} placeholder="Полное название учреждения"/></label>
   {existing&&<>
    <label className={styles.checkbox}><input type="checkbox" checked={active} disabled={busy} onChange={event=>setActive(event.target.checked)}/>Учреждение активно</label>
    {!active&&<p className={styles.warning}>После сохранения пользователи этого учреждения не смогут входить в систему. Их активные сессии будут отозваны. Данные учреждения сохранятся.</p>}
    <label className="auth-field">Причина изменения<textarea name="reason" required minLength={10} maxLength={1000} rows={3} value={reason} disabled={busy} onChange={event=>setReason(event.target.value)} placeholder="Не менее 10 символов — для журнала действий"/></label>
   </>}
   {error&&<div className="auth-error" id={errorId} role="alert"><p className={styles.errorText}>{error}</p>{conflict&&<Button variant="secondary" type="button" disabled={busy} onClick={onConflict}>Закрыть и обновить</Button>}</div>}
   <div className="modal-actions"><Button variant="secondary" type="button" disabled={busy} onClick={close}>Отмена</Button><Button type="submit" disabled={busy}>{busy?'Сохраняем…':existing?'Сохранить изменения':'Создать учреждение'}</Button></div>
  </form>
 </Modal>;
}

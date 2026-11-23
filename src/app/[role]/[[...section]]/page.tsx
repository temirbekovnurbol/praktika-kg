import {notFound,redirect} from 'next/navigation';
import {getSession} from '@/lib/server-session';
import {menus,roleSlugs,slugToRole} from '@/lib/contracts';
import {Workspace} from '@/components/workspace';
export const dynamic='force-dynamic';
export default async function RolePage({params}:{params:Promise<{role:string;section?:string[]}>}){const p=await params;const role=slugToRole(p.role);if(!role)notFound();const section=p.section?.[0]??'overview';if((p.section?.length??0)>1||!menus[role].some(s=>s.id===section))notFound();let session;try{session=await getSession();}catch{return <main className="service-page"><img src="/logo.png" alt="PRAKTIKA.KG" width="198" height="55"/><h1>Не удалось проверить доступ</h1><p>Сервис авторизации недоступен. Данные кабинета не загружены.</p><a className="btn btn-primary" href={'/'+p.role+'/'+section}>Повторить</a><a href="/login">К странице входа</a></main>;}if(!session)redirect('/login');if(session.user.role!==role)redirect('/'+roleSlugs[session.user.role]);return <Workspace session={session} section={section}/>;}

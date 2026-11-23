import {redirect} from 'next/navigation';
import {getSession} from '@/lib/server-session';
import {roleSlugs} from '@/lib/contracts';
export const dynamic='force-dynamic';
export default async function Home(){const session=await getSession().catch(()=>null);redirect(session?'/'+roleSlugs[session.user.role]:'/login');}

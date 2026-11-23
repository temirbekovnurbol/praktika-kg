import {AuthScreen} from '@/components/auth-screen';
export default async function Page({searchParams}:{searchParams:Promise<{token?:string;returnTo?:string}>}){const p=await searchParams;return <AuthScreen mode="login" invitationToken={p.token??''} returnTo={p.returnTo??''}/>;}

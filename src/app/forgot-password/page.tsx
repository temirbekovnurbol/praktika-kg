import {AuthScreen} from '@/components/auth-screen';
export default async function Page({searchParams}:{searchParams:Promise<{token?:string}>}){const p=await searchParams;return <AuthScreen mode="forgot-password" invitationToken={p.token??''}/>;}

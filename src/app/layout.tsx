import type {Metadata} from 'next';
import './globals.css';
export const metadata:Metadata={title:'PRAKTIKA.KG',description:'Организация производственной практики',referrer:'no-referrer'};
export default function RootLayout({children}:{children:React.ReactNode}){return <html lang="ru"><body>{children}</body></html>;}
